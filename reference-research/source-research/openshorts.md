# Source Research: `mutonby/openshorts`

- **Repository:** `https://github.com/mutonby/openshorts`
- **Knowledge & Source Files Inspected:** `CLAUDE.md`, `AGENTS.md`, `gemini_worker.py`, `mcp_server.py`, `hook_grounding.py`, `hook_placement.py`, `active_speaker.py`, `layout_picker.py`, `split_layout.py`, `camera_inset.py`, `burned_subtitles.py`, `edit_builder.py`, `ffmpeg_utils.py`, `subtitles.py`, `pro_mode.py`, `reframe_v2.py`, `gpu_render.py`

---

## 1. Candidate Selection & Hook Engineering

- **2-Second Cold-Viewer Test (`SCORE_PROMPT_TEMPLATE`):** Every ~90s window is scored 0–100 assuming a cold viewer with zero prior context, boosted by `viewers_clipped` / `viewer_clip_views`.
- **`STANDS ALONE` Rule (`DETAIL_PROMPT_TEMPLATE`):** Never open on pronouns (`"he"`, `"that"`, `"it"`) or contextless answers — move `start` earlier to include the setup question, never cut the payoff.
- **Hook Playbook:** Hooks must be `<= 10` words, naming a concrete fact, number, or tool inside the clip (never generic topic summaries).
- **Visual Hook Grounding (`hook_grounding.py`):** If `screencast`/`wide`/`inset` covers `>= 25%` of the clip, sample 3 frames at `1024px` (skipping frame 0) and rewrite the hook from what is *actually* visible on screen.

---

## 2. Production-Grade Editing & Reframing Rules

1. **Active Speaker Normalization (`active_speaker.py`):**
   - `WINDOW_SECONDS=0.4`, `AUDIO_FLOOR=0.18` (8kHz mono RMS vs scene peak), `mouth_region = y + 0.72*h`.
   - `normalise_activity()` maps each speaker's mouth motion to their own 20th–80th percentile range (`MIN_MARGIN=0.15`, `hold(min_windows=3)` >=1.2s) so a larger/brighter face never dominates falsely.
2. **Split & Inset Geometry (`split_layout.py`, `camera_inset.py`):**
   - Dual-speaker split requires `MIN_COEXISTENCE=0.5`, `MIN_SEPARATION=0.20`, `MIN_FACE_WIDTH=0.045`, `MIN_SCENE_SECONDS=2.5`, `SPLIT_TIGHTNESS=0.8`.
   - Webcam inset checks corner anchor stability (`MAX_CENTRE_SPREAD=0.05`, `MAX_SUBJECT_HEIGHT=0.35`).
3. **Hook Placement Without Covering Faces (`hook_placement.py`):**
   - Grows face boxes upward (`y0 - 0.6*h`) to protect forehead/hair (`HEAD_TOP=0.135`).
   - Avoids `TOP_MARGIN=0.06`, `BOTTOM_UI=0.80`, `BOTTOM_CAPTIONS=(0.70, 0.88)`, `SEAM_CAPTIONS=(0.42, 0.58)`.
4. **ASS Subtitles & Split Seam (`subtitles.py`):**
   - Single `ass` filter (`PlayResY: 288`, `SAFE_MARGIN_V=43` ~15% bottom margin, `WrapStyle: 2`).
   - On `SPLIT` clips, centers captions on the seam (`{\an5}` at `y ~50%`) instead of over the bottom speaker's face!
   - Dims inactive words via RGB scaling (`_dim_hex_color`) rather than alpha (because libass draws outline underneath fill).
5. **FFmpeg Audio & Mastering (`ffmpeg_utils.py`, `pro_mode.py`, `edit_builder.py`):**
   - **`LOUDNORM_FILTER = "loudnorm=I=-14:TP=-2.0:LRA=11"`** (measured `TP=-1.5` clipped `+0.2 dBTP` after AAC encode!).
   - **`METADATA_SCRUB`** strips source chapter/handler tags.
   - **6 ms audio crossfade** at silence cut joins (`KEEP_BEFORE=0.13`, `KEEP_AFTER=0.10`, `MIN_SILENCE=0.36`, `MIN_KEEP=0.30`).
   - **Drop zooms when `has_captions=True`** (`edit_builder.py`) and anchor zooms at `ZOOM_CENTER_Y=0.45` / `HEAD_TOP=0.135`.
   - **`source_already_fits()`** passes existing `9:16` videos through untouched.

---

## 3. MCP Tool Contracts (`mcp_server.py`)

Exposes stateless Streamable-HTTP `/mcp` tools with `readOnlyHint`, `destructiveHint`, `openWorldHint`, `confirm_rights` gate, and `recut_clip` + `add_subtitles` presets (`default`, `hormozi`, `pill`, `lime`, `oneword`, `cine`, `clean`).
