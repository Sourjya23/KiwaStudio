/**
 * Local MCP Tool Dispatcher, Trend Scout, Async Webhook Job Queue, Claim Tokens, & Standalone Review Page
 * Ports: opus-pro/opusclip-mcp + NO-FOMO + reel-runbook/topics/scout.py + .github + the-discord-bot.
 * Zero subscriptions, zero OAuth, zero paid keys.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AspectMode, Platform } from '../types';
import {
  FFMPEG,
  YT_DLP,
  YT_DLP_BASE_ARGS,
  execFileAsync,
  getMediaCapabilities,
  getPublicClipsDir,
  getWorkDir,
} from './mediaTools';
import {
  analyzeReferenceStyle,
  applyEditingScriptToMedia,
  discoverStreamMoments,
  renderFormattedClip,
  renderMultiFormatBundle,
  resolveLocalMediaPath,
  type DiscoverMomentsResult,
} from './opusEngine';
import { analyzeClipHook, generateStoryboardSheet, type HookAnalysisReport } from './opusHookAnalyzer';
import { extractTranscriptFromLocalVideo, extractTranscriptFromUrl } from './opusTranscript';
import { buildClipCuesFromSegments } from '../lib/opusCaptions';
import { applyEditingOps, createInitialEditingScript, type EditingOp } from '../lib/opusEditingScript';
import { scoreScriptForHook } from '../lib/opusReadability';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface TrendTopicItem {
  id: string;
  topic: string;
  source: 'google_trends' | 'wikipedia' | 'youtube_outlier' | 'evergreen_pulse';
  heatScore: number;
  hookPromptSuggestion: string;
  url?: string;
  snippet?: string;
}

export interface AsyncClipJob {
  jobId: string;
  claimToken: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  sourceUrl: string;
  platform: Platform;
  streamerName: string;
  aspectMode: AspectMode;
  callbackUrl?: string;
  progressPct: number;
  statusMessage: string;
  clipPublicUrl?: string;
  storyboardUrl?: string;
  hookReport?: HookAnalysisReport;
  discovery?: DiscoverMomentsResult;
  error?: string;
}

const JOB_STORE_FILE = path.join(getWorkDir('state'), 'jobs.json');
const jobsMap = new Map<string, AsyncClipJob>();

function loadJobsFromDisk() {
  if (jobsMap.size > 0) return;
  try {
    if (fs.existsSync(JOB_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(JOB_STORE_FILE, 'utf8')) as AsyncClipJob[];
      for (const j of parsed) jobsMap.set(j.jobId, j);
    }
  } catch {
    // ignore corrupt disk store
  }
}

function persistJobsToDisk() {
  try {
    const arr = Array.from(jobsMap.values()).slice(-60);
    fs.writeFileSync(JOB_STORE_FILE, JSON.stringify(arr, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

export function getAllAsyncJobs(): AsyncClipJob[] {
  loadJobsFromDisk();
  return Array.from(jobsMap.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function getAsyncJob(jobId: string): AsyncClipJob | null {
  loadJobsFromDisk();
  return jobsMap.get(jobId) || null;
}

export function claimJobByToken(token: string): AsyncClipJob | null {
  loadJobsFromDisk();
  for (const job of jobsMap.values()) {
    if (job.claimToken === token && job.expiresAt > Date.now()) {
      return job;
    }
  }
  return null;
}

/**
 * Ports opusclip-mcp tool catalog using 100% local binaries.
 */
