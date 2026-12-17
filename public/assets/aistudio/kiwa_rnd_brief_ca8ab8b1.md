# Kiwa: R&D Brief for AI Agent

Compiled 22 Nov 2026 from the planning conversation with Trunks (Sourjya Mitra).
Companion file: `implementation_plan.md` (the original browser-first, Gemini-based plan, which holds the UI/visual spec that is still valid).

---

## 0. How to use this file

You are the R&D agent for Kiwa. This brief is the source of truth for goals, constraints, decisions and open questions.

- Treat Section 2 (locked decisions) as requirements. Do not reopen them without a written reason.
- Treat Section 18 (open decisions) as questions to answer with evidence, not to guess.
- Treat anything marked **[UNVERIFIED]** as a lead to check, not a fact.
- Phase 0 (Section 14) is feasibility research and throwaway spikes. Do not write production code until the Phase 0 report is reviewed.
- Report findings with sources, dates and what you actually ran. Say "could not verify" rather than filling gaps.

---

## 1. Product goal

Kiwa is a stream clipping agent. It watches live streams across multiple platforms, detects viral-worthy moments automatically, and records only those clips into a dashboard for review, light editing and export.

- Test topic for R&D: viral GTA VI clips from streamers across multiple platforms (Twitch, Kick, YouTube, optionally Facebook).
- Initial idea from the user: trigger when (1) streamer chat velocity goes crazy fast, (2) the streamer gets very loud or reacts excessively. The scope has since grown to the full signal catalog in Section 3.
- Output: clips in a dashboard Review Queue with Good/Bad feedback that trains the model.

---

## 2. Locked decisions and constraints

1. **No paid or quota-limited AI/LLM APIs at runtime.** Gemini (used in the original plan) is removed from the product. All intelligence comes from open-source models and a model trained on our own data.
2. **ML-based, zero-cost by default.** Heavy usage must be possible for free; limits should be CPU, GPU and bandwidth, not API quotas.
3. **Subscription costs are acceptable later**, when the product is hosted for paying users. Design seams for that now (Section 16).
4. **Gemini/Antigravity (or similar) is a build-time tool only**, used by the developer to write code, never called by the running product.
5. **Compute moves from browser-only to a hybrid.** A headless Worker plane (Python) does monitoring and detection; the browser is the dashboard, studio and optional R&D capture tool.
6. **Funnel design:** spend compute in proportion to suspicion (Section 4).
7. **Architecture first.** The user asked for architecture and flow, not code, for the plan itself.

**Assumption to confirm:** "no API" means no paid/quota-limited AI APIs. Platform chat connections and public HLS playlists are still needed (unofficial, keyless). Whether free official platform APIs (Twitch Helix, YouTube Data) are acceptable is open decision Q1.

---

## 3. Signal and feature catalog (the parameters the ML model should use)

**Chat**
- Messages/sec as z-score vs the streamer's own baseline
- Chat acceleration (rate of change of velocity)
- Unique chatters count
- Emote density (KEKW, LUL, OMEGALUL, emoji such as the crying face)
- Same-emote / same-message spam ratio
- "clip it" / "clip that" keyword count
- Caps-lock message ratio
- Chat sentiment score
- Bot/duplicate message ratio (used as a filter)

**Streamer audio**
- Loudness (RMS/dB) spike vs baseline
- Peak amplitude
- Pitch (F0) change
- Speech rate
- Silence-to-burst transition
- Scream/laughter detection
- Audio energy variance

**Speech / transcript**
- Excitement keywords ("no way", "bro WHAT", "oh my god")
- Profanity / exclamation count
- Transcript sentiment / emotion score

**Facecam / visual**
- Facial expression (surprise, shock, laughter)
- Sudden body or head movement
- Face-position change (leaning in, standing up)

**Gameplay (screen)**
- Frame difference / scene-change rate
- Motion intensity (optical flow)
- Explosion / crash / police-chase detection
- Wanted-level change (HUD OCR)
- Death / kill / mission-fail screen
- Game audio events (siren, gunshot, crash)

