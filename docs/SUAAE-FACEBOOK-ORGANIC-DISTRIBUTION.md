# Phase 07: Facebook organic capability planning

Local implementation, no external sends. Official Meta reference:
https://developers.facebook.com/docs/graph-api/reference/page/feed/
https://developers.facebook.com/docs/graph-api/reference/page/videos/
https://developers.facebook.com/docs/marketing-api/reference/ad-creative-video-data/

Page link posts have a documented call_to_action field, including WATCH_MORE.
The Page videos edge documents description but not an organic external
destination card. Do not add invented parameters or advertise a link post as
native video playback. Native video with description URL requires explicit
fallback approval; actual clickability must be certified. Paid ads disabled.

The read-only account probe validates configured Page identity but does not
certify content creation permissions. No credentials found in the examined
local env files. Required server configuration: META_PAGE_ID, META_ACCESS_TOKEN,
META_GRAPH_API_VERSION (supported version chosen during onboarding). Never log
tokens. Meta Page CREATE_CONTENT rights and permissions pages_manage_posts,
pages_read_engagement, pages_show_list must be verified.

A durable idempotent dispatch worker and actual account-level publication
certification remain required. No POST to Meta is implemented by this phase.
The legacy dispatcher remains disabled. A canonical release must have genuine
YouTube and website publication proof before planning.

Phase 06 follow-up: cover profile v3 renders the English pipe separator as
a line break on native covers. Range profile v2 explicitly records introSeconds:0
and validates it on cache reads. The cover copy entry remains required when
source artwork is flattened and has no authoritative structured headlines.
No production master altered.
