# Source Research: Other High-Star AI Video Editing Projects

Verified high-star open-source repositories offering reusable agentic video production patterns:

---

## 1. `harry0703/MoneyPrinterTurbo`
- **Stars / License:** ~142k–147k+ stars, MIT License
- **Architecture:** Dual interface (Streamlit UI + FastAPI batch REST API) with modular LLM script/keyword generation, stock asset retrieval, TTS voiceover, and FFmpeg/MoviePy assembly.
- **Key Lesson for KiwaStudio:** Clean separation between **presentation**, **API job router**, and **render workers**, plus automated subtitle timing correlation and background music audio-ducking.

---

## 2. `heygen-com/hyperframes`
- **Stars / License:** ~93.6k stars, Apache-2.0 License
- **Agent Knowledge Pattern (`.agents/skills/hyperframes/SKILL.md`):**
  - Teaches coding agents deterministic HTML/CSS/GSAP-to-MP4 rendering via explicit CLI contracts (`npx hyperframes init`, composition validation, timeline rendering).
- **Key Lesson for KiwaStudio:** Treat animated overlays, lower-thirds, and intro cards as deterministic, testable compositions with strict schema validation rather than ad-hoc filter strings.

---

## 3. `OpenMontage` (`calesthio/OpenMontage` / `OpenMontageInc/OpenMontage`)
- **Stars / License:** ~72k–81.5k+ stars, AGPL-3.0 License *(note copyleft license — study patterns only, do not copy code)*
- **Agent Knowledge Pattern (`SKILL.md` library):**
  - Orchestrates multi-stage video production across specialized skills (scripting, asset sourcing, TTS, Remotion/HyperFrames rendering, and post-production FFmpeg loops).
- **Key Lesson for KiwaStudio:** Modular per-capability `SKILL.md` + verification loops prevent AI agents from hallucinating FFmpeg flags or skipping output checks.

---

## 4. `remotion-dev/remotion`
- **Role:** Programmatic React-to-MP4 video rendering engine (free for individuals / teams up to 3 employees; commercial company license required above that).
- **Key Lesson for KiwaStudio:** Spring-animated word-pop captions and data-driven overlays are cleanest when driven by structured JSON cues + predictable layout templates.