export const LOCAL_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'submit_project',
    description: 'Scan a stream URL or local video and extract ranked viral clip candidates.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, platform: { type: 'string' }, targetDurationSec: { type: 'number' }, customPrompt: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'list_clips',
    description: 'List local rendered clips, async jobs, and system binary capabilities.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_transcript',
    description: 'Extract real timed subtitles and word cues from a URL or local MP4.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, filePath: { type: 'string' } } },
  },
  {
    name: 'analyze_hook',
    description: 'Evaluate clip first-frame safety, pacing, loudness, readability, and 9-dimension rubric.',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, scriptText: { type: 'string' } }, required: ['filePath'] },
  },
  {
    name: 'edit_clip',
    description: 'Apply EditingScript operations (trim, split, delete_phrase, replace_phrase, add_text_overlay, censor).',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, ops: { type: 'array' } }, required: ['filePath', 'ops'] },
  },
  {
    name: 'censor_clip',
    description: 'Automatically detect profanity or target words, replace audio with 1kHz bleep tone, and mask captions.',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, words: { type: 'array' }, beep: { type: 'boolean' } }, required: ['filePath'] },
  },
  {
    name: 'generate_storyboard',
    description: 'Generate a 2x2 or 3x2 JPEG visual beat contact sheet + first-frame poster.',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, cols: { type: 'number' }, rows: { type: 'number' } }, required: ['filePath'] },
  },
  {
    name: 'export_clip',
    description: 'Render crisp H.264/AAC MP4 with aspect cropping, filters, loudness normalization, and burned captions.',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, aspectMode: { type: 'string' }, burnCaptions: { type: 'boolean' } }, required: ['filePath'] },
  },
  {
    name: 'render_formats',
    description: 'Batch render 9:16-split, 1:1, and 16:9 exports from a single clip.',
    inputSchema: { type: 'object', properties: { filePath: { type: 'string' }, aspectModes: { type: 'array' } }, required: ['filePath'] },
  },
  {
    name: 'copy_style',
    description: 'Clone cut pace, palette, aspect ratio, and caption styling from any reference video.',
    inputSchema: { type: 'object', properties: { urlOrPath: { type: 'string' } }, required: ['urlOrPath'] },
  },
  {
    name: 'scout_trends',
    description: 'Fetch live breakout topics from Google Trends & Wikipedia + suggested hook prompts.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, geo: { type: 'string' } } },
  },
];

/**
 * Dispatches any opusclip-mcp tool locally with zero external API keys.
 */
