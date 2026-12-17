# Hook Selection, Grounding & Placement

Grounded in `mutonby/openshorts` (`hook_grounding.py`, `hook_placement.py`, `gemini_worker.py`), `autoclip` (`2026-10-what-drives-views`), and KiwaStudio (`opusEngine.ts`, `opusHookAnalyzer.ts`).

## 1. Hook Content Rules (`openshorts/gemini_worker.py`, `autoclip`)
- **2-Second Cold-Viewer Test:** Assume the viewer has zero prior context. The first `1.5s–2.0s` must have a visual face/event AND a concrete curiosity trigger.
- **Hook Headline Limits:** Maximum **6–10 words** naming a concrete fact, number, or stakes inside the clip (`"WHY MORE MONEY NEVER MAKES YOU RICH"`), never a generic topic label (`"Raj Shamani Podcast Clip"`).
- **Visual Hook Grounding (`hook_grounding.py`):** If `>= 25%` of the clip is a screencast, wide shot, or inset, sample frames and ground the hook text in what is *actually visible* on screen.

## 2. Hook Placement & Face Avoidance (`hook_placement.py`)
- **KiwaStudio Gap:** `opusEngine.ts:507` hardcodes `yPct: 14`, which overlaps the top speaker's forehead in `9:16-split` and `track-speaker`.
- **Correct Rule:**
  1. Grow detected face boxes upward (`y0 - 0.6 * face_h`) to protect forehead and hair (`HEAD_TOP = 0.135`).
  2. Avoid platform UI zones (`TOP_MARGIN = 0.06`, `BOTTOM_UI = 0.80`) and caption zones (`BOTTOM_CAPTIONS = 0.70..0.88`, `SEAM_CAPTIONS = 0.42..0.58`).
  3. Shrink scale (`1.0 -> 0.85 -> 0.72`) only if needed to keep face overlap cost `<= 0.08`.

## 3. Cold-Open Hook Stitching (`opusEngine.ts` Fix)
- When enabling `coldOpenHook` at `t = 0`:
  - Copy the hook segment's own `WordCue[]` onto `[0 .. hookDur]` before shifting body cues by `+hookDur`, so the opening 2 seconds are never blank/uncaptioned.
  - Ensure `[vhook]` and `[vbody]` do not create an awkward duplicate jump if the hook came from `t < 4s`.
