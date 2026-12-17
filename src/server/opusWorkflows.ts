/**
 * Phase 4 Workflow Automation & Pro-Creator Exports:
 *  - OS-Safe Recoverable Trash (`moveFileToOsTrash`, `guleriaakshit/clipper` `library.py` pattern)
 *  - Smart Output Filename Templates (`formatTemplateFilename`, `TwitchDownloader FilenameService.cs` pattern)
 *  - Channel VOD Browser (`fetchChannelVods` via `yt-dlp --flat-playlist`)
 *  - Ready-to-Post Delivery Kit Packager (`buildDeliveryKitZip` -> `.mp4` + `.srt` + `post_copy.txt`)
 *  - Transparent Alpha-Mask Chat Overlay Renderer (`renderChatOverlayVideo`, `TwitchDownloader ChatRenderer.cs` pattern)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatReplayMessage } from './chatReplay';
import {
  FFMPEG,
  PYTHON3,
  YT_DLP,
  YT_DLP_BASE_ARGS,
  execFileAsync,
  getMediaCapabilities,
  getPublicClipsDir,
  getWorkDir,
} from './mediaTools';

export interface ChannelVodEntry {
  id: string;
  title: string;
  url: string;
  durationSec: number;
  uploadDate?: string;
  thumbnailUrl?: string;
  channelName?: string;
}

export interface DeliveryKitResult {
  ok: boolean;
  zipUrl?: string;
  kitFolderUrl?: string;
  formattedBaseName: string;
  filesIncluded: string[];
  error?: string;
}

export interface ChatOverlayResult {
  ok: boolean;
  colorVideoUrl?: string;
  alphaMaskUrl?: string;
  colorVideoPath?: string;
  alphaMaskPath?: string;
  width: number;
  height: number;
  durationSec: number;
  messageCount: number;
  error?: string;
}

/**
 * TwitchDownloader `FilenameService.ReplaceInvalidFilenameChars` pattern:
 * Converts timestamp colons cleanly and maps reserved OS characters to safe Unicode equivalents.
 */
export function sanitizeOsFilename(raw: string): string {
  const withTimeSafe = raw.replace(/(?<=\d):(?=\d\d)/g, '_');
  const fullwidthMap: Record<string, string> = {
    '*': '＊',
    '"': '＂',
    ':': '：',
    '<': '＜',
    '>': '＞',
    '?': '？',
    '|': '｜',
    '/': '／',
    '\\': '＼',
  };
  return (
    withTimeSafe
      .replace(/[*":<>?|/\\]/g, (ch) => fullwidthMap[ch] || '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'kiwa_clip'
  );
}

/**
 * Formats filename templates like `{channel}_{date}_{title}_{score}` safely for macOS/Windows/Linux.
 */
export function formatTemplateFilename(
  template: string,
  vars: {
    channel?: string;
    title?: string;
    date?: string;
    score?: number;
    durationSec?: number;
    platform?: string;
  }
): string {
  const today = vars.date || new Date().toISOString().slice(0, 10);
  const replaced = template
    .replace(/\{channel\}/gi, (vars.channel || 'Creator').replace(/\s+/g, ''))
    .replace(/\{title\}/gi, (vars.title || 'Highlight').slice(0, 56))
    .replace(/\{date\}/gi, today)
    .replace(/\{score\}/gi, String(vars.score ?? 85))
    .replace(/\{duration\}/gi, `${Math.round(vars.durationSec ?? 30)}s`)
    .replace(/\{platform\}/gi, (vars.platform || 'vod').toLowerCase());

  return sanitizeOsFilename(replaced).replace(/\s+/g, '_');
}

/**
 * Moves a local media file into macOS `~/.Trash` (or fallback `.kiwa-trash` folder) instead of permanent deletion.
 */
function moveFileWithCrossDeviceFallback(srcPath: string, destPath: string): void {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EXDEV') {
      fs.copyFileSync(srcPath, destPath);
      fs.unlinkSync(srcPath);
      return;
    }
    throw err;
  }
}

