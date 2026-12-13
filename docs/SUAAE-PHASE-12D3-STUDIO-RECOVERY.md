# SUAAE Phase 12-D3: Studio recovery and worker ownership
2026-12-12. Local implementation, not production deployment.

Added read-only per-draft assessment and administrator-confirmed retry through
GET/POST /api/admin/pipeline/drafts/[draftId]/recovery. Retry verifies the
current revision, authorized source/master SHA-256 and local worker state,
then delegates to the existing production route. No publication or deletion.
Studio Recovery panel provides plain-language diagnosis, stage and retry
control; approved/publishing, intentionally stopped, active/unknown workers,
missing master and missing lyrics are handled distinctly.

Production, alignment and master handoff now use token-owned filesystem locks
with an exclusive acquisition guard. Live PIDs do not expire by age. Dead
worker locks are reclaimed on acquisition; corrupt/unverifiable locks and
abandoned claim guards fail closed. Only the owning token releases a worker
lock. Cancel retains the worker lock until the owning runner exits and does
not stop another process's worker. This is single-filesystem protection,
not a distributed deployment guarantee or fencing of all legacy writers.

Tests passed: 16 planning/observation assertions, worker lock fixture suite,
6 real separate-process assertions (contention and dead-child recovery),
three isolated intake handoff fixtures, TypeScript, live HTTP unauthorized
401/admin assessment 200/protected retry 409 with revision preserved.
Read-only scan: four protected drafts and AMERICA production required;
none restarted. Full multi-song production/browser regression not rerun in
this phase. Existing earlier acceptance results are not recertification.

Remaining: persisted pre-download provider intent and partial import recovery,
automatic startup discovery/execution with bounded retries, crash-abandoned
claim guard operator workflow, process-tree/orphan encoder verification,
all legacy writer fencing, fresh live authorized Suno import, browser
verification of new recovery panel and successful retry with a new draft.
Recovery now requires an administrator click; no unattended scheduler enabled.
No change to provider permissions or publication/cleanup flags.
