/**
 * Unified Opus Engine (ports opus-pro/ai-producer-plugin, opus-skills, & opusclip-video-tools):
 *  1) Real Multi-Signal Moment Hunter (`discoverStreamMoments`) using yt-dlp metadata, YT heatmap,
 *     chapters, real transcripts, and local perception/motion SNN (ZERO fake hardcoded clips).
 *  2) Local EditingScript Executor (`applyEditingScriptToMedia`) supporting phrase cuts & bleep censor.
 *  3) Lossless / Animated Multi-Format Renderer (`renderFormattedClip` & `renderMultiFormatBundle`)
 *     using Pillow PNG caption & Hook Card compositing (works reliably on standard Homebrew FFmpeg).
 *  4) Reference Video Style Scanner (`analyzeReferenceStyle`) mapping cadence + colors to BrandTemplate.
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  AspectMode,
  BrandTemplate,
  CaptionStyle,
  ColdOpenHookConfig,
  Platform,
  ReframeLayoutMode,
  ReframePlan,
  VideoFilterConfig,
  WordCue,
} from '../types';
import {
  FFMPEG,
  FFPROBE,
  FINAL_AAC_AUDIO_FILTER,
  PYTHON3,
  VERTICAL_LUMA_SHARPEN_FILTER,
  YT_DLP,
  YT_DLP_BASE_ARGS,
  execFileAsync,
  formatSecToTimestamp,
  getBestHardwareVideoEncoder,
  getMediaCapabilities,
  getPublicClipsDir,
  getWorkDir,
} from './mediaTools';
import {
  analyzeAudioSignals,
  detectLayoutAndFaceRoi,
  detectScenes,
  perceiveVideo,
  probeMedia,
} from './opusPerception';
import {
  extractTranscriptFromAudioRange,
  extractTranscriptFromLocalVideo,
  extractTranscriptFromUrl,
  synthesizeLocalVoiceover,
  writeBleepToneWav,
  type TranscriptExtractionResult,
} from './opusTranscript';
import { buildClipCuesFromSegments, isExcitementText, type TimedSegment } from '../lib/opusCaptions';
import { findTurnMarkers } from '../lib/opusReadability';
import {
  compileKeepSegments,
  type CensorSpan,
  type EditingScriptState,
  type TextOverlay,
} from '../lib/opusEditingScript';
import { prescanStreamAudio } from './audioPrescan';
import { acquireChatReplay, fetchTwitchViewerClips } from './chatReplay';
import { indexStreamTranscriptForRag } from './episodicRag';
import { runHighRecallMomentFusion, snapBoundariesToWords, type FusionCandidate, type TimelineSignalPoint } from './momentFusion';
import { cleanHookPhrase } from './hookCopyDrafter';
import { buildColdOpenHookCues, buildDynamicCenterXExpr, pickSafeHookCardYPct, shiftWordCuesForColdOpen } from './opusReframe';
import { runOptionalSemanticJudge } from './semanticJudge';
import { extractVoiceBandValleys, type VoiceValley } from './voiceValleys';
import { buildFallbackClipsFromTranscript } from './localFallbackSlicer';
import { appendAntiRemovalWatermarkFilter, shouldApplyFreeWatermark } from './kiwaWatermark';

export interface DiscoveredMoment {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  hookSummary: string;
  viralScore99: number;
  audioEnergy: number;
  motionDelta: number;
  chatVelocity: number;
  transcriptExcitement: number;
  facecamRoi: { x: number; y: number; w: number; h: number };
  cues: WordCue[];
  reasonTags: string[];
  corroboratingSignals?: string[];
  tier?: 'top' | 'strong' | 'review';
  coldOpenHookSec?: number;
  whyViral?: string;
}

export interface DiscoverMomentsResult {
  ok: boolean;
  sourceUrl: string;
  platform: Platform;
  streamerName: string;
  videoTitle: string;
  totalDurationSec: number;
  width: number;
  height: number;
  fps: number;
  analysisSource:
    | 'local-perception'
    | 'transcript+heatmap'
    | 'metadata+captions'
    | 'metadata-window'
    | 'multi-signal-fusion';
  thumbnailUrl?: string;
  moments: DiscoveredMoment[];
  reviewMoments?: DiscoveredMoment[];
  signalsUsed?: string[];
  totalCandidatesEvaluated?: number;
  totalAnchorsDiscovered?: number;
  timelineSeries?: TimelineSignalPoint[];
  judgeUsed?: 'ollama' | 'gemini' | 'none';
  warnings: string[];
}

interface YtdlpHeatmapPoint {
  start_time: number;
  end_time: number;
  value: number;
}

interface YtdlpChapter {
  start_time: number;
  end_time: number;
  title?: string;
}

interface YtdlpMetadata {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  thumbnail?: string;
  view_count?: number;
  heatmap?: YtdlpHeatmapPoint[];
  chapters?: YtdlpChapter[];
  is_live?: boolean;
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function summarizeHookTitle(text: string, fallbackPrefix: string): string {
  const cleaned = cleanHookPhrase(text, 7, '');
  if (!cleaned) return fallbackPrefix;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Resolves a browser `/generated-clips/...` or `/clips/...` URL to its local disk path.
 */
