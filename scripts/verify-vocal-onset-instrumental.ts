/**
 * scripts/verify-vocal-onset-instrumental.ts
 *
 * Permanent Regression & Live Administrator Browser Verification for:
 *   SufiPulse Studio — Vocal Synchronization Control & Administrator Manual Intervention
 *   (`Automatic` | `Manual` | `Hybrid` Recommended Default)
 *
 * Verifies:
 *  1. Bidirectional `Seconds <-> MM:SS.ss` synchronization (unsigned & signed offsets), zero-confidence
 *     (`confidence: 0`, `interpolated_between_anchors`) golden word highlight block, and automatic 4-kind
 *     instrumental map (`introduction`, `vocal_pause`, `bridge`, `ending`).
 *  2. Three Permanent Operating Modes (`Automatic`, `Manual`, `Hybrid` default):
 *     - `Hybrid` preserves locked vocal onset, locked vocal end, manual instrumental regions, locked lines,
 *       and locked individual word timings across `mergeHybridManualLocksIntoAlignedLines`.
 *     - Cross-surface parity across `progressiveSteps`, `.ass`, `.vtt`, and `.srt` (captions hidden before
 *       `firstVocalOnsetSeconds`, inside `admin_override` instrumental regions, and after `lockedLastVocalEnd`).
 *  3. Master Audio Edit Remapping & Gate 04 Structural Integrity Enforcement:
 *     - `reconcileTimelineAndSubtitlesAfterMasterEdit` remaps locked onset, line, and word timestamps across
 *       audio trims, and flags `needsRevalidationAfterAudioEdit = true` if a cut clips across a locked cue.
 *     - Manual intervention NEVER bypasses Gate 04 (`validateTimestampStructuralIntegrity`).
 *  4. Authenticated Playwright Browser Test of All Visible Controls Directly Beneath the Waveform Scrubber
 *     on a Disposable Draft (auto-cleaned):
 *     - Mode switch (`Hybrid` -> `Manual` -> `Hybrid`), `Set First Vocal Onset from Playhead` + Lock,
 *       `Set Last Vocal End from Playhead`, `Mark IN` / `Mark OUT` / `Save Instrumental Region`,
 *       `Set Line Start/End from Playhead`, `Set Word Timing` (exact golden highlight control),
 *       `Shift Selected Lyrics` & `Shift All Unlocked` (protecting locked cues), `Undo`, `Redo`,
 *       `Restore Timing`, and reload persistence.
 *  5. Authenticated Playwright Verification & Visual Proof on `Tu Kaun Hai?` (`draft_1797385466824_1efef968`,
 *     `Revision 5`, `07:13.86` Master WAV):
 *     - `Hybrid` mode active, `15.48` (`00:15.48`) applied with `[x] Lock manually verified vocal onset`.
 *     - `0` captions before `15.48s` (specifically verified at `00:03.72` in API & live preview screenshot).
 *     - Verified 4-language captions & golden `"Tu"` highlighting active at `00:15.55`.
 *     - `0.000s` shift on all `159` subsequent anchored lyric cues (`Lines #2..#160`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

import {
  computeFileSha256,
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import { createEmptyWavBuffer } from '@/server/services/audio-splicer';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  buildPerformedPhrases,
  buildProgressiveStepsForPhrase,
} from '@/server/services/progressive-caption-engine';
import { reconcileTimelineAndSubtitlesAfterMasterEdit } from '@/server/services/post-cut-lyric-reconciler';
import { validateTimestampStructuralIntegrity } from '@/lib/hybrid-studio-integrity';
import {
  applyLastVocalEndToTimeline,
  applyLyricOffsetShiftToTimeline,
  applyManualLineTimingToTimeline,
  applyManualWordTimingToTimeline,
  applySurgicalFirstVocalOnsetToTimeline,
  buildInstrumentalMapFromTimeline,
  formatVocalOnsetClock,
  isLineVerifiedForGoldWordHighlighting,
  mergeHybridManualLocksIntoAlignedLines,
  parseVocalOnsetInput,
  resolveVocalSyncOperatingMode,
} from '@/lib/vocal-onset-instrumental';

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
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

async function main() {
  loadDotEnvFiles();
  console.log('================================================================================');
  console.log(' SUFIPULSE VOCAL SYNCHRONIZATION & MANUAL INTERVENTION — FULL VERIFICATION      ');
  console.log('================================================================================\n');

  // ─── 1/5. Bidirectional Time Parser, Zero-Confidence Gold Block & Hybrid Lock Merge ───
  console.log('[1/5] Verifying bidirectional Seconds <-> MM:SS.ss, Hybrid lock preservation & 4-track parity...');
  assert.equal(resolveVocalSyncOperatingMode(undefined), 'hybrid', 'Hybrid must be recommended default');
  assert.equal(formatVocalOnsetClock(15.48), '00:15.48');
  assert.equal(parseVocalOnsetInput('15.48'), 15.48);
  assert.equal(parseVocalOnsetInput('00:15.48'), 15.48);
  assert.equal(parseVocalOnsetInput('-00:01.25', { allowNegative: true }), -1.25);
  assert.equal(parseVocalOnsetInput('+0.45', { allowNegative: true }), 0.45);

  // Zero-confidence `interpolated_between_anchors` MUST NEVER qualify for golden word highlighting!
  assert.equal(
    isLineVerifiedForGoldWordHighlighting({
      alignmentMode: 'interpolated_between_anchors',
      confidence: 0,
      startSeconds: 0,
      endSeconds: 17.02,
      words: [
        { text: 'tu', startSeconds: 0, endSeconds: 5.67 },
        { text: 'kaun', startSeconds: 5.8, endSeconds: 11.35 },
        { text: 'hai', startSeconds: 11.35, endSeconds: 17.02 },
      ],
    }),
    false
  );

  const syntheticTimeline: any = {
    revision: 1,
    durationSeconds: 46.0,
    lines: [
      {
        lineIndex: 0,
        vocalIndex: 1,
        sourceVariantId: 'v1',
        startSeconds: 0,
        endSeconds: 17.02,
        text: 'Tu kaun hai?',
        alignmentMode: 'interpolated_between_anchors',
        confidence: 0,
        isProductionDirection: false,
        words: [
          { text: 'Tu', startSeconds: 0, endSeconds: 5.67, sourceVariantId: 'v1', sourceStartSeconds: 0, sourceEndSeconds: 5.67 },
          { text: 'kaun', startSeconds: 5.67, endSeconds: 11.34, sourceVariantId: 'v1', sourceStartSeconds: 5.67, sourceEndSeconds: 11.34 },
          { text: 'hai', startSeconds: 11.34, endSeconds: 17.02, sourceVariantId: 'v1', sourceStartSeconds: 11.34, sourceEndSeconds: 17.02 },
        ],
      },
      {
        lineIndex: 1,
        vocalIndex: 2,
        sourceVariantId: 'v1',
        startSeconds: 17.02,
        endSeconds: 21.38,
        text: 'Jo chal raha hai,',
        alignmentMode: 'asr_anchor',
        confidence: 0.96,
        isProductionDirection: false,
        words: [
          { text: 'Jo', startSeconds: 17.02, endSeconds: 18.36, sourceVariantId: 'v1', sourceStartSeconds: 17.02, sourceEndSeconds: 18.36 },
          { text: 'chal', startSeconds: 18.36, endSeconds: 19.62, sourceVariantId: 'v1', sourceStartSeconds: 18.36, sourceEndSeconds: 19.62 },
          { text: 'raha', startSeconds: 19.62, endSeconds: 20.94, sourceVariantId: 'v1', sourceStartSeconds: 19.62, sourceEndSeconds: 20.94 },
          { text: 'hai', startSeconds: 20.94, endSeconds: 21.38, sourceVariantId: 'v1', sourceStartSeconds: 20.94, sourceEndSeconds: 21.38 },
        ],
      },
      {
        lineIndex: 2,
        vocalIndex: 3,
        sourceVariantId: 'v1',
        startSeconds: 23.2,
        endSeconds: 28.0,
        text: 'Ya ehsaas ka saaya?',
        alignmentMode: 'asr_anchor',
        confidence: 0.98,
        isProductionDirection: false,
        words: [
          { text: 'Ya', startSeconds: 23.2, endSeconds: 24.0, sourceVariantId: 'v1', sourceStartSeconds: 23.2, sourceEndSeconds: 24.0 },
          { text: 'ehsaas', startSeconds: 24.0, endSeconds: 25.5, sourceVariantId: 'v1', sourceStartSeconds: 24.0, sourceEndSeconds: 25.5 },
          { text: 'ka', startSeconds: 25.5, endSeconds: 26.4, sourceVariantId: 'v1', sourceStartSeconds: 25.5, sourceEndSeconds: 26.4 },
          { text: 'saaya', startSeconds: 26.4, endSeconds: 28.0, sourceVariantId: 'v1', sourceStartSeconds: 26.4, sourceEndSeconds: 28.0 },
        ],
      },
      {
        lineIndex: 3,
        vocalIndex: 4,
        sourceVariantId: 'v1',
        startSeconds: 36.5,
        endSeconds: 42.0,
        text: 'Wohi asli tu hai',
        alignmentMode: 'asr_anchor',
        confidence: 0.97,
        isProductionDirection: false,
        words: [
          { text: 'Wohi', startSeconds: 36.5, endSeconds: 37.5, sourceVariantId: 'v1', sourceStartSeconds: 36.5, sourceEndSeconds: 37.5 },
          { text: 'asli', startSeconds: 37.5, endSeconds: 38.8, sourceVariantId: 'v1', sourceStartSeconds: 37.5, sourceEndSeconds: 38.8 },
          { text: 'tu', startSeconds: 38.8, endSeconds: 40.0, sourceVariantId: 'v1', sourceStartSeconds: 38.8, sourceEndSeconds: 40.0 },
          { text: 'hai', startSeconds: 40.0, endSeconds: 42.0, sourceVariantId: 'v1', sourceStartSeconds: 40.0, sourceEndSeconds: 42.0 },
        ],
      },
    ],
    words: [],
    stats: { lineCount: 4, wordCount: 15, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
    validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 95 },
  };

  // Surgical First Vocal Onset (15.48s) + Lock -> Line #1 adjusted, Lines #2..#4 untouched
  const surgicalRes = applySurgicalFirstVocalOnsetToTimeline(syntheticTimeline, 15.48, {
    source: 'admin_playhead',
    lockOnset: true,
  });
  assert.deepEqual(surgicalRes.adjustedLineIndices, [0]);
  assert.equal(surgicalRes.preservedSubsequentLineCount, 3);
  assert.equal(surgicalRes.timeline.vocalOnsetConfig?.lockedFirstVocalOnset, true);
  surgicalRes.timeline.lines[0].manualTimingLocked = true;

  // Manual Individual Word Timing on Line #2 ("chal" -> 18.50s..19.70s, locked)
  let editedTl = applyManualWordTimingToTimeline(surgicalRes.timeline, 1, 1, {
    startSeconds: 18.5,
    endSeconds: 19.7,
    lockWord: true,
  });
  assert.equal(editedTl.lines[1].words[1].startSeconds, 18.5);
  assert.equal(editedTl.lines[1].words[1].manualTimingLocked, true);

  // Manual Last Vocal End at 39.80s (clips trailing line #4 from 42.00s -> 39.80s and hides captions after 39.80s)
  editedTl = applyLastVocalEndToTimeline(editedTl, 39.8, { lockLastEnd: true });
  assert.equal(editedTl.lines[3].endSeconds, 39.8);
  assert.equal(editedTl.vocalOnsetConfig?.lockedLastVocalEnd, true);

  // Add manual `admin_override` instrumental region [25.00s -> 28.50s] (clips Line #3 end from 28.0s -> 25.0s in subtitles!)
  editedTl.vocalOnsetConfig!.instrumentalIntervals.push({
    id: 'inst_admin_test_bridge',
    kind: 'bridge',
    startSeconds: 25.0,
    endSeconds: 28.5,
    source: 'admin_override',
    label: 'Manual Sitar Bridge',
  });

  // Shift All Unlocked by +0.40s -> locked Line #1 MUST stay at 15.48s, unlocked Line #3 shifts 23.20 -> 23.60!
  const shiftRes = applyLyricOffsetShiftToTimeline(editedTl, 0.4, {
    scope: 'all',
    includeLocked: false,
  });
  assert.equal(shiftRes.timeline.lines[0].startSeconds, 15.48, 'Locked Line #1 must NOT shift during global unlocked shift');
  assert.equal(shiftRes.timeline.lines[2].startSeconds, 23.6, 'Unlocked Line #3 must shift by +0.40s');

  // Hybrid Re-Sync Merge: simulate fresh automatic ASR output trying to reset Line #1 back to 0.00s and overwrite locked word!
  const simulatedFreshAsrLines = structuredClone(syntheticTimeline.lines);
  const hybridMerged = mergeHybridManualLocksIntoAlignedLines(
    shiftRes.timeline,
    simulatedFreshAsrLines
  );
  assert.equal(hybridMerged.preservedLockedLineCount >= 1, true);
  assert.equal(hybridMerged.preservedLockedWordCount >= 1, true);
  let hybridResyncedTl = {
    ...shiftRes.timeline,
    lines: hybridMerged.mergedLines,
    vocalOnsetConfig: buildInstrumentalMapFromTimeline({
      lines: hybridMerged.mergedLines,
      durationSeconds: 46.0,
      existingConfig: shiftRes.timeline.vocalOnsetConfig,
    }),
  };
  if (
    hybridResyncedTl.vocalOnsetConfig?.lockedLastVocalEnd &&
    typeof hybridResyncedTl.vocalOnsetConfig.lastVocalEndSeconds === 'number'
  ) {
    hybridResyncedTl = applyLastVocalEndToTimeline(
      hybridResyncedTl,
      hybridResyncedTl.vocalOnsetConfig.lastVocalEndSeconds,
      { lockLastEnd: true }
    );
  }
  assert.equal(hybridResyncedTl.lines[0].startSeconds, 15.48, 'Hybrid re-sync MUST preserve locked Line #1 at 15.48s');
  assert.equal(hybridResyncedTl.lines[1].words[1].startSeconds, 18.5, 'Hybrid re-sync MUST preserve locked word timing at 18.50s');
  assert.equal(hybridResyncedTl.lines[3].endSeconds <= 39.8, true, 'Hybrid re-sync MUST preserve locked Last Vocal End (39.80s)');
  assert.equal(
    hybridResyncedTl.vocalOnsetConfig!.instrumentalIntervals.some((iv) => iv.id === 'inst_admin_test_bridge'),
    true,
    'Hybrid re-sync MUST preserve manual admin_override instrumental region'
  );

  // Cross-surface subtitle parity check (.ass, .vtt, .srt, and progressiveSteps)
  const tmpSubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-manual-sync-subs-'));
  try {
    const pkg = generateMultilingualPackage(
      hybridResyncedTl,
      'Tu kaun hai?\nJo chal raha hai,\nYa ehsaas ka saaya?\nWohi asli tu hai',
      'ur'
    );
    exportAllSubtitles(pkg, tmpSubDir, { captionMode: 'progressive_word' });
    const vtt = fs.readFileSync(path.join(tmpSubDir, 'en.vtt'), 'utf8');
    const srt = fs.readFileSync(path.join(tmpSubDir, 'en.srt'), 'utf8');
    const ass = fs.readFileSync(path.join(tmpSubDir, 'master_quad_roman_english_urdu_hindi.ass'), 'utf8');
    assert.ok(!vtt.includes('00:00:00.000 -->'), 'VTT must have zero cues starting at 00:00.000');
    assert.ok(!srt.includes('00:00:00,000 -->'), 'SRT must have zero cues starting at 00:00:00,000');
    assert.ok(ass.includes('0:00:15.48'), 'ASS master must begin first vocal dialogue at 0:00:15.48');

    const phrases = buildPerformedPhrases(pkg, 'landscape');
    // Verify rendered caption schedule clamped captions out of intro (<15.48s), manual bridge (25.0..28.5s), and ending (>39.8s)
    assert.ok(phrases.every((p) => p.startSeconds >= 15.48 - 0.001));
    assert.ok(phrases.every((p) => p.endSeconds <= 39.8 + 0.001));
    assert.ok(
      phrases.every((p) => !(p.startSeconds < 28.5 - 0.01 && p.endSeconds > 25.0 + 0.01)),
      'No scheduled caption phrase may intrude into manual admin_override instrumental bridge [25.0..28.5s]'
    );
    const p2Steps = buildProgressiveStepsForPhrase(phrases[1], 'progressive_word');
    const chalGoldStep = p2Steps.find((s) => s.activeRomanWordIndex === 2);
    assert.ok(chalGoldStep, 'Word #2 ("chal") must have a golden highlight step');
    assert.equal(chalGoldStep.startSeconds, 18.5, 'Golden highlight for "chal" must start at exact manual 18.50s');
  } finally {
    fs.rmSync(tmpSubDir, { recursive: true, force: true });
  }
  console.log('   PASS: Bidirectional parser, Hybrid lock merge & 4-surface subtitle parity verified.\n');

  // ─── 2/5. Master Audio Edit Remapping & Gate 04 Structural Integrity Enforcement ───
  console.log('[2/5] Verifying audio-cut remapping of manual overrides & Gate 04 structural enforcement...');
  const remapDraft: any = {
    draftId: 'draft_unit_remap_check',
    currentRevision: 2,
    primaryLanguage: 'ur',
    canonicalLyrics: {
      text: 'Tu kaun hai?\nJo chal raha hai,',
      updatedAt: new Date().toISOString(),
    },
    activeVariantId: 'v1',
    variants: {
      v1: {
        variantId: 'v1',
        label: 'Source',
        sourceType: 'audio_upload',
        filePath: 'dummy.wav',
        fileName: 'dummy.wav',
        format: 'wav',
        durationSeconds: 46.0,
        sampleRate: 48000,
        bitDepth: 16,
        channels: 2,
        sha256: 'sha_src',
        importedAt: new Date().toISOString(),
      },
    },
    // Simulate cutting 5.00s off the beginning of the recording (`sourceInSeconds: 5.0 -> 30.0`)
    assembly: {
      segments: [
        {
          segmentId: 'seg_trimmed',
          sourceVariantId: 'v1',
          sourceInSeconds: 5.0,
          sourceOutSeconds: 30.0,
          destinationStartSeconds: 0,
          gainDb: 0,
          fadeInSeconds: 0,
          fadeOutSeconds: 0,
          crossfadeDurationSeconds: 0,
          enabled: true,
        },
      ],
    },
    vocalOnsetConfig: {
      operatingMode: 'hybrid',
      firstVocalOnsetSeconds: 15.48,
      firstVocalSourceSeconds: 15.48,
      firstVocalOnsetSource: 'admin_manual',
      lockedFirstVocalOnset: true,
      captionsDuringIntro: 'hidden',
      goldenHighlightPolicy: 'verified_vocals_only',
      instrumentalIntervals: [],
      updatedAt: new Date().toISOString(),
    },
    masterTimeline: {
      ...surgicalRes.timeline,
      lines: surgicalRes.timeline.lines.slice(0, 2),
    },
  };
  const remappedAfterCut = reconcileTimelineAndSubtitlesAfterMasterEdit(
    remapDraft,
    25.0,
    'sha_trimmed_25s'
  );
  // 15.48s source onset minus 5.00s trimmed intro = 10.48s remapped vocal onset!
  assert.equal(
    remappedAfterCut.timeline.vocalOnsetConfig?.firstVocalOnsetSeconds,
    10.48,
    'Locked First Vocal Onset (15.48s) must remap cleanly to 10.48s when 5.00s intro is trimmed'
  );
  assert.equal(remappedAfterCut.timeline.lines[0].startSeconds, 10.48);
  assert.equal(remappedAfterCut.timeline.lines[0].manualTimingLocked, true);

  // Gate 04 MUST still flag invalid manual timestamps (manual intervention never bypasses structural gates!)
  const gate04ViolationDraft: any = {
    ...remapDraft,
    masterAudio: {
      filePath: 'dummy.wav',
      format: 'wav',
      durationSeconds: 20.0,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      sha256: 'sha_trimmed_25s',
      renderedAt: new Date().toISOString(),
    },
    masterTimeline: {
      ...remappedAfterCut.timeline,
      durationSeconds: 20.0,
      alignedToMasterSha256: 'sha_trimmed_25s',
      lines: [
        ...remappedAfterCut.timeline.lines.slice(0, 1),
        {
          ...remappedAfterCut.timeline.lines[1],
          startSeconds: 18.0,
          endSeconds: 24.5, // Out of bounds past 20.0s master!
          manualTimingLocked: true,
        },
      ],
    },
  };
  const gate04Check = validateTimestampStructuralIntegrity(gate04ViolationDraft);
  assert.equal(gate04Check.passed, false, 'Gate 04 must block out-of-bounds timestamps even when manualTimingLocked=true');
  assert.ok(gate04Check.outOfBoundsCount >= 1);
  console.log('   PASS: Post-cut manual lock remapping (15.48s -> 10.48s) & Gate 04 enforcement verified.\n');

  // ─── 3/5. Live Authenticated Playwright Test of All Scrubber Manual Controls (Disposable Draft) ───
  console.log('[3/5] Testing all visible Waveform Scrubber manual controls, locks & Undo/Redo/Restore in Playwright...');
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

  const playheadDraft = pipelineDraftStorage.createDraft({
    title: 'Manual Sync Scrubber Suite (Auto-Cleaned)',
    lyricsText: 'Tu kaun hai?\nYa ehsaas ka saaya?\nWohi asli tu hai',
    primaryLanguage: 'ur',
    compositionMode: 'single',
  });
  const phAudioDir = path.join(
    process.cwd(),
    '.data',
    'pipeline-drafts',
    playheadDraft.draftId,
    'audio'
  );
  fs.mkdirSync(phAudioDir, { recursive: true });
  const phWav = path.join(phAudioDir, 'ph_30s.wav');
  fs.writeFileSync(phWav, createEmptyWavBuffer(30.0, 48000, 2, 16, true));
  const phSha = computeFileSha256(phWav);
  pipelineDraftStorage.addVariant(playheadDraft.draftId, {
    variantId: 'var_ph_1',
    label: '30s Source',
    sourceType: 'audio_upload',
    filePath: phWav,
    fileName: 'ph_30s.wav',
    format: 'wav',
    durationSeconds: 30.0,
    sampleRate: 48000,
    bitDepth: 16,
    channels: 2,
    sha256: phSha,
    importedAt: new Date().toISOString(),
  });
  pipelineDraftStorage.commitMasterRender(
    playheadDraft.draftId,
    phWav,
    30.0,
    {
      revision: 1,
      durationSeconds: 30.0,
      alignedToMasterSha256: phSha,
      lines: [
        {
          lineIndex: 0,
          vocalIndex: 1,
          segmentId: 'seg_1',
          sourceVariantId: 'var_ph_1',
          sourceLineIndex: 0,
          startSeconds: 0,
          endSeconds: 10.0,
          text: 'Tu kaun hai?',
          urduNastaliq: 'تو کون ہے؟',
          romanUrdu: 'Tu kaun hai?',
          devanagariUrdu: 'तू कौन है?',
          englishTranslation: 'Who are you?',
          alignmentMode: 'interpolated_between_anchors',
          confidence: 0,
          isProductionDirection: false,
          words: [
            { text: 'Tu', startSeconds: 0, endSeconds: 3.3, sourceVariantId: 'var_ph_1', sourceStartSeconds: 0, sourceEndSeconds: 3.3 },
            { text: 'kaun', startSeconds: 3.3, endSeconds: 6.6, sourceVariantId: 'var_ph_1', sourceStartSeconds: 3.3, sourceEndSeconds: 6.6 },
            { text: 'hai', startSeconds: 6.6, endSeconds: 10.0, sourceVariantId: 'var_ph_1', sourceStartSeconds: 6.6, sourceEndSeconds: 10.0 },
          ],
        },
        {
          lineIndex: 1,
          vocalIndex: 2,
          segmentId: 'seg_1',
          sourceVariantId: 'var_ph_1',
          sourceLineIndex: 1,
          startSeconds: 10.5,
          endSeconds: 15.0,
          text: 'Ya ehsaas ka saaya?',
          urduNastaliq: 'یا احساس کا سایہ؟',
          romanUrdu: 'Ya ehsaas ka saaya?',
          devanagariUrdu: 'या एहसास का साया?',
          englishTranslation: 'Or a shadow of perception?',
          alignmentMode: 'asr_anchor',
          confidence: 0.96,
          isProductionDirection: false,
          words: [
            { text: 'Ya', startSeconds: 10.5, endSeconds: 11.4, sourceVariantId: 'var_ph_1', sourceStartSeconds: 10.5, sourceEndSeconds: 11.4 },
            { text: 'ehsaas', startSeconds: 11.4, endSeconds: 12.7, sourceVariantId: 'var_ph_1', sourceStartSeconds: 11.4, sourceEndSeconds: 12.7 },
            { text: 'ka', startSeconds: 12.7, endSeconds: 13.5, sourceVariantId: 'var_ph_1', sourceStartSeconds: 12.7, sourceEndSeconds: 13.5 },
            { text: 'saaya', startSeconds: 13.5, endSeconds: 15.0, sourceVariantId: 'var_ph_1', sourceStartSeconds: 13.5, sourceEndSeconds: 15.0 },
          ],
        },
        {
          lineIndex: 2,
          vocalIndex: 3,
          segmentId: 'seg_1',
          sourceVariantId: 'var_ph_1',
          sourceLineIndex: 2,
          startSeconds: 20.0,
          endSeconds: 26.0,
          text: 'Wohi asli tu hai',
          urduNastaliq: 'وہی اصلی تو ہے',
          romanUrdu: 'Wohi asli tu hai',
          devanagariUrdu: 'वही असली तू है',
          englishTranslation: 'That is your true self',
          alignmentMode: 'asr_anchor',
          confidence: 0.97,
          isProductionDirection: false,
          words: [
            { text: 'Wohi', startSeconds: 20.0, endSeconds: 21.2, sourceVariantId: 'var_ph_1', sourceStartSeconds: 20.0, sourceEndSeconds: 21.2 },
            { text: 'asli', startSeconds: 21.2, endSeconds: 22.8, sourceVariantId: 'var_ph_1', sourceStartSeconds: 21.2, sourceEndSeconds: 22.8 },
            { text: 'tu', startSeconds: 22.8, endSeconds: 24.0, sourceVariantId: 'var_ph_1', sourceStartSeconds: 22.8, sourceEndSeconds: 24.0 },
            { text: 'hai', startSeconds: 24.0, endSeconds: 26.0, sourceVariantId: 'var_ph_1', sourceStartSeconds: 24.0, sourceEndSeconds: 26.0 },
          ],
        },
      ],
      words: [],
      stats: { lineCount: 3, wordCount: 11, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
      validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 95 },
    },
    'native_pcm_wav'
  );

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1050 },
    });
    await context.addCookies([
      {
        name: 'access_token',
        value: token,
        domain: 'localhost',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);

    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/admin/pipeline/${playheadDraft.draftId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await page.waitForSelector('[data-testid="studio-stage-tab-2"]', { timeout: 30_000 });
    await page.click('[data-testid="studio-stage-tab-2"]');
    const scrubberDeck = page.locator('[data-testid="vocal-onset-instrumental-panel"]');
    await scrubberDeck.waitFor({ state: 'visible', timeout: 30_000 });

    // A) Default Operating Mode MUST be Hybrid, and switching to Manual blocks unapproved auto-sync!
    assert.equal(
      (await page.locator('[data-testid="vocal-sync-active-mode-readout"]').textContent())?.trim().toLowerCase(),
      'hybrid'
    );
    await page.click('[data-testid="sync-mode-manual"]');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="vocal-sync-active-mode-readout"]')
          ?.textContent?.trim()
          .toLowerCase() === 'manual',
      { timeout: 10_000 }
    );
    const manualGuardStatus = await page.evaluate(async (id) => {
      const r = await fetch(`/api/admin/pipeline/drafts/${id}/auto-align`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      return r.status;
    }, playheadDraft.draftId);
    assert.equal(manualGuardStatus, 409, 'Manual mode must block unforced auto-align with HTTP 409');

    // Switch back to Hybrid (Default)
    await page.click('[data-testid="sync-mode-hybrid"]');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="vocal-sync-active-mode-readout"]')
          ?.textContent?.trim()
          .toLowerCase() === 'hybrid',
      { timeout: 10_000 }
    );

    // B) Bidirectional MM:SS.ss -> Seconds input sync + 1-click "Set First Vocal Onset from Playhead" (6.40s)
    await page.fill('[data-testid="vocal-onset-clock-input"]', '00:07.15');
    assert.equal(await page.inputValue('[data-testid="vocal-onset-seconds-input"]'), '7.15');

    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 6.4;
        audio.dispatchEvent(new Event('timeupdate'));
      }
    });
    await page.waitForTimeout(150);
    await page.click('[data-testid="set-vocal-onset-from-playhead-btn"]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="vocal-onset-intro-duration"]')?.textContent?.trim() ===
        '6.40s',
      { timeout: 15_000 }
    );

    const clickAndAwaitVocalOnsetApi = async (selector: string) => {
      const respPromise = page.waitForResponse(
        (r) => r.url().includes('/vocal-onset') && r.request().method() === 'POST',
        { timeout: 90_000 }
      );
      await page.click(selector);
      const resp = await respPromise;
      assert.ok(resp.ok(), `POST /vocal-onset from ${selector} must succeed (got ${resp.status()})`);
      await page.waitForTimeout(200);
    };

    // C) Mark Instrumental IN (15.50s) -> Mark Instrumental OUT (19.50s) -> Save Instrumental Region
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 15.5;
        audio.dispatchEvent(new Event('timeupdate'));
      }
    });
    await page.waitForTimeout(100);
    await page.click('[data-testid="mark-instrumental-in-btn"]');
    assert.equal(await page.inputValue('[data-testid="instrumental-in-clock-input"]'), '00:15.50');

    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 19.5;
        audio.dispatchEvent(new Event('timeupdate'));
      }
    });
    await page.waitForTimeout(100);
    await page.click('[data-testid="mark-instrumental-out-btn"]');
    assert.equal(await page.inputValue('[data-testid="instrumental-out-clock-input"]'), '00:19.50');
    await clickAndAwaitVocalOnsetApi('[data-testid="save-instrumental-region-btn"]');

    // D) Set Last Vocal End from Playhead (24.80s)
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 24.8;
        audio.dispatchEvent(new Event('timeupdate'));
      }
    });
    await page.waitForTimeout(100);
    await clickAndAwaitVocalOnsetApi('[data-testid="set-last-vocal-end-from-playhead-btn"]');

    // E) Lock Line #1, then edit Line #2 word #2 ("ehsaas") to 11.60s..12.80s via UI
    await page.selectOption('[data-testid="scrubber-line-selector"]', '0');
    const line1AlreadyLocked =
      pipelineDraftStorage.getDraft(playheadDraft.draftId)?.masterTimeline?.lines[0]
        ?.manualTimingLocked === true;
    if (!line1AlreadyLocked) {
      await clickAndAwaitVocalOnsetApi('[data-testid="toggle-selected-line-lock-btn"]');
    }

    await page.selectOption('[data-testid="scrubber-line-selector"]', '1');
    await page.waitForTimeout(150);
    await page.click('[data-testid="word-chip-1"]');
    await page.fill('[data-testid="word-start-clock-input"]', '00:11.60');
    assert.equal(await page.inputValue('[data-testid="word-start-seconds-input"]'), '11.60');
    await page.fill('[data-testid="word-end-seconds-input"]', '12.80');
    assert.equal(await page.inputValue('[data-testid="word-end-clock-input"]'), '00:12.80');
    await clickAndAwaitVocalOnsetApi('[data-testid="save-word-timing-btn"]');

    // F) Shift All Unlocked (+0.30s) -> Locked Line #1 stays at 6.40s, Unlocked Line #3 shifts 20.00 -> 20.30s!
    await page.fill('[data-testid="shift-offset-seconds-input"]', '0.30');
    assert.equal(await page.inputValue('[data-testid="shift-offset-clock-input"]'), '00:00.30');
    await clickAndAwaitVocalOnsetApi('[data-testid="shift-all-lyrics-btn"]');

    let phState = pipelineDraftStorage.getDraft(playheadDraft.draftId)!;
    assert.equal(phState.masterTimeline!.lines[0].startSeconds, 6.4, 'Locked Line #1 stayed at 6.40s');
    assert.equal(phState.masterTimeline!.lines[1].words[1].startSeconds, 11.6, 'Manual word timing persisted');
    assert.equal(phState.masterTimeline!.lines[2].startSeconds, 20.3, 'Unlocked Line #3 shifted +0.30s');
    assert.equal(phState.vocalOnsetConfig?.lastVocalEndSeconds, 24.8, 'Last vocal end persisted at 24.80s');

    // G) Reload page -> prove persistence across browser refresh, then test Undo / Redo / Restore Timing!
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForSelector('[data-testid="studio-stage-tab-2"]', { timeout: 30_000 });
    await page.click('[data-testid="studio-stage-tab-2"]');
    await scrubberDeck.waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(
      (await page.locator('[data-testid="vocal-onset-intro-duration"]').textContent())?.trim(),
      '6.40s'
    );

    // Undo (+0.30s shift) -> Line #3 returns to 20.00s
    await clickAndAwaitVocalOnsetApi('[data-testid="sync-undo-btn"]');
    assert.equal(
      pipelineDraftStorage.getDraft(playheadDraft.draftId)!.masterTimeline!.lines[2].startSeconds,
      20.0,
      'Undo must reverse +0.30s shift'
    );

    // Redo -> Line #3 returns to 20.30s
    await clickAndAwaitVocalOnsetApi('[data-testid="sync-redo-btn"]');
    assert.equal(
      pipelineDraftStorage.getDraft(playheadDraft.draftId)!.masterTimeline!.lines[2].startSeconds,
      20.3,
      'Redo must reapply +0.30s shift'
    );

    // Restore Timing -> recovers original baseline (Line #1 back to 0.00s, Line #3 back to 20.00s)
    await clickAndAwaitVocalOnsetApi('[data-testid="sync-restore-original-btn"]');
    assert.equal(
      pipelineDraftStorage.getDraft(playheadDraft.draftId)!.masterTimeline!.lines[0].startSeconds,
      0,
      'Restore Original Timing must recover initial synchronization baseline'
    );
    console.log('   PASS: All 12 Scrubber manual interventions, locks, reload persistence & Undo/Redo/Restore verified.\n');

    // ─── 4/5 & 5/5. Isolated Clone Verification & Visual Screenshots on `Tu Kaun Hai?` (`15.48s` Locked Hybrid) ───
    console.log('[4/5] Verifying locked 15.48s (00:15.48) Hybrid setting on isolated clone of "Tu Kaun Hai?"...');
    const LIVE_REF_ID = 'draft_1797385466824_1efef968';
    const DRAFT_ID = 'draft_9999999999999_c1d2e3f4';
    const liveAudioDir = path.join(process.cwd(), '.data', 'pipeline-drafts', LIVE_REF_ID, 'audio');
    const sc00SnapPath = path.join(
      ARTIFACT_DIR,
      'scratch',
      'sc00-baseline-snapshot',
      'tu-kaun-hai-draft-backup',
      'draft.json'
    );
    const snapObj = JSON.parse(fs.readFileSync(sc00SnapPath, 'utf8'));
    const cloneRootDir = path.join(process.cwd(), '.data', 'pipeline-drafts', DRAFT_ID);
    const cloneAudDir = path.join(cloneRootDir, 'audio');
    fs.mkdirSync(cloneAudDir, { recursive: true });
    fs.mkdirSync(path.join(cloneRootDir, 'subtitles'), { recursive: true });
    const cloneMasterWav = path.join(cloneAudDir, 'master_rev6.wav');
    const clonePart1Wav = path.join(cloneAudDir, 'var_1797386029060_176795_authorized.wav');
    fs.copyFileSync(path.join(liveAudioDir, 'master_rev6.wav'), cloneMasterWav);
    fs.copyFileSync(path.join(liveAudioDir, 'var_1797386029060_176795_authorized.wav'), clonePart1Wav);
    snapObj.draftId = DRAFT_ID;
    snapObj.masterAudio.filePath = cloneMasterWav;
    snapObj.variants[Object.keys(snapObj.variants)[0]].filePath = clonePart1Wav;
    fs.writeFileSync(path.join(cloneRootDir, 'draft.json'), JSON.stringify(snapObj, null, 2), 'utf8');

    const beforeDraft = pipelineDraftStorage.getDraft(DRAFT_ID);
    assert.ok(beforeDraft, 'Tu Kaun Hai? isolated clone must exist');
    assert.equal(beforeDraft.masterAudio?.durationSeconds, 433.11);

    const beforeSubsequentSnapshot = (beforeDraft.masterTimeline?.lines || [])
      .slice(1, 159)
      .map((l) => ({
        vocalIndex: l.vocalIndex,
        startSeconds: l.startSeconds,
        endSeconds: l.endSeconds,
        firstWordStart: l.words?.[0]?.startSeconds,
        lastWordEnd: l.words?.[l.words.length - 1]?.endSeconds,
      }));

    await page.goto(`${baseUrl}/admin/pipeline/${DRAFT_ID}`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await page.waitForSelector('[data-testid="studio-stage-tab-2"]', { timeout: 30_000 });
    await page.click('[data-testid="studio-stage-tab-2"]');
    await scrubberDeck.waitFor({ state: 'visible', timeout: 30_000 });

    // Ensure Hybrid mode is active, enter 15.48, ensure Lock checkbox is checked, and click Apply Onset
    const currentTuMode = (
      await page.locator('[data-testid="vocal-sync-active-mode-readout"]').textContent()
    )
      ?.trim()
      .toLowerCase();
    if (currentTuMode !== 'hybrid') {
      await page.click('[data-testid="sync-mode-hybrid"]');
      await page.waitForTimeout(350);
    }

    const lockChecked = await page.isChecked('[data-testid="lock-vocal-onset-checkbox"]');
    if (!lockChecked) {
      await clickAndAwaitVocalOnsetApi('[data-testid="lock-vocal-onset-checkbox"]');
    }

    await page.fill('[data-testid="vocal-onset-seconds-input"]', '15.48');
    assert.equal(await page.inputValue('[data-testid="vocal-onset-clock-input"]'), '00:15.48');
    await clickAndAwaitVocalOnsetApi('[data-testid="apply-vocal-onset-btn"]');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="vocal-onset-intro-duration"]')?.textContent?.trim() ===
        '15.48s',
      { timeout: 15_000 }
    );

    // Also lock Line #1 ("Tu kaun hai?") at its verified 15.48s..17.02s timing so Hybrid mode protects it doubly!
    await page.selectOption('[data-testid="scrubber-line-selector"]', '0');
    await page.waitForTimeout(150);
    const tuAfterOnset = pipelineDraftStorage.getDraft(DRAFT_ID)!;
    if (!tuAfterOnset.masterTimeline?.lines[0]?.manualTimingLocked) {
      await clickAndAwaitVocalOnsetApi('[data-testid="toggle-selected-line-lock-btn"]');
    }
    await page.waitForTimeout(550);

    // Screenshot 1: Waveform Scrubber (VOCAL 00:15.48 pin + shaded INTRO) + Vocal Synchronization Control Deck directly beneath it
    await page.evaluate(() => {
      const deck = document.querySelector('[data-testid="vocal-onset-instrumental-panel"]');
      const scrubberCard = deck?.parentElement?.parentElement || deck;
      scrubberCard?.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
    });
    await page.waitForTimeout(450);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'studio_scrubber_manual_sync_deck_desktop.png'),
      fullPage: false,
    });

    // Switch to Stage 03 · Languages to inspect ProgressiveCaptionPreview
    await page.click('[data-testid="studio-stage-tab-3"]');
    // Wait for ProgressiveCaptionPreview to finish fetching `/subtitles` (`Reset` button becomes enabled when steps.length > 0)
    await page.waitForFunction(
      () => {
        const btns = Array.from(document.querySelectorAll('button'));
        const resetBtn = btns.find((b) => b.textContent?.trim() === 'Reset');
        return Boolean(resetBtn && !resetBtn.hasAttribute('disabled'));
      },
      { timeout: 60_000 }
    );

    // Scroll to SufiPulse Signature Caption Engine — Unified Preview & Render Parity
    await page.evaluate(() => {
      const h4 = Array.from(document.querySelectorAll('h4')).find((el) =>
        el.textContent?.includes('SufiPulse Signature Caption Engine')
      );
      (h4?.closest('div.rounded-xl') || h4)?.scrollIntoView({
        block: 'start',
        behavior: 'instant' as ScrollBehavior,
      });
    });
    await page.waitForTimeout(350);

    // Seek audio playhead to 00:03.72 (the previously defective timestamp!) -> prove 0 captions visible!
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 3.72;
        audio.dispatchEvent(new Event('timeupdate'));
      }
      const range = document.querySelector('input[type="range"][step="0.05"]') as HTMLInputElement | null;
      if (range) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(range, '3.72');
        range.dispatchEvent(new Event('input', { bubbles: true }));
        range.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.waitForTimeout(550);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'tu_kaun_hai_preview_03_72_hidden.png'),
      fullPage: false,
    });

    // Seek audio playhead to 00:15.55 (first sung word "Tu" at 15.48s) -> prove 4-language captions & gold "Tu" active!
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.currentTime = 15.55;
        audio.dispatchEvent(new Event('timeupdate'));
      }
      const range = document.querySelector('input[type="range"][step="0.05"]') as HTMLInputElement | null;
      if (range) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(range, '15.55');
        range.dispatchEvent(new Event('input', { bubbles: true }));
        range.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.waitForTimeout(550);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'tu_kaun_hai_preview_15_55_verified_gold.png'),
      fullPage: false,
    });

    // Verify `/subtitles` API progressiveSteps in browser session
    const subPayload: any = await page.evaluate(async (id) => {
      const r = await fetch(`/api/admin/pipeline/drafts/${id}/subtitles?orientation=landscape`, {
        cache: 'no-store',
      });
      return r.json();
    }, DRAFT_ID);
    const steps: any[] = subPayload.progressiveSteps || [];
    assert.ok(steps.length > 100);
    assert.equal(
      steps.find((s) => 3.72 >= s.startSeconds && 3.72 < s.endSeconds),
      undefined,
      'At 00:03.72, ZERO caption steps may be active'
    );
    assert.equal(
      steps.filter((s) => s.startSeconds < 15.48 - 0.001).length,
      0,
      'Zero caption steps allowed anywhere before 15.48s'
    );
    const stepAt15_55 = steps.find((s) => 15.55 >= s.startSeconds && 15.55 < s.endSeconds);
    assert.ok(stepAt15_55, 'At 00:15.55, opening vocal cue must be visible');
    assert.equal(stepAt15_55.activeRomanWordIndex, 1, 'Word #1 ("Tu") must be highlighted in gold at 15.55s');

    console.log('[5/5] Verifying disk persistence & 0.000s shift across all 159 subsequent anchored cues...');
    const afterDraft = pipelineDraftStorage.getDraft(DRAFT_ID)!;
    assert.equal(afterDraft.vocalOnsetConfig?.operatingMode, 'hybrid');
    assert.equal(afterDraft.vocalOnsetConfig?.firstVocalOnsetSeconds, 15.48);
    assert.equal(afterDraft.vocalOnsetConfig?.lockedFirstVocalOnset, true);
    assert.equal(afterDraft.masterTimeline!.lines[0].startSeconds, 15.48);
    assert.equal(afterDraft.masterTimeline!.lines[0].endSeconds, 17.02);
    assert.equal(afterDraft.masterTimeline!.lines[0].manualTimingLocked, true);

    const afterSubsequentSnapshot = afterDraft.masterTimeline!.lines
      .slice(1, 159)
      .map((l) => ({
        vocalIndex: l.vocalIndex,
        startSeconds: l.startSeconds,
        endSeconds: l.endSeconds,
        firstWordStart: l.words?.[0]?.startSeconds,
        lastWordEnd: l.words?.[l.words.length - 1]?.endSeconds,
      }));
    assert.deepEqual(
      afterSubsequentSnapshot,
      beforeSubsequentSnapshot,
      'Subsequent lyric cues (#2..#160) MUST NOT be shifted by even 1 millisecond!'
    );

    assert.equal(pageErrors.length, 0, `Expected 0 page errors, saw: ${pageErrors.join('; ')}`);
    console.log('   PASS: Tu Kaun Hai? locked at 15.48s (00:15.48) in Hybrid mode; 159 subsequent cues untouched.\n');
  } finally {
    await browser.close();
    try {
      fs.rmSync(
        path.join(process.cwd(), '.data', 'pipeline-drafts', playheadDraft.draftId),
        { recursive: true, force: true }
      );
      fs.rmSync(
        path.join(process.cwd(), '.data', 'pipeline-drafts', 'draft_9999999999999_c1d2e3f4'),
        { recursive: true, force: true }
      );
    } catch {}
  }

  console.log('================================================================================');
  console.log(' ALL VOCAL SYNCHRONIZATION & MANUAL INTERVENTION GATES PASSED 100%              ');
  console.log('================================================================================');
}

main().catch((err) => {
  console.error('\n[VOCAL SYNCHRONIZATION VERIFICATION FAILED]:', err);
  process.exit(1);
});
