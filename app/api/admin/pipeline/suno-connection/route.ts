import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { studioSunoImportStatus } from '@/server/integrations/studio-suno-ingest';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function statusPath() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
  return path.join(process.env.LOCALAPPDATA, 'SufiPulse', 'suno-connection.json');
}

function writeStatus(p: string, state: string, message: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ state, message, updatedAt: new Date().toISOString() }));
}

function stopLingeringSunoProcesses() {
  if (process.platform !== 'win32') return;
  try {
    execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine -match \'StudioChrome\' -and $_.Name -eq \'chrome.exe\') -or ($_.Name -eq \'node.exe\' -and $_.CommandLine -match \'connect-suno\\.cjs\') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"',
      { stdio: 'ignore', timeout: 8000 }
    );
  } catch {}
}

function status() {
  const p = statusPath();
  if (!p) return { state: 'unavailable', message: 'Local Windows Chrome is required.' };
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const ageMs = Date.now() - Date.parse(data.updatedAt || '');
    if (data.state === 'connecting' && ageMs > 12 * 60_000) {
      return { state: 'needs_signin', message: 'Connection attempt expired. Please click Connect Suno.' };
    }
    if (data.state === 'verifying' && ageMs > 2 * 60_000) {
      return { state: 'needs_signin', message: 'Verification timed out. Click Verify Sign-in or Connect Suno to retry.' };
    }
    return { state: data.state || 'needs_signin', message: data.message || '', updatedAt: data.updatedAt || null };
  } catch {
    return { state: 'needs_signin', message: 'Sign in to Suno once to enable authorized imports.' };
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const connection = studioSunoImportStatus();
  return NextResponse.json({ ...status(), ...connection }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const p = statusPath();
  if (!p || process.env.NODE_ENV !== 'development') {
    return NextResponse.json(
      { error: 'Suno browser sign-in is only available on the local Windows development server.' },
      { status: 422 }
    );
  }

  let action: 'connect' | 'verify' | 'reset' = 'connect';
  try {
    const body = await request.json().catch(() => null);
    if (body && (body.action === 'verify' || body.action === 'reset' || body.action === 'connect')) {
      action = body.action;
    }
  } catch {}

  if (action === 'reset') {
    stopLingeringSunoProcesses();
    const message = 'Connection cancelled. Click Connect Suno to start again.';
    writeStatus(p, 'needs_signin', message);
    return NextResponse.json({ state: 'needs_signin', message });
  }

  const script = path.join(process.cwd(), 'scripts', 'connect-suno.cjs');
  if (!fs.existsSync(script)) {
    return NextResponse.json({ error: 'Suno connector script is missing.' }, { status: 500 });
  }

  if (action === 'verify') {
    try {
      const message = 'Closing the Suno sign-in window and verifying your saved session...';
      writeStatus(p, 'verifying', message);
      const child = spawn(process.execPath, [script, '--verify-only'], {
        cwd: process.cwd(),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      return NextResponse.json({ state: 'verifying', message });
    } catch {
      const message = 'Could not start Suno verification. Please try again.';
      writeStatus(p, 'needs_signin', message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const current = status();
  if (current.state === 'verifying') return NextResponse.json(current);

  try {
    const message = 'Sign in to Suno in the dedicated Chrome window, then close that window (or click Verify Sign-in).';
    writeStatus(p, 'connecting', message);
    const child = spawn(process.execPath, [script], {
      cwd: process.cwd(),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return NextResponse.json({ state: 'connecting', message });
  } catch {
    writeStatus(
      p,
      'needs_signin',
      'Could not open Chrome. Check whether a SufiPulse Suno window is already running.'
    );
    return NextResponse.json({ error: 'Could not start Chrome sign-in.' }, { status: 500 });
  }
}
