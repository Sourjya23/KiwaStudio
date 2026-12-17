# Kiwa — Zero-API Open-Source ML Clipping Engine & Editorial Arcade Studio

Kiwa pairs the **end-to-end Neo-Brutalist Warm-Paper Editorial Arcade UI/UX of `ported2browser.org`**—sticky header with instant search/ingest, fixed ivory directory sidebar with color-stamped groups, crisp ink-outlined offset-shadow cards, horizontal shelves, and editorial split layouts—with the creator workflow of **OpusClip (`opus.pro`)** and a **zero-API, open-source ML Attention Funnel** for live gaming streams (Twitch, Kick, YouTube; initial R&D focus: GTA VI). A hybrid headless Python Worker + React Browser Workstation monitors streams across Cold, Warm, and Hot tiers at **$0 runtime API cost** and trains an owned LightGBM/ONNX scorer from every operator review.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> **Visual & UX Override Applied**: Per your latest instruction, the entire frontend UI/UX now adopts the verified design system, layout geometry, color palette, typography, and tactile interactions of **`https://ported2browser.org/`** end to end (superseding the earlier dark broadcast control room palette). All zero-API open-source ML architecture decisions, OpusClip workflow mechanics, and confirmed Q1–Q5 choices remain fully preserved.

### Verified `ported2browser.org` UI/UX System *(Inspected Live, 22 Nov 2026)*

- **Signature Aesthetic**: Neo-Brutalist Warm-Paper Editorial Arcade — archival warm off-white paper (`#F1F0EA`), crisp ivory sidebar (`#FBFAF5`), pure white card interiors (`#FFFFFF`), stark `2px–3px solid #0F0F14` carbon-ink borders, hard offset drop shadows (`2px 2px 0`, `3px 3px 0`, `4px 4px 0 #0F0F14`), sharp geometric corners (`0px` on cards, stamps, buttons), tactile hover lift (`translate(-2px, -2px)` + deeper shadow) and click press-in (`translate(2px, 2px)` + shadow collapse), subtle halftone dot backdrops, and punchy color-coded section stamps.
- **Exact Palette Tokens**:
  - Canvas & Surfaces: `--paper: #F1F0EA`, Sidebar `#FBFAF5`, Cards `#FFFFFF`, Input well `#FFFEFA`, `--ink: #0F0F14`, `--muted: #55555E`, `--line: #D4D2C7`.
  - Structural Accents: `--yellow: #F8DB52` (primary CTA, active nav item, brand badge, highlight underline, search submit), `--green: #70D59B` (Funnel Tiers stamp, Good/Viral approval, Cold/nominal state), `--blue: #69C9ED` (Platforms stamp, Warm Audio tier), `--purple: #B69BFA` (Signal Triggers stamp, brand accent, Studio tools), `--pink: #F6A5D2` (Review/Favorites stamp, Active Learning queue), `--red: #FF6654` (Hot Recording / Bad verdict / risk warnings).
  - *Video Viewport Contrast Rule*: Embedded live streams and the Clip Studio preview canvas sit inside stark `#0F0F14` ink monitor frames so high-motion gameplay and karaoke captions retain crisp visual contrast against the warm-paper workspace.
- **Exact Typography (`2+1` Rule)**:
  - *Display, Brand & Section Stamps*: `Archivo Black` (tight `-0.7px` to `-1px` tracking).
  - *UI Body & Card Headlines*: `DM Sans` (clean readable body) paired with bold `Archivo` for compact card titles.
  - *Counters, Scores (0–99), Timestamps & Telemetry*: `JetBrains Mono` (`tabular-nums`).

### Locked Brief Constraints, OpusClip R&D & Confirmed Q1–Q5 Decisions

