# Vertical Reframing & Subject Tracking

Grounded in `mutonby/openshorts` (`active_speaker.py`, `split_layout.py`, `camera_inset.py`, `reframe_v2.py`), `AI-Youtube-Shorts-Generator` (`local/clipper.py`), and KiwaStudio (`opusReframe.ts`, `opusCoverGenerator.ts`).

## 1. Layout Decision Matrix
1. **`source_already_fits()` (`openshorts/reframe_v2.py`):** If input is already `9:16` (or within tolerance), pass through without re-cropping.
2. **2-Speaker Podcast (`dual-speakers`):**
   - Trigger when 2 faces coexist (`>= 50%` of scene frames) with horizontal separation `>= 0.20` and face width `>= 0.045`.
   - **KiwaStudio Fix:** Center each half-panel (`1080x960`) on the **actual detected speaker X/Y center**, NOT static `{x:0, w:0.5}` / `{x:0.5, w:0.5}`!
3. **Webcam + Gameplay (`facecam-split`):**
   - Detect corner-anchored inset (`MAX_SUBJECT_HEIGHT = 0.35`, `MAX_CENTRE_SPREAD = 0.05`) -> place facecam cleanly in top third, gameplay in bottom two-thirds.
4. **Single Speaker (`track-speaker` / `active-speaker`):**
   - Smooth horizontal crop tracking (`smoothing = 0.15`) anchored with `HEAD_TOP = 0.135` headroom.
   - When switching between left/right speakers, normalize each speaker's mouth motion onto their own 20th–80th percentile range + audio floor `0.18` + `min_hold = 1.2s` so brighter/larger faces don't hijack every cut.
5. **Wide Scene / Slides (`general_filtergraph`):**
   - Never blind-crop 70% of width (`ffmpeg-skill/gotchas.md`). Render uncropped `16:9` centered (`~42%` height) over a `1/4`-res Gaussian blurred backdrop.
