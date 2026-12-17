# KiwaStudio Viral Moment Engine Playbook

> **Permanent Engineering Guide**: Any agent or engineer modifying viral moment discovery, signal acquisition, candidate scoring, boundary refinement, or long-stream processing in KiwaStudio MUST read this playbook first.

---

## 1. The Fundamental Problem

KiwaStudio must discover **the maximum number of genuinely compelling, hook-worthy moments** from **6–7+ hour livestreams and long-form VODs**—without missing moments because:
- They occur between fixed windows or outside YouTube chapter markers.
- Chat is unavailable (e.g., regular uploaded YouTube videos or Kick Cloudflare blocks).
- The audio is quiet (insightful/funny/controversial moments in a calm podcast) or the speech is sparse (silent gaming clutches).
- A chat reaction lags `5–15s` behind the causal event.
- A clip needs its setup before the punchline or its reaction aftermath after the peak.

**Core Law**:
- **Discovery optimizes for HIGH RECALL** (never drop candidates with harsh early thresholds or pre-scoring overlap pruning).
- **Ranking optimizes for HIGH QUALITY** (corroboration + hook strength + completeness, while still keeping lower-ranked `"review"` tier candidates accessible to the creator).

---

## 2. Architecture: High-Recall Multi-Stage Detection Pipeline

```
Stage 1: Independent Signal Acquisition (Missing one signal NEVER blocks others)
  ├── Chat Replay (Optional): YT live_chat JSON | Twitch GQL parallel chunks | Kick curl_cffi
  ├── Pre-Cut Audio Scan (Optional): yt-dlp -f ba/b -> ffmpeg 16kHz f32le (5s RMS dBFS + 50ms silence)
  ├── Pre-Cut Transcript (Optional): YT json3 captions | local mlx-whisper / Whisper word timestamps
  ├── Platform Metadata (Optional): YouTube Heatmap (Most Replayed) | Chapters
  └── Visual Scene Cuts (Optional, local/sampled): low-threshold select(scene<=0.15) + scdet MAD

Stage 2: Broad Candidate Anchor Discovery (High Recall, Multiple Independent Generators)
  ├── Chat Velocity & Z-Score Spikes (shifted -10s for viewer lag, reaction-categorized)
  ├── Audio Dynamics Peaks (5s RMS >= +6 dB above 10-min rolling median OR 2s/16s >= 1.8x)
  ├── Transcript Semantic Windows (90s overlapping by 30s; hook/question/reaction/turn markers)
  ├── Heatmap Local Peaks (>= 0.45 intensity — recall-first, not just top-3)
  └── Chapter / Scene Transitions (fallback anchors; uniform grid ONLY when all rich signals empty)

Stage 3: Context-Aware Candidate Expansion
  ├── Expand left/right from anchor to natural silence pauses (>= 1.0s) or chat decay (< 1.5x avg)
  ├── Preserve setup before peak and reaction aftermath after peak
  └── Clamp target bounds (15s–65s for Shorts, configurable per target format)

Stage 4: Candidate Fusion & Post-Scoring NMS Deduplication
  ├── Merge nearby anchors across signals within proximity window (<= 20s)
  ├── Track corroboratingSignals[] (e.g. ["chat", "audio", "heatmap", "transcript"])
  └── Deduplicate ONLY AFTER scoring (never pre-prune!) via peakDistance < 45s OR IoU > 0.35

Stage 5 & 6: Quality Assessment & Recall-Preserving Ranking
  ├── Fusion Score: 0.60 * max(subscores) + 0.40 * mean(available_subscores)
  ├── Bonuses: +corroborationBonus (independent signals agreeing) + hookBonus + completenessBonus
  └── Tiering: "top" (>= 75) | "strong" (>= 55) | "review" (< 55) — never silently discard all borderline clips

Stage 7: Boundary Refinement (Before Cutting Video)
  ├── Snap start/end to word timestamps (maxLead=0.35s, maxTail=0.45s within 1.5s search window)
  ├── Snap to sentence/utterance boundaries when within maxDuration
  └── Detect Cold-Open Hook candidate ([peak-15s, peak-2s] max loudness / hook line)

Stage 8: Targeted Clip Cutting & Studio Pipeline
  └── yt-dlp --download-sections (remote) or ffmpeg copy/encode (local) -> existing opusPerception + mlx-whisper 0-latency word sync
```

---

## 3. Critical Engineering Principles (Learned from Reference Repos)

1. **Never Trust `frame_idx / nominal_fps` or Unaligned Timestamps** (`video-perception`):
   - Always normalize decoded timestamps to `PTS-STARTPTS` and track `timing: "aligned" | "estimated" | "unknown"`.
2. **Compensate for Chat Reaction Lag** (`guleriaakshit/clipper`):
   - Viewers react 5–15s *after* the moment happens. Shift chat velocity bins earlier by `10s` (`2 × 5s` bins) before aligning with audio/transcript/heatmap.
3. **Never Use Global Min-Max Audio Normalization** (`davidkamere/clipper` anti-pattern):
   - A single mic bump or loud scream ruins global min-max for the whole 6-hour VOD. Always use a **10-minute rolling median** (`dB - median_10m_dB`) + silence floor (`-35 dBFS`), as proven in `guleriaakshit/clipper` (`AudioScan`), `sidgaikwad/stream-clipper` (`LoudnessDetector`), and `autoclip` (`2s / 16s >= 1.8`).
4. **Never Deduplicate Before Scoring** (`davidkamere/clipper` anti-pattern):
   - Always score every candidate window first, sort descending by score, and then apply Greedy NMS (`IoU > 0.35 || |peakA - peakB| < 45s`).
