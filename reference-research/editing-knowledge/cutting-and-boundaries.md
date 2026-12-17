# Cutting, Timestamps & Boundary Rules

Grounded in `zhouxiaoka/autoclip` (`quality.py`), `mutonby/openshorts` (`pro_mode.py`), `ffmpeg-skill/references/gotchas.md`, and KiwaStudio (`momentFusion.ts`, `opusPolish.ts`).

## 1. Stream-Level Window Selection
- **Dynamic Duration Profiles (`autoclip/quality.py`):** Adapt min/max clip duration to source length (`short <8m`, `medium <30m`, `long >=30m`). For Instagram Reels & Shorts, target **22–45s** for maximum completion; extend to `60–75s` only for complete multi-turn story arcs.
- **Word-Boundary Snapping (`momentFusion.ts`, `autoclip/refine_timeline`):** Never cut mid-word or mid-clause. Snap `startSec` backward to the start of the setup clause and `endSec` forward to the sentence punctuation / pause (`>= 0.25s`).

## 2. Keyframe vs Accurate Cuts
- `-c copy` cuts snap to the nearest earlier keyframe (1–10s off) and can start on a frozen/corrupted frame on B-frame or VFR sources (`ffmpeg-skill/gotchas.md`).
- When cutting final deliverables (`streamClipperPlugin.ts`, `opusEngine.ts`), re-encode cleanly with `-avoid_negative_ts make_zero`.

## 3. Silence Tightening Without Chopping Words
- Current KiwaStudio (`opusPolish.ts`): `minSilenceSec = 0.36`, `keepPauseSec = 0.12`.
- **Competitor Improvement (`openshorts/pro_mode.py`):**
  - Protect word boundaries (`KEEP_BEFORE = 0.13s`, `KEEP_AFTER = 0.10s`, `MIN_KEEP = 0.30s`) so trailing consonants (`-s`, `-t`, `-d`) are never clipped off.
  - Apply **6 ms audio fade-in/out** at every `atrim`/`concat` join to eliminate audible clicks.
