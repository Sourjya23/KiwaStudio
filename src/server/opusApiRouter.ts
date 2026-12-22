/**
 * HTTP API Middleware Router exposing all local Opus workflows:
 * - POST /api/discover-moments       (real multi-signal moment hunter, zero mock data)
 * - GET  /api/opus/capabilities      (local binary probe)
 * - GET  /api/opus/tools             (opusclip-mcp free tool catalog)
 * - POST /api/opus/call              (opusclip-mcp JSON-RPC style tool runner)
 * - GET/POST /api/opus/trends        (NO-FOMO + scout.py free trend finder)
 * - POST /api/opus/analyze-hook      (reel-runbook 9-dimension rubric + storyboard)
 * - POST /api/opus/edit              (EditingScript ops + bleep + cut/concat)
 * - POST /api/opus/render            (single or multi-format 9:16-split/9:16/1:1/16:9 H.264 MP4)
 * - POST /api/opus/copy-style        (copy-video-style scanner -> BrandTemplate)
 * - POST /api/opus/storyboard        (2x2 / 3x2 JPEG visual beat contact sheet)
 * - POST /api/opus/webhook-job       (the-discord-bot async queue + callback)
 * - GET  /api/opus/jobs[/:id]        (job status)
 * - GET  /api/opus/claim/:token      (24h tokenized asset claim)
 * - GET  /preview/:jobId             (standalone light HTML review sheet)
 * - GET  /generated-clips/:file      (direct static serving in both dev and preview)
 */

import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AspectMode,
  CaptionStyle,
  ColdOpenHookConfig,
  Platform,
  ReframeLayoutMode,
  ReframePlan,
  SfxMarker,
  SfxPresetId,
  VideoFilterConfig,
  WordCue,
} from '../types';
import { getMediaCapabilities, getPublicClipsDir, getWorkDir } from './mediaTools';
import { isLoopbackRequest, resolveSafeLocalPath } from './localSecurityGuard';
import { prepareContextHookAndCaptions } from './autoHookCaptioner';
import { buildDailyReachPlaybook } from './dailyReachStrategist';
import { synthesizeNarrativePostCaption } from './narrativeCaptionWriter';
import {
  getStructuredDbStats,
  loadStructuredWorkspaceState,
  syncWorkspaceToStructuredDb,
  transferLegacyWorkspaceToCreator,
} from './structuredDb';
import {
  analyzeReferenceStyle,
  applyEditingScriptToMedia,
  discoverStreamMoments,
  renderFormattedClip,
  renderMultiFormatBundle,
  resolveLocalMediaPath,
} from './opusEngine';
import { analyzeReframeAndHook } from './opusReframe';
import { applyAutoPolishPipeline, SFX_CATALOG, synthesizeSfxWav } from './opusPolish';
import {
  buildDeliveryKitZip,
  fetchChannelVods,
  formatTemplateFilename,
  moveFileToOsTrash,
  renderChatOverlayVideo,
} from './opusWorkflows';
import { analyzeClipHook, generateStoryboardSheet } from './opusHookAnalyzer';
import {
  enhanceExistingCoverTo4k,
  generateAutoCover,
  type CoverAspect,
  type CoverStylePreset,
} from './opusCoverGenerator';
import {
  connectInstagramAccount,
  disconnectInstagramAccount,
  generatePlatformPostBundle,
  getInstagramConnectionStatus,
  publishReelToInstagram,
  resolveCoverLocalPath,
} from './instagramPublisher';
import {
  connectFacebookAccount,
  connectYouTubeAccount,
  disconnectFacebookAccount,
  disconnectYouTubeAccount,
  getFacebookConnectionStatus,
  getYouTubeConnectionStatus,
  publishToFacebookReels,
  publishToYouTubeShorts,
} from './socialPublishers';
import {
  claimJobByToken,
  enqueueWebhookClipJob,
  executeLocalMcpTool,
  getAllAsyncJobs,
  getAsyncJob,
  LOCAL_MCP_TOOLS,
  renderStandalonePreviewHtml,
  scoutTrendingTopics,
} from './opusLocalMcp';
import { applyEditingOps, createInitialEditingScript, type EditingOp } from '../lib/opusEditingScript';
import {
  alignScriptTextToAudioSpans,
  extractTranscriptFromLocalVideo,
  extractTranscriptFromUrl,
} from './opusTranscript';
import { analyzeAudioSignals, probeMedia } from './opusPerception';
import { applyLoopEndAndHookBoost } from './loopHookBooster';
import {
  PRICING_PLANS,
  buildClearSessionCookie,
  buildSessionSetCookie,
  checkEditingAccess,
  checkSocialAccountConnectLimit,
  checkSocialPublishAccess,
  consumeBundleAudioQuota,
  consumeClipQuota,
  consumeExportQuota,
  createCheckoutOrder,
  ensureCreatorAccountId,
  ensureSampleReelMp4,
  getAuthSession,
  getLocalRuntimeStatus,
  getPlanState,
  listClipsFromSqlite,
  runWithHttpSession,
  saveClipsToSqlite,
  signInWithCredentials,
  signOutSession,
  signUpWithCredentials,
  toPublicAuth,
  toPublicPlan,
  updateMerchantUpiSettings,
  verifyCheckoutOrder,
  verifyEmailLive,
  type CreditPackId,
  type PlanState,
} from './localDb';
import {
  buildClipCuesFromSegments,
  calibrateCuesToAudioOnset,
  groupTimedWordsToCues,
  shiftCuesByOffset,
} from '../lib/opusCaptions';

const authRateWindows = new Map<string, number[]>();

function checkAuthRateLimit(req: IncomingMessage): boolean {
  const ip =
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'local';
  const now = Date.now();
  const recent = (authRateWindows.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (recent.length >= 10) {
    authRateWindows.set(ip, recent);
    return false;
  }
  recent.push(now);
  authRateWindows.set(ip, recent);
  return true;
}

function isHttpsRequest(req: IncomingMessage): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto === 'https' || Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
}

function sanitizeJsonResponse(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const src = { ...(payload as Record<string, unknown>) };
  delete src.userId;
  delete src.email;
  delete src.creatorKeyPath;
  delete src.creatorEmailConfigured;
  delete src.isCreator;
  if (src.plan && typeof src.plan === 'object' && 'isCreator' in (src.plan as Record<string, unknown>)) {
    src.plan = toPublicPlan(src.plan as PlanState);
  }
  if (src.auth && typeof src.auth === 'object') {
    const a = src.auth as { signedIn?: boolean; rememberMe?: boolean };
    src.auth = {
      signedIn: Boolean(a.signedIn),
      rememberMe: Boolean(a.signedIn && a.rememberMe),
    };
  }
  if (src.order && typeof src.order === 'object') {
    const o = { ...(src.order as Record<string, unknown>) };
    delete o.userId;
    src.order = o;
  }
  return src;
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(JSON.stringify(sanitizeJsonResponse(payload)));
}