**Platform**
- Viewer count delta (last 1 to 5 min)
- Follower / sub / bits / donation burst
- Raid incoming/outgoing
- Platform clip-creation rate
- Hype train / prediction events

**Cross-streamer**
- Number of streamers reacting to the same event
- Cross-platform chat spike overlap
- Same-timestamp event match (trailer drop, bug, glitch)
- Topic mention frequency ("GTA VI", specific bug/event names)

**Context (normalization)**
- Streamer size (average viewers), time since last clip, stream category/game, time of day

**Labels**
- Existing platform clips' view counts, post-publish likes/shares, manual Good/Bad from the dashboard, clip duration

**Target**
- Viral score 0 to 1, or binary viral / not viral

**Notes:** compute every feature over 5 s, 15 s and 60 s windows plus deltas vs the streamer's rolling baseline (EWMA mean/variance, optionally per hour of day). Chat lags the event by roughly 5 to 20 s, so include lagged windows and let the model learn the offset. GTA VI is new: keep game-event detection (HUD text, scene tags) as a configurable dictionary and learn from data rather than hard-coding templates.

---

## 4. Architecture

### 4.1 The attention funnel

- **Cold tier (hundreds of channels):** chat only over lightweight websockets. Chat velocity z-score, acceleration, emote density, unique chatters, clip-command hits.
- **Warm tier (tens):** chat plus audio-only rendition. Adds loudness, pitch, audio-event classification, silence-to-burst.
- **Hot tier (a handful):** chat, audio and video. A copy-only rolling segment buffer (no re-encoding) so pre-roll always exists; frame analysis at a low sample rate.
- **Verification (candidates only):** Whisper on the window, face blendshapes, scene tagging, HUD OCR, then the final classifier.

An **Attention Scheduler** promotes channels when cheap signals rise or when a cross-streamer topic match appears, and demotes after a quiet period. Hot slots are limited by real machine capacity.

**Pre-roll problem:** a chat spike starts after the moment happens. If a platform exposes a DVR or live-VOD window, fetch pre-roll retroactively. Otherwise the Hot tier ring buffer supplies it. Which platforms allow which is a Phase 0 feasibility item.

### 4.2 Planes

**Worker plane (always-on, headless Python):** Chat Collectors, Stream Fetcher with ring buffers, Feature Workers (chat, audio, speech, face, game-vision), Attention Scheduler, Detector Pipeline (candidate detector, learned scorer, event clustering and dedupe, daily top-K selector), Clipper, Local API and WebSocket server.

**Browser plane (operator workstation):** Live Monitor, Review Queue, Clip Studio, Ops and Cost view. Optional R&D ingest modes kept from the original plan: local video file ingest and tab capture.

**Training lab (offline):** Parquet feature logs queried with DuckDB, LightGBM training, ONNX export, on the user's machine or free notebook GPUs.

### 4.3 Diagram

```
Platforms (Twitch / Kick / YouTube / Facebook)
   |  chat websockets            |  HLS (audio-only or video)
   v                             v
[Chat Collectors]          [Stream Fetcher + copy-only ring buffer]
   |                             |
   +-----------+-----------------+
               v
[Feature Workers: chat | audio | speech | face | game-vision]
               | feature vector every second
               v
[Attention Scheduler] <---- promote / demote Cold - Warm - Hot
               |
[Stage 1 candidate detector] -> [Stage 2 learned scorer (ONNX)]
               -> [Event clustering + dedupe + daily top-K]
               | accepted
               v
[Clipper: segment copy + boundary refine] -> [Clip store]
               v
[DB + Local API / WebSocket] -> Dashboard (Monitor, Queue, Studio)
               ^
    labels (Good/Bad, post-publish metrics)
               |
[Training lab: Parquet / DuckDB -> LightGBM -> ONNX -> redeploy]
```

---

## 5. End-to-end tech flow

