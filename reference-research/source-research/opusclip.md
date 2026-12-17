# Source Research: `opus-pro` Open-Source Ecosystem & ClipAnything

- **Organization:** `https://github.com/orgs/opus-pro/repositories`
- **Reference Docs:** `https://help.opus.pro/docs/article/9947095-clip-anything` & cloned `opus-pro` repositories (`reelmakeeasy`, `ai-clipper`, MCP & perception helpers)

---

## 1. Core Architectural Patterns from `opus-pro`

1. **Pre-Cut Audio Whisper STT (`stt.py`):**
   - Transcribe the audio *before* or *directly on* the cut segment using local Whisper (`mlx-whisper` / `faster-whisper`) to obtain word-level timestamps (`words[]`) rather than trusting drifted platform auto-captions.
2. **ClipAnything Multimodal Paradigm (`help.opus.pro`):**
   - Goes beyond talking-head transcripts by combining **Visual + Audio + Sentiment + Natural Language Prompting**:
     - Recognizes objects, on-screen actions, visual text, non-speech audio cues (cheering, laughter, glass breaking, screaming), and emotional shifts.
     - Supports **Prompted Scene Search** (*"Find all laughing reactions"*, *"Show when they unbox the product"*) and **Multi-Scene Compilation** (stitching related scenes into one reel).
   - **Boundary Rule:** ClipAnything prompts select *what* to clip, never manual color/aspect/length overrides (which belong to Brand Kits & Studio presets).
3. **Editing Script & Readability Scoring:**
   - Treats edits as structured operations (`EditingOp`: trim, censor, caption style, text overlay) applied deterministically before final render.
   - Scores transcript readability and hook punchiness (`0–99`) using concrete specificity rather than vague filler.

---

## 2. Reusability Assessment for KiwaStudio

- **Already Adopted in KiwaStudio:** Pre-cut `mlx-whisper` STT, multi-signal fusion, Brand Kits, editing script ops, and readability scoring.
- **Next Improvisation Opportunity:** Add local multimodal **ClipAnything** prompting (matching visual keyframes + audio sentiment bursts + transcript semantics + multi-scene compilation) with `$0` API cost.