- **Locked — Zero Runtime AI/LLM APIs**: Gemini and all paid/quota-limited LLM APIs are completely removed from runtime. All intelligence uses local open-source models + our own trained LightGBM/ONNX scorer. (Gemini/Antigravity are build-time coding tools only.)
- **OpusClip (`opus.pro`) Operations Parity at $0**: Adopts Quick-Ingest + Moment Prompt bar (compiled to local dictionaries + YAMNet + `open_clip`, not paid LLMs), **0–99 Virality Score** broken down into **Hook / Hype / Action / Trend**, reusable **Brand Templates**, **Transcript + Timeline Dual Editor** with draggable/resizable karaoke captions, **9:16 Split-Cam Auto-Reframe** (using saved Facecam ROI), **NLE XML/SRT export**, and a local **Post Staging Queue**—without OpusClip's 1-credit-per-source-minute billing.
- **Confirmed Q1–Q5**: Free official platform APIs allowed for clip metadata/cold-start labels (Twitch Helix, YouTube Data) alongside keyless chat/HLS; Hybrid **Local PC + Free Cloud VM** (Oracle Always Free ARM for 24/7 Cold/Warm + Local PC Docker for Hot/Verification); **Local CPU (`int8` models) + Free Colab/Kaggle GPUs** for training; **Facebook deferred past MVP** (focus Twitch, Kick, YouTube); **In-house Clip Studio built now**, OpenCut/Mediabunny evaluated formally in Phase 0 WP7.

---

## 1. Overview & Core Concept

- **What It Does**: Kiwa turns a curated arcade-directory interface into a high-velocity, zero-cost live stream clipping workstation. Operators browse and filter live Twitch, Kick, and YouTube channels like a tactile catalog, open any channel straight into an active monitoring stage with real browser 4K/VOD capture and 8-signal ML scoring, triage auto-clipped moments on a neo-brutalist card grid graded `0–99`, polish 9:16 Split-Cam shorts in a transcript-and-timeline editor with saved Brand Templates, and track Phase 0 feasibility benchmarks & infrastructure costs in an editorial documentation view.
- **Target Audience / Persona**: Independent short-form clip operators (GTA VI Shorts/Reels/X channels) and solo R&D engineers building an owned, self-hosted ML clipping stack on a $0 runtime budget.
- **Key Value**: Combines the unmistakable clarity, tactile speed, and zero-friction browsability of `ported2browser.org` with OpusClip-grade studio workflows and a $0 open-source Attention Funnel engine.

---

## 2. User Experience & Visual Design *(End-to-End `ported2browser.org` Architecture)*

### Persistent Portal Shell (Mirrors `ported2browser.org` Geometry)

1. **Sticky Top Header (`76px` height, `#F1F0EA` bg, `2px solid #0F0F14` bottom border)**
   - **Left Brand Lockup (`224px` aligned to sidebar)**: `42×42` yellow ink-bordered icon square (`#F8DB52`, `2px solid #0F0F14`, `2px 2px 0 #0F0F14` shadow) with geometric clipping-frame SVG mark + stacked `Archivo Black` wordmark (`KIWA` with `#B69BFA` purple accent block + `.LAB` micro suffix).
   - **Center Quick-Search & Stream Ingest Bar**: `#FFFEFA` crisp input box (`max-width: 550px`, `1.5px solid #0F0F14`) with a `#F8DB52` yellow square submit arrow button—search streams/clips live OR paste a Twitch/Kick/YouTube URL right into the bar to jump straight into monitoring/ingest.
   - **Clean Top Nav**: 4 concise single-line text links (`Monitor`, `Review Queue`, `Clip Studio`, `Ops & R&D`) with a stark `3px solid #0F0F14` active bottom rule.
   - **Single Primary Action**: Offset-shadow `#F8DB52` yellow button (`+ Add Stream`, `2px solid #0F0F14`, `3px 3px 0 #0F0F14`, tactile hover lift & press-in).

