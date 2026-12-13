# Phase 09: persistent scheduling and recovery

Local-only. Node 24 built-in SQLite on a local disk with WAL, FULL synchronous,
busy timeout and atomic BEGIN IMMEDIATE transactions. No dependency upgrade.
The bundled runtime API is experimental; production runtime/build and backup
certification remain required. Do not place this SQLite database on network
storage or use it as a distributed multi-host queue.

The default campaign has four Shorts (days 0, 2, 5, 8; <=60 seconds), two
Facebook link cards (days 0 and 2) and an Instagram Reel (day 1).
Only existing accounts are represented, using logical account keys that
do not grant access. All seven slots are blocked initially; no publisher
or authorization operation is exposed through the HTTP endpoints.
Two-day expiry window per slot; no historical catch-up or 90s default.
One-hour minimum same-account pacing, stronger policy may be needed later.
Persistent slot key is original YouTube ID/platform/logical account/slot.
Changed pending plans block rather than create duplicate posts.

Preparation claims use fenced leases and max five attempts with exponential
backoff. A remote request intent is committed BEFORE network submission.
An expired sending lease or unverified result enters reconciliation; never
auto-retry a potentially successful POST. Verified receipt can close a job.
Actual server-authenticated transport evidence, canonical account-ID binding,
source/publication recheck, staging and reconciliation adapters are future work.
No transport can send now. Never call authorize/beginSend/finishSend from an
untrusted client or with invented evidence. A future worker must recheck
current policy/source on every send; expired or edited plans must not be sent.

Admin read-only page /admin/distribution-queue and GET API
/api/admin/distribution/queue. No initialization on status read.
POST /api/internal/distribution-queue uses existing worker secret (>=32 chars).
Dry-run by default. Explicit apply=true plus SUFIPULSE_DISTRIBUTION_QUEUE_ENABLED
=true can persist blocked jobs only and perform expired-lease recovery.
scripts/distribution-queue-tick.mjs is one invocation, not installed as a
scheduled task. No credentials requested. Discovery scans at most 20 eligible
releases per tick and reports scan limit; pagination/fairness and scheduler
installation remain certification items. A two-day expiration policy is a
conservative default, not a final editorial mandate.

Tests: isolated SQLite fixture with two connections and restart recovery.
No production queue DB created by the dry-run. Existing Studio unchanged.