# SUAAE Phase 05: Verified selected-range rendering

Local implementation; no deployment or public distribution.

The internal renderer accurately seeks into a verified native master and
encodes only the requested Part B range. It retains the burned-in visual
composition without scale/crop, generated overlays or subtitle rewriting.
Output H.264/AAC MP4, yuv420p, faststart, exact native resolution. It checks
duration within 120ms, decodes the complete output, hashes the source before
and after rendering and records output SHA-256.

Cache keys include render profile, release/source binding, native master
identity and selected range. Exclusive lock files prevent concurrent writes
to the same key. Temporary directories are renamed only after verification.
Corrupt cache entries and abandoned locks fail closed; automated recovery
and retention are not yet implemented. No unverified media is served.

The production administrator POST endpoint is disabled unless
SUFIPULSE_DISTRIBUTION_RENDER_ENABLED=true. Even then it requires live YouTube
and CMS proof, current saved plan, an eligible native master and a completed
genuine upload session with matching distributionSourceFingerprint.
The existing upload route does not yet produce that receipt: capture it
before the genuine upload starts, verify the uploaded revision, and never
backfill historical proof from current files. Do not enable production until
this integration and public website verification are certified.

No routine manual render button is intended: a later durable worker will
invoke this service using automatic recommendations or saved editorial
overrides. This phase does not install that worker, publish, attach destination
links, serve clip previews, or create responsive thumbnails.

Tests: scripts/test-distribution-range-renderer.ts uses isolated synthetic
native portrait and landscape sources. Actual-song audit extracted a
14.54s portrait range from Noor Ka Tarjuman in a temporary directory;
full decode passed, sampled SSIM 0.996943, temporary output removed.
No original production data modified.
