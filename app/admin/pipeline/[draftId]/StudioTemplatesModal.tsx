'use client';

/**
 * app/admin/pipeline/[draftId]/StudioTemplatesModal.tsx
 *
 * SufiPulse Studio — Phase SC11:
 * Future Song Production Templates Selector & Sanitized Custom Template Saver.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Layers, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { StudioProductionTemplate } from '@/lib/studio-production-templates';

export function StudioTemplatesModal({
  open,
  draftId,
  appliedTemplateId,
  onClose,
  onTemplateApplied,
}: {
  open: boolean;
  draftId: string;
  appliedTemplateId?: string | null;
  onClose: () => void;
  onTemplateApplied: (nextDraft?: any) => void | Promise<void>;
}) {
  const [templates, setTemplates] = useState<StudioProductionTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [savingCustom, setSavingCustom] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/pipeline/templates', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.templates)) {
        setTemplates(data.templates);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadTemplates();
      setNotice(null);
    }
  }, [open, loadTemplates]);

  if (!open) return null;

  const handleApply = async (templateId: string) => {
    setBusyId(templateId);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/pipeline/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_to_draft',
          draftId,
          templateId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not apply template');
      setNotice({
        type: 'ok',
        text: `Applied "${data.appliedTemplate?.name}" workflow preferences (all recordings & verified timings preserved).`,
      });
      await onTemplateApplied(data.draft);
    } catch (err: any) {
      setNotice({ type: 'err', text: err.message });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCurrentAsTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSavingCustom(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/pipeline/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_from_draft',
          draftId,
          name: newName.trim(),
          description: newDesc.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save template');
      setTemplates(data.templates || []);
      setNewName('');
      setNewDesc('');
      setNotice({
        type: 'ok',
        text: `Saved sanitized template "${data.template?.name}" (zero song-specific lyrics, audio, or timings stored).`,
      });
    } catch (err: any) {
      setNotice({ type: 'err', text: err.message });
    } finally {
      setSavingCustom(false);
    }
  };

  const handleDeleteCustom = async (templateId: string) => {
    setBusyId(templateId);
    try {
      const res = await fetch('/api/admin/pipeline/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_template', templateId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.templates)) {
        setTemplates(data.templates);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Production Templates"
      data-testid="studio-templates-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/20 bg-neutral-950 p-6 text-white shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-lg font-bold text-white">
                Future Song Production Templates
              </h2>
              <p className="text-xs text-white/55">
                Apply a production preset or save your current Studio preferences for future songs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 p-1.5 text-white/70 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              notice.type === 'ok'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-red-400/40 bg-red-500/15 text-red-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Save Current Preferences Form */}
        <form
          onSubmit={handleSaveCurrentAsTemplate}
          className="rounded-xl border border-amber-400/30 bg-amber-500/[0.06] p-3.5 space-y-2.5 text-xs"
        >
          <div className="font-bold text-amber-300 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            <span>Save Current Studio Preferences as Reusable Template</span>
          </div>
          <p className="text-[11px] text-white/65">
            Saves composition mode, crossfade duration, loudness target, vocal sync mode, caption style, and output formats. Automatically strips all song-specific lyrics, timings, audio files, and private URLs.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              required
              data-testid="custom-template-name-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Template name (e.g. Kashmiri Arifana Kalam 2-Part)"
              className="sm:col-span-5 rounded-lg border border-white/15 bg-black px-3 py-1.5 text-xs text-white"
            />
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Optional description…"
              className="sm:col-span-5 rounded-lg border border-white/15 bg-black px-3 py-1.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={savingCustom || !newName.trim()}
              data-testid="save-custom-template-btn"
              className="sm:col-span-2 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-bold text-black disabled:opacity-45"
            >
              {savingCustom ? 'Saving…' : 'Save Preset'}
            </button>
          </div>
        </form>

        {/* Templates Grid */}
        {loading ? (
          <div className="py-10 text-center text-xs text-white/50">Loading production templates…</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {templates.map((tpl) => {
              const isActive = appliedTemplateId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  data-testid={`template-card-${tpl.id}`}
                  className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${
                    isActive
                      ? 'border-emerald-400 bg-emerald-500/10'
                      : 'border-white/10 bg-white/[0.03]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-white">{tpl.name}</span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] text-white/70 shrink-0">
                        {tpl.builtIn ? 'Built-in' : 'Saved'}
                      </span>
                    </div>
                    <p className="text-[11px] text-white/70 leading-relaxed">{tpl.description}</p>
                    <div className="flex flex-wrap gap-1 pt-1 text-[10px] font-mono text-white/60">
                      <span className="rounded bg-black/50 border border-white/10 px-1.5 py-0.5">
                        Mode: {tpl.preferences.compositionMode}
                      </span>
                      <span className="rounded bg-black/50 border border-white/10 px-1.5 py-0.5">
                        Sync: {tpl.preferences.vocalSyncOperatingMode}
                      </span>
                      {tpl.preferences.defaultCrossfadeSeconds > 0 && (
                        <span className="rounded bg-black/50 border border-white/10 px-1.5 py-0.5">
                          Xfade: {tpl.preferences.defaultCrossfadeSeconds}s
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleApply(tpl.id)}
                      className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-bold transition-colors ${
                        isActive
                          ? 'bg-emerald-500 text-black'
                          : 'bg-white/10 hover:bg-amber-500 hover:text-black text-white'
                      }`}
                    >
                      {isActive ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Active Preset
                        </>
                      ) : busyId === tpl.id ? (
                        'Applying…'
                      ) : (
                        <>
                          <Sparkles className="w-3 h-3" /> Apply Preset
                        </>
                      )}
                    </button>
                    {!tpl.builtIn && (
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleDeleteCustom(tpl.id)}
                        title="Delete custom template"
                        className="rounded-lg border border-red-400/35 bg-red-500/10 hover:bg-red-500/25 p-1.5 text-red-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
