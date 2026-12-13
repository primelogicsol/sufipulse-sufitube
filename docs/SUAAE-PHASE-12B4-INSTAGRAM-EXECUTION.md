Phase 12-B4.2: Instagram Reels execution, local fixture certification.
Selected Meta Instagram API with Facebook Login (graph.facebook.com), requiring
professional Instagram account and authorized token. Meta's official Postman
collection documents media_type=REELS, container creation, FINISHED polling
and media_publish. Actual permissions/fields and delivery remain live test items.

Files: lib/distribution-instagram-execution.ts, server/services/distribution-instagram-transport.ts,
server/services/distribution-instagram-executor.ts, server/services/distribution-queue-store.ts,
scripts/test-distribution-instagram-execution.ts.
The immutable campaign binds the exact scheduled clip range, original video,
source fingerprint, account, caption, approved clip and JPEG cover checksums.
Temporary HTTPS asset paths are hash-bound; actual staged byte validation,
expiry, image conversion, and anonymous media hosting are NOT implemented
by this adapter. No permanent song audio or video storage is authorized.
The /listen profile route is indirect, not a clickable Reel-to-YouTube button.
It does not currently exist. Actual profile navigation and policy approval,
professional account ownership, publishing permissions, asset availability
and public accessibility must be certified by a future trusted coordinator.
No direct public Reel-to-YouTube link is claimed.

The ledger durably records container creation intent and ID, separate
publication intent and media ID, then commits sanitized provider evidence,
campaign receipt and job success atomically. Unknown POST outcomes require
manual review, never automatically create or publish again. Known container
and media IDs survive restart. Only FINISHED containers can be published.
No polling scheduler or live caller enabled. Credentials are never persisted
in the ledger. Legacy reconciliation cannot bypass provider readback.
A successful fixture publication does not authorize media deletion.

27 Instagram, 19 Facebook, 31 campaign, 20 queue, 29 platform planning and
34 zero-media fixture checks passed. Full TypeScript and git diff check passed.
Local configuration audit: Instagram not configured; dispatch disabled;
queue uninitialized; /listen and /distribution-media routes absent.
Analytics preservation guard failed on a changed protected YouTube Analytics
callback file outside this phase's edits. Do not revert concurrent work or
change the baseline without review. No external writes, actual Reels,
production media deletion, scheduler registration or deployment performed.