1. **Roster:** operator adds streamers (platform, URL, category, average viewers, optional facecam region drawn once).
2. **Ingest:** collectors connect to chat for every roster channel (Cold). Scheduler maintains Warm and Hot sets.
3. **Features:** each active channel emits a vector every second, aggregated over multi-scale windows with deltas vs baseline.
4. **Lag handling:** lag-aligned windows; the model sees several lagged windows.
5. **Candidate detection:** cheap high-recall rule stage (z-score fusion) flags suspicious windows and promotes the channel.
6. **Verification:** on candidates only, run Whisper, face blendshapes, scene tagging, HUD OCR, compute the full vector.
7. **Scoring:** learned scorer outputs a calibrated viral probability.
8. **Event clustering:** candidates within about 30 s across streamers are grouped by topic and visual/transcript similarity into one event. More independent streamers reacting raises the event score. Keep one representative clip and link the rest as alternate angles.
9. **Selection:** dynamic threshold targets a daily clip budget (top-K) to avoid flooding dashboard and storage.
10. **Clipping:** start = onset minus about 15 s; end = peak plus 15 to 20 s; snap to audio pauses; cap 120 s; cut from buffer without re-encoding.
11. **Dashboard:** clip appears in Review Queue with thumbnail, streamer, platform, score and top contributing signals.
12. **Feedback:** Good/Bad plus optional post-publish metrics are saved with the frozen feature vector.
13. **Retrain:** lab retrains on new labels, validates on a time-split holdout, redeploys the ONNX only if it beats the current model.

---

## 6. Signal extraction without paid APIs

**Chat**
- Twitch: anonymous read-only IRC over WebSocket, no key.
- Kick: public chat channel websocket (unofficial).
- YouTube: live chat via open-source readers (unofficial).
- Facebook: no practical anonymous chat feed; later phase or browser-capture only.

**Audio:** ffmpeg decode; RMS/dB vs baseline, peak, pitch shift, spectral features, speech rate, silence-to-burst; YAMNet (AudioSet) for laughter, scream, explosion, siren, gunshot, crash; Silero VAD to skip silence.

**Speech:** Whisper family (tiny/base, quantized) via a CPU-friendly runtime, run only on candidate windows and final clips; keyword, exclamation and emotion features.

**Facecam:** a fixed facecam region per streamer avoids constant face detection; MediaPipe face landmarks and blendshapes give surprise, jaw-open, wide-eye and head-motion signals.

**Gameplay screen:** frame difference and optical flow on downscaled frames at low fps; OCR on the HUD region only for candidate frames; CLIP-style zero-shot scene tags, later replaced by a classifier fine-tuned on labeled clips.

**Platform / cross-streamer:** viewer count delta from public page or playlist metadata, hype/raid/sub bursts exposed in chat, clip-command rate; count of channels spiking in the same window, shared topic keywords, transcript or visual embedding similarity.

---

## 7. ML system

- **Stage 1, candidate detector (rules):** hand-weighted z-score fusion, deliberately low threshold. Goal is recall and data harvesting.
- **Stage 2, learned scorer:** LightGBM (logistic regression baseline) over roughly 60 to 100 multi-scale features, exported to ONNX. Handles missing modalities (a Cold channel has no face features), explainable via feature importance (feeds "top triggering signals" in the Review Queue). Calibrate with isotonic or Platt.
- **Stage 3, embedding head (later):** frozen audio, image and text embeddings plus a small trained head, once a few thousand labels exist.
- **Stage 4, event ranker:** cross-streamer clustering and ranking decides the representative clip and Review Queue order.

**Training data without paid APIs**
- Positives: operator Good labels, clip-command bursts in chat, existing public platform clips mapped to timestamps (depends on Q1), later own post-publish metrics.
- Negatives: operator Bad labels, rejected clips, random quiet windows, hard negatives (high score but rejected).
- Imbalance: use PR-AUC and precision@K, class weighting.
- Cold start: Phase 1 runs the rule detector at a low threshold; fast labeling of a few hundred candidates is enough for the first LightGBM (rule of thumb, validate it).
- Active learning: Review Queue shows uncertain candidates first.
- Evaluation: time-based splits (no leakage), breakdown by streamer size and platform; headline product metric is operator approval rate of auto-clips.
- Drift: scheduled retraining, promote only if better than current model.

