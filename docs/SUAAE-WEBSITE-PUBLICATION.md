# SUAAE Phase 02: YouTube-first website reconciliation

Local implementation, not deployed or enabled. No historical backfill.

## Policy
Only new Studio releases with approved CMS identity, a completed matching real
YouTube upload session, live public/processed/embeddable canonical-channel
video proof and complete verified four-language Studio timing can be candidates.
Cutoff: 2026-12-12 00:00 America/New_York.
An explicitly unpublished, archived or editorially held release is not revived.
No match by song title, no upload, no full-song media copy, no social send.

## Components
- lib/distribution-website-plan.ts: pure planner and caption handoff.
- server/services/distribution-website-publisher.ts: bounded reconciliation.
- app/api/internal/distribution-reconcile/route.ts: dedicated bearer-protected POST.
- scripts/distribution-reconcile.mjs: one scheduler invocation; default dry-run.
- scripts/test-distribution-website-plan.ts: isolated planner tests.

The existing CMS release ID and slug are retained; the planner does not create
a duplicate record. For new caption records, the Studio Part B timing is shifted
by the rendered Part A duration. Existing editorial caption maps are not overwritten.
Unsupported audio-start-at-Part-A configurations are blocked until their timing
mapping is separately certified. The public YouTube thumbnail is a fallback for
admin-only artwork URLs, not proof of pixel-equivalence to the approved cover.

## Activation prerequisites
1. Test genuine upload and public availability against a new approved release.
2. Confirm the completed session is bound to the exact approved master revision;
   existing upload sessions do not yet persist the original master SHA.
3. Confirm actual public cover artwork, four captions and mobile/desktop player.
4. Verify CMS single-writer operation and historical record invariance.
   Postgres/multi-writer mode is not certified; automatic writes remain disabled.
5. Configure a dedicated secret SUFIPULSE_DISTRIBUTION_WORKER_TOKEN (32+ chars)
   on the server and authorized scheduler. Never commit or log it.
6. Set SUFIPULSE_DISTRIBUTION_ORIGIN to the intended server origin.
   Run node scripts/distribution-reconcile.mjs for dry run.
7. Only after certification, enable SUFIPULSE_AUTO_WEBSITE_PUBLISH=true and
   schedule node scripts/distribution-reconcile.mjs --apply on the existing
   scheduler. The scheduler is not installed or activated by this phase.
8. Verify actual public website persistence and cache refresh; implement durable
   discovery/indexing and social outbox after that. Never confuse a local CMS
   write with verified production website publication.

No public YouTube visibility changes are performed by this service. An original
song must be made public through the authorized publishing workflow first.
