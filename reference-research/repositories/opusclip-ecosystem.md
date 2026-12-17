# OpusClip Public Organization Ecosystem (`github.com/orgs/opus-pro`)

Enumerated via GitHub API on `2026-11-27`: **9 public repositories** (`NO-FOMO`, `ai-producer-plugin`, `opus-skills`, `opusclip-mcp`, `opusclip-video-tools`, `reel-runbook`, `reelmakeeasy`, `the-discord-bot`, `video-perception`; `.github` is not publicly exposed).

| Repository | License | Stack | Core Purpose & Key Engineering Value for KiwaStudio |
| :--- | :--- | :--- | :--- |
| **`video-perception`** | MIT | **Rust 2024** (`clap`, `rayon`, `rmcp` MCP, `tokio`) | **High Relevance**: Fuses low-threshold `select(scene<=0.15)` + `scdet` adaptive `median + 5*MAD` peaks (`weak_changes` `[0.4, 5.0)`) + `blackdetect`. Normalizes frame timestamps strictly to `setpts=PTS-STARTPTS`. Provides 4-layer workspace query (`Overview`, `Window`, `Frame`, `Cross`) and `specialist-models` routing (*measure before model*). |
| **`reel-runbook`** | MIT | Python + Claude Plugin | **High Relevance**: Single-decode `analyze.py` (`scene_score`, `signalstats`, `jump_scene=0.012`, `ebur128`, `silencedetect`), `readability.py` (`TURN_MARKERS`, `FILLER_HARD`, FK `<=5`), empirically calibrated **9-dimension hook rubric** (40% on Frame 1 + 0-3s Hook), `hook-story-playbook.md` (*build backwards from payoff*, never take first 30s), and 17-planted-defect synthetic video test (`test_analyze.py`). |
| **`opus-skills`** | MIT | Node/CLI + Claude Plugin | **Medium Relevance**: `copy-video-style` FFmpeg scan (`scdet=10`, `lavfi.scd.mafd`, caption-band `crop=iw:ih/4:0:ih*0.65,scdet=4`) + 5-section reference prompt (`OVERVIEW`, `TIMELINE`, `ELEMENTS`, `RECIPE`, `LOOK CLOSER`). |
| **`ai-producer-plugin`** | MIT | Python + HyperFrames (Apache-2.0) | **Medium Relevance**: `caption_cues.py` (`MAX_MOMENT_SECONDS=8`, `MOMENT_PAUSE_MS=1000`, `DEFAULT_MAX_WORDS=4`), `reference_frames.py` (`CUT_SCORE_LADDER`), `aesthetic-rules.md` (<=6s between beats, >=1.3x punch-ins, safe zones), and `aip-framing` seat/overlay/full-cover layout rules. |
| **`opusclip-mcp`** | MIT | Node/Python thin proxy | **Low**: Stdio wrapper (`mcp-remote`) pointing to hosted `https://mcp.opus.pro/mcp`. |
| **`opusclip-video-tools`** | Dual (MIT templates / Proprietary plugin) | Node 22 + Remotion | **Low (Templates MIT)**: 43 Remotion templates + timed production script gate before video generation. |
| **`reelmakeeasy`** | **AGPL-3.0** | Nx / Next / NestJS / Mongo | **Architectural Reference Only (DO NOT copy code)**: In-process Temporal-compatible workflow engine, event-sourced UIP planner, role-based model registry, 3-round motion still review loop. No viral moment detection (generative shorts). |
| **`the-discord-bot`** | None | Python FastAPI mocks | **Minimal**: Unbuilt interview scaffold testing Discord 3s ACK + async webhook + `LLM_ADVERSARIAL=1` mock. |
| **`NO-FOMO`** | None | Static HTML/JS | **None**: Static GitHub Pages archive of OpusClip's daily AI newsletter. |
