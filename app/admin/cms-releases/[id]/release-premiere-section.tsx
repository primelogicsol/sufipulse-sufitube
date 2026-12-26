import React, { useRef, useState } from 'react';
import { Plus, Trash2, Upload, X, Image as ImageIcon, Globe, ShieldCheck } from "lucide-react";
import {
  GLOBAL_STREAMING_PLATFORMS,
  formatGlobalReleaseDualTime,
  type GlobalDistributionDestination,
  type GlobalDistributionInfo,
  type GlobalStreamingPlatformId,
} from '@/lib/cms-storage';

export function ReleasePremiereSection({ form, setForm }: { form: any, setForm: any }) {
  const assets = form.preReleaseAssets || [];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const distCoverInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadingDistCover, setUploadingDistCover] = useState(false);

  const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
  const studioDraftId = form.studioProduction?.draftId || (typeof form.id === 'string' && form.id.startsWith('studio_') ? form.id.replace('studio_', '') : null);

  const teaserReady = assets.some((a: any) =>
    a.type === 'premium_teaser' && (hasText(a.youtubeId) || hasText(a.url)) && (a.status === 'live' || a.status === 'scheduled' || a.status === 'ready')) ||
    Boolean(form.studioProduction?.videoMasterPath) ||
    hasText(form.trailerYoutubeId);

  const commentaryReady =
    (Array.isArray(form.publicCommentary) && form.publicCommentary.some((entry: any) => hasText(entry.content) && entry.isPublished !== false)) ||
    [form.commentary, form.editorial_note, form.editorialNote].some(hasText);

  const lyricsReady = hasText(form.canonicalLyrics?.text) ||
    (Array.isArray(form.lyrics) ? form.lyrics.some((line: any) => hasText(line?.text || line)) :
      typeof form.lyrics === 'string' ? hasText(form.lyrics) : Boolean(form.lyrics && Object.keys(form.lyrics).length)) ||
    Boolean(Array.isArray(form.lyricsStructures) && form.lyricsStructures.length > 0);

  const translationTracks = Array.isArray(form.canonicalLyrics?.languages) ? form.canonicalLyrics.languages.length : (form.availableLanguages?.length || 0);

  const creditsReady = Boolean(
    Object.values(form.publicCredits || {}).some((section: any) =>
      section && typeof section === 'object' && Object.values(section).some(hasText)) ||
    (typeof form.credits === 'string' ? hasText(form.credits) : Boolean(form.credits && Object.keys(form.credits).length))
  );

  const addAsset = () => {
    setForm({
      ...form,
      preReleaseAssets: [
        ...assets,
        {
          id: `asset_${Date.now()}`,
          type: 'premium_teaser',
          status: 'draft'
        }
      ]
    });
  };

  const updateAsset = (targetIndex: number, targetId: string | undefined, field: string, value: any) => {
    setForm({
      ...form,
      preReleaseAssets: assets.map((a: any, idx: number) => {
        const isMatch = targetId ? (a.id === targetId && idx === targetIndex) : idx === targetIndex;
        if (!isMatch) return a;
        return {
          ...a,
          id: a.id || `asset_${idx}_${a.type || 'item'}`,
          [field]: value,
        };
      }),
    });
  };

  const removeAsset = (targetIndex: number, targetId: string | undefined) => {
    setForm({
      ...form,
      preReleaseAssets: assets.filter((a: any, idx: number) =>
        targetId ? !(a.id === targetId && idx === targetIndex) : idx !== targetIndex
      ),
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (data.url) {
        setForm({ ...form, premiereThumbnail: data.url });
      }
    } catch (err) {
      console.error('Upload failed', err);
      alert('Thumbnail upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDistributionCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingDistCover(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (data.url) {
        setForm({
          ...form,
          globalDistribution: {
            ...(form.globalDistribution || {}),
            distributionCoverUrl: data.url,
          },
        });
      }
    } catch (err) {
      console.error('Distribution cover upload failed', err);
      alert('Distribution cover upload failed.');
    } finally {
      setUploadingDistCover(false);
      if (distCoverInputRef.current) distCoverInputRef.current.value = '';
    }
  };

  return (
    <div id="premiere-pre-release-section" className="mb-12 pb-12 border-b border-white/5">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-bold text-amber-500 tracking-tight flex items-center gap-3">
            Premiere Room & Pre-Release
          </h2>
          <p className="text-xs text-neutral-500 mt-1 uppercase tracking-widest">Configure Premiere Room homepage preview and lifecycle.</p>
        </div>
      </div>

      <div className="space-y-6">
        
        {/* Premiere Status & Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-neutral-900/50 p-6 rounded-lg border border-neutral-800">
          <div className="space-y-4">
            <label className="flex items-center gap-3">
              <input 
                type="checkbox"
                checked={form.premiereEnabled || false}
                onChange={(e) => setForm({ ...form, premiereEnabled: e.target.checked })}
                className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
              />
              <span className="text-sm font-bold text-white">Include in SufiTube Video Premieres</span>
            </label>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Premiere Status</label>
              <select 
                value={form.premiereStatus || 'coming_soon'} 
                onChange={(e) => setForm({ ...form, premiereStatus: e.target.value })}
                className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              >
                <option value="coming_soon">Coming Soon</option>
                <option value="scheduled">Scheduled</option>
                <option value="live">Live</option>
                <option value="completed">Completed</option>
              </select>
            </div>
            
            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Premiere Order</label>
              <input 
                type="number"
                className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                value={form.premiereOrder || 0}
                onChange={(e) => setForm({ ...form, premiereOrder: parseInt(e.target.value) || 0 })}
              />
            </div>
          </div>

          <div className="space-y-4">
            {(() => {
              const premiereEnabled = Boolean(form.premiereEnabled);
              const isCompleted = form.premiereStatus === 'completed';
              const isDateDisabled = !premiereEnabled || Boolean(form.premiereDateTba);
              let formattedLocalDateTime = '';
              if (form.premiereDate) {
                const d = new Date(form.premiereDate);
                if (!Number.isNaN(d.getTime())) {
                  const pad = (n: number) => String(n).padStart(2, '0');
                  formattedLocalDateTime = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
                }
              }
              return (
                <>
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                      Premiere Date &amp; Time (Local)
                    </label>
                    <input
                      type="datetime-local"
                      className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500 disabled:opacity-45 disabled:cursor-not-allowed"
                      disabled={isDateDisabled}
                      required={premiereEnabled && !form.premiereDateTba && !isCompleted}
                      value={formattedLocalDateTime}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (!raw) {
                          setForm({ ...form, premiereDate: undefined });
                          return;
                        }
                        const parsed = new Date(raw);
                        if (!Number.isNaN(parsed.getTime())) {
                          setForm({ ...form, premiereDate: parsed.toISOString() });
                        }
                      }}
                    />
                    {!premiereEnabled ? (
                      <p className="text-[11px] text-neutral-400">
                        Premiere disabled. Date and time are not required.
                      </p>
                    ) : isCompleted ? (
                      <p className="text-[11px] text-emerald-400/80">
                        Premiere completed — historical date preserved without blocking edits.
                      </p>
                    ) : form.premiereDateTba ? (
                      <p className="text-[11px] text-neutral-400">
                        Marked TBA — date and time are not required.
                      </p>
                    ) : (
                      <p className="text-[11px] text-amber-300/80">
                        Required while Premiere is enabled (enter both date and time).
                      </p>
                    )}
                  </div>

                  <label className={`flex items-center gap-3 ${!premiereEnabled ? 'opacity-50' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={!premiereEnabled}
                      checked={form.premiereDateTba || false}
                      onChange={(e) => setForm({ ...form, premiereDateTba: e.target.checked })}
                      className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500 disabled:cursor-not-allowed"
                    />
                    <span className="text-sm font-medium text-neutral-300">Premiere Date TBA</span>
                  </label>
                </>
              );
            })()}
          </div>
        </div>

        {/* Editorial Text */}
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Premiere Editorial Description</label>
            <textarea 
              className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500 min-h-[100px]"
              placeholder="Leave blank to use canonical description..."
              value={form.premiereDescription || ''}
              onChange={(e) => setForm({ ...form, premiereDescription: e.target.value })}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Custom CTA Label</label>
            <input 
              type="text"
              className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              placeholder="e.g. Explore the Release"
              value={form.premiereCtaLabel || ''}
              onChange={(e) => setForm({ ...form, premiereCtaLabel: e.target.value })}
            />
          </div>
        </div>

        {/* Thumbnail Management */}
        <div className="space-y-2">
          <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
            SufiPulse Signature Artwork (16:9 Landscape — YouTube, SufiTube &amp; Premiere Room)
          </label>
          <div className="flex items-start gap-6">
            {form.premiereThumbnail ? (
              <div className="relative group rounded-lg overflow-hidden border border-neutral-700 bg-black w-64 aspect-video">
                <img src={form.premiereThumbnail} alt="Thumbnail Preview" className="w-full h-full object-cover block rounded-lg" />
                <button 
                  type="button"
                  onClick={() => setForm({ ...form, premiereThumbnail: '' })}
                  className="absolute top-2 right-2 bg-black/60 p-1.5 rounded text-white hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <div className="w-64 aspect-video bg-neutral-900 border border-dashed border-neutral-700 rounded-lg flex flex-col items-center justify-center text-neutral-500">
                <ImageIcon size={32} className="mb-2 opacity-50" />
                <span className="text-xs font-medium">No Thumbnail</span>
              </div>
            )}
            
            <div className="space-y-3">
              <input 
                type="file"
                ref={fileInputRef}
                onChange={handleImageUpload}
                accept="image/*"
                className="hidden"
              />
              <button 
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="flex items-center gap-2 px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white rounded text-sm transition-colors border border-neutral-700"
              >
                {uploading ? <span className="animate-pulse">Uploading...</span> : <Upload size={16} />}
                {form.premiereThumbnail ? 'Replace Thumbnail' : 'Upload Thumbnail'}
              </button>
              {form.premiereThumbnail && (
                <button 
                  type="button"
                  onClick={() => setForm({ ...form, premiereThumbnail: '' })}
                  className="flex items-center gap-2 px-4 py-2 text-red-400 hover:text-red-300 hover:bg-red-950/30 rounded text-sm transition-colors"
                >
                  <Trash2 size={16} /> Remove Thumbnail
                </button>
              )}
            </div>
          </div>
        </div>

                {/* Feature Availability */}
        <div className="space-y-4 pt-6 border-t border-neutral-800">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-neutral-300">Available at Premiere</h3>
            <button
              type="button"
              onClick={() => {
                setForm({
                  ...form,
                  premiumTeaserAvailable: teaserReady ? true : form.premiumTeaserAvailable,
                  commentaryAvailable: commentaryReady ? true : form.commentaryAvailable,
                  lyricsTranslationsAvailable: lyricsReady ? true : form.lyricsTranslationsAvailable,
                  creditsNotesAvailable: creditsReady ? true : form.creditsNotesAvailable,
                  notifyEnabled: true,
                });
              }}
              className="text-xs text-amber-400 hover:text-amber-300 font-semibold"
            >
              Enable All Ready Features
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2">
                <input 
                  type="checkbox"
                  checked={form.premiumTeaserAvailable || false}
                  onChange={(e) => setForm({ ...form, premiumTeaserAvailable: e.target.checked })}
                  className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                />
                <span className="text-sm text-neutral-300">Premium Teaser</span>
              </label>
              <span className={`text-[10px] ml-6 font-bold uppercase ${teaserReady ? 'text-green-500' : 'text-red-500'}`}>
                Asset: {teaserReady ? 'READY' : 'NOT CONFIGURED'}
              </span>
              {!teaserReady && studioDraftId && (
                <button
                  type="button"
                  onClick={() => {
                    const newAsset = {
                      id: `asset_teaser_${Date.now()}`,
                      type: 'premium_teaser',
                      title: `${form.title || 'Release'} - Studio Master Teaser`,
                      status: 'live',
                      url: `/api/admin/pipeline/drafts/${studioDraftId}/media?asset=video`,
                    };
                    setForm({
                      ...form,
                      premiumTeaserAvailable: true,
                      preReleaseAssets: [...assets.filter((a: any) => a.type !== 'premium_teaser'), newAsset]
                    });
                  }}
                  className="ml-6 text-[11px] text-amber-400 hover:text-amber-300 font-medium text-left"
                >
                  + Link Studio Master
                </button>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2">
                <input 
                  type="checkbox"
                  checked={form.commentaryAvailable || false}
                  onChange={(e) => setForm({ ...form, commentaryAvailable: e.target.checked })}
                  className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                />
                <span className="text-sm text-neutral-300">Mystical Commentary</span>
              </label>
              <span className={`text-[10px] ml-6 font-bold uppercase ${commentaryReady ? 'text-green-500' : 'text-red-500'}`}>
                Content: {commentaryReady ? 'READY' : 'NOT READY'}
              </span>
              {!commentaryReady && (
                <a
                  href="#commentary-section"
                  className="ml-6 text-[11px] text-amber-400 hover:text-amber-300 font-medium"
                >
                  &darr; Add Commentary Below
                </a>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2">
                <input 
                  type="checkbox"
                  checked={form.lyricsTranslationsAvailable || false}
                  onChange={(e) => setForm({ ...form, lyricsTranslationsAvailable: e.target.checked })}
                  className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                />
                <span className="text-sm text-neutral-300">Lyrics & Translations</span>
              </label>
              <span className={`text-[10px] ml-6 font-bold uppercase ${lyricsReady ? 'text-green-500' : 'text-red-500'}`}>
                Content: {lyricsReady ? 'LYRICS READY' : 'NOT READY'}
              </span>
              {lyricsReady && translationTracks > 1 && (
                <span className="text-[10px] ml-6 text-amber-400">{translationTracks} language tracks declared; check readable translations before enabling</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2">
                <input 
                  type="checkbox"
                  checked={form.creditsNotesAvailable || false}
                  onChange={(e) => setForm({ ...form, creditsNotesAvailable: e.target.checked })}
                  className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                />
                <span className="text-sm text-neutral-300">Credits & Notes</span>
              </label>
              <span className={`text-[10px] ml-6 font-bold uppercase ${creditsReady ? 'text-green-500' : 'text-red-500'}`}>
                Content: {creditsReady ? 'READY' : 'NOT READY'}
              </span>
              {!creditsReady && (
                <a
                  href="#credits-section"
                  className="ml-6 text-[11px] text-amber-400 hover:text-amber-300 font-medium"
                >
                  &darr; Add Credits Below
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Notify Me */}
        <div className="space-y-4 pt-6 border-t border-neutral-800">
          <label className="flex items-center gap-2">
            <input 
              type="checkbox"
              checked={form.notifyEnabled || false}
              onChange={(e) => setForm({ ...form, notifyEnabled: e.target.checked })}
              className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-blue-500 focus:ring-blue-500"
            />
            <span className="text-sm font-bold text-neutral-300">Enable "Notify Me" functionality</span>
          </label>
        </div>

        {/* Worldwide Distribution & Release Identifiers (SP-GDI-02) */}
        {(() => {
          const gd: GlobalDistributionInfo = form.globalDistribution || {};
          const gdEnabled = Boolean(gd.enabled);
          const destinations: GlobalDistributionDestination[] = Array.isArray(gd.destinations)
            ? gd.destinations
            : [];

          const patchGlobalDistribution = (patch: Partial<GlobalDistributionInfo>) => {
            setForm({
              ...form,
              globalDistribution: {
                ...gd,
                ...patch,
              },
            });
          };

          const setDestinationState = (
            platformId: GlobalStreamingPlatformId,
            patch: Partial<GlobalDistributionDestination>
          ) => {
            const existingIdx = destinations.findIndex((d) => d.platform === platformId);
            let next: GlobalDistributionDestination[];
            if (existingIdx >= 0) {
              next = destinations.map((d, idx) =>
                idx === existingIdx ? { ...d, ...patch } : d
              );
            } else {
              next = [
                ...destinations,
                {
                  platform: platformId,
                  status: 'not_included',
                  isVerified: false,
                  isVisible: true,
                  ...patch,
                },
              ];
            }
            patchGlobalDistribution({ destinations: next });
          };

          let localGlobalReleaseValue = '';
          if (gd.globalReleaseAt) {
            const parsed = new Date(gd.globalReleaseAt);
            if (!Number.isNaN(parsed.getTime())) {
              const pad = (n: number) => String(n).padStart(2, '0');
              localGlobalReleaseValue = `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
            }
          }

          const schedulePreview = formatGlobalReleaseDualTime(
            gd.globalReleaseAt,
            gd.globalReleaseTimezone || 'America/New_York'
          );

          return (
            <div className="space-y-5 pt-6 border-t border-neutral-800">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-amber-400 flex items-center gap-2">
                    <Globe size={16} /> Worldwide Distribution &amp; Release Information
                  </h3>
                  <p className="text-[11px] text-neutral-400 mt-1">
                    Canonical international audio distribution metadata. Shared across SufiWave Audio Premieres and SufiTube Video Premieres while remaining independent of video premiere scheduling.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2.5 bg-neutral-900 px-3.5 py-2 rounded-lg border border-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gdEnabled}
                      onChange={(e) =>
                        patchGlobalDistribution({
                          enabled: e.target.checked,
                          audioPremiereEnabled:
                            gd.audioPremiereEnabled === undefined ? true : gd.audioPremiereEnabled,
                        })
                      }
                      className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs font-bold text-white uppercase tracking-wider">
                      Enable Distribution Metadata
                    </span>
                  </label>
                  {gdEnabled && (
                    <label className="inline-flex items-center gap-2.5 bg-neutral-900 px-3.5 py-2 rounded-lg border border-amber-500/30 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={gd.audioPremiereEnabled !== false}
                        onChange={(e) =>
                          patchGlobalDistribution({ audioPremiereEnabled: e.target.checked })
                        }
                        className="w-4 h-4 rounded bg-neutral-800 border-neutral-600 text-amber-500 focus:ring-amber-500"
                      />
                      <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                        Include in SufiWave Audio Premieres
                      </span>
                    </label>
                  )}
                </div>
              </div>

              {gdEnabled && (
                <div className="space-y-6 bg-neutral-900/50 p-6 rounded-lg border border-neutral-800">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        English Title (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. The Final Destination"
                        value={gd.englishTitle || ''}
                        onChange={(e) => patchGlobalDistribution({ englishTitle: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Primary Artist
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. SufiPulse USA"
                        value={gd.primaryArtist || ''}
                        onChange={(e) => patchGlobalDistribution({ primaryArtist: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Record Label
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. SufiPulse USA"
                        value={gd.recordLabel || ''}
                        onChange={(e) => patchGlobalDistribution({ recordLabel: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Distributor
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. SoundOn"
                        value={gd.distributor || ''}
                        onChange={(e) => patchGlobalDistribution({ distributor: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Distribution Approval Status
                      </label>
                      <select
                        value={gd.approvalStatus || ''}
                        onChange={(e) =>
                          patchGlobalDistribution({
                            approvalStatus: (e.target.value || undefined) as GlobalDistributionInfo['approvalStatus'],
                          })
                        }
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      >
                        <option value="">-- Not Set --</option>
                        <option value="pending">Pending Review</option>
                        <option value="submitted">Submitted</option>
                        <option value="approved">Approved</option>
                        <option value="scheduled">Scheduled</option>
                        <option value="live">Live</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Territories
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Worldwide"
                        value={gd.territories || ''}
                        onChange={(e) => patchGlobalDistribution({ territories: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        ISRC
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. GXD7G2715736"
                        value={gd.isrc || ''}
                        onChange={(e) => patchGlobalDistribution({ isrc: e.target.value.toUpperCase() })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        UPC
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 5064087171706"
                        value={gd.upc || ''}
                        onChange={(e) => patchGlobalDistribution({ upc: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Global Release (Local Input)
                      </label>
                      <input
                        type="datetime-local"
                        value={localGlobalReleaseValue}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (!raw) {
                            patchGlobalDistribution({ globalReleaseAt: undefined });
                            return;
                          }
                          const parsed = new Date(raw);
                          if (!Number.isNaN(parsed.getTime())) {
                            patchGlobalDistribution({ globalReleaseAt: parsed.toISOString() });
                          }
                        }}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                        Display Timezone
                      </label>
                      <select
                        value={gd.globalReleaseTimezone || 'America/New_York'}
                        onChange={(e) => patchGlobalDistribution({ globalReleaseTimezone: e.target.value })}
                        className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
                      >
                        <option value="America/New_York">Eastern Time (EST / EDT)</option>
                        <option value="UTC">UTC</option>
                        <option value="America/Chicago">Central Time (CST / CDT)</option>
                        <option value="America/Denver">Mountain Time (MST / MDT)</option>
                        <option value="America/Los_Angeles">Pacific Time (PST / PDT)</option>
                      </select>
                    </div>
                  </div>

                  {schedulePreview && (
                    <p className="text-xs text-emerald-400">
                      Public Global Release Display:{' '}
                      <strong>
                        {schedulePreview.dateLine} &middot; {schedulePreview.dualTimeLine}
                      </strong>
                    </p>
                  )}

                  {/* Independent 1:1 Square Distribution Cover Storage */}
                  <div className="space-y-2 pt-4 border-t border-neutral-800">
                    <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">
                      Official Distribution Cover (1:1 Square — SoundOn, Spotify &amp; Apple Music &middot; Stored Independently)
                    </label>
                    <p className="text-[11px] text-neutral-400">
                      Stored separately from the 16:9 SufiPulse Signature Artwork. Never replaces the 16:9 presentation in The Premiere Room.
                    </p>
                    <div className="flex items-start gap-5 pt-1">
                      {gd.distributionCoverUrl ? (
                        <div className="relative group rounded-lg overflow-hidden border border-neutral-700 bg-black w-28 h-28 shrink-0">
                          <img
                            src={gd.distributionCoverUrl}
                            alt="1:1 Distribution Cover Preview"
                            className="w-full h-full object-cover block"
                          />
                          <button
                            type="button"
                            onClick={() => patchGlobalDistribution({ distributionCoverUrl: '' })}
                            className="absolute top-1.5 right-1.5 bg-black/70 p-1 rounded text-white hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="w-28 h-28 shrink-0 bg-neutral-900 border border-dashed border-neutral-700 rounded-lg flex flex-col items-center justify-center text-neutral-500">
                          <ImageIcon size={24} className="mb-1 opacity-50" />
                          <span className="text-[10px] font-medium">1:1 Cover</span>
                        </div>
                      )}
                      <div className="space-y-2">
                        <input
                          type="file"
                          ref={distCoverInputRef}
                          onChange={handleDistributionCoverUpload}
                          accept="image/*"
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => distCoverInputRef.current?.click()}
                          disabled={uploadingDistCover}
                          className="flex items-center gap-2 px-3.5 py-2 bg-neutral-800 hover:bg-neutral-700 text-white rounded text-xs transition-colors border border-neutral-700"
                        >
                          {uploadingDistCover ? (
                            <span className="animate-pulse">Uploading...</span>
                          ) : (
                            <Upload size={14} />
                          )}
                          {gd.distributionCoverUrl ? 'Replace 1:1 Distribution Cover' : 'Upload 1:1 Distribution Cover'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 pt-4 border-t border-neutral-800">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-neutral-200 uppercase tracking-wider">
                          Streaming Platform Logos &amp; Verification
                        </h4>
                        <p className="text-[11px] text-neutral-400">
                          Platforms set to <strong>Scheduled</strong> display non-clickable logos. Only <strong>Independently Verified</strong> platforms with an HTTPS URL become clickable.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {GLOBAL_STREAMING_PLATFORMS.map((p) => {
                        const entry = destinations.find((d) => d.platform === p.id) || {
                          platform: p.id,
                          status: 'not_included' as const,
                          url: '',
                          isVerified: false,
                          isVisible: true,
                        };
                        const isVerified = entry.status === 'verified';

                        return (
                          <div
                            key={p.id}
                            className="p-3 rounded-lg bg-neutral-950/70 border border-neutral-800 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                                {p.label}
                                {isVerified && entry.url && (
                                  <ShieldCheck size={13} className="text-emerald-400" />
                                )}
                              </span>
                              <select
                                value={entry.status}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as GlobalDistributionDestination['status'];
                                  setDestinationState(p.id, {
                                    status: nextStatus,
                                    isVerified: nextStatus === 'verified',
                                    isVisible: nextStatus !== 'not_included',
                                  });
                                }}
                                className="bg-neutral-900 border border-neutral-700 text-white rounded px-2.5 py-1 text-xs focus:outline-none focus:border-amber-500"
                              >
                                <option value="not_included">Not Included</option>
                                <option value="scheduled">Scheduled (Non-Clickable)</option>
                                <option value="verified">Independently Verified (Link)</option>
                              </select>
                            </div>
                            {isVerified && (
                              <input
                                type="url"
                                placeholder={`https://... (${p.label} verified URL)`}
                                value={entry.url || ''}
                                onChange={(e) =>
                                  setDestinationState(p.id, {
                                    url: e.target.value,
                                    isVerified: true,
                                    status: 'verified',
                                  })
                                }
                                className="w-full bg-neutral-900 border border-neutral-700 text-blue-300 rounded px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-amber-500"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Legacy Pre-Release Assets */}
        <div className="space-y-4 pt-6 border-t border-neutral-800">
          <h3 className="text-sm font-bold text-neutral-300 mb-4">Legacy Lifecycle Context (For Assets)</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Internal Release Lifecycle</label>
              <select 
                value={form.releaseLifecycle || 'released'} 
                onChange={(e) => setForm({ ...form, releaseLifecycle: e.target.value })}
                className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              >
                <option value="upcoming">Upcoming</option>
                <option value="teaser_live">Teaser Live</option>
                <option value="premiere_scheduled">Premiere Scheduled</option>
                <option value="released">Released</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            
            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Premiere Visibility</label>
              <select 
                value={form.premiereVisibility || 'private'} 
                onChange={(e) => setForm({ ...form, premiereVisibility: e.target.value })}
                className="w-full bg-neutral-900 border border-neutral-700 text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              >
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </div>
          </div>
          
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider block">Pre-Release Asset Links</label>
            <button 
              type="button"
              onClick={addAsset}
              className="text-xs flex items-center gap-1 text-amber-500 hover:text-amber-400"
            >
              <Plus size={14} /> Add Asset
            </button>
          </div>

          <div className="space-y-3">
            {assets.length === 0 ? (
              <div className="text-sm text-neutral-500 italic p-4 border border-dashed border-neutral-800 rounded bg-neutral-900/30">
                No pre-release assets configured.
              </div>
            ) : (
              assets.map((asset: any, index: number) => (
                <div
                  key={asset.id ? `${asset.id}-${index}` : `prerelease-asset-${asset.type || 'item'}-${index}`}
                  className="p-4 bg-neutral-900 rounded border border-neutral-800 space-y-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs text-neutral-500 block mb-1">Asset Type</label>
                        <select 
                          value={asset.type}
                          onChange={(e) => updateAsset(index, asset.id, 'type', e.target.value)}
                          className="w-full bg-neutral-800 border border-neutral-700 text-white rounded px-2 py-1.5 text-xs focus:outline-none focus:border-blue-500"
                        >
                          <option value="premium_teaser">Premium Teaser</option>
                          <option value="first_listen">First Listen</option>
                          <option value="trailer">Trailer</option>
                          <option value="premiere_announcement">Premiere Announcement</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-neutral-500 block mb-1">Status</label>
                        <select 
                          value={asset.status}
                          onChange={(e) => updateAsset(index, asset.id, 'status', e.target.value)}
                          className="w-full bg-neutral-800 border border-neutral-700 text-white rounded px-2 py-1.5 text-xs focus:outline-none focus:border-blue-500"
                        >
                          <option value="draft">Draft</option>
                          <option value="scheduled">Scheduled</option>
                          <option value="live">Live</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs text-neutral-500 block mb-1">YouTube Video ID (Optional)</label>
                        <input 
                          type="text"
                          value={asset.youtubeId || ''}
                          onChange={(e) => updateAsset(index, asset.id, 'youtubeId', e.target.value)}
                          placeholder="e.g. dQw4w9WgXcQ"
                          className="w-full bg-neutral-800 border border-neutral-700 text-white rounded px-2 py-1.5 text-xs focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={() => removeAsset(index, asset.id)}
                      className="ml-4 p-1.5 text-neutral-500 hover:text-red-400 hover:bg-red-400/10 rounded transition-colors"
                      title="Remove asset"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
