import React, { useState, useEffect, useMemo, useRef } from "react";

type LyricSource = "YOUTUBE_DESCRIPTION_EXTRACTION" | "MANUAL" | "IMPORT" | "STUDIO_MASTER";

export interface CanonicalLyricsValue {
  text: string;
  primaryLanguage: string;
  languages: string[];
  source: LyricSource;
  status: "DRAFT" | "REVIEWED" | "APPROVED";
  reviewedAt?: string;
  reviewedBy?: string;
  approvedAt?: string;
  approvedBy?: string;
  editorialOverrideApproved?: boolean;
}

interface CanonicalLyricsProps {
  initialLyrics?: CanonicalLyricsValue;
  languageTracks?: Record<string, any>;
  lyricsStructure?: Record<string, Array<{ lines?: string[]; isPublished?: boolean }>>;
  subtitleCues?: Array<{ id: string; cueNumber?: number; active?: boolean }>;
  subtitleTranslations?: Record<string, Record<string, string>>;
  onUpdate: (lyrics: CanonicalLyricsValue | undefined, updatedLanguageTracks?: Record<string, string>) => void;
  isLocked?: boolean;
}

const AVAILABLE_LANGS = [
  { id: "ur", label: "Urdu", detailLabel: "Urdu (Nastaliq)", legacyAlias: "urdu" },
  { id: "en-rom", label: "Roman Urdu", detailLabel: "Roman Urdu", legacyAlias: "roman_urdu" },
  { id: "hi", label: "Hindi", detailLabel: "Hindi (Devanagari)", legacyAlias: "hindi" },
  { id: "en", label: "English", detailLabel: "English", legacyAlias: "english" },
  { id: "pa", label: "Punjabi", detailLabel: "Punjabi", legacyAlias: "punjabi" },
  { id: "ks", label: "Kashmiri", detailLabel: "Kashmiri", legacyAlias: "kashmiri" },
] as const;

const RTL_LANG_IDS = new Set(["ur", "ks", "ar", "fa"]);
const PERSO_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

function extractTrackString(
  langId: string,
  legacyAlias: string,
  languageTracks?: Record<string, any>,
  lyricsStructure?: Record<string, Array<{ lines?: string[]; isPublished?: boolean }>>,
  subtitleCues?: Array<{ id: string; cueNumber?: number; active?: boolean }>,
  subtitleTranslations?: Record<string, Record<string, string>>
): string {
  // 1. Direct string or LyricRow[] in form.lyrics
  for (const key of [langId, legacyAlias]) {
    const raw = languageTracks?.[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw;
    }
    if (Array.isArray(raw) && raw.length > 0) {
      const joined = raw
        .map((row: any) =>
          typeof row === "string"
            ? row.trim()
            : String(row?.translation || row?.text || row?.transliteration || row?.urdu || "").trim()
        )
        .filter(Boolean)
        .join("\n");
      if (joined.trim().length > 0) return joined;
    }
  }

  // 2. Structured stanza blocks in form.lyricsStructure
  const blocks = lyricsStructure?.[langId] || lyricsStructure?.[legacyAlias];
  if (Array.isArray(blocks) && blocks.length > 0) {
    const stanzas = blocks
      .filter((b) => b?.isPublished !== false)
      .map((b) => (Array.isArray(b?.lines) ? b.lines.map((l) => String(l || "").trim()).filter(Boolean).join("\n") : ""))
      .filter(Boolean);
    if (stanzas.length > 0) return stanzas.join("\n\n");
  }

  // 3. Synchronized subtitleCues + subtitleTranslations
  const cueMap = subtitleTranslations?.[langId] || subtitleTranslations?.[legacyAlias];
  if (Array.isArray(subtitleCues) && subtitleCues.length > 0 && cueMap && typeof cueMap === "object") {
    const ordered = subtitleCues
      .filter((c) => c?.active !== false)
      .slice()
      .sort((a, b) => (a.cueNumber || 0) - (b.cueNumber || 0));
    const lines = ordered.map((c) => String(cueMap[c.id] || "").trim()).filter(Boolean);
    if (lines.length > 0) return lines.join("\n");
  }

  return "";
}

