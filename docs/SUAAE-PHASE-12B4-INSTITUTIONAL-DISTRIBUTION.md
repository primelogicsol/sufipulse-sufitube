Phase 12-B4.4: central institutional metadata feeds, local only.
Three destinations: sufi_science_center, dr_kumar_foundation, interfaith_peace_bridge.
Structured themes and concepts generate suggestions only; acknowledgments and
descriptions do not trigger approval. Explicit include/not_applicable decisions
with reasons for all three destinations required. No inferred waivers.
Offline approval requires fresh official YouTube and public SufiPulse proof,
native source and matching completed upload binding. Writes disabled by default.
Metadata-only immutable record with checksum, approved summary and original
YouTube embed, original thumbnail reference and release link. No media copies.
Public feeds are server-to-server JSON GET endpoints:
  /api/public/institutional-feed/sufi_science_center
  /api/public/institutional-feed/dr_kumar_foundation
  /api/public/institutional-feed/interfaith_peace_bridge
Pagination 50 per page. Consumer must render text safely, fetch anonymously
from canonical SufiPulse origin server-side, handle missing/unavailable feed,
link canonical release and embed original video only. Public card disappears
if registry is no longer public or title/ID/artwork/slug mismatches.
Receiving site repos not located in inspected directories, not modified.
No receiving-site integration, rendering or delivery receipt verified.
No final scope disposition or cleanup authorization. Separate receiver
verification and editorial approval UI/activation remain outstanding.
23 institutional tests and 31 campaign tests passed. All 3 local feed routes
200, zero cards; invalid destination 404; admin unauthenticated 401.
101 CMS records inspected. Noor Ka Tarjuman has no exact structured theme
match; editorial review required. No fabricated recommendation recorded.
Git diff check passed. Full TS failed on duplicate info declaration and
string property errors in youtube-upload/route.ts (lines 232-245).
Existing analytics guard still fails on independently changed callback.
Neither existing file modified/reverted during this phase.
No actual publication, media deletion, deployment or configuration change.
Next: unified publishing coordinator, with live enablement blocked until
destination scope, receiver integration, authorization and build blockers clear.