---

## 8. Compute and hosting at $0

- **R&D:** user's own PC/laptop via Docker Compose. A discrete GPU helps vision models but the funnel keeps CPU workable.
- **Always-on free options (limits change, verify at build time):** Oracle Cloud Always Free ARM VM for chat and audio tiers (check availability and idle-reclaim rules); Cloudflare Pages for the dashboard (note some free plans, e.g. Vercel Hobby, are non-commercial); Cloudflare R2 or Backblaze B2 free allowances for approved clips; Kaggle/Colab for heavier training; GitHub Actions for scheduled jobs.
- **Capacity targets to benchmark in Phase 0 (not guarantees):** Cold tier hundreds of channels; Warm tens; Hot single digits to low tens depending on bandwidth and disk. Real ceilings are bandwidth and CPU.

---

## 9. Storage and data model

- SQLite (WAL) for MVP, Postgres for multi-user. Tenant identifier in every table from day one.
- Feature log: Parquet + DuckDB. Keep the vector for every candidate, accepted or not. This dataset is the long-term advantage.
- Clip store: local disk first; unapproved clips auto-delete after about 48 h; approved clips kept or moved to object storage; thumbnails and feature vectors kept permanently.
- Entities: Streamer (platform, URL, category, avg viewers, facecam region, tier history), Candidate (time range, feature vector, stage scores), Event (cluster across streamers), Clip (file ref, resolution, duration, score, trigger reasons, label, post-publish metrics, permission/credit fields), Model (version, metrics, deployed flag).

---

## 10. Dashboard and Studio

- **Live Monitor:** tier status per channel, rolling viral-score sparklines, cross-streamer event alerts, telemetry pushed over WebSocket from the worker.
- **Review Queue:** Good/Bad labeling, active-learning ordering, per-signal attribution, alternate-angle links for the same event.
- **Clip Studio:** vertical 9:16, 16:9 and split-cam layouts using the stored facecam region, trim up to 120 s, Whisper captions with word timestamps (drag, resize, style), filter presets, export on worker via ffmpeg or in-browser via WebCodecs.
- **Ops and Cost view:** bandwidth, storage, tier occupancy, model version, projected hosted cost.
- **Visual identity:** dark broadcast control room; keep palette and typography from `implementation_plan.md`.

---

## 11. Tech stack (all free / open-source)

**Ingest:** Twitch anonymous IRC WebSocket; Kick public chat websocket; YouTube live chat reader (unofficial); streamlink, yt-dlp, ffmpeg (HLS fetch, copy-only ring buffer)

**Worker/backend:** Python 3.11+, FastAPI (API + WebSocket), asyncio with an in-process queue (later Redis/NATS), Docker Compose

**Audio/speech:** ffmpeg, librosa / Meyda, YAMNet, Silero VAD, faster-whisper or whisper.cpp (tiny/base, int8)

**Vision:** OpenCV, MediaPipe Face Landmarker, Tesseract / PaddleOCR (candidate frames only), open_clip

**ML:** LightGBM, scikit-learn (calibration), ONNX Runtime, Optuna, MLflow; Kaggle/Colab for heavier training

**Data:** SQLite (WAL) then Postgres; Parquet + DuckDB; local disk clips with 48 h TTL; Cloudflare R2 / Backblaze B2 for approved clips

**Frontend:** React + Vite + TypeScript, Tailwind, Canvas/requestAnimationFrame sparklines, WebSocket client, WebCodecs / ffmpeg.wasm for light editing, Cloudflare Pages

**Free hosting/ops:** own PC (primary R&D), Oracle Always Free ARM VM (24/7 chat + audio tiers), GitHub Actions (scheduled retrain)

**Automation/orchestration:** APScheduler + asyncio to start; Redis + RQ/Dramatiq when a job queue is needed; Prefect or Dagster from Phase 3; n8n (self-hosted) for notification/auto-post glue

