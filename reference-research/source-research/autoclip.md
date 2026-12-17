# Source Research: `zhouxiaoka/autoclip`

- **Repository:** `https://github.com/zhouxiaoka/autoclip`
- **Knowledge & Source Files Inspected:** `CLAUDE.md`, `AGENTS.md`, `skills/autoclip/SKILL.md`, `backend/prompt/*`, `backend/pipeline/quality.py`, `backend/pipeline/step1_outline.py`–`step6_video.py`, `backend/utils/video_processor.py`, `backend/mcp_server.py`, `docs/MCP.en.md`, `docs/research/2026-10-what-drives-views/article-en.md`

---

## 1. Pipeline & Quality Control (`quality.py`, `step1`–`step6`)

- **6-Stage Pipeline:** `OutlineExtractor` -> `TimelineExtractor` -> `ClipScorer` -> `TitleGenerator` -> `ClusteringEngine` -> `VideoGenerator`.
- **Dynamic `DurationProfile` (`quality.py`):** Adapts min/max clip length by source VOD duration (`short <8m`, `medium <30m`, `long >=30m`) rather than hardcoding one duration.
- **Word-Boundary Snapping (`refine_timeline`):** Snaps LLM timestamps to SRT cue boundaries (`_snap_start`/`_snap_end`), merges adjacent short/overlapping segments, and emits `quality_report.json`.
- **`align_scores` Fallback:** Aligns scores by `id` then normalized `outline` so a single count mismatch never discards an entire chunk; `select_clips` enforces `min_keep`.

---

## 2. Empirical Retention Findings (`2026-10-what-drives-views/article-en.md`)

Based on AutoClip's analysis of 158 shorts:
1. **What actually drives views:** Moment selection, strong in-point (**face or key event in the first 1.5s**), and specific concrete titles (not clickbait).
2. **Quality floor (hygiene):** `-14 LUFS +/- 1`, `TP <= -1 dBTP`, no digital silence (`p10 >= -45 dBFS`), black level check (`p1 <= 10/255`), and no text overlay touching faces. Stylized zooms/captions alone do not rescue weak moment selection.

---

## 3. Playback-Safe Encoding & Cover Pipeline

- **`video_processor.py` (`build_extract_clip_command`):** Always re-encodes to H.264 `libx264` + `yuv420p` + `aac` + `-avoid_negative_ts make_zero` + `-movflags +faststart` so browsers and WebViews never hit HEVC or edit-list black intro frames.
- **Cover Pipeline (`cover.py`, `cover_planner.py`, `cover_brief.py`, `cover_fidelity.py`):** Grounds cover headlines in the clip's transcript (`cover_brief.py`) and preserves real speaker frames (`crop_grade_text_only` default).
