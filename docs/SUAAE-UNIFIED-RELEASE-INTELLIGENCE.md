# Phase 10: Unified Release Intelligence (URIE)
Local implementation. The Global Reach Index remains separate and unchanged.
The observed consumption snapshot is a distinct read model, not a replacement
of CMS viewCount or an estimated reach metric.

Official YouTube Data API videos.list batches of up to 50 IDs; exact canonical
channel, public/processed status, unique registered media identity, numeric
statistics. Includes historical published catalog records for read-only
analytics, not publication backfill. The current catalog contains musical
and non-musical video releases; this is a registered-video consumption total,
not a verified song-only total. Standalone Shorts registered in the catalog
are not additionally counted as a parent promotion. Missing data is null.

Aggregate latest lifetime per remote asset, reject ambiguous ownership and
conflicting metrics, no duplicate accumulation, no page views, embedded
YouTube duplication, impressions, unique-person claims, or modeled values.
Provider metric definitions must be certified before adding external data.
Observations older than seven days are excluded, not treated as zero.

The server currently admits only authenticated YouTube Data API observations
into the separate local snapshot. Other-platform reducer tests are synthetic.
No external social adapters or parent Short metrics admitted yet. A future
collector must validate account and immutable remote publication receipts,
metric definition, and provider provenance before ingestion. Never accept
client verified flags as evidence.

Public GET /api/public/release-intelligence reads the snapshot and filters
against current public catalog eligibility and showViews. Homepage separate
indicator, catalog and detail counters with YouTube-only scope; admin page
/admin/release-intelligence shows coverage and lifetime ranking. Existing
catalog sorting and existing metadata/SEO metrics unchanged pending further
certification. No historical CMS records modified.

Internal POST /api/internal/release-intelligence protected by worker token
(>=32 chars); dry-run default. Apply requires explicit query and
SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED=true. Snapshot writes use local
exclusive lock and atomic replacement. Single invocation script
scripts/release-intelligence-tick.mjs; not installed on recurring scheduler.
No production deployment or permanent enablement. Need deployed persistent
storage, scheduler, cross-platform adapters, traffic-source reporting and
periodic history before final certification.

Live dry-run and local snapshot on 2026-12-12: 121548 reported views,
97 of 98 eligible records, zero metric conflicts. CMS SHA unchanged.
22 reducer/API mapping checks passed. Scope is registered videos, not
necessarily all songs. Public API readback agrees with snapshot.
