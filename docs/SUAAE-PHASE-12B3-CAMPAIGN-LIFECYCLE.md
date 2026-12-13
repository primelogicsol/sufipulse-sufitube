# Phase 12-B3: immutable campaign lifecycle and publication receipts

Local only. Existing automatic write flags remain disabled. No publication,
scheduler registration, real queue creation, cleanup or deployment.

The baseline campaign has exactly four Shorts (days 0, 2, 5, 8), two Facebook
link cards (days 0 and 2) and one Instagram Reel (day 1). Each slot has a
two-day posting window. All four distinct valid Shorts ranges are required
for baseline sealing; incomplete manual plans block, rather than silently
reducing the expected publications. Expired slots remain in the manifest
and are never automatically sent late. The existing ten-day discovery
horizon and scan limit still apply; absence of a manifest is not completion.

The new worker requires verified public YouTube and website identity, a
verified clip plan, four verified native masters and a completed versioned
upload receipt with the matching production fingerprint. The queue stores
the immutable manifest and all seven jobs in one SQLite transaction, with
a manifest checksum, unique release and original video identities, and
stable destination/slot identities. A conflicting plan or missing sealed job
requires review; legacy jobs are not silently adopted.

Separate immutable provider receipt records bind each successful job to
its logical and actual account identities, original video and production
fingerprint, clip plan, expected YouTube destination, media checksum
(where relevant), remote ID, evidence hash and verification timestamp.
Provider verification, canonical account onboarding, exact prepared-media
binding, sanitized evidence persistence and live receipt rechecks must
be implemented by future trusted transports. No client proof or HTTP
write endpoint exists. A succeeded queue state alone is not a campaign
receipt. Missing, expired, failed, pending and ambiguous jobs block closure.
Baseline completion cannot authorize zero-media deletion. The five
requested existing destinations not covered by these slots are the Facebook
video archive group, WhatsApp group and three institutional websites.
Six uncreated social accounts are explicitly recorded separately. A final
scope/disposition mechanism and full receipt re-verification are still
required; no destinations are waived by this implementation.

The read-only Admin queue presents required/verified counts, per-slot
states, unresolved scope and blocked cleanup eligibility. The existing
SQLite API remains experimental and requires target VPS/runtime and
authenticated browser certification. No remote verification has actually
occurred. Fixture tests use synthetic provider receipts.

31 new campaign checks, 20 queue and 34 zero-media regression checks passed.
Local dry run: zero eligible releases; queue uninitialized, zero campaigns,
five protected drafts, zero eligible cleanup bytes. Both queue and cleanup
enablement flags false. Historical analytics preservation guard unchanged.
Next: 12-B4 transport execution and provider reconciliation certification,
subject to actual account authorization and permitted destination routes.
