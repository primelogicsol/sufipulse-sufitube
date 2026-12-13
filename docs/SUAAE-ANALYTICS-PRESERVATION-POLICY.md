# SUAAE statistical preservation policy

URIE extends SufiPulse analytics. No deletion or replacement of legacy source
records, verified analytics, geography or Studio imports, demographic data,
watch time, CTR, impressions, likes, subscriber statistics, discovery,
traffic-source reporting, or modeled Global Reach indices is authorized.
Do not use modeled indices as verified consumption or combine incompatible
metrics. Preserve existing API contracts and administrator navigation.

Global Views & Plays is a distinct verified media-consumption aggregate.
The original CMS YouTube count remains in the release object and is separately
labeled in the detail overview where the release is eligible for public
analytics. It is a CMS snapshot, not guaranteed current. Neither it nor
referral counts are added again to the URIE total.

Read-only baseline guard: node scripts/test-analytics-preservation.cjs
The script compares protected files against immutable Git commit
67f655a5085360f968efad77899d7b79a22585b4, and checks coexistence of existing
and new render surfaces. It is a regression gate, not an OS-level write lock.
Any intentional future changes to protected files require explicit review
and updating the baseline policy after certification. No data reset or
legacy mutable test is executed as part of this guard.