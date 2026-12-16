import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertStudioEnvironmentWriteAllowed,
  resolveStudioEnvironmentTier,
} from './studio-environment-governance';

export function resolveStableProductionDataDir(): string {
  if (fs.existsSync('/app/.data')) {
    return '/app/.data';
  }
  return path.join(process.cwd(), '.data');
}

export function resolveServerDataDir(): string {
  const tier = resolveStudioEnvironmentTier();
  const stableProdDir = resolveStableProductionDataDir();

  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    const customDir = path.resolve(process.env.DATA_DIR.trim());
    if (tier !== 'stable_production') {
      assertStudioEnvironmentWriteAllowed({
        targetDir: customDir,
        stableProductionRootDir: stableProdDir,
        operationLabel: 'resolveServerDataDir',
        tier,
      });
    }
    return customDir;
  }

  if (tier === 'certification') {
    return path.join(process.cwd(), '.data-certification');
  }
  if (tier === 'development') {
    return path.join(process.cwd(), '.data-development');
  }

  return stableProdDir;
}

export const DATA_DIR = resolveServerDataDir();
