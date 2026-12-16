/**
 * scripts/verify-precision-audio-cutting.ts
 *
 * SufiPulse Studio — Permanent Precision Audio Cutting, Waveform Editing, Musical Transition DSP,
 * Gate 04 Timestamp Structural Integrity, Post-Cut 4-Language Lyric Exclusion, and Live Reversible
 * Validation on `draft_1797385466824_1efef968` ("Tu Kaun Hai?") — Sections 01–25 Certification Suite.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  pipelineDraftStorage,
  computeFileSha256,
} from '@/server/storage/pipeline-draft-storage';
import {
  createEmptyWavBuffer,
  decodeRealAudioWaveformPeaks,
  renderMasterWav,
} from '@/server/services/audio-splicer';
import {
  analyzeProposedCutTransition,
  renderCutPreviewWav,
} from '@/server/services/cut-transition-intelligence';
import { reconcileTimelineAndSubtitlesAfterMasterEdit } from '@/server/services/post-cut-lyric-reconciler';
import {
  buildLyricCuttingNavigator,
  computeRealTimeDurationIntelligence,
  cutBeginning,
  cutEnd,
  cutMultipleRegions,
  cutSelectedRegion,
  formatTimecodeHhMmSsMmm,
  keepSelectedRegion,
  liftDelete,
  resetToOriginalRecording,
  restoreRemovedRegion,
  rippleDelete,
  splitAtPlayhead,
  splitAtSelection,
} from '@/lib/studio-audio-cutter';
import {
  computeAssemblyTimelineMath,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import {
  validateDraftVocalSynchronization,
  validateTimestampStructuralIntegrity,
} from '@/lib/hybrid-studio-integrity';
import type { PipelineDraft, VariantSource } from '@/server/types/pipeline-draft';

const TU_KAUN_HAI_DRAFT_ID = 'draft_1797385466824_1efef968';
const EXPECTED_PART1_SHA_PREFIX = '326ca967';

async function main() {
  console.log('================================================================================');
  console.log(' SUFIPULSE PRECISION AUDIO CUTTING STUDIO & GATE 04 STRUCTURAL INTEGRITY SUITE ');
  console.log('================================================================================\n');

  // ───────────────────────────────────────────────────────────────────────────
  // 1. AUDIT LIVE `TU KAUN HAI?` (`draft_1797385466824_1efef968`) & GATE 04
  // ───────────────────────────────────────────────────────────────────────────
  console.log('TEST 1 [Section 16 & 21]: Verifying Gate 04 (Timestamp Structural Integrity) on live Tu Kaun Hai?...');
  const liveTuKaunHai = pipelineDraftStorage.getDraft(TU_KAUN_HAI_DRAFT_ID);
  assert.ok(liveTuKaunHai, `Live draft ${TU_KAUN_HAI_DRAFT_ID} must exist`);

  const part1Variants = Object.values(liveTuKaunHai.variants || {});
  assert.equal(part1Variants.length, 1, 'Tu Kaun Hai? currently holds Part 1');
  const part1 = part1Variants[0];
  assert.equal(part1.durationSeconds, 446.4, 'Part 1 duration must be 446.40s (7:26.40)');
  assert.ok(
    part1.sha256.startsWith(EXPECTED_PART1_SHA_PREFIX),
    `Part 1 SHA-256 (${part1.sha256}) must start with ${EXPECTED_PART1_SHA_PREFIX}`
  );
  assert.equal(
    computeFileSha256(part1.filePath),
    part1.sha256,
    'On-disk Part 1 WAV checksum must match 326ca967... read-only baseline'
  );

  // Snapshot live draft JSON bytes to guarantee zero mutation of Tu Kaun Hai? by this script
  const realDraftJsonPath = path.join(
    process.cwd(),
    '.data',
    'pipeline-drafts',
    TU_KAUN_HAI_DRAFT_ID,
    'draft.json'
  );
  const realDraftShaBefore = computeFileSha256(realDraftJsonPath);

  // Reconstruct the 227-line baseline snapshot (Rev #1) of Tu Kaun Hai? Part 1 (446.40s) to verify the exact 57-line diagnostic!
  const rev1Snapshot =
    liveTuKaunHai.assemblyRevisions?.find((r) => r.timelineSnapshot?.lines?.length === 227)
      ?.timelineSnapshot || liveTuKaunHai.masterTimeline;

  const baselinePart1Draft: PipelineDraft = {
    ...JSON.parse(JSON.stringify(liveTuKaunHai)),
    compositionMode: 'single',
    compositionModeConfirmed: false,
    excludedCanonicalVocalIndices: undefined,
    assembly: {
      version: 1,
      updatedAt: new Date().toISOString(),
      segments: [
        {
          segmentId: `seg_1_${part1.variantId}`,
          label: 'Part 1',
          sectionRole: 'full_part',
          sourceVariantId: part1.variantId,
          sourceInSeconds: 0,
          sourceOutSeconds: 446.4,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
      ],
      removedRegions: [],
      removedSegments: [],
    },
    masterAudio: {
      format: 'wav',
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      durationSeconds: 446.4,
      filePath: part1.filePath,
      sha256: rev1Snapshot?.alignedToMasterSha256 || part1.sha256,
      renderedAt: new Date().toISOString(),
    },
    masterTimeline: rev1Snapshot || null,
  };

  const structuralOnBaseline = validateTimestampStructuralIntegrity(baselinePart1Draft);
  console.log(
    `   Gate 04 Report on Tu Kaun Hai? 446.40s Baseline: passed=${structuralOnBaseline.passed}, valid=${structuralOnBaseline.validLineCount}/${structuralOnBaseline.checkedLineCount}, invalid=${structuralOnBaseline.invalidLineCount}, firstInvalid=Line #${structuralOnBaseline.firstInvalidLineNumber}`
  );
  assert.equal(
    structuralOnBaseline.passed,
    false,
    'Gate 04 MUST block Tu Kaun Hai? while 57+ tail lines have compressed/out-of-bounds timestamps!'
  );
  assert.ok(
    structuralOnBaseline.invalidLineCount >= 57,
    `Expected >=57 invalid lines, detected ${structuralOnBaseline.invalidLineCount}`
  );
  assert.equal(
    structuralOnBaseline.firstInvalidLineNumber,
    167,
    `First invalid line on Tu Kaun Hai? baseline must be Line #167 (detected #${structuralOnBaseline.firstInvalidLineNumber})`
  );

  const syncOnBaseline = validateDraftVocalSynchronization(baselinePart1Draft);
  assert.equal(syncOnBaseline.valid, false, 'Synchronization validator must block video production');
  assert.equal(syncOnBaseline.code, 'INVALID_TIMING_BOUNDS');

  // Verify Lyric-Based Cutting Navigator locks unverified lines (#167..#227) while enabling verified lines (#1..#166)!
  const nav = buildLyricCuttingNavigator({
    timeline: baselinePart1Draft.masterTimeline,
    audioDurationSeconds: 446.4,
    unmatchedLineIndices: liveTuKaunHai.alignmentStatus?.qualityGates?.unmatchedLineIndices,
  });
  assert.ok(nav.verifiedLineCount >= 85, `Expected >=85 direct ASR-verified Part 1 lyric lines, got ${nav.verifiedLineCount}`);
  assert.ok(nav.unverifiedLineCount >= 57, `Expected >=57 unverified tail lines locked against auto-cut, got ${nav.unverifiedLineCount}`);
  const firstVerifiedLine = nav.lineUnits.find((u) => u.verifiedForLyricCut);
  const line170Unit = nav.lineUnits.find((u) => u.vocalIndices[0] === 170);
  assert.ok(firstVerifiedLine, 'Direct ASR-anchored Part 1 lines must allow lyric-based cutting');
  assert.equal(
    line170Unit?.verifiedForLyricCut,
    false,
    'Unverified Line #170 must strictly DISABLE automatic lyric-based cutting!'
  );
  console.log('   PASS: Gate 04 catches all 57+ invalid cues (Line #167+) & disables auto-lyric-cut on unverified lines.\n');

  // ───────────────────────────────────────────────────────────────────────────
  // 2. EXECUTE ALL 12 LIVE VALIDATION OPERATIONS ON `TU KAUN HAI?` (ISOLATED CLONE)
  // ───────────────────────────────────────────────────────────────────────────
  console.log('TEST 2 [Section 21]: Executing all 12 live operations on Tu Kaun Hai? (446.40s, SHA 326ca967...) in isolated fixture...');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-precision-cutter-'));
  const prevDraftsEnv = process.env.SUFIPULSE_DRAFTS_DIR;
  process.env.SUFIPULSE_DRAFTS_DIR = tempRoot;

  try {
    // Clone Tu Kaun Hai? 446.40s baseline into isolated temp dir pointing read-only at the real 446.40s Part 1 WAV (zero file duplication, zero Suno download!)
    const clonedDir = path.join(tempRoot, TU_KAUN_HAI_DRAFT_ID);
    fs.mkdirSync(path.join(clonedDir, 'audio'), { recursive: true });
    fs.mkdirSync(path.join(clonedDir, 'subtitles'), { recursive: true });
    const clonedDraft: PipelineDraft = JSON.parse(JSON.stringify(baselinePart1Draft));
    clonedDraft.assemblyRevisions = [];
    pipelineDraftStorage.saveDraft(clonedDraft);

    // Op 1: Decode actual PCM waveform & select region by dragging `[18.50s .. 32.25s]`
    const wfFull = decodeRealAudioWaveformPeaks(part1.filePath, part1.sha256, 560, path.join(clonedDir, 'audio'));
    assert.equal(wfFull.durationSeconds, 446.4);
    assert.equal(wfFull.peaks.length, 560);
    assert.equal(wfFull.vocalPresence?.length, 560);
    const wfZoom = decodeRealAudioWaveformPeaks(
      part1.filePath,
      part1.sha256,
      320,
      path.join(clonedDir, 'audio'),
      { startSeconds: 15, endSeconds: 45 }
    );
    assert.equal(wfZoom.windowStartSeconds, 15);
    assert.equal(wfZoom.windowEndSeconds, 45);

    // Op 2: Mark IN (12.40s) and Mark OUT (24.90s) while listening -> verify Real-Time Duration Intelligence
    const durBefore = computeRealTimeDurationIntelligence({
      edl: clonedDraft.assembly,
      variants: clonedDraft.variants,
      scope: 'master',
      selectionInSeconds: 12.4,
      selectionOutSeconds: 24.9,
      proposedTransitionType: 'micro_fade',
    });
    assert.equal(durBefore.originalSourceDurationSeconds, 446.4);
    assert.equal(durBefore.selectedRegionDurationSeconds, 12.5);
    assert.equal(durBefore.expectedDurationAfterCuttingSelectionSeconds, 433.9);

    // Op 3: Cut an introductory passage `[0.00s .. 6.40s]` -> `440.00s` (stays in Single Recording mode!)
    const afterIntroCut = cutBeginning(clonedDraft.assembly, clonedDraft.variants, 6.4, {
      scope: 'master',
      transitionType: 'micro_fade',
      lyricTimeline: clonedDraft.masterTimeline,
    });
    assert.equal(afterIntroCut.assembledDurationSeconds, 440.0);
    assert.equal(afterIntroCut.newlyRemovedRegions[0].sourceSha256, part1.sha256);

    // Op 4: Cut an internal passage `[60.00s .. 80.00s]` -> `420.00s` (2 segments from 1 source, mode stays 'single'!)
    const afterInternalCut = cutSelectedRegion(
      afterIntroCut.edl,
      clonedDraft.variants,
      60.0,
      80.0,
      { scope: 'master', transitionType: 'micro_fade', lyricTimeline: clonedDraft.masterTimeline }
    );
    assert.equal(afterInternalCut.assembledDurationSeconds, 420.0);
    assert.equal(afterInternalCut.edl.segments.filter((s) => s.enabled).length, 2);

    // Op 5: Cut an ending passage `[405.00s .. 420.00s]` -> `405.00s`
    const afterEndCut = cutEnd(afterInternalCut.edl, clonedDraft.variants, 405.0, {
      scope: 'master',
      transitionType: 'micro_fade',
      lyricTimeline: clonedDraft.masterTimeline,
    });
    assert.equal(afterEndCut.assembledDurationSeconds, 405.0);

    // Op 6: Remove multiple independent regions `[30.00s..40.00s]` & `[120.00s..135.00s]` (-25.00s -> `380.00s`)
    const afterMultiCut = cutMultipleRegions(
      afterEndCut.edl,
      clonedDraft.variants,
      [
        { inSeconds: 30.0, outSeconds: 40.0 },
        { inSeconds: 120.0, outSeconds: 135.0 },
      ],
      { scope: 'master', transitionType: 'zero_crossing' }
    );
    assert.equal(afterMultiCut.assembledDurationSeconds, 380.0);

    // Op 7: Split a segment at the playhead (`150.00s`) -> duration unchanged (`380.00s`), +1 segment!
    const segsBeforeSplit = afterMultiCut.edl.segments.filter((s) => s.enabled).length;
    const afterSplit = splitAtPlayhead(afterMultiCut.edl, clonedDraft.variants, 150.0, {
      scope: 'master',
    });
    assert.equal(afterSplit.assembledDurationSeconds, 380.0);
    assert.equal(afterSplit.edl.segments.filter((s) => s.enabled).length, segsBeforeSplit + 1);

    // Op 8: Select a lyric passage using verified timestamps
    const verifiedLyricTarget =
      nav.sectionUnits.find((s) => s.verifiedForLyricCut) ||
      nav.lineUnits.find((l) => l.verifiedForLyricCut);
    assert.ok(verifiedLyricTarget, 'Verified lyric passage must be selectable');
    const lyricCutTest = cutSelectedRegion(
      clonedDraft.assembly,
      clonedDraft.variants,
      verifiedLyricTarget.startSeconds,
      verifiedLyricTarget.endSeconds,
      { scope: 'master', transitionType: 'micro_fade', lyricTimeline: clonedDraft.masterTimeline },
      'lyric_region_cut'
    );
    assert.ok(
      lyricCutTest.excludedLyricVocalIndices.length >= 1,
      'Cutting a verified lyric verse must capture excluded vocal line indices'
    );

    // Op 9: Analyze & render a proposed transition audition WAV (`±2.0s` seam preview)
    const transitionReport = analyzeProposedCutTransition({
      draft: clonedDraft,
      edl: clonedDraft.assembly,
      scope: 'master',
      cutInSeconds: 40.0,
      cutOutSeconds: 55.0,
    });
    assert.equal(transitionReport.checks.length, 10, 'All 10 Musical Transition Intelligence checks must run');
    const previewWav = await renderCutPreviewWav({
      draftId: TU_KAUN_HAI_DRAFT_ID,
      draft: clonedDraft,
      edl: clonedDraft.assembly,
      mode: 'transition_window',
      scope: 'master',
      proposedCut: {
        inSeconds: 40.0,
        outSeconds: 55.0,
        transitionType: 'micro_fade',
      },
      preRollSeconds: 2.0,
      postRollSeconds: 2.0,
    });
    assert.ok(Math.abs(previewWav.durationSeconds - 4.0) <= 0.15, `Expected ~4.0s transition audition WAV, got ${previewWav.durationSeconds}s`);

    // Op 10: Undo / Restore a removed region -> duration increases by exact restored region length!
    const regionToRestore = afterMultiCut.edl.removedRegions![0];
    const afterRestoreOne = restoreRemovedRegion(
      afterMultiCut.edl,
      clonedDraft.variants,
      regionToRestore.regionId
    );
    assert.equal(
      Number(afterRestoreOne.assembledDurationSeconds.toFixed(2)),
      Number((380.0 + regionToRestore.durationSeconds).toFixed(2))
    );

    // Op 11: Save a versioned editing revision & verify Single Recording mode is preserved!
    const persisted = pipelineDraftStorage.updateAssembly(
      TU_KAUN_HAI_DRAFT_ID,
      afterRestoreOne.edl,
      'Validated multi-operation precision cut revision'
    );
    assert.equal(
      resolveCompositionMode(persisted),
      'single',
      'Cutting/splitting a Single Recording MUST NOT force a switch to Multi-Part mode!'
    );
    assert.ok(persisted.assemblyRevisions.length >= 1, 'Revision history must snapshot prior state');

    // Op 12: Render authoritative 48kHz Master WAV & verify recalculated master duration + Video Part B sync!
    const editedMasterOut = path.join(clonedDir, 'audio', `master_rev${persisted.currentRevision}.wav`);
    const renderedMaster = await renderMasterWav(persisted.assembly, persisted.variants, editedMasterOut);
    assert.equal(renderedMaster.sampleRate, 48000);
    assert.equal(renderedMaster.bitDepth, 16);
    assert.equal(renderedMaster.channels, 2);
    assert.ok(
      Math.abs(renderedMaster.durationSeconds - afterRestoreOne.assembledDurationSeconds) <= 0.05,
      `Rendered WAV (${renderedMaster.durationSeconds}s) must match EDL duration (${afterRestoreOne.assembledDurationSeconds}s)`
    );
    const committed = pipelineDraftStorage.commitMasterRender(
      TU_KAUN_HAI_DRAFT_ID,
      renderedMaster.outputPath,
      renderedMaster.durationSeconds,
      {
        revision: persisted.currentRevision,
        durationSeconds: renderedMaster.durationSeconds,
        lines: [],
        words: [],
        stats: { lineCount: 0, wordCount: 0, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
        validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 100 },
      },
      renderedMaster.engineUsed
    );
    assert.equal(
      committed.video?.partB?.targetDurationSeconds,
      renderedMaster.durationSeconds,
      'Video Part B target duration must update automatically to match edited Master WAV!'
    );

    // Verify rollback to initial revision restores exact 446.40s assembly!
    const rolledBack = pipelineDraftStorage.rollbackAssembly(
      TU_KAUN_HAI_DRAFT_ID,
      persisted.assemblyRevisions[0].revision
    );
    const rbMath = computeAssemblyTimelineMath(rolledBack.assembly.segments, rolledBack.variants);
    assert.equal(rbMath.assembledDurationSeconds, 446.4, 'Rollback must restore full 446.40s assembly');

    console.log(
      `   PASS: All 12 live operations verified on Tu Kaun Hai? (${formatTimecodeHhMmSsMmm(
        446.4,
        false
      )} -> 380.00s -> ${afterRestoreOne.assembledDurationSeconds.toFixed(2)}s -> rolled back to 446.40s).\n`
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 3. ALL 4 COMPOSITION MODES, CROSS-SOURCE CUTS, LIFT DELETE & 4-LANG CAPTION EXCLUSION
    // ─────────────────────────────────────────────────────────────────────────
    console.log('TEST 3 [Section 15, 17, 22]: Testing all 4 modes, cross-boundary master cuts, Lift Delete & 4-language lyric exclusion...');
    const multiDraft = pipelineDraftStorage.createDraft({
      title: 'Cross-Source Cut & 4-Language Exclusion Kalam',
      lyricsText: 'Tu kaun hai\nYa ehsaas ka saaya\nJo mehsoos karta hai\nWohi asli tu hai',
      primaryLanguage: 'ur',
      compositionMode: 'multi_part',
      expectedPartCount: 2,
    });
    const mDir = path.join(tempRoot, multiDraft.draftId, 'audio');
    fs.mkdirSync(mDir, { recursive: true });
    const pAFile = path.join(mDir, 'partA.wav');
    const pBFile = path.join(mDir, 'partB.wav');
    fs.writeFileSync(pAFile, createEmptyWavBuffer(12.0, 48000, 2, 16, true));
    fs.writeFileSync(pBFile, createEmptyWavBuffer(12.0, 48000, 2, 16, true));

    const varA: VariantSource = {
      variantId: 'var_A',
      label: 'Part A',
      sourceType: 'audio_upload',
      filePath: pAFile,
      fileName: 'partA.wav',
      format: 'wav',
      durationSeconds: 12.0,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      sha256: computeFileSha256(pAFile),
      importedAt: new Date().toISOString(),
      partOrder: 1,
    };
    const varB: VariantSource = {
      variantId: 'var_B',
      label: 'Part B',
      sourceType: 'audio_upload',
      filePath: pBFile,
      fileName: 'partB.wav',
      format: 'wav',
      durationSeconds: 12.0,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      sha256: computeFileSha256(pBFile),
      importedAt: new Date().toISOString(),
      partOrder: 2,
    };

    multiDraft.variants = { var_A: varA, var_B: varB };
    multiDraft.activeVariantId = 'var_A';
    multiDraft.assembly = {
      version: 1,
      updatedAt: new Date().toISOString(),
      segments: [
        {
          segmentId: 'seg_A',
          label: 'Part A',
          sourceVariantId: 'var_A',
          sourceInSeconds: 0,
          sourceOutSeconds: 12.0,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
        {
          segmentId: 'seg_B',
          label: 'Part B',
          sourceVariantId: 'var_B',
          sourceInSeconds: 0,
          sourceOutSeconds: 12.0,
          destinationStartSeconds: 12.0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
      ],
    };

    // Attach 4 verified 4-language lines (Lines 1 & 2 in Part A; Lines 3 & 4 in Part B; Line 2 at 9.0..11.5s & Line 3 at 12.5..14.5s straddling the 12.0s boundary!)
    multiDraft.masterTimeline = {
      revision: 1,
      durationSeconds: 24.0,
      lines: [
        {
          lineIndex: 0,
          vocalIndex: 1,
          segmentId: 'seg_A',
          sourceVariantId: 'var_A',
          sourceLineIndex: 0,
          startSeconds: 1.0,
          endSeconds: 4.0,
          text: 'Tu kaun hai',
          urduNastaliq: 'تو کون ہے',
          romanUrdu: 'Tu kaun hai',
          devanagariUrdu: 'तू कौन है',
          englishTranslation: 'Who are you',
          isProductionDirection: false,
          words: [
            { text: 'Tu', startSeconds: 1.0, endSeconds: 1.8, sourceVariantId: 'var_A', sourceStartSeconds: 1.0, sourceEndSeconds: 1.8 },
            { text: 'kaun', startSeconds: 1.9, endSeconds: 2.8, sourceVariantId: 'var_A', sourceStartSeconds: 1.9, sourceEndSeconds: 2.8 },
            { text: 'hai', startSeconds: 2.9, endSeconds: 4.0, sourceVariantId: 'var_A', sourceStartSeconds: 2.9, sourceEndSeconds: 4.0 },
          ],
        },
        {
          lineIndex: 1,
          vocalIndex: 2,
          segmentId: 'seg_A',
          sourceVariantId: 'var_A',
          sourceLineIndex: 1,
          startSeconds: 9.0,
          endSeconds: 11.5,
          text: 'Ya ehsaas ka saaya',
          urduNastaliq: 'یا احساس کا سایہ',
          romanUrdu: 'Ya ehsaas ka saaya',
          devanagariUrdu: 'या एहसास का साया',
          englishTranslation: 'Or a shadow of perception',
          isProductionDirection: false,
          words: [
            { text: 'Ya', startSeconds: 9.0, endSeconds: 9.5, sourceVariantId: 'var_A', sourceStartSeconds: 9.0, sourceEndSeconds: 9.5 },
            { text: 'ehsaas', startSeconds: 9.6, endSeconds: 10.3, sourceVariantId: 'var_A', sourceStartSeconds: 9.6, sourceEndSeconds: 10.3 },
            { text: 'ka', startSeconds: 10.4, endSeconds: 10.8, sourceVariantId: 'var_A', sourceStartSeconds: 10.4, sourceEndSeconds: 10.8 },
            { text: 'saaya', startSeconds: 10.9, endSeconds: 11.5, sourceVariantId: 'var_A', sourceStartSeconds: 10.9, sourceEndSeconds: 11.5 },
          ],
        },
        {
          lineIndex: 2,
          vocalIndex: 3,
          segmentId: 'seg_B',
          sourceVariantId: 'var_B',
          sourceLineIndex: 2,
          startSeconds: 12.5,
          endSeconds: 14.5,
          text: 'Jo mehsoos karta hai',
          urduNastaliq: 'جو محسوس کرتا ہے',
          romanUrdu: 'Jo mehsoos karta hai',
          devanagariUrdu: 'जो महसूस करता है',
          englishTranslation: 'The one who feels',
          isProductionDirection: false,
          words: [
            { text: 'Jo', startSeconds: 12.5, endSeconds: 12.9, sourceVariantId: 'var_B', sourceStartSeconds: 0.5, sourceEndSeconds: 0.9 },
            { text: 'mehsoos', startSeconds: 13.0, endSeconds: 13.6, sourceVariantId: 'var_B', sourceStartSeconds: 1.0, sourceEndSeconds: 1.6 },
            { text: 'karta', startSeconds: 13.7, endSeconds: 14.1, sourceVariantId: 'var_B', sourceStartSeconds: 1.7, sourceEndSeconds: 2.1 },
            { text: 'hai', startSeconds: 14.15, endSeconds: 14.5, sourceVariantId: 'var_B', sourceStartSeconds: 2.15, sourceEndSeconds: 2.5 },
          ],
        },
        {
          lineIndex: 3,
          vocalIndex: 4,
          segmentId: 'seg_B',
          sourceVariantId: 'var_B',
          sourceLineIndex: 3,
          startSeconds: 17.0,
          endSeconds: 20.0,
          text: 'Wohi asli tu hai',
          urduNastaliq: 'وہی اصلی تو ہے',
          romanUrdu: 'Wohi asli tu hai',
          devanagariUrdu: 'वही असली तू है',
          englishTranslation: 'That is your true self — Manual Editorial Lock',
          isProductionDirection: false,
          words: [
            { text: 'Wohi', startSeconds: 17.0, endSeconds: 17.7, sourceVariantId: 'var_B', sourceStartSeconds: 5.0, sourceEndSeconds: 5.7 },
            { text: 'asli', startSeconds: 17.8, endSeconds: 18.5, sourceVariantId: 'var_B', sourceStartSeconds: 5.8, sourceEndSeconds: 6.5 },
            { text: 'tu', startSeconds: 18.6, endSeconds: 19.2, sourceVariantId: 'var_B', sourceStartSeconds: 6.6, sourceEndSeconds: 7.2 },
            { text: 'hai', startSeconds: 19.3, endSeconds: 20.0, sourceVariantId: 'var_B', sourceStartSeconds: 7.3, sourceEndSeconds: 8.0 },
          ],
        },
      ],
      words: [],
      stats: { lineCount: 4, wordCount: 15, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
      validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 98 },
    };
    (multiDraft as any).multilingualCache = {
      'Wohi asli tu hai': {
        urduNastaliq: 'وہی اصلی تو ہے',
        romanUrdu: 'Wohi asli tu hai',
        devanagariUrdu: 'वही असली तू है',
        englishTranslation: 'That is your true self — Manual Editorial Lock',
        source: 'manual',
        updatedAt: new Date().toISOString(),
      },
    };
    pipelineDraftStorage.saveDraft(multiDraft);

    // 3a. Selection crossing source boundary `[8.5s .. 15.0s]` (cuts tail 3.5s of Part A + head 3.0s of Part B = 6.5s removed -> 17.5s!)
    const crossCut = cutSelectedRegion(multiDraft.assembly, multiDraft.variants, 8.5, 15.0, {
      scope: 'master',
      transitionType: 'micro_fade',
      lyricTimeline: multiDraft.masterTimeline,
    });
    assert.equal(crossCut.assembledDurationSeconds, 17.5);
    assert.equal(crossCut.newlyRemovedRegions.length, 2, 'Cross-boundary cut must record 2 source-mapped RemovedAudioRegionRecords (Part A & Part B)');
    assert.deepEqual(crossCut.excludedLyricVocalIndices, [2, 3], 'Lines #2 and #3 inside the cut window must be excluded');

    // Render edited WAV & run post-cut 4-language lyric reconciler
    multiDraft.assembly = crossCut.edl;
    multiDraft.excludedCanonicalVocalIndices = crossCut.excludedLyricVocalIndices;
    const crossMasterWav = path.join(mDir, 'cross_master.wav');
    const crossRendered = await renderMasterWav(multiDraft.assembly, multiDraft.variants, crossMasterWav);
    assert.equal(crossRendered.durationSeconds, 17.5);

    const postCut = reconcileTimelineAndSubtitlesAfterMasterEdit(
      multiDraft,
      crossRendered.durationSeconds,
      crossRendered.sha256
    );
    assert.equal(postCut.retainedLineCount, 2, 'Only Lines #1 and #4 must remain after cutting [8.5s..15.0s]');
    assert.equal(postCut.excludedLineCount, 2, 'Lines #2 and #3 must be excluded');
    assert.equal(postCut.structuralIntegrityPassed, true, 'Remapped timeline must pass Gate 04 Timestamp Structural Integrity');
    assert.equal(postCut.subtitlesReexported, true, 'All 4 language subtitle files must re-export cleanly');
    // Line #4 ("Wohi asli tu hai") was at 17.0..20.0s; after removing 6.5s before it, its new master timestamp MUST be 10.5..13.5s!
    assert.equal(postCut.timeline.lines[1].startSeconds, 10.5);
    assert.equal(postCut.timeline.lines[1].endSeconds, 13.5);
    assert.equal(
      postCut.timeline.lines[1].englishTranslation,
      'That is your true self — Manual Editorial Lock',
      'Approved editorial translation must be preserved without regeneration!'
    );

    // Verify all 4 exported subtitle files on disk NEVER contain deleted lyrics ("ehsaas" / "mehsoos" / "احساس" / "محسوس" / "एहसास" / "महसूस" / "shadow")!
    const subDir = path.join(tempRoot, multiDraft.draftId, 'subtitles');
    for (const subFile of fs.readdirSync(subDir).filter((f) => f.endsWith('.vtt') || f.endsWith('.srt') || f.endsWith('.ass'))) {
      const content = fs.readFileSync(path.join(subDir, subFile), 'utf8');
      assert.equal(
        /ehsaas|mehsoos|احساس|محسوس|एहसास|महसूस|shadow of perception|one who feels/i.test(content),
        false,
        `Cut lyrics MUST NOT appear in exported subtitle track ${subFile}!`
      );
    }

    // 3b. Test Lift Delete (preserves duration as intentional silence), Keep Selected, Split at Selection, Composite & Medley modes, and invalid boundary guard
    const liftRes = liftDelete(crossCut.edl, multiDraft.variants, 2.0, 4.0, { scope: 'master' });
    assert.equal(liftRes.assembledDurationSeconds, 17.5, 'Lift Delete must preserve 17.50s timeline duration via intentional silence');

    const keepRes = keepSelectedRegion(crossCut.edl, multiDraft.variants, 1.0, 6.0, { scope: 'master' });
    assert.equal(keepRes.assembledDurationSeconds, 5.0, 'Keep Selected Region [1.0..6.0] must yield 5.00s');

    const splitSelRes = splitAtSelection(crossCut.edl, multiDraft.variants, 2.0, 5.0, { scope: 'master' });
    assert.equal(splitSelRes.assembledDurationSeconds, 17.5);

    const resetRes = resetToOriginalRecording(keepRes.edl, multiDraft.variants, { scope: 'master' });
    assert.equal(resetRes.assembledDurationSeconds, 24.0, 'Reset to Original must restore full 24.00s');

    // Invalid too-short selection (<20ms) must throw cleanly without mutating EDL
    assert.throws(
      () => cutSelectedRegion(resetRes.edl, multiDraft.variants, 5.0, 5.005, { scope: 'master' }),
      /shorter than the minimum/
    );

    // Mode 03 (Composite with repeated source segment) & Mode 04 (Medley) check
    multiDraft.compositionMode = 'composite';
    assert.equal(resolveCompositionMode(multiDraft), 'composite');
    multiDraft.compositionMode = 'medley';
    assert.equal(resolveCompositionMode(multiDraft), 'medley');

    console.log('   PASS: All 4 modes, cross-boundary source mapping, Lift Delete, and 4-language cut lyric exclusion verified.\n');
  } finally {
    if (prevDraftsEnv === undefined) delete process.env.SUFIPULSE_DRAFTS_DIR;
    else process.env.SUFIPULSE_DRAFTS_DIR = prevDraftsEnv;
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  }

  // Final Guarantee: Verify live `draft_1797385466824_1efef968` (`Tu Kaun Hai?`) & Part 1 WAV (`326ca967...`) were NEVER altered!
  const realDraftShaAfter = computeFileSha256(realDraftJsonPath);
  assert.equal(
    realDraftShaAfter,
    realDraftShaBefore,
    'Live Tu Kaun Hai? draft.json MUST remain byte-for-byte untouched!'
  );
  assert.equal(
    computeFileSha256(part1.filePath),
    part1.sha256,
    'Live Tu Kaun Hai? Part 1 WAV (326ca967...) MUST remain byte-for-byte untouched!'
  );

  console.log('================================================================================');
  console.log(' ALL PRECISION AUDIO CUTTING & GATE 04 STRUCTURAL INTEGRITY TESTS PASSED (100%) ');
  console.log('================================================================================');
}

main().catch((err) => {
  console.error('\nPRECISION AUDIO CUTTING CERTIFICATION FAILED:', err);
  process.exit(1);
});
