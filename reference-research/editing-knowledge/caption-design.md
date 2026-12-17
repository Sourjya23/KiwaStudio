# Caption Design, Sync & Safe Zones

Grounded in `mutonby/openshorts` (`subtitles.py`, `burned_subtitles.py`), `kajisho5/ffmpeg-skill` (`gotchas.md`), and KiwaStudio (`opusCaptions.ts`, `CaptionSyncVisualizer.tsx`, `opusEngine.ts`).

## 1. Caption Ordering & Rendering Architecture
- **Always caption AFTER crop/resize (`ffmpeg-skill/gotchas.md`):** Text burned before `fit`/`crop` lands off-frame or scales softly.
- **KiwaStudio Gap to Fix:** `opusEngine.ts:516,544` caps Pillow PNG overlays at 26 cues / 42 words and chains `N` separate `-i` PNG inputs. Replace with single-pass **ASS subtitle filtering** (`libass` / `ass=...`, `WrapStyle: 2`, `PlayResY: 288`).
- **Inactive Word Dimming (`openshorts/subtitles.py`):** Dim inactive words by scaling RGB brightness rather than alpha (because `libass` draws outline *under* fill, making transparent fills look muddy).

## 2. Platform Safe Zones & Split-Screen Placement
- **Bottom / Right UI Obstruction:** TikTok, Reels, and Shorts cover the bottom ~20% (`SAFE_MARGIN_V >= 43` on `PlayResY: 288`, ~15–20%), right column (`~14%`), and top ~12%.
- **2-Speaker Split Rule (`openshorts/subtitles.py`):** On `dual-speakers` (`9:16-split`), place captions centered on the **seam (`y = 50%`, `{\an5}`)** — never at `yPct = 74` over the bottom speaker's face!

## 3. Audio-Locked English Sync
- Prefer local `mlx-whisper` directly on the cut MP4 audio (`streamClipperPlugin.ts`) so captions never inherit `yt-dlp` keyframe drift.
- Never alter or paraphrase spoken cue words; if a line is too long, reduce font size or wrap to `maxWords <= 4`.
- Non-Latin / emoji safety: use `libass` with explicit system/bundled bold fonts; strip unsupported tofu glyphs on English-only Reels.
