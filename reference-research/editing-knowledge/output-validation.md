# Output Validation & Pixel Inspection

Grounded in `kajisho5/ffmpeg-skill` (`check.py`, `look.py`, `workflow.md`), `zhouxiaoka/autoclip` (`article-en.md`, `quality_report.json`), and KiwaStudio (`opusPerception.ts`, `opusHookAnalyzer.ts`).

## 1. Automated Technical Quality Floor (Run Before Returning `ok: true`)
Every rendered Reel MP4 must pass `probeMedia()` + audio/video checks:
1. **Container & Streams:** Exit code 0, non-empty file (`> 10 KB`), valid `video` stream + `audio` stream (when source has audio).
2. **Format Parity:** Even dimensions (`width % 2 === 0`, `height % 2 === 0`), `yuv420p`, expected aspect (`1080x1920` for Reels/Shorts), constant frame rate (`fps >= 24`).
3. **Duration Parity:** Output duration within `+/- 0.5s` of planned duration (post-trim/silence-cut).
4. **Audio Floor:** Integrated loudness `-14 LUFS +/- 1.5`, true peak `<= -1.0 dBTP`, no dead digital silence (`p10 >= -45 dBFS`).
5. **No Black Intro Frame:** First frame luminance check (`p1 > 10/255`).

## 2. Visual Contact-Sheet Inspection (`look` Pattern)
- Render a 3x2 storyboard contact sheet (`generateStoryboardSheet` in `opusHookAnalyzer.ts`) after any visual edit (crop, split, captions, hook overlay, color grade).
- Verify:
  - No speaker's forehead, chin, or eyes are cropped off.
  - Captions do not collide with faces or TikTok/Reels bottom/right UI overlays.
  - Cover thumbnail matches the edited video's framing and timestamps.