2. **Fixed Left Directory Sidebar (`224px` wide on desktop, slide-over drawer on mobile; `#FBFAF5` bg, `2px solid #0F0F14` right border)**
   - **Top Primary Nav**: `Live Monitor`, `Review Queue`, `Clip Studio`, `Post Queue`, `Ops & R&D` — active item highlights in `#F8DB52` yellow with `2px solid #0F0F14`, `3px 3px 0 #0F0F14` shadow, and a crisp `#FFFFFF` `JetBrains Mono` counter square on the right; hovering any item snaps to `#FFFFFF` with `2px 2px 0 #0F0F14`.
   - **Color-Stamped Directory Groups** (`border-top: 2px solid #0F0F14`, inline `JetBrains Mono` uppercase label stamp with `1.5px solid #0F0F14` & `2px 2px 0` shadow):
     - **`FUNNEL TIERS`** (`#70D59B` green stamp): `All Channels`, `Hot · Video Buffer`, `Warm · Audio`, `Cold · Chat Only` (with live counts).
     - **`PLATFORMS`** (`#69C9ED` blue stamp): `Twitch`, `Kick`, `YouTube` (with channel/clip counts).
     - **`SIGNAL TRIGGERS`** (`#B69BFA` purple stamp): `Chat Velocity`, `Audio Burst`, `Facecam Shock`, `Gameplay Action`, `Cross-Streamer`.
     - **`TRIAGE & STUDIO`** (`#F6A5D2` pink stamp): `Active Learning`, `Viral Good`, `Brand Templates`, `48h Expiring`.
   - **Sidebar Footer**: Quiet single-line zine sign-off (`Zero APIs. Open-source ML.`).

### Key Workspace Views (Inside Main `#F1F0EA` Paper Canvas)

1. **Live Monitor & Stream Directory (`Monitor`)**
   - **Top Quick-Filter Bar**: Interactive offset-bordered filter buttons matching `ported2browser.org`'s `.portal-quick-pills` (sharp `2px solid #0F0F14`, colored accent left/hover cue, mono count) for instant filtering by `All Channels`, `Hot Tier`, `Warm Tier`, `Twitch`, `Kick`, `YouTube`, plus a Moment Prompt filter input (`"GTA VI chase, explosion, scream, clip it"`).
   - **Featured Active Broadcast Stage** (above the directory shelves, framed in `#FFFFFF` with `3px solid #0F0F14` & `4px 4px 0 #0F0F14` shadow):
     - *Left (`60%`)*: Stark `#0F0F14` video monitor supporting **Live Platform Embed**, **Native 4K Tab/Window Capture (`getDisplayMedia`)**, and **Local Gameplay/VOD Ingest**, plus a live **Facecam ROI Drawer** (draw once per streamer) and optional **Live Voice Captions** overlay.
     - *Right (`40%`)*: Tactile **0–99 Virality Score** readout with 4-pillar meter (**Hook · Hype · Action · Trend**), real-time Canvas sparkline (Web Audio RMS/dB, F0 pitch, silence-to-burst, optical flow motion, multi-scale `5s / 15s / 60s` EWMA z-score + `5–20s` chat-lag alignment), Worker WebSocket status (`ws://localhost:8000` or Standalone Browser R&D mode), deterministic signal stress-test controls, and a bold `#F8DB52` **Capture Clip (≤120s)** button.
   - **Cross-Streamer Event Alert Strip**: Crisp `#F8DB52` or `#FF6654` ink-bordered sync banner that appears automatically whenever 2+ monitored channels spike within 30 seconds on an overlapping topic/event.
   - **Channel Shelves & Grid**: `ported2browser.org`-style **Section Stamps** (`HOT & WARM CHANNELS`, `COLD WATCHLIST`) with horizontal scrollable rail & responsive card grid (`3px solid #0F0F14`, `4px 4px 0 #0F0F14`). Each channel card shows its visual thumbnail/halftone cover, top-left tier corner tag (`HOT` / `WARM` / `COLD`), bold `Archivo` streamer title, and clean unboxed `JetBrains Mono` meta line (`Twitch · GTA VI · 18.4K avg`). Clicking any card activates it in the Broadcast Stage immediately.

