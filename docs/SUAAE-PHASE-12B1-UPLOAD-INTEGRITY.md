# Phase 12-B1: genuine upload source binding
Local changes only. No real upload or deployment.
New uploads require four verified native masters, verified audio, artwork and
cinematic source, and a captured distribution source fingerprint. The landscape
master is bound to its SHA-256 and an ordered 8 MiB block checksum manifest.
The exact bytes sent are checked against that manifest, including resumed
suffixes of partially committed blocks. Remote offsets cannot exceed the
persisted attempted-byte boundary or move backward. Unverified remote completion
is not accepted. Session URL restricted to canonical HTTPS Google upload route.
A per-draft upload lock and initialization intent prevent overlapping upload
requests and blind new starts after an ambiguous initialization failure.
Session receipt writes are file-synced before rename. Interrupted local
reconciliation still requires review; no automatic stale-lock removal.
The render and artwork services require a completed versioned receipt, matching
video ID, full byte coverage, master SHA and current production fingerprint.
Historical completed uploads remain readable and unbound; in-progress legacy
sessions cannot silently be upgraded or resumed under the new integrity rules.
Existing caption workflow is preserved. No historical proof synthesized.
Current Noor Ka Tarjuman still fails preflight due to legacy landscape lyric
master dependency proof missing; do not reconstruct render evidence retroactively.
26 isolated integrity checks passed. Live Google resumable transport,
authenticated route end-to-end, crash/reconciliation and concurrent legacy
Studio writer tests remain outstanding. The per-upload lock does not lock
other Studio editing routes. No actual production video or metadata changed.
