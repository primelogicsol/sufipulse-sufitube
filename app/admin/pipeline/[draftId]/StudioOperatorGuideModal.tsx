'use client';

/**
 * app/admin/pipeline/[draftId]/StudioOperatorGuideModal.tsx
 *
 * SufiPulse Studio — Phase SC16:
 * Integrated Operator Guide Modal covering:
 *  - Five-stage production workflow
 *  - Adding extensions & overlap crossfades while protecting Part 1 timings
 *  - Automatic, Hybrid, and Manual vocal synchronization + locking
 *  - Four-language intelligence, 7-check scanner, and editorial sign-off
 *  - Reusable production templates
 *  - Self-service recovery & diagnostic JSON export
 *  - Governance & private-first YouTube publishing
 */

import React from 'react';
import {
  BookOpen,
  CheckCircle2,
  FileText,
  Layers,
  Lock,
  Music,
  Send,
  ShieldCheck,
  Sparkles,
  Video,
  X,
} from 'lucide-react';

export function StudioOperatorGuideModal({
  open,
  onClose,
  onJumpToStage,
}: {
  open: boolean;
  onClose: () => void;
  onJumpToStage?: (stage: 1 | 2 | 3 | 4 | 5) => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SufiPulse Studio Operator Guide"
      data-testid="studio-operator-guide-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-2xl border border-amber-400/30 bg-neutral-950 p-6 text-white shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-lg font-bold text-white">
                SufiPulse Studio — Autonomous Operator Guide
              </h2>
              <p className="text-xs text-white/55">
                Produce, extend, synchronize, recover, approve, and publish songs without developer intervention.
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

        {/* 5-Stage Guided Workflow */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs">
          {[
            {
              num: 1 as const,
              icon: Music,
              title: '01 · Audio',
              desc: 'Import Suno or WAV/MP3, cut unwanted passages, add Part 2+ extensions with 0–15s overlap, and compare Before vs. After.',
            },
            {
              num: 2 as const,
              icon: Sparkles,
              title: '02 · Vocal Sync',
              desc: 'Use Hybrid mode (default). Set First Vocal Onset, mark instrumentals, lock verified cues, or sync only newly added extensions.',
            },
            {
              num: 3 as const,
              icon: FileText,
              title: '03 · Languages',
              desc: 'Preview & edit Urdu Nastaliq, Roman Urdu, Devanagari & English. Run the 7-Check Scanner and click Approve 4-Language Package.',
            },
            {
              num: 4 as const,
              icon: Video,
              title: '04 · Video',
              desc: 'Configure Part A/B/C & caption typography, render all 4 formats (16:9 & 9:16 × Lyric & Clean), or retry one format independently.',
            },
            {
              num: 5 as const,
              icon: Send,
              title: '05 · Publish',
              desc: 'Complete Human Approval Gate to transfer to CMS Releases, then run idempotent Private-First YouTube upload.',
            },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.num}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-amber-300">
                    <Icon className="w-3.5 h-3.5" />
                    <span>{s.title}</span>
                  </div>
                  <p className="text-[11px] text-white/70 leading-relaxed">{s.desc}</p>
                </div>
                {onJumpToStage && (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToStage(s.num);
                      onClose();
                    }}
                    className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-[10.5px] font-semibold text-amber-200 text-center"
                  >
                    Open Stage 0{s.num} →
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Playbooks Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-cyan-400/25 bg-cyan-950/20 p-3.5 space-y-1.5">
            <div className="font-bold text-cyan-200 flex items-center gap-1.5">
              <Layers className="w-4 h-4" />
              <span>Adding Extensions (Part 2+) &amp; Overlaps</span>
            </div>
            <p className="text-white/75 leading-relaxed">
              In <strong>01 · Audio</strong>, click <strong>+ Add Extension / Part 2</strong>, paste your Suno extension URL or upload WAV/MP3, and select an overlap crossfade (e.g., <strong>1.50s Smooth</strong>). Part 1&apos;s verified lyric timings are automatically anchored &amp; locked so rendering the combined Master WAV and clicking <strong>Sync Newly Added Extension Only</strong> in Stage 02 aligns Part 2 without altering Part 1 or creating duplicate overlap captions.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-400/25 bg-emerald-950/20 p-3.5 space-y-1.5">
            <div className="font-bold text-emerald-200 flex items-center gap-1.5">
              <Lock className="w-4 h-4" />
              <span>Manual Synchronization, Locks &amp; Undo</span>
            </div>
            <p className="text-white/75 leading-relaxed">
              <strong>Hybrid Mode</strong> protects every locked cue during re-syncs. Whenever you nudge a timestamp in the cue editor, that line automatically becomes <strong>Locked</strong>. You can lock/unlock individual words, lines, multi-line regions, or the entire recording, and use <strong>Undo / Redo / Restore Timing</strong> at any time.
            </p>
          </div>

          <div className="rounded-xl border border-amber-400/25 bg-amber-950/20 p-3.5 space-y-1.5">
            <div className="font-bold text-amber-200 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>Self-Service Recovery &amp; Diagnostics</span>
            </div>
            <p className="text-white/75 leading-relaxed">
              Click <strong>Recovery &amp; Jobs</strong> in the Studio Header to inspect active/recoverable jobs, reclaim stale server-restart locks, restore previous audio revisions (0 Suno credits), rebuild derived subtitles, validate the current project, or download a sanitized <strong>Diagnostic Report JSON</strong>.
            </p>
          </div>

          <div className="rounded-xl border border-purple-400/25 bg-purple-950/20 p-3.5 space-y-1.5">
            <div className="font-bold text-purple-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>Templates &amp; Governance Safeguards</span>
            </div>
            <p className="text-white/75 leading-relaxed">
              Click <strong>Templates</strong> in the Studio Header to apply one of 9 production presets (Standard, Extended, Instrumental, Multilingual Sufi, Nasheed, Medley, Long-Form) or save your own preferences (strictly stripped of song lyrics and audio). Editing translations never invalidates your Master WAV or Clean video masters. All YouTube uploads are strictly <strong>Private-First</strong> after Human Gate sign-off.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
