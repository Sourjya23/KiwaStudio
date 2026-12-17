# AutoClip (`zhouxiaoka/autoclip`) — Source-Code Reverse-Engineering

- **Repository**: `https://github.com/zhouxiaoka/autoclip` (MIT License, v1.6.2)
- **Demo Website Verified**: `https://zhouxiaoka.github.io/autoclip_intro/` (verified real videos `autoclip-promo-en-1080p.webm`, `workflow-55s.mp4`, `jensen-dwarkesh/01.mp4` vs simulated HTML UI mockups on `/features/game-streams/`).
- **Stack**: Python FastAPI + SQLAlchemy + Celery/Redis (or desktop threadpool) + Tauri v2 Rust desktop shell + React/AntD frontend + MCP server (`autoclip-mcp`).

---

## 1. Full-Transcript Moment Selection (`clip_finder.py` & `quality.py`)
1. **One-Pass Selector (`backend/pipeline/clip_finder.py`)**:
   - Formats transcript as compact `id|time|text` (~40% fewer tokens than raw SRT).
   - **Chunking (`windows()`, `L111-128`)**: Cloud models use `3600s` (60-min) windows with `240s` (4-min) overlap and `70,000` char cap; local models use `1200s` (20-min) with `80s` overlap and `12,000` char cap. Runs chunks in parallel.
   - **Q&A & Viewpoint Completeness Prompt (`L90-103`)**: Explicitly instructs the model to start at the first sentence of the question/viewpoint and end only when the answer finishes (never mid-sentence, never ending on the host's *next* question).
   - **Duration Profiles (`quality.py:L120-149`)**:
     - `short` (`<8m`): `min=10s`, `target=(30,90)s`, `max=150s`
     - `medium` (`8-30m`): `min=45s`, `target=(60,180)s`, `max=300s`
     - `long` (`>=30m`): `min=90s`, `target=(120,360)s`, `max=480s`, `max_clips=max(12, 16*hours)`
   - **Programmatic Timeline Refinement (`quality.py:refine_timeline`, `L311-470`)**:
     - Snaps start/end to SRT cue boundaries within `3.0s`.
     - Resolves overlaps (`>=0.5` merge, `<0.5` shift start to next cue).
     - Enforces `min_clip_sec` (extends forward then backward within `5.0s` gap) and `max_clip_sec` (trims at cue boundary).
   - **Selection (`select_clips()`, `L582-616`)**: Keeps `score >= 0.7`, backfills up to `min_keep` (`selected_by="fallback"`), caps at `max_clips`.

---

## 2. Live Replay, OBS Auto-Capture & Game Highlights
- **OBS WebSocket 5.x Auto-Capture (`backend/services/obs/listener.py`, `session.py`, `worker.py`)**:
  - `Monitor` connects to `ws://127.0.0.1:4455`, correlates `StreamStateChanged` + `RecordStateChanged`, locates nearest inward keyframe (`_next_keyframe`), and losslessly trims (`-c copy`) before auto-dispatching to Studio.
- **Twitch & YouTube Channel Ingestion (`backend/services/replay_channels.py`)**:
  - Real OAuth (YouTube PKCE, Twitch Device Code) + archive listing + async `yt-dlp` download; Kick/Discord/Other in `LiveReplayPicker.tsx` are local file-picker/link wrappers.
- **Game Highlights (`backend/services/studio/game_highlights.py`)**:
  - `commentary_evidence()`: Routes between commentary-driven (`>=35%` SRT coverage or `webrtcvad.Vad(3)`) and visual-driven pipelines.
  - `reaction_times()`: `ffmpeg astats` 2 kHz RMS; picks top 4 peaks where **2s RMS / 16s median >= 1.8**, spaced `>= target` seconds apart.
  - **25-frame reaction verification** (`verify_reaction`) + **48-frame chapter HUD scan** (`analyze_game_chapters`) + anti-hallucination regexes (`_INTERPRETATION`, `_FINAL_WIN_CLAIM`) on game outcomes.

---

## 3. Speaker Tracking, Packaging & Covers
- **YuNet + Mouth-Diff Reframing (`backend/services/studio/framing.py`)**: Splits on hard cuts (`0.3`) and dissolves (`0.22`), tracks frontal faces (`YuNet`), attributes active speaker via mouth-box grayscale delta (`>= 4.0`), eases pans (`0.45s`).
- **HTML/Playwright Templates + Auto-Cover (`render.py`, `covers.py`)**: Composites `editorial`/`street`/`news`/`cinema` HTML templates over video + `-14 LUFS` 2-pass normalization + OCR-verified AI/Pillow cover generation.
