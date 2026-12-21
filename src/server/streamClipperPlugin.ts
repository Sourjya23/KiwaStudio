import type { Plugin, ViteDevServer } from 'vite';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { IncomingMessage, ServerResponse } from 'http';
import { FFMPEG, YT_DLP, YT_DLP_BASE_ARGS } from './mediaTools';
import { analyzeAudioSignals, detectLayoutAndFaceRoi, probeMedia } from './opusPerception';
import { prepareContextHookAndCaptions } from './autoHookCaptioner';
import { generateAutoCover } from './opusCoverGenerator';
import { consumeClipQuota, runWithHttpSession, toPublicPlan } from './localDb';

const execFileAsync = promisify(execFile);

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 10 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function formatSecToTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function streamClipperPlugin(): Plugin {
  return {
    name: 'kiwa-stream-clipper-plugin',
    configureServer(server: ViteDevServer) {
      // 1. POST /api/inspect-stream
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'POST' || req.url !== '/api/inspect-stream') {
          return next();
        }

        try {
          const body = await readJsonBody(req);
          const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
          if (!rawUrl) {
            return sendJson(res, 400, { error: 'Missing stream URL' });
          }

          // Use yt-dlp to inspect real live stream / video metadata
          try {
            const { stdout } = await execFileAsync(
              YT_DLP,
              [
                ...YT_DLP_BASE_ARGS,
                '--print',
                '%(title)s###%(channel)s###%(duration)s###%(thumbnail)s',
                '--no-playlist',
                rawUrl,
              ],
              { timeout: 25_000 }
            );

            const parts = stdout.trim().split('###');
            const title = parts[0]?.trim() || 'Live Stream';
            const channel = parts[1]?.trim() || 'Streamer';
            const durationSec = Number(parts[2]) || 5 * 3600 + 45 * 60;
            const thumbnail = parts[3]?.trim() || '';

            return sendJson(res, 200, {
              success: true,
              title,
              channel,
              durationSec,
              thumbnail,
            });
          } catch {
            // Fallback for offline or fast responses
            return sendJson(res, 200, {
              success: true,
              title: 'Live Stream Broadcast',
              channel: 'Live Channel',
              durationSec: 5 * 3600 + 45 * 60,
              thumbnail: '',
            });
          }
        } catch (err) {
          return sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Inspect failed',
          });
        }
      });

      // 2. POST /api/clip-stream
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'POST' || req.url !== '/api/clip-stream') {
          return next();
        }

        try {
          const body = await readJsonBody(req);
          const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
          const startSec = Math.max(0, Number(body.startSec ?? body.timestampSec ?? 0) || 0);
          const durationSec = Math.max(10, Math.min(600, Number(body.durationSec) || 60));
          const streamerName = typeof body.streamerName === 'string' ? body.streamerName : 'Streamer';
          const title = typeof body.title === 'string' ? body.title : `${streamerName} Moment`;

          const clipQuota = runWithHttpSession(req.headers.cookie, () => consumeClipQuota(durationSec));
          if (!clipQuota.allowed) {
            return sendJson(res, clipQuota.authRequired ? 401 : 402, {
              success: false,
              authRequired: Boolean(clipQuota.authRequired),
              quotaExceeded: !clipQuota.authRequired,
              error: clipQuota.reason || 'Insufficient clipping credits.',
              plan: toPublicPlan(clipQuota.plan),
            });
          }

          const clipsDir = path.resolve(process.cwd(), 'public/clips');
          if (!fs.existsSync(clipsDir)) {
            fs.mkdirSync(clipsDir, { recursive: true });
          }

          const safeTag = typeof body.clipId === 'string' ? body.clipId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
          const clipId = safeTag || `clip_${Date.now()}_${Math.floor(startSec)}`;
          const outputBase = path.join(clipsDir, clipId);
          const mp4Path = `${outputBase}.mp4`;
          const thumbPath = `${outputBase}_thumb.jpg`;

          const startTs = formatSecToTimestamp(startSec);
          const endTs = formatSecToTimestamp(startSec + durationSec);

          let hasCutFile = false;
          let cutError = '';

          if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
            const formatAttempts = [
              'bestvideo[height<=1080][vcodec^=avc1][protocol^=https]+bestaudio[language^=en][ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[language^=en][ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[format_note*=original][ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio',
              'bestvideo[height<=720][ext=mp4]+bestaudio[language^=en][ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
              'bv*+ba/b',
            ];

            for (const fmt of formatAttempts) {
              try {
                await execFileAsync(
                  YT_DLP,
                  [
                    ...YT_DLP_BASE_ARGS,
                    '--download-sections',
                    `*${startTs}-${endTs}`,
                    '-f',
                    fmt,
                    '--merge-output-format',
                    'mp4',
                    '--force-keyframes-at-cuts',
                    '--postprocessor-args',
                    'ffmpeg:-avoid_negative_ts make_zero -movflags +faststart',
                    '-o',
                    `${outputBase}.%(ext)s`,
                    '--no-playlist',
                    rawUrl,
                  ],
                  { timeout: 110_000, maxBuffer: 8 * 1024 * 1024 }
                );

                const files = fs.readdirSync(clipsDir).filter((f) => f.startsWith(clipId));
                const downloaded = files.find((f) => !f.endsWith('.part') && !f.endsWith('.jpg'));
                if (downloaded) {
                  const fullDown = path.join(clipsDir, downloaded);
                  if (!downloaded.endsWith('.mp4')) {
                    await execFileAsync(FFMPEG, ['-y', '-i', fullDown, '-c:v', 'libx264', '-preset', 'fast', '-c:a', 'aac', '-movflags', '+faststart', mp4Path], { timeout: 45_000 });
                    try {
                      fs.unlinkSync(fullDown);
                    } catch {}
                  }
                  if (fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 4096) {
                    hasCutFile = true;
                    break;
                  }
                }
              } catch (err) {
                cutError = err instanceof Error ? err.message : 'yt-dlp clip cut error';
              }
            }
          }

          if (hasCutFile && fs.existsSync(mp4Path)) {
            const [probe, audio] = await Promise.all([
              probeMedia(mp4Path),
              analyzeAudioSignals(mp4Path, [], true).catch(() => null),
            ]);
            const layout = await detectLayoutAndFaceRoi(mp4Path, probe).catch(() => null);

            // Generate crisp thumbnail at 0.8s (or mid-clip)
            const snapSec = Math.min(Math.max(0.2, (probe.durationSec || 2) * 0.2), 1.5).toFixed(2);
            try {
              await execFileAsync(FFMPEG, [
                '-y',
                '-hide_banner',
                '-loglevel',
                'error',
                '-ss',
                snapSec,
                '-i',
                mp4Path,
                '-vframes',
                '1',
                '-q:v',
                '2',
                thumbPath,
              ]);
            } catch {}

            const actualDur = Math.max(1, Number((probe.durationSec || durationSec).toFixed(2)));
            const captionSourcePref =
              body.captionSource === 'youtube' || body.captionSource === 'whisper'
                ? body.captionSource
                : 'auto';
            const suppliedCues = Array.isArray(body.cues) ? body.cues : [];

            const enriched = await prepareContextHookAndCaptions({
              clipId,
              title,
              chapterTitle: typeof body.chapterTitle === 'string' ? body.chapterTitle : undefined,
              chapterRangeLabel: typeof body.chapterRangeLabel === 'string' ? body.chapterRangeLabel : undefined,
              videoPath: mp4Path,
              streamUrl: rawUrl,
              startSec,
              durationSec: actualDur,
              captions: suppliedCues,
              hookSummary: typeof body.hookSummary === 'string' ? body.hookSummary : undefined,
              viralScore99: typeof body.viralScore99 === 'number' ? body.viralScore99 : 80,
              captionSourcePref,
              language: (body.language as import('../types').CaptionLanguage) || 'auto',
              scriptMode: (body.scriptMode as import('../types').CaptionScriptMode) || 'native',
              audioOnsetSec: audio?.firstAudioOnsetSec ?? null,
              skipPostCaption: true,
            });
            const captions = enriched.captions;
            const captionSourceUsed = enriched.captionSourceUsed;

            // Generate dedicated 4K English-only content-relevant cover thumbnail for this cut clip
            const autoCover = await generateAutoCover({
              slug: clipId,
              sourceVideoPath: mp4Path,
              captions,
              hookSummary: enriched.hookBannerText,
              badgeText: 'VIRAL CLIP',
              streamerName,
              style: 'bold-impact',
              aspect: '9:16-4k',
              durationSec: actualDur,
            }).catch(() => null);

            return sendJson(res, 200, {
              success: true,
              clipId,
              title: enriched.suggestedTitle || title,
              hookBannerText: enriched.hookBannerText,
              captionStylePatch: enriched.captionStylePatch,
              videoUrl: `/clips/${clipId}.mp4`,
              thumbnailUrl:
                autoCover?.ok && autoCover.coverUrl
                  ? autoCover.coverUrl
                  : fs.existsSync(thumbPath)
                    ? `/clips/${clipId}_thumb.jpg`
                    : '',
              durationSec: actualDur,
              width: probe.width || 1280,
              height: probe.height || 720,
              fps: Math.round(probe.fps || 60),
              facecamRoi: layout?.facecamRoi || undefined,
              captions,
              captionSourceUsed,
              audioTimeline: audio?.rmsTimeline.slice(0, 240) ?? [],
              firstAudioOnsetSec: audio?.firstAudioOnsetSec ?? null,
              hasTranscriptSubs: captions.length > 0,
              isNativeStreamCut: true,
            });
          }

          return sendJson(res, 422, {
            success: false,
            clipId,
            title,
            error: cutError || 'Could not cut an offline MP4 segment from this stream URL.',
            isNativeStreamCut: false,
          });
        } catch (err) {
          return sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Clip extraction failed',
          });
        }
      });

      const opusRouterPromise = import('./opusApiRouter');
      server.middlewares.use(async (req, res, next) => {
        try {
          const { handleOpusMiddleware } = await opusRouterPromise;
          const handled = await handleOpusMiddleware(req, res);
          if (!handled) next();
        } catch (err) {
          return sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Opus router error',
          });
        }
      });
    },
    configurePreviewServer(server) {
      // Mount the exact same /api/inspect-stream, /api/clip-stream, and Opus routes in preview mode
      const pluginObj = streamClipperPlugin();
      if (typeof pluginObj.configureServer === 'function') {
        (pluginObj.configureServer as (s: unknown) => void)(server);
      }
    },
  };
}