export async function executeLocalMcpTool(
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<{ ok: boolean; tool: string; result: unknown; error?: string }> {
  try {
    switch (toolName) {
      case 'submit_project': {
        const res = await discoverStreamMoments({
          url: String(args.url || ''),
          filePath: args.filePath ? String(args.filePath) : undefined,
          platform: (args.platform as Platform) || 'youtube',
          streamerName: args.streamerName ? String(args.streamerName) : undefined,
          targetDurationSec: Number(args.targetDurationSec || 32),
          customPrompt: args.customPrompt ? String(args.customPrompt) : undefined,
          maxClips: Number(args.maxClips || 6),
        });
        return { ok: res.ok, tool: toolName, result: res };
      }

      case 'list_clips': {
        const publicDir = getPublicClipsDir();
        const files = fs.existsSync(publicDir)
          ? fs
              .readdirSync(publicDir)
              .filter((f) => f.endsWith('.mp4') || f.endsWith('.jpg'))
              .map((f) => ({
                file: f,
                url: `/generated-clips/${f}`,
                sizeBytes: fs.statSync(path.join(publicDir, f)).size,
              }))
          : [];
        return {
          ok: true,
          tool: toolName,
          result: {
            capabilities: await getMediaCapabilities(),
            generatedAssets: files,
            jobs: getAllAsyncJobs().slice(0, 15),
          },
        };
      }

      case 'get_transcript': {
        const fp = resolveLocalMediaPath(args.filePath ? String(args.filePath) : undefined);
        if (fp) {
          const res = await extractTranscriptFromLocalVideo(fp);
          return { ok: true, tool: toolName, result: res };
        }
        const url = String(args.url || '');
        if (!url) return { ok: false, tool: toolName, result: null, error: 'Missing url or filePath' };
        const res = await extractTranscriptFromUrl(url);
        return { ok: true, tool: toolName, result: res };
      }

      case 'analyze_hook': {
        const fp = resolveLocalMediaPath(String(args.filePath || ''));
        if (!fp) {
          if (args.scriptText) {
            return { ok: true, tool: toolName, result: scoreScriptForHook(String(args.scriptText)) };
          }
          return { ok: false, tool: toolName, result: null, error: 'Local video filePath not found.' };
        }
        const report = await analyzeClipHook(fp, {
          slug: path.basename(fp, path.extname(fp)),
          scriptText: args.scriptText ? String(args.scriptText) : undefined,
          publishAssets: true,
        });
        return { ok: true, tool: toolName, result: report };
      }

      case 'edit_clip': {
        const fp = resolveLocalMediaPath(String(args.filePath || ''));
        if (!fp) return { ok: false, tool: toolName, result: null, error: 'Local clip filePath not found.' };
        const transcript = await extractTranscriptFromLocalVideo(fp);
        const durationSec = Number(args.durationSec || 30);
        const init = createInitialEditingScript({
          clipId: path.basename(fp, path.extname(fp)),
          durationSec,
          aspectMode: (args.aspectMode as AspectMode) || '9:16-split',
          captionStyle: (args.captionStyle as never) || {
            x: 50,
            y: 74,
            width: 84,
            fontFamily: 'Anton',
            fontSize: 32,
            textColor: '#ffffff',
            highlightColor: '#f8db52',
            strokeColor: '#0f0f14',
            bgOpacity: 0.65,
            karaokeMode: 'word-pop',
            showCreditWatermark: false,
          },
          videoFilter: (args.videoFilter as never) || {
            preset: 'original',
            brightness: 1,
            contrast: 1,
            saturate: 1,
            vignette: 0,
            playbackSpeed: 1,
          },
          cues:
            (args.cues as never) ||
            buildClipCuesFromSegments(transcript.segments, 0, durationSec),
        });
        const applied = applyEditingOps(init, (args.ops as EditingOp[]) || []);
        const rendered = await applyEditingScriptToMedia(fp, applied.state, path.basename(fp, path.extname(fp)));
        return {
          ok: rendered.ok,
          tool: toolName,
          result: { ...rendered, warnings: applied.warnings, summary: applied.summary, textOverlays: applied.state.textOverlays, censorSpans: applied.state.censorSpans },
          error: rendered.error,
        };
      }

      case 'censor_clip': {
        return executeLocalMcpTool('edit_clip', {
          ...args,
          ops: [{ type: 'censor', words: (args.words as string[]) || undefined, beep: args.beep !== false }],
        });
      }

      case 'generate_storyboard': {
        const fp = resolveLocalMediaPath(String(args.filePath || ''));
        if (!fp) return { ok: false, tool: toolName, result: null, error: 'Local clip filePath not found.' };
        const durationSec = Number(args.durationSec || 25);
        const sheet = await generateStoryboardSheet(fp, path.basename(fp, path.extname(fp)), durationSec, {
          cols: Number(args.cols || 2),
          rows: Number(args.rows || 2),
          publishToPublic: true,
        });
        return { ok: Boolean(sheet.storyboardUrl), tool: toolName, result: sheet };
      }

      case 'export_clip': {
        const fp = resolveLocalMediaPath(String(args.filePath || ''));
        if (!fp) return { ok: false, tool: toolName, result: null, error: 'Local clip filePath not found.' };
        const res = await renderFormattedClip({
          inputPath: fp,
          slug: path.basename(fp, path.extname(fp)),
          aspectMode: (args.aspectMode as AspectMode) || '9:16-split',
          captionStyle: (args.captionStyle as never) || {
            x: 50,
            y: 74,
            width: 84,
            fontFamily: 'Anton',
            fontSize: 32,
            textColor: '#ffffff',
            highlightColor: '#f8db52',
            strokeColor: '#0f0f14',
            bgOpacity: 0.65,
            karaokeMode: 'word-pop',
            showCreditWatermark: false,
          },
          videoFilter: (args.videoFilter as never) || {
            preset: 'broadcast',
            brightness: 1.02,
            contrast: 1.06,
            saturate: 1.1,
            vignette: 0.08,
            playbackSpeed: 1,
          },
          cues: (args.cues as never) || [],
          textOverlays: (args.textOverlays as never) || [],
          censorSpans: (args.censorSpans as never) || [],
          facecamRoi: args.facecamRoi as { x: number; y: number; w: number; h: number } | undefined,
          burnCaptions: args.burnCaptions !== false,
          voiceoverText: args.voiceoverText ? String(args.voiceoverText) : undefined,
        });
        return { ok: res.ok, tool: toolName, result: res, error: res.error };
      }

      case 'render_formats': {
        const fp = resolveLocalMediaPath(String(args.filePath || ''));
        if (!fp) return { ok: false, tool: toolName, result: null, error: 'Local clip filePath not found.' };
        const res = await renderMultiFormatBundle({
          inputPath: fp,
          slug: path.basename(fp, path.extname(fp)),
          aspectModes: args.aspectModes as AspectMode[] | undefined,
          captionStyle: (args.captionStyle as never) || {
            x: 50,
            y: 74,
            width: 84,
            fontFamily: 'Anton',
            fontSize: 32,
            textColor: '#ffffff',
            highlightColor: '#f8db52',
            strokeColor: '#0f0f14',
            bgOpacity: 0.65,
            karaokeMode: 'word-pop',
            showCreditWatermark: false,
          },
          videoFilter: (args.videoFilter as never) || {
            preset: 'broadcast',
            brightness: 1.02,
            contrast: 1.06,
            saturate: 1.1,
            vignette: 0.08,
            playbackSpeed: 1,
          },
          cues: (args.cues as never) || [],
          facecamRoi: args.facecamRoi as { x: number; y: number; w: number; h: number } | undefined,
        });
        return { ok: res.ok, tool: toolName, result: res };
      }

      case 'copy_style': {
        const res = await analyzeReferenceStyle(String(args.urlOrPath || ''));
        return { ok: res.ok, tool: toolName, result: res, error: res.error };
      }

      case 'scout_trends': {
        const res = await scoutTrendingTopics(
          args.query ? String(args.query) : undefined,
          args.geo ? String(args.geo) : 'US'
        );
        return { ok: true, tool: toolName, result: res };
      }

      default:
        return { ok: false, tool: toolName, result: null, error: `Unknown tool: ${toolName}` };
    }
  } catch (err) {
    return {
      ok: false,
      tool: toolName,
      result: null,
      error: err instanceof Error ? err.message : 'Tool execution error',
    };
  }
}

/**
 * Ports NO-FOMO & reel-runbook/topics/scout.py using free Google Trends RSS, Wikipedia Featured,
 * and YouTube breakout search via yt-dlp.
 */
export async function scoutTrendingTopics(
  query?: string,
  geo = 'US'
): Promise<{
  ok: boolean;
  sourceStatus: string;
  topics: TrendTopicItem[];
}> {
  const topics: TrendTopicItem[] = [];
  const sourcesUsed: string[] = [];

  // 1) Google Trends Daily RSS (free public XML feed)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(
      `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo.toUpperCase())}`,
      { signal: controller.signal, headers: { 'User-Agent': 'KiwaStudio/1.0' } }
    );
    clearTimeout(timer);
    if (resp.ok) {
      const xml = await resp.text();
      const titleMatches = Array.from(xml.matchAll(/<item>[\s\S]*?<title>([^<]+)<\/title>[\s\S]*?(?:<ht:approx_traffic>([^<]+)<\/ht:approx_traffic>)?/g));
      for (const m of titleMatches.slice(0, 6)) {
        const title = m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
        if (!title) continue;
        topics.push({
          id: `gt_${crypto.createHash('md5').update(title).digest('hex').slice(0, 8)}`,
          topic: title,
          source: 'google_trends',
          heatScore: 92,
          hookPromptSuggestion: `${title} reaction, shocked response, plot twist`,
          snippet: m[2] ? `${m[2]} searches today` : 'Rising live search trend',
        });
      }
      if (titleMatches.length > 0) sourcesUsed.push('Google Trends');
    }
  } catch {
    // Graceful network fallback
  }

  // 2) Wikipedia Featured Most-Read (free REST endpoint)
  try {
    const now = new Date();
    const y = now.getUTCFullYear();
    const mo = String(now.getUTCMonth() + 1).padStart(2, '0');
    const da = String(Math.max(1, now.getUTCDate() - 1)).padStart(2, '0');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/featured/${y}/${mo}/${da}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'KiwaStudio/1.0' },
    });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as {
        mostread?: { articles?: Array<{ normalizedtitle?: string; title?: string; views?: number; extract?: string; content_urls?: { desktop?: { page?: string } } }> };
      };
      for (const art of (json.mostread?.articles || []).slice(0, 5)) {
        const title = (art.normalizedtitle || art.title || '').replace(/_/g, ' ').trim();
        if (!title || title.toLowerCase().includes('main page')) continue;
        topics.push({
          id: `wk_${crypto.createHash('md5').update(title).digest('hex').slice(0, 8)}`,
          topic: title,
          source: 'wikipedia',
          heatScore: 84,
          hookPromptSuggestion: `${title}, breaking story, unbelievable moment`,
          url: art.content_urls?.desktop?.page,
          snippet: art.extract ? art.extract.slice(0, 105) : `${(art.views || 0).toLocaleString()} daily readers`,
        });
      }
      if ((json.mostread?.articles?.length || 0) > 0) sourcesUsed.push('Wikipedia Most-Read');
    }
  } catch {
    // ignore
  }

  // 3) Optional query-driven YouTube outlier search via yt-dlp
  if (query && query.trim().length >= 2) {
    try {
      const { stdout } = await execFileAsync(
        YT_DLP,
        [...YT_DLP_BASE_ARGS, '--dump-single-json', '--flat-playlist', `ytsearch5:${query.trim()}`],
        { timeout: 25_000 }
      );
      const parsed = JSON.parse(stdout) as { entries?: Array<{ title?: string; id?: string; view_count?: number; channel?: string }> };
      for (const e of (parsed.entries || []).slice(0, 4)) {
        if (!e.title) continue;
        topics.push({
          id: `yt_${e.id || crypto.randomBytes(4).toString('hex')}`,
          topic: e.title,
          source: 'youtube_outlier',
          heatScore: 88,
          hookPromptSuggestion: `${query.trim()}, high energy, reaction, key reveal`,
          url: e.id ? `https://www.youtube.com/watch?v=${e.id}` : undefined,
          snippet: `${e.channel || 'Creator'} · ${(e.view_count || 0).toLocaleString()} views`,
        });
      }
      if ((parsed.entries?.length || 0) > 0) sourcesUsed.push('YouTube Search');
    } catch {
      // ignore offline
    }
  }

  // 4) Evergreen high-retention creator triggers if offline / few live results
  if (topics.length < 3) {
    const fallbacks: TrendTopicItem[] = [
      {
        id: 'ev_comeback',
        topic: 'Impossible Last-Second Comeback / Clutch',
        source: 'evergreen_pulse',
        heatScore: 85,
        hookPromptSuggestion: 'wait no way, clutch ending, screamed, last second comeback',
        snippet: 'High replay driver on Shorts & Reels across gaming and IRL.',
      },
      {
        id: 'ev_donation',
        topic: 'Wild Fan Question / Honest Hot Take',
        source: 'evergreen_pulse',
        heatScore: 82,
        hookPromptSuggestion: 'wait what did you say, donation message, unpopular opinion, debate',
        snippet: 'Comment-bait reactions drive high comment-to-view ratios.',
      },
      {
        id: 'ev_plot_twist',
        topic: 'Instant Plot Twist / Mistake Turned Funny',
        source: 'evergreen_pulse',
        heatScore: 80,
        hookPromptSuggestion: 'turns out, instant regret, wait until the end, plot twist',
        snippet: 'Pattern interrupts in the first 3 seconds double watch-through.',
      },
    ];
    for (const item of fallbacks) {
      if (query && !item.topic.toLowerCase().includes(query.toLowerCase())) {
        item.hookPromptSuggestion = `${query.trim()}, ${item.hookPromptSuggestion}`;
      }
      topics.push(item);
    }
  }

  return {
    ok: true,
    sourceStatus: sourcesUsed.length ? `Live from ${sourcesUsed.join(' + ')}` : 'Creator Pulse Presets (Offline-safe)',
    topics,
  };
}