export function resolveLocalMediaPath(filePathOrUrl?: string): string | null {
  if (!filePathOrUrl) return null;
  if (fs.existsSync(filePathOrUrl)) return filePathOrUrl;
  const cleanUrl = filePathOrUrl.split('?')[0].split('#')[0];
  if (cleanUrl.startsWith('/generated-clips/') || cleanUrl.startsWith('/clips/')) {
    const base = path.basename(cleanUrl);
    const candidates = [
      path.join(getPublicClipsDir(), base),
      path.resolve(process.cwd(), 'public/clips', base),
      path.resolve(process.cwd(), 'public/generated-clips', base),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return null;
}

async function fetchYtdlpMetadata(url: string): Promise<YtdlpMetadata | null> {
  try {
    const { stdout } = await execFileAsync(
      YT_DLP,
      [...YT_DLP_BASE_ARGS, '--dump-json', '--no-playlist', '--skip-download', url],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
    );
    const firstJsonLine = stdout.split('\n').find((l) => l.trim().startsWith('{'));
    if (!firstJsonLine) return null;
    return JSON.parse(firstJsonLine) as YtdlpMetadata;
  } catch {
    return null;
  }
}

function fusionCandidateToMoment(
  cand: FusionCandidate,
  fallbackTitlePrefix: string,
  facecamRoi: { x: number; y: number; w: number; h: number },
  promptKeywords: string[]
): DiscoveredMoment {
  const cues = buildClipCuesFromSegments(cand.segments, cand.startSec, cand.endSec, {
    extraKeywords: promptKeywords,
  });
  const signalSummary =
    cand.corroboratingSignals.length > 0
      ? `Signals: ${cand.corroboratingSignals.join(' + ')}`
      : 'Multi-signal window';
  return {
    id: cand.id,
    title:
      cand.suggestedTitle ||
      summarizeHookTitle(
        cand.hookSentence || cand.text,
        `${fallbackTitlePrefix} · ${formatSecToTimestamp(cand.startSec)}`
      ),
    startSec: cand.startSec,
    endSec: cand.endSec,
    durationSec: cand.durationSec,
    hookSummary:
      cand.whyViral ||
      cand.text.slice(0, 145) ||
      `${signalSummary} at ${formatSecToTimestamp(cand.startSec)}.`,
    viralScore99: cand.viralScore99,
    audioEnergy: cand.audioEnergy,
    motionDelta: cand.motionDelta,
    chatVelocity: cand.chatVelocity,
    transcriptExcitement: cand.transcriptExcitement,
    facecamRoi,
    cues,
    reasonTags: cand.reasonTags,
    corroboratingSignals: cand.corroboratingSignals,
    tier: cand.tier,
    coldOpenHookSec: cand.coldOpenHookSec,
    whyViral: cand.whyViral,
  };
}

/**
 * Hunts real viral moments for ANY YouTube / Twitch / Kick / Facebook / local video URL.
 * Uses high-recall multi-stage discovery across the entire stream (chat replay, pre-cut audio
 * dynamics, transcripts/captions, YouTube heatmap, motion peaks, and chapters) with
 * context-aware expansion, word-boundary snapping, and post-scoring NMS deduplication.
 */
export async function discoverStreamMoments(params: {
  url: string;
  filePath?: string;
  platform: Platform;
  streamerName?: string;
  targetDurationSec?: number;
  customPrompt?: string;
  maxClips?: number;
}): Promise<DiscoverMomentsResult> {
  const warnings: string[] = [];
  const targetDur = Math.max(15, Math.min(90, Math.round(params.targetDurationSec ?? 32)));
  const maxClips = Math.max(1, Math.min(50, Math.round(params.maxClips ?? 8)));
  const promptKeywords = (params.customPrompt || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const localPath = resolveLocalMediaPath(params.filePath || params.url);

  // Branch A: Local media file (full FFmpeg perception + audio pre-scan + local captions + fusion)
  if (localPath) {
    const [perception, localTranscript, audioPrescan] = await Promise.all([
      perceiveVideo(localPath),
      extractTranscriptFromLocalVideo(localPath),
      prescanStreamAudio({ url: params.url, localFilePath: localPath, durationSec: 0 }),
    ]);

    warnings.push(...audioPrescan.warnings);
    const totalDur = Math.max(4, perception.meta.durationSec);
    const faceRoi = perception.layout.facecamRoi ?? { x: 0.04, y: 0.56, w: 0.3, h: 0.36 };
    const baseName = path.basename(localPath, path.extname(localPath));

    if (localTranscript.segments.length > 0) {
      try {
        indexStreamTranscriptForRag(localPath, localTranscript.segments);
      } catch {
        // Non-fatal: SQLite RAG index skipped
      }
    }

    const fusion = runHighRecallMomentFusion({
      sourceKey: localPath,
      durationSec: totalDur,
      targetDurationSec: targetDur,
      maxClips,
      promptKeywords,
      segments: localTranscript.segments,
      audio: audioPrescan,
      motionPeaks: perception.motion.peaks,
    });

    const judge = await runOptionalSemanticJudge(fusion.moments, 12, localPath);
    const moments = judge.candidates.map((c) =>
      fusionCandidateToMoment(c, `${baseName} Highlight`, faceRoi, promptKeywords)
    );
    const reviewMoments = fusion.reviewMoments.map((c) =>
      fusionCandidateToMoment(c, `${baseName} Review`, faceRoi, promptKeywords)
    );

    return {
      ok: true,
      sourceUrl: params.url,
      platform: params.platform,
      streamerName: params.streamerName || 'Local Creator',
      videoTitle: path.basename(localPath),
      totalDurationSec: Number(totalDur.toFixed(2)),
      width: perception.meta.width,
      height: perception.meta.height,
      fps: Math.round(perception.meta.fps || 30),
      analysisSource: 'local-perception',
      moments,
      reviewMoments,
      signalsUsed: fusion.signalsUsed,
      totalCandidatesEvaluated: fusion.totalFusedCandidates,
      totalAnchorsDiscovered: fusion.totalAnchorsDiscovered,
      timelineSeries: fusion.timelineSeries,
      judgeUsed: judge.judgeUsed,
      warnings,
    };
  }

  // Branch B: Remote Stream / Video URL via yt-dlp + chat replay + audio pre-scan + transcript + heatmap
  const isHttp = /^https?:\/\//i.test(params.url);
  const [meta, transcript] = isHttp
    ? await Promise.all([fetchYtdlpMetadata(params.url), extractTranscriptFromUrl(params.url)])
    : [null, { source: 'none' as const, language: 'en', segments: [], fullText: '' }];

  const streamerName =
    meta?.channel || meta?.uploader || params.streamerName || 'Live Streamer';
  const videoTitle = meta?.title || `${streamerName} Stream Session`;
  const totalDur = Math.max(
    60,
    Math.round(
      meta?.duration ||
        (transcript.segments.length ? transcript.segments[transcript.segments.length - 1].endSec + 10 : 1200)
    )
  );
  const width = meta?.width || 1920;
  const height = meta?.height || 1080;
  const fps = Math.round(meta?.fps || 60);

  const needAudioFallbackStt = transcript.segments.length === 0;
  const [chatAnalysis, audioPrescan, viewerClips] = isHttp
    ? await Promise.all([
        acquireChatReplay(params.url, params.platform, totalDur),
        prescanStreamAudio({
          url: params.url,
          durationSec: totalDur,
          retainAudioForStt: needAudioFallbackStt,
        }),
        fetchTwitchViewerClips(params.url),
      ])
    : [null, null, []];

  if (chatAnalysis?.warnings.length) warnings.push(...chatAnalysis.warnings);
  if (audioPrescan?.warnings.length) warnings.push(...audioPrescan.warnings);

  const heatmap = Array.isArray(meta?.heatmap) ? meta!.heatmap! : [];
  const chapters = Array.isArray(meta?.chapters) ? meta!.chapters! : [];
  let effectiveSegments: TimedSegment[] = transcript.segments;
  const voiceValleys: VoiceValley[] = audioPrescan?.retainedAudioPath
    ? await extractVoiceBandValleys(audioPrescan.retainedAudioPath).catch(() => [])
    : [];

  let fusion = runHighRecallMomentFusion({
    sourceKey: params.url,
    voiceValleys,
    durationSec: totalDur,
    targetDurationSec: targetDur,
    maxClips,
    promptKeywords,
    segments: effectiveSegments,
    chat: chatAnalysis,
    audio: audioPrescan,
    heatmap,
    chapters,
    viewerClips,
  });

  // Pre-cut mlx-whisper on retained bestaudio for Twitch/Kick/uncaptioned VODs before final snap/judge
  try {
    if (needAudioFallbackStt && audioPrescan?.retainedAudioPath) {
      if (totalDur <= 1800) {
        const fullAudioTx = await extractTranscriptFromLocalVideo(audioPrescan.retainedAudioPath);
        if (fullAudioTx.segments.length > 0) {
          effectiveSegments = fullAudioTx.segments;
          fusion = runHighRecallMomentFusion({
            sourceKey: params.url,
            durationSec: totalDur,
            targetDurationSec: targetDur,
            maxClips,
            promptKeywords,
            segments: effectiveSegments,
            chat: chatAnalysis,
            audio: audioPrescan,
            voiceValleys,
            heatmap,
            chapters,
            viewerClips,
          });
        }
      } else {
        // For >30 min uncaptioned VODs, run bounded mlx-whisper on top/elite candidate windows pre-cut
        const eliteCount = fusion.moments.filter((m) => m.viralScore99 >= 97).length;
        const topCands = fusion.moments.slice(0, Math.max(6, Math.min(20, eliteCount)));
        const minDur = Math.max(12, Math.round(targetDur * 0.4));
        const maxDur = Math.max(150, Math.min(240, Math.round(targetDur * 2.5)));
        const txSlices = await Promise.all(
          topCands.map((c) =>
            extractTranscriptFromAudioRange(
              audioPrescan.retainedAudioPath!,
              Math.max(0, c.startSec - 4),
              Math.min(75, c.durationSec + 8)
            )
          )
        );
        const mergedSegs = txSlices.flatMap((r) => r.segments);
        if (mergedSegs.length > 0) {
          fusion.moments = fusion.moments.map((c, idx) => {
            const sliceSegs = txSlices[idx]?.segments ?? [];
            if (sliceSegs.length === 0) return c;
            const snapped = snapBoundariesToWords(c.startSec, c.endSec, sliceSegs, minDur, maxDur, totalDur, voiceValleys);
            const text = sliceSegs.map((s) => s.text).join(' ').trim();
            return {
              ...c,
              startSec: snapped.startSec,
              endSec: snapped.endSec,
              durationSec: Number((snapped.endSec - snapped.startSec).toFixed(2)),
              segments: sliceSegs,
              text: text || c.text,
            };
          });
          if (!fusion.signalsUsed.includes('transcript')) {
            fusion.signalsUsed = [...fusion.signalsUsed, 'transcript'];
          }
        }
      }
    }
  } finally {
    audioPrescan?.cleanupRetainedAudio?.();
  }

  if (fusion.moments.length === 0 && effectiveSegments.length > 0) {
    const recovered = buildFallbackClipsFromTranscript(effectiveSegments, {
      sourceKey: params.url,
      targetDurationSec: targetDur,
      maxClips,
      totalDurationSec: totalDur,
    });
    if (recovered.length > 0) {
      fusion.moments = recovered;
      warnings.push(`Recovered ${recovered.length} clips via deterministic speech-pause fallback slicer.`);
    }
  }

  const hasTranscript = effectiveSegments.length > 0;
  if (!hasTranscript && !chatAnalysis?.available && !audioPrescan?.available) {
    warnings.push(
      'No public captions, chat replay, or audio pre-scan were available; moments were scored from chapters and metadata.'
    );
  }

  if (effectiveSegments.length > 0) {
    try {
      indexStreamTranscriptForRag(params.url, effectiveSegments, chapters);
    } catch {
      // Non-fatal: SQLite RAG index skipped
    }
  }

  const judge = await runOptionalSemanticJudge(fusion.moments, 12, params.url);
  let analysisSource: DiscoverMomentsResult['analysisSource'] = 'metadata-window';
  if (fusion.signalsUsed.length >= 2) analysisSource = 'multi-signal-fusion';
  else if (hasTranscript && heatmap.length > 0) analysisSource = 'transcript+heatmap';
  else if (hasTranscript) analysisSource = 'metadata+captions';

  const defaultFaceRoi = { x: 0.03, y: 0.62, w: 0.25, h: 0.32 };
  const moments = judge.candidates.map((c) =>
    fusionCandidateToMoment(c, `${streamerName} Moment`, defaultFaceRoi, promptKeywords)
  );
  const reviewMoments = fusion.reviewMoments.map((c) =>
    fusionCandidateToMoment(c, `${streamerName} Review`, defaultFaceRoi, promptKeywords)
  );

  return {
    ok: true,
    sourceUrl: params.url,
    platform: params.platform,
    streamerName,
    videoTitle,
    totalDurationSec: totalDur,
    width,
    height,
    fps,
    analysisSource,
    thumbnailUrl: meta?.thumbnail,
    moments,
    reviewMoments,
    signalsUsed: fusion.signalsUsed,
    totalCandidatesEvaluated: fusion.totalFusedCandidates,
    totalAnchorsDiscovered: fusion.totalAnchorsDiscovered,
    timelineSeries: fusion.timelineSeries,
    judgeUsed: judge.judgeUsed,
    warnings,
  };
}

/**
 * Renders transparent Pillow PNG caption cards & optional Hook Title Card onto local H.264 MP4
 * when FFmpeg lacks libass/drawtext, or uses libass directly when installed.
 */
async function generateOverlayPngsWithPillow(params: {
  outDir: string;
  slug: string;
  width: number;
  height: number;
  cues: WordCue[];
  captionStyle: CaptionStyle;
  textOverlays: TextOverlay[];
  censorSpans?: CensorSpan[];
  isSplitLayout?: boolean;
  hookCardYPct?: number;
}): Promise<Array<{ pngPath: string; startSec: number; endSec: number; isHook?: boolean }>> {
  const specs: Array<{
    text: string;
    highlightWordIdx?: number;
    startSec: number;
    endSec: number;
    isHook: boolean;
    yPct: number;
    fontSize: number;
    textColor: string;
    highlightColor: string;
    bgOpacity: number;
  }> = [];

  for (const ov of params.textOverlays.slice(0, 6)) {
    const isCallout = ov.variant === 'callout';
    specs.push({
      text: ov.text,
      startSec: ov.startSec,
      endSec: ov.endSec,
      isHook: true,
      yPct: isCallout ? (ov.id.startsWith('ov_outro_') ? 82 : 24) : (params.hookCardYPct ?? 14),
      fontSize: Math.max(24, Math.round(params.width * (isCallout ? 0.03 : 0.036))),
      textColor: '#111116',
      highlightColor: ov.accentColor || params.captionStyle.highlightColor || '#f8db52',
      bgOpacity: 0.96,
    });
  }

  // Support full-clip captions (up to 180 cues) while capping per-word karaoke overlays at 220 specs
  const usableCues = params.cues.slice(0, 180);
  const offset = params.captionStyle.syncOffsetSec ?? 0;
  const textSpeed = Math.max(0.4, Math.min(2.5, params.captionStyle.textSpeed ?? 1));
  const resolvedYPct =
    params.isSplitLayout && (!params.captionStyle.y || params.captionStyle.y === 74)
      ? 50
      : params.captionStyle.y || 74;
  for (const cue of usableCues) {
    let displayText = cue.text;
    if (params.censorSpans && params.censorSpans.length > 0) {
      for (const c of params.censorSpans) {
        if (cue.endSec >= c.startSec && cue.startSec <= c.endSec) {
          const re = new RegExp(`\\b${c.originalWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
          displayText = displayText.replace(re, c.maskedWord);
        }
      }
    }

    const kMode = params.captionStyle.karaokeMode || 'word-pop';
    const isStampedHookCue = typeof cue.id === 'string' && cue.id.startsWith('hook_');
    if (isStampedHookCue) continue;
    const baseStyle = false
      ? {
          text: displayText,
          isHook: true,
          karaokeMode: kMode,
          fontFamily: params.captionStyle.fontFamily || 'Archivo Black',
          yPct: params.hookCardYPct ?? 14,
          fontSize: Math.max(28, Math.round(params.width * 0.036)),
          textColor: '#111116',
          highlightColor: params.captionStyle.highlightColor || '#f8db52',
          bgOpacity: 0.96,
        }
      : {
          text: displayText,
          isHook: false,
          karaokeMode: kMode,
          fontFamily: params.captionStyle.fontFamily || 'Archivo Black',
          yPct: resolvedYPct,
          fontSize: Math.max(
            26,
            Math.round(
              (params.captionStyle.fontSize || 32) *
                (params.width / 720) *
                (kMode === 'hormozi-bounce' ? 1.16 : kMode === 'typewriter-mono' ? 0.88 : 1)
            )
          ),
          textColor: params.captionStyle.textColor || '#ffffff',
          highlightColor:
            kMode === 'dual-color-neon'
              ? params.captionStyle.highlightColor || '#ff4f18'
              : params.captionStyle.highlightColor || '#f8db52',
          bgOpacity:
            kMode === 'hormozi-bounce'
              ? 0
              : kMode === 'glass-pill'
                ? Math.max(0.55, params.captionStyle.bgOpacity ?? 0.65)
                : params.captionStyle.bgOpacity ?? 0.65,
        };

    if (
      kMode !== 'clean-line' &&
      cue.words &&
      cue.words.length > 1 &&
      specs.length + cue.words.length <= 220
    ) {
      cue.words.forEach((w, wIdx) => {
        const relWs = cue.startSec + (w.startSec - cue.startSec) / textSpeed;
        const relWe = cue.startSec + (w.endSec - cue.startSec) / textSpeed;
        specs.push({
          ...baseStyle,
          highlightWordIdx: wIdx,
          startSec: Math.max(0, relWs + offset),
          endSec: Math.max(0.12, relWe + offset),
        });
      });
    } else {
      specs.push({
        ...baseStyle,
        startSec: Math.max(0, cue.startSec + offset),
        endSec: Math.max(0.2, cue.endSec + offset),
      });
    }
  }

  if (specs.length === 0) return [];

  const pyScript = `
import json, os, re, sys
from PIL import Image, ImageDraw, ImageFont

w, h = int(sys.argv[1]), int(sys.argv[2])
out_dir = sys.argv[3]
slug = sys.argv[4]
specs = json.loads(sys.argv[5])

bold_candidates = [
    "/System/Library/Fonts/Supplemental/Impact.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
]
mono_candidates = [
    "/System/Library/Fonts/Menlo.ttc",
    "/System/Library/Fonts/Supplemental/Courier New Bold.ttf",
    "/System/Library/Fonts/Monaco.ttf",
] + bold_candidates

script_candidates = {
    "cjk": [
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ],
    "hangul": [
        "/System/Library/Fonts/AppleSDGothicNeo.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ],
    "devanagari": [
        "/System/Library/Fonts/Kohinoor.ttc",
        "/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ],
    "bengali": [
        "/System/Library/Fonts/KohinoorBangla.ttc",
        "/System/Library/Fonts/Supplemental/Bangla Sangam MN.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ],
    "arabic": [
        "/System/Library/Fonts/GeezaPro.ttc",
        "/System/Library/Fonts/ArialHB.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ],
    "unicode": [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ],
}

def first_existing(cands):
    return next((p for p in cands if os.path.exists(p)), None)

bold_path = first_existing(bold_candidates)
mono_path = first_existing(mono_candidates)
script_paths = {k: first_existing(v) for k, v in script_candidates.items()}
font_cache = {}

def detect_script(s):
    if re.search(r"[\u4e00-\u9fff\u3040-\u30ff\u3400-\u4dbf]", s):
        return "cjk"
    if re.search(r"[\uac00-\ud7af\u1100-\u11ff]", s):
        return "hangul"
    if re.search(r"[\u0900-\u097f]", s):
        return "devanagari"
    if re.search(r"[\u0980-\u09ff]", s):
        return "bengali"
    if re.search(r"[\u0600-\u06ff\u0750-\u077f]", s):
        return "arabic"
    if any(ord(ch) > 127 for ch in s):
        return "unicode"
    return "latin"

def load_font(sz, mono=False, text=""):
    script = detect_script(text)
    if script != "latin" and script_paths.get(script):
        fp = script_paths[script]
    elif script != "latin" and script_paths.get("unicode"):
        fp = script_paths["unicode"]
    else:
        fp = mono_path if mono else bold_path
    key = (fp, sz)
    if key in font_cache:
        return font_cache[key]
    if fp:
        try:
            f = ImageFont.truetype(fp, sz)
            font_cache[key] = f
            return f
        except Exception:
            pass
    return ImageFont.load_default()

results = []
for idx, sp in enumerate(specs):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    kmode = sp.get("karaokeMode", "word-pop")
    is_mono = "Mono" in sp.get("fontFamily", "")
    fsize = int(sp["fontSize"])
    text = sp["text"].strip()
    if kmode == "hormozi-bounce" and not sp["isHook"]:
        text = text.upper()
    if not text:
        continue
    font = load_font(fsize, mono=is_mono, text=text)

    hw_idx = sp.get("highlightWordIdx")
    if kmode == "typewriter-mono" and not sp["isHook"] and hw_idx is not None:
        toks_all = text.split()
        text = " ".join(toks_all[: max(1, int(hw_idx) + 1)])

    words = text.split()
    lines = []
    cur = []
    max_line_w = int(w * (0.76 if kmode == "hormozi-bounce" else 0.84))
    for word in words:
        trial = " ".join(cur + [word])
        bbox = draw.textbbox((0, 0), trial, font=font)
        if bbox[2] - bbox[0] > max_line_w and cur:
            lines.append(" ".join(cur))
            cur = [word]
        elif bbox[2] - bbox[0] > max_line_w and not cur and len(word) > 1:
            # Wrap long spaceless CJK/Unicode strings by character
            chunk = ""
            for ch in word:
                if chunk and draw.textbbox((0, 0), chunk + ch, font=font)[2] > max_line_w:
                    lines.append(chunk)
                    chunk = ch
                else:
                    chunk += ch
            if chunk:
                cur = [chunk]
        else:
            cur.append(word)
    if cur:
        lines.append(" ".join(cur))

    line_h = int(fsize * 1.28)
    total_h = len(lines) * line_h + 24
    center_y = int(h * (sp["yPct"] / 100.0))
    top_y = max(24, min(h - total_h - 24, center_y - total_h // 2))

    max_w = max((draw.textbbox((0, 0), ln, font=font)[2] for ln in lines), default=200)
    box_x0 = max(24, (w - max_w) // 2 - 26)
    box_x1 = min(w - 24, (w + max_w) // 2 + 26)

    if sp["isHook"]:
        draw.rounded_rectangle([box_x0, top_y - 8, box_x1, top_y + total_h], radius=16, fill=sp["highlightColor"])
        draw.rounded_rectangle([box_x0, top_y - 8, box_x1, top_y + total_h], radius=16, outline="#0f0f14", width=4)
    elif kmode == "glass-pill":
        alpha = int(max(115, min(220, sp["bgOpacity"] * 255)))
        draw.rounded_rectangle([box_x0 - 8, top_y - 8, box_x1 + 8, top_y + total_h - 2], radius=24, fill=(18, 22, 34, alpha), outline=(255, 255, 255, 110), width=2)
    elif kmode == "typewriter-mono":
        draw.rectangle([box_x0 - 6, top_y - 6, box_x1 + 6, top_y + total_h - 4], fill=(10, 12, 16, 225), outline=sp["highlightColor"], width=2)
    elif sp["bgOpacity"] > 0.05 and kmode != "hormozi-bounce":
        alpha = int(max(30, min(230, sp["bgOpacity"] * 255)))
        draw.rounded_rectangle([box_x0, top_y - 6, box_x1, top_y + total_h - 4], radius=14, fill=(15, 15, 22, alpha))

    y_cur = top_y + 8
    word_counter = 0
    for li, ln in enumerate(lines):
        bbox = draw.textbbox((0, 0), ln, font=font)
        lw = bbox[2] - bbox[0]
        x_cur = (w - lw) // 2
        if sp["isHook"]:
            draw.text((x_cur, y_cur), ln, font=font, fill=sp["textColor"])
        elif hw_idx is not None:
            for tok in ln.split():
                active_font = load_font(int(fsize * 1.12), mono=is_mono, text=text) if (kmode == "hormozi-bounce" and word_counter == int(hw_idx)) else font
                tbox = draw.textbbox((0, 0), tok + " ", font=active_font)
                tw_tok = tbox[2] - tbox[0]
                is_active = word_counter == int(hw_idx)
                col = sp["highlightColor"] if is_active else sp["textColor"]
                stroke_col = "#00e5ff" if (kmode == "dual-color-neon" and is_active) else "#0b0b10"
                stroke_w = max(3, fsize // 10) if kmode in ("hormozi-bounce", "dual-color-neon") else max(2, fsize // 14)
                if kmode == "highlight-bar" and is_active:
                    draw.rounded_rectangle([x_cur - 6, y_cur - 2, x_cur + tw_tok - 4, y_cur + line_h - 8], radius=8, fill="#0f0f14")
                draw.text((x_cur, y_cur), tok, font=active_font, fill=col, stroke_width=stroke_w, stroke_fill=stroke_col)
                x_cur += tw_tok
                word_counter += 1
        else:
            draw.text((x_cur, y_cur), ln, font=font, fill=sp["highlightColor"] if li == len(lines) - 1 else sp["textColor"], stroke_width=max(2, fsize // 14), stroke_fill="#0b0b10")
        y_cur += line_h

    png_path = os.path.join(out_dir, f"{slug}_ov_{idx:03d}.png")
    im.save(png_path, "PNG")
    results.append({"pngPath": png_path, "startSec": sp["startSec"], "endSec": sp["endSec"], "isHook": sp["isHook"]})

print(json.dumps(results))
`;

  try {
    const { stdout } = await execFileAsync(
      PYTHON3,
      [
        '-c',
        pyScript,
        String(params.width),
        String(params.height),
        params.outDir,
        params.slug,
        JSON.stringify(specs),
      ],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
    );
    return JSON.parse(stdout.trim()) as Array<{ pngPath: string; startSec: number; endSec: number; isHook?: boolean }>;
  } catch {
    return [];
  }
}

/**
 * Executes timeline deletions (`delete_phrase` / `drop_section` / `trim_section` / `reorder_sections`)
 * and audio censoring (`beep` tone mix / mute) locally on a source MP4 file.
 */
export async function applyEditingScriptToMedia(
  inputPath: string,
  state: EditingScriptState,
  slug: string
): Promise<{
  ok: boolean;
  outputPath?: string;
  publicUrl?: string;
  durationSec: number;
  cues: WordCue[];
  error?: string;
}> {
  if (!fs.existsSync(inputPath)) {
    return { ok: false, durationSec: state.durationSec, cues: state.cues, error: 'Source clip file not found.' };
  }

  const probe = await probeMedia(inputPath);
  const keepSegs = compileKeepSegments(state);
  const workDir = getWorkDir('edits');
  const publicDir = getPublicClipsDir();
  const safeSlug = `${slug.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now().toString(36)}`;
  const finalOut = path.join(publicDir, `${safeSlug}-edited.mp4`);

  const hasCensorBeep = state.censorSpans.some((c) => c.beep);
  const bleepPath = path.join(workDir, `${safeSlug}-bleep.wav`);
  if (hasCensorBeep) {
    writeBleepToneWav(bleepPath, Math.max(2.0, state.durationSec), 1000, 0.35);
  }

  try {
    // 1. Apply censor mute / bleep first on the full source timeline if any censor spans exist
    let stage1Path = inputPath;
    if (state.censorSpans.length > 0 && probe.hasAudio) {
      const censorStagePath = path.join(workDir, `${safeSlug}-censored.mp4`);
      const muteConditions = state.censorSpans
        .map((c) => `between(t,${Math.max(0, c.startSec).toFixed(2)},${Math.max(c.startSec + 0.15, c.endSec).toFixed(2)})`)
        .join('+');

      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];
      if (hasCensorBeep) {
        args.push('-i', bleepPath);
        const beepConditions = state.censorSpans
          .filter((c) => c.beep)
          .map((c) => `between(t,${Math.max(0, c.startSec).toFixed(2)},${Math.max(c.startSec + 0.15, c.endSec).toFixed(2)})`)
          .join('+');
        args.push(
          '-filter_complex',
          `[0:a]volume=enable='${muteConditions}':volume=0[muted];[1:a]volume=enable='not(${beepConditions})':volume=0[bleep];[muted][bleep]amix=inputs=2:duration=first:dropout_transition=0[aout]`,
          '-map',
          '0:v',
          '-map',
          '[aout]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          censorStagePath
        );
      } else {
        args.push(
          '-af',
          `volume=enable='${muteConditions}':volume=0`,
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          censorStagePath
        );
      }

      await execFileAsync(FFMPEG, args, { timeout: 60_000 });
      stage1Path = censorStagePath;
    }

    // 2. Apply section keep/cut/reorder concat if segments modified
    const fullLength = keepSegs.length === 1 && keepSegs[0].startSec <= 0.08 && Math.abs(keepSegs[0].endSec - probe.durationSec) <= 0.25;
    if (!fullLength && keepSegs.length > 0) {
      const filterParts: string[] = [];
      const concatInputs: string[] = [];
      keepSegs.forEach((seg, idx) => {
        filterParts.push(`[0:v]trim=start=${seg.startSec}:end=${seg.endSec},setpts=PTS-STARTPTS[v${idx}]`);
        if (probe.hasAudio) {
          filterParts.push(`[0:a]atrim=start=${seg.startSec}:end=${seg.endSec},asetpts=PTS-STARTPTS[a${idx}]`);
          concatInputs.push(`[v${idx}][a${idx}]`);
        } else {
          concatInputs.push(`[v${idx}]`);
        }
      });
      const concatFilter = `${filterParts.join(';')};${concatInputs.join('')}concat=n=${keepSegs.length}:v=1:a=${probe.hasAudio ? 1 : 0}[vout]${probe.hasAudio ? '[aout]' : ''}`;
      const args = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        stage1Path,
        '-filter_complex',
        concatFilter,
        '-map',
        '[vout]',
        ...(probe.hasAudio ? ['-map', '[aout]'] : []),
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        finalOut,
      ];
      await execFileAsync(FFMPEG, args, { timeout: 90_000 });
    } else if (stage1Path !== inputPath) {
      fs.copyFileSync(stage1Path, finalOut);
    } else {
      fs.copyFileSync(inputPath, finalOut);
    }

    const outProbe = await probeMedia(finalOut);
    return {
      ok: true,
      outputPath: finalOut,
      publicUrl: `/generated-clips/${path.basename(finalOut)}`,
      durationSec: Number(outProbe.durationSec.toFixed(2)),
      cues: state.cues,
    };
  } catch (err) {
    return {
      ok: false,
      durationSec: state.durationSec,
      cues: state.cues,
      error: err instanceof Error ? err.message : 'Editing render failed',
    };
  } finally {
    if (fs.existsSync(bleepPath)) {
      try {
        fs.unlinkSync(bleepPath);
      } catch {
        // ignore
      }
    }
  }
}

export function getDimensionsForAspect(mode: AspectMode): { width: number; height: number } {
  if (
    mode === '9:16-split' ||
    mode === '9:16' ||
    mode === '9:16-pip' ||
    mode === '9:16-podcast-3' ||
    mode === '9:16-blur-card'
  ) {
    return { width: 1080, height: 1920 };
  }
  if (mode === '4:5') return { width: 1080, height: 1350 };
  if (mode === '3:4') return { width: 1080, height: 1440 };
  if (mode === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

export function buildVideoGradeFilter(videoFilter: VideoFilterConfig): string {
  const b = Math.max(-0.5, Math.min(0.5, (videoFilter.brightness || 1) - 1)).toFixed(2);
  const c = Math.max(0.5, Math.min(1.8, videoFilter.contrast || 1)).toFixed(2);
  const s = Math.max(0, Math.min(2.2, videoFilter.saturate || 1)).toFixed(2);
  const baseEq = `eq=brightness=${b}:contrast=${c}:saturation=${s}`;
  switch (videoFilter.preset) {
    case 'warm-film':
      return `${baseEq},colorbalance=rs=0.07:gs=0.02:bs=-0.06:rm=0.05:bm=-0.04`;
    case 'podcast-clean':
      return `${baseEq},colorbalance=rs=0.04:gs=0.01:bs=-0.02,eq=gamma=1.04`;
    case 'high-contrast-dark':
      return `${baseEq},eq=contrast=${Math.min(1.8, (videoFilter.contrast || 1.24) + 0.08).toFixed(2)}:brightness=-0.03`;
    case 'teal-orange':
      return `${baseEq},colorbalance=rs=-0.09:gs=0.02:bs=0.11:rh=0.11:gh=0.03:bh=-0.08`;
    case 'noir':
      return `eq=brightness=${b}:contrast=${c}:saturation=0`;
    default:
      return baseEq;
  }
}

/**
 * Renders formatted, filtered, caption-burned, loudnormed MP4 ready for Shorts / Reels / TikTok.
 */
/**
 * Verifies the rendered MP4 video stream actually spans the full audio/expected duration
 * (catches truncated hardware-encoder outputs where audio continues after video freezes).
 */
async function verifyRenderedStreamExtent(
  filePath: string
): Promise<{ ok: boolean; videoSec: number; audioSec: number }> {
  try {
    const res = await execFileAsync(
      FFPROBE,
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,duration',
        '-of',
        'default=noprint_wrappers=1',
        filePath,
      ],
      { timeout: 8000 }
    );
    let videoSec = 0;
    let audioSec = 0;
    let curType = '';
    for (const raw of (res.stdout || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('codec_type=')) {
        curType = line.slice('codec_type='.length);
      } else if (line.startsWith('duration=')) {
        const val = Number(line.slice('duration='.length));
        if (Number.isFinite(val)) {
          if (curType === 'video') videoSec = val;
          else if (curType === 'audio') audioSec = val;
        }
      }
    }
    if (videoSec <= 0.2) return { ok: false, videoSec, audioSec };
    if (audioSec > 1.0 && videoSec + 0.9 < audioSec) {
      return { ok: false, videoSec, audioSec };
    }
    return { ok: true, videoSec, audioSec };
  } catch {
    return { ok: true, videoSec: 0, audioSec: 0 };
  }
}

export async function renderFormattedClip(params: {
  inputPath: string;
  slug: string;
  aspectMode: AspectMode;
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  cues: WordCue[];
  facecamRoi?: { x: number; y: number; w: number; h: number };
  reframeMode?: ReframeLayoutMode;
  reframePlan?: ReframePlan;
  coldOpenHook?: ColdOpenHookConfig;
  avoidBurnedSubtitles?: boolean;
  textOverlays?: TextOverlay[];
  censorSpans?: CensorSpan[];
  burnCaptions?: boolean;
  voiceoverText?: string;
  watermark?: boolean;
}): Promise<{
  ok: boolean;
  aspectMode: AspectMode;
  outputPath?: string;
  publicUrl?: string;
  width: number;
  height: number;
  durationSec: number;
  fileSizeBytes?: number;
  error?: string;
}> {
  if (!fs.existsSync(params.inputPath)) {
    return {
      ok: false,
      aspectMode: params.aspectMode,
      width: 1080,
      height: 1920,
      durationSec: 0,
      error: 'Source clip file not found.',
    };
  }

  const probe = await probeMedia(params.inputPath);
  const { width, height } = getDimensionsForAspect(params.aspectMode);
  const publicDir = getPublicClipsDir();
  const workDir = getWorkDir('renders');
  const safeSlug = `${params.slug.replace(/[^a-zA-Z0-9_-]/g, '_')}_${params.aspectMode.replace(':', 'x')}_${Date.now().toString(36)}`;
  const outPath = path.join(publicDir, `${safeSlug}.mp4`);

  const eqFilter = buildVideoGradeFilter(params.videoFilter);
  const speed = Math.max(0.75, Math.min(1.75, params.videoFilter.playbackSpeed || 1));

  // Optional Cold-Open Hook stitching (slice [startSec..startSec+durationSec] and prepend at t=0)
  const hookEnabled =
    Boolean(params.coldOpenHook?.enabled) &&
    probe.durationSec >= 10 &&
    (params.coldOpenHook?.durationSec ?? 0) >= 1.0;
  const hookDur = hookEnabled
    ? Math.min(3.5, Math.max(1.2, params.coldOpenHook!.durationSec || 2.0))
    : 0;
  const hookStart = hookEnabled
    ? Math.max(1.5, Math.min(Math.max(1.5, probe.durationSec - hookDur - 0.5), params.coldOpenHook!.startSec || probe.durationSec * 0.6))
    : 0;
  const hookEnd = Number((hookStart + hookDur).toFixed(2));

  // Build `[vsrc]` and `[asrc]` handles accounting for Cold-Open Hook and Burned-Sub Guard
  const preParts: string[] = [];
  const bottomRatio =
    params.avoidBurnedSubtitles && (params.reframePlan?.cropBottomRatio ?? 0) > 0
      ? Math.min(0.24, Math.max(0.08, params.reframePlan!.cropBottomRatio))
      : 0;
  const bottomCropStr =
    bottomRatio > 0 ? `,crop=iw:ih*${(1 - bottomRatio).toFixed(3)}:0:0` : '';

  if (hookEnabled) {
    preParts.push(
      `[0:v]split=2[vh_raw][vb_raw]`,
      `[vh_raw]trim=start=${hookStart.toFixed(2)}:end=${hookEnd.toFixed(2)},setpts=PTS-STARTPTS[vhook]`,
      `[vb_raw]setpts=PTS-STARTPTS[vbody]`,
      `[vhook][vbody]concat=n=2:v=1:a=0${bottomCropStr}[vsrc]`
    );
    if (probe.hasAudio) {
      preParts.push(
        `[0:a]asplit=2[ah_raw][ab_raw]`,
        `[ah_raw]atrim=start=${hookStart.toFixed(2)}:end=${hookEnd.toFixed(2)},asetpts=PTS-STARTPTS[ahook]`,
        `[ab_raw]asetpts=PTS-STARTPTS[abody]`,
        `[ahook][abody]concat=n=2:v=0:a=1[asrc]`
      );
    }
  } else {
    preParts.push(bottomCropStr ? `[0:v]null${bottomCropStr}[vsrc]` : `[0:v]null[vsrc]`);
    if (probe.hasAudio) preParts.push(`[0:a]anull[asrc]`);
  }

  const effectiveReframe: Exclude<ReframeLayoutMode, 'auto'> =
    !params.reframeMode || params.reframeMode === 'auto'
      ? (params.reframePlan?.recommendedLayout ??
          (params.aspectMode === '9:16-split' ? 'facecam-split' : 'track-speaker'))
      : params.reframeMode;

  const isSplitLayout =
    params.aspectMode === '9:16-split' ||
    (params.aspectMode === '9:16' &&
      (effectiveReframe === 'dual-speakers' || effectiveReframe === 'quad-panel'));

  let baseVideoGraph = preParts.join(';');
  if (isSplitLayout) {
    if (effectiveReframe === 'quad-panel') {
      const quads = params.reframePlan?.quadCrops ?? [
        { x: 0, y: 0, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        { x: 0, y: 0.5, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
      ];
      baseVideoGraph += ';' + [
        `[vsrc]split=4[vq0][vq1][vq2][vq3]`,
        ...quads.map(
          (q, i) =>
            `[vq${i}]crop=iw*${q.w.toFixed(3)}:ih*${q.h.toFixed(3)}:iw*${q.x.toFixed(3)}:ih*${q.y.toFixed(3)},scale=540:960:force_original_aspect_ratio=increase,crop=540:960,setsar=1[vt${i}]`
        ),
        `[vt0][vt1]hstack=inputs=2[vrow0]`,
        `[vt2][vt3]hstack=inputs=2[vrow1]`,
        `[vrow0][vrow1]vstack=inputs=2,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`,
      ].join(';');
    } else if (effectiveReframe === 'dual-speakers') {
      const duals = params.reframePlan?.dualCrops ?? [
        { x: 0, y: 0.04, w: 0.5, h: 0.88 },
        { x: 0.5, y: 0.04, w: 0.5, h: 0.88 },
      ];
      baseVideoGraph += ';' + [
        `[vsrc]split=2[vd0][vd1]`,
        `[vd0]crop=iw*${duals[0].w.toFixed(3)}:ih*${duals[0].h.toFixed(3)}:iw*${duals[0].x.toFixed(3)}:ih*${duals[0].y.toFixed(3)},scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,setsar=1[vtop]`,
        `[vd1]crop=iw*${duals[1].w.toFixed(3)}:ih*${duals[1].h.toFixed(3)}:iw*${duals[1].x.toFixed(3)}:ih*${duals[1].y.toFixed(3)},scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,setsar=1[vbot]`,
        `[vtop][vbot]vstack=inputs=2,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`,
      ].join(';');
    } else {
      const roi = params.facecamRoi || { x: 0.03, y: 0.62, w: 0.28, h: 0.32 };
      const topH = 1220;
      const botH = 1920 - topH;
      baseVideoGraph += ';' + [
        `[vsrc]split=2[vtop_raw][vbot_raw]`,
        `[vtop_raw]scale=1080:${topH}:force_original_aspect_ratio=increase,crop=1080:${topH},setsar=1[vtop]`,
        `[vbot_raw]crop=iw*${roi.w.toFixed(3)}:ih*${roi.h.toFixed(3)}:iw*${roi.x.toFixed(3)}:ih*${roi.y.toFixed(3)},scale=1080:${botH}:force_original_aspect_ratio=increase,crop=1080:${botH},setsar=1[vbot]`,
        `[vtop][vbot]vstack=inputs=2,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`,
      ].join(';');
    }
  } else if (params.aspectMode === '9:16-pip') {
    const roi = params.facecamRoi || { x: 0.03, y: 0.62, w: 0.28, h: 0.32 };
    baseVideoGraph += ';' + [
      `[vsrc]split=2[vbg_pip][vcam_pip]`,
      `[vbg_pip]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,${VERTICAL_LUMA_SHARPEN_FILTER}[vpip_main]`,
      `[vcam_pip]crop=iw*${roi.w.toFixed(3)}:ih*${roi.h.toFixed(3)}:iw*${roi.x.toFixed(3)}:ih*${roi.y.toFixed(3)},scale=340:340:force_original_aspect_ratio=increase,crop=340:340,pad=348:348:4:4:color=#ff4f18,setsar=1[vpip_box]`,
      `[vpip_main][vpip_box]overlay=W-w-44:H-h-180,${eqFilter}[vbase]`,
    ].join(';');
  } else if (params.aspectMode === '9:16-podcast-3') {
    baseVideoGraph += ';' + [
      `[vsrc]split=3[vp0][vp1][vp2]`,
      `[vp0]crop=iw*0.48:ih*0.52:iw*0.02:ih*0.04,scale=540:880:force_original_aspect_ratio=increase,crop=540:880,setsar=1[vpt0]`,
      `[vp1]crop=iw*0.48:ih*0.52:iw*0.50:ih*0.04,scale=540:880:force_original_aspect_ratio=increase,crop=540:880,setsar=1[vpt1]`,
      `[vp2]crop=iw*0.62:ih*0.50:iw*0.19:ih*0.46,scale=1080:1040:force_original_aspect_ratio=increase,crop=1080:1040,setsar=1[vpbot]`,
      `[vpt0][vpt1]hstack=inputs=2[vprow]`,
      `[vprow][vpbot]vstack=inputs=2,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`,
    ].join(';');
  } else if (params.aspectMode === '9:16-blur-card') {
    baseVideoGraph += ';' + [
      `[vsrc]split=2[vbg_blur][vfg_card]`,
      `[vbg_blur]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=24:2,eq=brightness=-0.12:saturation=1.15,setsar=1[vblur_back]`,
      `[vfg_card]scale=${width}:608:force_original_aspect_ratio=decrease,setsar=1,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vblur_fg]`,
      `[vblur_back][vblur_fg]overlay=(W-w)/2:(H-h)/2[vbase]`,
    ].join(';');
  } else if (params.aspectMode === '9:16' || params.aspectMode === '4:5' || params.aspectMode === '3:4') {
    if (
      (effectiveReframe === 'track-speaker' || effectiveReframe === 'active-speaker') &&
      params.reframePlan?.shotFocus &&
      params.reframePlan.shotFocus.length > 0
    ) {
      const cxExpr = buildDynamicCenterXExpr(params.reframePlan.shotFocus);
      baseVideoGraph += `;[vsrc]crop=w='min(iw,ih*${width}/${height})':h=ih:x='max(0,min(iw-ow,(iw-ow)*(${cxExpr})))':y=0,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`;
    } else {
      baseVideoGraph += `;[vsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,${VERTICAL_LUMA_SHARPEN_FILTER},${eqFilter}[vbase]`;
    }
  } else if (params.aspectMode === '1:1') {
    baseVideoGraph += `;[vsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,${eqFilter}[vbase]`;
  } else {
    baseVideoGraph += `;[vsrc]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0f0f14,setsar=1,${eqFilter}[vbase]`;
  }

  if (Math.abs(speed - 1) > 0.02) {
    baseVideoGraph += `;[vbase]setpts=(PTS-STARTPTS)/${speed.toFixed(3)}[vspeed]`;
  } else {
    baseVideoGraph += `;[vbase]null[vspeed]`;
  }

  const shiftedCues = hookEnabled
    ? [
        ...buildColdOpenHookCues(params.cues, hookStart, hookDur),
        ...shiftWordCuesForColdOpen(params.cues, hookDur),
      ]
    : params.cues;
  const shiftedTextOverlays: TextOverlay[] = [
    ...(hookEnabled
      ? [
          {
            id: `cold_hook_${Date.now().toString(36)}`,
            text: params.coldOpenHook?.label || 'WAIT FOR THIS',
            variant: 'hook-card' as const,
            startSec: 0,
            endSec: hookDur,
            accentColor: '#f8db52',
          },
        ]
      : []),
    ...(params.textOverlays || []).map((ov) => ({
      ...ov,
      startSec: ov.startSec + hookDur,
      endSec: ov.endSec + hookDur,
    })),
  ];
  const shiftedCensors = (params.censorSpans || []).map((c) => ({
    ...c,
    startSec: c.startSec + hookDur,
    endSec: c.endSec + hookDur,
  }));

  // Generate transparent caption/Hook Card overlays via Pillow
  const caps = await getMediaCapabilities();
  const shouldBurn = params.burnCaptions !== false && (shiftedCues.length > 0 || shiftedTextOverlays.length > 0);
  const hookCardYPct = pickSafeHookCardYPct({
    isSplitLayout,
    faceY: params.facecamRoi?.y,
    faceH: params.facecamRoi?.h,
  });
  const overlays =
    shouldBurn && caps.hasPillow
      ? await generateOverlayPngsWithPillow({
          outDir: workDir,
          slug: safeSlug,
          width,
          height,
          cues: shiftedCues,
          captionStyle: params.captionStyle,
          textOverlays: shiftedTextOverlays,
          censorSpans: shiftedCensors,
          isSplitLayout,
          hookCardYPct,
        })
      : [];

  const inputs: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-i', params.inputPath];
  let filterComplex = baseVideoGraph;
  let lastVideoPad = '[vspeed]';

  overlays.forEach((ov, idx) => {
    const inputIdx = idx + 1;
    inputs.push('-i', ov.pngPath);
    const nextPad = idx === overlays.length - 1 ? '[vfinal]' : `[vov${idx}]`;
    const s = Math.max(0, ov.startSec / speed).toFixed(2);
    const e = Math.max(0.25, ov.endSec / speed).toFixed(2);
    filterComplex += `;${lastVideoPad}[${inputIdx}:v]overlay=0:0:enable='between(t,${s},${e})'${nextPad}`;
    lastVideoPad = nextPad;
  });

  if (overlays.length === 0) {
    filterComplex += `;[vspeed]null[vfinal]`;
    lastVideoPad = '[vfinal]';
  }

  let nextInputIdx = 1 + overlays.length;
  if (shouldApplyFreeWatermark(params.watermark)) {
    const wmRes = await appendAntiRemovalWatermarkFilter({
      inputs,
      nextInputIdx,
      lastVideoPad,
      filterComplex,
      width,
      height,
    });
    nextInputIdx = wmRes.nextInputIdx;
    lastVideoPad = wmRes.lastVideoPad;
    filterComplex = wmRes.filterComplex;
  }

  // Optional local TTS narration track
  let voiceInputIdx = -1;
  const voiceWav = path.join(workDir, `${safeSlug}-voice.wav`);
  if (params.voiceoverText && params.voiceoverText.trim().length > 0) {
    const voRes = await synthesizeLocalVoiceover(params.voiceoverText.trim(), voiceWav);
    if (voRes.ok && fs.existsSync(voiceWav)) {
      voiceInputIdx = nextInputIdx;
      inputs.push('-i', voiceWav);
    }
  }

  const audioMapArgs: string[] = [];
  if (probe.hasAudio && voiceInputIdx !== -1) {
    filterComplex += `;[asrc]volume=0.35,atempo=${speed.toFixed(3)}[abg];[${voiceInputIdx}:a]volume=1.15[avo];[abg][avo]amix=inputs=2:duration=first[amixvo];[amixvo]afade=t=in:st=0:d=0.012,${FINAL_AAC_AUDIO_FILTER}[anorm]`;
    audioMapArgs.push('-map', '[anorm]');
  } else if (probe.hasAudio) {
    filterComplex += `;[asrc]atempo=${speed.toFixed(3)},afade=t=in:st=0:d=0.012,${FINAL_AAC_AUDIO_FILTER}[anorm]`;
    audioMapArgs.push('-map', '[anorm]');
  } else if (voiceInputIdx !== -1) {
    filterComplex += `;[${voiceInputIdx}:a]afade=t=in:st=0:d=0.012,${FINAL_AAC_AUDIO_FILTER}[anorm]`;
    audioMapArgs.push('-map', '[anorm]');
  }

  const hwEncoder = await getBestHardwareVideoEncoder();
  const buildFfArgs = (videoCodecArgs: string[]): string[] => [
    ...inputs,
    '-filter_complex',
    filterComplex,
    '-map',
    lastVideoPad,
    ...audioMapArgs,
    ...videoCodecArgs,
    '-fps_mode',
    'cfr',
    '-r',
    '30',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-movflags',
    '+faststart',
    outPath,
  ];

  try {
    try {
      await execFileAsync(FFMPEG, buildFfArgs(hwEncoder.args), {
        timeout: 120_000,
        maxBuffer: 6 * 1024 * 1024,
      });
      if (hwEncoder.codec !== 'libx264') {
        const extent = await verifyRenderedStreamExtent(outPath);
        if (!extent.ok) {
          throw new Error(
            `Hardware encoder produced truncated video (${extent.videoSec.toFixed(2)}s vs ${extent.audioSec.toFixed(2)}s audio)`
          );
        }
      }
    } catch (hwErr) {
      if (hwEncoder.codec === 'libx264') throw hwErr;
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        // ignore
      }
      await execFileAsync(
        FFMPEG,
        buildFfArgs(['-c:v', 'libx264', '-preset', 'fast', '-crf', '20']),
        { timeout: 120_000, maxBuffer: 6 * 1024 * 1024 }
      );
    }
    const outMeta = await probeMedia(outPath);
    const stats = fs.statSync(outPath);
    return {
      ok: true,
      aspectMode: params.aspectMode,
      outputPath: outPath,
      publicUrl: `/generated-clips/${path.basename(outPath)}`,
      width: outMeta.width || width,
      height: outMeta.height || height,
      durationSec: Number(outMeta.durationSec.toFixed(2)),
      fileSizeBytes: stats.size,
    };
  } catch (err) {
    return {
      ok: false,
      aspectMode: params.aspectMode,
      width,
      height,
      durationSec: 0,
      error: err instanceof Error ? err.message : 'Render failed',
    };
  } finally {
    for (const ov of overlays) {
      try {
        fs.unlinkSync(ov.pngPath);
      } catch {
        // ignore
      }
    }
    if (fs.existsSync(voiceWav)) {
      try {
        fs.unlinkSync(voiceWav);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Batch multi-format local renderer (ports opus-pro/opusclip-video-tools).
 */
export async function renderMultiFormatBundle(params: {
  inputPath: string;
  slug: string;
  aspectModes?: AspectMode[];
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  cues: WordCue[];
  facecamRoi?: { x: number; y: number; w: number; h: number };
  textOverlays?: TextOverlay[];
}): Promise<{
  ok: boolean;
  outputs: Array<{
    aspectMode: AspectMode;
    publicUrl?: string;
    width: number;
    height: number;
    durationSec: number;
    fileSizeBytes?: number;
    error?: string;
  }>;
}> {
  const modes: AspectMode[] = params.aspectModes?.length
    ? params.aspectModes
    : ['9:16-split', '1:1', '16:9'];
  const outputs = [];
  for (const mode of modes) {
    const res = await renderFormattedClip({
      inputPath: params.inputPath,
      slug: params.slug,
      aspectMode: mode,
      captionStyle: params.captionStyle,
      videoFilter: params.videoFilter,
      cues: params.cues,
      facecamRoi: params.facecamRoi,
      textOverlays: params.textOverlays,
      burnCaptions: true,
    });
    outputs.push({
      aspectMode: mode,
      publicUrl: res.publicUrl,
      width: res.width,
      height: res.height,
      durationSec: res.durationSec,
      fileSizeBytes: res.fileSizeBytes,
      error: res.error,
    });
  }
  return { ok: outputs.some((o) => Boolean(o.publicUrl)), outputs };
}

/**
 * Reference video style cloner (ports opus-skills/copy-video-style + ai-producer-plugin reference_frames.py).
 * Analyzes cut cadence, brightness/saturation palette, caption vertical zone, and aspect locally.
 */
export async function analyzeReferenceStyle(urlOrPath: string): Promise<{
  ok: boolean;
  template: BrandTemplate;
  recipeSummary: string;
  detectedStats: {
    cutsPer10Sec: number;
    avgBrightness: number;
    dominantAccent: string;
    aspectMode: AspectMode;
    captionZoneYPct: number;
  };
  error?: string;
}> {
  const workDir = getWorkDir('style-scan');
  let targetPath = resolveLocalMediaPath(urlOrPath);
  let downloadedTemp = false;

  if (!targetPath && /^https?:\/\//i.test(urlOrPath.trim())) {
    const tmpVid = path.join(workDir, `ref_${Date.now().toString(36)}.mp4`);
    try {
      await execFileAsync(
        YT_DLP,
        [
          ...YT_DLP_BASE_ARGS,
          '-f',
          'best[height<=720][ext=mp4]/best[ext=mp4]/best',
          '--download-sections',
          '*0-20',
          '--no-playlist',
          '-o',
          tmpVid,
          urlOrPath.trim(),
        ],
        { timeout: 45_000 }
      );
      if (fs.existsSync(tmpVid)) {
        targetPath = tmpVid;
        downloadedTemp = true;
      }
    } catch {
      // fall through
    }
  }

  if (!targetPath || !fs.existsSync(targetPath)) {
    return {
      ok: false,
      template: {
        tenant_id: 'kiwa_local_v1',
        id: `tpl_ref_${Date.now().toString(36)}`,
        name: 'Copied Reference Style',
        aspectMode: '9:16',
        accentColor: '#f8db52',
        captionStyle: {
          x: 50,
          y: 74,
          width: 84,
          fontFamily: 'Anton',
          fontSize: 32,
          textColor: '#ffffff',
          highlightColor: '#f8db52',
          strokeColor: '#0f0f14',
          bgOpacity: 0.62,
          karaokeMode: 'word-pop',
          showCreditWatermark: false,
        },
        videoFilter: {
          preset: 'vivid',
          brightness: 1.03,
          contrast: 1.08,
          saturate: 1.15,
          vignette: 0.08,
          playbackSpeed: 1,
        },
      },
      recipeSummary: 'Could not read reference video stream directly — generated clean viral starter preset.',
      detectedStats: {
        cutsPer10Sec: 2.5,
        avgBrightness: 128,
        dominantAccent: '#f8db52',
        aspectMode: '9:16',
        captionZoneYPct: 74,
      },
      error: 'Could not inspect reference video URL or file.',
    };
  }

  try {
    const probe = await probeMedia(targetPath);
    const [scenes, audio, layout] = await Promise.all([
      detectScenes(targetPath, { meta: probe }),
      probe.hasAudio ? analyzeAudioSignals(targetPath, [], true) : Promise.resolve(null),
      detectLayoutAndFaceRoi(targetPath, probe),
    ]);

    const dur = Math.max(1, probe.durationSec);
    const cutsPer10Sec = Number(((10 * Math.max(0, scenes.scenes.length - 1)) / dur).toFixed(1));
    const aspectFloat = probe.width / Math.max(1, probe.height);
    const aspectMode: AspectMode =
      aspectFloat < 0.72
        ? layout.facecamRoi
          ? '9:16-split'
          : '9:16'
        : aspectFloat < 1.15
        ? '1:1'
        : '16:9';

    // Sample one mid-frame with FFmpeg + Pillow to extract dominant vibrant accent & brightness
    let dominantAccent = '#f8db52';
    let avgBrightness = 128;
    const sampleImg = path.join(workDir, `style_sample_${Date.now().toString(36)}.png`);
    const caps = await getMediaCapabilities();
    try {
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(Math.min(2.0, dur * 0.4).toFixed(2)),
          '-i',
          targetPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=160:-2',
          sampleImg,
        ],
        { timeout: 10_000 }
      );
      if (fs.existsSync(sampleImg) && caps.hasPillow) {
        const { stdout } = await execFileAsync(
          PYTHON3,
          [
            '-c',
            `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
px = list(im.getdata())
avg_y = sum(0.299*r + 0.587*g + 0.114*b for r,g,b in px) / max(1, len(px))
# Pick vibrant high-saturation accent color from top half or highlights
best = max(px, key=lambda c: (max(c) - min(c)) * 1.4 + (sum(c)/3.0 if sum(c)/3.0 > 70 else 0))
r, g, b = best
# Ensure punchy readable highlight
if max(r, g, b) < 160:
    scale = 235 / max(1, max(r, g, b))
    r, g, b = min(255, int(r*scale)), min(255, int(g*scale)), min(255, int(b*scale))
hex_col = f"#{r:02x}{g:02x}{b:02x}"
print(json.dumps({"brightness": round(avg_y, 1), "accent": hex_col}))
`,
            sampleImg,
          ],
          { timeout: 8_000 }
        );
        const parsed = JSON.parse(stdout.trim()) as { brightness: number; accent: string };
        avgBrightness = parsed.brightness;
        dominantAccent = parsed.accent;
      }
    } catch {
      // ignore sample error
    } finally {
      if (fs.existsSync(sampleImg)) fs.unlinkSync(sampleImg);
    }

    const loud = (audio?.integratedLufs ?? -14) > -13;
    const isPunchy = cutsPer10Sec >= 2.2 || loud;
    const preset: VideoFilterConfig['preset'] =
      avgBrightness < 95 ? 'vivid' : 'broadcast';

    const captionZoneYPct = aspectMode === '9:16-split' ? 54 : 74;
    const template: BrandTemplate = {
      tenant_id: 'kiwa_local_v1',
      id: `tpl_copied_${Date.now().toString(36)}`,
      name: `Cloned Style (${aspectMode}, ${cutsPer10Sec}/10s cuts)`,
      aspectMode,
      accentColor: dominantAccent,
      captionStyle: {
        x: 50,
        y: captionZoneYPct,
        width: 86,
        fontFamily: isPunchy ? 'Anton' : 'DM Sans',
        fontSize: isPunchy ? 34 : 28,
        textColor: '#ffffff',
        highlightColor: dominantAccent,
        strokeColor: '#0f0f14',
        bgOpacity: isPunchy ? 0.52 : 0.72,
        karaokeMode: isPunchy ? 'word-pop' : 'highlight-bar',
        showCreditWatermark: false,
      },
      videoFilter: {
        preset,
        brightness: avgBrightness < 100 ? 1.06 : 1.01,
        contrast: isPunchy ? 1.1 : 1.04,
        saturate: isPunchy ? 1.16 : 1.05,
        vignette: avgBrightness < 100 ? 0.12 : 0.05,
        playbackSpeed: cutsPer10Sec >= 3 ? 1.05 : 1,
      },
    };

    return {
      ok: true,
      template,
      recipeSummary: `Detected ${cutsPer10Sec} cuts every 10s, ${aspectMode} framing, ${dominantAccent} highlight accent, and ${isPunchy ? 'fast word-pop captions' : 'clean bar captions'}.`,
      detectedStats: {
        cutsPer10Sec,
        avgBrightness,
        dominantAccent,
        aspectMode,
        captionZoneYPct,
      },
    };
  } finally {
    if (downloadedTemp && targetPath && fs.existsSync(targetPath)) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        // ignore
      }
    }
  }
}
