"use client";

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import { OfficialChannelPlatformIcon } from '@/app/(public)/official-channels/OfficialChannelPlatformIcon';
import {
  DISTRIBUTION_RELATIONSHIP_LABELS,
  DISTRIBUTION_RELATIONSHIP_STATES,
  MUSIC_DISTRIBUTION_STANDARD_METADATA,
  OFFICIAL_CHANNEL_CATEGORIES,
  OFFICIAL_CHANNEL_CATEGORY_LABELS,
  OFFICIAL_CHANNEL_ICON_KEYS,
  OFFICIAL_CHANNEL_STATUSES,
  canActivatePublicChannelLink,
  isRecordingDistributionCategory,
  type DistributionRelationshipState,
  type OfficialChannelCategory,
  type OfficialChannelIconKey,
  type OfficialChannelMetadataItem,
  type OfficialChannelRecord,
  type OfficialChannelStatus,
} from '@/lib/official-channels-types';

export default function AdminOfficialChannelsPage() {
  const [channels, setChannels] = useState<OfficialChannelRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [selected, setSelected] = useState<OfficialChannelRecord | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Filters
  const [categoryFilter, setCategoryFilter] = useState<'all' | OfficialChannelCategory>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'catalog'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Complete 17-field SP-GDI-03D administrative editor state
  const [formId, setFormId] = useState('');
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState<OfficialChannelCategory>('streaming_service');
  const [formRelationship, setFormRelationship] =
    useState<DistributionRelationshipState>('distributor_supported');
  const [formDistributorPartner, setFormDistributorPartner] = useState('SoundOn');
  const [formIsDistDest, setFormIsDistDest] = useState(true);
  const [formIconKey, setFormIconKey] = useState<OfficialChannelIconKey>('music');
  const [formStatus, setFormStatus] = useState<OfficialChannelStatus>('Availability Pending Confirmation');
  const [formDescription, setFormDescription] = useState('');
  const [formPurpose, setFormPurpose] = useState('');
  const [formPrimaryArtist, setFormPrimaryArtist] = useState('SufiPulse USA');
  const [formRecordLabel, setFormRecordLabel] = useState('SufiPulse USA');
  const [formTerritories, setFormTerritories] = useState('Worldwide');
  const [formMetadata, setFormMetadata] = useState<OfficialChannelMetadataItem[]>(
    MUSIC_DISTRIBUTION_STANDARD_METADATA.map((m) => ({ ...m }))
  );
  const [formUrl, setFormUrl] = useState('');
  const [formUrlVerified, setFormUrlVerified] = useState(false);
  const [formExternalId, setFormExternalId] = useState('');
  const [formAppleArtistId, setFormAppleArtistId] = useState('');
  const [formEvidenceSource, setFormEvidenceSource] = useState('');
  const [formLastVerifiedAt, setFormLastVerifiedAt] = useState('');
  const [formAnalyticsRef, setFormAnalyticsRef] = useState('');
  const [formButtonText, setFormButtonText] = useState('');
  const [formInactiveButtonText, setFormInactiveButtonText] = useState('');
  const [formIsVisible, setFormIsVisible] = useState(false);
  const [formSortOrder, setFormSortOrder] = useState(98);
  const [formCmsPlatformKey, setFormCmsPlatformKey] = useState('');
  const [formStrategicRole, setFormStrategicRole] = useState('');

  const loadChannels = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/official-channels', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load official channels');
      setChannels(Array.isArray(data.channels) ? data.channels : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error loading official channels');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadChannels();
  }, []);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((ch) => {
      if (categoryFilter !== 'all' && ch.category !== categoryFilter) return false;
      if (visibilityFilter === 'public' && !ch.isVisible) return false;
      if (visibilityFilter === 'catalog' && ch.isVisible) return false;
      if (q) {
        const hay = `${ch.name} ${ch.id} ${ch.status} ${ch.territories || ''} ${ch.strategicRegionOrRole || ''} ${ch.description}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [channels, categoryFilter, visibilityFilter, searchQuery]);

  const counts = useMemo(() => {
    return {
      total: channels.length,
      publicCount: channels.filter((c) => c.isVisible).length,
      catalogCount: channels.filter((c) => !c.isVisible).length,
      byCategory: OFFICIAL_CHANNEL_CATEGORIES.reduce(
        (acc, cat) => {
          acc[cat] = channels.filter((c) => c.category === cat).length;
          return acc;
        },
        {} as Record<OfficialChannelCategory, number>
      ),
    };
  }, [channels]);

  const selectChannel = (ch: OfficialChannelRecord) => {
    setIsCreating(false);
    setSelected(ch);
    setError(null);
    setSuccess(null);
    setFormId(ch.id);
    setFormName(ch.name);
    setFormCategory(ch.category);
    setFormRelationship(ch.distributionRelationship || 'distributor_supported');
    setFormDistributorPartner(ch.distributorPartner || '');
    setFormIsDistDest(Boolean(ch.isDistributionDestination));
    setFormIconKey(ch.iconKey);
    setFormStatus(ch.status);
    setFormDescription(ch.description);
    setFormPurpose(ch.purpose);
    setFormPrimaryArtist(ch.primaryArtist || 'SufiPulse USA');
    setFormRecordLabel(ch.recordLabel || 'SufiPulse USA');
    setFormTerritories(ch.territories || 'Worldwide');
    setFormMetadata(
      ch.metadata && ch.metadata.length > 0
        ? ch.metadata.map((m) => ({ ...m }))
        : MUSIC_DISTRIBUTION_STANDARD_METADATA.map((m) => ({ ...m }))
    );
    setFormUrl(ch.url || '');
    setFormUrlVerified(ch.urlVerified);
    setFormExternalId(ch.externalId || '');
    setFormAppleArtistId(ch.associatedAppleMusicArtistId || '');
    setFormEvidenceSource(ch.evidenceSource || '');
    setFormLastVerifiedAt(ch.lastVerifiedAt || '');
    setFormAnalyticsRef(ch.analyticsReference || '');
    setFormButtonText(ch.buttonText);
    setFormInactiveButtonText(ch.inactiveButtonText || '');
    setFormIsVisible(ch.isVisible);
    setFormSortOrder(ch.sortOrder);
    setFormCmsPlatformKey(ch.cmsPlatformKey || '');
    setFormStrategicRole(ch.strategicRegionOrRole || '');
  };

  const startCreate = () => {
    setSelected(null);
    setIsCreating(true);
    setError(null);
    setSuccess(null);
    setFormId('');
    setFormName('');
    setFormCategory('streaming_service');
    setFormRelationship('distributor_supported');
    setFormDistributorPartner('SoundOn');
    setFormIsDistDest(true);
    setFormIconKey('music');
    setFormStatus('Availability Pending Confirmation');
    setFormDescription('');
    setFormPurpose('');
    setFormPrimaryArtist('SufiPulse USA');
    setFormRecordLabel('SufiPulse USA');
    setFormTerritories('Worldwide');
    setFormMetadata(MUSIC_DISTRIBUTION_STANDARD_METADATA.map((m) => ({ ...m })));
    setFormUrl('');
    setFormUrlVerified(false);
    setFormExternalId('');
    setFormAppleArtistId('');
    setFormEvidenceSource('SoundOn Official Distribution Network Documentation');
    setFormLastVerifiedAt('');
    setFormAnalyticsRef('');
    setFormButtonText('Open Platform');
    setFormInactiveButtonText('Supported · Not Yet Selected');
    setFormIsVisible(false);
    setFormSortOrder(98);
    setFormCmsPlatformKey('');
    setFormStrategicRole('');
  };

  const updateMetadataRow = (idx: number, field: 'label' | 'value', val: string) => {
    setFormMetadata((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: val } : item)));
  };

  const addMetadataRow = () => {
    if (formMetadata.length >= 6) return;
    setFormMetadata((prev) => [...prev, { label: '', value: '' }]);
  };

  const removeMetadataRow = (idx: number) => {
    if (formMetadata.length <= 1) return;
    setFormMetadata((prev) => prev.filter((_, i) => i !== idx));
  };

  const isMusicDistCat = isRecordingDistributionCategory(formCategory);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = isCreating
      ? (formId.trim() || formName.trim()).toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
      : selected?.id;
    if (!targetId) {
      setError('Canonical platform identifier is required.');
      return;
    }

    const cleanedMeta = formMetadata
      .map((m) => ({ label: m.label.trim(), value: m.value.trim() }))
      .filter((m) => m.label.length > 0 && m.value.length > 0);

    setSavingId(targetId);
    setError(null);
    setSuccess(null);

    try {
      const payload: Record<string, unknown> = {
        id: targetId,
        name: formName.trim(),
        category: formCategory,
        distributionRelationship: formRelationship,
        distributorPartner: formDistributorPartner.trim() || null,
        isDistributionDestination: formIsDistDest,
        iconKey: formIconKey,
        status: formStatus,
        description: formDescription.trim(),
        purpose: formPurpose.trim(),
        primaryArtist: isMusicDistCat ? formPrimaryArtist.trim() || 'SufiPulse USA' : null,
        recordLabel: isMusicDistCat ? formRecordLabel.trim() || 'SufiPulse USA' : null,
        territories: formTerritories.trim() || 'Worldwide',
        ...(!isMusicDistCat && cleanedMeta.length > 0 ? { metadata: cleanedMeta } : {}),
        url: formCategory === 'distributor' ? null : formUrl.trim() || null,
        urlVerified: formCategory === 'distributor' ? false : formUrlVerified,
        externalId: formExternalId.trim() || null,
        associatedAppleMusicArtistId: formAppleArtistId.trim() || null,
        evidenceSource: formEvidenceSource.trim() || null,
        lastVerifiedAt: formLastVerifiedAt.trim() || null,
        analyticsReference: formAnalyticsRef.trim() || null,
        buttonText: formButtonText.trim(),
        inactiveButtonText: formInactiveButtonText.trim() || null,
        isVisible: formIsVisible,
        sortOrder: Number(formSortOrder) || 98,
        cmsPlatformKey: formCmsPlatformKey.trim() || null,
        strategicRegionOrRole: formStrategicRole.trim() || null,
      };

      const res = await fetch('/api/admin/official-channels', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save channel settings');

      setChannels(Array.isArray(data.channels) ? data.channels : []);
      if (data.channel) {
        selectChannel(data.channel);
      }
      setSuccess(`Saved "${formName.trim()}" official channel governance record.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save channel');
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteCustom = async () => {
    if (!selected || selected.isBuiltInChannel) return;
    setSavingId(selected.id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(
        `/api/admin/official-channels?id=${encodeURIComponent(selected.id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete custom destination');
      setChannels(Array.isArray(data.channels) ? data.channels : []);
      const removedName = selected.name;
      setSelected(null);
      setIsCreating(false);
      setSuccess(`Removed custom destination "${removedName}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete custom destination');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <DashboardLayout>
      <div className="px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Link href="/admin" className="text-[var(--dash-text-secondary)] hover:text-white transition">
              <ArrowLeft size={20} />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-[var(--dash-text-primary)]">
                Official Channels, Recognition & Global Distribution Registry
              </h1>
              <p className="text-xs text-[var(--dash-text-muted)] mt-1">
                Permanent administrative registry for owned channels, international & regional streaming DSPs, music recognition systems (Shazam, Gracenote), and short-form ecosystems.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/official-channels"
              target="_blank"
              className="dashboard-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
            >
              View Public Page <ExternalLink size={13} />
            </Link>
            <button
              type="button"
              onClick={loadChannels}
              disabled={loading}
              className="dashboard-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={startCreate}
              className="dashboard-btn-primary px-3 py-2 text-xs flex items-center gap-1.5"
            >
              <Plus size={14} /> Add Destination
            </button>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-amber-400/20 bg-amber-400/5 flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-neutral-300 leading-relaxed">
            <strong className="text-amber-400">Distribution Verification & Truthfulness:</strong> SoundOn network support does not prove recording availability on an individual platform. Currently <strong>{counts.publicCount}</strong> verified/selected channels are publicly visible on <code>/official-channels</code>, while <strong>{counts.catalogCount}</strong> distributor-supported destinations remain registered administratively until selected or verified.
          </p>
        </div>

        {/* Category & Visibility Filters */}
        <div className="dashboard-card p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                categoryFilter === 'all'
                  ? 'bg-amber-400 text-black'
                  : 'bg-white/5 text-[var(--dash-text-secondary)] hover:text-white'
              }`}
            >
              All ({counts.total})
            </button>
            {OFFICIAL_CHANNEL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  categoryFilter === cat
                    ? 'bg-amber-400 text-black'
                    : 'bg-white/5 text-[var(--dash-text-secondary)] hover:text-white'
                }`}
              >
                {OFFICIAL_CHANNEL_CATEGORY_LABELS[cat]} ({counts.byCategory[cat] || 0})
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-[var(--dash-border)]">
            <div className="flex items-center flex-wrap gap-2">
              {([
                { key: 'all', label: `All Records (${counts.total})` },
                { key: 'public', label: `Public on /official-channels (${counts.publicCount})` },
                { key: 'catalog', label: `Admin-Only / Unselected (${counts.catalogCount})` },
              ] as const).map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => setVisibilityFilter(v.key)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                    visibilityFilter === v.key
                      ? 'bg-white/15 text-white border border-white/20'
                      : 'text-[var(--dash-text-muted)] hover:text-white'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-72">
              <Search className="w-3.5 h-3.5 text-[var(--dash-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Shazam, Gracenote, JioSaavn..."
                className="dashboard-input w-full pl-9 text-xs"
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="p-4 rounded-lg border border-red-500/40 bg-red-500/10 flex items-start gap-3 text-red-300 text-xs">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="p-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex items-start gap-3 text-emerald-300 text-xs">
            <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Channel Table */}
          <div className="lg:col-span-2 dashboard-card p-6">
            {loading ? (
              <div className="py-12 text-center text-sm text-[var(--dash-text-muted)]">
                Loading official channel records...
              </div>
            ) : filteredChannels.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--dash-text-muted)]">
                No channels match the active filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--dash-border)] text-[var(--dash-text-muted)] uppercase tracking-wider">
                      <th className="pb-3 pr-3">Platform & Classification</th>
                      <th className="pb-3 pr-3">Relationship & Status</th>
                      <th className="pb-3 pr-3">Territories</th>
                      <th className="pb-3 pr-3">Visibility</th>
                      <th className="pb-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--dash-border)]">
                    {filteredChannels.map((ch) => {
                      const ctaLive = canActivatePublicChannelLink(ch);
                      const isSelected = selected?.id === ch.id && !isCreating;
                      return (
                        <tr
                          key={ch.id}
                          className={`transition ${isSelected ? 'bg-amber-400/5' : 'hover:bg-white/[0.02]'}`}
                        >
                          <td className="py-3.5 pr-3">
                            <div className="flex items-center gap-2.5">
                              <div className="p-2 rounded-lg bg-white/[0.03] border border-white/10 shrink-0">
                                <OfficialChannelPlatformIcon
                                  channelId={ch.id}
                                  iconKey={ch.iconKey}
                                  className="w-4 h-4 text-neutral-300"
                                />
                              </div>
                              <div>
                                <div className="font-semibold text-sm text-[var(--dash-text-primary)]">
                                  {ch.name}
                                </div>
                                <div className="text-[10px] text-amber-400/80 uppercase tracking-wider font-semibold">
                                  {OFFICIAL_CHANNEL_CATEGORY_LABELS[ch.category]}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 pr-3">
                            <span className="px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.03] text-[10px] font-bold uppercase tracking-wider text-[var(--dash-text-primary)] whitespace-nowrap">
                              {ch.status}
                            </span>
                            <div className="text-[10px] text-[var(--dash-text-muted)] mt-1">
                              {DISTRIBUTION_RELATIONSHIP_LABELS[ch.distributionRelationship] || ch.distributionRelationship}
                            </div>
                            <div className="text-[10px] mt-0.5">
                              {ctaLive ? (
                                <span className="text-emerald-400 font-semibold">CTA Active</span>
                              ) : (
                                <span className="text-neutral-500">CTA Gated</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 pr-3 text-[11px] text-[var(--dash-text-secondary)]">
                            {ch.territories || 'Worldwide'}
                          </td>
                          <td className="py-3.5 pr-3">
                            {ch.isVisible ? (
                              <span className="text-emerald-400 font-semibold">Public</span>
                            ) : (
                              <span className="text-neutral-500">Admin Only</span>
                            )}
                          </td>
                          <td className="py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => selectChannel(ch)}
                              className="dashboard-btn-secondary px-3 py-1 text-xs"
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 17-Field Editor Panel */}
          <div className="dashboard-card p-6 max-h-[85vh] overflow-y-auto">
            {selected || isCreating ? (
              <form onSubmit={handleSave} className="space-y-4 text-xs">
                <h2 className="text-base font-bold text-[var(--dash-text-primary)]">
                  {isCreating ? 'Register New Destination' : `Manage: ${selected?.name}`}
                </h2>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Canonical ID
                    </label>
                    <input
                      type="text"
                      value={formId}
                      onChange={(e) => setFormId(e.target.value)}
                      disabled={!isCreating}
                      placeholder="e.g. gaana"
                      className="dashboard-input w-full font-mono disabled:opacity-60"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Display Order
                    </label>
                    <input
                      type="number"
                      value={formSortOrder}
                      onChange={(e) => setFormSortOrder(Number(e.target.value))}
                      className="dashboard-input w-full"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Platform Name
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="dashboard-input w-full"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Platform Classification
                    </label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as OfficialChannelCategory)}
                      className="dashboard-input w-full"
                    >
                      {OFFICIAL_CHANNEL_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {OFFICIAL_CHANNEL_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Fallback Icon
                    </label>
                    <select
                      value={formIconKey}
                      onChange={(e) => setFormIconKey(e.target.value as OfficialChannelIconKey)}
                      className="dashboard-input w-full"
                    >
                      {OFFICIAL_CHANNEL_ICON_KEYS.map((ic) => (
                        <option key={ic} value={ic}>
                          {ic}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Supported Distribution Relationship
                  </label>
                  <select
                    value={formRelationship}
                    onChange={(e) =>
                      setFormRelationship(e.target.value as DistributionRelationshipState)
                    }
                    className="dashboard-input w-full"
                  >
                    {DISTRIBUTION_RELATIONSHIP_STATES.map((rel) => (
                      <option key={rel} value={rel}>
                        {DISTRIBUTION_RELATIONSHIP_LABELS[rel]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Verification Status
                    </label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as OfficialChannelStatus)}
                      className="dashboard-input w-full"
                    >
                      {OFFICIAL_CHANNEL_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Distributor Partner
                    </label>
                    <input
                      type="text"
                      value={formDistributorPartner}
                      onChange={(e) => setFormDistributorPartner(e.target.value)}
                      placeholder="SoundOn"
                      className="dashboard-input w-full"
                    />
                  </div>
                </div>

                {isMusicDistCat ? (
                  <div className="p-3 rounded-lg border border-white/10 bg-black/20 space-y-2.5">
                    <div className="font-bold text-amber-400 uppercase tracking-wider text-[10px]">
                      Canonical Recording Identity & Territorial Coverage
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[var(--dash-text-muted)] mb-0.5">
                          Primary Artist Identity
                        </label>
                        <input
                          type="text"
                          value={formPrimaryArtist}
                          onChange={(e) => setFormPrimaryArtist(e.target.value)}
                          className="dashboard-input w-full text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[var(--dash-text-muted)] mb-0.5">
                          Record Label Identity
                        </label>
                        <input
                          type="text"
                          value={formRecordLabel}
                          onChange={(e) => setFormRecordLabel(e.target.value)}
                          className="dashboard-input w-full text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--dash-text-muted)] mb-0.5">
                        Territorial Coverage
                      </label>
                      <input
                        type="text"
                        value={formTerritories}
                        onChange={(e) => setFormTerritories(e.target.value)}
                        placeholder="Worldwide"
                        className="dashboard-input w-full text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg border border-white/10 bg-black/20 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-400 uppercase tracking-wider text-[10px]">
                        Institutional Metadata Panel
                      </span>
                      {formMetadata.length < 6 && (
                        <button
                          type="button"
                          onClick={addMetadataRow}
                          className="text-[10px] font-bold text-amber-400 hover:underline"
                        >
                          + Add Field
                        </button>
                      )}
                    </div>
                    {formMetadata.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-1.5 items-center">
                        <input
                          type="text"
                          value={row.label}
                          onChange={(e) => updateMetadataRow(idx, 'label', e.target.value)}
                          placeholder="Label"
                          className="dashboard-input w-full text-[11px]"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) => updateMetadataRow(idx, 'value', e.target.value)}
                          placeholder="Value"
                          className="dashboard-input w-full text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => removeMetadataRow(idx)}
                          disabled={formMetadata.length <= 1}
                          className="p-1.5 text-neutral-500 hover:text-red-400 disabled:opacity-30"
                          title="Remove metadata field"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <div className="pt-1">
                      <label className="block text-[10px] text-[var(--dash-text-muted)] mb-0.5">
                        Territorial Coverage
                      </label>
                      <input
                        type="text"
                        value={formTerritories}
                        onChange={(e) => setFormTerritories(e.target.value)}
                        placeholder="Worldwide"
                        className="dashboard-input w-full text-xs"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Institutional Description (Evergreen — No Release Dates)
                  </label>
                  <textarea
                    rows={3}
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    className="dashboard-input w-full"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Distribution Purpose
                  </label>
                  <textarea
                    rows={2}
                    value={formPurpose}
                    onChange={(e) => setFormPurpose(e.target.value)}
                    className="dashboard-input w-full"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Artist Profile / Channel ID
                    </label>
                    <input
                      type="text"
                      value={formExternalId}
                      onChange={(e) => setFormExternalId(e.target.value)}
                      placeholder="Unverified until claimed"
                      className="dashboard-input w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Last Verification Date
                    </label>
                    <input
                      type="date"
                      value={formLastVerifiedAt ? formLastVerifiedAt.slice(0, 10) : ''}
                      onChange={(e) => setFormLastVerifiedAt(e.target.value)}
                      className="dashboard-input w-full font-mono"
                    />
                  </div>
                </div>

                {formCategory === 'music_recognition' && (
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Associated Apple Music Artist ID (Shazam Identity Linkage)
                    </label>
                    <input
                      type="text"
                      value={formAppleArtistId}
                      onChange={(e) => setFormAppleArtistId(e.target.value)}
                      placeholder="Links automatically or manually upon Apple Music verification"
                      className="dashboard-input w-full font-mono"
                    />
                  </div>
                )}

                {formCategory !== 'distributor' && (
                  <>
                    <div>
                      <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                        Official Platform URL
                      </label>
                      <input
                        type="text"
                        value={formUrl}
                        onChange={(e) => setFormUrl(e.target.value)}
                        placeholder="https://..."
                        className="dashboard-input w-full font-mono"
                      />
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer text-[var(--dash-text-primary)]">
                      <input
                        type="checkbox"
                        checked={formUrlVerified}
                        onChange={(e) => setFormUrlVerified(e.target.checked)}
                      />
                      <span>Official URL independently verified</span>
                    </label>
                  </>
                )}

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Evidence Source
                  </label>
                  <input
                    type="text"
                    value={formEvidenceSource}
                    onChange={(e) => setFormEvidenceSource(e.target.value)}
                    placeholder="e.g. Approved SoundOn Release Selection"
                    className="dashboard-input w-full"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                    Optional Analytics Integration Reference
                  </label>
                  <input
                    type="text"
                    value={formAnalyticsRef}
                    onChange={(e) => setFormAnalyticsRef(e.target.value)}
                    placeholder="e.g. Apple Music for Artists (Shazam Analytics)"
                    className="dashboard-input w-full"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      CMS Distribution Key (Optional)
                    </label>
                    <input
                      type="text"
                      value={formCmsPlatformKey}
                      onChange={(e) => setFormCmsPlatformKey(e.target.value)}
                      placeholder="e.g. shazam, jiosaavn"
                      className="dashboard-input w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Strategic Region / Role (Optional)
                    </label>
                    <input
                      type="text"
                      value={formStrategicRole}
                      onChange={(e) => setFormStrategicRole(e.target.value)}
                      placeholder="e.g. South Asian audiences"
                      className="dashboard-input w-full"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Active Action Button Text
                    </label>
                    <input
                      type="text"
                      value={formButtonText}
                      onChange={(e) => setFormButtonText(e.target.value)}
                      className="dashboard-input w-full"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--dash-text-secondary)]">
                      Gated Status Bar Label
                    </label>
                    <input
                      type="text"
                      value={formInactiveButtonText}
                      onChange={(e) => setFormInactiveButtonText(e.target.value)}
                      placeholder="Listening Link Pending Verification"
                      className="dashboard-input w-full"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer text-[var(--dash-text-primary)]">
                  <input
                    type="checkbox"
                    checked={formIsDistDest}
                    onChange={(e) => setFormIsDistDest(e.target.checked)}
                  />
                  <span>Require verified URL + Live/Established/Claimed/Verified status before CTA activation</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-[var(--dash-text-primary)]">
                  <input
                    type="checkbox"
                    checked={formIsVisible}
                    onChange={(e) => setFormIsVisible(e.target.checked)}
                  />
                  <span>Publicly visible on /official-channels</span>
                </label>

                <div className="pt-3 border-t border-[var(--dash-border)] flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={Boolean(savingId)}
                    className="dashboard-btn-primary flex-1 py-2.5 flex items-center justify-center gap-1.5"
                  >
                    <Save size={14} /> {savingId ? 'Saving...' : 'Save Registry Record'}
                  </button>
                  {!isCreating && selected && !selected.isBuiltInChannel && (
                    <button
                      type="button"
                      onClick={handleDeleteCustom}
                      disabled={Boolean(savingId)}
                      className="px-3 py-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20 transition flex items-center gap-1"
                      title="Delete custom destination"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setIsCreating(false);
                    }}
                    className="dashboard-btn-secondary px-3 py-2.5"
                  >
                    Close
                  </button>
                </div>
              </form>
            ) : (
              <div className="py-12 text-center text-[var(--dash-text-muted)] text-xs space-y-2">
                <Globe className="w-10 h-10 mx-auto opacity-30" />
                <p className="font-semibold text-[var(--dash-text-primary)]">Select a destination to manage</p>
                <p>
                  Click &ldquo;Manage&rdquo; on any platform row to update classification, verification status, artist ID, evidence source, analytics reference, or public visibility.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