2. **Ranked Clip Feed & Active-Learning Queue (`Review Queue`)**
   - **Stamped Header & Triage Controls**: Bold `#0F0F14` / `#F6A5D2` Section Stamp (`CLIP REVIEW QUEUE`) with live count box + interactive sort controls (`Highest 0–99 Score`, `Active Learning · Uncertain First`, `Event Clusters · Top-K`, `Newest`) and verdict filters (`All`, `Unreviewed`, `Viral Good`, `Bad`).
   - **Neo-Brutalist Clip Card Grid** (exact `ported2browser.org` `.game-card` visual rhythm: `3px solid #0F0F14`, `4px 4px 0 #0F0F14`, tactile hover lift `-2px,-2px` -> `6px 6px 0`, `#FFFFFF` body):
     - Cover thumbnail (`aspect-ratio: 16/9` or `3/4` toggle) with corner `0–99` Virality Score stamp (green `#70D59B` ≥ 80, yellow `#F8DB52` 55–79, pink `#F6A5D2` uncertain), top-right bookmark/save toggle (turns `#F6A5D2` when pinned), and bottom-left duration + source resolution tag (`38s · 4K`).
     - Card body: bold clip title, clean unboxed `JetBrains Mono` metadata (`Twitch · KaiCenat · 48h TTL`), compact 4-pillar score bar (`Hook / Hype / Action / Trend`) + top triggering signal attributions across the 8 ML feature families, linked **Alternate Angles** trigger if clustered across streamers, and tactile offset action buttons (**Good**, **Bad**, **Edit in Studio**).
   - **Closed-Loop Model & Dataset Strip**: Clean ink-bordered panel allowing operators to log post-publish metrics (`Views`, `Likes`, `Shares`) & streamer credit status, click **Train Baseline Scorer** (runs real in-browser L2 logistic regression on labeled feature vectors with chronological time-split **PR-AUC** and **Precision@K** diagnostics), and **Export Dataset (JSONL / CSV)** for offline `DuckDB + LightGBM → ONNX`.

3. **Opus-Grade Transcript + Timeline Clip Studio (`Clip Studio`)**
   - Built on the `#F1F0EA` paper canvas with crisp `3px solid #0F0F14` `#FFFFFF` work panes (`4px 4px 0 #0F0F14` shadow):
     - **Left Pane — Transcript-Driven Word Editor**: Word-level timed cues (`faster-whisper`/`stable-ts` JSON/SRT import + captured live Web Speech cues). Active word highlights in `#F8DB52` yellow; click any word to seek playback; edit text inline; toggle **Skip Fillers / Dead Air** to tighten clip pacing automatically.
     - **Center Pane — Stark Ink Video Stage**: Auto-Reframe layout switcher (**9:16 Split-Cam** combining saved Facecam ROI on top + gameplay below, **9:16 Vertical**, **1:1 Square**, **16:9 Source**) with live **karaoke animated captions** directly **draggable and resizable** via corner handles on the canvas.
     - **Right Pane — Brand Templates & Filters**: Create, save, and 1-click apply unlimited local **Brand Templates** (font family, size, text color, active-word highlight color, stroke outline, backdrop opacity, layout preset, filter preset, streamer credit overlay) + fine video controls (brightness, contrast, saturation, vignette, playback speed).
     - **Bottom Trim & Multi-Export Rail**: Ink-bordered `<= 120s` trim scrubber with onset/peak markers and four tactile offset-shadow export buttons:
       1. **Download Video (WebM)** — zero-cost in-browser Canvas + MediaRecorder render.
       2. **Worker `ffmpeg` + `.ass` Bundle** — lossless native-4K `libass` subtitle script.
       3. **NLE Export (`.xml` + `.srt`)** — Premiere Pro / DaVinci Resolve timeline + captions.
       4. **Stage to Post Queue** — queues YT Shorts / IG Reels / X metadata + streamer credit attribution into the local **Post Queue** view.

