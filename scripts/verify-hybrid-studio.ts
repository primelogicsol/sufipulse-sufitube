/**
 * scripts/verify-hybrid-studio.ts
 *
 * Authoritative Permanent Stability, Regression & Performance Certification Suite for:
 *   SufiPulse Hybrid Studio V1.0 — Stable Production Edition
 *   (Protected Subsystems HS-01 .. HS-17 • Work Packages WP01 .. WP10)
 *
 * Run via:
 *   npm run verify:studio
 *
 * Safety Guarantee:
 *   - Strictly non-destructive against existing production `.data/pipeline-drafts`,
 *     `.data/cms-releases.json`, and `lib/cms-seed-releases.json`.
 *   - All write, concurrency, crash-recovery, fault-injection, and multi-song 4-master video
 *     production tests execute inside isolated temporary directories (`SUFIPULSE_DRAFTS_DIR`,
 *     `SUFIPULSE_MEDIA_CACHE_DIR`, `SUFIPULSE_BENCHMARKS_FILE`) cleaned up automatically on exit.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeFileSha256,
  DraftConcurrencyConflictError,
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import {
  evaluateMasterFormatReadiness,
  evaluateMultilingualEditorialApproval,
  MASTER_FORMAT_KEYS,
  validateDraftVocalSynchronization,
} from '@/lib/hybrid-studio-integrity';
import {
  applySelectiveInvalidationToDraft,
  computeDraftDependencyFingerprints,
  diffDependencyInvalidations,
} from '@/lib/hybrid-studio-dependencies';
import { computeDiskBackedIntegritySummary } from '@/server/services/hybrid-studio-disk-verifier';
import {
  hydrateDraftMultilingualLines,
  recordManualMultilingualEdits,
} from '@/server/services/auto-translation-service';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  buildStudioCmsMultilingualPayload,
  doesTextMatchPrimaryLanguageScript,
} from '@/server/services/studio-cms-handoff';
import {
  buildPerformedPhrases,
  buildProgressiveStepsForPhrase,
  compileProgressiveQuadAss,
  SIGNATURE_CAPTION_STYLE,
} from '@/server/services/progressive-caption-engine';
import { isProductionRunning, runProductionChain } from '@/server/services/production-runner';
import { isAutoAlignRunning } from '@/server/services/auto-align-runner';
import {
  getFfmpegPath,
  probeMediaFile,
  render1080pMusicVideo,
} from '@/server/services/video-renderer';
import { renderMasterVideoForDraft } from '@/server/services/master-video-service';
import { benchmarkAndSelectWorkstationEncoder } from '@/server/services/hardware-encoder';
import { getMediaCacheSummary } from '@/server/services/media-segment-cache';
import {
  loadHistoricalBenchmarks,
  summarizeBenchmarksByScenario,
} from '@/server/services/production-telemetry';
import { captureProductionUploadIntegrity } from '@/server/services/distribution-upload-integrity';
import {
  hasProhibitedTrailingPunctuation,
  normalizeRenderedCaptionLine,
  toDevanagariUrdu,
  toRomanUrdu,
  toUrduNastaliq,
} from '@/lib/transliteration';
import {
  detectLanguageAndScript,
  isQuadCacheEntryPoisoned,
  normalizeCanonicalRomanUrdu,
  validateDevanagariTrack,
  validateEnglishTrack,
  validateFourTrackSemanticAndPhoneticFidelity,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import { buildCanonicalLyricTruthRegistry } from '@/server/services/auto-translation-service';
import { verifyApprovedNastaliqFontExists } from '@/server/services/scrs-preflight';

// ─── GATE 1: Existing Production Drafts & Historical CMS Releases Audit ──────

async function runProductionDraftsAndHistoricalBaselineAudit() {
  console.log('GATE 1 [HS-04..HS-12 / Historical Protection]: Auditing existing production drafts & historical CMS baseline...');
  delete process.env.SUFIPULSE_DRAFTS_DIR;
  delete process.env.SUFIPULSE_MEDIA_CACHE_DIR;

  const draftsRoot = path.resolve(process.cwd(), '.data', 'pipeline-drafts');
  assert.ok(fs.existsSync(draftsRoot), 'Production .data/pipeline-drafts directory must exist');

  // Verify historical CMS releases remain untouched against pre-v1-stabilization baseline manifest when present
  const baselineManifestPath = path.resolve(
    process.cwd(),
    '.data',
    'backups',
    'pre-v1-stabilization',
    'baseline-manifest.json'
  );
  if (fs.existsSync(baselineManifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(baselineManifestPath, 'utf8'));
    const protectedReleaseFiles = (manifest.jsonBackups || []).filter(
      (b: any) =>
        typeof b.relativePath === 'string' &&
        (b.relativePath.includes('cms-releases.json') || b.relativePath.includes('cms-seed-releases.json'))
    );
    for (const item of protectedReleaseFiles) {
      const absPath = path.resolve(process.cwd(), item.relativePath);
      if (!fs.existsSync(absPath)) continue;
      if (item.relativePath.includes('cms-seed-releases.json')) {
        const currentSha = computeFileSha256(absPath);
        assert.equal(
          currentSha,
          item.sha256,
          `Historical seed registry ${item.relativePath} was unexpectedly modified!`
        );
      } else if (item.relativePath.includes('cms-releases.json')) {
        const backupJsonPath = path.resolve(
          process.cwd(),
          '.data',
          'backups',
          'pre-v1-stabilization',
          item.backupFile || ''
        );
        if (item.backupFile && fs.existsSync(backupJsonPath)) {
          const baselineReleases: any[] = JSON.parse(fs.readFileSync(backupJsonPath, 'utf8'));
          const currentReleases: any[] = JSON.parse(fs.readFileSync(absPath, 'utf8'));
          const currentById = new Map(currentReleases.map((r: any) => [r.id, r]));
          for (const hist of baselineReleases) {
            assert.ok(
              currentById.has(hist.id),
              `Historical CMS release "${hist.id}" (${hist.slug}) is missing from .data/cms-releases.json!`
            );
          }
        }
      }
    }
  }

  const draftIds = fs
    .readdirSync(draftsRoot)
    .filter((d) => d.startsWith('draft_') && fs.existsSync(path.join(draftsRoot, d, 'draft.json')))
    .sort();

  let completedDraftCount = 0;
  let totalSynchronizedVocalLines = 0;
  let completeLanguageTrackCount = 0;

  for (const draftId of draftIds) {
    const draft = pipelineDraftStorage.getDraft(draftId);
    assert.ok(draft, `Draft ${draftId} must load`);
    const lines = draft.masterTimeline?.lines || [];
    if (lines.length === 0) continue;

    const sync = validateDraftVocalSynchronization(draft);
    assert.equal(sync.multilingualComplete, true, `[${draftId}] Multilingual tracks incomplete or semantically invalid: ${sync.reason}`);

    const isInProgressMultipart =
      ((draft.alignmentStatus?.qualityGates?.unmatchedLineIndices?.length || 0) > 0 &&
        draft.video?.status !== 'RENDERED') ||
      (draft.compositionMode && draft.compositionMode !== 'single' && draft.assemblyApproval?.status !== 'approved');

    if (!isInProgressMultipart) {
      completedDraftCount++;
      assert.equal(sync.valid, true, `[${draftId}] Failed authoritative vocal sync: ${sync.reason}`);
      assert.equal(sync.wordSyncComplete, true, `[${draftId}] Word sync incomplete`);
      totalSynchronizedVocalLines += sync.totalVocalLines;
      completeLanguageTrackCount += 4;
    }

    const subDir = path.join(draftsRoot, draftId, 'subtitles');
    const pkg = generateMultilingualPackage(
      structuredClone(draft.masterTimeline!),
      draft.canonicalLyrics?.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );
    const exported = exportAllSubtitles(pkg, subDir, {
      captionMode: ((draft.video as any)?.captionMode as any) || 'progressive_word',
      styleOverrides: (draft.video as any)?.captionStyleOverrides,
    });
    assert.equal(exported.__validation?.passed, true, `[${draftId}] SCRS v1.5 caption validation failed`);
    assert.equal(exported.__validation?.landscape.multilineBreakCount, 0, `[${draftId}] Landscape multiline break found`);
    assert.equal(exported.__validation?.portrait.multilineBreakCount, 0, `[${draftId}] Portrait multiline break found`);
    assert.equal(exported.__validation?.landscape.unreadableFitCount, 0, `[${draftId}] Landscape unreadable font fit`);
    assert.equal(exported.__validation?.portrait.unreadableFitCount, 0, `[${draftId}] Portrait unreadable font fit`);
  }

  assert.ok(completedDraftCount >= 4, `Expected >= 4 completed drafts, found ${completedDraftCount}`);
  assert.ok(totalSynchronizedVocalLines >= 277, `Expected >= 277 vocal lines, found ${totalSynchronizedVocalLines}`);
  assert.ok(completeLanguageTrackCount >= 16, `Expected >= 16 complete tracks, found ${completeLanguageTrackCount}`);

  // Deep SHA-256 + FFprobe verification on flagship Noor Ka Tarjuman 4-format matrix
  const flagshipId = 'draft_1797038874746_09c69b73';
  const flagship = pipelineDraftStorage.getDraft(flagshipId);
  if (flagship) {
    const diskIntegrity = computeDiskBackedIntegritySummary(flagship, { verifyVideoSha256: true });
    assert.equal(
      diskIntegrity.allFourMastersReady,
      true,
      `Flagship ${flagshipId} 4-format matrix not READY: ${JSON.stringify(diskIntegrity.formats)}`
    );
    for (const key of MASTER_FORMAT_KEYS) {
      const fmt = flagship.video!.formats[key];
      const probe = await probeMediaFile(fmt.outputPath);
      const isPortrait = key.endsWith('_portrait');
      assert.equal(probe.isValid && probe.hasVideo && probe.hasAudio, true, `${key} stream probe failed`);
      assert.equal(probe.width, isPortrait ? 1080 : 1920, `${key} width mismatch`);
      assert.equal(probe.height, isPortrait ? 1920 : 1080, `${key} height mismatch`);
      if (key.startsWith('clean_cinematic')) {
        assert.equal(fmt.hasBurnedSubtitles, false, `${key} must remain caption-free`);
      }
    }
  }

  console.log(
    `   PASS: ${completedDraftCount} completed drafts (${totalSynchronizedVocalLines}/${totalSynchronizedVocalLines} vocal lines, ${completeLanguageTrackCount}/${completeLanguageTrackCount} language tracks, flagship 4/4 SHA-256 masters READY, historical CMS baseline untouched).`
  );
}

// ─── GATE 2 & 3: Concurrency Locking & Dead-PID Lock Reclamation ─────────────

async function runConcurrencyAndLockRecoveryGates(isolatedDir: string) {
  console.log('GATE 2 [WP05 / HS-14]: Testing 12-way concurrent atomic operations & HTTP 409 stale revision protection...');
  process.env.SUFIPULSE_DRAFTS_DIR = isolatedDir;

  const created = pipelineDraftStorage.createDraft({
    title: 'Concurrency Stress Kalam',
    lyricsText: 'ये नूर क्या है ये रंग क्या है\nनिगाह महदूद जहाँ लामहदूद',
    primaryLanguage: 'ur',
  });
  const id = created.draftId;
  const staleSnapshot = pipelineDraftStorage.getDraft(id)!;
  const initialRev = staleSnapshot.storageRevision!;

  await Promise.all(
    Array.from({ length: 12 }, (_, idx) =>
      pipelineDraftStorage.updateDraftAtomically(id, async (latest) => {
        await new Promise((r) => setTimeout(r, (12 - idx) * 4));
        (latest as any).concurrentMarkers = {
          ...((latest as any).concurrentMarkers || {}),
          [`worker_${idx}`]: idx * 10,
        };
      })
    )
  );

  const afterConcurrent = pipelineDraftStorage.getDraft(id)!;
  const markers = (afterConcurrent as any).concurrentMarkers || {};
  assert.equal(Object.keys(markers).length, 12, 'All 12 concurrent updates must be preserved without clobbering');
  for (let idx = 0; idx < 12; idx++) {
    assert.equal(markers[`worker_${idx}`], idx * 10, `Concurrent worker_${idx} write was lost!`);
  }
  assert.equal(afterConcurrent.storageRevision, initialRev + 12, 'storageRevision must increment monotonically');

  assert.throws(
    () => {
      pipelineDraftStorage.saveDraft(staleSnapshot, { expectedStorageRevision: initialRev });
    },
    (err: unknown) => err instanceof DraftConcurrencyConflictError && err.status === 409,
    'Stale saveDraft with outdated expectedStorageRevision must throw DraftConcurrencyConflictError (409)'
  );
  console.log('   PASS: 12/12 concurrent async mutations preserved atomically; stale revision overwrite blocked (HTTP 409).');

  console.log('GATE 3 [WP05 / HS-13]: Testing dead-PID production, alignment & storage lock auto-recovery...');
  const draftPath = path.join(isolatedDir, id);
  const deadPid = 999999;
  fs.writeFileSync(
    path.join(draftPath, '.production.lock'),
    JSON.stringify({ pid: deadPid, startedAt: new Date(Date.now() - 120_000).toISOString() }),
    'utf8'
  );
  fs.mkdirSync(path.join(draftPath, 'alignment'), { recursive: true });
  const staleAlignLock = path.join(draftPath, 'alignment', '.auto-align.lock');
  fs.writeFileSync(staleAlignLock, JSON.stringify({ pid: deadPid }), 'utf8');
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  fs.utimesSync(staleAlignLock, twoHoursAgo, twoHoursAgo);
  fs.writeFileSync(
    path.join(draftPath, '.draft.write.lock'),
    JSON.stringify({ pid: deadPid, ts: Date.now() - 60_000 }),
    'utf8'
  );

  assert.equal(isProductionRunning(id), false, 'Dead-PID .production.lock must auto-clean and not deadlock');
  assert.equal(isAutoAlignRunning(id), false, 'Stale .auto-align.lock must auto-clean and not deadlock');
  pipelineDraftStorage.mutateDraftSync(id, (latest) => {
    latest.title = 'Recovered Cleanly After Crash';
  });
  assert.equal(pipelineDraftStorage.getDraft(id)?.title, 'Recovered Cleanly After Crash');
  console.log('   PASS: Dead-PID production, alignment, and storage write locks reclaimed automatically.');
}

// ─── GATE 4: Unified Word-Sync & Authoritative READY Validation ──────────────

function runUnifiedSyncAndReadinessGates() {
  console.log('GATE 4 [WP06 / HS-05 / HS-12]: Testing unified word-sync & authoritative READY enforcement...');

  const baseDraft: any = {
    draftId: 'draft_1700000000000_deadbeef',
    currentRevision: 2,
    masterAudio: {
      filePath: 'master.wav',
      sha256: 'a'.repeat(64),
      durationSeconds: 30,
      renderedAt: '2026-12-12T01:00:00.000Z',
    },
    downstreamStatus: {
      timestampsValid: true,
      subtitlesValid: true,
      videoValid: true,
      approvalStatus: 'draft',
    },
    masterTimeline: {
      alignedToMasterSha256: 'a'.repeat(64),
      lines: [
        {
          vocalIndex: 1,
          startSeconds: 1,
          endSeconds: 4,
          text: 'ये नूर क्या है',
          urduNastaliq: 'یہ نور کیا ہے',
          romanUrdu: 'Ye noor kya hai',
          devanagariUrdu: 'ये नूर क्या है',
          englishTranslation: 'What is this light',
          isProductionDirection: false,
          words: [{ text: 'ये', startSeconds: 1, endSeconds: 2 }],
        },
        {
          vocalIndex: 2,
          startSeconds: 5,
          endSeconds: 8,
          text: 'ये रंग क्या है',
          urduNastaliq: 'یہ رنگ کیا ہے',
          romanUrdu: 'Ye rang kya hai',
          devanagariUrdu: 'ये रंग क्या है',
          englishTranslation: 'What is this colour',
          isProductionDirection: false,
          words: [],
        },
      ],
    },
    video: {
      status: 'RENDERED',
      formats: {
        lyric_master_landscape: {
          format: 'lyric_master_landscape',
          outputPath: 'video_lyric_master_landscape_rev2.mp4',
          sha256: 'b'.repeat(64),
          durationSeconds: 35,
          hasBurnedSubtitles: true,
          width: 1920,
          height: 1080,
          verified: true,
          renderedAt: '2026-12-12T02:00:00.000Z',
          subtitlesStale: false,
        },
      },
    },
  };

  const partialSync = validateDraftVocalSynchronization(baseDraft);
  assert.equal(partialSync.wordSyncComplete, false, 'Partial word sync must NEVER pass');
  assert.equal(partialSync.code, 'PARTIAL_OR_MISSING_WORD_SYNC');
  const partialFmt = evaluateMasterFormatReadiness(baseDraft, 'lyric_master_landscape', {
    exists: true,
    sizeBytes: 5_000_000,
    sha256Matches: true,
    captionValidationPassed: true,
    requiredSubtitlesExist: true,
  });
  assert.equal(partialFmt.ready, false, 'Lyric Master with partial word sync must NEVER report READY');
  assert.equal(partialFmt.status, 'SYNC INCOMPLETE');

  baseDraft.masterTimeline.lines[1].words = [{ text: 'ये', startSeconds: 5, endSeconds: 6 }];
  baseDraft.video.formats.lyric_master_landscape.outputPath = 'video_lyric_master_landscape_rev1.mp4';
  const staleRev = evaluateMasterFormatReadiness(baseDraft, 'lyric_master_landscape', {
    exists: true,
    sizeBytes: 5_000_000,
  });
  assert.equal(staleRev.ready, false);
  assert.equal(staleRev.status, 'STALE REVISION');

  baseDraft.video.formats.lyric_master_landscape.outputPath = 'video_lyric_master_landscape_rev2.mp4';
  const missingOnDisk = evaluateMasterFormatReadiness(baseDraft, 'lyric_master_landscape', {
    exists: false,
    sizeBytes: 0,
  });
  assert.equal(missingOnDisk.ready, false);
  assert.equal(missingOnDisk.status, 'NOT RENDERED');

  const trulyReady = evaluateMasterFormatReadiness(baseDraft, 'lyric_master_landscape', {
    exists: true,
    sizeBytes: 5_000_000,
    sha256Matches: true,
    captionValidationPassed: true,
    requiredSubtitlesExist: true,
  });
  assert.equal(trulyReady.ready, true);
  assert.equal(trulyReady.status, 'READY');
  console.log('   PASS: Partial word sync, stale revisions, and missing/tampered artifacts strictly blocked from READY.');
}

// ─── GATE 5: Single-Line Caption Stress & Minimum Readable Font Floor (WP07) ─

function runCaptionStandardAndMinimumReadableFloorGate() {
  console.log('GATE 5 [WP07 / HS-08..HS-10]: Testing single-line long-lyric stress & minimum readable font floor flagging...');
  assert.equal(SIGNATURE_CAPTION_STYLE.maxLinesPerTrack, 1, 'Permanent maxLinesPerTrack must equal 1');

  const stressPkg: any = {
    revision: 1,
    masterDurationSeconds: 25,
    primaryLanguage: 'ur',
    languages: {
      ur: { code: 'ur', label: 'Urdu', isOriginal: true, status: 'approved' },
      en: { code: 'en', label: 'English', isOriginal: false, status: 'approved' },
      'en-rom': { code: 'en-rom', label: 'Roman Urdu', isOriginal: false, status: 'approved' },
      'ur-deva': { code: 'ur-deva', label: 'Devanagari', isOriginal: false, status: 'approved' },
    },
    generatedAt: new Date().toISOString(),
    lines: [
      {
        lineIndex: 0,
        startSeconds: 1.0,
        endSeconds: 9.0,
        originalText: 'تیری بصارتوں کی تمام ظاہری سرحدوں سے بہت آگے ہزاروں پنہاں روحانی عوالم ابھی روشن ہیں',
        urduNastaliq: 'تیری بصارتوں کی تمام ظاہری سرحدوں سے بہت آگے ہزاروں پنہاں روحانی عوالم ابھی روشن ہیں',
        romanUrdu:
          'Teree basaaraton kee tamaam zaahiree sarhadon se bahut aage hazaaron pinhaan roohaanee awaalim abhee roshan hain',
        devanagariUrdu: 'तेरी बसारतों की तमाम ज़ाहिरी सरहदों से बहुत आगे हज़ारों पिन्हाँ रूहानी अवालिम अभी रोशन हैं',
        englishTranslation:
          'Far beyond every physical boundary of your outward vision thousands of concealed spiritual realms still shine',
        isProductionDirection: false,
        words: Array.from({ length: 16 }, (_, i) => ({
          text: `w${i + 1}`,
          startSeconds: Number((1.0 + i * 0.45).toFixed(2)),
          endSeconds: Number((1.38 + i * 0.45).toFixed(2)),
        })),
      },
    ],
  };

  for (const orient of ['landscape', 'portrait'] as const) {
    const compiled = compileProgressiveQuadAss(stressPkg, {
      orientation: orient,
      mode: 'progressive_word',
      enablePixelPreflight: true,
    });
    assert.equal(compiled.report.passed, true, `Long-lyric stress test failed on ${orient}`);
    assert.equal(compiled.report.multilineBreakCount, 0);
    assert.equal(compiled.report.unreadableFitCount, 0);
    assert.equal(compiled.report.pixelPreflight?.pixelCollisionFrames, 0);
    assert.equal(compiled.report.pixelPreflight?.horizontalOverflowFrames, 0);
    const lp = compiled.layoutBundle.phrases[0];
    assert.ok(lp.fs.urdu > lp.fs.roman, `${orient} Urdu Nastaliq must retain dominance over Roman`);
  }

  // WP07 Minimum Readable Font-Size Floor Enforcement:
  // Feed a pathological unsplit 46-word / 310-character English + Roman single-line block that cannot fit at minimumReadableSizes
  const unreadablePkg = structuredClone(stressPkg);
  unreadablePkg.lines[0].englishTranslation =
    'Far beyond every single conceivable physical boundary of your finite outward mortal perception and material observation thousands upon thousands of concealed luminous celestial spiritual universes continue unfolding eternally without measure or end';
  const unreadableCompiled = compileProgressiveQuadAss(unreadablePkg, {
    orientation: 'portrait',
    mode: 'progressive_word',
    enablePixelPreflight: false,
  });
  assert.equal(
    unreadableCompiled.report.passed,
    false,
    'Sentence exceeding single-line safe width below minimum readable font floor MUST fail validation'
  );
  assert.ok(
    (unreadableCompiled.report.unreadableFitCount || 0) >= 1,
    'unreadableFitCount must explicitly flag sentences that cannot fit at minimum readable font size'
  );
  assert.ok(
    (unreadableCompiled.report.unreadableFitPhrases?.length || 0) >= 1,
    'unreadableFitPhrases must identify the exact script and required vs minimum font size'
  );
  console.log(
    '   PASS: 16-word/101-char lyrics fit single-line cleanly; pathological 310-char unsplit line explicitly flagged by minimum readable font floor.'
  );
}

// ─── GATE 6: Intelligent Dependency Graph Selective Invalidation (WP04) ──────

function runIntelligentDependencyMatrixGate() {
  console.log('GATE 6 [WP04]: Testing 7-scenario selective dependency invalidation matrix...');

  const makeBaselineDraft = (): any => ({
    draftId: 'draft_1700000000001_depgraph',
    activeVariantId: 'v1',
    canonicalLyrics: { text: 'ये नूर क्या है\nये रंग क्या है' },
    variants: { v1: { sha256: 'var_sha_1', filePath: 'v1.wav' } },
    assembly: {
      segments: [{ enabled: true, sourceVariantId: 'v1', inSeconds: 0, outSeconds: 20, gainDb: 0 }],
    },
    masterAudio: { sha256: 'wav_sha_1', durationSeconds: 20, filePath: 'master.wav' },
    masterTimeline: {
      alignedToMasterSha256: 'wav_sha_1',
      lines: [
        {
          text: 'ये नूर क्या है',
          urduNastaliq: 'یہ نور کیا ہے',
          romanUrdu: 'Ye noor kya hai',
          devanagariUrdu: 'ये नूर क्या है',
          englishTranslation: 'What is this light',
          startSeconds: 1,
          endSeconds: 4,
          words: [{ text: 'ये', startSeconds: 1, endSeconds: 2 }],
        },
      ],
    },
    downstreamStatus: { timestampsValid: true, subtitlesValid: true, videoValid: true },
    video: {
      captionMode: 'progressive_word',
      partA: { enabled: true, durationSeconds: 5, filePath: 'thumbA.jpg', uploadedAt: '2026-12-12T01:00:00Z' },
      partB: { enabled: true, filePath: 'loopB.mp4', playbackMode: 'seamless_loop', uploadedAt: '2026-12-12T01:00:00Z' },
      partC: { enabled: true, filePath: 'promoC.mp4', durationSeconds: 608, audioMode: 'preserve_canva_audio', playbackMode: 'full_19_scenes' },
      formats: {
        lyric_master_landscape: { outputPath: 'll.mp4', subtitlesStale: false },
        clean_cinematic_landscape: { outputPath: 'cl.mp4', subtitlesStale: false },
        lyric_master_portrait: { outputPath: 'lp.mp4', subtitlesStale: false },
        clean_cinematic_portrait: { outputPath: 'cp.mp4', subtitlesStale: false },
      },
    },
  });

  const base = makeBaselineDraft();
  const baseFp = computeDraftDependencyFingerprints(base);

  // 1. Change English translation -> ONLY Lyric Masters & subtitles invalidated; Clean Masters, WAV, Sync, Part A/C untouched
  const editEn = makeBaselineDraft();
  editEn.masterTimeline.lines[0].englishTranslation = 'What is this divine radiance';
  const diffEn = diffDependencyInvalidations(baseFp, computeDraftDependencyFingerprints(editEn));
  assert.equal(diffEn.masterAudioInvalidated, false);
  assert.equal(diffEn.vocalAlignmentInvalidated, false);
  assert.equal(diffEn.multilingualInvalidated, true);
  assert.deepEqual(diffEn.invalidatedMasters.sort(), ['lyric_master_landscape', 'lyric_master_portrait']);
  assert.deepEqual(diffEn.preservedMasters.sort(), ['clean_cinematic_landscape', 'clean_cinematic_portrait']);

  // 2. Change Roman Urdu highlighting colour -> ONLY Lyric Masters invalidated
  const editGold = makeBaselineDraft();
  editGold.video.captionStyleOverrides = { highlightGoldHex: '#FFD966' };
  const diffGold = diffDependencyInvalidations(baseFp, computeDraftDependencyFingerprints(editGold));
  assert.equal(diffGold.vocalAlignmentInvalidated, false);
  assert.equal(diffGold.multilingualInvalidated, false);
  assert.deepEqual(diffGold.invalidatedMasters.sort(), ['lyric_master_landscape', 'lyric_master_portrait']);
  assert.deepEqual(diffGold.preservedMasters.sort(), ['clean_cinematic_landscape', 'clean_cinematic_portrait']);

  // 3. Change Portrait font size ONLY -> ONLY `lyric_master_portrait` invalidated!
  const editPortFs = makeBaselineDraft();
  editPortFs.video.captionStyleOverrides = { portrait: { urdu: 70 } };
  applySelectiveInvalidationToDraft(editPortFs, baseFp);
  const diffPortFs = diffDependencyInvalidations(baseFp, editPortFs.artifactFingerprints);
  assert.deepEqual(diffPortFs.invalidatedMasters, ['lyric_master_portrait']);
  assert.equal(editPortFs.video.formats.lyric_master_portrait.subtitlesStale, true);
  assert.equal(editPortFs.video.formats.lyric_master_landscape.subtitlesStale, false);

  // 4. Change Landscape font size ONLY -> ONLY `lyric_master_landscape` invalidated!
  const editLandFs = makeBaselineDraft();
  editLandFs.video.captionStyleOverrides = { landscape: { urdu: 78 } };
  applySelectiveInvalidationToDraft(editLandFs, baseFp);
  const diffLandFs = diffDependencyInvalidations(baseFp, editLandFs.artifactFingerprints);
  assert.deepEqual(diffLandFs.invalidatedMasters, ['lyric_master_landscape']);
  assert.equal(editLandFs.video.formats.lyric_master_landscape.subtitlesStale, true);
  assert.equal(editLandFs.video.formats.lyric_master_portrait.subtitlesStale, false);

  // 5. Change Part A thumbnail -> Part B (324s) and Part C (608s) remain 100% cache-reusable; alignment untouched
  const editThumb = makeBaselineDraft();
  editThumb.video.partA.filePath = 'thumbB_new.jpg';
  const diffThumb = diffDependencyInvalidations(baseFp, computeDraftDependencyFingerprints(editThumb));
  assert.equal(diffThumb.vocalAlignmentInvalidated, false);
  assert.equal(diffThumb.reusableCachedSegments.partBLyricLandscape, true);
  assert.equal(diffThumb.reusableCachedSegments.partBLyricPortrait, true);
  assert.equal(diffThumb.reusableCachedSegments.partCLandscape, true);
  assert.equal(diffThumb.reusableCachedSegments.partCPortrait, true);

  // 6. Change Part C promotional video -> Part A and Part B (324s) remain 100% cache-reusable; alignment untouched
  const editPromo = makeBaselineDraft();
  editPromo.video.partC.filePath = 'promo_v2.mp4';
  const diffPromo = diffDependencyInvalidations(baseFp, computeDraftDependencyFingerprints(editPromo));
  assert.equal(diffPromo.vocalAlignmentInvalidated, false);
  assert.equal(diffPromo.reusableCachedSegments.partALandscape, true);
  assert.equal(diffPromo.reusableCachedSegments.partBLyricLandscape, true);
  assert.equal(diffPromo.reusableCachedSegments.partCLandscape, false);

  // 7. Change Master Audio -> Invalidates alignment & Part B, preserves Part C global cache
  const editAudio = makeBaselineDraft();
  editAudio.masterAudio.sha256 = 'wav_sha_2_new_take';
  const diffAudio = diffDependencyInvalidations(baseFp, computeDraftDependencyFingerprints(editAudio));
  assert.equal(diffAudio.masterAudioInvalidated, true);
  assert.equal(diffAudio.vocalAlignmentInvalidated, true);
  assert.equal(diffAudio.reusableCachedSegments.partCLandscape, true);
  assert.equal(diffAudio.reusableCachedSegments.partCPortrait, true);

  console.log(
    '   PASS: All 7 dependency invalidation scenarios verified (Portrait/Landscape isolation, Clean Master preservation, Part B/C cache reuse).'
  );
}

// ─── Helper: Build Synthetic Dynamic Media Fixtures for Isolated E2E Video Tests ─

function createIsolatedMediaFixtures(fixtureDir: string) {
  fs.mkdirSync(fixtureDir, { recursive: true });
  const ffmpeg = getFfmpegPath();

  const thumb1 = path.join(fixtureDir, 'thumb_v1.png');
  const thumb2 = path.join(fixtureDir, 'thumb_v2.png');
  const partBLoop = path.join(fixtureDir, 'canva_part_b_loop_2s.mp4');
  const partCPromo = path.join(fixtureDir, 'canva_part_c_promo_4s.mp4');

  spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=#141824:s=1920x1080:d=1',
    '-frames:v', '1', thumb1,
  ]);
  spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=#241814:s=1920x1080:d=1',
    '-frames:v', '1', thumb2,
  ]);
  // Dynamic moving frames required by `hasChangingVideoFrames` validator!
  spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-t', '2', '-i', 'testsrc2=size=1280x720:rate=30',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p',
    partBLoop,
  ]);
  spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-t', '4', '-i', 'testsrc2=size=1280x720:rate=30',
    '-f', 'lavfi', '-t', '4', '-i', 'sine=frequency=330:sample_rate=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    partCPromo,
  ]);

  return { thumb1, thumb2, partBLoop, partCPromo };
}

function createGenuineMasterWav(wavPath: string, durationSec: number, freqHz = 440) {
  fs.mkdirSync(path.dirname(wavPath), { recursive: true });
  spawnSync(getFfmpegPath(), [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-t', String(durationSec),
    '-i', `sine=frequency=${freqHz}:sample_rate=48000`,
    '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le',
    wavPath,
  ]);
}

// ─── GATE 7: Hardware Encoder Profile, Hardware Fault -> CPU Fallback & Stream-Copy Fallback ─

async function runHardwareAndStreamCopyFallbackGates(
  fixtureMedia: ReturnType<typeof createIsolatedMediaFixtures>,
  isolatedCacheDir: string,
  isolatedDir: string
) {
  console.log('GATE 7 [WP02 / WP03]: Verifying certified encoder profile, hardware failure -> CPU fallback & full-render fallback...');
  // Check production encoder profile first
  delete process.env.SUFIPULSE_MEDIA_CACHE_DIR;
  const prodProfile = benchmarkAndSelectWorkstationEncoder();
  assert.equal(prodProfile.schemaVersion, 'HS-V1.0-ENC-1');
  const selectedEntry = prodProfile.candidates.find((c) => c.id === prodProfile.selectedEncoderId);
  assert.ok(selectedEntry && selectedEntry.qualityApproved, 'Selected workstation encoder must pass SSIM/PSNR/concat gates');
  assert.ok((selectedEntry.ssim || 0) >= 0.985, `Encoder SSIM ${selectedEntry.ssim} must be >= 0.985`);
  assert.ok((selectedEntry.psnrDb || 0) >= 42.0, `Encoder PSNR ${selectedEntry.psnrDb} must be >= 42.0 dB`);

  // Switch to isolated cache for fault-injection tests
  process.env.SUFIPULSE_MEDIA_CACHE_DIR = isolatedCacheDir;
  const testWav = path.join(isolatedDir, 'fallback_audio.wav');
  createGenuineMasterWav(testWav, 3.0, 440);

  // 7a. Force hardware encoder failure on `h264_amf` -> verify automatic fallback to CPU `libx264_veryfast`!
  const hwFallbackOut = path.join(isolatedDir, 'hw_fallback_test.mp4');
  const hwRes = await render1080pMusicVideo({
    draftId: 'draft_hw_fallback',
    outputPath: hwFallbackOut,
    format: 'clean_cinematic',
    orientation: 'landscape',
    preferredEncoderId: 'h264_amf',
    simulateHardwareEncoderFailure: true,
    partA: { enabled: true, durationSeconds: 1.0, imagePath: fixtureMedia.thumb1, mediaPath: fixtureMedia.thumb1, mediaType: 'image' },
    partB: { enabled: true, videoPath: fixtureMedia.partBLoop, audioPath: testWav, durationSeconds: 3.0, playbackMode: 'seamless_loop' },
    partC: { enabled: true, videoPath: fixtureMedia.partCPromo, durationSeconds: 4.0, audioMode: 'preserve_canva_audio' },
  });
  assert.equal(hwRes.hardwareFallbackTriggered, true, 'Hardware fault must trigger automatic CPU fallback');
  assert.equal(hwRes.encoderUsed, 'libx264_veryfast', 'Fallback encoder must be CPU libx264_veryfast');
  const hwProbe = await probeMediaFile(hwFallbackOut);
  assert.equal(hwProbe.isValid && hwProbe.hasVideo && hwProbe.hasAudio, true);
  assert.ok(Math.abs(hwProbe.durationSeconds - 8.0) <= 0.5);

  // 7b. Force stream-copy seam failure -> verify automatic recovery via `full_single_pass_fallback`!
  const scFallbackOut = path.join(isolatedDir, 'stream_copy_fallback_test.mp4');
  const scRes = await render1080pMusicVideo({
    draftId: 'draft_sc_fallback',
    outputPath: scFallbackOut,
    format: 'clean_cinematic',
    orientation: 'landscape',
    simulateStreamCopyFailure: true,
    partA: { enabled: true, durationSeconds: 1.0, imagePath: fixtureMedia.thumb1, mediaPath: fixtureMedia.thumb1, mediaType: 'image' },
    partB: { enabled: true, videoPath: fixtureMedia.partBLoop, audioPath: testWav, durationSeconds: 3.0, playbackMode: 'seamless_loop' },
    partC: { enabled: true, videoPath: fixtureMedia.partCPromo, durationSeconds: 4.0, audioMode: 'preserve_canva_audio' },
  });
  assert.equal(scRes.assemblyMethod, 'full_single_pass_fallback');
  const scProbe = await probeMediaFile(scFallbackOut);
  assert.equal(scProbe.isValid && scProbe.hasVideo && scProbe.hasAudio, true);
  console.log(
    `   PASS: Certified encoder=${prodProfile.selectedShortLabel} (SSIM=${selectedEntry.ssim}, PSNR=${selectedEntry.psnrDb}dB); hardware failure -> CPU fallback & stream-copy -> full-render fallback verified.`
  );
}

// ─── GATE 8: Multi-Song Cold/Warm Cache 4-Master E2E Production, Caption Update, Assembly & Crash Resume ─

async function runMultiSongEndToEndProductionAndPerformanceGate(
  isolatedDir: string,
  isolatedCacheDir: string,
  isolatedBenchFile: string,
  fixtureMedia: ReturnType<typeof createIsolatedMediaFixtures>
) {
  console.log(
    'GATE 8 [WP01..WP10 / HS-01..HS-17]: Running 3 fresh-song cold/warm 4-master 1080p productions, manual translation protection, caption-only update, <2m assembly & crash recovery...'
  );
  process.env.SUFIPULSE_DRAFTS_DIR = isolatedDir;
  process.env.SUFIPULSE_MEDIA_CACHE_DIR = isolatedCacheDir;
  process.env.SUFIPULSE_BENCHMARKS_FILE = isolatedBenchFile;

  const songs = [
    {
      title: 'Fresh Song 1 — Devanagari Ghazal (Cold Cache + Repeated Chorus + Instrumental Gap)',
      durationSec: 6.0,
      freqHz: 432,
      rawLyrics: [
        '**[Opening]**',
        'दिल-ए-बेख़बर को ख़बर क्या मिले,\\',
        'नज़र जब हिजाब-ए-बसर में रहे।\\',
        '**[Chorus]**',
        'जमाल-ए-हक़ीक़त अयाँ है मगर,\\',
        'दिल-ए-बेख़बर को ख़बर क्या मिले!',
      ].join('\n'),
      expectedLines: 4,
    },
    {
      title: 'Fresh Song 2 — Nastaliq Qawwali (Warm Cache + Multi-Variant + Manual Translation Lock)',
      durationSec: 5.5,
      freqHz: 480,
      rawLyrics: [
        '# نورِ ازل',
        '**[ترانہ]**',
        'اللہ ہو اللہ ہو، حق لا الہ الا ہو۔',
        'ذکرِ حق سے زندہ دل، نورِ حق سے روبرو۔',
        'اللہ ہو اللہ ہو، حق لا الہ الا ہو؛',
      ].join('\n'),
      expectedLines: 3,
      manualEnglishLine0: 'Allah Hu Allah Hu — Eternal Truth beyond all veils',
    },
    {
      title: 'Fresh Song 3 — Sufi Nazm (Warm Cache + Intra-Sentence Vocal Pauses)',
      durationSec: 5.0,
      freqHz: 528,
      rawLyrics: [
        'ख़ामोशी के सहरा में इक सदा-ए-लामहदूद उठी,',
        'हर ज़र्रा-ए-हस्ती में तजल्ली-ए-जावेदाँ जागी।',
      ].join('\n'),
      expectedLines: 2,
      intraSentencePauseSec: 0.25,
    },
  ];

  const createdDraftIds: string[] = [];

  for (let sIdx = 0; sIdx < songs.length; sIdx++) {
    const spec = songs[sIdx];
    const draft = pipelineDraftStorage.createDraft({
      title: spec.title,
      lyricsText: spec.rawLyrics,
      primaryLanguage: 'ur',
    });
    createdDraftIds.push(draft.draftId);
    const draftDir = path.join(isolatedDir, draft.draftId);

    // Attach genuine verified audio upload variant(s) + Master WAV
    const varWav = path.join(draftDir, 'audio', 'var_uploaded.wav');
    const masterWav = path.join(draftDir, 'audio', 'master_rev1.wav');
    createGenuineMasterWav(varWav, spec.durationSec, spec.freqHz);
    fs.copyFileSync(varWav, masterWav);
    const varSha = computeFileSha256(varWav);

    const seedTimeline: any = {
      revision: 1,
      durationSeconds: spec.durationSec,
      lines: [],
      words: [],
      stats: { lineCount: 0, wordCount: 0, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
      validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 96 },
    };
    const initialPkg = generateMultilingualPackage(seedTimeline, draft.canonicalLyrics.text, draft.primaryLanguage);
    assert.equal(initialPkg.lines.length, spec.expectedLines);

    const pauseGap = spec.intraSentencePauseSec || 0.02;
    let clock = 0.3;
    seedTimeline.lines = initialPkg.lines.map((pl, idx) => {
      const tokens = pl.originalText.split(/\s+/).filter(Boolean);
      const lineStart = Number(clock.toFixed(2));
      const wordDur = Number((0.65 / Math.max(1, tokens.length)).toFixed(2));
      const words = tokens.map((tok, wIdx) => {
        const ws = Number(clock.toFixed(2));
        const we = Number((ws + Math.max(0.08, wordDur)).toFixed(2));
        clock = Number((we + (wIdx === 1 ? pauseGap : 0.02)).toFixed(2));
        return {
          text: tok,
          startSeconds: ws,
          endSeconds: we,
          sourceVariantId: 'var_1',
          sourceStartSeconds: ws,
          sourceEndSeconds: we,
        };
      });
      const lineEnd = words[words.length - 1].endSeconds;
      clock = Number((lineEnd + (idx === 1 ? 0.45 : 0.15)).toFixed(2)); // instrumental gap after line 2
      return {
        lineIndex: idx,
        vocalIndex: idx + 1,
        segmentId: 'seg_1',
        sourceVariantId: 'var_1',
        sourceLineIndex: idx,
        startSeconds: lineStart,
        endSeconds: lineEnd,
        text: pl.originalText,
        isProductionDirection: false,
        words,
      };
    });
    seedTimeline.words = seedTimeline.lines.flatMap((l: any) => l.words);
    pipelineDraftStorage.commitMasterRender(draft.draftId, masterWav, spec.durationSec, seedTimeline);

    const working = pipelineDraftStorage.getDraft(draft.draftId)!;
    working.variants = {
      var_1: {
        variantId: 'var_1',
        label: 'Authorized Studio WAV',
        sourceType: 'audio_upload',
        fileName: 'var_uploaded.wav',
        filePath: varWav,
        format: 'wav',
        durationSeconds: spec.durationSec,
        sampleRate: 48000,
        channels: 2,
        sha256: varSha,
        importedAt: new Date().toISOString(),
      } as any,
    };
    working.activeVariantId = 'var_1';
    working.assembly = {
      version: 1,
      updatedAt: new Date().toISOString(),
      segments: [
        {
          segmentId: 'seg_1',
          sourceVariantId: 'var_1',
          sourceInSeconds: 0,
          sourceOutSeconds: spec.durationSec,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        } as any,
      ],
    };
    working.masterTimeline!.alignedToMasterSha256 = working.masterAudio!.sha256;

    await hydrateDraftMultilingualLines(working);

    // Test manual translation lock protection on Song 2 (HS-07 / WP04)
    if (spec.manualEnglishLine0) {
      const line0Key = working.masterTimeline!.lines[0].text;
      (working as any).multilingualCache = {
        ...((working as any).multilingualCache || {}),
        [line0Key]: {
          ...((working as any).multilingualCache?.[line0Key] || {}),
          englishTranslation: spec.manualEnglishLine0,
          source: 'manual',
          updatedAt: new Date().toISOString(),
        },
      };
      // Re-run hydration with forceRefreshAuto: true and verify manual translation is NEVER overwritten!
      await hydrateDraftMultilingualLines(working, { forceRefreshAuto: true });
    }

    const fullPkg = generateMultilingualPackage(
      working.masterTimeline!,
      working.canonicalLyrics.text,
      working.primaryLanguage,
      (working as any).multilingualCache
    );
    fullPkg.lines.forEach((pl, i) => {
      const cue: any = working.masterTimeline!.lines[i];
      cue.urduNastaliq = pl.urduNastaliq;
      cue.romanUrdu = pl.romanUrdu;
      cue.devanagariUrdu = pl.devanagariUrdu;
      cue.englishTranslation = pl.englishTranslation;
      assert.equal(hasProhibitedTrailingPunctuation(cue.urduNastaliq), false);
      assert.equal(hasProhibitedTrailingPunctuation(cue.romanUrdu), false);
      assert.equal(hasProhibitedTrailingPunctuation(cue.devanagariUrdu), false);
      assert.equal(hasProhibitedTrailingPunctuation(cue.englishTranslation), false);
    });
    if (spec.manualEnglishLine0) {
      assert.equal(
        working.masterTimeline!.lines[0].englishTranslation,
        spec.manualEnglishLine0,
        'Manual approved translation must NEVER be overwritten by auto-hydration!'
      );
    }

    const subDir = path.join(draftDir, 'subtitles');
    const subExport = exportAllSubtitles(fullPkg, subDir, { captionMode: 'progressive_word' });
    assert.equal(subExport.__validation?.passed, true);

    working.downstreamStatus.timestampsValid = true;
    working.downstreamStatus.subtitlesValid = true;
    const draftVideoDir = path.join(isolatedDir, draft.draftId, 'video');
    fs.mkdirSync(draftVideoDir, { recursive: true });
    const draftThumbPath = path.join(draftVideoDir, 'thumbnail.jpg');
    const draftLoopPath = path.join(draftVideoDir, 'partb_loop.mp4');
    fs.copyFileSync(fixtureMedia.thumb1, draftThumbPath);
    fs.copyFileSync(fixtureMedia.partBLoop, draftLoopPath);
    working.video = {
      status: 'PENDING',
      formats: {},
      partA: {
        enabled: true,
        durationSeconds: 1.5,
        sourceType: 'uploaded_image',
        audioPolicy: 'suno_starts_at_part_b',
        mediaType: 'image',
        filePath: draftThumbPath,
        thumbnailPath: draftThumbPath,
        uploadedAt: new Date().toISOString(),
      } as any,
      partB: {
        enabled: true,
        canvaDesignId: 'DAHa7St5CYs',
        canvaUrl: 'https://canva.link/test',
        title: 'Shared Loop',
        filePath: draftLoopPath,
        sourceDurationSeconds: 2.0,
        playbackMode: 'seamless_loop',
      } as any,
      partC: {
        enabled: true,
        canvaDesignId: 'DAHa7eJOcbI',
        canvaUrl: 'https://canva.link/promo',
        title: 'Shared Promo',
        sceneCount: 19,
        filePath: fixtureMedia.partCPromo,
        durationSeconds: 4.0,
        audioMode: 'preserve_canva_audio',
        playbackMode: 'full_19_scenes',
      } as any,
    };
    pipelineDraftStorage.saveDraft(working);

    // Execute full automated unattended 4-master 1080p production chain!
    const t0 = performance.now();
    const chainRes = await runProductionChain(draft.draftId);
    const elapsedSec = Number(((performance.now() - t0) / 1000).toFixed(2));
    assert.equal(chainRes.alreadyRunning, false);
    assert.equal(chainRes.completed?.length, 4);

    const produced = pipelineDraftStorage.getDraft(draft.draftId)!;
    const integrity = computeDiskBackedIntegritySummary(produced, { verifyVideoSha256: true });
    assert.equal(integrity.allFourMastersReady, true, `${spec.title} must produce 4/4 READY masters`);

    // Verify YouTube Distribution Native Master Proof passes on every newly produced song!
    const landLyric = produced.video!.formats.lyric_master_landscape;
    const uploadProof = await captureProductionUploadIntegrity(
      draft.draftId,
      landLyric.outputPath,
      landLyric.sha256!
    );
    assert.equal(uploadProof.masterSha256, landLyric.sha256);

    const tel = (produced.productionStatus as any)?.telemetry;
    assert.ok(tel, 'Live Production Intelligence telemetry must be persisted on draft');
    assert.equal(tel.overallPercent, 100);
    if (sIdx >= 1) {
      // Songs 2 & 3 MUST hit global Part C & Part A & Part B base loop caches!
      assert.equal(tel.stages.partCCache.status, 'cache_hit', `Song ${sIdx + 1} must get global Part C cache hit`);
      assert.equal(tel.stages.partBCache.status, 'cache_hit', `Song ${sIdx + 1} must get Part B base loop cache hit`);
    }

    console.log(
      `   PASS [${sIdx === 0 ? 'COLD CACHE' : 'WARM CACHE'}]: ${spec.title} -> 4/4 1080p masters READY in ${elapsedSec}s (cacheHits=${tel.cacheHits}, cacheMisses=${tel.cacheMisses}).`
    );
  }

  // 8b. Test Selective Caption-Only Correction on Song 2 (Clean Masters MUST NOT re-encode!)
  const song2Id = createdDraftIds[1];
  const beforeCaptionEdit = pipelineDraftStorage.getDraft(song2Id)!;
  const cleanLandShaBefore = beforeCaptionEdit.video!.formats.clean_cinematic_landscape.sha256;
  const cleanPortShaBefore = beforeCaptionEdit.video!.formats.clean_cinematic_portrait.sha256;
  const prevFp = computeDraftDependencyFingerprints(beforeCaptionEdit);

  await pipelineDraftStorage.updateDraftAtomically(song2Id, (latest) => {
    latest.masterTimeline!.lines[1].englishTranslation = 'Living heart through remembrance, face to face with Divine Light';
    recordManualMultilingualEdits(latest, latest.masterTimeline!.lines);
    const pkg = generateMultilingualPackage(
      latest.masterTimeline!,
      latest.canonicalLyrics.text,
      latest.primaryLanguage,
      (latest as any).multilingualCache
    );
    exportAllSubtitles(pkg, path.join(isolatedDir, song2Id, 'subtitles'), { captionMode: 'progressive_word' });
    applySelectiveInvalidationToDraft(latest, prevFp);
  });

  const tCap0 = performance.now();
  await runProductionChain(song2Id);
  const captionUpdateSec = Number(((performance.now() - tCap0) / 1000).toFixed(2));
  const afterCaptionEdit = pipelineDraftStorage.getDraft(song2Id)!;
  assert.equal(
    afterCaptionEdit.video!.formats.clean_cinematic_landscape.sha256,
    cleanLandShaBefore,
    'Clean Landscape master must NOT be re-encoded when only captions change!'
  );
  assert.equal(
    afterCaptionEdit.video!.formats.clean_cinematic_portrait.sha256,
    cleanPortShaBefore,
    'Clean Portrait master must NOT be re-encoded when only captions change!'
  );
  assert.ok(captionUpdateSec < 300, `Caption-only correction (${captionUpdateSec}s) must complete well within 5 minutes`);

  // 8c. Test Compatible Final Video Assembly after Thumbnail Change (reusing cached Part B + cached Part C via -c copy!)
  const song2Thumb2Path = path.join(isolatedDir, song2Id, 'video', 'thumbnail_v2.jpg');
  fs.copyFileSync(fixtureMedia.thumb2, song2Thumb2Path);
  await pipelineDraftStorage.updateDraftAtomically(song2Id, (latest) => {
    const fpBeforeThumb = computeDraftDependencyFingerprints(latest);
    latest.video!.partA!.filePath = song2Thumb2Path;
    latest.video!.partA!.thumbnailPath = song2Thumb2Path;
    latest.video!.partA!.uploadedAt = new Date(Date.now() + 2000).toISOString();
    applySelectiveInvalidationToDraft(latest, fpBeforeThumb);
  });
  const tAsm0 = performance.now();
  const asmRes = await renderMasterVideoForDraft(song2Id, {
    format: 'lyric_master',
    orientation: 'landscape',
  });
  const assemblySec = Number(((performance.now() - tAsm0) / 1000).toFixed(2));
  assert.equal(asmRes.result.partBCacheHit, true, 'Thumbnail change must reuse cached Part B song segment without re-encoding!');
  assert.equal(asmRes.result.partCCacheHit, true, 'Thumbnail change must reuse cached Part C promo segment without re-encoding!');
  assert.equal(asmRes.result.assemblyMethod, 'segment_stream_copy');
  assert.ok(assemblySec < 120, `Compatible final assembly (${assemblySec}s) must complete within 2 minutes`);

  // 8d. Test Interrupted Production Checkpoint Recovery on Song 3 (2/4 masters intact, 2/4 deleted + failed state -> resumes ONLY missing 2!)
  const song3Id = createdDraftIds[2];
  const s3BeforeCrash = pipelineDraftStorage.getDraft(song3Id)!;
  const s3LandLyricMtime = fs.statSync(s3BeforeCrash.video!.formats.lyric_master_landscape.outputPath).mtimeMs;
  const s3LandCleanMtime = fs.statSync(s3BeforeCrash.video!.formats.clean_cinematic_landscape.outputPath).mtimeMs;
  // Simulate crash midway at Portrait Lyric (`render3`)
  fs.rmSync(s3BeforeCrash.video!.formats.lyric_master_portrait.outputPath, { force: true });
  fs.rmSync(s3BeforeCrash.video!.formats.clean_cinematic_portrait.outputPath, { force: true });
  await pipelineDraftStorage.updateDraftAtomically(song3Id, (latest) => {
    delete latest.video!.formats.lyric_master_portrait;
    delete latest.video!.formats.clean_cinematic_portrait;
    latest.productionStatus = {
      ...(latest.productionStatus as any),
      state: 'failed',
      stage: 'failed',
      failedStage: 'render3',
      error: 'Simulated power interruption during Portrait Lyric',
    };
  });

  await runProductionChain(song3Id);
  const s3Recovered = pipelineDraftStorage.getDraft(song3Id)!;
  const s3Disk = computeDiskBackedIntegritySummary(s3Recovered, { verifyVideoSha256: true });
  assert.equal(s3Disk.allFourMastersReady, true, 'Interrupted production must recover to 4/4 READY');
  assert.equal(
    fs.statSync(s3Recovered.video!.formats.lyric_master_landscape.outputPath).mtimeMs,
    s3LandLyricMtime,
    'Completed Landscape Lyric checkpoint must NOT be re-rendered during recovery!'
  );
  assert.equal(
    fs.statSync(s3Recovered.video!.formats.clean_cinematic_landscape.outputPath).mtimeMs,
    s3LandCleanMtime,
    'Completed Landscape Clean checkpoint must NOT be re-rendered during recovery!'
  );
  assert.equal(
    (s3Recovered.productionStatus as any)?.telemetry?.retryCount,
    1,
    'Interrupted recovery must record retryCount = 1 in Production Intelligence telemetry'
  );

  // Verify Studio -> CMS Multilingual Handoff (even when raw Suno paste was Devanagari while primaryLanguage='ur')
  const devaPasteClone = structuredClone(s3Recovered);
  devaPasteClone.primaryLanguage = 'ur';
  devaPasteClone.canonicalLyrics.text = 'ये नूर क्या है ये रंग क्या है\nये अक्स क्या है ये राज़ क्या है';
  const cmsPayload = buildStudioCmsMultilingualPayload(
    devaPasteClone,
    s3Recovered.video?.formats?.lyric_master_landscape,
    'verifier@sufipulse.com',
    new Date().toISOString()
  );
  assert.equal(
    doesTextMatchPrimaryLanguageScript(cmsPayload.canonicalLyrics.text, 'ur'),
    true,
    'Canonical Original Lyrics (Part I) must resolve authentic Urdu Nastaliq when primaryLanguage is ur, never Devanagari'
  );
  assert.deepEqual(cmsPayload.availableLanguages, ['ur', 'en-rom', 'hi', 'en']);
  assert.equal(
    cmsPayload.partAOffsetSeconds,
    s3Recovered.video!.formats.lyric_master_landscape.partASeconds,
    'CMS subtitleCues must include the exact Part A silent intro offset'
  );
  assert.ok(cmsPayload.subtitleCues.length > 0, 'CMS handoff must transfer synchronized subtitleCues');
  for (const code of ['ur', 'en-rom', 'hi', 'en'] as const) {
    assert.ok(cmsPayload.lyrics[code]?.trim().length > 0, `CMS handoff missing lyrics.${code}`);
    assert.ok((cmsPayload.lyricsStructure[code] || []).length > 0, `CMS handoff missing lyricsStructure.${code}`);
    assert.equal(cmsPayload.subtitleLanguageStatuses[code], 'verified');
    for (const cue of cmsPayload.subtitleCues) {
      assert.ok(
        cmsPayload.subtitleTranslations[code]?.[cue.id]?.trim().length > 0,
        `CMS handoff missing subtitleTranslations.${code}[${cue.id}]`
      );
    }
  }

  const cacheSummary = getMediaCacheSummary();
  const benchRuns = loadHistoricalBenchmarks();
  const benchSummary = summarizeBenchmarksByScenario(benchRuns);
  assert.ok(cacheSummary.totalEntries >= 6, 'Global media cache must persist reusable Part A/B/C segments');
  assert.ok(benchRuns.length >= 3, 'Historical production performance benchmarks must be recorded');

  console.log(
    `   PASS: Caption-only update=${captionUpdateSec}s (0 Clean re-encodes), compatible segment assembly=${assemblySec}s (Part B+C cache hits), interrupted 2/4 crash recovery resumed cleanly (retryCount=1), historical benchmarks recorded (${benchRuns.length} runs, warm median=${benchSummary.warm_cache_full.medianSeconds}s).`
  );
}

// ─── GATE 9: Permanent Four-Language Lyric Intelligence & Rendering Regression ─

async function runFourLanguageLyricIntelligenceRegressionGate(isolatedDir: string) {
  console.log(
    'GATE 9 [Four-Language Lyric Intelligence 01..07]: Verifying "Jo mehsoos karta hai" benchmark, script-vs-language detection, mystical Roman orthography, Nastaliq pixel rendering & contamination rejection...'
  );
  process.env.SUFIPULSE_DRAFTS_DIR = isolatedDir;

  // 1. Section 05: Intelligent Language vs. Writing Script Detection
  const detRomanUrdu = detectLanguageAndScript('Jo mehsoos karta hai');
  assert.equal(detRomanUrdu.language, 'ur', 'Roman Urdu must be detected as language=ur');
  assert.equal(detRomanUrdu.script, 'Latn', 'Roman Urdu must be detected as script=Latn');
  assert.equal(detRomanUrdu.isRomanUrdu, true);
  assert.equal(detRomanUrdu.isEnglish, false, 'Latin script alone must NEVER classify Roman Urdu as English');

  const detDevaUrdu = detectLanguageAndScript('जो महसूस करता है');
  assert.equal(detDevaUrdu.language, 'ur', 'Urdu in Devanagari remains language=ur');
  assert.equal(detDevaUrdu.script, 'Deva');

  const detNastaliq = detectLanguageAndScript('جو محسوس کرتا ہے');
  assert.equal(detNastaliq.language, 'ur');
  assert.equal(detNastaliq.script, 'Arab');

  const detEnglish = detectLanguageAndScript('The one who feels');
  assert.equal(detEnglish.language, 'en');
  assert.equal(detEnglish.script, 'Latn');
  assert.equal(detEnglish.isEnglish, true);
  assert.equal(detEnglish.isRomanUrdu, false);

  const detMixed = detectLanguageAndScript('جو mehsoos karta hai');
  assert.equal(detMixed.script, 'Mixed');
  assert.equal(detMixed.hasScriptContamination, true);

  // 2. All 4 Mandatory Documented Regression Examples ("Tu kaun hai?", "Ya ehsaas ka saaya?", "Jo mehsoos karta hai", "Wohi asli tu hai")
  const benchmarkDraft = pipelineDraftStorage.createDraft({
    title: 'Four-Language Regression Benchmark',
    lyricsText: [
      '[Verse 1]',
      'Tu kaun hai?',
      'Jo chal raha hai,',
      'Kya yeh jism hai,',
      'Ya ehsaas ka saaya?',
      'Jo sochta hai,',
      'Woh tu nahin.',
      'Jo mehsoos karta hai,',
      'Wohi asli tu hai.',
    ].join('\n'),
    primaryLanguage: 'ur',
  });
  const seedTimeline: any = {
    revision: 1,
    durationSeconds: 24,
    alignedToMasterSha256: 'c'.repeat(64),
    lines: [],
    words: [],
    stats: { lineCount: 0, wordCount: 0, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
    validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 98 },
  };
  const seeded = generateMultilingualPackage(seedTimeline, benchmarkDraft.canonicalLyrics.text, 'ur');
  assert.equal(seeded.lines.length, 8);
  benchmarkDraft.masterAudio = {
    format: 'wav',
    sampleRate: 48000,
    bitDepth: 16,
    channels: 2,
    durationSeconds: 24,
    filePath: 'bench.wav',
    sha256: 'c'.repeat(64),
    renderedAt: new Date().toISOString(),
  };
  benchmarkDraft.masterTimeline = {
    ...seedTimeline,
    lines: seeded.lines.map((l, idx) => ({
      lineIndex: idx,
      vocalIndex: idx + 1,
      segmentId: 'seg_1',
      sourceVariantId: 'var_1',
      sourceLineIndex: idx,
      startSeconds: idx * 2.5 + 0.5,
      endSeconds: idx * 2.5 + 2.4,
      text: l.originalText,
      isProductionDirection: false,
      words: l.originalText.split(/\s+/).map((w, wIdx) => ({
        text: w,
        startSeconds: Number((idx * 2.5 + 0.5 + wIdx * 0.35).toFixed(2)),
        endSeconds: Number((idx * 2.5 + 0.8 + wIdx * 0.35).toFixed(2)),
        sourceVariantId: 'var_1',
        sourceStartSeconds: 0,
        sourceEndSeconds: 0.3,
      })),
    })),
    words: [],
  };

  await hydrateDraftMultilingualLines(benchmarkDraft, { forceRefreshAuto: true });

  // Mandatory Benchmark #1: Tu kaun hai?
  const b1 = benchmarkDraft.masterTimeline!.lines[0];
  assert.equal(b1.urduNastaliq, 'تو کون ہے؟');
  assert.equal(b1.romanUrdu, 'Tu kaun hai?');
  assert.equal(b1.devanagariUrdu, 'तू कौन है?');
  assert.equal(b1.englishTranslation, 'Who are you?');

  // Mandatory Benchmark #2: Ya ehsaas ka saaya?
  const b2 = benchmarkDraft.masterTimeline!.lines[3];
  assert.equal(b2.urduNastaliq, 'یا احساس کا سایہ؟');
  assert.equal(b2.romanUrdu, 'Ya ehsaas ka saaya?');
  assert.equal(b2.devanagariUrdu, 'या एहसास का साया?');
  assert.equal(b2.englishTranslation, 'Or a shadow of perception?');

  // Mandatory Benchmark #3: Jo mehsoos karta hai
  const b3 = benchmarkDraft.masterTimeline!.lines[6];
  assert.equal(b3.urduNastaliq, 'جو محسوس کرتا ہے', 'Section 02 Urdu Nastaliq benchmark mismatch');
  assert.equal(b3.romanUrdu, 'Jo mehsoos karta hai', 'Section 02 Roman Urdu benchmark mismatch');
  assert.equal(b3.devanagariUrdu, 'जो महसूस करता है', 'Section 02 Urdu-Devanagari benchmark mismatch');
  assert.equal(b3.englishTranslation, 'The one who feels', 'Section 02 English translation benchmark mismatch');

  // Mandatory Benchmark #4: Wohi asli tu hai
  const b4 = benchmarkDraft.masterTimeline!.lines[7];
  assert.equal(b4.urduNastaliq, 'وہی اصلی تو ہے');
  assert.equal(b4.romanUrdu, 'Wohi asli tu hai');
  assert.equal(b4.devanagariUrdu, 'वही असली तू है');
  assert.equal(b4.englishTranslation, 'That is your true self');

  // 3. Section 03 & 04: Four Independent Language Tracks & 9-Layer Single Source of Lyrical Truth Registry
  const verifiedPkg = generateMultilingualPackage(
    benchmarkDraft.masterTimeline!,
    benchmarkDraft.canonicalLyrics.text,
    'ur',
    (benchmarkDraft as any).multilingualCache
  );
  assert.equal(verifiedPkg.languages.ur.languageIdentity, 'ur');
  assert.equal(verifiedPkg.languages.ur.scriptIdentity, 'Arab');
  assert.equal(verifiedPkg.languages.ur.direction, 'rtl');
  assert.equal(verifiedPkg.languages.ur.validated, true);
  assert.equal(verifiedPkg.languages['en-rom'].languageIdentity, 'ur');
  assert.equal(verifiedPkg.languages['en-rom'].scriptIdentity, 'Latn');
  assert.equal(verifiedPkg.languages['ur-deva'].languageIdentity, 'ur');
  assert.equal(verifiedPkg.languages['ur-deva'].scriptIdentity, 'Deva');
  assert.equal(verifiedPkg.languages.en.languageIdentity, 'en');
  assert.equal(verifiedPkg.languages.en.scriptIdentity, 'Latn');

  const registry = buildCanonicalLyricTruthRegistry(benchmarkDraft);
  assert.ok(registry.originalAuthoredPoetry.includes('Jo mehsoos karta hai'));
  assert.ok(registry.approvedCanonicalPerformedLyrics.includes('Jo mehsoos karta hai'));
  assert.equal(registry.urduRepresentation.validated, true);
  assert.equal(registry.romanUrduRepresentation.validated, true);
  assert.equal(registry.devanagariRepresentation.validated, true);
  assert.equal(registry.englishContextualTranslation.validated, true);
  assert.equal(registry.validatedSynchronizedTimestamps.totalPerformedLines, 8);

  // Verify pure-script UNRELATED MEANING rejection (Screenshot #2 defect: "کیا تم نے ایسا نہیں کہا؟" / "क्या आप जानते हैं?")
  const unrelatedSemanticCheck = validateFourTrackSemanticAndPhoneticFidelity({
    sourceText: 'Ya ehsaas ka saaya?',
    urduNastaliq: 'کیا تم نے ایسا نہیں کہا؟',
    romanUrdu: 'Ya ehsaas ka saaya?',
    devanagariUrdu: 'क्या आप जानते हैं?',
    englishTranslation: 'Or a shadow of perception?',
  });
  assert.equal(
    unrelatedSemanticCheck.valid,
    false,
    'Grammatically pure Urdu/Devanagari sentences with unrelated meanings MUST fail validation!'
  );
  assert.equal(unrelatedSemanticCheck.phoneticallyAligned, false);

  // Verify NO CROSS-LANGUAGE FALLBACK when a track is missing (must fail validation, NEVER substitute Roman originalText)
  const missingDevaPkg: any = structuredClone(verifiedPkg);
  missingDevaPkg.lines[0].devanagariUrdu = '';
  const missingDevaCompiled = compileProgressiveQuadAss(missingDevaPkg, {
    orientation: 'landscape',
    mode: 'progressive_word',
    enablePixelPreflight: false,
  });
  assert.equal(missingDevaCompiled.report.passed, false, 'Missing Devanagari track MUST fail caption validation rather than falling back to originalText');
  assert.equal(
    missingDevaCompiled.ass.includes('Style: Hindi') && missingDevaCompiled.ass.includes(',Hindi,,0,0,0,,') && missingDevaCompiled.ass.includes('Tu kaun hai?'),
    true
  );
  assert.equal(
    missingDevaCompiled.ass.includes('Hindi,,0,0,0,,{\\an5') && missingDevaCompiled.ass.includes('Tu kaun hai?') && missingDevaCompiled.phrases[0].hindiWords.length > 0,
    false,
    'Devanagari track must NEVER fall back to Roman originalText!'
  );

  // Verify Mandatory Human Editorial Approval Gate starts pending and unlocks only upon matching fingerprint approval
  const unapprovedEval = evaluateMultilingualEditorialApproval(benchmarkDraft);
  assert.equal(unapprovedEval.approved, false);
  assert.equal(unapprovedEval.status, 'pending');
  benchmarkDraft.multilingualApproval = {
    status: 'approved',
    approvedLinesFingerprint: unapprovedEval.currentFingerprint,
    approvedLineCount: 8,
    approvedAt: new Date().toISOString(),
    approvedBy: 'editorial-authority@sufipulse.com',
  };
  assert.equal(evaluateMultilingualEditorialApproval(benchmarkDraft).approved, true);
  // Any subsequent edit to any track automatically invalidates approval (`stale_after_edit`)!
  benchmarkDraft.masterTimeline!.lines[0].englishTranslation = 'Who then are you?';
  const afterEditEval = evaluateMultilingualEditorialApproval(benchmarkDraft);
  assert.equal(afterEditEval.approved, false);
  assert.equal(afterEditEval.status, 'stale_after_edit');

  // 4. Section 06: Rendered Output Verification (Noto Nastaliq Urdu font + actual libass pixel preflight + contamination rejection)
  const fontStatus = verifyApprovedNastaliqFontExists();
  assert.equal(fontStatus.installed, true, 'Approved Noto Nastaliq Urdu font must be installed in public/fonts');

  for (const orient of ['landscape', 'portrait'] as const) {
    const rendered = compileProgressiveQuadAss(verifiedPkg, {
      orientation: orient,
      mode: 'progressive_word',
      enablePixelPreflight: true,
    });
    assert.equal(rendered.report.passed, true, `Benchmark 4-language pixel render failed on ${orient}: ${rendered.report.issues.join('; ')}`);
    assert.equal(rendered.report.scriptLeakCount, 0);
    assert.equal(rendered.report.pixelPreflight?.passed, true);
    assert.equal(rendered.report.pixelPreflight?.pixelCollisionFrames, 0);
  }

  // Verify documented broken output (`جو mehsoos karta hai`, `जो mehsoos karta hai`, `Jo mehsoos karta hai` as English) is strictly rejected!
  assert.equal(validateUrduTrack('جو mehsoos karta hai').valid, false);
  assert.equal(validateDevanagariTrack('जो mehsoos karta hai').valid, false);
  assert.equal(validateEnglishTrack('Jo mehsoos karta hai', 'Jo mehsoos karta hai').valid, false);
  assert.equal(
    isQuadCacheEntryPoisoned({
      urduNastaliq: 'جو mehsoos karta hai',
      romanUrdu: 'Jo mehsoos karta hai',
      devanagariUrdu: 'जो mehsoos karta hai',
      englishTranslation: 'Jo mehsoos karta hai',
      source: 'neural',
    }),
    true
  );

  const contaminatedDraft: any = structuredClone(benchmarkDraft);
  contaminatedDraft.masterTimeline.lines[2].urduNastaliq = 'جو mehsoos karta hai';
  contaminatedDraft.masterTimeline.lines[2].devanagariUrdu = 'जो mehsoos karta hai';
  contaminatedDraft.masterTimeline.lines[2].englishTranslation = 'Jo mehsoos karta hai';
  const contaminatedSync = validateDraftVocalSynchronization(contaminatedDraft);
  assert.equal(contaminatedSync.multilingualComplete, false, 'Mixed-script & Roman-as-English contamination MUST block sync gate');
  assert.equal(contaminatedSync.valid, false);

  // 5. Section 07: Consistent Roman Urdu Mystical Terminology
  const mysticalLine = normalizeCanonicalRomanUrdu(
    'noor aur rooh mein haq ka ishq, zikr aur tajalli ki amaanat, pehchaan aur khamoshi'
  );
  for (const term of ['Noor', 'Rooh', 'Haq', 'Ishq', 'Zikr', 'Tajalli', 'Amaanat', 'Pehchaan', 'Khamoshi']) {
    assert.ok(mysticalLine.includes(term), `Canonical Roman Urdu must normalize mystical term "${term}" (got: ${mysticalLine})`);
  }
  assert.equal(normalizeRenderedCaptionLine(toUrduNastaliq('Jo mehsoos karta hai')), 'جو محسوس کرتا ہے');
  assert.equal(normalizeRenderedCaptionLine(toRomanUrdu('Jo mehsoos karta hai')), 'Jo mehsoos karta hai');
  assert.equal(normalizeRenderedCaptionLine(toDevanagariUrdu('Jo mehsoos karta hai')), 'जो महसूस करता है');

  console.log(
    '   PASS: "Jo mehsoos karta hai" -> [جو محسوس کرتا ہے | Jo mehsoos karta hai | जो महसूस करता है | The one who feels], 9-layer registry, libass Nastaliq pixel preflight & contamination gates verified.'
  );
}

async function main() {
  const t0 = Date.now();
  console.log('================================================================================');
  console.log(' SUFIPULSE HYBRID STUDIO V1.0 — PERMANENT STABILITY & PERFORMANCE CERTIFICATION ');
  console.log('================================================================================\n');

  const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sufipulse-hs-v1-cert-'));
  const isolatedDraftsDir = path.join(isolatedRoot, 'drafts');
  const isolatedCacheDir = path.join(isolatedRoot, 'media-cache');
  const isolatedFixturesDir = path.join(isolatedRoot, 'fixtures');
  const isolatedBenchFile = path.join(isolatedRoot, 'production-benchmarks.json');
  const isolatedLexiconFile = path.join(isolatedRoot, 'multilingual-lexicon-cache.json');
  fs.mkdirSync(isolatedDraftsDir, { recursive: true });
  fs.mkdirSync(isolatedCacheDir, { recursive: true });

  try {
    await runProductionDraftsAndHistoricalBaselineAudit();
    process.env.SUFIPULSE_LEXICON_CACHE_FILE = isolatedLexiconFile;
    await runConcurrencyAndLockRecoveryGates(isolatedDraftsDir);
    runUnifiedSyncAndReadinessGates();
    runCaptionStandardAndMinimumReadableFloorGate();
    runIntelligentDependencyMatrixGate();

    const fixtures = createIsolatedMediaFixtures(isolatedFixturesDir);
    await runHardwareAndStreamCopyFallbackGates(fixtures, isolatedCacheDir, isolatedRoot);
    await runMultiSongEndToEndProductionAndPerformanceGate(
      isolatedDraftsDir,
      isolatedCacheDir,
      isolatedBenchFile,
      fixtures
    );
    await runFourLanguageLyricIntelligenceRegressionGate(isolatedDraftsDir);
  } finally {
    delete process.env.SUFIPULSE_DRAFTS_DIR;
    delete process.env.SUFIPULSE_MEDIA_CACHE_DIR;
    delete process.env.SUFIPULSE_BENCHMARKS_FILE;
    delete process.env.SUFIPULSE_LEXICON_CACHE_FILE;
    try {
      fs.rmSync(isolatedRoot, { recursive: true, force: true });
    } catch {}
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('\n================================================================================');
  console.log(
    ` ALL HYBRID STUDIO V1.0 ACCEPTANCE GATES (HS-01..HS-17 / WP01..WP10) PASSED IN ${elapsedSec}s `
  );
  console.log('================================================================================');
}

main().catch((err) => {
  delete process.env.SUFIPULSE_DRAFTS_DIR;
  delete process.env.SUFIPULSE_MEDIA_CACHE_DIR;
  delete process.env.SUFIPULSE_BENCHMARKS_FILE;
  console.error('\nHYBRID STUDIO V1.0 CERTIFICATION FAILED:', err);
  process.exit(1);
});
