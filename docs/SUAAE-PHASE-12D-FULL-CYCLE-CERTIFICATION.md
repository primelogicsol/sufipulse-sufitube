# SUAAE Phase 12-D: repeatable full-cycle certification
2026-12-12. Owner scope: Suno ingestion through final release and cleanup;
no song-specific developer intervention in ordinary operation. Meta deferred.

Evidence: existing Hybrid Studio acceptance suite HS-01..HS-17 / WP01..WP10
passed (180.2s), including isolated multi-song renders, concurrency, dead PID
recovery, seven dependency invalidations, hardware fallback, caption-only
changes and interrupted 2/4-master recovery. Live local browser suite passed
both approval dry-runs, five responsive tiers, 125% zoom, four language tabs,
four ready video cards and CMS editor tests. This browser fixture uses a
specific known draft; it is not proof of all future UI/content variations.

Generic read-only audit: from repository root in PowerShell:
  $env:NODE_OPTIONS='--conditions=react-server'
  npx --no-install tsx scripts/audit-release-lifecycle.ts --draft <draftId>
Without --draft selects a unique approved/private upload candidate; otherwise
reports selection needed. Exit 0 means report completed, NOT full closure.
Checks enabled assembly recordings and SHA-256, four-language line coverage,
sync, master audio, four native masters, artwork, human approval, completed
upload source binding, official YouTube public proof, website plan and public
HTTP proof. No mutation or cleanup permission. Retained draft media required;
post-cleanup archival certification is separate. Provider proof may refresh
OAuth credentials through the existing connection service.

Noor Ka Tarjuman audit: one genuine imported Suno-linked source; all four
language tracks 81/81 lines; 324s master audio; 4/4 formats; approved artwork
112024 bytes; source-bound receipt and live canonical YouTube public video
7m-o1VPTQAA passed. Local CMS had already changed to published/public
(updatedAt 2026-12-12T12:51:36.076Z) before this audit; no publication by
this phase. Local public cue maps 81 x 4. Public production release HTML,
registry JSON, runtime media and artwork all returned HTTP 404. No browser
playback certificate or production website receipt. No deployment attempted.
Local configured OAuth origin 3005 callback 404, 3006 callback 401 without
admin; working credentials retained; no redirect change. Suno local connection
status recorded connected but no fresh external import performed.

Recovery: website reconciliation now rechecks bounded new public CMS records
independently of private publication candidates, without republishing or
mutating existing releases. The selection limit is visible; durable
pagination/backoff remains pending. Historical records excluded.

Outstanding for zero routine developer intervention:
- Browser-dependent gap between authorized Suno import and master-render
  request; server production runner recovery begins after master render.
  Implement durable orchestration and operator-visible retry/resume.
- Metadata-only Suno draft creation can produce a synthetic reference variant;
  render-master rejects it, but improve intake so no reference masquerades as
  real ingestion. Keep authorized file-upload fallback.
- Complete provider/OAuth reauthorization UX, live varied Suno ingestion and
  approval, crash/ambiguous upload testing, actual caption track readback.
- Certify single CMS writer, controlled deployment and exact CMS/artwork
  replication, anonymous desktop/mobile playback; reconcile local/public state.
- Activate durable scheduler only after certification, with retry/backoff,
  pagination, alerts and idempotent publication verification.
- Shorts, institutional receivers, optional future destinations, analytics,
  full distribution receipt collection and fenced zero-media cleanup remain
  outstanding. Meta is deferred, not completed; no silent scope waiver.
- Shared media caches must be distinguished from song-specific cached segments.
  Never delete media until complete authorized destination scope and evidence.
No production publish, scheduler activation, feature flag change, or deletion
performed by this phase. Routine human editorial approval and provider sign-in
remain intentional, not developer intervention.

Final local verification: full TypeScript exit 0; recovery selection 11 assertions passed; seven distribution regression suites passed (publication gate, upload integrity, website plan/proof, campaign, coordinator, zero media). Fresh coordinator dry run returned one verification_pending public release and no campaign jobs; all seven write flags false, 5 protected drafts, 9212499247 media bytes, 0 cleanup eligible. No claims of full production closure.