4. **Ops, OpusClip Cost Benchmark & Phase 0 R&D Hub (`Ops & R&D`)**
   - Uses `ported2browser.org`'s signature **`.editorial-layout`** (`220px` sticky ink-left-ruled index + wide structured `#FFFFFF` / `#F1F0EA` editorial sections separated by `2px solid #0F0F14` rules):
     - **01. OpusClip Credits vs. Kiwa $0 Cost Simulator**: Interactive sliders (watched streamers, weekly live hours, Cold/Warm/Hot split, daily Top-K budget, 1080p vs. 4K, retention hours) comparing OpusClip's 1-credit/min pricing against Kiwa's $0 R&D stack (Local PC + Oracle Free ARM VM + Cloudflare R2/B2 + Colab/Kaggle) and Phase 5 multi-tenant hosted projections.
     - **02. Funnel Capacity, 48h TTL & Model Registry**: Live Cold/Warm/Hot occupancy meters, estimated Mbps, storage TTL tracker, and Champion vs. Challenger ONNX model comparison table (`tabular-nums`).
     - **03. Phase 0 Feasibility Workbench (WP1–WP8)**: Interactive checklist & evidence log for all eight work packages (Chat Collection, Pre-Roll Access, CPU Benchmarks, Rule Detector Harvest, Cold-Start Labels, LightGBM Prototype, Studio Build-vs-Reuse incl. OpenCut/Mediabunny, Legal & Platform Terms Risk Table) preserving explicit `VERIFIED` / `UNVERIFIED` provenance flags and copyable Python Worker / Docker Compose / Adapter seam specs.

### Interactive Feedback & Motion

- Tactile `ported2browser.org` physics across every interactive control: hover translates `(-2px, -2px)` with expanded hard ink shadow (`150ms` ease), active press translates `(2px, 2px)` collapsing shadow to `0px`, keyboard focus displays a crisp `3px solid #6C42D3` outline with `5px` offset (exact focus ring from `ported2browser.org`).
- Real-time oscilloscopes and studio karaoke playback render via `requestAnimationFrame` on HTML5 `<canvas>` with zero layout shift.
- Complete populated, empty, loading, and error states across every section.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: End-to-End `ported2browser.org` Editorial Neo-Brutalist UI on a Live ML Clipping Workstation**
  - *Chosen Approach*: Adopt `ported2browser.org`'s warm archival paper (`#F1F0EA`), stark `#0F0F14` ink outlines, offset shadows, color-stamped directory sidebar, and responsive card shelves end-to-end, while framing active video monitors inside `#0F0F14` dark bezels so video footage and karaoke captions stay razor-sharp.
  - *Why*: Eliminates the monotonous dark-glass SaaS clutter typical of creator tools, makes hundreds of channels and dozens of daily clip candidates effortless to scan at a glance, and gives every action tactile mechanical clarity.
  - *Alternatives Considered*: Keeping the earlier dark broadcast control room theme. Superseded directly by your explicit `ported2browser.org` directive.

- **Decision 2: OpusClip Operator Ergonomics Without Per-Minute Cloud LLM Costs**
  - *Chosen Approach*: Deliver OpusClip's proven creator flow (Quick-Ingest + Moment Prompt, 0–99 4-Pillar Virality Score, Brand Templates, Transcript+Timeline Split-Cam Editor, NLE XML/SRT Export, Post Staging) backed by our $0 4-tier Attention Funnel and local open-source ML stack instead of paid LLM APIs and per-minute cloud GPUs.
  - *Why*: Monitoring 50+ hours/week of live GTA VI streams destroys per-minute SaaS credit budgets; the Attention Funnel keeps compute proportional to suspicion at $0 API spend.

- **Decision 3: Multi-Scale Lagged Feature Engineering + Owned LightGBM/ONNX Model**
  - *Chosen Approach*: Extract all 8 signal families across `5s / 15s / 60s` EWMA windows with `5–20s` chat-lag alignment and configurable GTA VI dictionaries; harvest cold-start positives via Stage 1 rules + free official APIs (Q1); train calibrated LightGBM exported to ONNX Runtime with Active Learning uncertainty triage.
  - *Why*: Learns real platform lag offsets, handles missing modalities cleanly across Cold/Warm/Hot tiers, and builds a defensible proprietary dataset.