**MLOps/labeling:** MLflow, DVC, Optuna, Label Studio (bulk labeling outside the dashboard), Evidently (drift)

**Editing/export:** ffmpeg-python, MoviePy, stable-ts / whisperX (word timestamps)

---

## 12. Reference repos and prior art

### 12.1 Found during research (verify license, activity and exact behavior before relying on them)

- **josec07/clipper (CTIC):** anonymous Twitch chat connection, many channels at once, statistical burst detection with fuzzy word matching, JSON threshold profiles, no ML or GPU. Best fit for the Cold-tier chat collector. https://github.com/josec07/clipper
- **hamzaskewl/clippy:** per-channel baselines with dual-window spike detection (about 5 s burst and 30 s sustained). Its AI classification step uses a paid LLM, so take the spike logic and discard that step. https://github.com/hamzaskewl/clippy
- **nirvagold/stream-clipper:** Tauri + Rust + Svelte desktop app that combines audio spikes and chat activity with adjustable weights; has a free/Pro split, so check the license. https://github.com/nirvagold/stream-clipper
- **MINT multimodal highlight detection (repo path `dscig/twitch-highlight-detection` [UNVERIFIED path]):** research code that merges chat, video metadata and view counts, and reportedly published a clip dataset. Potentially valuable for cold-start labels.
- **twitch_auto_clipper (PyPI):** same-emote/message ratio trigger with 7TV emote support; requires Twitch OAuth so it conflicts with the keyless plan, use as trigger-logic reference only. https://pypi.org/project/twitch_auto_clipper/
- GitHub topic page `highlight-detection` lists more auto-clipper projects: https://github.com/topics/highlight-detection

### 12.2 Toolchain from an X post (about GTA VI clip studio, 22 repos) **[claims UNVERIFIED]**

The post (by an account claiming $18K+ from GTA VI Reels/TikToks/Shorts) describes a **VOD post-production** workflow: VOD, find the reaction, cut, punch in, caption, ship. The income claim is unverified marketing. The workflow starts from manual "find the reaction", which is exactly the step Kiwa automates, so detection is Kiwa's differentiator and this toolchain is mostly the Studio/export half.

Mapping to Kiwa:

| Repo (from the post) | Role in Kiwa | Verdict |
|---|---|---|
| yt-dlp | Fetch VODs for R&D | Use for R&D only; platform ToS and rights gray area. Use streamlink for live |
| whisper.cpp / openai-whisper | Transcription | Prefer whisper.cpp or faster-whisper (CPU-friendly); skip original Whisper |
| stable-ts | Word-level timestamps for captions | Use |
| PyAV | Frame decode in Python for feature workers | Use |
| OpenCV | Motion, optical flow, crop logic | Use |
| supervision, Norfair | Tracking/overlay for vertical crop | Optional; MediaPipe is the primary facecam tool |
| pysubs2 + libass | Styled ASS subtitles burned in via ffmpeg on the worker | Use; simpler than browser canvas export |
| OpenCut | Open-source browser timeline editor | Evaluate embed/fork for Studio; check license |
| Mediabunny | In-browser conversion/export | Evaluate vs WebCodecs / ffmpeg.wasm |
| Editly | Code-driven clip assembly (Node) | Optional alternative to ffmpeg scripts |
| Demucs | Separate game music from voice | Optional; improves Whisper accuracy, heavy on CPU |
| pyannote-audio | Speaker diarization | Optional; gated model terms |
| DeepFilterNet | Mic denoise | Low priority |
| Real-ESRGAN, RIFE | Upscaling, frame interpolation | Skip for MVP (cosmetic, heavy GPU) |
| Kdenlive, Shotcut | Manual desktop editors | Not part of automation |
| OBS Studio | Record test footage | R&D tool only |
| AI Shorts Generator (Anil-matcha) | Highlight finder + vertical crop | Check which API it calls; swap any paid LLM dependency |

