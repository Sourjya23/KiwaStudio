# FFmpeg Operations & Filtergraph Rules

Grounded in `kajisho5/ffmpeg-skill` (`workflow.md`, `gotchas.md`), `mutonby/openshorts` (`ffmpeg_utils.py`), and KiwaStudio (`opusEngine.ts`, `opusPolish.ts`).

## 1. Non-Negotiable Filtergraph Rules
1. **Escape paths or use neutral temp names:** Apostrophes or colons inside filtergraph paths (`movie='...'`, `ass='...'`) break FFmpeg's parser. Always stage or normalize paths cleanly (`openshorts/ffmpeg_utils.py:escape_filter_value`).
2. **Even dimensions always:** H.264 `yuv420p` fails on odd width/height. Always enforce `trunc(iw/2)*2` / `trunc(ih/2)*2`.
3. **VFR -> CFR conforming:** If `probeMedia` shows `r_frame_rate !== avg_frame_rate` (phone/screen recordings), insert `fps=30` or `fps=60` in the video filter chain so audio and video do not drift.
4. **Metadata scrubbing:** Add `-map_metadata -1 -map_chapters -1 -map_metadata:s:v -1 -map_metadata:s:a -1` on export so YouTube chapter/handler tags do not leak into Reels.
5. **Faststart & non-negative PTS:** Always include `-avoid_negative_ts make_zero -movflags +faststart` (`autoclip/video_processor.py`, `streamClipperPlugin.ts`).

## 2. Fast Blurred Backdrop
- Instead of running `gblur` on a full `1080x1920` canvas, downscale to `1/4` (`270x480`), blur, and upscale with `lanczos` (`openshorts/ffmpeg_utils.py:blurred_backdrop`). Cuts CPU ~45% with ~0.995 SSIM.