function buildNormalizedTrackMap(
  initialLyrics: CanonicalLyricsValue | undefined,
  languageTracks?: Record<string, any>,
  lyricsStructure?: Record<string, Array<{ lines?: string[]; isPublished?: boolean }>>,
  subtitleCues?: Array<{ id: string; cueNumber?: number; active?: boolean }>,
  subtitleTranslations?: Record<string, Record<string, string>>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const lang of AVAILABLE_LANGS) {
    const resolved = extractTrackString(
      lang.id,
      lang.legacyAlias,
      languageTracks,
      lyricsStructure,
      subtitleCues,
      subtitleTranslations
    );
    if (resolved) {
      map[lang.id] = resolved;
    }
  }
  const prim = initialLyrics?.primaryLanguage || "ur";
  if (initialLyrics?.text?.trim()) {
    // Use initialLyrics.text for primaryLanguage unless it is missing
    map[prim] = initialLyrics.text;
  }
  return map;
}

function expandTracksWithAliases(tracksById: Record<string, string>, existingTracks?: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  if (existingTracks && typeof existingTracks === "object") {
    for (const [k, v] of Object.entries(existingTracks)) {
      if (typeof v === "string" && v.trim()) out[k] = v;
    }
  }
  for (const lang of AVAILABLE_LANGS) {
    const val = tracksById[lang.id];
    if (typeof val === "string" && val.trim().length > 0) {
      out[lang.id] = val;
      out[lang.legacyAlias] = val;
    }
  }
  return out;
}

