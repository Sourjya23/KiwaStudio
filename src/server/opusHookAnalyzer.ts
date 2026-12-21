/**
 * Local Hook & Clip Quality Rubric Analyzer (ports opus-pro/reel-runbook analyze.py + review-rubric.md).
 * Combines FFmpeg/Pillow perception metrics, audio dynamics, script readability, and contact sheets
 * with plain-English creator feedback and zero paid API calls.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  FFMPEG,
  PYTHON3,
  execFileAsync,
  getMediaCapabilities,
  getPublicClipsDir,
  getWorkDir,
} from './mediaTools';
import {
  analyzeAudioSignals,
  detectLayoutAndFaceRoi,
  detectScenes,
  probeMedia,
  runMotionSNN,
  type AudioSignalReport,
  type LayoutAnalysis,
  type MediaProbe,
  type MotionSnnReport,
  type SceneDetectResult,
} from './opusPerception';
import { extractTranscriptFromLocalVideo, type TranscriptExtractionResult } from './opusTranscript';
import {
  analyzeScriptReadability,
  evaluateReadabilityFlags,
  longestRehookGap,
  rehookLimitForDuration,
  REHOOK_PAYOFF_SECS,
  type FlagSeverity,
  type ReadabilityFlag,
  type ReadabilityMetrics,
} from '../lib/opusReadability';

export interface HookRubricFlag {
  severity: FlagSeverity;
  code: string;
  headline: string;
  evidence: string;
  tip: string;
  startSec?: number;
  endSec?: number;
}

export interface HookRubricDimensions {
  hookPunch: number;
  audioImmediate: number;
  visualPace: number;
  clarityGrade: number;
  captionDensity: number;
  rehookRhythm: number;
  aspectFraming: number;
  cleanEnding: number;
  loudnessBalance: number;
}

export interface HookAnalysisReport {
  overallScore: number;
  verdict: 'Ready to Post' | 'Needs Quick Edit' | 'Rethink Hook';
  summaryLine: string;
  durationSec: number;
  resolution: string;
  aspectRatio: string;
  dimensions: HookRubricDimensions;
  flags: HookRubricFlag[];
  highlights: string[];
  pacing: {
    sceneCount: number;
    cutsPer10Sec: number;
    medianShotSec: number;
    longestHoldSec: number;
    firstFrameLuma: number;
    hookWindowMotion: number;
  };
  audioSummary: {
    hasAudio: boolean;
    integratedLufs: number | null;
    truePeakDbtp: number | null;
    onsetSilenceSec: number;
    tailSilenceSec: number;
    deadAirCount: number;
    speechRateWps: number | null;
  };
  language: ReadabilityMetrics | null;
  storyboardUrl?: string;
  firstFrameUrl?: string;
}

const THRESHOLDS = {
  cutScene: 0.30,
  hookWindowSec: 3.0,
  targetSeconds: 33.5,
  targetBand: 8.0,
  audioOnsetSec: 0.25,
  gapMinorSec: 0.35,
  gapMajorSec: 0.80,
  tailSilenceSec: 0.50,
  lufsLow: -15.5,
  lufsHigh: -12.5,
  truePeakMax: -1.0,
  blackMinSec: 0.12,
  freezeMinorSec: 1.8,
  holdMinorSec: 5.0,
  holdMajorSec: 8.0,
  darkHookYavg: 45,
};

/**
 * Checks whether audio silence gaps (>= 0.3s) align with inter-caption pauses (>= 0.15s).
 * Flags TRANSCRIPT_MISALIGNED when < 60% of >= 3 audio gaps match caption gaps.
 */
