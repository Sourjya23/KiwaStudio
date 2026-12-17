# Audio Processing & Loudness Mastering

Grounded in `mutonby/openshorts` (`ffmpeg_utils.py`, `pro_mode.py`), `kajisho5/ffmpeg-skill` (`gotchas.md`), `zhouxiaoka/autoclip` (`article-en.md`), and KiwaStudio (`opusPolish.ts`, `opusEngine.ts`).

## 1. Loudness Target & True Peak Ceiling
- **Standard Social Target:** `-14 LUFS`, `LRA = 11`.
- **Critical True Peak Fix (`openshorts/ffmpeg_utils.py:80-94`):**
  - `loudnorm=I=-14:TP=-1.5:LRA=11` (currently in `opusEngine.ts:1090` & `opusPolish.ts:449`) can overshoot `+0.2 dBTP` after AAC encoding, causing clipping!
  - **Use `loudnorm=I=-14:TP=-2.0:LRA=11`** so AAC encoding always finishes `<= -1.0 dBTP` with zero clipping.
- **Quiet Ambience Guard (`ffmpeg-skill/gotchas.md`):** Never boost ambient/silent tracks below `-40 LUFS` up to `-14 LUFS`.

## 2. Silence Cuts, Profanity Bleeps & SFX Mixing
- **Click-Free Silence Joins (`openshorts/pro_mode.py`):** Apply a **6 ms audio fade-in/out** at every `atrim` + `concat` boundary so silence removal never produces audible pops.
- **Auto-Ducked SFX (`opusPolish.ts`):** Duck background music/SFX under active speech (`sidechaincompress` or `-14 dB` bed), and align 1 kHz profanity bleeps strictly to word-level `startSec..endSec` spans.
