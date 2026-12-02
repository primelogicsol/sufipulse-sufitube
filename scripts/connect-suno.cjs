// One-time Suno connection for SufiPulse Studio.
// Google authentication happens in a normal Chrome window with NO browser automation attached.
// After you sign in and close that window (or click "Verify Sign-in"), SufiPulse verifies
// the saved Suno session over CDP using the same mechanism as export-suno-audio.cjs.
const { chromium } = require('playwright');
const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const local = process.env.LOCALAPPDATA;
if (!local) throw new Error('Windows local Chrome profile required.');

const profile = path.join(local, 'SufiPulse', 'StudioChrome');
const statusFile = path.join(local, 'SufiPulse', 'suno-connection.json');
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const verifyOnly = process.argv.includes('--verify-only');

function report(state, message) {
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  fs.writeFileSync(
    statusFile,
    JSON.stringify({
      state,
      message,
      pid: process.pid,
      updatedAt: new Date().toISOString(),
    })
  );
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function killLingeringStudioChrome(includeOtherConnectors = true) {
  if (process.platform !== 'win32') return;
  try {
    const myPid = process.pid;
    const filter = includeOtherConnectors
      ? `($_.CommandLine -match 'StudioChrome' -and $_.Name -eq 'chrome.exe') -or ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'connect-suno\\.cjs' -and $_.ProcessId -ne ${myPid})`
      : `($_.CommandLine -match 'StudioChrome' -and $_.Name -eq 'chrome.exe')`;
    execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { ${filter} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
      { stdio: 'ignore', timeout: 8000 }
    );
  } catch {}
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForCdp(port, deadline = Date.now() + 25_000) {
  const url = `http://127.0.0.1:${port}/json/version`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(350);
  }
  throw new Error('Chrome verification endpoint did not start in time.');
}

async function verifySavedSession() {
  report('verifying', 'Verifying your saved Suno session...');
  killLingeringStudioChrome(false);
  await sleep(1000);

  const port = await getFreePort();
  const verifyChrome = spawn(
    chrome,
    [
      '--user-data-dir=' + profile,
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-mode',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=' + port,
      'about:blank',
    ],
    { detached: false, stdio: 'ignore', windowsHide: true }
  );

  let browser;
  try {
    await waitForCdp(port);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    if (!context) throw new Error('Chrome verification context unavailable.');

    const page = context.pages()[0] || (await context.newPage());
    await page.goto('https://suno.com/create', { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // Wait briefly for client auth hydration on Suno
    const loginBtn = page.getByRole('button', { name: /^(log in|sign in|sign up)$/i }).first();
    const signInDialog = page.getByRole('button', { name: /^continue with (google|apple|phone)$/i }).first();
    await loginBtn.or(signInDialog).first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => undefined);

    const hasLoginBtn = await loginBtn.isVisible().catch(() => false);
    const hasSignInDialog = await signInDialog.isVisible().catch(() => false);

    const pageCheck = await page
      .evaluate(() => {
        const host = location.hostname;
        const href = location.href;
        const text = document.body?.innerText || '';
        const hasAccountUi = /\b(library|studio|create|credits|workspace|home)\b/i.test(text);
        const onAuthRoute = /\/(sign-in|login|signin)/i.test(location.pathname) || /clerk\.|accounts\.google/i.test(host);
        return { host, href, hasAccountUi, onAuthRoute };
      })
      .catch(() => ({ host: '', href: '', hasAccountUi: false, onAuthRoute: true }));

    const cookies = await context.cookies('https://suno.com').catch(() => []);
    const hasSessionCookie = cookies.some(c => /(__session|__client|session|token|auth)/i.test(c.name));

    const signedIn =
      pageCheck.host.endsWith('suno.com') &&
      !pageCheck.onAuthRoute &&
      !hasLoginBtn &&
      !hasSignInDialog &&
      (pageCheck.hasAccountUi || hasSessionCookie);

    if (!signedIn) {
      report('needs_signin', 'Suno sign-in was not detected yet. Click Connect Suno, sign in inside the dedicated Chrome window, then click Verify Sign-in.');
      process.exitCode = 2;
      return false;
    }

    report('connected', 'Connected. Sign-in is saved for future authorized imports.');
    console.log('Suno connected and verified.');
    return true;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (verifyChrome && verifyChrome.pid) {
      try {
        execSync(`taskkill /pid ${verifyChrome.pid} /T /F`, { stdio: 'ignore' });
      } catch {}
    }
  }
}

(async () => {
  fs.mkdirSync(profile, { recursive: true });
  if (!fs.existsSync(chrome)) throw new Error('Google Chrome was not found.');

  // Clear any stale StudioChrome / previous connect-suno process so we own the profile lock cleanly.
  killLingeringStudioChrome(true);
  await sleep(600);

  if (verifyOnly) {
    await verifySavedSession();
    return;
  }

  report(
    'connecting',
    'Sign in to Suno in the dedicated Chrome window, then close that window (or click Verify Sign-in).'
  );

  const child = spawn(
    chrome,
    [
      '--user-data-dir=' + profile,
      '--new-window',
      '--start-maximized',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-mode',
      'https://suno.com/create',
    ],
    { detached: false, stdio: 'ignore', windowsHide: false }
  );

  console.log(
    'Dedicated Chrome opened for Suno sign-in. Sign in, then close that window or click Verify Sign-in in SufiPulse.'
  );

  // Wait until the dedicated Chrome process exits. No automation touches Google sign-in.
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error('Suno sign-in window timed out before it was closed.'));
    }, 15 * 60_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });

  await verifySavedSession();
})().catch(err => {
  report('needs_signin', `Could not verify Suno login (${err.message || 'unknown error'}). Click Connect Suno to try again.`);
  console.error(err.message);
  process.exit(1);
});
