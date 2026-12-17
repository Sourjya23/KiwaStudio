# Rendering Quality & Codec Standards

Grounded in `zhouxiaoka/autoclip` (`video_processor.py`), `kajisho5/ffmpeg-skill` (`gotchas.md`), `mutonby/openshorts` (`ffmpeg_utils.py`), and KiwaStudio (`opusEngine.ts`, `opusCoverGenerator.ts`).

## 1. Deliverable Video Profile (Reels, Shorts & Playback Safety)
- **Resolution:** `1080x1920` (vertical `9:16`), `1080x1080` (`1:1`), `1920x1080` (`16:9`).
- **Codec & Color:** H.264 High Profile (`libx264` or hardware `h264_videotoolbox` / `h264_nvenc`), `yuv420p`, `bt709` color tags.
- **Bitrate / CRF:** `CRF 17–18` (or `8–12 Mbps` target) with `-sws_flags lanczos` scaling so Instagram/YouTube re-compression does not blur faces or text.
- **Frame Rate:** Conformed CFR (`30` or `60` fps matching source via `fps` filter when VFR is detected).
- **Web/Mobile Container:** `-movflags +faststart -avoid_negative_ts make_zero` + `aac` stereo `44.1kHz/48kHz` (`128k–192k`).

## 2. 4K Thumbnail / Cover Profile
- **Vertical Reels Cover:** `2160x3840` (`9:16-4k`) or `1080x1920` JPEG (`quality=94`), Lanczos upscaling + subtle contrast/saturation boost (`1.10` / `1.14`).
- **YouTube Thumbnail:** `3840x2160` (`16:9-4k`) or `1280x720`.
- **Note for Instagram Graph API (`instagramPublisher.ts`):** When attaching `cover_url`, keep JPEG `<= 8 MB` and ensure the cover is generated from the **final edited/reframed MP4** rather than the raw unedited source.
