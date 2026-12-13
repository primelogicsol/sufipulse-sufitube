# SUAAE Phase 12-D5B: authenticated website synchronization staging
2026-12-12. Local implementation and isolated production-catalog rehearsal.
No production deployment, publication, data transfer or deletion performed.

New receiver: POST /api/internal/website-sync/stage. It requires a dedicated
HMAC-SHA256 secret (minimum 32 characters), signed exact request bytes,
timestamp within five minutes, a bounded body (16 MiB), filesystem backend,
and explicit SUFIPULSE_WEBSITE_SYNC_STAGE_ENABLED=true. Sender uses the
fixed HTTPS SufiPulse origin, refuses redirects, defaults to dry run, requires
SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED=true and validates the returned receipt
against package digest, release ID, video ID and four-caption verification.
No key provisioned or printed. Both flags remain disabled by default.

Receiver independently verifies official YouTube account ownership, exact
public/processed/embeddable video identity and all four serving named
caption tracks against the CMS full-video text and timing. It decodes the
exact approved artwork, checks package digest and catalog conflicts, and
persists a content-addressed staged package and receipt with an exclusive
file creation path. Identical replay cannot create a second staged file;
staged receipt explicitly does not constitute public publication proof.
Fresh proof is checked again on replay. No production CMS mutation endpoint
or unattended sender activation exists in this phase.

Isolated fixture tests: signed/tampered/expired envelope, body limit,
sender dry-run and flag protection, mismatched receipt, private video,
incorrect caption content, real JPEG decode, corrupt image, catalog
conflict, stale/incomplete proof, repeated staging and unchanged fixture
catalog passed. Local live unauthenticated route returned 401.
Existing 18 package validation assertions passed.

Read-only VPS snapshot rehearsal using actual CMS bulk transaction in an
isolated temp directory, no production mutation:
- Existing CMS records 101; resulting 102, zero existing rows changed.
- Existing graph joins 1083; zero existing joins changed.
- Repeated package plan already_present.
- Hydration comparison flagged 4 in-memory differences (snapshot comparison
  only); final persisted comparison found zero existing rows changed.
- New joins 46 of 51 requested. Five production diaspora registry keys
  unresolved: urdu_diaspora, punjabi_diaspora, turkish_diaspora,
  arabic_diaspora, bengali_diaspora. No taxonomy changed.
- Temporary rehearsal directory removed.

Outstanding before production activation: resolve registry mapping and
validate all graph entries, certify actual single-writer or equivalent
cross-store commit/recovery, build and test versioned receiver image in
isolated environment, deploy compatible artwork and staging routes with
rollback, provision dedicated secret without disclosure, correct and verify
the four existing legacy caption tracks with authorization, and verify
anonymous public playback following controlled insert. Local repository
contains unrelated changes, so do not blindly deploy the whole worktree.
No production flag change, CMS replacement, remote caption change, or VPS
restart. Staging is not the final transactional publication receiver.

Follow-up: VPS registry confirmed all five active hyphenated canonical IDs. Outgoing package normalizes exactly these aliases and deduplicates them, without modifying source releases or registry taxonomy. Repeated isolated rehearsal: 51/51 new graph joins, zero existing rows/joins changed, 101 to 102 records, replay already_present. Package tests now 21 assertions; staging/sender tests passed. Full TypeScript check passed before the final alias-only patch. No production writes.
