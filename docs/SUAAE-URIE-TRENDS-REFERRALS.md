# Phase 10-B: statistical history, growth and referrals

The first genuine local snapshot from 2026-12-12 was preserved in
.data/release-intelligence/history/2026-12-12.json. Subsequent refreshes
replace the current lifetime snapshot, without rewriting the first observation
of the UTC day. The archive uses the existing exclusive refresh lock and
atomic file replacement. No historical values are synthesized. Reads use the
40 most recent daily archives; retention cleanup is deferred.

Daily, 7-day, and 30-day calculations compare identical remote asset sets and
metric sources at both endpoints, with a +/-3-hour matching tolerance.
The actual observed timestamps and coverage are reported. Signed changes are
net counter changes, not exact period playbacks. Negative corrections are
retained in the aggregate, but excluded from positive-growth rankings.
Snapshots older than 24 hours are stale, and older than seven days expired.
No growth ranking without comparable observations. Public homepage shows
freshness warning; administrative dashboard shows trend windows and rankings.

Administrator-only GET /api/admin/release-intelligence/referrals?videoId=...
reads official YouTube Analytics for a registered, verified public video.
The requested 30-day period ends three days before collection to allow
for provider delay; actual reporting coverage can still be incomplete.
SHORTS_CONTENT_LINKS, EXT_URL and SHORTS remain distinct; missing source
rows are null. Referral views are already included in YouTube consumption.
External sources are not specifically Facebook or Instagram and are not
a click-to-view conversion rate. No additional views are added.

The new scripts/release-intelligence-local-tick.ts loads existing local
environment, defaults to dry-run, refuses writes unless the environment flag
is enabled, and skips collection if the last snapshot is under 22 hours old.
Run with the existing server TS runner:
node --conditions react-server scripts/run-server-ts.cjs scripts/release-intelligence-local-tick.ts
The existing internal API tick remains available for deployed environments.
A recurring scheduler must be configured and certified separately; none has
been installed and no permanent environment flags were changed.

Verified 24 new trend/referral checks plus 22 core regression checks;
actual YouTube refresh 121550 views across 97 of 98 eligible registered
releases, zero conflicts, CMS unchanged. Live Gardish traffic report returned
four source rows but no reported Shorts related-video, external or Shorts-feed
row. These metrics remain unavailable, not zero. No production changes.