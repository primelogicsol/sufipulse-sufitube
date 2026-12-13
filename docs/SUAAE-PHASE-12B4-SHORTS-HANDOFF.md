Phase 12-B4.3: read-only assisted Shorts verification, not automatic publishing.
Official references checked 2026-12-12:
https://support.google.com/youtube/answer/14075157
https://developers.google.com/youtube/data/reference/rest/v3/videos
https://developers.google.com/youtube/data/reference/rest/v3/videos/insert
https://developers.google.com/youtube/data/reference/rest/v3/videos/update
The documented Data API lacks a Related Video field. Studio setting requires
advanced feature access. No undocumented Studio API or automated UI mutation.
Keep original automatic upload block; no policy weakening, no new upload caller.
Added read-only sealed slot lookup, current source/website/upload binding check,
candidate owner-authorized metadata inspection, and queue UI handoff. A candidate
metadata match does not prove actual uploaded bytes, Shorts classification or
the native Related Video setting. No campaign receipt or cleanup authorization
is created. Operator may use Studio to link and verify the original video,
but trusted native link evidence and explicit assisted publication approval
remain outstanding. The manual handoff does not itself upload or record closure.
Four baseline Shorts stay scheduled day 0/2/5/8; future/expired slots displayed.
20 new tests and 31 campaign tests passed. Admin unauthenticated GET returned
401. Diff check passed. Actual queue uninitialized; zero candidates, campaigns,
cleanup eligible bytes; queue and cleanup flags false. CMS now reads 101
records, concurrent change outside this phase; do not revert.
Existing analytics guard still fails at the independently modified callback.
No production changes, publication, cleanup, scheduler or deployment.
