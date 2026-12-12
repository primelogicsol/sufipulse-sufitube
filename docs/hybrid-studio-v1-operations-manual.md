# SufiPulse Hybrid Studio V1.0 — Producer Operations & Rollback Manual

> **Edition:** `SufiPulse Hybrid Studio V1.0 — Stable Production Edition`  
> **Git Release Tag:** `v1.0.0-hybrid-studio`  
> **Caption Engine Standard:** `SCRS v1.5` (Full-Sentence 4-Language Visibility • Single Line Per Language • Exclusive `#FFC83D` Roman Urdu Word-Level Vocal Sync)  
> **Freeze Status:** **FROZEN** — Zero routine developer intervention required for ordinary song production.

---

## 1. Standard Daily Producer Workflow (6 Steps)

1. **Create New Release**
   - Open `http://localhost:3006/admin/pipeline` and click **New Release**.
   - Enter the canonical song title and paste the complete literary poem or Suno lyrics.
2. **Import Suno Song / Authorized WAV**
   - Paste the Suno URL (or upload the authorized `.wav` / `.mp3` recording) and click **Fetch & Produce All Masters** (or **Re-render Master WAV** if assembling multiple audio takes).
3. **Automated Production Chain (`Produce All 4 Masters`)**
   - The server-owned production runner executes unattended in the background (safe to close or refresh the browser tab at any time):
     1. Lossless `48 kHz / 16-bit` stereo Master WAV generation + SHA-256 lock.
     2. Whisper vocal alignment + verified word-level timestamp reconciliation across 100% of sung lines.
     3. Four-language track hydration (`Urdu Nastaliq`, `Roman Urdu`, `Devanagari`, `English`) preserving any manually edited lines (`source: 'manual'`).
     4. `SCRS v1.5` single-line pixel-measured subtitle export (`VTT`, `SRT`, `ASS`) for `16:9 Landscape` and `9:16 Portrait`.
     5. Four 1080p H.264 / AAC `48 kHz` video masters assembled via content-addressed segment cache + lossless `-c copy` concatenation:
        - `16:9 Landscape Lyric Master` (`1920 × 1080`, burned 4-language `SCRS v1.5` captions)
        - `16:9 Landscape Clean Cinematic` (`1920 × 1080`, unburned clean canvas)
        - `9:16 Portrait Lyric Master` (`1080 × 1920`, burned 4-language `SCRS v1.5` mobile captions)
        - `9:16 Portrait Clean Cinematic` (`1080 × 1920`, unburned clean canvas)
4. **Review Generated Outputs**
   - Switch between all four language tabs (`Urdu (Nastaliq)`, `Roman Urdu`, `Hindi (Devanagari)`, `English`) to inspect or refine any line.
   - Scrub the interactive `SCRS v1.5` preview and rendered `Part D` 1080p video players.
   - If you refine an English translation or lyric phrase:
     - Click **Save Timestamps** / **Export Subtitles**, then click **Produce All 4 Masters (Smart Skip)**.
     - Only the affected Lyric Master(s) re-render; Clean Cinematic masters, Master WAV, vocal timestamps, Part A intro cache, and the 10-minute Part C promotional cache are reused automatically.
5. **Approve Release**
   - Tick the human review confirmation checkbox and click **Commit Approval Status** (`approve-final`), transferring the verified release record to private CMS Releases.
6. **Publish**
   - Execute final visibility unveiling from the approved release gate when ready for public release.

---

## 2. Architecture & Caching Reference (`WP01` – `WP08`)

| Directory / File | Purpose |
| :--- | :--- |
| `.data/media-cache/encoder-profile.json` | Certified workstation encoder benchmark profile (`SSIM >= 0.985`, `PSNR >= 42 dB`, concat verified). |
| `.data/media-cache/part-c/` | Global `10m08s` (`608s`) 19-scene Canva promotional segments pre-rendered once for Landscape (`1920×1080`) and once for Portrait (`1080×1920`), reused across **every song**. |
| `.data/media-cache/part-b-base/` | Pre-scaled `1080p` `30fps` CFR visual background loops (eliminating 4K H.264 decode & downscale overhead on every song). |
| `.data/media-cache/part-b/` | Content-addressed song body segments (reused instantaneously when only Part A thumbnail or Part C promo changes). |
| `.data/media-cache/part-a/` | Content-addressed 5-second thumbnail / animated video opener segments. |
| `.data/production-benchmarks.json` | Historical production throughput, FPS, cache hit/miss, and runtime ledger. |
| `.data/multilingual-lexicon-cache.json` | Persistent offline multilingual dictionary protecting `source: 'manual'` human translations. |