/**
 * Starts an async clipping job with webhook notification & 24h claim token (ports opus-pro/the-discord-bot).
 */
export function enqueueWebhookClipJob(params: {
  sourceUrl: string;
  platform?: Platform;
  streamerName?: string;
  aspectMode?: AspectMode;
  durationSec?: number;
  customPrompt?: string;
  callbackUrl?: string;
}): AsyncClipJob {
  loadJobsFromDisk();
  const jobId = `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const claimToken = crypto.randomBytes(12).toString('hex');
  const job: AsyncClipJob = {
    jobId,
    claimToken,
    status: 'queued',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    sourceUrl: params.sourceUrl,
    platform: params.platform || 'youtube',
    streamerName: params.streamerName || 'Stream Creator',
    aspectMode: params.aspectMode || '9:16-split',
    callbackUrl: params.callbackUrl,
    progressPct: 5,
    statusMessage: 'Queued for moment scan & clip cut',
  };
  jobsMap.set(jobId, job);
  persistJobsToDisk();

  // Process asynchronously without blocking request
  void runAsyncJobWorker(job, params.durationSec ?? 25, params.customPrompt);
  return job;
}

async function runAsyncJobWorker(
  job: AsyncClipJob,
  durationSec: number,
  customPrompt?: string
): Promise<void> {
  try {
    job.status = 'processing';
    job.progressPct = 20;
    job.statusMessage = 'Scanning transcript, replay peaks, and motion spikes…';
    job.updatedAt = Date.now();
    persistJobsToDisk();

    const discovery = await discoverStreamMoments({
      url: job.sourceUrl,
      platform: job.platform,
      streamerName: job.streamerName,
      targetDurationSec: durationSec,
      customPrompt,
      maxClips: 4,
    });
    job.discovery = discovery;
    const topMoment = discovery.moments[0];

    const localSrc = resolveLocalMediaPath(job.sourceUrl);
    let clipDiskPath: string | null = null;
    const publicDir = getPublicClipsDir();
    const outFileName = `${job.jobId}.mp4`;
    const outPath = path.join(publicDir, outFileName);

    job.progressPct = 55;
    job.statusMessage = 'Cutting highest-scoring moment into H.264 MP4…';
    job.updatedAt = Date.now();
    persistJobsToDisk();

    if (localSrc && topMoment) {
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(topMoment.startSec),
          '-t',
          String(Math.max(4, Math.min(durationSec, topMoment.durationSec))),
          '-i',
          localSrc,
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '21',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { timeout: 60_000 }
      );
      if (fs.existsSync(outPath)) clipDiskPath = outPath;
    } else if (/^https?:\/\//i.test(job.sourceUrl) && topMoment) {
      const start = Math.max(0, topMoment.startSec);
      const end = Math.max(start + 8, topMoment.endSec);
      try {
        await execFileAsync(
          YT_DLP,
          [
            ...YT_DLP_BASE_ARGS,
            '-f',
            'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best',
            '--merge-output-format',
            'mp4',
            '--force-keyframes-at-cuts',
            '--download-sections',
            `*${start}-${end}`,
            '--no-playlist',
            '-o',
            outPath,
            job.sourceUrl,
          ],
          { timeout: 100_000 }
        );
        if (fs.existsSync(outPath)) clipDiskPath = outPath;
      } catch {
        // leave clipDiskPath null if offline/restricted
      }
    }

    if (clipDiskPath) {
      job.clipPublicUrl = `/generated-clips/${outFileName}`;
      job.progressPct = 82;
      job.statusMessage = 'Running Hook & Storyboard quality review…';
      job.updatedAt = Date.now();
      persistJobsToDisk();

      const report = await analyzeClipHook(clipDiskPath, {
        slug: job.jobId,
        publishAssets: true,
      });
      job.hookReport = report;
      job.storyboardUrl = report.storyboardUrl;
    }

    job.status = 'completed';
    job.progressPct = 100;
    job.statusMessage = job.clipPublicUrl
      ? 'Clip cut & reviewed — ready to claim and edit.'
      : 'Moments discovered (ready for in-browser capture or studio edit).';
    job.updatedAt = Date.now();
    persistJobsToDisk();

    if (job.callbackUrl) {
      try {
        await fetch(job.callbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.jobId,
            status: job.status,
            claimToken: job.claimToken,
            clipPublicUrl: job.clipPublicUrl,
            storyboardUrl: job.storyboardUrl,
            hookScore: job.hookReport?.overallScore,
          }),
        });
      } catch {
        // webhook delivery is best-effort
      }
    }
  } catch (err) {
    job.status = 'failed';
    job.error = err instanceof Error ? err.message : 'Async worker error';
    job.statusMessage = 'Background clip cut could not complete.';
    job.updatedAt = Date.now();
    persistJobsToDisk();
  }
}

/**
 * Generates clean standalone shareable HTML preview & storyboard card (ports opus-skills/assets/preview.html).
 */
export function renderStandalonePreviewHtml(job: AsyncClipJob): string {
  const esc = (s: string) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
  const momentsHtml = (job.discovery?.moments || [])
    .map(
      (m, idx) => `
      <div style="border:2px solid #16161d;border-radius:12px;padding:14px;background:#fff;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>#${idx + 1} · ${esc(m.title)}</strong>
          <span style="background:#f8db52;border:2px solid #16161d;padding:2px 8px;border-radius:999px;font-weight:700;font-size:12px;">Viral ${m.viralScore99}/99</span>
        </div>
        <p style="margin:8px 0 4px;color:#3d404b;font-size:14px;">${esc(m.hookSummary)}</p>
        <div style="font-size:12px;color:#5f6473;">Window: ${m.startSec}s – ${m.endSec}s (${m.durationSec}s) · ${esc(m.reasonTags.join(' · '))}</div>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>KiwaStudio Clip Preview — ${esc(job.streamerName)}</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#faf8f3;color:#16161d;margin:0;padding:28px;">
  <div style="max-width:860px;margin:0 auto;">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;border-bottom:3px solid #16161d;padding-bottom:14px;margin-bottom:20px;">
      <div>
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#5f6473;font-weight:700;">KiwaStudio · Shareable Review Sheet</div>
        <h1 style="margin:4px 0 0;font-size:24px;">${esc(job.streamerName)} — ${esc(job.aspectMode)}</h1>
      </div>
      <a href="/#/dashboard" style="background:#70d59b;color:#16161d;text-decoration:none;border:2px solid #16161d;padding:8px 14px;border-radius:10px;font-weight:700;">Open in Studio</a>
    </div>

    ${
      job.clipPublicUrl
        ? `<div style="margin-bottom:20px;background:#0f0f14;border:3px solid #16161d;border-radius:14px;overflow:hidden;">
             <video src="${esc(job.clipPublicUrl)}" controls playsinline style="width:100%;max-height:460px;display:block;"></video>
           </div>`
        : ''
    }

    ${
      job.hookReport
        ? `<div style="background:#fff;border:2px solid #16161d;border-radius:12px;padding:16px;margin-bottom:18px;">
             <div style="font-weight:800;font-size:18px;margin-bottom:6px;">Hook Readiness: ${job.hookReport.overallScore}/100 · ${esc(job.hookReport.verdict)}</div>
             <p style="margin:0 0 10px;color:#3d404b;">${esc(job.hookReport.summaryLine)}</p>
             ${
               job.storyboardUrl
                 ? `<img src="${esc(job.storyboardUrl)}" alt="Visual Beat Storyboard" style="width:100%;border-radius:10px;border:2px solid #16161d;" />`
                 : ''
             }
           </div>`
        : ''
    }

    <h2 style="font-size:16px;margin:18px 0 10px;">Top Moments Found</h2>
    ${momentsHtml || '<p style="color:#5f6473;">No candidate moments attached yet.</p>'}
  </div>
</body>
</html>`;
}
