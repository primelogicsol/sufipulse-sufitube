/**
 * lib/studio-environment-governance.ts
 *
 * SufiPulse Studio — Section 07: Permanent Three-Environment Release Governance.
 *
 * Strictly separates:
 *   1. `development`        — Isolated developer sandbox (`.data-development`), zero live external uploads.
 *   2. `certification`      — Mandatory automated & operator certification sandbox (`.data-certification` or `os.tmpdir()`),
 *                             hard-blocked from ever mutating `.data/pipeline-drafts` or `.data/cms-releases.json`
 *                             or publishing to external platforms.
 *   3. `stable_production`  — Certified **SufiPulse Studio V1.0 Stable Production Edition** workspace (`.data`),
 *                             reserved exclusively for Dr. Fayaz Khan's real compositions & approved releases.
 *
 * Pure TypeScript (no top-level `fs` import) so both React Client Components and Node Server Services can read metadata.
 */

export type StudioEnvironmentTier = 'stable_production' | 'certification' | 'development';

export const STUDIO_EDITION_VERSION = '1.0.0';
export const STUDIO_EDITION_LABEL = 'SufiPulse Studio V1.0 Stable Production Edition';

export interface StudioEnvironmentDescriptor {
  tier: StudioEnvironmentTier;
  editionVersion: string;
  editionTitle: string;
  badgeLabel: string;
  description: string;
  allowLiveExternalPublishing: boolean;
  isolatedFromStableProductionData: boolean;
  promotionPolicySummary: string;
}

export function resolveStudioEnvironmentTier(rawEnv?: string | null): StudioEnvironmentTier {
  const val = String(
    rawEnv ??
      (typeof process !== 'undefined'
        ? process.env.SUFIPULSE_STUDIO_ENV || process.env.NEXT_PUBLIC_SUFIPULSE_STUDIO_ENV || ''
        : '')
  )
    .trim()
    .toLowerCase();

  if (val === 'certification' || val === 'cert' || val === 'staging') {
    return 'certification';
  }
  if (val === 'development' || val === 'dev_sandbox' || val === 'sandbox') {
    return 'development';
  }
  return 'stable_production';
}

export function getStudioEnvironmentDescriptor(
  tierOverride?: StudioEnvironmentTier
): StudioEnvironmentDescriptor {
  const tier = tierOverride ?? resolveStudioEnvironmentTier();

  if (tier === 'certification') {
    return {
      tier: 'certification',
      editionVersion: STUDIO_EDITION_VERSION,
      editionTitle: 'SufiPulse Studio — Certification Environment',
      badgeLabel: 'CERTIFICATION SANDBOX (ISOLATED)',
      description:
        'Isolated end-to-end operational certification environment. Hard-fenced from Stable Production drafts, CMS releases, and external YouTube publishing.',
      allowLiveExternalPublishing: false,
      isolatedFromStableProductionData: true,
      promotionPolicySummary:
        'Changes must pass all 14 operational certification benchmarks in Certification before promotion to Stable Production.',
    };
  }

  if (tier === 'development') {
    return {
      tier: 'development',
      editionVersion: STUDIO_EDITION_VERSION,
      editionTitle: 'SufiPulse Studio — Development Sandbox',
      badgeLabel: 'DEVELOPMENT SANDBOX (ISOLATED)',
      description:
        'Isolated engineering development workspace. Never touches Dr. Fayaz Khan’s Stable Production compositions or external channels.',
      allowLiveExternalPublishing: false,
      isolatedFromStableProductionData: true,
      promotionPolicySummary:
        'Unverified code remains isolated in Development until promoted through Certification.',
    };
  }

  return {
    tier: 'stable_production',
    editionVersion: STUDIO_EDITION_VERSION,
    editionTitle: STUDIO_EDITION_LABEL,
    badgeLabel: 'V1.0 STABLE PRODUCTION EDITION',
    description:
      'Protected operator workspace for real SufiPulse compositions. Automated tests and experimental code are strictly isolated from this environment.',
    allowLiveExternalPublishing: true,
    isolatedFromStableProductionData: false,
    promotionPolicySummary:
      'Active production sessions are protected from automated test mutations and uncertified changes.',
  };
}

/**
 * Normalizes a filesystem path for cross-platform prefix comparison without requiring Node `path`.
 */
function normalizeFsPathForGuard(p: string): string {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Throws a hard governance error if `certification` or `development` sandbox attempts to target
 * the live `.data` Stable Production directory.
 */
export function assertStudioEnvironmentWriteAllowed(params: {
  targetDir: string;
  stableProductionRootDir: string;
  operationLabel: string;
  tier?: StudioEnvironmentTier;
}): void {
  const tier = params.tier ?? resolveStudioEnvironmentTier();
  if (tier === 'stable_production') return;

  const targetNorm = normalizeFsPathForGuard(params.targetDir);
  const prodNorm = normalizeFsPathForGuard(params.stableProductionRootDir);

  if (!prodNorm) return;
  if (targetNorm === prodNorm || targetNorm.startsWith(`${prodNorm}/`)) {
    throw new Error(
      `STUDIO_GOVERNANCE_VIOLATION: Environment "${tier}" is strictly prohibited from mutating Stable Production storage (${params.operationLabel}). Use isolated Certification/Development storage.`
    );
  }
}