interface MasterSnapshot {
  primaryLanguage: string;
  languages: string[];
  status: "DRAFT" | "REVIEWED" | "APPROVED";
  source: LyricSource;
  tracks: Record<string, string>;
  approvedAt?: string;
  approvedBy?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export function CanonicalLyricsSection({
  initialLyrics,
  languageTracks,
  lyricsStructure,
  subtitleCues,
  subtitleTranslations,
  onUpdate,
  isLocked = false,
}: CanonicalLyricsProps) {
  const resolvedIncomingTracks = useMemo(
    () =>
      buildNormalizedTrackMap(
        initialLyrics,
        languageTracks,
        lyricsStructure,
        subtitleCues,
        subtitleTranslations
      ),
    [initialLyrics, languageTracks, lyricsStructure, subtitleCues, subtitleTranslations]
  );

  const [adminOverrideUnlocked, setAdminOverrideUnlocked] = useState(false);
  const effectiveLocked = isLocked && !adminOverrideUnlocked;

  const [primaryLanguage, setPrimaryLanguage] = useState<string>(initialLyrics?.primaryLanguage || "ur");
  const [viewingLanguage, setViewingLanguage] = useState<string>(initialLyrics?.primaryLanguage || "ur");
  const [languages, setLanguages] = useState<string[]>(
    initialLyrics?.languages?.length ? initialLyrics.languages : ["ur"]
  );
  const [tracks, setTracks] = useState<Record<string, string>>(resolvedIncomingTracks);
  const [status, setStatus] = useState<"DRAFT" | "REVIEWED" | "APPROVED">(
    initialLyrics?.status || "DRAFT"
  );

  // Authoritative snapshot captured while locked (or upon explicit Approve & Lock)
  // so clicking "Re-lock to Master" NEVER strands the release in Locked + DRAFT.
  const masterSnapshotRef = useRef<MasterSnapshot>({
    primaryLanguage: initialLyrics?.primaryLanguage || "ur",
    languages: initialLyrics?.languages?.length ? [...initialLyrics.languages] : ["ur"],
    status: initialLyrics?.status || "APPROVED",
    source: initialLyrics?.source || "MANUAL",
    tracks: { ...resolvedIncomingTracks },
    approvedAt: initialLyrics?.approvedAt,
    approvedBy: initialLyrics?.approvedBy,
    reviewedAt: initialLyrics?.reviewedAt,
    reviewedBy: initialLyrics?.reviewedBy,
  });

  // Sync from server hydration when locked or when initial server data arrives
  const lastHydratedSignatureRef = useRef<string>("");
  useEffect(() => {
    const incomingPrim = initialLyrics?.primaryLanguage || "ur";
    const incomingLangs = initialLyrics?.languages?.length ? initialLyrics.languages : ["ur"];
    const incomingStatus = initialLyrics?.status || "DRAFT";
    const sig = JSON.stringify({
      text: initialLyrics?.text || "",
      prim: incomingPrim,
      langs: incomingLangs,
      status: incomingStatus,
      trackKeys: Object.keys(resolvedIncomingTracks).map((k) => `${k}:${(resolvedIncomingTracks[k] || "").length}`),
    });
    if (sig === lastHydratedSignatureRef.current) return;
    if (adminOverrideUnlocked) return; // Never overwrite active unlocked edits mid-typing

    lastHydratedSignatureRef.current = sig;
    setPrimaryLanguage(incomingPrim);
    setViewingLanguage((prev) => (incomingLangs.includes(prev) ? prev : incomingPrim));
    setLanguages(incomingLangs);
    setTracks(resolvedIncomingTracks);
    setStatus(incomingStatus);

    if (incomingStatus === "APPROVED" || isLocked) {
      masterSnapshotRef.current = {
        primaryLanguage: incomingPrim,
        languages: [...incomingLangs],
        status: isLocked ? "APPROVED" : incomingStatus,
        source: initialLyrics?.source || "MANUAL",
        tracks: { ...resolvedIncomingTracks },
        approvedAt: initialLyrics?.approvedAt,
        approvedBy: initialLyrics?.approvedBy,
        reviewedAt: initialLyrics?.reviewedAt,
        reviewedBy: initialLyrics?.reviewedBy,
      };
    }
  }, [initialLyrics, resolvedIncomingTracks, adminOverrideUnlocked, isLocked]);

  const emitUpdate = (
    nextPrimary: string,
    nextLanguages: string[],
    nextTracks: Record<string, string>,
    nextStatus: "DRAFT" | "REVIEWED" | "APPROVED",
    editorialOverrideApproved = false
  ) => {
    const canonicalText = (nextTracks[nextPrimary] || "").trim();
    if (!canonicalText && Object.values(nextTracks).every((v) => !v?.trim())) {
      onUpdate(undefined);
      return;
    }
    const snap = masterSnapshotRef.current;
    onUpdate(
      {
        text: nextTracks[nextPrimary] || "",
        primaryLanguage: nextPrimary,
        languages: nextLanguages,
        source: initialLyrics?.source || snap.source || "MANUAL",
        status: nextStatus,
        ...(nextStatus === "APPROVED"
          ? {
              approvedAt: editorialOverrideApproved ? new Date().toISOString() : snap.approvedAt,
              approvedBy: snap.approvedBy,
            }
          : {}),
        ...(editorialOverrideApproved ? { editorialOverrideApproved: true } : {}),
      },
      expandTracksWithAliases(nextTracks, languageTracks)
    );
  };

  const matchesMasterSnapshot = (
    candPrimary: string,
    candLangs: string[],
    candTracks: Record<string, string>
  ): boolean => {
    const snap = masterSnapshotRef.current;
    if (candPrimary !== snap.primaryLanguage) return false;
    if (JSON.stringify([...candLangs].sort()) !== JSON.stringify([...snap.languages].sort())) return false;
    for (const code of new Set([...Object.keys(snap.tracks), ...Object.keys(candTracks)])) {
      if ((candTracks[code] || "").trim() !== (snap.tracks[code] || "").trim()) return false;
    }
    return true;
  };

  const hasUnsavedMasterDiff = !matchesMasterSnapshot(primaryLanguage, languages, tracks);

  const handlePrimaryLanguageChange = (nextPrim: string) => {
    const nextLangs = languages.includes(nextPrim) ? languages : [nextPrim, ...languages];
    setPrimaryLanguage(nextPrim);
    setViewingLanguage(nextPrim);
    setLanguages(nextLangs);
    const nextStatus = matchesMasterSnapshot(nextPrim, nextLangs, tracks)
      ? masterSnapshotRef.current.status
      : "DRAFT";
    setStatus(nextStatus);
    emitUpdate(nextPrim, nextLangs, tracks, nextStatus);
  };

  const handleToggleLanguage = (langId: string) => {
    if (langId === primaryLanguage && languages.includes(langId)) {
      return; // Primary language must remain enabled
    }
    const nextLangs = languages.includes(langId)
      ? languages.filter((id) => id !== langId)
      : [...languages, langId];
    if (!nextLangs.includes(viewingLanguage)) {
      setViewingLanguage(primaryLanguage);
    }
    setLanguages(nextLangs);
    const nextStatus = matchesMasterSnapshot(primaryLanguage, nextLangs, tracks)
      ? masterSnapshotRef.current.status
      : "DRAFT";
    setStatus(nextStatus);
    emitUpdate(primaryLanguage, nextLangs, tracks, nextStatus);
  };

  const handleTrackTextChange = (nextVal: string) => {
    const nextTracks = { ...tracks, [viewingLanguage]: nextVal };
    setTracks(nextTracks);
    const nextStatus = matchesMasterSnapshot(primaryLanguage, languages, nextTracks)
      ? masterSnapshotRef.current.status
      : "DRAFT";
    setStatus(nextStatus);
    emitUpdate(primaryLanguage, languages, nextTracks, nextStatus);
  };

  const handleReview = () => {
    setStatus("REVIEWED");
    emitUpdate(primaryLanguage, languages, tracks, "REVIEWED");
  };

  const handleApprove = (andRelock = false) => {
    const nowIso = new Date().toISOString();
    masterSnapshotRef.current = {
      ...masterSnapshotRef.current,
      primaryLanguage,
      languages: [...languages],
      status: "APPROVED",
      tracks: { ...tracks },
      approvedAt: nowIso,
    };
    setStatus("APPROVED");
    emitUpdate(primaryLanguage, languages, tracks, "APPROVED", true);
    if (andRelock && isLocked) {
      setAdminOverrideUnlocked(false);
    }
  };

  // Re-locking without approving restores the verified Studio Master snapshot so the UI can NEVER get stuck in Locked + DRAFT
  const handleRelockToMaster = () => {
    const snap = masterSnapshotRef.current;
    setPrimaryLanguage(snap.primaryLanguage);
    setViewingLanguage(snap.primaryLanguage);
    setLanguages([...snap.languages]);
    setTracks({ ...snap.tracks });
    setStatus(snap.status);
    setAdminOverrideUnlocked(false);
    emitUpdate(snap.primaryLanguage, [...snap.languages], { ...snap.tracks }, snap.status, false);
  };

  const displayedStatus = effectiveLocked ? masterSnapshotRef.current.status || "APPROVED" : status;
  const activeTrackTabs = AVAILABLE_LANGS.filter(
    (l) => languages.includes(l.id) || Boolean(tracks[l.id]?.trim())
  );
  const currentText = tracks[viewingLanguage] ?? (viewingLanguage === primaryLanguage ? initialLyrics?.text || "" : "");

  // Script-aware RTL & Nastaliq typography: never render Perso-Arabic characters with disconnected monospace font
  const isPersoArabicText = PERSO_ARABIC_RE.test(currentText) && !DEVANAGARI_RE.test(currentText);
  const isRtlView = RTL_LANG_IDS.has(viewingLanguage) || isPersoArabicText;
  const activeLangMeta = AVAILABLE_LANGS.find((l) => l.id === viewingLanguage);

  return (
    <div className="rounded-2xl border border-white/10 bg-neutral-900/60 p-6 space-y-5 mb-8 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <h2 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
          Canonical Original Lyrics (Part I)
        </h2>
        <div className="flex items-center gap-2">
          {isLocked && (
            <button
              type="button"
              onClick={() => {
                if (adminOverrideUnlocked) {
                  handleRelockToMaster();
                } else {
                  setAdminOverrideUnlocked(true);
                }
              }}
              className={`px-3 py-1 text-xs font-semibold rounded-full border transition-all flex items-center gap-1.5 cursor-pointer shadow-sm ${
                adminOverrideUnlocked
                  ? "bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30"
                  : "bg-purple-500/20 text-purple-300 border-purple-500/30 hover:bg-purple-500/30"
              }`}
              title={
                adminOverrideUnlocked
                  ? "Click to restore Studio Master and re-lock"
                  : "Click to unlock for editorial edits"
              }
            >
              <span>{adminOverrideUnlocked ? "🔓 Editing Unlocked" : "🔒 Locked to Studio Master"}</span>
            </button>
          )}
          <span
            data-testid="canonical-lyrics-status-badge"
            className={`px-2.5 py-1 text-xs font-semibold rounded-full border ${
              displayedStatus === "APPROVED"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                : displayedStatus === "REVIEWED"
                ? "bg-sky-500/20 text-sky-300 border-sky-500/30"
                : "bg-amber-500/20 text-amber-300 border-amber-500/30"
            }`}
          >
            {displayedStatus}
          </span>
        </div>
      </div>

      <div className="space-y-4">
        {effectiveLocked && (
          <div className="p-3.5 bg-purple-950/30 border border-purple-500/30 rounded-xl text-xs text-purple-200/90 leading-relaxed flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong>Locked to Studio Master:</strong> Canonical lyrics are linked to the authoritative vocal alignment. Switch language tabs below to inspect any approved track, or click unlock to make editorial modifications.
            </div>
            <button
              type="button"
              onClick={() => setAdminOverrideUnlocked(true)}
              className="px-3 py-1.5 bg-purple-600/40 hover:bg-purple-600/60 text-purple-200 border border-purple-400/40 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
            >
              🔓 Unlock for Editorial Edit
            </button>
          </div>
        )}

        {adminOverrideUnlocked && (
          <div className="p-3.5 bg-amber-950/40 border border-amber-500/40 rounded-xl text-xs text-amber-200 leading-relaxed flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong>🔓 Editorial Edit Mode Active:</strong> Edit any language track or change the primary language below. Click{" "}
              <strong>Approve &amp; Lock</strong> to keep edits, or <strong>Re-lock to Master</strong> to restore the Studio Master.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {currentText.trim().length > 0 && (status !== "APPROVED" || hasUnsavedMasterDiff) && (
                <button
                  type="button"
                  onClick={() => handleApprove(true)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shadow"
                >
                  ✓ Approve &amp; Lock
                </button>
              )}
              <button
                type="button"
                onClick={handleRelockToMaster}
                className="px-3 py-1.5 bg-amber-600/40 hover:bg-amber-600/60 text-amber-200 border border-amber-400/40 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
              >
                {hasUnsavedMasterDiff ? "↺ Discard & Re-lock to Master" : "🔒 Re-lock to Master"}
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-1.5">
              Primary Language
            </label>
            <select
              value={primaryLanguage}
              disabled={effectiveLocked}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                handlePrimaryLanguageChange(e.target.value)
              }
              className={`w-full px-3 py-2.5 border rounded-lg text-sm ${
                effectiveLocked
                  ? "bg-neutral-950/70 border-white/10 text-neutral-300 cursor-not-allowed"
                  : "bg-neutral-950 border-white/10 text-white focus:border-amber-400"
              }`}
            >
              {AVAILABLE_LANGS.map((lang) => (
                <option key={lang.id} value={lang.id} className="bg-neutral-900 text-white">
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-1.5">
              {effectiveLocked ? "Approved Language Tracks (Not Sung Languages)" : "Approved Language Tracks"}
            </label>
            <div className="flex flex-wrap gap-2.5 mt-2">
              {(effectiveLocked
                ? AVAILABLE_LANGS.filter((lang) => languages.includes(lang.id))
                : AVAILABLE_LANGS
              ).map((lang) => (
                <label
                  key={lang.id}
                  className={`inline-flex items-center space-x-2 text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 ${
                    effectiveLocked
                      ? "cursor-not-allowed text-neutral-300"
                      : "cursor-pointer text-white hover:bg-white/10"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={languages.includes(lang.id)}
                    disabled={effectiveLocked || lang.id === primaryLanguage}
                    onChange={() => handleToggleLanguage(lang.id)}
                    className="rounded border-neutral-700 bg-neutral-900 text-amber-500 focus:ring-amber-500"
                  />
                  <span>{lang.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Interactive Language Track Tabs — works safely while Locked AND while Unlocked */}
        {activeTrackTabs.length > 0 && (
          <div className="pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Lyrics Text (Part I Only) — {activeLangMeta?.detailLabel || viewingLanguage.toUpperCase()}
                {viewingLanguage === primaryLanguage && (
                  <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    Primary Canonical Track
                  </span>
                )}
              </label>
              <div
                role="tablist"
                aria-label="Canonical lyrics language tracks"
                className="flex flex-wrap gap-1.5"
              >
                {activeTrackTabs.map((lang) => {
                  const selected = viewingLanguage === lang.id;
                  return (
                    <button
                      key={lang.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setViewingLanguage(lang.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                        selected
                          ? "bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-sm"
                          : "bg-white/5 text-neutral-300 border-white/10 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      {lang.detailLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <textarea
              rows={14}
              dir={isRtlView ? "rtl" : "ltr"}
              placeholder={`Paste ${activeLangMeta?.label || viewingLanguage} lyrics here...`}
              value={currentText}
              readOnly={effectiveLocked}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                handleTrackTextChange(e.target.value);
              }}
              style={
                isRtlView
                  ? { fontFamily: '"Noto Nastaliq Urdu", serif', lineHeight: 2.2 }
                  : undefined
              }
              className={`w-full px-4 py-3 border rounded-xl text-sm md:text-base leading-relaxed outline-none transition-colors ${
                effectiveLocked
                  ? "bg-black/40 border-white/10 text-neutral-200 cursor-default"
                  : "bg-black/60 border-amber-500/50 text-white focus:border-amber-400 shadow-inner"
              }`}
            />
          </div>
        )}

        {!effectiveLocked && (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {status === "DRAFT" && currentText.trim().length > 0 && (
              <button
                type="button"
                onClick={handleReview}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold transition-colors shadow cursor-pointer"
              >
                Mark as Reviewed
              </button>
            )}
            {(status === "DRAFT" || status === "REVIEWED") && currentText.trim().length > 0 && (
              <button
                type="button"
                onClick={() => handleApprove(isLocked)}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-colors shadow cursor-pointer"
              >
                {isLocked ? "✓ Approve Canonical Lyrics & Lock" : "✓ Approve Canonical Lyrics"}
              </button>
            )}
          </div>
        )}

        {displayedStatus === "APPROVED" && (
          <div className="text-xs text-emerald-300 bg-emerald-500/10 p-3.5 rounded-xl border border-emerald-500/20 flex items-center gap-2">
            <span>✓</span>
            <span>
              Lyrics have been editorially verified and approved across all active language tracks.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
