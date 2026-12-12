# SufiPulse Hybrid Studio V1.0 — Stable Production Edition

> **Status:** Frozen Certified Production Baseline (`v1.0.0-hybrid-studio` • `SCRS v1.5`)  
> **Automated Certification Commands:** `npm run type-check`, `npm run verify:studio`, `npm run verify:studio:browser`  
> **Operations & Rollback Manual:** `docs/hybrid-studio-v1-operations-manual.md`  
> **Scope:** Protects subsystems `HS-01` through `HS-17` and Work Packages `WP01` through `WP10` across unattended multi-song production.

---

## 1. Protected Production Subsystems (`HS-01` – `HS-17`)

| ID | Protected Subsystem | Authoritative Implementation | Mandatory Invariant |
| :--- | :--- | :--- | :--- |
| **HS-01** | New release creation | `server/storage/pipeline-draft-storage.ts` | Sanitizes titles/slugs, initializes `storageRevision`, and provisions default Part A/B/C composition slots. |
| **HS-02** | Suno connection & audio ingestion | `server/integrations/suno-public-scraper.ts`, `upload-variant/route.ts` | Strips Suno rich-text escape artifacts (`\`) on ingestion and requires verified audio uploads before master assembly. |
| **HS-03** | Master WAV generation | `server/services/audio-splicer.ts`, `render-master/route.ts` | Generates `48 kHz / 16-bit` stereo Master WAV with recorded SHA-256 checksum and dynamic Part B duration binding. |
| **HS-04** | Canonical lyrics management | `server/services/lyric-parser.ts` | Separates literary manuscript (`canonicalLyrics.originalManuscriptText`) from performed vocal lines (`canonicalLyrics.text`). |
| **HS-05** | Vocal & word-level synchronization | `scripts/alignment/auto_align.py`, `lib/hybrid-studio-integrity.ts` | `validateDraftVocalSynchronization` requires **100% of vocal lines** to carry monotonic, in-bounds word timestamps tied to `masterAudio.sha256`. Partial sync is rejected. |
| **HS-06** | Four-language translation engine | `server/services/auto-translation-service.ts`, `scripts/alignment/auto_translate.py` | Offline CTranslate2 `NLLB-200` + Sufi lexicon hydrates Urdu Nastaliq, Roman Urdu, Devanagari, and English for every song with zero external API dependency. |
| **HS-07** | Manual translation approval & preservation | `auto-translation-service.ts`, `multilingual-pipeline.ts` | `source: 'manual'` entries in `draft.multilingualCache` and `.data/multilingual-lexicon-cache.json` are immutable against automated overwrites. |
| **HS-08** | Signature caption rendering (`SCRS v1.5`) | `server/services/progressive-caption-engine.ts` | Four complete poetic sentences displayed simultaneously (`Urdu Nastaliq` → `Roman Urdu` → `Devanagari` → `English`), zero word hiding/truncation, zero trailing punctuation, **universal single-line guarantee (`maxLinesPerTrack = 1`, `WrapStyle: 2`)**, and explicit minimum-readable-font floor flagging (`unreadableFitPhrases`). |
| **HS-09** | Landscape & portrait typography | `server/services/scrs-preflight.ts` | Real FFmpeg/`libass` pixel-measured bounding boxes enforce Nastaliq visual dominance, `>= 30px` Landscape / `>= 32px` Portrait Urdu-to-Roman clearance, per-track horizontal fit scaling, and `0` pixel collisions. |
| **HS-10** | Roman Urdu exclusive golden highlighting | `progressive-caption-engine.ts`, `ProgressiveCaptionPreview.tsx`, `subtitle-generator.ts` | Urdu Nastaliq, Devanagari, and English remain 100% static White (`#FFFFFF`); **only the currently sung Roman Urdu word** turns Golden (`#FFC83D` / ASS `&H003DC8FF&`) from verified timestamps, returning to White on advance and during `>= 80ms` vocal pauses. |
| **HS-11** | Three-part segment video composition & cache | `server/services/media-segment-cache.ts`, `server/services/video-renderer.ts` | Content-addressed global media cache (`.data/media-cache/`) pre-renders Part C (`608s` promo) once per orientation globally, pre-scales 4K Part B loops to 1080p, caches Part A & Part B segments, joins via lossless `-f concat -c copy` (`0.58s`), verifies transition seams, and retains full single-pass FFmpeg rendering as an automatic recovery fallback. |
| **HS-12** | Four-format production matrix & dependency DAG | `lib/hybrid-studio-integrity.ts`, `lib/hybrid-studio-dependencies.ts`, `hybrid-studio-disk-verifier.ts` | `evaluateMasterFormatReadiness` + `computeDraftDependencyFingerprints` enforce disk existence, SHA-256, resolution, duration, and **selective dependency invalidation** (e.g., caption/font edits never invalidate Clean Cinematic masters; Portrait font edits never invalidate Landscape Lyric). |
| **HS-13** | Live Production Intelligence telemetry | `server/services/production-telemetry.ts`, `production-runner.ts`, `app/admin/pipeline/[draftId]/page.tsx` | Persists live 10-stage operational telemetry (`overallPercent`, stage percentages & timestamps, elapsed/ETA, active encoder, FFmpeg FPS & frames, cache hits/misses, CPU/RAM utilization, worker heartbeat, retry count, and `.data/production-benchmarks.json`) across refreshes and restarts without blank-page reloads. |
| **HS-14** | Draft persistence, concurrency & recovery | `server/storage/pipeline-draft-storage.ts`, `part-a/b/c/part-b-preview` routes | Per-draft async queue + `.draft.write.lock` OS lock + monotonic `storageRevision` + `updateDraftAtomically` across all routes prevent concurrent overwrites. Dead-PID locks auto-reclaim and interrupted runs resume from the last valid checkpoint. |
| **HS-15** | Human approval & publishing handoff | `app/api/admin/pipeline/drafts/[draftId]/approve-final/route.ts` | Enforces full SHA-256, FFprobe stream/motion, 4-language VTT/SRT/ASS, and `READY` checks before transferring private editorial records to CMS Releases (supports non-destructive `dryRun: true` regression simulation). |
| **HS-16** | Responsive administrative interface | `app/components/layout/DashboardLayout.tsx`, `app/styles/dashboard-tokens.css` | `>=1920px` `260px` expanded; `1440–1919px` `240px` expanded; `1024–1439px` `64px` icon rail with tooltips; `<1024px` overlay drawer with hamburger trigger, `localStorage` persistence, `Ctrl+\` / `Escape` keyboard support, and zero child remounting. |
| **HS-17** | Hardware acceleration & regression certification | `server/services/hardware-encoder.ts`, `scripts/verify-hybrid-studio.ts`, `scripts/verify-hybrid-studio-browser.ts` | Benchmarks `CPU libx264`, `Intel QSV`, and `AMD AMF` with `SSIM >= 0.985` / `PSNR >= 42 dB` quality gates and automatic CPU fallback, backed by permanent CLI + Playwright browser regression suites. |

---

## 2. Mandatory Change Governance Gate

The V1.0 production engine is **FROZEN**. Any permitted defect fix or isolated branch enhancement affecting `HS-01` through `HS-17` MUST pass all three automated verification commands locally prior to integration:

```powershell
npm run type-check
npm run verify:studio
npm run verify:studio:browser
```