Repo URLs are those listed in the post (github.com/yt-dlp/yt-dlp, OpenCut-app/OpenCut, opencv/opencv, obsproject/obs-studio, Anil-matcha/AI-Youtube-Shorts-Generator, Vanilagy/mediabunny, openai/whisper, ggml-org/whisper.cpp, jianfch/stable-ts, pyannote/pyannote-audio, roboflow/supervision, tryolabs/norfair, Rikorose/DeepFilterNet, facebookresearch/demucs, tkarabela/pysubs2, libass/libass, mifi/editly, KDE/kdenlive, mltframework/shotcut, xinntao/Real-ESRGAN, hzwer/ECCV2022-RIFE, PyAV-Org/PyAV). The post also contains an unrelated motion-design course pitch (Opus 5.5 + render engine); ignore it for Kiwa.

---

## 13. Development tooling note: Antigravity + Gemini (build-time only)

The user wants to build Kiwa with Google Antigravity and Gemini models instead of Claude Opus 5.5. Findings as of 22 Nov 2026 (re-check, these change often):

- The Individual tier is $0 with unlimited Tab completions and Command requests, but autonomous agent runs have a weekly quota. Google has cut free limits repeatedly since the Nov 2025 launch.
- Users report hard lockouts (some multi-day) even on paid plans, so quotas are unpredictable.
- Sources disagree on which models the free tier includes (Gemini Flash/Pro versions are listed; whether Claude and gpt-oss are included or need your own key varies by source). Check the in-app model list.
- Gemini CLI stopped serving free/individual accounts on 18 Jun 2026; the Antigravity CLI replaced it. Antigravity 2.0 (announced May 2026) added a desktop app, CLI, SDK and multi-agent orchestration.

Practical guidance: keep tasks small, commit often, give each agent one module, put this brief in the repo (for example `docs/ARCHITECTURE.md`) and reference it from the agent rules/workflow files (check current Antigravity docs for the exact format), and require tests against sample footage so detection quality is checked by running it, not by trusting generated code.

---

## 14. Phase 0 R&D work packages

For each package: produce a short written report with evidence, then stop for review.

**WP1: Chat collection feasibility**
- Questions: Can we reliably read chat keyless from Twitch, Kick, YouTube? What are the failure modes, reconnect behavior and rate limits? Is Facebook feasible at all?
- Output: per-platform verdict, a throwaway spike that logs chat velocity for 10+ channels, and a note on how fragile each endpoint is.

**WP2: Stream and pre-roll access**
- Questions: Which platforms allow audio-only renditions? Is there a DVR / live-VOD window to fetch pre-roll retroactively, or is a ring buffer required? What are bandwidth and disk costs per Hot channel?
- Output: platform matrix, measured numbers, recommended buffer design.

**WP3: Feature extraction benchmark**
- Questions: CPU cost per channel for audio features, YAMNet, Silero VAD; Whisper tiny/base speed on candidate windows; MediaPipe on a fixed facecam region; frame diff/optical flow at low fps.
- Output: capacity numbers per tier on the user's actual hardware, to replace the guesses in Section 8.

**WP4: Rule detector and label harvest**
- Build the simplest z-score fusion detector, run it on recorded or live GTA VI streams at a low threshold, and measure candidate volume per hour. Define the labeling flow.
- Output: candidate rate, a first labeled set, and noise sources (bots, giveaways, raids).

**WP5: Cold-start label sources**
- Questions: Which public sources can bootstrap positives (existing platform clips, clip-command bursts, MINT dataset)? Which need free API keys? What licenses apply?
- Output: ranked list with effort and legal notes. Answer open decision Q1 with a recommendation.

**WP6: First model prototype**
- With labels from WP4/5, train LightGBM, calibrate, evaluate with time-split PR-AUC and precision@K, and report feature importance.
- Output: baseline metrics and the top signals, to prune the feature catalog.

**WP7: Studio build-vs-reuse**
- Evaluate OpenCut, Mediabunny, pysubs2/libass, Editly and worker-side ffmpeg for vertical export, captions and layouts. Check licenses.
- Output: recommended Studio approach.

