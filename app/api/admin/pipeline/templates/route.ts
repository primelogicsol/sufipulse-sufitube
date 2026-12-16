import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  getBaseDataDir,
  isValidDraftId,
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import {
  BUILT_IN_STUDIO_TEMPLATES,
  extractSanitizedTemplatePreferencesFromDraft,
  verifyTemplateContainsZeroSongData,
  type StudioProductionTemplate,
} from '@/lib/studio-production-templates';
import { isMultiSourceMode } from '@/lib/studio-multipart-assembly';

export const dynamic = 'force-dynamic';

function getCustomTemplatesPath(): string {
  return path.join(getBaseDataDir(), 'studio-production-templates.json');
}

function readCustomTemplates(): StudioProductionTemplate[] {
  const p = getCustomTemplatesPath();
  if (!fs.existsSync(p)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCustomTemplates(templates: StudioProductionTemplate[]): void {
  const p = getCustomTemplatesPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(templates, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const custom = readCustomTemplates();
  return NextResponse.json(
    {
      success: true,
      templates: [...BUILT_IN_STUDIO_TEMPLATES, ...custom],
      builtInCount: BUILT_IN_STUDIO_TEMPLATES.length,
      customCount: custom.length,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || 'save_from_draft');

    // 1. Save Current Draft Preferences as Reusable Template (Strictly Sanitized!)
    if (action === 'save_from_draft') {
      const draftId = String(body?.draftId || '');
      const name = String(body?.name || '').trim();
      if (!isValidDraftId(draftId)) {
        return NextResponse.json({ error: 'Valid draftId is required' }, { status: 400 });
      }
      if (!name) {
        return NextResponse.json({ error: 'Template name is required' }, { status: 400 });
      }
      const draft = pipelineDraftStorage.getDraft(draftId);
      if (!draft) {
        return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
      }

      const prefs = extractSanitizedTemplatePreferencesFromDraft(draft);
      const now = new Date().toISOString();
      const tpl: StudioProductionTemplate = {
        id: `tpl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        name,
        category: 'user_saved',
        builtIn: false,
        description:
          String(body?.description || '').trim() ||
          `Saved Studio workflow preset (${prefs.compositionMode}, ${prefs.vocalSyncOperatingMode} sync)`,
        recommendedFor: String(body?.recommendedFor || 'Reusable custom Studio workflow').trim(),
        createdAt: now,
        updatedAt: now,
        preferences: prefs,
      };

      const check = verifyTemplateContainsZeroSongData(tpl);
      if (!check.clean) {
        return NextResponse.json(
          { error: `Template sanitization check failed: ${check.violations.join('; ')}` },
          { status: 422 }
        );
      }

      const existing = readCustomTemplates();
      existing.push(tpl);
      writeCustomTemplates(existing);

      return NextResponse.json({
        success: true,
        template: tpl,
        templates: [...BUILT_IN_STUDIO_TEMPLATES, ...existing],
      });
    }

    // 2. Apply Template Preferences to Draft (Non-destructively preserves existing recordings & verified timings!)
    if (action === 'apply_to_draft') {
      const draftId = String(body?.draftId || '');
      const templateId = String(body?.templateId || '');
      if (!isValidDraftId(draftId)) {
        return NextResponse.json({ error: 'Valid draftId is required' }, { status: 400 });
      }
      const all = [...BUILT_IN_STUDIO_TEMPLATES, ...readCustomTemplates()];
      const tpl = all.find((t) => t.id === templateId);
      if (!tpl) {
        return NextResponse.json({ error: `Template not found: ${templateId}` }, { status: 404 });
      }

      const draft = pipelineDraftStorage.getDraft(draftId);
      if (!draft) {
        return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
      }

      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        const p = tpl.preferences;
        (latest as any).appliedTemplateId = tpl.id;
        (latest as any).appliedTemplateName = tpl.name;
        (latest as any).isInstrumentalComposition = p.isInstrumentalComposition;
        (latest as any).defaultCrossfadeSeconds = p.defaultCrossfadeSeconds;

        // Only switch to single if <= 1 audio file imported so we never hide imported extensions
        const importedCount = Object.values(latest.variants || {}).filter(
          (v) => v?.sourceType === 'audio_upload'
        ).length;
        if (p.compositionMode !== 'single' || importedCount <= 1) {
          latest.compositionMode = p.compositionMode;
          latest.compositionModeConfirmed = true;
        }
        latest.expectedPartCount = isMultiSourceMode(latest.compositionMode || 'single')
          ? Math.max(2, p.expectedPartCount, importedCount)
          : 1;

        latest.primaryLanguage = p.primaryLanguage || latest.primaryLanguage || 'ur';
        if (latest.assembly) {
          latest.assembly.loudnessNormalizationTargetDb = p.loudnessNormalizationTargetDb;
        }
        if (latest.vocalOnsetConfig) {
          latest.vocalOnsetConfig = {
            ...latest.vocalOnsetConfig,
            operatingMode: p.vocalSyncOperatingMode,
            updatedAt: new Date().toISOString(),
          };
        }
        if (latest.video) {
          (latest.video as any).captionMode = p.videoCaptionMode;
          if (p.captionStyleOverrides) {
            (latest.video as any).captionStyleOverrides = structuredClone(p.captionStyleOverrides);
          }
          if (latest.video.partA) {
            latest.video.partA.durationSeconds = p.partAIntroDurationSeconds;
          }
          if (latest.video.partC) {
            latest.video.partC.enabled = p.partCOutroEnabled;
          }
          if (p.isInstrumentalComposition) {
            latest.video.activeFormat = 'clean_cinematic';
          }
        }
      });

      return NextResponse.json({
        success: true,
        appliedTemplate: tpl,
        draft: updated,
      });
    }

    // 3. Delete Custom User-Saved Template
    if (action === 'delete_template') {
      const templateId = String(body?.templateId || '');
      if (BUILT_IN_STUDIO_TEMPLATES.some((t) => t.id === templateId)) {
        return NextResponse.json({ error: 'Built-in templates cannot be deleted.' }, { status: 409 });
      }
      const existing = readCustomTemplates();
      const next = existing.filter((t) => t.id !== templateId);
      writeCustomTemplates(next);
      return NextResponse.json({
        success: true,
        templates: [...BUILT_IN_STUDIO_TEMPLATES, ...next],
      });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
