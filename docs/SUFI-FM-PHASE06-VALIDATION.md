# Sufi FM Phase 06 local validation

Recorded 2026-12-14T01:50:32.972Z. Scope: local Windows development server and isolated synthetic audio fixtures; no external or regulatory certification.

Repeatable command: node scripts/verify-sufi-fm-playout.cjs

## Evidence
- Synthetic playout checks: 14/14 passed. Two four-second generated tones, 7,991 ms wall time, 128,312 output bytes.
- FFprobe confirmed MP3, 44,100 Hz, two channels, 128,000 bits/s. FFmpeg decoded concatenated stream.
- Synthetic integrated loudness -22.1 LUFS, synthetic true peak -20.5 dBFS. These are fixture measurements, not a music loudness target or mastering certification.
- Observed interruption times: emergency stop 924 ms, account authorization withdrawal 819 ms, rights revocation 1,013 ms. Account withdrawal was simulated in the isolated service harness.
- HTTP checks: admin control GET/POST and private stream GET returned 401 without authentication; public FM stream returned 404.
- Public readiness page: 1440px and 390px, HTTP 200, ten milestones, five validation-pending, no horizontal overflow or page exceptions.

## Launch blockers
- No linked private audio registry, saved programme registry, or armed broadcast control registry was present in the local default data directory at audit start.
- Genuine music permissions and source delivery, authenticated browser workflows, recording and multilingual audio verification, actual physical studio facilities, source fault recovery, 24-hour endurance, production networking, concurrency and territory enforcement remain unverified.
- Private rehearsal is single-listener per server process, ten-minute bounded, worldwide-cleared audio only. It is not a 24/7 audience distribution service.
- No automatic public launch, paid infrastructure, permanent MP3 storage or legal certification.

## Closure rule
Do not represent operational milestones as verified without actual source, environment and test evidence. Complete production streaming architecture and operational qualification before public broadcast authorization.