export function checkTranscriptAlignment(
  silences: Array<{ startSec: number; endSec: number }>,
  cues: Array<{ startSec: number; endSec: number }>
): { misaligned: boolean; totalGaps: number; matchedGaps: number } {
  const audioGaps = silences.filter((s) => s.endSec - s.startSec >= 0.3);
  if (audioGaps.length < 3 || cues.length < 2) {
    return { misaligned: false, totalGaps: audioGaps.length, matchedGaps: audioGaps.length };
  }
  const cuePauses: Array<{ startSec: number; endSec: number }> = [];
  for (let i = 1; i < cues.length; i++) {
    const gap = cues[i].startSec - cues[i - 1].endSec;
    if (gap >= 0.15) {
      cuePauses.push({ startSec: cues[i - 1].endSec, endSec: cues[i].startSec });
    }
  }
  let matched = 0;
  for (const ag of audioGaps) {
    const agLen = ag.endSec - ag.startSec;
    const hit = cuePauses.some((cp) => {
      const overlap = Math.min(ag.endSec, cp.endSec) - Math.max(ag.startSec, cp.startSec);
      const cpLen = cp.endSec - cp.startSec;
      return overlap >= 0.5 * Math.min(agLen, cpLen);
    });
    if (hit) matched++;
  }
  return {
    misaligned: matched < 0.6 * audioGaps.length,
    totalGaps: audioGaps.length,
    matchedGaps: matched,
  };
}

interface BlackInterval {
  start: number;
  end: number;
}

async function detectBlackAndFreeze(videoPath: string): Promise<{
  blacks: BlackInterval[];
  freezes: BlackInterval[];
  firstFrameYavg: number;
}> {
  let blacks: BlackInterval[] = [];
  let freezes: BlackInterval[] = [];
  let firstFrameYavg = 110;

  try {
    const { stderr } = await execFileAsync(
      FFMPEG,
      [
        '-hide_banner',
        '-i',
        videoPath,
        '-vf',
        'blackdetect=d=0.1:pix_th=0.12,freezedetect=n=-60dB:d=1.2',
        '-an',
        '-f',
        'null',
        '-',
      ],
      { timeout: 20_000 }
    );

    const blackRe = /black_start:([\d.]+)\s+black_end:([\d.]+)/g;
    let bm: RegExpExecArray | null;
    while ((bm = blackRe.exec(stderr)) !== null) {
      blacks.push({ start: Number(bm[1]), end: Number(bm[2]) });
    }

    const freezeStarts = Array.from(stderr.matchAll(/freeze_start:\s*([\d.]+)/g)).map((m) => Number(m[1]));
    const freezeEnds = Array.from(stderr.matchAll(/freeze_end:\s*([\d.]+)/g)).map((m) => Number(m[1]));
    freezes = freezeStarts.map((s, idx) => ({
      start: s,
      end: freezeEnds[idx] ?? s + 1.5,
    }));
  } catch {
    // non-fatal
  }

  // Quick signalstats check on frame 0 via FFmpeg
  try {
    const { stderr } = await execFileAsync(
      FFMPEG,
      ['-hide_banner', '-i', videoPath, '-frames:v', '2', '-vf', 'signalstats,metadata=print', '-f', 'null', '-'],
      { timeout: 10_000 }
    );
    const yavgMatch = stderr.match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
    if (yavgMatch) firstFrameYavg = Number(yavgMatch[1]);
  } catch {
    // non-fatal
  }

  return { blacks, freezes, firstFrameYavg };
}

/**
 * Generates a 2x2 or 3x2 JPEG contact storyboard + first-frame poster for quick review.
 */
