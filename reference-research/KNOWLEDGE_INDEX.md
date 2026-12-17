# KiwaStudio Reference Research Knowledge Index

Permanent engineering knowledge base built from deep source-code reverse-engineering of **15 open-source repositories** across clipping engines, chat replay downloaders, video perception tools, and short-form hook/editing workflows.

> **Mandatory for Future Coding Agents**: Before modifying KiwaStudio's viral moment discovery, candidate scoring, boundary refinement, or long-stream pipeline, read [VIRAL_MOMENT_ENGINE_PLAYBOOK.md](./kiwa-synthesis/VIRAL_MOMENT_ENGINE_PLAYBOOK.md).

---

## Navigation

### 1. Core Playbook & KiwaStudio Synthesis
- **[VIRAL_MOMENT_ENGINE_PLAYBOOK.md](./kiwa-synthesis/VIRAL_MOMENT_ENGINE_PLAYBOOK.md)** — Permanent engineering principles, 8-stage high-recall pipeline, scoring/fusion math, boundary refinement, efficiency rules, and lessons learned.

### 2. Comparative Analysis
- **[cross-repo-matrix.md](./comparative-analysis/cross-repo-matrix.md)** — Full 15-repository comparison matrix (architecture, detection, transcript, audio, video, chat, hook evaluation, context preservation, scoring, dedup, tests, licensing, and KiwaStudio relevance).

### 3. Deep-Dive Repository References
- **[openshorts-summary.md](./repositories/openshorts-summary.md)** (`mutonby/openshorts`, MIT) — 2-pass LLM transcript windowing (`90s/30s`), Twitch viewer-clip promotion, `hook_grounding`, `hook_placement`, `reframe_v2`, `osrender` (Rust+CUDA), `transcribe_backends` (Parakeet + Whisper), and `tests/`.
- **[autoclip-summary.md](./repositories/autoclip-summary.md)** (`zhouxiaoka/autoclip`, MIT) — 1-pass `clip_finder` (Q&A completeness), `quality.py` `refine_timeline` + duration profiles, `game_highlights.py` (VAD + 2s/16s RMS peaks + chapter scan), OBS WebSocket 5.x auto-capture, `framing.py` (YuNet + mouth diff), and `autoclip_intro` demo verification.
- **[opusclip-ecosystem.md](./repositories/opusclip-ecosystem.md)** (`opus-pro/*`, 9 public repos) — `video-perception` (Rust CLI/MCP + PTS-grounded 4-layer observation store + recall-first `scenes.rs`), `reel-runbook` (calibrated 9-dimension hook rubric, `analyze.py`, `readability.py`, planted-defect tests), `opus-skills`, `opusclip-mcp`, `opusclip-video-tools`, `ai-producer-plugin`, `reelmakeeasy`, `NO-FOMO`, `the-discord-bot`.
- **Earlier 6-Repo Research** (in session scratch `reference-research/`): `guleriaakshit/clipper` (MIT), `davidkamere/clipper` (No License), `75ohmantenna/chat-downloader-fork` (MIT), `lay295/TwitchDownloader` (MIT), `909808/kickdownloader` (MIT), `sidgaikwad/stream-clipper` (Private/No License).