---

## 3. Certified Workstation Performance Benchmarks (`FAYAZ Workstation`)

Measured on `Intel Core i7-12700K` (20 threads, 14 reserved for encode / 6 reserved for OS & UI) + `AMD Radeon RX 580` + `Intel UHD Graphics 770` on full `15m37s` (`937s` = `5s Part A + 324s Part B + 608s Part C`) 1080p masters:

| Encoder Candidate | Throughput (`1080p` Burned `SCRS v1.5`) | SSIM vs CRF-16 | PSNR vs CRF-16 | Lossless Concat | Certification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CPU `libx264` (`veryfast` CRF 18, 14 threads)** | **208.0 FPS** (*up to 328.6 FPS clean*) | **0.996865** | **45.98 dB** | **PASS** | **Selected Primary** |
| **Intel Quick Sync (`h264_qsv` `fast` GQ 19)** | **164.0 FPS** | **0.997629** | **47.78 dB** | **PASS** | Approved Hardware |
| **CPU `libx264` (`fast` CRF 19, 14 threads)** | **147.9 FPS** | **0.997419** | **47.35 dB** | **PASS** | Approved Fallback |
| **AMD AMF (`h264_amf` `balanced` CQP 18/19)** | **89.0 FPS** | **0.998272** | **49.43 dB** | **PASS** | Approved Hardware |

| Production Scenario (`5.4 min` song + `10m08s` promo = `15m37s` × 4 masters) | V1.0 Target | Certified V1.0 Actual |
| :--- | :--- | :--- |
| Cold-cache initialization (including 2× `608s` global Part C encodes + 3 masters) | `< 30 min` | **`3 min 52 sec` (`232.3s`)** |
| Warm-cache new song (4× `1080p` video masters, reusing global Part C & Part B loop caches) | `< 20 min` | **`~2 min 40 sec` video (`~4.5 min` incl. Whisper alignment)** |
| Single `15m37s` Clean Cinematic master (warm cache) | — | **`30.2 sec` (`29.6s` encode @ `328.6 FPS` + `0.58s` concat)** |
| Caption-only correction (2 Lyric Masters updated, 0 Clean Master re-encodes) | `< 5 min` | **`~1 min 35 sec`** |
| Compatible final video assembly (e.g., Part A thumbnail swap with cached Part B + Part C) | `< 2 min` | **`< 3 sec` per master (`0.58s` lossless `-c copy`)** |

---

## 4. Recovery & Rollback Procedure

### A. Automatic Interrupted Production Recovery
- If the browser closes, power drops, or FFmpeg is stopped mid-production, simply reopen `/admin/pipeline/[draftId]` and click **Produce All 4 Masters (Smart Skip)**.
- Dead-PID lock files (`.production.lock`, `.auto-align.lock`, `.draft.write.lock`) auto-reclaim safely, and completed verified stages/masters are skipped (`Cache hit`) without re-encoding.

### B. Clearing Re-Creatable Media Segment Cache (Optional Disk Maintenance)
- `.data/media-cache/` stores content-addressed cached segments only (never canonical drafts, lyrics, timestamps, or master WAVs).
- If disk space ever needs reclaiming, deleting `.data/media-cache/` is 100% non-destructive; the next song production automatically rebuilds the global Part C and Part B caches.

### C. Source-Code & Data Rollback Checkpoint
1. **Git Rollback to Certified V1.0 Tag:**
   ```powershell
   git checkout v1.0.0-hybrid-studio
   ```
2. **Pre-Stabilization Data & Source Snapshot:**
   - Full pre-V1.0 draft JSON backups, SHA-256 asset manifest (`105` media files + `17` JSON registries), and source snapshot are archived at `.data/backups/pre-v1-stabilization/baseline-manifest.json`.

---

## 5. Permanent Development Freeze Policy

1. **No song-specific code modifications** in any pipeline service or caption renderer.
2. **No experimental changes** to the frozen V1.0 production engine during active song production cycles.
3. **No automatic dependency upgrades** (`package.json` / Python `.venv-align`) without passing the full regression suite.
4. **Isolated branching:** Any future post-V1.0 feature work must occur in a separate branch and pass all three mandatory certification gates locally before integration:
   ```powershell
   npm run type-check
   npm run verify:studio
   npm run verify:studio:browser
   ```
