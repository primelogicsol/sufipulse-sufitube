# SUAAE Phase 08: multi-platform planning and receipts

Local implementation; no accounts connected, no live sends, no account
registry or affiliated website integration in this phase. The user deferred
the nine supplied destinations and their onboarding. No new account creation.

## Permanent rules
Verified public canonical YouTube song and CMS publication first. No historical
backfill. Use only verified native lyric clips with introSeconds=0, correct
orientation, checksum and canonical video binding. No paid advertising or
unapproved charges. A public URL, account ID, or configured token is not
authorization. No automatic downgrade to a description or indirect profile route.

## Implemented
- lib/distribution-platform-plan.ts: platform-specific request planning;
  Telegram sendVideo inline button, Pinterest media registration and final
  create Pin request after succeeded media proof, Instagram Reels container
  request conditional on verified permanent profile route and explicit policy.
- Telegram and Pinterest response validators reject incorrect account or
  destination; remote response must come from authenticated transport.
- server/services/distribution-platform-capabilities.ts: configuration
  presence only, never claims authorization.
- administrator-only GET /api/admin/distribution/platform-capabilities:
  read-only status, no tokens or account secrets.
- scripts/test-distribution-platform-plan.ts: 29 isolated tests.

The Pinterest/Instagram public asset URLs are reserved for a future verified
short-lived delivery endpoint, not live routes. The actual worker must derive
all account, media and publication proofs server-side from trusted receipts.
Never accept client-submitted verified=true flags. Account ID checks are not
ownership checks. A Telegram custom thumbnail is not yet attached.

YouTube Shorts: official upload API exists, but assigning the Related Video
link through an authorized unattended API is not established. No upload or
private staging until certified. Legacy Studio Shorts route stays blocked.
Instagram: ordinary Reel profile link is indirect; only an explicitly approved
fallback with verified profile and song landing page may be used.
TikTok: private utility app and per-post consent restrictions; disabled.
Facebook/WhatsApp groups, institutional sites, Threads, LinkedIn and X:
deferred pending onboarding/research.

## Before enabling
1. Genuine YouTube upload receipt must bind the approved source revision.
2. Verify actual public website playback and CMS persistence.
3. Implement persistent queue and staged remote IDs, replay/reconciliation
   before retrying ambiguous results, and fail closed on duplicate risk.
4. Authorize each account, verify ownership and actual API permissions.
5. Implement the real authenticated network transports and temporary media
   delivery, then controlled account-level certification and visual checks.
6. Enable only supported direct routes (or explicitly approved alternatives).
7. No paid requests or uncontrolled repeated sends.

References:
https://core.telegram.org/bots/api#sendvideo
https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/
https://developers.facebook.com/documentation/instagram-platform/content-publishing
https://support.google.com/youtube/answer/14075157
https://developers.google.com/youtube/data/reference/rest/v3/videos
https://developers.tiktok.com/docs/en/content-sharing-guidelines