- **Decision 4: Clean Phase 5 Subscription & Rights Seams From Day One**
  - *Chosen Approach*: Include `tenant_id`, `permission_status`, and `credit_attribution` on all data records and separate Storage (Local/IndexedDB → R2/B2), Queue (asyncio → Redis/RQ), and Model Runtime (CPU ONNX → GPU workers) adapters, targeting a **streamer-consented commercial model** in Phase 5.
  - *Why*: Protects against third-party ToS/reused-content risks when scaling to paying customers.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Hybrid System, Attention Funnel & `ported2browser`-Styled Workstation Diagram

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                 STREAM & VOD SOURCES (Twitch · Kick · YouTube)               │
│   Keyless Chat WS │ Free Official APIs (Helix / YT Data) │ Public HLS / VOD  │
└──────────────┬───────────────────────────────────────┬───────────────────────┘
               │ (Cold: hundreds)                      │ (Warm: audio / Hot: video)
               ▼                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│      HEADLESS PYTHON WORKER PLANE (Free ARM Cloud VM + Local PC Docker)      │
│  ┌─────────────────────────┐    ┌─────────────────────────────────────────┐  │
│  │ Chat Collectors         │    │ Stream Fetcher + Copy-Only Ring Buffer  │  │
│  │ (IRC WS / Kick / YT)    │    │ (streamlink / ffmpeg -c copy, <=120s)   │  │
│  └────────────┬────────────┘    └────────────────────┬────────────────────┘  │
│               └──────────────────┬───────────────────┘                       │
│                                  ▼                                           │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Feature Workers (1s tick · 5s/15s/60s EWMA · 5-20s lag · Prompt Dict) │  │
│  │  Chat Stats │ Audio (RMS/F0/YAMNet/VAD) │ OpenCV Motion │ Facecam ROI  │  │
│  └───────────────────────────────┬────────────────────────────────────────┘  │
│                                  ▼                                           │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Attention Scheduler (Cold ↔ Warm ↔ Hot) + 4-Stage Detection Pipeline   │  │
│  │  Stage 1 Rules ─► Candidate Verification (faster-whisper int8 +        │  │
│  │  stable-ts · MediaPipe · HUD OCR · open_clip) ─► Stage 2 LightGBM ONNX │  │
│  │  (0-99 Hook/Hype/Action/Trend) ─► Stage 4 Cross-Stream Cluster + Top-K │  │
│  └───────────────────────────────┬────────────────────────────────────────┘  │
│                                  ▼                                           │
│  ┌───────────────────────────────────────┐   ┌────────────────────────────┐  │
│  │ Lossless Clipper (ffmpeg -c copy +    │   │ SQLite WAL (tenant_id) +   │  │
│  │ pause-snap + libass/pysubs2 burn-in)  │   │ Local Clip Store (48h TTL) │  │
│  └───────────────────┬───────────────────┘   └──────────────┬─────────────┘  │
│                      └──────────────────┬───────────────────┘                │
│                                         ▼                                    │
│                      FastAPI REST + WebSocket Telemetry Bridge               │
└─────────────────────────────────────────┬────────────────────────────────────┘
                                          │ WS Telemetry / REST Labels & Studio
                                          ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│      KIWA BROWSER WORKSTATION (React 19 · Vite · TS · ported2browser UX)     │
