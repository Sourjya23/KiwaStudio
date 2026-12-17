# AI Agent & MCP Tool Contracts

Grounded in `mutonby/openshorts` (`mcp_server.py`), `zhouxiaoka/autoclip` (`backend/mcp_server.py`, `docs/MCP.en.md`), `kajisho5/ffmpeg-skill` (`_contract.py`), and KiwaStudio (`opusLocalMcp.ts`, `opusApiRouter.ts`).

## 1. Contract Rules for Every KiwaStudio Tool
1. **Accurate JSON Schemas:** Every parameter read by a tool handler (`reframeMode`, `cues`, `captionStyle`, `videoFilter`, `burnCaptions`) must be explicitly declared in `inputSchema.properties` (fix `opusLocalMcp.ts:export_clip` schema drift).
2. **Never Hardcode Durations:** Tools like `edit_clip` and `generate_storyboard` in `opusLocalMcp.ts` must probe actual duration via `probeMedia()` instead of defaulting to `30s` / `25s`.
3. **Safety Annotations (`openshorts/mcp_server.py`):** Tag every MCP tool with `readOnlyHint`, `destructiveHint`, and `openWorldHint`.
4. **Rights & SSRF Guards:** Require explicit `confirmRights` / user consent before publishing or scraping external URLs, and validate `callbackUrl` against private/loopback SSRF ranges.
5. **No Secret Leakage:** Never pass API tokens or Instagram credentials in MCP tool arguments or status responses (`instagramPublisher.ts` keeps secrets local in `getWorkDir('secrets')`).
6. **Structured Result Reporting:** Always return probed metrics (`width`, `height`, `fps`, `durationSec`, `lufs`, `verified: true|false`, `warnings[]`) so agents never guess or fabricate output specs.
