import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateDraftProductionReadiness,
  MASTER_FORMAT_KEYS,
  type DraftIntegritySummary,
  type MasterFormatDiskFact,
  type MasterFormatKey,
} from '@/lib/hybrid-studio-integrity';
import { computeFileSha256, getDraftDir } from '@/server/storage/pipeline-draft-storage';

const REQUIRED_SUBTITLE_FILES = [
  'ur.vtt',
  'ur.srt',
  'en.vtt',
  'en.srt',
  'en-rom.vtt',
  'en-rom.srt',
  'ur-deva.vtt',
  'ur-deva.srt',
  'master_dual_urdu_english.ass',
  'master_dual_urdu_english_portrait.ass',
];

/**
 * Inspect actual on-disk video & subtitle artifacts for a draft and compute the authoritative
 * `DraftIntegritySummary` (Critical 02 & Critical 03 — HS-12 / HS-17).
 *
 * Set `verifyVideoSha256: true` on high-assurance gates (e.g. `approve-final` and regression tests);
 * leave `false` on fast 6s UI polling so 500MB of MP4s aren't re-hashed every poll when size & mtime match.
 */
export function computeDiskBackedIntegritySummary(
  draft: any,
  options?: { verifyVideoSha256?: boolean }
): DraftIntegritySummary {
  const draftDir = getDraftDir(draft.draftId);
  const subDir = path.join(draftDir, 'subtitles');
  const verifySha = options?.verifyVideoSha256 === true;

  const requiredSubtitlesExist =
    fs.existsSync(subDir) &&
    REQUIRED_SUBTITLE_FILES.every((name) => {
      const p = path.join(subDir, name);
      return fs.existsSync(p) && fs.statSync(p).size >= 30;
    });

  let landscapeCaptionValid: boolean | undefined;
  let portraitCaptionValid: boolean | undefined;
  const valPath = path.join(subDir, 'caption_validation.json');
  if (fs.existsSync(valPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(valPath, 'utf8'));
      landscapeCaptionValid = Boolean(parsed?.passed && parsed?.landscape?.passed);
      portraitCaptionValid = Boolean(parsed?.passed && parsed?.portrait?.passed);
    } catch {
      landscapeCaptionValid = false;
      portraitCaptionValid = false;
    }
  }

  const diskFacts: Partial<Record<MasterFormatKey, MasterFormatDiskFact>> = {};

  for (const key of MASTER_FORMAT_KEYS) {
    const legacyKey =
      key === 'lyric_master_landscape'
        ? 'lyric_master'
        : key === 'clean_cinematic_landscape'
        ? 'clean_cinematic'
        : null;
    const info = draft?.video?.formats?.[key] || (legacyKey ? draft?.video?.formats?.[legacyKey] : undefined);
    const outPath = info?.outputPath;
    const exists = Boolean(outPath && fs.existsSync(outPath));
    const sizeBytes = exists ? fs.statSync(outPath).size : 0;
    let sha256Matches: boolean | undefined;
    if (verifySha && exists && info?.sha256) {
      sha256Matches = computeFileSha256(outPath) === info.sha256;
    }
    const isPortrait = key.endsWith('_portrait');
    const isLyric = key.startsWith('lyric_master');
    diskFacts[key] = {
      exists,
      sizeBytes,
      sha256Matches,
      requiredSubtitlesExist: isLyric ? requiredSubtitlesExist : true,
      captionValidationPassed: isLyric
        ? isPortrait
          ? portraitCaptionValid
          : landscapeCaptionValid
        : true,
    };
  }

  return evaluateDraftProductionReadiness(draft, diskFacts);
}