export async function moveFileToOsTrash(
  filePath: string
): Promise<{ ok: boolean; trashedPath?: string; error?: string }> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, error: 'File not found on disk.' };
  }
  const base = path.basename(filePath);
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '.');
  const destName = `${path.basename(base, path.extname(base))}_${stamp}${path.extname(base)}`;

  const macTrash = path.join(os.homedir(), '.Trash');
  if (process.platform === 'darwin' && fs.existsSync(macTrash)) {
    try {
      const dest = path.join(macTrash, destName);
      moveFileWithCrossDeviceFallback(filePath, dest);
      return { ok: true, trashedPath: dest };
    } catch {
      // Sandbox or permission restrictions on ~/.Trash fall through to workspace trash
    }
  }

  try {
    const localTrash = getWorkDir('trash');
    const dest = path.join(localTrash, destName);
    moveFileWithCrossDeviceFallback(filePath, dest);
    return { ok: true, trashedPath: dest };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Trash move failed' };
  }
}

/**
 * Fetches recent VODs from a YouTube/Twitch/Kick channel URL via `yt-dlp --flat-playlist`.
 */
export async function fetchChannelVods(
  channelUrl: string,
  limit = 12
): Promise<{ ok: boolean; channelName: string; vods: ChannelVodEntry[]; error?: string }> {
  const cleanUrl = channelUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return { ok: false, channelName: '', vods: [], error: 'Enter a valid http(s) channel URL.' };
  }

  // Normalize bare YouTube @handle links to `/streams` or `/videos` if user omitted suffix
  let targetUrl = cleanUrl;
  if (/youtube\.com\/@[^/]+\/?$/i.test(cleanUrl)) {
    targetUrl = `${cleanUrl.replace(/\/$/, '')}/streams`;
  } else if (/twitch\.tv\/[^/]+\/?$/i.test(cleanUrl)) {
    targetUrl = `${cleanUrl.replace(/\/$/, '')}/videos`;
  }

  try {
    const { stdout } = await execFileAsync(
      YT_DLP,
      [
        ...YT_DLP_BASE_ARGS,
        '--flat-playlist',
        '--dump-single-json',
        '--playlist-end',
        String(Math.max(1, Math.min(25, limit))),
        targetUrl,
      ],
      { timeout: 30_000, maxBuffer: 12 * 1024 * 1024 }
    );

    const parsed = JSON.parse(stdout) as {
      title?: string;
      channel?: string;
      uploader?: string;
      entries?: Array<{
        id?: string;
        title?: string;
        url?: string;
        webpage_url?: string;
        duration?: number;
        upload_date?: string;
        thumbnails?: Array<{ url?: string }>;
        thumbnail?: string;
      }>;
    };

    const channelName = parsed.channel || parsed.uploader || parsed.title || 'Channel';
    const vods: ChannelVodEntry[] = [];
    for (const e of parsed.entries ?? []) {
      const vodUrl =
        e.webpage_url ||
        (e.url && /^https?:\/\//i.test(e.url)
          ? e.url
          : e.id && /youtube/i.test(targetUrl)
            ? `https://www.youtube.com/watch?v=${e.id}`
            : undefined);
      if (!vodUrl) continue;
      vods.push({
        id: e.id || `vod_${vods.length}`,
        title: e.title || `Stream VOD #${vods.length + 1}`,
        url: vodUrl,
        durationSec: Math.round(Number(e.duration || 0)),
        uploadDate: e.upload_date,
        thumbnailUrl: e.thumbnail || e.thumbnails?.[e.thumbnails.length - 1]?.url,
        channelName,
      });
    }

    return { ok: true, channelName, vods };
  } catch (err) {
    return {
      ok: false,
      channelName: '',
      vods: [],
      error: err instanceof Error ? err.message : 'Failed to list channel VODs.',
    };
  }
}

/**
 * Bundles MP4 + synced `.srt` + `post_copy.txt` into a clean zip package ready to download & post.
 */
