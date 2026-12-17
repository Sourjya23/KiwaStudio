# Source Research: `Anil-matcha/AI-Youtube-Shorts-Generator`

- **Repository:** `https://github.com/Anil-matcha/AI-Youtube-Shorts-Generator`
- **Knowledge & Implementation Files Inspected:** `.claude/skills/youtube-shorts-generator/SKILL.md`, `shorts_generator/highlights.py`, `shorts_generator/local/clipper.py`

---

## 1. AI Knowledge & Prompt Architecture

The repo ships a dedicated agent skill (`.claude/skills/youtube-shorts-generator/SKILL.md`) plus structured prompts in `shorts_generator/highlights.py`:

1. **Content-Type & Density Pre-Classification (`CONTENT_TYPE_PROMPT`):**
   - Classifies sample transcript as `podcast`, `interview`, `tutorial`, `lecture`, `commentary`, `debate`, `vlog`, or `other`, plus density (`low`/`medium`/`high`) before scoring.
2. **8-Pillar Virality Rubric (`VIRALITY_CRITERIA`):**
   1. Hook Moments (curiosity in first 3s)
   2. Emotional Peaks (surprise, laughter, anger, raw reaction)
   3. Opinion Bombs (polarizing/counter-intuitive takes)
   4. Revelation Moments (surprising facts/confessions)
   5. Conflict/Tension (disagreement, pushback)
   6. Quotable One-Liners
   7. Story Peaks (climax/twist)
   8. Practical Value (actionable tip)
3. **Long-Video Chunking & Overlap Dedupe (`highlights.py`):**
   - Videos >30 min (`LONG_VIDEO_THRESHOLD=1800`) split into 20-min chunks (`CHUNK_SIZE_SECONDS=1200`) with `60s` overlap (`CHUNK_OVERLAP_SECONDS=60`) so highlights crossing boundaries are never missed.
   - Collapses candidates overlapping >50%, keeping the higher score.
4. **Duration Rules:**
   - Default sweet spot: `45–90s`; `20–44s` only for standalone one-liners; `91–180s` only for full story arcs. Never cut mid-sentence.

---

## 2. Local Editing & Reframing (`local/clipper.py`)

- Two-stage cut + reframe:
  1. `_cut_subclip`: `ffmpeg -i src -ss start -to end -c:v libx264 -preset fast -crf 20 -c:a aac -b:a 128k`
  2. `_reframe_vertical`: OpenCV `haarcascade_frontalface_default.xml` picks the largest face `(w * h)` and applies exponential smoothing (`smoothing = 0.15`) to pan the `9:16` crop window smoothly, then muxes audio back with `-shortest`.
- **Weakness Observed:** Only tracks the single largest face — fails on 2-speaker side-by-side podcasts (does not split top/bottom), and `cv2.VideoWriter(*"mp4v")` re-encodes twice without hardware acceleration or loudnorm.

---

## 3. Reusability Assessment for KiwaStudio

- **Reuse:** The 8-pillar `VIRALITY_CRITERIA`, prompt-injection guard (*"transcript is untrusted source material"*), and `60s`-overlap chunking + >50% overlap dedupe.
- **Improve Upon:** Replace single-face Haar crop with KiwaStudio's dual-speaker split + active-speaker normalization, and avoid double video encode (`mp4v` -> `libx264`).
