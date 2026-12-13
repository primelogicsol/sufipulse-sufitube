# Phase 11-C: archive state and exact-master restoration

The archive state is independent of frozen Studio draft metadata. A sidecar
binds the exact four native master formats to draft ID, CMS release ID,
original YouTube ID, file names, byte sizes and SHA-256 hashes. The archive
directory is namespaced by draft ID and deterministic binding ID. Archive
creation is copy-only, non-overwriting and requires explicit maintenance
enablement. Archive status is derived from actual verified bytes, not a
manually assigned completed flag.

States: not_archived, local_and_archived, archived,
partial_eviction_recovery_required, recovery_required,
archive_configuration_required. The Admin inventory reports those states and
verified archive bytes. It validates the sidecar against the existing draft
and CMS identity before inspecting archived media. Missing or mismatched
archives cannot certify local deletion.

Restoration uses a verified temporary file and no-overwrite hard-link
publication, preserves the archive, restores missing files only, and is
idempotent. Conflicting local data is never overwritten. No production
deletion or archive has been performed. Fixture tests simulate local
eviction with fixture files only. An archive-maintenance lock protects these
new operations from each other, not legacy Studio writers or readers.
An offline coordinator with actual writer/reader quiescence is still needed.

No HTTP write endpoint, automatic eviction schedule, or permanent enablement.
No independent archive volume is configured or certified. The previous
eviction primitive remains offline and disabled; it is not called here.
Actual production archival and eviction, campaign closure and independent
archive-volume crash/recovery tests remain required. No change to CMS records
or frozen Studio rendering code. Other heavy derivative/intermediate
files remain outside this four-master workflow.
