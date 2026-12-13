# Phase 11-E: zero persistent song-specific audio and video

Effective policy for new SUAAE releases: after verified original YouTube
publication, verified public SufiPulse release, a sealed completed social
campaign, verified original Suno source, and durable metadata verification,
remove song-specific audio/video from processing storage. No independent
master archive is required. No mandatory post-distribution retention days.
This supersedes the earlier archive and 30-day policy; the old offline
archive utilities remain historical, are not called by the active API,
and must not be enabled for the new lifecycle.

Retain approved artwork, canonical lyrics, four-language translations and
subtitle cues, line/word timestamps, Suno source identity, original YouTube
identity, social receipts, settings, checksums, all statistical records and
audit history. Preserve shared templates/branding. Unknown or ambiguous
media, unsafe links and incomplete scans fail closed. A multimedia file
disguised as a thumbnail is flagged, not treated as a valid image.

The offline executor rechecks fresh trusted evidence, hashes exact
allowlisted files, persists and syncs intent and removal records, deletes
only exact files, and compares preserved records after execution.
No HTTP mutation route or scheduled production caller exists.
The independent maintenance lock coordinates only cleanup callers;
legacy Studio readers/writers require an actual offline coordinator.
Evidence collection, campaign closure, metadata preservation checks,
cross-draft/shared ownership, crash reconciliation, cleaned-state
integration, and VPS inventory/cleanup must be certified before enablement.
The executor must not be fed client-supplied attestations. A zero-media
state does not guarantee exact master recreation. Suno and YouTube are
external services, not lossless archival guarantees.

Admin GET storage inventory now uses the zero-media policy; earlier archive
requirements are absent from active dashboard. All actual releases report
zero eligible bytes. Scope excludes historical releases; no retroactive
cleanup has been authorized. Only temporary fixtures were deleted in tests.
No production media has been removed and no VPS accessed or deployed.

Actual inventory: 104 song media files, 9,212,792,154 bytes; two review
files, 126,399,619 bytes; 134 preserved files, 8,605,637 bytes.
One review file is an MP4 with a JPG extension (3,053,448 bytes).
One local Canva source requires ownership review. 34 zero-media tests passed.