│  ┌───────────────────────┬────────────────────────────────────────────────┐  │
│  │ STICKY TOP HEADER     │ Brand Lockup · Universal Search/URL Ingest Bar │  │
│  │ (76px · #F1F0EA)      │ Top Nav Links · Primary Yellow (+ Add Stream)  │  │
│  ├───────────────────────┼────────────────────────────────────────────────┤  │
│  │ FIXED PORTAL SIDEBAR  │ MAIN PORTAL CANVAS (#F1F0EA Paper)             │  │
│  │ (224px · #FBFAF5)     │ • 1. Live Monitor & Stream Directory Shelves   │  │
│  │ • Primary Views       │   (Active 4K/VOD/Embed Stage + 8-Signal Engine)│  │
│  │ • FUNNEL TIERS (Grn)  │ • 2. Ranked Clip Feed & Active-Learning Queue  │  │
│  │ • PLATFORMS (Blue)    │   (0-99 Cards · Good/Bad · Baseline Trainer)   │  │
│  │ • SIGNALS (Purple)    │ • 3. Opus-Style Transcript + Timeline Studio   │  │
│  │ • TRIAGE (Pink)       │   (Split-Cam · Brand Kits · WebM/ffmpeg/XML)   │  │
│  │                       │ • 4. Post Staging Queue + Editorial Ops & R&D  │  │
│  │                       │   (OpusClip Cost Sim · Funnel Ops · WP1–WP8)   │  │
│  └───────────────────────┴────────────────────────────────────────────────┘  │
│          Local R&D Store: localStorage (Config/Templates) + IndexedDB (Blobs)│
└─────────────────────────────────────────┬────────────────────────────────────┘
                                          │ Exported Feature Vectors + Labels
                                          ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│            OFFLINE TRAINING LAB (Local PC / Free Colab & Kaggle GPUs)        │
│   Parquet Feature Logs + DuckDB ─► Time-Split Eval (PR-AUC, Precision@K)     │
│   ─► LightGBM + Isotonic/Platt Calibration ─► ONNX Export ─► Champion Gate   │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Data Model & Clean Adapter Seams

Every entity carries `tenant_id` for clean Phase 5 multi-tenancy:

- **Streamer (`tenant_id`, `id`)**: `name`, `platform` (`twitch` | `kick` | `youtube`), `streamUrl`, `embedUrl`, `category`, `avgViewers`, `tier` (`cold` | `warm` | `hot` | `verifying`), `facecamRoi` (`{ x, y, w, h }`), `momentPromptKeywords`, `ewmaBaseline`, `coverAccentColor`, `permissionStatus` (`public_rnd` | `consented` | `restricted`).
- **BrandTemplate (`tenant_id`, `id`)**: `name`, `aspectMode` (`9:16-split` | `9:16` | `1:1` | `16:9`), `fontFamily`, `fontSize`, `textColor`, `highlightColor`, `strokeColor`, `bgOpacity`, `captionPosition` (`x`, `y`, `width`), `karaokeMode` (`word-pop` | `highlight-bar` | `clean-line`), `filterPreset`, `showCreditWatermark`, `creditPosition`.
- **Candidate & Event (`tenant_id`, `id`)**: `streamerId`, `startTs`, `endTs`, `stage1Score`, `stage2ViralProb`, `viralityScore99` (`0–99`), `pillarScores` (`{ hook, hype, action, trend }`), `uncertaintyScore`, `lagOffsetSec`, `featureVector` (8 signal families across 5s/15s/60s windows), `eventId` (30s cross-streamer cluster linking representative clip + alternate angles).
- **Clip (`tenant_id`, `id`)**: `streamerId`, `eventId`, `platform`, `title`, `fileRef` (IndexedDB blob or local/R2 key), `width`, `height`, `durationSec` (≤ 120), `viralityScore99`, `pillarScores`, `topTriggerReasons`, `brandTemplateId`, `captions` (word-level cues with `isFiller` / `muted` flags), `captionStyle`, `videoFilter`, `trimStart`, `trimEnd`, `label` (`unreviewed` | `good` | `bad`), `isBookmarked`, `postPublishMetrics` (`views`, `likes`, `shares`), `creditAttribution`, `expiresAt` (48h TTL when unapproved).
- **ScheduledPost (`tenant_id`, `id`)**: `clipId`, `targets` (`yt_shorts` | `ig_reels` | `x_twitter`), `captionCopy`, `creditLine`, `scheduledFor`, `status` (`staged` | `exported` | `posted`).
- **ModelVersion & Phase0WorkPackage (`wp1`–`wp8`)**: Champion/Challenger ONNX registry (`prAuc`, `precisionAtK`, `operatorApprovalRate`) and Phase 0 evidence logs (`status`, `verificationTag`: `VERIFIED` | `UNVERIFIED`, measured metrics, sources).

### Interactive Component & State Mapping

- **Header Search / Quick-Ingest & Sidebar Directory Filters**:
  - Typing in the top search bar filters streamers and clips instantaneously; pasting a Twitch/Kick/YouTube URL offers 1-click stream addition right from the header.
  - Clicking any sidebar group item (`Hot · Video Buffer`, `Twitch`, `Chat Velocity`, `Active Learning`, `48h Expiring`) switches or cross-filters the active workspace view with synchronized live counts.
- **Live Monitor & Attention Funnel Engine**:
  - Switching cards from the Channel Shelf updates the active Broadcast Stage, preserves background cross-streamer spike clustering, and surfaces synchronized event alerts when multiple channels spike within 30 seconds.
  - Real browser DSP (`AudioContext` `AnalyserNode` for RMS dB, peak, F0 pitch, silence-to-burst) + offscreen Canvas motion/Facecam ROI analyzer + Web Speech live captions drive the 5s/15s/60s EWMA z-score + 5–20s chat-lag scorer and rolling 120s `MediaRecorder` ring buffer (plus optional local Worker WebSocket connection).
- **Ranked Review Queue & Active-Learning Trainer**:
  - Cards support instant 1-click **Good (Viral)** / **Bad (Not Viral)** rating, bookmarking, Alternate-Angle modal inspection, post-publish metric editing, **Train Baseline Model** (in-browser L2 logistic regression with time-split PR-AUC & Precision@K), and **JSONL / CSV** dataset export.
- **Opus-Style Transcript + Timeline Clip Studio**:
  - Click-word-to-seek transcript editing, dead-air/filler auto-trimming, drag/resize karaoke captions on the 9:16 Split-Cam / 9:16 / 1:1 / 16:9 canvas, unlimited saved **Brand Templates**, real-time filter presets, and four working zero-cost exports (**Browser WebM**, **Worker `ffmpeg + .ass`**, **Premiere/DaVinci `.xml` + `.srt`**, and **Stage to Post Queue**).
- **Editorial Ops, Cost & Phase 0 R&D Hub**:
  - Interactive OpusClip-vs-Kiwa cost sliders, live Funnel/TTL/ONNX model tables, and editable **WP1–WP8** Phase 0 verification cards with copyable Docker/FastAPI/Adapter specs.

### Phased Execution & Verification Alignment

1. **Phase 0 (Feasibility & Evidence Harness — Tracked in Editorial Ops & R&D Hub)**: Measure WP1–WP8 on real hardware and streams; keep unverified claims strictly flagged `UNVERIFIED` until verified.
2. **Phase 1 (Immediate Interactive Workstation Build)**: Build the complete zero-API Kiwa React Workstation styled end-to-end after `ported2browser.org`—delivering the Sticky Header + Ivory Directory Sidebar, Live Monitor + Browser 4K/VOD/Embed Capture & 8-Signal Funnel Engine, 0–99 Neo-Brutalist Review Queue + Active-Learning Trainer, Opus-Style Transcript/Timeline Split-Cam Studio + Brand Templates + Multi-Target Export, Post Staging Queue, and Editorial Ops/OpusClip Cost/WP1–WP8 Hub.
3. **Phase 2–5 (Offline LightGBM/ONNX → Multimodal Verification & Cross-Streamer Clustering → Worker `ffmpeg/libass` Pipeline → Streamer-Consented Multi-Tenant SaaS)**: Enabled cleanly through exported feature datasets, ONNX registry, and Storage/Queue/Runtime adapters.