export async function buildDeliveryKitZip(params: {
  sourceVideoPath: string;
  formattedBaseName: string;
  srtContent: string;
  postCopyText: string;
  creditAttribution?: string;
  hashtags?: string[];
  alphaOverlayPath?: string;
}): Promise<DeliveryKitResult> {
  if (!fs.existsSync(params.sourceVideoPath)) {
    return {
      ok: false,
      formattedBaseName: params.formattedBaseName,
      filesIncluded: [],
      error: 'Clip MP4 file not found locally.',
    };
  }

  const kitRoot = getPublicClipsDir();
  fs.mkdirSync(kitRoot, { recursive: true });

  const safeBase = sanitizeOsFilename(params.formattedBaseName).replace(/\s+/g, '_');
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-kit-'));
  const zipPath = path.join(kitRoot, `${safeBase}_kit.zip`);

  try {
    const ext = path.extname(params.sourceVideoPath) || '.mp4';
    const mp4Name = `${safeBase}${ext}`;
    const srtName = `${safeBase}.srt`;
    const copyName = `${safeBase}_post_copy.txt`;

    fs.copyFileSync(params.sourceVideoPath, path.join(stageDir, mp4Name));
    fs.writeFileSync(path.join(stageDir, srtName), params.srtContent || '', 'utf8');

    const fullCopy = [
      params.postCopyText.trim(),
      params.hashtags?.length ? `\n${params.hashtags.join(' ')}` : '',
      params.creditAttribution ? `\n\n${params.creditAttribution}` : '',
    ]
      .join('')
      .trim();
    fs.writeFileSync(path.join(stageDir, copyName), fullCopy + '\n', 'utf8');

    const filesIncluded = [mp4Name, srtName, copyName];
    if (params.alphaOverlayPath && fs.existsSync(params.alphaOverlayPath)) {
      const chatName = `${safeBase}_chat_alpha_mask.mp4`;
      fs.copyFileSync(params.alphaOverlayPath, path.join(stageDir, chatName));
      filesIncluded.push(chatName);
    }

    // Create portable ZIP archive via Python stdlib zipfile (works across macOS/Linux/Windows)
    const pyZip = `
import os, sys, zipfile
src_dir, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for fn in sorted(os.listdir(src_dir)):
        zf.write(os.path.join(src_dir, fn), arcname=fn)
`;
    await execFileAsync(PYTHON3, ['-c', pyZip, stageDir, zipPath], { timeout: 30_000 });

    return {
      ok: true,
      zipUrl: `/generated-clips/${path.basename(zipPath)}`,
      formattedBaseName: safeBase,
      filesIncluded,
    };
  } catch (err) {
    return {
      ok: false,
      formattedBaseName: safeBase,
      filesIncluded: [],
      error: err instanceof Error ? err.message : 'Delivery Kit zip packaging failed.',
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

/**
 * TwitchDownloader `ChatRenderer` pattern (ported to Pillow + FFmpeg):
 * Renders timestamped chat replay messages into BOTH:
 *  1) Color overlay MP4 (for screen blend / chroma key)
 *  2) Grayscale Luma Alpha Matte MP4 (for Premiere/Resolve Track Matte Key transparency)
 */
export async function renderChatOverlayVideo(params: {
  slug: string;
  messages: ChatReplayMessage[];
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
}): Promise<ChatOverlayResult> {
  const width = params.width ?? 420;
  const height = params.height ?? 720;
  const fps = params.fps ?? 15;
  const durationSec = Math.max(4, Math.min(90, Math.round(params.durationSec || 20)));

  const caps = await getMediaCapabilities();
  if (!caps.hasPillow) {
    return {
      ok: false,
      width,
      height,
      durationSec,
      messageCount: 0,
      error: 'Python Pillow is required to render transparent chat overlay PNG frames.',
    };
  }

  const msgs =
    params.messages.length > 0
      ? params.messages
      : [
          { tSec: 0.4, user: 'mod_alex', text: 'WAIT WHAT JUST HAPPENED?!' },
          { tSec: 1.5, user: 'pog_viewer', text: 'KEKW NO WAY' },
          { tSec: 2.8, user: 'clip_bot', text: 'CLIP IT RIGHT NOW!!' },
          { tSec: 4.1, user: 'luna_gg', text: 'OMEGALUL INSANE' },
          { tSec: 6.0, user: 'sub_kai', text: 'W STREAMER 🔥' },
        ];

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-chatov-'));
  const pubDir = getPublicClipsDir();
  const safeSlug = sanitizeOsFilename(params.slug).replace(/\s+/g, '_');
  const colorOut = path.join(pubDir, `${safeSlug}_chat_color.mp4`);
  const alphaOut = path.join(pubDir, `${safeSlug}_chat_alpha_mask.mp4`);

  const pyRender = `
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

w, h, fps, dur = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
out_dir = sys.argv[5]
msgs = json.loads(sys.argv[6])

palette = ["#f8db52", "#70d59b", "#ff8fab", "#69c9ed", "#d9ccff"]
font_candidates = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
]
fp = next((p for p in font_candidates if os.path.exists(p)), None)
font = ImageFont.truetype(fp, 20) if fp else ImageFont.load_default()
total_frames = max(15, int(round(dur * fps)))

for fi in range(total_frames):
    t = fi / fps
    visible = [m for m in msgs if 0 <= m["tSec"] <= t][-10:]
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    y = h - 18
    for idx, m in enumerate(reversed(visible)):
        line = f'{m["user"]}: {m["text"]}'[:46]
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = min(w - 28, bbox[2] - bbox[0])
        th = max(24, bbox[3] - bbox[1] + 10)
        y -= th + 8
        if y < 12:
            break
        draw.rounded_rectangle([10, y, 26 + tw, y + th], radius=10, fill=(14, 14, 20, 215), outline=(248, 219, 82, 180), width=1)
        color = palette[abs(hash(m["user"])) % len(palette)]
        u_prefix = f'{m["user"]}: '
        ub = draw.textbbox((0, 0), u_prefix, font=font)
        uw = ub[2] - ub[0]
        draw.text((18, y + 5), u_prefix, font=font, fill=color)
        draw.text((18 + uw, y + 5), m["text"][:max(4, 42 - len(u_prefix))], font=font, fill="#ffffff")
    im.save(os.path.join(out_dir, f"f_{fi:05d}.png"))
`;

  try {
    await execFileAsync(
      PYTHON3,
      ['-c', pyRender, String(width), String(height), String(fps), String(durationSec), workDir, JSON.stringify(msgs)],
      { timeout: 60_000 }
    );

    const framePattern = path.join(workDir, 'f_%05d.png');
    await Promise.all([
      // 1. Color foreground stream over black
      execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-framerate',
          String(fps),
          '-i',
          framePattern,
          '-vf',
          `format=rgba,split=2[bg_src][fg];[bg_src]drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill[bg];[bg][fg]overlay=0:0,format=yuv420p`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-movflags',
          '+faststart',
          colorOut,
        ],
        { timeout: 60_000 }
      ),
      // 2. Grayscale Luma Alpha Matte stream (white=opaque chat bubbles, black=transparent background)
      execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-framerate',
          String(fps),
          '-i',
          framePattern,
          '-vf',
          'alphaextract,format=yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '18',
          '-movflags',
          '+faststart',
          alphaOut,
        ],
        { timeout: 60_000 }
      ),
    ]);

    return {
      ok: true,
      colorVideoUrl: `/generated-clips/${path.basename(colorOut)}`,
      alphaMaskUrl: `/generated-clips/${path.basename(alphaOut)}`,
      colorVideoPath: colorOut,
      alphaMaskPath: alphaOut,
      width,
      height,
      durationSec,
      messageCount: msgs.length,
    };
  } catch (err) {
    return {
      ok: false,
      width,
      height,
      durationSec,
      messageCount: msgs.length,
      error: err instanceof Error ? err.message : 'Chat overlay render failed.',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
