# Phase 11-B: temporary Admin production storage

The Admin workspace is not the permanent public media archive. Keep active
production files until verified YouTube publication, independently verified
website publication, and a sealed distribution campaign with a complete
required slot list and verified remote receipts. Empty/expired/failed queues
do not constitute completion. Default proposed retention: 30 days after
campaign completion, not upload or file modification. The pure gate accepts
a configurable 1-365 day policy; the current read-only dashboard uses 30 days.

Scope is the current four registered master files of new SUAAE productions.
Original audio, artwork, synchronization, lyrics, metadata, publication and
statistical records remain protected. Older releases are excluded from the
new automated workflow. Other generated or intermediate files require their
own dependency-safe allowlists. No broad folder removal.

The admin inventory lists current canonical master files and logical byte
counts, and fails closed: every current release has zero eligible bytes.
The server exposes no deletion or archive mutation route. The internal
offline archive primitive copies only exact allowlisted media paths and
checks size and SHA-256, refuses overwrite of a mismatched copy, verifies
again before any eviction, requires a different volume for eviction and
journals intent and per-file completion. Restore uses verified bytes and
exclusive destination creation. The caller must be a trusted offline
maintenance coordinator, not a client or a self-asserted boolean proof.
The production coordinator, sealed campaign record, archive configuration,
independent volume recovery drill, durable journaling/crash reconciliation,
and complete renderer/reader quiescence certification are outstanding.
Eviction must not be enabled until those are certified. No real production
archive or eviction has been executed. In-place draft references would
require archived-state/restore integration before actual eviction.
The fixture test does not perform actual eviction on an independent volume.

Read-only admin: /admin/distribution-storage.
Real audit: five drafts; 16 registered masters; 2,363,729,420 logical bytes;
zero eligible. Two historical records excluded; three not confirmed public.
No external archive configured. 26 policy/archive checks passed.