function sendHtml(res: ServerResponse, status: number, html: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

let legacyMigrated = false;
function ensureLegacyTransferred() {
  if (legacyMigrated) return;
  try {
    transferLegacyWorkspaceToCreator(ensureCreatorAccountId());
    legacyMigrated = true;
  } catch {
    // Retry next request if DB init threw temporarily
  }
}

function requireAuthenticatedUser(res: ServerResponse): { ok: true; userId: string } | { ok: false } {
  const session = getAuthSession();
  if (!session.signedIn || !session.userId) {
    sendJson(res, 401, {
      ok: false,
      authRequired: true,
      error: 'Please sign in or create an account before generating or editing videos.',
    });
    return { ok: false };
  }
  return { ok: true, userId: session.userId };
}

export async function handleOpusMiddleware(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  ensureLegacyTransferred();
  return runWithHttpSession(req.headers.cookie, () => handleOpusMiddlewareInner(req, res));
}

async function handleOpusMiddlewareInner(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const rawUrl = req.url || '';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  const method = (req.method || 'GET').toUpperCase();

  if (pathname.startsWith('/api/')) {
    const loopCheck = isLoopbackRequest(req);
    if (!loopCheck.ok) {
      sendJson(res, 403, { ok: false, error: `Forbidden (${loopCheck.reason || 'non_loopback'})` });
      return true;
    }
  }

  // Serve generated MP4/JPG files directly so both dev and vite preview work seamlessly
  if ((pathname.startsWith('/generated-clips/') || pathname.startsWith('/clips/')) && method === 'GET') {
    const safeName = path.basename(pathname);
    const roots = [
      getPublicClipsDir(),
      path.resolve(process.cwd(), 'public/clips'),
      path.resolve(process.cwd(), 'public/generated-clips'),
    ];
    const fullPath = roots
      .map((root) => resolveSafeLocalPath(root, safeName))
      .find((p): p is string => Boolean(p && fs.existsSync(p)));
    if (!fullPath) {
      res.statusCode = 404;
      res.end('Not found');
      return true;
    }
    const ext = path.extname(safeName).toLowerCase();
    const mime =
      ext === '.mp4'
        ? 'video/mp4'
        : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.png'
        ? 'image/png'
        : 'application/octet-stream';
    const stat = fs.statSync(fullPath);
    const range = req.headers.range;
    if (range && mime === 'video/mp4') {
      const [sStr, eStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(sStr, 10) || 0;
      const end = eStr ? Math.min(stat.size - 1, parseInt(eStr, 10)) : stat.size - 1;
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Type', mime);
      fs.createReadStream(fullPath, { start, end }).pipe(res);
      return true;
    }
    res.statusCode = 200;
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mime);
    fs.createReadStream(fullPath).pipe(res);
    return true;
  }

  // Standalone HTML review sheet
  if (pathname.startsWith('/preview/') && method === 'GET') {
    const id = pathname.slice('/preview/'.length).trim();
    const job = getAsyncJob(id) || claimJobByToken(id);
    if (!job) {
      sendHtml(
        res,
        404,
        '<!doctype html><html><body style="font-family:sans-serif;padding:32px;"><h2>Preview not found</h2><p>This review sheet link may have expired.</p><a href="/#/dashboard">Back to KiwaStudio</a></body></html>'
      );
      return true;
    }
    sendHtml(res, 200, renderStandalonePreviewHtml(job));
    return true;
  }

  if (pathname === '/api/discover-moments' && method === 'POST') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    try {
      const body = await readJsonBody(req);
      const resData = await discoverStreamMoments({
        url: String(body.url || ''),
        filePath: body.filePath ? String(body.filePath) : undefined,
        platform: (body.platform as Platform) || 'youtube',
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        targetDurationSec: Number(body.targetDurationSec || 32),
        customPrompt: body.customPrompt ? String(body.customPrompt) : undefined,
        maxClips: Number(body.maxClips || 6),
      });
      sendJson(res, 200, resData);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Moment discovery failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/capabilities' && method === 'GET') {
    const caps = await getMediaCapabilities();
    sendJson(res, 200, { ok: true, capabilities: caps });
    return true;
  }

  if (pathname === '/api/opus/tools' && method === 'GET') {
    sendJson(res, 200, { ok: true, serverName: 'kiwastudio-local-opus-mcp', tools: LOCAL_MCP_TOOLS });
    return true;
  }

  if (pathname === '/api/opus/call' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const tool = String(body.tool || '');
      const args = (body.args as Record<string, unknown>) || {};
      const out = await executeLocalMcpTool(tool, args);
      sendJson(res, out.ok ? 200 : 400, out);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'MCP call failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/trends' && (method === 'GET' || method === 'POST')) {
    try {
      const body = method === 'POST' ? await readJsonBody(req) : {};
      const q = (body.query as string) || parsedUrl.searchParams.get('query') || undefined;
      const geo = (body.geo as string) || parsedUrl.searchParams.get('geo') || 'US';
      const out = await scoutTrendingTopics(q, geo);
      sendJson(res, 200, out);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Trend lookup failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/narrative-caption' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const videoPath = resolveLocalMediaPath(String(body.filePath || body.videoUrl || ''));
      const result = await synthesizeNarrativePostCaption({
        clipTitle: body.title ? String(body.title) : undefined,
        chapterTitle: body.chapterTitle ? String(body.chapterTitle) : undefined,
        chapterRangeLabel: body.chapterRangeLabel ? String(body.chapterRangeLabel) : undefined,
        durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        videoPath,
        captions: Array.isArray(body.captions) ? (body.captions as WordCue[]) : [],
        transcriptText: body.transcriptText ? String(body.transcriptText) : undefined,
        enableLlm: body.enableLlm !== false,
      });
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Narrative caption generation failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/auto-hook-captions' && method === 'POST') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    try {
      const body = await readJsonBody(req);
      const videoPath = resolveLocalMediaPath(String(body.filePath || body.videoUrl || ''));
      const out = await prepareContextHookAndCaptions({
        clipId: body.clipId ? String(body.clipId) : undefined,
        title: body.title ? String(body.title) : undefined,
        chapterTitle: body.chapterTitle ? String(body.chapterTitle) : undefined,
        chapterRangeLabel: body.chapterRangeLabel ? String(body.chapterRangeLabel) : undefined,
        videoPath,
        streamUrl: body.streamUrl ? String(body.streamUrl) : undefined,
        startSec: typeof body.startSec === 'number' ? body.startSec : undefined,
        durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
        captions: Array.isArray(body.captions) ? (body.captions as WordCue[]) : [],
        hookSummary: body.hookSummary ? String(body.hookSummary) : undefined,
        viralScore99: typeof body.viralScore99 === 'number' ? body.viralScore99 : 80,
        language: (body.language as import('../types').CaptionLanguage) || 'auto',
        scriptMode: (body.scriptMode as import('../types').CaptionScriptMode) || 'native',
      });
      sendJson(res, 200, { ok: true, ...out });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Auto hook captioning failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/reach-playbook' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      let transcriptText = String(body.transcriptText || '').trim();
      const rawSource = String(body.filePath || body.videoUrl || '');
      if (transcriptText.length < 15 && rawSource) {
        const localFp = resolveLocalMediaPath(rawSource);
        if (localFp) {
          try {
            const stt = await extractTranscriptFromLocalVideo(localFp);
            if (stt.fullText.trim().length > transcriptText.length) {
              transcriptText = stt.fullText.trim();
            }
          } catch {
            // Non-fatal fallback to title/caption text
          }
        }
      }
      const playbook = await buildDailyReachPlaybook({
        clipId: body.clipId ? String(body.clipId) : undefined,
        clipTitle: String(body.clipTitle || 'Viral Highlight'),
        transcriptText: transcriptText || String(body.clipTitle || ''),
        durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        regionId: (body.regionId as import('../lib/peakClock').PeakRegionId | undefined) || 'ist',
        geo: body.geo ? String(body.geo) : undefined,
      });
      sendJson(res, 200, { ok: true, playbook });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Reach playbook generation failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/transcript' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const language = (body.language as import('../types').CaptionLanguage) || 'auto';
      const scriptMode = (body.scriptMode as import('../types').CaptionScriptMode) || 'native';
      const localFp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || ''));
      if (localFp) {
        const resData = await extractTranscriptFromLocalVideo(localFp, 0, undefined, { language, scriptMode });
        sendJson(res, 200, { ok: true, ...resData });
      } else {
        const url = String(body.url || '');
        const resData = await extractTranscriptFromUrl(url, { language, scriptMode });
        sendJson(res, 200, { ok: true, ...resData });
      }
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Transcript failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/analyze-hook' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Local clip video path not found on disk.' });
        return true;
      }
      const report = await analyzeClipHook(fp, {
        slug: String(body.clipId || path.basename(fp, path.extname(fp))),
        scriptText: body.scriptText ? String(body.scriptText) : undefined,
        publishAssets: true,
      });
      sendJson(res, 200, { ok: true, report });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Hook analysis failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/storyboard' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Local clip file not found.' });
        return true;
      }
      const resData = await generateStoryboardSheet(
        fp,
        String(body.clipId || path.basename(fp, path.extname(fp))),
        Number(body.durationSec || 25),
        { cols: Number(body.cols || 2), rows: Number(body.rows || 2), publishToPublic: true }
      );
      sendJson(res, 200, { ok: Boolean(resData.storyboardUrl), ...resData });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Storyboard failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/audio-sync-profile' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 200, {
          ok: true,
          hasAudio: false,
          durationSec: Number(body.durationSec || 20),
          firstSpeechSec: null,
          rmsTimeline: [],
          silences: [],
        });
        return true;
      }
      const probe = await probeMedia(fp);
      const dur = Math.max(0.5, probe.durationSec || Number(body.durationSec || 20));
      const audio = probe.hasAudio ? await analyzeAudioSignals(fp, [], true) : null;
      sendJson(res, 200, {
        ok: true,
        hasAudio: probe.hasAudio,
        durationSec: dur,
        firstSpeechSec: audio?.firstAudioOnsetSec ?? null,
        rmsTimeline: audio?.rmsTimeline.slice(0, 240) ?? [],
        silences: audio?.silences ?? [],
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Audio sync profile failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/sync-captions' && method === 'POST') {
    try {
      const audioGate = consumeBundleAudioQuota('Audio Whisper Sync');
      if (!audioGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: audioGate.reason, plan: audioGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video MP4 not found locally for voice alignment.' });
        return true;
      }
      const probe = await probeMedia(fp);
      const dur = Math.max(0.5, probe.durationSec || Number(body.durationSec || 15));
      const audio = probe.hasAudio ? await analyzeAudioSignals(fp, [], true) : null;
      const incomingCues = Array.isArray(body.cues) ? (body.cues as WordCue[]) : [];
      const mode = String(body.mode || 'auto');
      const offsetSec = Number(body.offsetSec || 0);
      const youtubeUrl = typeof body.youtubeUrl === 'string' ? body.youtubeUrl.trim() : '';
      const startSec = Math.max(0, Number(body.startSec || 0));
      const language = (body.language as import('../types').CaptionLanguage) || 'auto';
      const scriptMode = (body.scriptMode as import('../types').CaptionScriptMode) || 'native';
      const scriptTextRaw =
        typeof body.scriptText === 'string' && body.scriptText.trim().length > 0
          ? body.scriptText.trim()
          : '';

      let syncedCues: WordCue[] = [];
      let sourceUsed = 'audio-aligned';

      if (mode === 'youtube' && youtubeUrl) {
        const ytRes = await extractTranscriptFromUrl(youtubeUrl, { language, scriptMode });
        if (ytRes.segments.length > 0) {
          syncedCues = buildClipCuesFromSegments(ytRes.segments, startSec, startSec + dur);
          if (audio) syncedCues = calibrateCuesToAudioOnset(syncedCues, audio.firstAudioOnsetSec, dur);
          sourceUsed = ytRes.source;
        }
      } else if (mode === 'whisper' && probe.hasAudio) {
        const sttRes = await extractTranscriptFromLocalVideo(fp, probe.subtitleStreams, audio ?? undefined, {
          language,
          scriptMode,
        });
        if (sttRes.segments.length > 0) {
          syncedCues = buildClipCuesFromSegments(sttRes.segments, 0, dur);
          sourceUsed = sttRes.source;
        }
      } else if (scriptTextRaw.length > 0 && audio) {
        const timedWords = alignScriptTextToAudioSpans(scriptTextRaw, dur, audio.silences);
        syncedCues = groupTimedWordsToCues(timedWords, { maxWords: 4 });
        sourceUsed = 'script-aligned';
      } else if (incomingCues.length > 0 && audio) {
        syncedCues = calibrateCuesToAudioOnset(incomingCues, audio.firstAudioOnsetSec, dur);
        sourceUsed = 'audio-aligned';
      } else if (probe.hasAudio) {
        const sttRes = await extractTranscriptFromLocalVideo(fp, probe.subtitleStreams, audio ?? undefined, {
          language,
          scriptMode,
        });
        if (sttRes.segments.length > 0) {
          syncedCues = buildClipCuesFromSegments(sttRes.segments, 0, dur);
          sourceUsed = sttRes.source;
        }
      }

      if (Number.isFinite(offsetSec) && Math.abs(offsetSec) >= 0.01) {
        syncedCues = shiftCuesByOffset(syncedCues, offsetSec, dur);
      }

      const speechSpansCount = audio
        ? audio.rmsTimeline.filter((pt) => pt.rmsDb > -34).length
        : 0;
      sendJson(res, 200, {
        ok: true,
        cues: syncedCues,
        source: sourceUsed,
        firstSpeechSec: audio?.firstAudioOnsetSec ?? 0,
        rmsTimeline: audio?.rmsTimeline.slice(0, 240) ?? [],
        silences: audio?.silences ?? [],
        silenceCount: audio?.silences.length ?? 0,
        speechSpansCount,
        durationSec: Number(dur.toFixed(2)),
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Caption audio sync failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/edit' && method === 'POST') {
    try {
      const editGate = checkEditingAccess('full');
      if (!editGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: editGate.reason, plan: editGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video file not found locally for editing.' });
        return true;
      }
      const cues = Array.isArray(body.cues)
        ? (body.cues as WordCue[])
        : Array.isArray(body.captions)
          ? (body.captions as WordCue[])
          : [];
      const init = createInitialEditingScript({
        clipId: String(body.clipId || path.basename(fp, path.extname(fp))),
        durationSec: Number(body.durationSec || 30),
        aspectMode: (body.aspectMode as AspectMode) || '9:16-split',
        captionStyle: (body.captionStyle as CaptionStyle) || {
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
        videoFilter: (body.videoFilter as VideoFilterConfig) || {
          preset: 'original',
          brightness: 1,
          contrast: 1,
          saturate: 1,
          vignette: 0,
          playbackSpeed: 1,
        },
        cues,
      });
      const ops = Array.isArray(body.ops) ? (body.ops as EditingOp[]) : [];
      const applied = applyEditingOps(init, ops);
      const mediaRes = await applyEditingScriptToMedia(fp, applied.state, init.clipId);
      sendJson(res, mediaRes.ok ? 200 : 500, {
        ...mediaRes,
        summary: applied.summary,
        warnings: applied.warnings,
        textOverlays: applied.state.textOverlays,
        censorSpans: applied.state.censorSpans,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Edit operation failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/upload-blob' && method === 'POST') {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const buf = Buffer.concat(chunks);
        const outDir = path.join(process.cwd(), 'generated-clips');
        fs.mkdirSync(outDir, { recursive: true });
        const fileName = `upload_${Date.now().toString(36)}.mp4`;
        fs.writeFileSync(path.join(outDir, fileName), buf);
        sendJson(res, 200, { ok: true, publicUrl: `/generated-clips/${fileName}` });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Upload failed' });
      }
    });
    return true;
  }

  if (pathname === '/api/opus/render' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const exportGate = consumeExportQuota();
      if (!exportGate.allowed) {
        sendJson(res, exportGate.authRequired ? 401 : 402, {
          ok: false,
          authRequired: Boolean(exportGate.authRequired),
          quotaExceeded: !exportGate.authRequired,
          error: exportGate.reason,
          plan: exportGate.plan,
        });
        return true;
      }
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video file not found locally for rendering.' });
        return true;
      }
      const slug = String(body.clipId || path.basename(fp, path.extname(fp)));
      const captionStyle = (body.captionStyle as CaptionStyle) || {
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
      };
      const videoFilter = (body.videoFilter as VideoFilterConfig) || {
        preset: 'broadcast',
        brightness: 1.02,
        contrast: 1.06,
        saturate: 1.1,
        vignette: 0.08,
        playbackSpeed: 1,
      };
      const cues = Array.isArray(body.cues)
        ? (body.cues as WordCue[])
        : Array.isArray(body.captions)
          ? (body.captions as WordCue[])
          : [];
      const facecamRoi = body.facecamRoi as { x: number; y: number; w: number; h: number } | undefined;

      if (body.multiFormat) {
        const resBundle = await renderMultiFormatBundle({
          inputPath: fp,
          slug,
          aspectModes: body.aspectModes as AspectMode[] | undefined,
          captionStyle,
          videoFilter,
          cues,
          facecamRoi,
        });
        sendJson(res, resBundle.ok ? 200 : 500, resBundle);
        return true;
      }

      const resSingle = await renderFormattedClip({
        inputPath: fp,
        slug,
        aspectMode: (body.aspectMode as AspectMode) || '9:16-split',
        captionStyle,
        videoFilter,
        cues,
        facecamRoi,
        reframeMode: body.reframeMode as ReframeLayoutMode | undefined,
        reframePlan: body.reframePlan as ReframePlan | undefined,
        coldOpenHook: body.coldOpenHook as ColdOpenHookConfig | undefined,
        avoidBurnedSubtitles: Boolean(body.avoidBurnedSubtitles),
        textOverlays: Array.isArray(body.textOverlays) ? body.textOverlays : [],
        censorSpans: Array.isArray(body.censorSpans) ? body.censorSpans : [],
        burnCaptions: body.burnCaptions !== false,
        voiceoverText: body.voiceoverText ? String(body.voiceoverText) : undefined,
      });
      sendJson(res, resSingle.ok ? 200 : 500, resSingle);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Render failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/analyze-reframe' && method === 'POST') {
    try {
      const editGate = checkEditingAccess('standard');
      if (!editGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: editGate.reason, plan: editGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video file not found locally for reframe analysis.' });
        return true;
      }
      const analysis = await analyzeReframeAndHook(fp);
      sendJson(res, 200, { ok: true, ...analysis });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Reframe analysis failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/sfx' && method === 'GET') {
    sendJson(res, 200, { ok: true, catalog: SFX_CATALOG });
    return true;
  }

  if (pathname.startsWith('/api/opus/sfx/') && method === 'GET') {
    const sfxId = pathname.replace('/api/opus/sfx/', '').replace(/[^a-z-]/g, '') as SfxPresetId;
    const valid = SFX_CATALOG.some((s) => s.id === sfxId);
    if (!valid) {
      sendJson(res, 404, { ok: false, error: 'SFX preset not found' });
      return true;
    }
    const wavPath = path.join(getWorkDir('sfx'), `${sfxId}.wav`);
    if (!fs.existsSync(wavPath)) {
      synthesizeSfxWav(sfxId, wavPath);
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Access-Control-Allow-Origin', '*');
    fs.createReadStream(wavPath).pipe(res);
    return true;
  }

  if (pathname === '/api/opus/auto-polish' && method === 'POST') {
    try {
      const editGate = checkEditingAccess('pro');
      if (!editGate.allowed) {
        sendJson(res, editGate.authRequired ? 401 : 402, {
          ok: false,
          authRequired: Boolean(editGate.authRequired),
          quotaExceeded: !editGate.authRequired,
          error: editGate.reason,
          plan: editGate.plan,
        });
        return true;
      }
      const audioGate = consumeBundleAudioQuota('Auto-Polish Audio (-14 LUFS & SFX)');
      if (!audioGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: audioGate.reason, plan: audioGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video file not found locally for Auto-Polish.' });
        return true;
      }
      const resPolish = await applyAutoPolishPipeline({
        inputPath: fp,
        slug: String(body.clipId || path.basename(fp, path.extname(fp))),
        cues: Array.isArray(body.cues) ? (body.cues as WordCue[]) : [],
        tightenSilences: body.tightenSilences !== false,
        beatZooms: body.beatZooms !== false,
        bleepProfanity: body.bleepProfanity !== false,
        sfxMarkers: Array.isArray(body.sfxMarkers) ? (body.sfxMarkers as SfxMarker[]) : [],
      });
      sendJson(res, resPolish.ok ? 200 : 500, resPolish);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Auto-Polish failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/loop-hook-boost' && method === 'POST') {
    try {
      const editGate = checkEditingAccess('pro');
      if (!editGate.allowed) {
        sendJson(res, editGate.authRequired ? 401 : 402, {
          ok: false,
          authRequired: Boolean(editGate.authRequired),
          quotaExceeded: !editGate.authRequired,
          error: editGate.reason,
          plan: editGate.plan,
        });
        return true;
      }
      const audioGate = consumeBundleAudioQuota('2s Hook & Seamless Loop Audio');
      if (!audioGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: audioGate.reason, plan: audioGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source video file not found locally for Loop-End Boost.' });
        return true;
      }
      const resBoost = await applyLoopEndAndHookBoost({
        inputPath: fp,
        slug: String(body.clipId || path.basename(fp, path.extname(fp))),
        cues: Array.isArray(body.cues) ? (body.cues as WordCue[]) : [],
        dryAnalyze: Boolean(body.dryAnalyze),
      });
      sendJson(res, resBoost.ok ? 200 : 500, resBoost);
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Loop-End & 2s Hook Boost failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/trash-clip' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 200, { ok: true, skipped: true });
        return true;
      }
      const resTrash = await moveFileToOsTrash(fp);
      sendJson(res, resTrash.ok ? 200 : 500, resTrash);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Trash move failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/channel-vods' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const channelUrl = String(body.channelUrl || body.url || '').trim();
      const limit = Number(body.limit || 12);
      const resVods = await fetchChannelVods(channelUrl, limit);
      sendJson(res, resVods.ok ? 200 : 400, resVods);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Channel fetch failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/delivery-kit' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const exportGate = consumeExportQuota();
      if (!exportGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: exportGate.reason, plan: exportGate.plan });
        return true;
      }
      const fp = resolveLocalMediaPath(String(body.filePath || body.videoUrl || body.videoPath || ''));
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source MP4 file not found locally for Delivery Kit packaging.' });
        return true;
      }
      const baseName = formatTemplateFilename(
        String(body.filenameTemplate || '{channel}_{date}_{title}_{score}'),
        {
          channel: String(body.streamerName || 'Creator'),
          title: String(body.title || 'Highlight'),
          score: Number(body.score || 85),
          durationSec: Number(body.durationSec || 30),
          platform: String(body.platform || 'youtube'),
        }
      );
      const alphaPath = body.alphaOverlayUrl
        ? resolveLocalMediaPath(String(body.alphaOverlayUrl)) || undefined
        : undefined;
      const resKit = await buildDeliveryKitZip({
        sourceVideoPath: fp,
        formattedBaseName: baseName,
        srtContent: String(body.srtContent || ''),
        postCopyText: String(body.postCopyText || ''),
        creditAttribution: body.creditAttribution ? String(body.creditAttribution) : undefined,
        hashtags: Array.isArray(body.hashtags) ? body.hashtags.map(String) : ['#Shorts', '#ViralClips'],
        alphaOverlayPath: alphaPath,
      });
      sendJson(res, resKit.ok ? 200 : 500, resKit);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Delivery kit failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/chat-overlay' && method === 'POST') {
    try {
      const editGate = checkEditingAccess('full');
      if (!editGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: editGate.reason, plan: editGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const resOv = await renderChatOverlayVideo({
        slug: String(body.clipId || `chat_${Date.now().toString(36)}`),
        messages,
        durationSec: Number(body.durationSec || 20),
        width: Number(body.width || 420),
        height: Number(body.height || 720),
      });
      sendJson(res, resOv.ok ? 200 : 500, resOv);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Chat overlay failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/generate-cover' && method === 'POST') {
    try {
      const coverGate = consumeBundleAudioQuota('4K Reels Cover');
      if (!coverGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: coverGate.reason, plan: coverGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const rawSource = String(body.filePath || body.videoUrl || '');
      const fp = rawSource ? resolveLocalMediaPath(rawSource) || undefined : undefined;
      const resCover = await generateAutoCover({
        slug: String(body.clipId || `cover_${Date.now().toString(36)}`),
        sourceVideoPath: fp,
        headline: body.headline ? String(body.headline) : undefined,
        captions: Array.isArray(body.captions) ? body.captions : undefined,
        hookSummary: body.hookSummary ? String(body.hookSummary) : undefined,
        badgeText: body.badgeText ? String(body.badgeText) : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        style: (body.style as CoverStylePreset) || 'bold-impact',
        aspect: (body.aspect as CoverAspect) || '9:16-4k',
        timestampSec: body.timestampSec !== undefined ? Number(body.timestampSec) : undefined,
        durationSec: body.durationSec !== undefined ? Number(body.durationSec) : undefined,
        enhanceStrength: body.enhanceStrength !== undefined ? Number(body.enhanceStrength) : undefined,
      });
      sendJson(res, resCover.ok ? 200 : 500, resCover);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Cover generation failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/enhance-cover-image' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const rawUrl = String(body.coverUrl || body.imageUrl || '').split('?')[0];
      const coverPath = resolveCoverLocalPath(rawUrl) || resolveLocalMediaPath(rawUrl);
      if (!coverPath) {
        sendJson(res, 404, { ok: false, error: 'Cover image file not found on disk.' });
        return true;
      }
      const strength = body.enhanceStrength !== undefined ? Number(body.enhanceStrength) : 75;
      const result = await enhanceExistingCoverTo4k({ coverPath, enhanceStrength: strength });
      sendJson(res, result.ok ? 200 : 500, result);
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : '4K cover image sharpening failed',
      });
    }
    return true;
  }

  if (pathname === '/api/opus/instagram/status' && method === 'GET') {
    sendJson(res, 200, { ok: true, ...getInstagramConnectionStatus() });
    return true;
  }

  if (pathname === '/api/opus/instagram/connect' && method === 'POST') {
    try {
      const igAlready = getInstagramConnectionStatus().connected ? 1 : 0;
      const activeCount =
        (igAlready ? 0 : 0) +
        (getYouTubeConnectionStatus().connected ? 1 : 0) +
        (getFacebookConnectionStatus().connected ? 1 : 0);
      if (!igAlready) {
        const socialGate = checkSocialAccountConnectLimit(activeCount);
        if (!socialGate.allowed) {
          sendJson(res, 402, { ok: false, quotaExceeded: true, error: socialGate.reason, plan: socialGate.plan });
          return true;
        }
      }
      const body = await readJsonBody(req);
      const resConn = await connectInstagramAccount({
        accessToken: String(body.accessToken || ''),
        igUserId: body.igUserId ? String(body.igUserId) : undefined,
        username: body.username ? String(body.username) : undefined,
        publicBaseUrl: body.publicBaseUrl ? String(body.publicBaseUrl) : undefined,
      });
      sendJson(res, resConn.ok ? 200 : 400, resConn);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Instagram connect failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/instagram/disconnect' && method === 'POST') {
    sendJson(res, 200, disconnectInstagramAccount());
    return true;
  }

  if (
    (pathname === '/api/opus/instagram/generate-copy' || pathname === '/api/opus/draft-hooks-and-copy') &&
    method === 'POST'
  ) {
    try {
      const bundleGate = consumeBundleAudioQuota('Reels Cover + Caption Bundle');
      if (!bundleGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: bundleGate.reason, plan: bundleGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const bundle = generatePlatformPostBundle({
        title: body.title ? String(body.title) : undefined,
        captions: Array.isArray(body.captions) ? body.captions : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        hookSummary: body.hookSummary ? String(body.hookSummary) : undefined,
        creditAttribution: body.creditAttribution ? String(body.creditAttribution) : undefined,
      });
      sendJson(res, 200, {
        ok: true,
        caption: bundle.instagram.caption,
        hashtags: bundle.instagram.hashtags,
        hookLine: bundle.instagram.hookLine,
        hookOptions: bundle.hookOptions,
        recommendedHookCard: bundle.recommendedHookCard,
        platforms: {
          instagram: bundle.instagram,
          youtubeShorts: bundle.youtubeShorts,
          facebookReels: bundle.facebookReels,
        },
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Copy generation failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/instagram/publish' && method === 'POST') {
    try {
      const pubGate = checkSocialPublishAccess();
      if (!pubGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: pubGate.reason, plan: pubGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const rawSource = String(body.filePath || body.videoUrl || '');
      const fp = rawSource ? resolveLocalMediaPath(rawSource) : null;
      if (!fp) {
        sendJson(res, 400, {
          ok: false,
          error: 'Source MP4 file not found locally. Cut or render the clip first.',
        });
        return true;
      }
      const resPub = await publishReelToInstagram({
        clipId: String(body.clipId || `ig_${Date.now().toString(36)}`),
        sourceVideoPath: fp,
        existingCoverPath: resolveCoverLocalPath(
          body.coverUrl ? String(body.coverUrl) : undefined
        ),
        title: body.title ? String(body.title) : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        captions: Array.isArray(body.captions) ? body.captions : undefined,
        captionStyle: body.captionStyle as CaptionStyle | undefined,
        aspectMode: body.aspectMode as AspectMode | undefined,
        reframeMode: body.reframeMode as ReframeLayoutMode | undefined,
        videoFilter: body.videoFilter as VideoFilterConfig | undefined,
        customCaption: body.customCaption ? String(body.customCaption) : undefined,
        customHashtags: Array.isArray(body.customHashtags)
          ? body.customHashtags.map(String)
          : undefined,
        creditAttribution: body.creditAttribution ? String(body.creditAttribution) : undefined,
        coverTimestampSec:
          body.coverTimestampSec !== undefined ? Number(body.coverTimestampSec) : undefined,
        dryRun: Boolean(body.dryRun),
      });
      sendJson(res, resPub.ok ? 200 : 400, resPub);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Instagram publish failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/youtube/status' && method === 'GET') {
    sendJson(res, 200, { ok: true, ...getYouTubeConnectionStatus() });
    return true;
  }
  if (pathname === '/api/opus/youtube/connect' && method === 'POST') {
    try {
      const ytAlready = getYouTubeConnectionStatus().connected ? 1 : 0;
      const activeCount =
        (getInstagramConnectionStatus().connected ? 1 : 0) +
        (getFacebookConnectionStatus().connected ? 1 : 0);
      if (!ytAlready) {
        const socialGate = checkSocialAccountConnectLimit(activeCount);
        if (!socialGate.allowed) {
          sendJson(res, 402, { ok: false, quotaExceeded: true, error: socialGate.reason, plan: socialGate.plan });
          return true;
        }
      }
      const body = await readJsonBody(req);
      const resConn = await connectYouTubeAccount({
        accessToken: String(body.accessToken || ''),
        channelTitle: body.channelTitle ? String(body.channelTitle) : undefined,
      });
      sendJson(res, resConn.ok ? 200 : 400, resConn);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'YouTube connect failed' });
    }
    return true;
  }
  if (pathname === '/api/opus/youtube/disconnect' && method === 'POST') {
    sendJson(res, 200, disconnectYouTubeAccount());
    return true;
  }
  if (pathname === '/api/opus/youtube/publish' && method === 'POST') {
    try {
      const pubGate = checkSocialPublishAccess();
      if (!pubGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: pubGate.reason, plan: pubGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const rawSource = String(body.filePath || body.videoUrl || '');
      const fp = rawSource ? resolveLocalMediaPath(rawSource) : null;
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source MP4 file not found locally. Cut or render the clip first.' });
        return true;
      }
      const resPub = await publishToYouTubeShorts({
        clipId: String(body.clipId || `yt_${Date.now().toString(36)}`),
        sourceVideoPath: fp,
        existingCoverPath: resolveCoverLocalPath(body.coverUrl ? String(body.coverUrl) : undefined),
        title: body.title ? String(body.title) : undefined,
        customTitle: body.customTitle ? String(body.customTitle) : undefined,
        customDescription: body.customDescription ? String(body.customDescription) : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        captions: Array.isArray(body.captions) ? body.captions : undefined,
        captionStyle: body.captionStyle as CaptionStyle | undefined,
        aspectMode: body.aspectMode as AspectMode | undefined,
        reframeMode: body.reframeMode as ReframeLayoutMode | undefined,
        videoFilter: body.videoFilter as VideoFilterConfig | undefined,
        creditAttribution: body.creditAttribution ? String(body.creditAttribution) : undefined,
        dryRun: Boolean(body.dryRun),
      });
      sendJson(res, resPub.ok ? 200 : 400, resPub);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'YouTube publish failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/facebook/status' && method === 'GET') {
    sendJson(res, 200, { ok: true, ...getFacebookConnectionStatus() });
    return true;
  }
  if (pathname === '/api/opus/facebook/connect' && method === 'POST') {
    try {
      const fbAlready = getFacebookConnectionStatus().connected ? 1 : 0;
      const activeCount =
        (getInstagramConnectionStatus().connected ? 1 : 0) +
        (getYouTubeConnectionStatus().connected ? 1 : 0);
      if (!fbAlready) {
        const socialGate = checkSocialAccountConnectLimit(activeCount);
        if (!socialGate.allowed) {
          sendJson(res, 402, { ok: false, quotaExceeded: true, error: socialGate.reason, plan: socialGate.plan });
          return true;
        }
      }
      const body = await readJsonBody(req);
      const resConn = await connectFacebookAccount({
        accessToken: String(body.accessToken || ''),
        pageId: body.pageId ? String(body.pageId) : undefined,
      });
      sendJson(res, resConn.ok ? 200 : 400, resConn);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Facebook connect failed' });
    }
    return true;
  }
  if (pathname === '/api/opus/facebook/disconnect' && method === 'POST') {
    sendJson(res, 200, disconnectFacebookAccount());
    return true;
  }
  if (pathname === '/api/opus/facebook/publish' && method === 'POST') {
    try {
      const pubGate = checkSocialPublishAccess();
      if (!pubGate.allowed) {
        sendJson(res, 402, { ok: false, quotaExceeded: true, error: pubGate.reason, plan: pubGate.plan });
        return true;
      }
      const body = await readJsonBody(req);
      const rawSource = String(body.filePath || body.videoUrl || '');
      const fp = rawSource ? resolveLocalMediaPath(rawSource) : null;
      if (!fp) {
        sendJson(res, 400, { ok: false, error: 'Source MP4 file not found locally. Cut or render the clip first.' });
        return true;
      }
      const resPub = await publishToFacebookReels({
        clipId: String(body.clipId || `fb_${Date.now().toString(36)}`),
        sourceVideoPath: fp,
        existingCoverPath: resolveCoverLocalPath(body.coverUrl ? String(body.coverUrl) : undefined),
        title: body.title ? String(body.title) : undefined,
        customTitle: body.customTitle ? String(body.customTitle) : undefined,
        customDescription: body.customDescription ? String(body.customDescription) : undefined,
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        captions: Array.isArray(body.captions) ? body.captions : undefined,
        captionStyle: body.captionStyle as CaptionStyle | undefined,
        aspectMode: body.aspectMode as AspectMode | undefined,
        reframeMode: body.reframeMode as ReframeLayoutMode | undefined,
        videoFilter: body.videoFilter as VideoFilterConfig | undefined,
        creditAttribution: body.creditAttribution ? String(body.creditAttribution) : undefined,
        dryRun: Boolean(body.dryRun),
      });
      sendJson(res, resPub.ok ? 200 : 400, resPub);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Facebook publish failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/copy-style' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const urlOrPath = String(body.urlOrPath || body.url || body.filePath || '');
      if (!urlOrPath) {
        sendJson(res, 400, { ok: false, error: 'Missing reference video URL or local path.' });
        return true;
      }
      const resData = await analyzeReferenceStyle(urlOrPath);
      sendJson(res, 200, resData);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Style analysis failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/webhook-job' && method === 'POST') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    try {
      const body = await readJsonBody(req);
      const sourceUrl = String(body.sourceUrl || body.url || '');
      if (!sourceUrl) {
        sendJson(res, 400, { ok: false, error: 'sourceUrl is required' });
        return true;
      }
      const job = enqueueWebhookClipJob({
        sourceUrl,
        platform: (body.platform as Platform) || 'youtube',
        streamerName: body.streamerName ? String(body.streamerName) : undefined,
        aspectMode: (body.aspectMode as AspectMode) || '9:16-split',
        durationSec: body.durationSec ? Number(body.durationSec) : 25,
        customPrompt: body.customPrompt ? String(body.customPrompt) : undefined,
        callbackUrl: body.callbackUrl ? String(body.callbackUrl) : undefined,
      });
      sendJson(res, 202, {
        ok: true,
        jobId: job.jobId,
        claimToken: job.claimToken,
        status: job.status,
        pollUrl: `/api/opus/jobs/${job.jobId}`,
        claimUrl: `/api/opus/claim/${job.claimToken}`,
        previewUrl: `/preview/${job.jobId}`,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Failed to queue job' });
    }
    return true;
  }

  if (pathname === '/api/opus/jobs' && method === 'GET') {
    sendJson(res, 200, { ok: true, jobs: getAllAsyncJobs() });
    return true;
  }

  if (pathname.startsWith('/api/opus/jobs/') && method === 'GET') {
    const jobId = pathname.slice('/api/opus/jobs/'.length).trim();
    const job = getAsyncJob(jobId);
    if (!job) {
      sendJson(res, 404, { ok: false, error: 'Job not found' });
      return true;
    }
    sendJson(res, 200, { ok: true, job, previewUrl: `/preview/${job.jobId}` });
    return true;
  }

  if (pathname.startsWith('/api/opus/claim/') && method === 'GET') {
    const token = pathname.slice('/api/opus/claim/'.length).trim();
    const job = claimJobByToken(token);
    if (!job) {
      sendJson(res, 404, { ok: false, error: 'Claim link invalid or expired' });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      jobId: job.jobId,
      status: job.status,
      streamerName: job.streamerName,
      clipPublicUrl: job.clipPublicUrl,
      storyboardUrl: job.storyboardUrl,
      previewUrl: `/preview/${job.jobId}`,
      expiresAt: job.expiresAt,
      hookReport: job.hookReport,
    });
    return true;
  }

  if (pathname === '/api/db/state' && method === 'GET') {
    try {
      const session = getAuthSession();
      if (!session.signedIn || !session.userId) {
        sendJson(res, 200, {
          ok: true,
          state: { streamers: [], clips: [], templates: [], posts: [] },
          stats: { engine: 'sqlite_relational', counts: { streamers: 0, clips: 0, captions: 0, templates: 0, posts: 0 } },
        });
        return true;
      }
      const state = loadStructuredWorkspaceState(session.userId);
      const stats = getStructuredDbStats(session.userId);
      sendJson(res, 200, { ok: true, state, stats });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'DB read failed' });
    }
    return true;
  }

  if (pathname === '/api/db/state' && method === 'PUT') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    try {
      const body = await readJsonBody(req);
      const result = syncWorkspaceToStructuredDb(body, authGate.userId);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'DB write failed' });
    }
    return true;
  }

  if (pathname === '/api/db/stats' && method === 'GET') {
    try {
      const session = getAuthSession();
      sendJson(res, 200, {
        ok: true,
        ...getStructuredDbStats(session.signedIn && session.userId ? session.userId : '__unauth__'),
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'DB stats failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/runtime-status' && method === 'GET') {
    const rt = await getLocalRuntimeStatus();
    sendJson(res, 200, {
      ...rt,
      auth: toPublicAuth(getAuthSession()),
      plan: toPublicPlan(getPlanState()),
      packs: PRICING_PLANS,
    });
    return true;
  }

  if (pathname === '/api/opus/auth/status' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      auth: toPublicAuth(getAuthSession()),
      plan: toPublicPlan(getPlanState()),
      packs: PRICING_PLANS,
    });
    return true;
  }

  if (pathname === '/api/opus/auth/verify-email' && method === 'POST') {
    if (!checkAuthRateLimit(req)) {
      sendJson(res, 429, { ok: false, valid: false, reason: 'Too many requests. Please wait a minute.' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const result = await verifyEmailLive(typeof body.email === 'string' ? body.email : '');
      sendJson(res, 200, { ok: true, valid: result.valid, reason: result.reason });
    } catch {
      sendJson(res, 400, { ok: false, valid: false, reason: 'Could not verify email address.' });
    }
    return true;
  }

  if (pathname === '/api/opus/auth/signin' && method === 'POST') {
    if (!checkAuthRateLimit(req)) {
      sendJson(res, 429, { ok: false, error: 'Too many sign-in attempts. Please wait a minute.' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const rememberMe = Boolean(body.rememberMe);
      const resAuth = signInWithCredentials({
        email: typeof body.email === 'string' ? body.email : '',
        password: typeof body.password === 'string' ? body.password : '',
        rememberMe,
      });
      if (!resAuth.ok || !resAuth.sessionToken) {
        sendJson(res, 401, { ok: false, error: resAuth.error || 'Invalid email or password.' });
        return true;
      }
      res.setHeader(
        'Set-Cookie',
        buildSessionSetCookie(resAuth.sessionToken, isHttpsRequest(req), rememberMe)
      );
      sendJson(res, 200, {
        ok: true,
        auth: toPublicAuth(resAuth.auth),
        plan: toPublicPlan(resAuth.plan),
        packs: PRICING_PLANS,
      });
    } catch {
      sendJson(res, 400, { ok: false, error: 'Authentication request failed.' });
    }
    return true;
  }

  if (pathname === '/api/opus/auth/signup' && method === 'POST') {
    if (!checkAuthRateLimit(req)) {
      sendJson(res, 429, { ok: false, error: 'Too many sign-up attempts. Please wait a minute.' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const rememberMe = Boolean(body.rememberMe);
      const resAuth = await signUpWithCredentials({
        username: typeof body.username === 'string' ? body.username : '',
        email: typeof body.email === 'string' ? body.email : '',
        password: typeof body.password === 'string' ? body.password : '',
        rememberMe,
      });
      if (!resAuth.ok || !resAuth.sessionToken) {
        sendJson(res, 400, {
          ok: false,
          field: resAuth.field,
          error: resAuth.error || 'Could not create account.',
        });
        return true;
      }
      res.setHeader(
        'Set-Cookie',
        buildSessionSetCookie(resAuth.sessionToken, isHttpsRequest(req), rememberMe)
      );
      sendJson(res, 200, {
        ok: true,
        auth: toPublicAuth(resAuth.auth),
        plan: toPublicPlan(resAuth.plan),
        packs: PRICING_PLANS,
      });
    } catch {
      sendJson(res, 400, { ok: false, error: 'Account creation failed.' });
    }
    return true;
  }

  if (pathname === '/api/opus/auth/signout' && method === 'POST') {
    const out = signOutSession();
    res.setHeader('Set-Cookie', buildClearSessionCookie(isHttpsRequest(req)));
    sendJson(res, 200, {
      ok: true,
      auth: toPublicAuth(out),
      plan: toPublicPlan(getPlanState(out)),
      packs: PRICING_PLANS,
    });
    return true;
  }

  if (pathname === '/api/opus/plan/status' && method === 'GET') {
    sendJson(res, 200, { ok: true, plan: getPlanState(), packs: PRICING_PLANS });
    return true;
  }

  if (pathname === '/api/opus/plan/merchant-upi' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const resCfg = updateMerchantUpiSettings({
        upiId: String(body.upiId || ''),
        payeeName: body.payeeName ? String(body.payeeName) : undefined,
      });
      sendJson(res, resCfg.ok ? 200 : 403, resCfg);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Could not update Merchant UPI' });
    }
    return true;
  }

  if (pathname === '/api/opus/plan/consume-clip' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const durationSec = Math.max(1, Number(body.durationSec) || 30);
      const quota = consumeClipQuota(durationSec);
      sendJson(res, quota.allowed ? 200 : quota.authRequired ? 401 : 402, { ok: quota.allowed, ...quota });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Clip quota check failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/plan/consume-export' && method === 'POST') {
    const quota = consumeExportQuota();
    sendJson(res, quota.allowed ? 200 : quota.authRequired ? 401 : 402, { ok: quota.allowed, ...quota });
    return true;
  }

  if (pathname === '/api/opus/plan/checkout' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const packId = (body.packId as CreditPackId) || 'plan_1999';
      const order = createCheckoutOrder({ packId });
      sendJson(res, 200, { ok: true, order });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Checkout order failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/plan/verify' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const verified = verifyCheckoutOrder({
        orderId: String(body.orderId || ''),
        paymentRef: body.paymentRef ? String(body.paymentRef) : undefined,
      });
      sendJson(res, verified.ok ? 200 : 400, verified);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Payment verify failed' });
    }
    return true;
  }

  if (pathname === '/api/opus/sample-reel' && method === 'POST') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    const sample = await ensureSampleReelMp4();
    sendJson(res, sample.ok ? 200 : 500, sample);
    return true;
  }

  if (pathname === '/api/opus/db/clips' && method === 'GET') {
    const session = getAuthSession();
    if (!session.signedIn || !session.userId) {
      sendJson(res, 200, { ok: true, clips: [] });
      return true;
    }
    sendJson(res, 200, { ok: true, clips: loadStructuredWorkspaceState(session.userId).clips });
    return true;
  }

  if (pathname === '/api/opus/db/clips' && method === 'POST') {
    const authGate = requireAuthenticatedUser(res);
    if (!authGate.ok) return true;
    try {
      const body = await readJsonBody(req);
      const clips = Array.isArray(body.clips) ? (body.clips as Array<{ id: string; title: string }>) : [];
      const saved = saveClipsToSqlite(clips);
      sendJson(res, 200, { ok: true, ...saved });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'SQLite clip save failed' });
    }
    return true;
  }

  return false;
}