**WP8: Legal and platform terms review**
- Summarize what each platform's terms say about recording streams, scraping HLS and reposting clips, plus YouTube's reused-content rules. Not legal advice; flag items for the user to verify.
- Output: risk table and a recommendation on the streamer-consented model.

**Acceptance for Phase 0:** every claim in Sections 6 to 8 is either confirmed with a measurement/source or marked as unverified with a reason.

---

## 15. Roadmap

- **Phase 0:** feasibility and data harness (Section 14).
- **Phase 1:** heuristic agent: funnel scheduler, rule detector, copy-only clipper, dashboard with Review Queue and Good/Bad buttons. Goal: start collecting labels immediately.
- **Phase 2:** first learned model: LightGBM on harvested labels, calibration, time-split evaluation, daily top-K selection.
- **Phase 3:** multimodal and cross-streamer: YAMNet, face blendshapes, OCR and scene tags in verification; event clustering and dedupe; active-learning ordering.
- **Phase 4:** Studio: Whisper captions, vertical layouts, filters, worker-side export.
- **Phase 5:** productization: multi-tenant accounts, storage and queue adapters, GPU workers, billing.

---

## 16. Path to a subscription product

- **Cost drivers:** ingest bandwidth per Hot channel, storage for retained clips, GPU time for vision on candidates, egress for previews and downloads.
- **Seams to keep clean now:** storage adapter (local disk to R2/S3), queue adapter (in-process to Redis or a broker), model runtime adapter (CPU to GPU worker), tenant identifiers everywhere.
- **Natural plan limits:** number of watched channels, number of Hot slots, clip retention days, maximum resolution, auto-publish integrations, team seats.
- **Strategic point:** a service that records and republishes other people's streams carries platform-terms and rights risk. A streamer-consented model (the streamer connects their own channel and gets their own highlights) gives cleaner chat access, clear permission and a stronger business. Consider it as the commercial model even if public streams are used for R&D.

---

## 17. Risks

- **Platform terms and unofficial endpoints:** chat and HLS access can break or be restricted without notice. Keep each collector isolated and replaceable.
- **Rights:** reposting clips without permission can cause takedowns, strikes or demonetization (including YouTube reused-content rules). Keep permission and credit fields in the data model. Prefer commentary or transformative edits and streamer consent.
- **Free-tier volatility:** free VMs, databases and IDE quotas can be reduced, reclaimed or paused. Keep everything reproducible from Docker and backups.
- **GTA VI novelty:** HUD, text and viral patterns will shift. Prefer learned features over hard-coded templates and retrain often.
- **Label scarcity:** quality depends on labels in the early weeks. Mitigate with strong Phase 1 rules and active learning.
- **Hype claims:** income figures in social posts are unverified; do not build business assumptions on them.

---

## 18. Open decisions (answer with evidence or ask the user)

- **Q1:** Are free official platform APIs (Twitch Helix, YouTube Data) acceptable, or must everything be keyless? This decides how easily positives can be bootstrapped from existing clips.
- **Q2:** Where does the worker run: user's PC, a free cloud VM, or both?
- **Q3:** Does the user have a GPU machine for R&D?
- **Q4:** Is Facebook in scope for the MVP, or deferred?
- **Q5:** Studio: build in-house, or embed/fork OpenCut (license permitting)?

---

## 19. Provenance and verification status

- User-provided: goal, parameter list, constraints, the original `implementation_plan.md`, the X post text.
- Researched on 22 Nov 2026 via web search: repo descriptions in 12.1 (from search snippets, not code review), Antigravity pricing/limits in Section 13 (conflicting sources noted).
- From general knowledge, not checked in this session: tool capabilities in Sections 6 and 11 (streamlink, yt-dlp, YAMNet, MediaPipe, faster-whisper, LightGBM, etc.), free-tier allowances in Section 8, and the Twitch/Kick/YouTube connection methods. Verify during Phase 0.
- The X post's income and workflow claims are unverified.
