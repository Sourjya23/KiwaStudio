# KiwaStudio Permanent Reel Editing Playbook

> **Audience:** Future AI coding agents and engineers maintaining KiwaStudio.
> **Purpose:** Teach exact, battle-tested editing rules grounded in KiwaStudio's codebase (`src/server/*`) and reverse-engineered from `kajisho5/ffmpeg-skill`, `mutonby/openshorts`, `zhouxiaoka/autoclip`, `Anil-matcha/AI-Youtube-Shorts-Generator`, and `opus-pro`.

---

## 1. Core Philosophy (Read First)

1. **Moment > Polish:** AutoClip's 158-short empirical study (`2026-10-what-drives-views`) proves **moment selection, a visual/spoken hook in the first 1.5s, and a concrete title** drive views. Fancy zooms and captions are a **quality floor**, never a rescue for a weak clip.
2. **Never Edit Blindly:** Always `probeMedia()` first, follow the canonical filter chain order, scrub source metadata, and validate the output file before returning `ok: true`.
3. **Never Trust External Captions Alone:** Cut MP4s with `yt-dlp --download-sections` + FFmpeg can shift 1–4s on keyframes. Always prefer local `mlx-whisper` STT on the actual cut MP4 audio (`streamClipperPlugin.ts`), or calibrate external cues to detected speech onset.
4. **Never Slice Faces Off:** Center-cropping `16:9` to `9:16` drops 70% of horizontal width (`ffmpeg-skill/gotchas.md`). Always detect faces/speakers first; on 2-speaker podcasts, stack top/bottom (`dual-speakers`) or use full `16:9` over a blurred backdrop (`opusCoverGenerator.ts`).

---

## 2. Canonical Editing Pipeline Order

Follow `ffmpeg-skill/references/workflow.md` Step 4 adapted to KiwaStudio:

```
1. Probe & Precheck    -> probeMedia() (duration, fps, VFR, HDR/BT.2020, audio streams)
2. Cut / Trim          -> accurate re-encode if VFR or >0.5s keyframe snap; -avoid_negative_ts make_zero
3. Cold-Open & Silence -> extract/dedupe hook cleanly; cut dead air >=0.36s with 6ms audio crossfades
4. Reframe / Fit       -> pass through if already 9:16; else dual-speakers / track-speaker / blur-pad
5. Burned-Sub Guard    -> crop bottom <=24% only when real lower burned captions collide
6. Captions & Hooks    -> render AFTER crop/resize; place hooks away from foreheads & UI safe zones
7. Audio Mastering     -> profanity bleep + auto-ducked SFX + loudnorm=I=-14:TP=-2.0:LRA=11
8. Encode & Scrub      -> H.264 High, yuv420p, bt709, -movflags +faststart, METADATA_SCRUB
9. Validate Output     -> probeMedia() check + pixel contact sheet inspection
```

---

## 3. Known KiwaStudio Flaws to Fix Next (Priority Order)

1. **Reframing (`opusReframe.ts`):** Currently uses `isSkinRgb` heuristic on `160x90` frames, unnormalized raw pixel diffs between left/right speakers, and static `{x:0, w:0.5}` / `{x:0.5, w:0.5}` `dualCrops`. Upgrade to OpenCV/MediaPipe face-box detection + percentile-normalized mouth activity + audio floor gate (`0.18`).
2. **Cold-Open Hook (`opusEngine.ts`):** Currently prepends `[vhook]` onto the *full* `[vbody]` (playing the hook twice) and leaves `[0..hookDur]` uncaptioned. Fix by trimming/deduping body or copying the hook's own cues to `[0..hookDur]`.
3. **Captions (`opusEngine.ts`):** Caps Pillow PNG overlays at 26 cues / 42 words and places split captions at `yPct=74` (over bottom speaker's face). Switch to single-pass ASS (`openshorts/subtitles.py`), center split captions on the seam (`y=50%`, `{\an5}`), and remove default dark `bgOpacity` box unless requested.
4. **Loudnorm (`opusEngine.ts`, `opusPolish.ts`):** Both use `TP=-1.5`, which clips `+0.2 dBTP` after AAC encoding (`openshorts/ffmpeg_utils.py`). Change to `TP=-2.0` and add `METADATA_SCRUB`.
5. **Silence Cuts & Zooms (`opusPolish.ts`):** Add 6ms audio crossfades at `atrim` joins, protect trailing word consonants (`KEEP_BEFORE=0.13`, `KEEP_AFTER=0.10`), drop zooms when `burnCaptions=true`, and anchor zoom Y at `0.45` / `HEAD_TOP=0.135`.
6. **Instagram Publish (`instagramPublisher.ts`):** Render 4K cover from `finalVideoPath` (post-edit) rather than `sourceVideoPath`, validate output quality floor before upload, and require explicit opt-in before uploading private media to third-party temp hosts.

---

## 4. Detailed Topic Guides

- [ffmpeg-operations.md](./ffmpeg-operations.md)
- [cutting-and-boundaries.md](./cutting-and-boundaries.md)
- [hook-placement.md](./hook-placement.md)
- [context-preservation.md](./context-preservation.md)
- [vertical-reframing.md](./vertical-reframing.md)
- [caption-design.md](./caption-design.md)
- [audio-processing.md](./audio-processing.md)
- [rendering-quality.md](./rendering-quality.md)
- [output-validation.md](./output-validation.md)
- [tool-contracts.md](./tool-contracts.md)