export async function generateStoryboardSheet(
  videoPath: string,
  slug: string,
  durationSec: number,
  opts?: { cols?: number; rows?: number; publishToPublic?: boolean }
): Promise<{ storyboardPath?: string; storyboardUrl?: string; firstFrameUrl?: string }> {
  if (!fs.existsSync(videoPath)) return {};
  const cols = opts?.cols ?? 2;
  const rows = opts?.rows ?? 2;
  const totalTiles = cols * rows;
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '_');

  const publicClips = getPublicClipsDir();
  const workDir = getWorkDir('storyboards');
  const storyboardFile = `${safeSlug}-storyboard.jpg`;
  const firstFrameFile = `${safeSlug}-frame0.jpg`;

  const outBoardPath = opts?.publishToPublic
    ? path.join(publicClips, storyboardFile)
    : path.join(workDir, storyboardFile);
  const outFirstPath = opts?.publishToPublic
    ? path.join(publicClips, firstFrameFile)
    : path.join(workDir, firstFrameFile);

  const safeDur = Math.max(1.5, durationSec);
  const timestamps = Array.from({ length: totalTiles }, (_, i) =>
    Number((0.08 + ((safeDur - 0.16) * i) / Math.max(1, totalTiles - 1)).toFixed(2))
  );

  // Extract first frame poster
  try {
    await execFileAsync(
      FFMPEG,
      ['-y', '-hide_banner', '-loglevel', 'error', '-ss', '0.05', '-i', videoPath, '-frames:v', '1', '-q:v', '3', outFirstPath],
      { timeout: 12_000 }
    );
  } catch {
    // ignore
  }

  const tilePaths: string[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const tp = path.join(workDir, `${safeSlug}-tile-${i}.jpg`);
    try {
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(timestamps[i]),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=360:-2',
          '-q:v',
          '4',
          tp,
        ],
        { timeout: 10_000 }
      );
      if (fs.existsSync(tp)) tilePaths.push(tp);
    } catch {
      // skip failed frame
    }
  }

  const caps = await getMediaCapabilities();
  if (tilePaths.length > 0 && caps.hasPillow) {
    const pyScript = `
import json, sys
from PIL import Image, ImageDraw

tiles = json.loads(sys.argv[1])
times = json.loads(sys.argv[2])
cols = int(sys.argv[3])
rows = int(sys.argv[4])
out_path = sys.argv[5]

imgs = [Image.open(p).convert("RGB") for p in tiles]
tw, th = imgs[0].size
pad = 10
header = 28
canvas = Image.new("RGB", (cols * tw + (cols + 1) * pad, rows * th + (rows + 1) * pad + header), (18, 22, 30))
draw = ImageDraw.Draw(canvas)
draw.text((pad, 7), "Visual Beat Storyboard", fill=(235, 240, 248))

for idx, im in enumerate(imgs):
    r = idx // cols
    c = idx % cols
    x = pad + c * (tw + pad)
    y = header + pad + r * (th + pad)
    if im.size != (tw, th):
        im = im.resize((tw, th))
    canvas.paste(im, (x, y))
    label = f"{times[idx]:.1f}s"
    draw.rectangle([x + 6, y + 6, x + 56, y + 26], fill=(12, 16, 24))
    draw.text((x + 12, y + 9), label, fill=(130, 230, 255))

canvas.save(out_path, "JPEG", quality=86)
`;
    try {
      await execFileAsync(
        PYTHON3,
        ['-c', pyScript, JSON.stringify(tilePaths), JSON.stringify(timestamps), String(cols), String(rows), outBoardPath],
        { timeout: 15_000 }
      );
    } catch {
      // fallback to tile 0
      fs.copyFileSync(tilePaths[0], outBoardPath);
    }
  } else if (tilePaths.length > 0) {
    fs.copyFileSync(tilePaths[0], outBoardPath);
  }

  for (const tp of tilePaths) {
    try {
      fs.unlinkSync(tp);
    } catch {
      // ignore cleanup error
    }
  }

  return {
    storyboardPath: fs.existsSync(outBoardPath) ? outBoardPath : undefined,
    storyboardUrl: fs.existsSync(outBoardPath) && opts?.publishToPublic ? `/generated-clips/${storyboardFile}` : undefined,
    firstFrameUrl: fs.existsSync(outFirstPath) && opts?.publishToPublic ? `/generated-clips/${firstFrameFile}` : undefined,
  };
}

/**
 * Full 9-dimension short-form hook & edit quality analysis on a rendered or source clip file.
 */
