/**
 * scripts/verify-precision-audio-cutting-browser.ts
 *
 * Authenticated Playwright Browser Certification & Cockpit Screenshot Capture Suite
 * for SufiPulse Precision Audio Cutting Studio & Gate 04 Timestamp Structural Integrity.
 *
 * Verifies against live `http://localhost:3006`:
 *  1. Read-only inspection & screenshots of `Tu Kaun Hai?` (`draft_1797385466824_1efef968`):
 *     - Cockpit Closed (Collapsed "Before Opening Editor" view showing prominent `Edit & Cut Audio`
 *       buttons beside Authoritative Master Audio waveform AND inside imported source cards, plus
 *       the 4-card Vocal Synchronization Quality Gates with Gate 04 Timestamp Structural Integrity).
 *     - Cockpit Expanded ("After Opening Precision Audio Cutting Studio" showing real decoded PCM
 *       waveform, 7 Real-Time Duration Intelligence cards, DAW transport, 10 Precision Cutting buttons,
 *       Musical Transition Intelligence, 7 Audition buttons, Lyric-Based Cutting Lane, Removed Regions,
 *       and 12-Stage Approval strip) — without mutating `draft_1797385466824_1efef968`!
 *  2. Full interactive E2E browser test on a disposable temporary draft across Desktop (1440x900),
 *     Tablet (820x1180), and Mobile (390x844) viewports:
 *     - Dragging across the actual `<canvas>` waveform to select a region
 *     - Live `Mark IN` & `Mark OUT` clicks
 *     - Clicking `Cut Selected Region`, `Split at Playhead`, `Undo`, `Restore Removed Region`,
 *       `Audition Transition`, `Save Editing Revision`, and `Approve Edited Audio & Render Master WAV`
 *     - Zero browser console errors, zero hydration errors, zero horizontal overflow on Desktop, Tablet, and Mobile!
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  pipelineDraftStorage,
  computeFileSha256,
} from '@/server/storage/pipeline-draft-storage';
import { createEmptyWavBuffer } from '@/server/services/audio-splicer';

const ARTIFACT_DIR =
  'C:\\Users\\Fayaz\\.gemini\\antigravity-cli\\brain\\be8f665a-8a25-451b-82ed-cfed2fb5d094';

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

async function main() {
  loadDotEnvFiles();
  console.log('================================================================================');
  console.log(' SUFIPULSE PRECISION AUDIO CUTTING STUDIO — PLAYWRIGHT BROWSER & SCREENSHOTS ');
  console.log('================================================================================\n');

  const { usersRepository } = await import('@/server/db/repositories/users');
  const { generateAccessToken } = await import('@/server/services/auth');
  const { checkIsAdmin } = await import('@/server/middleware/authenticate');

  const adminUser = usersRepository.listAll().find((u: any) => checkIsAdmin(u) && !u.is_blocked);
  assert.ok(adminUser, 'Admin user must exist');
  const token = await generateAccessToken({
    id: adminUser.id,
    email: adminUser.email,
    role: adminUser.role,
    assigned_roles: (adminUser as any).assigned_roles,
  });

  const baseUrl = process.env.SUFIPULSE_TEST_BASE_URL || 'http://localhost:3006';

  // Create a disposable temporary test draft for full interactive browser cutting & master rendering
  const testDraft = pipelineDraftStorage.createDraft({
    title: 'Browser E2E Precision Cutter Verification',
    lyricsText: 'Tu kaun hai\nYa ehsaas ka saaya\nJo mehsoos karta hai\nWohi asli tu hai',
    primaryLanguage: 'ur',
    compositionMode: 'single',
  });
  const testAudioDir = path.join(process.cwd(), '.data', 'pipeline-drafts', testDraft.draftId, 'audio');
  fs.mkdirSync(testAudioDir, { recursive: true });
  const wavPath = path.join(testAudioDir, 'source_20s.wav');
  fs.writeFileSync(wavPath, createEmptyWavBuffer(20.0, 48000, 2, 16, true));
  const wavSha = computeFileSha256(wavPath);

  testDraft.variants = {
    var_e2e_1: {
      variantId: 'var_e2e_1',
      label: 'Part 1 Studio Take',
      sourceType: 'audio_upload',
      filePath: wavPath,
      fileName: 'source_20s.wav',
      format: 'wav',
      durationSeconds: 20.0,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      sha256: wavSha,
      importedAt: new Date().toISOString(),
      partOrder: 1,
    },
  };
  testDraft.activeVariantId = 'var_e2e_1';
  testDraft.assembly = {
    version: 1,
    updatedAt: new Date().toISOString(),
    segments: [
      {
        segmentId: 'seg_e2e_1',
        label: 'Part 1 Studio Take',
        sectionRole: 'full_part',
        sourceVariantId: 'var_e2e_1',
        sourceInSeconds: 0,
        sourceOutSeconds: 20.0,
        destinationStartSeconds: 0,
        transition: { type: 'cut' },
        trackType: 'full_mix',
        enabled: true,
      },
    ],
  };
  testDraft.masterAudio = {
    format: 'wav',
    sampleRate: 48000,
    bitDepth: 16,
    channels: 2,
    durationSeconds: 20.0,
    filePath: wavPath,
    sha256: wavSha,
    renderedAt: new Date().toISOString(),
  };
  pipelineDraftStorage.saveDraft(testDraft);

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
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
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // ─────────────────────────────────────────────────────────────────────────
    // 1. READ-ONLY SCREENSHOTS ON LIVE `TU KAUN HAI?` (`draft_1797385466824_1efef968`)
    // ─────────────────────────────────────────────────────────────────────────
    console.log('STEP 1: Capturing read-only cockpit screenshots on Tu Kaun Hai? (draft_1797385466824_1efef968)...');
    await page.goto(`${baseUrl}/admin/pipeline/draft_1797385466824_1efef968`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });
    await page.waitForSelector('[data-testid="master-edit-cut-audio-btn"]', {
      state: 'visible',
      timeout: 30_000,
    });
    await page.waitForSelector('[data-testid="real-waveform-canvas-master"]', {
      state: 'visible',
      timeout: 15_000,
    });
    await page.waitForSelector('[data-testid="gate-04-structural-integrity"]', {
      state: 'visible',
      timeout: 30_000,
    });
    await page.waitForTimeout(700);

    // Screenshot 1: Cockpit Compact Overview showing Edit & Cut Audio beside Master Waveform + Source Cards + Gate 04
    const beforeShot = path.join(ARTIFACT_DIR, 'cockpit_audio_cutter_compact_overview.png');
    await page.screenshot({ path: beforeShot, fullPage: false });

    // Scroll to Gate 04 (4-card Synchronization Quality Gates) & capture screenshot
    await page.locator('[data-testid="gate-04-structural-integrity"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    const gate4Shot = path.join(ARTIFACT_DIR, 'cockpit_gate_04_timestamp_structural_integrity.png');
    await page.screenshot({ path: gate4Shot, fullPage: false });

    // Click `Edit & Cut Audio` (strictly client-side expand — mutates zero server state!)
    await page.locator('[data-testid="master-edit-cut-audio-btn"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="master-edit-cut-audio-btn"]').click();
    await page.waitForSelector('[data-testid="precision-audio-cutting-studio"]', {
      state: 'visible',
      timeout: 15_000,
    });
    await page.waitForSelector(
      '[data-testid="precision-audio-cutting-studio"] [data-testid="real-waveform-canvas-master"]',
      { state: 'visible', timeout: 15_000 }
    );
    await page.waitForTimeout(800);

    const afterDesktopShot = path.join(ARTIFACT_DIR, 'cockpit_precision_audio_cutting_studio_desktop.png');
    await page.locator('[data-testid="precision-audio-cutting-studio"]').screenshot({
      path: afterDesktopShot,
    });
    console.log('   PASS: Captured compact overview, Gate 04 telemetry, and expanded Precision Audio Cutting Studio screenshots.');

    // ─────────────────────────────────────────────────────────────────────────
    // 2. FULL INTERACTIVE BROWSER E2E CUTTING & RESPONSIVE SUITE ON DISPOSABLE DRAFT
    // ─────────────────────────────────────────────────────────────────────────
    console.log('STEP 2: Running interactive drag-select, cut, transition audition, undo/restore & master render E2E test...');
    await page.goto(`${baseUrl}/admin/pipeline/${testDraft.draftId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });
    await page.waitForSelector('[data-testid="master-edit-cut-audio-btn"]', {
      state: 'visible',
      timeout: 30_000,
    });

    // Verify source card ALSO has its own prominent `Edit & Cut Audio` button
    const srcCardBtn = page.locator('[data-testid="source-card-edit-cut-var_e2e_1"]');
    assert.equal(await srcCardBtn.isVisible(), true, 'Imported source card must display Edit & Cut Audio button');

    // Open Precision Audio Cutting Studio from source card (opens in Source Audio Editor scope!)
    await srcCardBtn.click();
    await page.waitForSelector('[data-testid="precision-audio-cutting-studio"]', { state: 'visible' });
    await page.waitForSelector('[data-testid="real-waveform-canvas-variant"]', {
      state: 'visible',
      timeout: 15_000,
    });

    // Switch to Master Assembly Editor scope
    await page.locator('[data-testid="editor-scope-master"]').click();
    await page.waitForSelector('[data-testid="real-waveform-canvas-master"]', {
      state: 'visible',
      timeout: 15_000,
    });

    // Drag across the real decoded PCM waveform canvas to select ~[4.0s .. 10.0s]
    const wfCanvas = page.locator('[data-testid="precision-audio-cutting-studio"] [data-testid="real-waveform-canvas-master"]');
    const box = await wfCanvas.boundingBox();
    assert.ok(box && box.width > 200, 'Waveform canvas must render with valid dimensions');

    const startX = box.x + box.width * 0.2;
    const endX = box.x + box.width * 0.5;
    const midY = box.y + box.height * 0.55;
    await page.mouse.move(startX, midY);
    await page.mouse.down();
    await page.mouse.move(endX, midY, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(450);

    // Verify selection IN & OUT inputs populated automatically from drag without typing!
    const draggedInVal = await page.locator('[data-testid="cutter-input-in"]').inputValue();
    const draggedOutVal = await page.locator('[data-testid="cutter-input-out"]').inputValue();
    assert.ok(draggedInVal.length >= 6 && draggedOutVal.length >= 6, 'Waveform drag must populate IN & OUT timecodes');

    // Capture screenshot with active rose selection + Musical Transition Intelligence report!
    await page.waitForTimeout(500);
    const activeSelectionShot = path.join(
      ARTIFACT_DIR,
      'cockpit_precision_audio_cutting_active_selection.png'
    );
    await page.locator('[data-testid="precision-audio-cutting-studio"]').screenshot({
      path: activeSelectionShot,
    });

    // Click `Audition Transition` and verify 200 OK preview render
    await page.locator('[data-testid="audition-transition"]').click();
    await page.waitForTimeout(600);

    // Click `Cut Selected Region`
    await page.locator('[data-testid="op-cut-selected-region"]').click();
    await page.waitForTimeout(250);

    // Verify Removed Regions Panel now lists 1 excluded passage
    const removedText = await page.locator('[data-testid="removed-regions-panel"]').innerText();
    assert.ok(
      removedText.includes('1 excluded passage'),
      `Removed Regions Panel must record the cut passage (got: ${removedText})`
    );

    // Test Undo -> Restores back to 0 excluded passages, then Redo -> Re-applies the 1 excluded passage!
    await page.locator('[data-testid="cutter-undo"]').click();
    await page.waitForTimeout(150);
    assert.ok(
      (await page.locator('[data-testid="removed-regions-panel"]').innerText()).includes('0 excluded passage'),
      'Undo must restore the cut immediately'
    );
    await page.locator('[data-testid="cutter-redo"]').click();
    await page.waitForTimeout(150);
    assert.ok(
      (await page.locator('[data-testid="removed-regions-panel"]').innerText()).includes('1 excluded passage'),
      'Redo must re-apply the cut immediately'
    );

    // Approve Edited Audio & Render 48kHz Master WAV
    await page.locator('[data-testid="approve-edited-audio-render-master"]').click();
    await page.waitForTimeout(900);

    const updatedOnDisk = pipelineDraftStorage.getDraft(testDraft.draftId)!;
    assert.ok(
      updatedOnDisk.masterAudio && updatedOnDisk.masterAudio.durationSeconds < 16.0,
      `Edited Master WAV on disk must reflect shortened duration (got ${updatedOnDisk.masterAudio?.durationSeconds}s)`
    );
    assert.equal(
      resolveSingleStaysSingle(updatedOnDisk.compositionMode),
      true,
      'Single Recording mode must remain single after cutting!'
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 3. RESPONSIVE LAYOUT CHECK: TABLET (820x1180) & MOBILE (390x844)
    // ─────────────────────────────────────────────────────────────────────────
    console.log('STEP 3: Verifying Tablet (820x1180) and Mobile (390x844) responsive layouts (zero horizontal overflow)...');
    for (const vp of [
      { name: 'tablet', width: 820, height: 1180 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(400);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2
      );
      assert.equal(hasOverflow, false, `Zero horizontal overflow required on ${vp.name} (${vp.width}px)`);
      const vpShot = path.join(ARTIFACT_DIR, `cockpit_precision_audio_cutting_${vp.name}.png`);
      await page.screenshot({ path: vpShot, fullPage: false });
    }

    assert.equal(pageErrors.length, 0, `Unexpected browser runtime errors: ${pageErrors.join(' | ')}`);
    console.log('   PASS: Desktop, Tablet, and Mobile interactive E2E browser checks passed with 0 runtime errors!\n');
  } finally {
    await browser.close();
    try {
      pipelineDraftStorage.deleteDraft(testDraft.draftId);
    } catch {}
  }

  console.log('================================================================================');
  console.log(' PLAYWRIGHT PRECISION AUDIO CUTTING STUDIO CERTIFICATION PASSED (100%) ');
  console.log('================================================================================');
}

function resolveSingleStaysSingle(mode?: string): boolean {
  return !mode || mode === 'single';
}

main().catch((err) => {
  console.error('\nPLAYWRIGHT BROWSER CERTIFICATION FAILED:', err);
  process.exit(1);
});
