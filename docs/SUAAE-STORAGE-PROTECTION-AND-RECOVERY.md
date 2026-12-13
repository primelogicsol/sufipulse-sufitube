# SUAAE Phase 11: storage inventory and protection

Local-only. No real assets moved, deleted, regenerated or deployed.
The read-only inventory scans the configured draft root and sibling data
categories; does not follow links/junctions, and reports incomplete scans.
File sizes are logical bytes, not necessarily allocated disk blocks.

Everything is protected by default, including originals, all master formats,
artwork, lyric and timeline records, upload sessions, CMS, statistical history,
receipts, queues, audit logs, existing media-cache and shared-assets.

Only draft_<id>/distribution-assets/clips and /artwork are scoped derivative
roots. Completed derivatives (64 hex IDs), their receipts and unknown files
are protected. Final derivative eviction needs a verified source dependency
fingerprint, exact regeneration recipe, publication and queue reference
checks, durable receipt preservation, and certified writer/reader coordination.
These gates are not yet satisfied and completed eviction is not implemented.

Abandoned renderer partial directories (64 hex ID + UUID + .partial), older
than 48 hours and without any matching renderer lock, are only potential
quarantine candidates. Quarantine acquires the identical per-render lock,
rechecks age and path safety, rejects unexpected files, links, hard links,
and incomplete scans, records content hashes and an intent manifest, then
renames the directory on the same volume into protected recovery storage.
Quarantine is not disk reclamation. It preserves all bytes and records.
Restoration requires matching manifest hashes, no destination conflict,
and the same renderer lock. An interrupted operation needs review of the
manifest and both paths. Stale renderer locks are never forcibly removed.
Neither operation is exposed through HTTP or scheduled automatically.
Explicit SUFIPULSE_DISTRIBUTION_QUARANTINE_ENABLED=true is required.
No automatic irreversible deletion exists; eventual purge policy requires
separate review, backup and certification. Do not use on untrusted local
filesystems or multi-host/network shared storage.

Capacity warning at <=20% free or <=50 GB, critical at <=10% or <=20 GB.
Read-only admin dashboard /admin/distribution-storage and GET
/api/admin/distribution/storage. No notification scheduler installed.
A warning does not trigger deletion.

Actual read-only inventory 2026-12-12: five drafts, 240 files,
9,347,797,410 bytes; zero scoped cache entries and zero quarantine candidates.
Available disk space 164,381,765,632 of 999,058,042,880 bytes.
22 isolated storage checks passed after correcting a test fixture timestamp.
The analytics preservation guard is unchanged. No real cleanup action taken.