export async function analyzeClipHook(
  videoPath: string,
  opts?: {
    slug?: string;
    scriptText?: string;
    existingTranscript?: TranscriptExtractionResult | null;
    publishAssets?: boolean;
  }
): Promise<HookAnalysisReport> {
  const probe: MediaProbe = await probeMedia(videoPath);
  const dur = Math.max(0.5, probe.durationSec);

  const [scenes, audio, layout, blackFreeze, transcript] = await Promise.all([
    detectScenes(videoPath, { threshold: THRESHOLDS.cutScene, meta: probe }),
    probe.hasAudio ? analyzeAudioSignals(videoPath, [], true) : Promise.resolve(null),
    detectLayoutAndFaceRoi(videoPath, probe),
    detectBlackAndFreeze(videoPath),
    opts?.existingTranscript
      ? Promise.resolve(opts.existingTranscript)
      : extractTranscriptFromLocalVideo(videoPath, probe.subtitleStreams, undefined),
  ]);

  const motion: MotionSnnReport = await runMotionSNN(videoPath, scenes.scenes, probe);

  const audioWithFull: AudioSignalReport | null = audio;
  const flags: HookRubricFlag[] = [];
  const highlights: string[] = [];

  const pushFlag = (
    severity: FlagSeverity,
    code: string,
    headline: string,
    evidence: string,
    tip: string,
    startSec?: number,
    endSec?: number
  ) => {
    flags.push({ severity, code, headline, evidence, tip, startSec, endSec });
  };

  // 1. First frame & black/freeze checks
  const firstBlack = blackFreeze.blacks.find((b) => b.start <= 0.08 && b.end >= THRESHOLDS.blackMinSec);
  if (firstBlack) {
    pushFlag(
      'BLOCKER',
      'FIRST_FRAME_BLACK',
      'Starts on a dark or black frame',
      `First ${firstBlack.end.toFixed(2)}s has almost no visible picture`,
      'Trim the first fraction of a second so frame 1 opens cleanly on action or faces.',
      firstBlack.start,
      firstBlack.end
    );
  } else if (blackFreeze.firstFrameYavg < THRESHOLDS.darkHookYavg) {
    pushFlag(
      'MINOR',
      'DARK_OPENING',
      'Opening frame looks quite dark',
      `Average brightness ${Math.round(blackFreeze.firstFrameYavg)}/255`,
      'Try our Crisp Pop filter or pick a brighter opening reaction.',
      0,
      1.5
    );
  }

  for (const blk of blackFreeze.blacks) {
    if (blk.start > 0.1 && blk.end >= dur - 0.12) {
      pushFlag(
        'MAJOR',
        'FADE_TO_BLACK_END',
        'Fades to black at the end',
        `Last ${(dur - blk.start).toFixed(2)}s fades dark`,
        'Cut cleanly right after the punchline so viewers naturally loop the clip.',
        blk.start,
        blk.end
      );
    } else if (blk.start > 0.1 && blk.end < dur - 0.12 && blk.end - blk.start >= 0.15) {
      pushFlag(
        'MAJOR',
        'BLACK_MID',
        'Brief black gap mid-clip',
        `${(blk.end - blk.start).toFixed(2)}s black gap at ${blk.start.toFixed(1)}s`,
        'Remove blank transition frames between scenes.',
        blk.start,
        blk.end
      );
    }
  }

  for (const fr of blackFreeze.freezes) {
    const span = fr.end - fr.start;
    if (span >= THRESHOLDS.freezeMinorSec) {
      pushFlag(
        'MINOR',
        'FROZEN_PICTURE',
        'Picture holds still for a few seconds',
        `${span.toFixed(1)}s still shot starting at ${fr.start.toFixed(1)}s`,
        'Add dynamic captions, zoom framing, or a reaction cutout over static pauses.',
        fr.start,
        fr.end
      );
    }
  }

  // 2. Pacing & Hook window (0–3s)
  const cutTimes = scenes.scenes.map((s) => s.startMs / 1000).filter((t) => t > 0.05);
  const hookCuts = cutTimes.filter((t) => t < THRESHOLDS.hookWindowSec).length;
  const cutsPer10Sec = Number(((10 * cutTimes.length) / dur).toFixed(2));
  const shotDurations = scenes.scenes
    .map((s) => Math.max(0.2, (s.endMs - s.startMs) / 1000))
    .sort((a, b) => a - b);
  const medianShotSec = shotDurations.length
    ? Number(shotDurations[Math.floor(shotDurations.length / 2)].toFixed(2))
    : Number(dur.toFixed(2));

  const marks = [0, ...cutTimes, dur];
  let longestHoldSec = 0;
  let longestHoldSpan: [number, number] | null = null;
  for (let i = 0; i < marks.length - 1; i++) {
    const hold = marks[i + 1] - marks[i];
    if (hold > longestHoldSec) {
      longestHoldSec = hold;
      longestHoldSpan = [marks[i], marks[i + 1]];
    }
  }
  longestHoldSec = Number(longestHoldSec.toFixed(2));

  if (longestHoldSec >= THRESHOLDS.holdMinorSec && longestHoldSpan) {
    pushFlag(
      longestHoldSec >= THRESHOLDS.holdMajorSec ? 'MAJOR' : 'MINOR',
      'LONG_HOLD',
      'Long stretch without a scene cut',
      `${longestHoldSec.toFixed(1)}s straight hold from ${longestHoldSpan[0].toFixed(1)}s to ${longestHoldSpan[1].toFixed(1)}s`,
      'Break up long talking shots with animated word captions or a quick punch-in.',
      longestHoldSpan[0],
      longestHoldSpan[1]
    );
  }

  const hookMotionSamples = motion.peaks.filter((sp) => sp.sec <= THRESHOLDS.hookWindowSec);
  const hookWindowMotion = Number(
    (
      hookMotionSamples.reduce((acc, s) => acc + Math.min(1, s.intensity / 18), 0) /
      Math.max(1, hookMotionSamples.length)
    ).toFixed(2)
  );
  if (hookCuts === 0 && hookWindowMotion < 0.28 && dur > 5) {
    pushFlag(
      'MINOR',
      'HOOK_STATIC',
      'Slow visual movement in the first 3 seconds',
      'No early camera cut or strong motion spike in opening 3s',
      'Add a bold Hook Title Card at 0.0s so scrollers stop immediately.',
      0,
      THRESHOLDS.hookWindowSec
    );
  } else {
    highlights.push('Strong opening movement catches eyes right on frame 1');
  }

  // 3. Aspect Ratio & Framing
  const aspectRatio = `${probe.width}x${probe.height}`;
  const aspectFloat = probe.width / Math.max(1, probe.height);
  const isVertical = Math.abs(aspectFloat - 9 / 16) < 0.05;
  if (!isVertical) {
    pushFlag(
      'INFO',
      'NOT_VERTICAL_9x16',
      'Ready to convert into vertical 9:16',
      `Current frame is ${aspectRatio} (${aspectFloat > 1 ? 'landscape' : 'square'})`,
      'Switch to 9:16 Facecam Split or Vertical mode before uploading to Shorts or Reels.'
    );
  } else {
    highlights.push('Vertical 9:16 frame fills mobile feeds edge-to-edge');
  }
  if (layout.facecamRoi) {
    highlights.push('Detected clear speaker/face framing for mobile captions');
  }

  // 4. Audio Dynamics
  const silences = audioWithFull?.silences ?? [];
  const onsetSilenceSec = silences[0] && silences[0].startSec <= 0.08 ? silences[0].endSec : 0;
  const lastSilence = silences[silences.length - 1];
  const tailSilenceSec =
    lastSilence && lastSilence.endSec >= dur - 0.12 ? Number((dur - lastSilence.startSec).toFixed(2)) : 0;
  const deadAirGaps = silences.filter((g) => g.startSec > 0.1 && g.endSec < dur - 0.12);
  const integratedLufs = audioWithFull?.integratedLufs ?? null;
  const truePeakDbtp = audioWithFull?.truePeakDb ?? null;

  if (!probe.hasAudio) {
    pushFlag(
      'MAJOR',
      'NO_AUDIO',
      'No audio track detected',
      'Video contains no sound stream',
      'Ensure microphone/stream audio is unmuted before sharing.'
    );
  } else {
    if (onsetSilenceSec > THRESHOLDS.audioOnsetSec) {
      pushFlag(
        'MAJOR',
        'LATE_AUDIO_START',
        'Quiet pause before sound begins',
        `Silent for the first ${onsetSilenceSec.toFixed(2)}s`,
        'Trim the silent lead-in so speech or reaction hits on frame 1.',
        0,
        onsetSilenceSec
      );
    } else {
      highlights.push('Sound starts right away with zero dead air at the start');
    }

    for (const g of deadAirGaps) {
      const len = g.endSec - g.startSec;
      if (len >= THRESHOLDS.gapMinorSec) {
        pushFlag(
          len >= THRESHOLDS.gapMajorSec ? 'MAJOR' : 'MINOR',
          'DEAD_AIR',
          'Noticeable quiet pause mid-clip',
          `${len.toFixed(2)}s pause around ${g.startSec.toFixed(1)}s`,
          'Tighten pauses automatically using Studio word trim or remove awkward breaks.',
          g.startSec,
          g.endSec
        );
      }
    }

    if (tailSilenceSec >= THRESHOLDS.tailSilenceSec) {
      pushFlag(
        'MINOR',
        'TAIL_DEAD_TIME',
        'Quiet gap at the very end',
        `Last ${tailSilenceSec.toFixed(2)}s is quiet`,
        'Nudge the end trim slider slightly left to boost completion & replays.',
        dur - tailSilenceSec,
        dur
      );
    }

    if (integratedLufs !== null && (integratedLufs < THRESHOLDS.lufsLow || integratedLufs > THRESHOLDS.lufsHigh)) {
      pushFlag(
        'MINOR',
        'LOUDNESS',
        'Audio volume needs balancing for social feeds',
        `Measured ${integratedLufs.toFixed(1)} LUFS (ideal is around -14 LUFS)`,
        'Export via Clip Studio to automatically normalize voice loudness.'
      );
    } else if (integratedLufs !== null) {
      highlights.push(`Broadcast-balanced loudness (${integratedLufs.toFixed(1)} LUFS)`);
    }

    if (truePeakDbtp !== null && truePeakDbtp > THRESHOLDS.truePeakMax) {
      pushFlag(
        'MINOR',
        'TRUE_PEAK',
        'Audio peaks run slightly hot',
        `Peak reaches ${truePeakDbtp.toFixed(1)} dBTP`,
        'Re-exporting softens harsh peaks without losing hype.'
      );
    }
  }

  // 5. Transcript & Readability
  if (audio?.silences && transcript?.segments && transcript.segments.length >= 2) {
    const align = checkTranscriptAlignment(audio.silences, transcript.segments);
    if (align.misaligned) {
      pushFlag(
        'MAJOR',
        'TRANSCRIPT_MISALIGNED',
        'Captions appear out of sync with audio pauses',
        `Only ${align.matchedGaps}/${align.totalGaps} audio silences matched caption gaps`,
        'Re-transcribe or nudge caption timing in Clip Studio before exporting.'
      );
    }
  }
  const spokenText = (opts?.scriptText || transcript?.fullText || '').trim();
  let langMetrics: ReadabilityMetrics | null = null;
  let speechRateWps: number | null = null;

  if (spokenText.length > 0) {
    langMetrics = analyzeScriptReadability(spokenText, {
      lines: transcript?.segments?.map((s) => s.text),
    });

    if (transcript && transcript.segments.length > 0) {
      const firstWordStart = transcript.segments[0].startSec;
      const lastSeg = transcript.segments[transcript.segments.length - 1];
      const spokenSpan = Math.max(1.0, lastSeg.endSec - firstWordStart);
      speechRateWps = Number((langMetrics.words / spokenSpan).toFixed(2));
      if (firstWordStart > 0.7) {
        pushFlag(
          'MINOR',
          'LATE_FIRST_WORD',
          'Speech starts a bit late into the clip',
          `First spoken word arrives at ${firstWordStart.toFixed(2)}s`,
          'Start closer to the spoken hook or add a quick title card over the first beat.',
          0,
          firstWordStart
        );
      }
      if (speechRateWps < 1.8) {
        pushFlag(
          'MINOR',
          'SPEECH_RATE',
          'Spoken pacing feels slow for short-form',
          `~${speechRateWps} words per second`,
          'Try 1.05x playback speed or tighten silent pauses in Studio.'
        );
      } else if (speechRateWps > 4.4) {
        pushFlag(
          'INFO',
          'SPEECH_RATE',
          'Very fast spoken delivery',
          `~${speechRateWps} words per second`,
          'Keep subtitles at 2–3 words per beat so viewers keep up effortlessly.'
        );
      } else {
        highlights.push(`Crisp speaking cadence (${speechRateWps} words/sec)`);
      }

      // Compute timed rehook gap
      const timedLimit = rehookLimitForDuration(dur);
      const hookLineEnd = Math.min(lastSeg.endSec, firstWordStart + THRESHOLDS.hookWindowSec);
      const turnTimes = langMetrics.rehooks.candidates.map((c) => c.estSeconds);
      const timedGap = longestRehookGap(hookLineEnd, Math.max(hookLineEnd, lastSeg.endSec - REHOOK_PAYOFF_SECS), turnTimes);
      if (timedGap) {
        langMetrics.rehooks.limitSec = timedLimit;
        langMetrics.rehooks.longestGapSec = timedGap;
      }
    }

    const langFlags: ReadabilityFlag[] = evaluateReadabilityFlags(langMetrics, dur);
    for (const lf of langFlags) {
      pushFlag(lf.severity, lf.code, lf.headline, lf.evidence, lf.tip);
    }
  }

  // 6. Compute 9 weighted rubric dimensions (0-100 each)
  const penalties = {
    blocker: flags.filter((f) => f.severity === 'BLOCKER').length,
    major: flags.filter((f) => f.severity === 'MAJOR').length,
    minor: flags.filter((f) => f.severity === 'MINOR').length,
  };

  const clampDim = (n: number) => Math.max(35, Math.min(99, Math.round(n)));
  const dimensions: HookRubricDimensions = {
    hookPunch: clampDim(
      92 -
        (firstBlack ? 40 : 0) -
        (flags.some((f) => f.code === 'HOOK_STATIC') ? 16 : 0) -
        (flags.some((f) => f.code === 'HOOK_LINE_LONG') ? 14 : 0) +
        (hookCuts > 0 ? 5 : 0)
    ),
    audioImmediate: clampDim(
      probe.hasAudio ? 94 - onsetSilenceSec * 25 - (flags.some((f) => f.code === 'LATE_FIRST_WORD') ? 12 : 0) : 35
    ),
    visualPace: clampDim(
      92 - Math.max(0, longestHoldSec - 4) * 5 - Math.min(18, blackFreeze.freezes.length * 8)
    ),
    clarityGrade: clampDim(
      langMetrics ? 96 - Math.max(0, langMetrics.fkGrade - 5) * 4 - (flags.some((f) => f.code === 'FILLER_PHRASE') ? 14 : 0) : 82
    ),
    captionDensity: clampDim(
      langMetrics && langMetrics.words > 8 ? 92 - (speechRateWps && speechRateWps > 4.2 ? 10 : 0) : 76
    ),
    rehookRhythm: clampDim(
      langMetrics?.rehooks.longestGapSec
        ? 92 -
            Math.max(0, langMetrics.rehooks.longestGapSec[1] - langMetrics.rehooks.longestGapSec[0] - langMetrics.rehooks.limitSec) *
              4
        : 84
    ),
    aspectFraming: clampDim(isVertical ? 96 : layout.facecamRoi ? 84 : 72),
    cleanEnding: clampDim(
      95 - tailSilenceSec * 14 - (flags.some((f) => f.code === 'FADE_TO_BLACK_END') ? 20 : 0)
    ),
    loudnessBalance: clampDim(
      integratedLufs !== null
        ? 96 - Math.abs(integratedLufs - -14) * 2.2 - (flags.some((f) => f.code === 'TRUE_PEAK') ? 8 : 0)
        : 78
    ),
  };

  const rawAvg =
    dimensions.hookPunch * 0.22 +
    dimensions.audioImmediate * 0.14 +
    dimensions.visualPace * 0.14 +
    dimensions.clarityGrade * 0.12 +
    dimensions.captionDensity * 0.08 +
    dimensions.rehookRhythm * 0.09 +
    dimensions.aspectFraming * 0.08 +
    dimensions.cleanEnding * 0.07 +
    dimensions.loudnessBalance * 0.06;

  const overallScore = Math.max(
    25,
    Math.min(99, Math.round(rawAvg - penalties.blocker * 12 - penalties.major * 4))
  );

  const verdict: HookAnalysisReport['verdict'] =
    penalties.blocker > 0 || overallScore < 58
      ? 'Rethink Hook'
      : penalties.major > 0 || overallScore < 79
      ? 'Needs Quick Edit'
      : 'Ready to Post';

  const summaryLine =
    verdict === 'Ready to Post'
      ? `Clean opening punch (${overallScore}/100) — ready to export and post.`
      : verdict === 'Needs Quick Edit'
      ? `Solid base (${overallScore}/100) with ${flags.filter((f) => f.severity !== 'INFO').length} quick tweak(s) to maximize watch time.`
      : `Hold on posting (${overallScore}/100) — fix the opening hook or lead-in timing first.`;

  const sheet = opts?.slug
    ? await generateStoryboardSheet(videoPath, opts.slug, dur, {
        cols: 2,
        rows: 2,
        publishToPublic: Boolean(opts.publishAssets),
      })
    : {};

  return {
    overallScore,
    verdict,
    summaryLine,
    durationSec: Number(dur.toFixed(2)),
    resolution: aspectRatio,
    aspectRatio: isVertical ? '9:16 Vertical' : aspectFloat > 1.2 ? '16:9 Widescreen' : '1:1 Square',
    dimensions,
    flags: flags.sort((a, b) => {
      const order: Record<FlagSeverity, number> = { BLOCKER: 0, MAJOR: 1, MINOR: 2, INFO: 3 };
      return order[a.severity] - order[b.severity];
    }),
    highlights,
    pacing: {
      sceneCount: scenes.scenes.length,
      cutsPer10Sec,
      medianShotSec,
      longestHoldSec,
      firstFrameLuma: Math.round(blackFreeze.firstFrameYavg),
      hookWindowMotion,
    },
    audioSummary: {
      hasAudio: probe.hasAudio,
      integratedLufs: integratedLufs !== null ? Number(integratedLufs.toFixed(1)) : null,
      truePeakDbtp: truePeakDbtp !== null ? Number(truePeakDbtp.toFixed(1)) : null,
      onsetSilenceSec: Number(onsetSilenceSec.toFixed(2)),
      tailSilenceSec,
      deadAirCount: deadAirGaps.length,
      speechRateWps,
    },
    language: langMetrics,
    storyboardUrl: sheet.storyboardUrl,
    firstFrameUrl: sheet.firstFrameUrl,
  };
}
