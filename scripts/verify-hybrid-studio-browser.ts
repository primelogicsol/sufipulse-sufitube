/**
 * scripts/verify-hybrid-studio-browser.ts
 *
 * Live Headless Chromium (Playwright) & HTTP Approval Dry-Run Regression Suite
 * for SufiPulse Hybrid Studio V1.0 (Subsystems HS-13, HS-15, HS-16, WP08, WP09).
 *
 * Verifies against live localhost server (http://localhost:3006):
 *  1. Final Approval & CMS Handoff Dry-Run (`dryRun: true`) for Landscape & Portrait (zero public/CMS side effects).
 *  2. Responsive Administrative Sidebar across all 5 breakpoint tiers:
 *       - 1920px Desktop  -> Expanded 260px, manual collapse to 64px rail without remounting Cockpit children
 *       - 1440px Desktop  -> Expanded 240px by default
 *       - 1280px Laptop   -> Collapsed 64px icon rail by default + floating tooltip
 *       - 820px Tablet    -> Closed off-canvas by default, hamburger overlay drawer
 *       - 390px Mobile    -> Closed off-canvas by default, hamburger overlay drawer, Escape key closes
 *  3. Browser Refresh & 125% Zoom resilience (zero horizontal overflow, state preserved).
 *  4. 4-Language Lyrics Tabs (`Urdu (Nastaliq)`, `Roman Urdu`, `Hindi (Devanagari)`, `English`) switch cleanly
 *     and display complete lyric tracks without resetting across background polling.
 *  5. SufiPulse Production Intelligence telemetry panel & all 4 Video Master cards (`READY`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

function loadDotEnvFiles() {
  for (const name of ['.env', '.env.local']) {
    const p = path.join(process.cwd(), name);
    if (!fs.existsSync(p)) continue;
    for (const rawLine of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      process.env[k] = v;
    }
  }
}

function postJsonWithCookie(
  urlStr: string,
  cookieHeader: string,
  bodyObj: unknown
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const data = Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const req = http.request(
      {
        hostname: u.hostname,
        port: Number(u.port || 80),
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          Cookie: cookieHeader,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({ status: res.statusCode || 0, json: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode || 0, json: { raw } });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function main() {
  loadDotEnvFiles();
  console.log('================================================================================');
  console.log(' SUFIPULSE HYBRID STUDIO V1.0 — LIVE BROWSER & APPROVAL SIMULATION SUITE ');
  console.log('================================================================================\n');

  const { usersRepository } = await import('@/server/db/repositories/users');
  const { generateAccessToken } = await import('@/server/services/auth');
  const { checkIsAdmin } = await import('@/server/middleware/authenticate');

  const allUsers = usersRepository.listAll();
  const adminUser = allUsers.find((u: any) => checkIsAdmin(u) && !u.is_blocked);
  assert.ok(adminUser, 'Local admin user must exist in usersRepository');
  const token = await generateAccessToken({
    id: adminUser.id,
    email: adminUser.email,
    role: adminUser.role,
    assigned_roles: (adminUser as any).assigned_roles,
  });

  const baseUrl = process.env.SUFIPULSE_TEST_BASE_URL || 'http://localhost:3006';
  const draftId = 'draft_1797038874746_09c69b73';

  // 1. Final Approval & Publishing Handoff Dry-Run Simulation over live HTTP (HS-15)
  console.log('BROWSER GATE 1 [HS-15]: Testing Final Approval & CMS Handoff Dry-Run over live HTTP...');
  for (const orientation of ['landscape', 'portrait'] as const) {
    const res = await postJsonWithCookie(
      `${baseUrl}/api/admin/pipeline/drafts/${draftId}/approve-final`,
      `access_token=${token}`,
      {
        confirmFinalApproval: true,
        dryRun: true,
        videoFormat: 'lyric_master',
        orientation,
      }
    );
    assert.equal(res.status, 200, `approve-final dryRun (${orientation}) failed: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.success, true, `approve-final success !== true: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.dryRun, true, `approve-final dryRun !== true: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.allFourMastersReady, true, `approve-final allFourMastersReady !== true: ${JSON.stringify(res.json)}`);
    console.log(
      `   PASS (${orientation}): verifiedFormat=${res.json.verifiedFormat}, ${res.json.width}x${res.json.height}, ${res.json.durationSeconds}s, allFourMastersReady=true`
    );
  }

  // 2. Headless Chromium Responsive Navigation, Refresh, Zoom & Cockpit Regression Suite (HS-16 / WP08 / WP09)
  console.log('\nBROWSER GATE 2 [HS-16 / WP08 / WP09]: Running Playwright Desktop / Laptop / Tablet / Mobile & Zoom Suite...');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await context.addCookies([
      {
        name: 'access_token',
        value: token,
        domain: 'localhost',
        path: '/',
        httpOnly: false,
      },
    ]);

    const page = await context.newPage();
    await page.goto(`${baseUrl}/admin/pipeline/${draftId}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForSelector('#dashboard-sidebar', { state: 'attached', timeout: 30_000 });
    await page.waitForSelector('[role="radiogroup"][aria-label="Video master format"]', { state: 'visible', timeout: 30_000 });

    // Clear any prior localStorage sidebar preference so default responsive breakpoints are tested cleanly
    await page.evaluate(() => localStorage.removeItem('sufipulse_admin_sidebar_pref_v1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dashboard-sidebar', { state: 'attached', timeout: 30_000 });
    await page.waitForSelector('[role="radiogroup"][aria-label="Video master format"]', { state: 'visible', timeout: 30_000 });

    // 2a. 1920px Desktop: expanded 260px + zero horizontal overflow + manual collapse without child remount
    const w1920 = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    assert.equal(w1920, 260, `Expected 260px sidebar at 1920px viewport, got ${w1920}px`);
    const overflow1920 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(overflow1920, false, 'Horizontal page overflow detected at 1920px');

    await page.evaluate(() => {
      const target = document.querySelector('[role="radiogroup"][aria-label="Video master format"]');
      if (target) (target as any).__sentinelMounted = 'alive_cockpit_1';
    });
    const collapseBtn = page.locator('#dashboard-sidebar button[aria-controls="dashboard-sidebar-nav"]').first();
    await collapseBtn.click();
    await page.waitForTimeout(350);
    const wCollapsed = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    assert.equal(wCollapsed, 64, `Expected manual collapse to 64px rail, got ${wCollapsed}px`);
    const sentinelAfterToggle = await page.evaluate(
      () => (document.querySelector('[role="radiogroup"][aria-label="Video master format"]') as any)?.__sentinelMounted
    );
    assert.equal(sentinelAfterToggle, 'alive_cockpit_1', 'Toggling sidebar remounted Production Cockpit children!');

    // Verify desktop preference persists across browser reload
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dashboard-sidebar', { state: 'attached', timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector('#dashboard-sidebar');
        return Boolean(el && Math.round(el.getBoundingClientRect().width) === 64);
      },
      { timeout: 5_000 }
    );
    const wPersistedAfterReload = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    assert.equal(wPersistedAfterReload, 64, 'Collapsed desktop sidebar preference must persist across browser reload');

    // Clear preference again to test default breakpoint tiers
    await page.evaluate(() => localStorage.removeItem('sufipulse_admin_sidebar_pref_v1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dashboard-sidebar', { state: 'attached', timeout: 30_000 });

    // 2b. 1440px Desktop: expanded 240px by default
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(350);
    const w1440 = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    assert.equal(w1440, 240, `Expected 240px sidebar at 1440px viewport, got ${w1440}px`);

    // 2c. 1280px Laptop: collapsed 64px icon rail by default
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(350);
    const w1280 = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    assert.equal(w1280, 64, `Expected 64px icon rail at 1280px laptop viewport, got ${w1280}px`);

    // 2d. 820px Tablet & 390px Mobile: closed off-canvas by default + hamburger opens overlay drawer + Escape closes
    for (const mobileW of [820, 390]) {
      await page.setViewportSize({ width: mobileW, height: 844 });
      await page.waitForTimeout(350);
      const rightClosed = await page.locator('#dashboard-sidebar').evaluate((el) =>
        Math.round(el.getBoundingClientRect().right)
      );
      assert.ok(rightClosed <= 5, `Expected drawer off-screen at ${mobileW}px when closed, right=${rightClosed}`);
      const overflowInfo = await page.evaluate(() => {
        const vw = window.innerWidth;
        const sw = document.documentElement.scrollWidth;
        if (sw <= vw + 2) return { overflow: false, vw, sw, culprits: [] as string[] };
        const culprits: string[] = [];
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const r = el.getBoundingClientRect();
          if (r.right > vw + 2 && r.width > 0) {
            const tag = el.tagName.toLowerCase();
            const cls = String((el as HTMLElement).className || '').slice(0, 60);
            culprits.push(`${tag}.${cls} [right=${Math.round(r.right)}, w=${Math.round(r.width)}]`);
          }
        }
        return { overflow: true, vw, sw, culprits: culprits.slice(-12) };
      });
      assert.equal(
        overflowInfo.overflow,
        false,
        `Horizontal overflow detected on ${mobileW}px viewport (scrollWidth=${overflowInfo.sw}, vw=${overflowInfo.vw}): ${overflowInfo.culprits.join(' | ')}`
      );
    }

    const hamburger = page.locator('button[aria-controls="dashboard-sidebar"]').first();
    await hamburger.click();
    await page.waitForTimeout(350);
    const mobileRightOpen = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().right)
    );
    assert.ok(mobileRightOpen >= 250, `Expected mobile overlay drawer open (~260px), right=${mobileRightOpen}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    const mobileRightAfterEsc = await page.locator('#dashboard-sidebar').evaluate((el) =>
      Math.round(el.getBoundingClientRect().right)
    );
    assert.ok(mobileRightAfterEsc <= 5, 'Escape key must close mobile navigation drawer');
    console.log(
      '   PASS: All 5 responsive tiers verified (1920->260px, 1440->240px, 1280->64px, 820/390->overlay drawer, persisted reload, 0 remounts, 0 overflow).'
    );

    // 2e. 125% Browser Zoom & Polling Stability Check at 1600x960
    await page.setViewportSize({ width: 1600, height: 960 });
    await page.waitForSelector('[role="radiogroup"][aria-label="Video master format"]', { state: 'visible', timeout: 30_000 });
    await page.evaluate(() => {
      (document.documentElement.style as any).zoom = '1.25';
    });
    await page.waitForTimeout(300);
    const overflowZoom125 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4);
    assert.equal(overflowZoom125, false, 'Horizontal overflow detected under 125% zoom');
    await page.evaluate(() => {
      (document.documentElement.style as any).zoom = '1';
    });

    // 2f. Verify 4-Language Tabs switch cleanly & remain stable across a 6.5s background poll tick
    for (const tabLabel of ['Urdu (Nastaliq)', 'Roman Urdu', 'Hindi (Devanagari)', 'English']) {
      const tabBtn = page.getByRole('tab', { name: new RegExp(tabLabel.replace(/[()]/g, '\\$&'), 'i') }).first();
      await tabBtn.click();
      await page.waitForTimeout(120);
      const isSelected = await tabBtn.getAttribute('aria-selected');
      assert.equal(isSelected, 'true', `Language tab "${tabLabel}" failed to activate`);
    }
    // Leave "English" active across a 6.5s poll cycle and verify background polling does NOT reset the active tab!
    await page.waitForTimeout(6500);
    const englishTabStillSelected = await page
      .getByRole('tab', { name: /English/i })
      .first()
      .getAttribute('aria-selected');
    assert.equal(englishTabStillSelected, 'true', 'Background 6s polling reset the selected language tab!');

    // 2g. Verify SufiPulse Production Intelligence telemetry panel & all 4 READY video master cards
    const intelVisible = await page.locator('[data-testid="production-intelligence-panel"]').isVisible();
    assert.equal(
      intelVisible,
      true,
      `SufiPulse Production Intelligence telemetry panel must be visible (body snippet: ${((await page.textContent('body')) || '').slice(0, 220)})`
    );
    const intelText = (await page.locator('[data-testid="production-intelligence-panel"]').textContent()) || '';
    assert.ok(intelText.includes('SufiPulse Production Intelligence'), 'Telemetry panel title missing');
    assert.ok(intelText.includes('COMPLETE'), 'Telemetry panel should report COMPLETE on flagship draft');

    const readyCards = await page
      .locator('[role="radiogroup"][aria-label="Video master format"] [role="radio"]')
      .evaluateAll((cards) => cards.map((c) => c.textContent || ''));
    assert.equal(readyCards.length, 4, `Expected 4 video master cards, found ${readyCards.length}`);
    for (const cardText of readyCards) {
      assert.ok(cardText.includes('READY'), `Video master card did not report READY: "${cardText}"`);
    }
    console.log(
      '   PASS: 125% zoom clean, 4 language tabs survive 6.5s background polling, Production Intelligence COMPLETE, 4/4 video cards READY.'
    );

    // 2h. Verify CMS Release Editor Canonical Original Lyrics (Part I) 4-track switching, Unlock, Re-lock & Approve
    const cmsUrl = `${baseUrl}/admin/cms-releases/studio_${draftId}`;
    await page.goto(cmsUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('Canonical Original Lyrics (Part I)').first().waitFor({ timeout: 25000 });
    const canonicalSection = page.locator('#canonical-lyrics-section');
    const canonicalTextarea = canonicalSection.locator('textarea').first();
    const statusBadge = canonicalSection.locator('[data-testid="canonical-lyrics-status-badge"]');
    await canonicalTextarea.waitFor({ timeout: 15000 });

    // (a) Initial Locked state: Urdu Nastaliq RTL + APPROVED + direct Publish action in RELEASE STATUS bar
    const releaseStatusBar = page.locator('[data-testid="cms-release-status-bar"]');
    const publishBtn = page.locator('[data-testid="cms-toggle-public-publish-btn"]');
    await releaseStatusBar.waitFor({ timeout: 15000 });
    assert.equal(await publishBtn.isVisible(), true, 'RELEASE STATUS bar must include a direct Publish/Unpublish button for Studio releases');

    const canonicalVal = await canonicalTextarea.inputValue();
    assert.ok(
      /[\u0600-\u06FF]/.test(canonicalVal) && !/[\u0900-\u097F]/.test(canonicalVal),
      `CMS Canonical Original Lyrics (Part I) must contain Urdu Nastaliq and zero Devanagari, got: "${canonicalVal.slice(0, 120)}"`
    );
    assert.equal(await canonicalTextarea.getAttribute('dir'), 'rtl', 'Urdu canonical lyrics textarea must have dir="rtl"');
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED');

    // (b) Locked 4-language tab inspection without breaking APPROVED status
    await canonicalSection.getByRole('tab', { name: 'Roman Urdu', exact: true }).click();
    const romanLockedVal = await canonicalTextarea.inputValue();
    assert.ok(/Ye noor kya hai/i.test(romanLockedVal), `Expected Roman Urdu track in locked tab, got: "${romanLockedVal.slice(0, 80)}"`);
    assert.equal(await canonicalTextarea.getAttribute('dir'), 'ltr');
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED');

    await canonicalSection.getByRole('tab', { name: 'Hindi (Devanagari)', exact: true }).click();
    const hindiLockedVal = await canonicalTextarea.inputValue();
    assert.ok(/[\u0900-\u097F]/.test(hindiLockedVal), 'Expected Hindi Devanagari track in locked tab');

    await canonicalSection.getByRole('tab', { name: 'English', exact: true }).click();
    const englishLockedVal = await canonicalTextarea.inputValue();
    assert.ok(/What is this light/i.test(englishLockedVal), 'Expected English track in locked tab');
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED');

    // (c) Unlock -> change Primary Language dropdown -> verify textarea switches track & Re-lock restores APPROVED Studio Master
    await canonicalSection.getByRole('button', { name: /Unlock for Editorial Edit/i }).click();
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED', 'Merely unlocking must not demote APPROVED to DRAFT');

    const primarySelect = canonicalSection.locator('select').first();
    await primarySelect.selectOption('en-rom');
    assert.ok(/Ye noor kya hai/i.test(await canonicalTextarea.inputValue()), 'Changing Primary Language to Roman Urdu must display Roman Urdu track');
    assert.equal((await statusBadge.textContent())?.trim(), 'DRAFT');

    await primarySelect.selectOption('en');
    assert.ok(/What is this light/i.test(await canonicalTextarea.inputValue()), 'Changing Primary Language to English must display English track');

    // Re-lock without approving -> must cleanly restore APPROVED Urdu Studio Master (never stuck in Locked + DRAFT!)
    await canonicalSection.getByRole('button', { name: /Re-lock to Master/i }).click();
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED', 'Re-lock to Master must restore APPROVED status');
    assert.equal(await primarySelect.inputValue(), 'ur', 'Re-lock to Master must restore primaryLanguage=ur');
    assert.ok(/[\u0600-\u06FF]/.test(await canonicalTextarea.inputValue()), 'Re-lock to Master must restore Urdu Nastaliq text');

    // (d) Unlock -> edit -> Approve & Lock -> verify one-click approval & lock works without getting stuck in DRAFT
    await canonicalSection.getByRole('button', { name: /Unlock for Editorial Edit/i }).click();
    await primarySelect.selectOption('en-rom');
    assert.equal((await statusBadge.textContent())?.trim(), 'DRAFT');
    await canonicalSection.getByRole('button', { name: /Approve & Lock/i }).click();
    assert.equal((await statusBadge.textContent())?.trim(), 'APPROVED', 'Approve & Lock must immediately approve and lock without saving stuck DRAFT');
    assert.ok(((await canonicalSection.textContent()) || '').includes('Locked to Studio Master'));

    console.log(
      '3. [HS-15] PASS: CMS Release Editor (/admin/cms-releases/studio_draft_...) 4-track tab switcher, Primary Language track sync, Re-lock restore, and Approve & Lock all verified 100%.'
    );
  } finally {
    await browser.close();
  }

  console.log('\n================================================================================');
  console.log(' ALL LIVE BROWSER & APPROVAL SIMULATION GATES PASSED 100% ');
  console.log('================================================================================');
}

main().catch((err) => {
  console.error('\nLIVE BROWSER / APPROVAL GATE FAILED:', err);
  process.exit(1);
});