5. **60/40 Max-Mean Fusion Prevents Single-Signal Erasure** (`guleriaakshit/clipper`):
   - Pure weighted averages penalize clips where only 1 signal fires (e.g., a quiet deadpan joke that explodes chat, or an audio-only scream when chat is missing). `0.60 * max + 0.40 * mean(available)` + corroboration bonus rewards multi-signal spikes without killing strong single-signal moments.
6. **Build Shorts Backwards From Payoff & Snap to Words** (`reel-runbook`, `openshorts`, `autoclip`):
   - Never blindly take the opening 30s of a segment. Anchor on the payoff/peak, preserve the setup/question, cut at word/sentence boundaries (`snap_clip_to_words`), and evaluate the first 3 seconds (`hook_grounding` / `reel-runbook` rubric).
7. **Stream `bestaudio` Before Downloading Gigabytes of Video**:
   - On remote VODs, `yt-dlp -f ba/b` is <5% of video bandwidth and unlocks full-VOD audio RMS + silence + `mlx-whisper` discovery *before* cutting `--download-sections`.
8. **Respect Licenses**:
   - **MIT (pattern & clean adaptation OK)**: `openshorts`, `autoclip`, `video-perception`, `reel-runbook`, `opus-skills`, `ai-producer-plugin`, `guleriaakshit/clipper` (Python), `chat-downloader-fork`, `TwitchDownloader`, `kickdownloader`.
   - **AGPL-3.0 / Proprietary / Unlicensed (DO NOT copy code)**: `reelmakeeasy` (AGPL-3.0), `opusclip-video-tools/plugins/` (Proprietary), `guleriaakshit/clipper/remotion/` (UNLICENSED), `davidkamere/clipper` (No License), `sidgaikwad/stream-clipper` (Private/No License).

---

## 4. Source References Map
- `openshorts`: `clip_selection.py` (`build_transcript_windows`, `snap_clip_to_words`, `dedupe_overlapping`, `shortlist_target`, `length_floor`), `twitch_signals.py` (`promote_hot_windows`), `hook_grounding.py`, `hook_placement.py`, `transcribe_backends.py`, `scene_detection.py`.
- `autoclip`: `backend/pipeline/clip_finder.py` (`windows`, `_dedupe`), `backend/pipeline/quality.py` (`refine_timeline`, `profile_for`, `select_clips`), `backend/services/studio/game_highlights.py` (`reaction_times`, `commentary_evidence`), `backend/services/obs/` (`listener.py`, `worker.py`).
- `opus-pro/video-perception`: `cli/src/commands/scenes.rs` (`select` + `scdet` MAD + `blackdetect`), `cli/src/sample.rs` (`PTS-STARTPTS`), `cli/src/workspace/grep.rs`.
- `opus-pro/reel-runbook`: `skills/hooks/scripts/analyze.py`, `skills/hooks/scripts/readability.py`, `skills/hooks/references/review-rubric.md`, `hook-story-playbook.md`, `tests/hooks/test_analyze.py`.
- `guleriaakshit/clipper`: `clipper/signals.py`, `clipper/spikes.py`, `clipper/hotspot.py`, `clipper/chat/*.py`.
- `TwitchDownloader` / `chat-downloader-fork` / `kickdownloader`: GQL parallel range chat, `AdjustCommentOffsets`, InnerTube stale-page recovery, `curl_cffi` Kick TLS bypass.

---

## 5. Principles Future Developers Must Preserve
1. **No fixed-window-only discovery**: Never fall back to uniform 60s slicing unless *every* rich signal (chat, audio, transcript, heatmap, chapters) returned zero usable data.
2. **Word-level boundary snapping**: Every discovered clip must pass through word/sentence boundary refinement when word timestamps are available.
3. **Graceful degradation**: Failure of any single signal (e.g. Kick 403, missing YouTube `live_chat`, unavailable `mlx-whisper`) must log a warning and continue with remaining signals.
4. **Test with synthetic planted-defect & multi-signal fixtures**: Never rely solely on live network tests; keep deterministic unit tests for anchor fusion, lag shift, rolling-median audio, word snapping, and post-scoring NMS.

---

## 6. Implemented Modules in KiwaStudio

- **`src/server/chatReplay.ts`**: Independent chat replay acquisition (YouTube `yt-dlp live_chat`, Twitch GQL parallel offset slices, Kick `curl_cffi` best-effort) + 5s binning, `-10s` lag shift, 10-min rolling median + MAD z-score, 5 reaction categories, and unique-token diversity.
- **`src/server/audioPrescan.ts`**: Pre-cut audio-only scanner (`yt-dlp -f worstaudio/ba/b` or local `ffmpeg` -> `16 kHz` mono `f32le`) producing 5s max-0.5s RMS dBFS bins, 10-min rolling median baseline, `2s/16s` burst ratio, and `0.25s` silence flags.
- **`src/server/momentFusion.ts`**: High-recall multi-stage discovery & fusion (`runHighRecallMomentFusion`, `snapBoundariesToWords`, `intervalIoU`) scanning 100% of 6–7+ hour streams with context expansion, 60/40 + corroboration scoring, cold-open hook detection, and post-scoring Greedy NMS (preserving `reviewMoments`).
- **`src/server/opusEngine.ts`**: Wired `discoverStreamMoments` (local & remote branches) into `chatReplay.ts`, `audioPrescan.ts`, and `momentFusion.ts`.
- **`src/server/momentFusion.test.ts`**: Deterministic unit tests covering 7-hour recall, `-10s` chat lag, rolling-median mic-bump immunity, and word-boundary snapping.
