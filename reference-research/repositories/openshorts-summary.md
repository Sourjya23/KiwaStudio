# OpenShorts (`mutonby/openshorts`) — Source-Code Reverse-Engineering

- **Repository**: `https://github.com/mutonby/openshorts` (MIT License)
- **Stack**: Python (`faster-whisper==1.2.1`, `nemo-parakeet-tdt-0.6b-v3`, `transnetv2-pytorch`, `scenedetect`, `mediapipe`, `ultralytics`, `google-genai`, `fastapi`, `yt-dlp`) + **Rust + CUDA (`osrender/`)** + Next.js dashboard.

---

## 1. High-Recall 2-Pass Clip Discovery (`clip_selection.py`, `main.py`)
1. **Early Audio Parallelism (`main.py:L3260-L3478`)**: Downloads audio in parallel while video downloads, transcribes immediately, and runs `get_viral_clips` early if speech is dense (`>= 8` words and `>= 5` wpm).
2. **Overlapping Transcript Windows (`clip_selection.py:build_transcript_windows`, `L357-L412`)**:
   - `window_seconds = max(90, int(max_secs * 1.5))`, `overlap_seconds = 30`.
   - Grows segment-by-segment up to `1.25x` so Whisper segments are never split mid-utterance.
3. **Pass 1 — Batch Scoring (`SCORE_PROMPT_TEMPLATE`, `gemini_worker.py:L254-L294`)**:
   - Splits windows into near-equal batches (`score_batches`), scores 0–100, and shortlists `shortlist_target(duration)`: scaled for long VODs via `length_floor(seconds) = int(seconds // 300)` (capped at `60` clips/job).
   - **Twitch Viewer Signal Promotion (`twitch_signals.py:L106-L141`)**: Reserves up to `1/3` of shortlist slots for windows containing high-view Twitch viewer-created clips (`promote_hot_windows`).
4. **Pass 2 — Detailing, Snapping & Deduplication (`main.py:L2800-L2873`, `clip_selection.py`)**:
   - Splits shortlist into groups `<= 10` (`detail_plan`), recovers missing floor clips from unused shortlist windows (`spare`), and trims to `max_clips` by `predicted_score` (`trim_to_best`).
   - **Word Boundary Snapping (`snap_clip_to_words`, `L457-L519`)**: Snaps `start` to nearest word within `1.5s` (`max_lead = 0.35s`) and `end` within `1.5s` (`max_tail = 0.45s`), repairing `< min_duration` or `> max_duration` at word boundaries.
   - **Deduplication (`dedupe_overlapping`, `L415-L454`)**: Sorts descending by `predicted_score` and drops clips overlapping an already-kept clip by `>= 0.25` of the shorter clip.
5. **Sparse-Speech Vision Fallback (`main.get_visual_clips`, `L3034-L3137`)**:
   - Tiles or samples up to `8` `40-min` (`2400s`) stretches at `360p @ 1fps` and runs `VISUAL_PROMPT_TEMPLATE`.

---

## 2. Hook Grounding, Placement & Rendering
- **`hook_grounding.py` (`L61-L185`)**: For `screencast` / `wide` / `inset` clips (`>= 25%` share), samples 3 `1024px` frames and visually regrounds `viral_hook_text` and `video_title_for_youtube_short` via `GROUNDED_HOOK_PROMPT`.
- **`hook_placement.py` (`L33-L245`)**: Samples 6 frames with MediaPipe face detection, expands head box (`-0.6h` top for hair/forehead), avoids `BOTTOM_CAPTIONS (0.70..0.88)` and `SEAM_CAPTIONS (0.42..0.58)`, and tests shrink scales `(1.0, 0.85, 0.72)`.
- **`reframe_v2.py` + `split_layout.py` + `panel_layout.py` + `active_speaker.py` + `camera_inset.py`**:
  - Multi-person layouts (`SPLIT` 2-speaker vstack, `PANEL` 2x2 grid for 3-4 speakers, `INSET` corner webcam + blurred backdrop, `ALTERNATE` mouth-diff + 8kHz audio envelope hard cuts).
- **`osrender/` (Rust + CUDA)**: Single-context NVDEC -> CUDA bicubic/blur/overlay/libass kernels -> NVENC (`SSIM >= 0.97` / byte-identical `framemd5` equivalence tests).
- **`pro_mode.py`**: Talking-head auto-editor removing silences (`>= 0.36s`), inserting beat zoom cuts (`1.6s–4.5s`), and dimming background via `SelfieSegmentation`.
