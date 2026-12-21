/**
 * KiwaStudio Local Video Perception Engine
 * Zero-cost implementation porting `opus-pro/video-perception`:
 *  - Multi-signal scene & transition detector (select/scdet/blackdetect)
 *  - Per-scene loudness & audio RMS burst scanner (ebur128/astats/silencedetect/loudnorm)
 *  - LIF Spiking Neural Network motion detector (motion_snn)
 *  - Split/letterbox/pillarbox layout & subject ROI detector (layout + detect_faces)
 *  - Cross-correlation A/V sync offset checker (avsync)
 */
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import {
  FFMPEG,
  FFPROBE,
  PYTHON3,
  execFileAsync,
  getMediaCapabilities,
  getWorkDir,
  runRawBinary,
} from './mediaTools';

export interface MediaProbe {
  width: number;
  height: number;
  rotation: number;
  fps: number;
  durationSec: number;
  hasAudio: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  subtitleStreams: number;
  bitrateKbps: number;
}

export interface SceneSegment {
  idx: number;
  startMs: number;
  endMs: number;
}

export interface SceneDetectResult {
  durationMs: number;
  sceneCount: number;
  mergeThresholdMs: number;
  scenes: SceneSegment[];
  weakChanges: Array<{ ms: number; score: number }>;
  blackSpans: Array<{ startSec: number; endSec: number }>;
}

export interface SceneAudioProfile {
  sceneIdx: number;
  startMs: number;
  endMs: number;
  integratedLufs: number;
  truePeakDb: number;
  lra: number;
  peakRmsDb: number;
}

export interface AudioSignalReport {
  integratedLufs: number;
  truePeakDb: number;
  lra: number;
  firstAudioOnsetSec: number | null;
  silences: Array<{ startSec: number; endSec: number; durationSec: number }>;
  rmsTimeline: Array<{ sec: number; rmsDb: number }>;
  perScene: SceneAudioProfile[];
}

export type MotionClass = 'static' | 'subtle' | 'moderate' | 'dynamic' | 'chaotic';

export interface MotionSnnScene {
  sceneIdx: number;
  startMs: number;
  endMs: number;
  motionIntensity: number; // 0..30+
  motionClass: MotionClass;
  spikeCount: number;
  peakPtsSec: number;
}

export interface MotionSnnReport {
  fps: number;
  frameCount: number;
  durationSec: number;
  perFrame: Array<{ frame: number; pts: number; intensity: number; spike: boolean }>;
  perScene: MotionSnnScene[];
  peaks: Array<{ sec: number; intensity: number }>;
}

export interface LayoutAnalysis {
  layout: 'standard' | 'letterbox' | 'pillarbox' | 'split_v' | 'split_h';
  bars: { top: number; bottom: number; left: number; right: number };
  contentRegion: { x: number; y: number; w: number; h: number };
  facecamRoi: { x: number; y: number; w: number; h: number };
}

export interface AvSyncReport {
  hasAudio: boolean;
  audioDurationMs: number;
  videoDurationMs: number;
  estimatedOffsetMs: number;
  correlationPeak: number;
}

export interface FullPerceptionReport {
  meta: MediaProbe;
  scenes: SceneDetectResult;
  audio: AudioSignalReport;
  motion: MotionSnnReport;
  layout: LayoutAnalysis;
  avSync: AvSyncReport;
}

function parseRatio(s?: string): number {
  if (!s) return 0;
  const [n, d] = s.split('/').map(Number);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return 0;
  return n / d;
}

export async function probeMedia(videoPath: string): Promise<MediaProbe> {
  const { stdout } = await execFileAsync(
    FFPROBE,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', videoPath],
    { timeout: 15000 }
  );
  const info = JSON.parse(stdout);
  const streams: any[] = info.streams || [];
  const v = streams.find(
    (s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic)
  );
  if (!v) throw new Error('No video stream found in media file');
  const a = streams.find((s) => s.codec_type === 'audio');

  let w = Number(v.width) || 1920;
  let h = Number(v.height) || 1080;
  let rot = 0;
  for (const sd of v.side_data_list || []) {
    if (sd && typeof sd.rotation !== 'undefined') rot = Math.round(Number(sd.rotation) || 0);
  }
  if (v.tags?.rotate) rot = Math.round(Number(v.tags.rotate) || 0);
  if (Math.abs(rot) % 180 === 90) [w, h] = [h, w];

  const fps = parseRatio(v.avg_frame_rate) || parseRatio(v.r_frame_rate) || 30;
  const durationSec = Number(info.format?.duration || v.duration || 0);

  return {
    width: w,
    height: h,
    rotation: rot,
    fps: Number(fps.toFixed(3)),
    durationSec: Number(durationSec.toFixed(3)),
    hasAudio: Boolean(a),
    videoCodec: v.codec_name ?? null,
    audioCodec: a?.codec_name ?? null,
    subtitleStreams: streams.filter((s) => s.codec_type === 'subtitle').length,
    bitrateKbps: Math.round((Number(info.format?.bit_rate) || 0) / 1000),
  };
}

export async function detectScenes(
  videoPath: string,
  opts: { threshold?: number; mergeMs?: number; doMerge?: boolean; meta?: MediaProbe } = {}
): Promise<SceneDetectResult> {
  const meta = opts.meta ?? (await probeMedia(videoPath));
  const durationMs = Math.max(100, Math.round(meta.durationSec * 1000));
  const fps = meta.fps || 30;
  const frameMs = Math.max(16, Math.round(1000 / fps));
  const threshold = Math.min(0.15, opts.threshold ?? 0.15);
  const mergeMs = opts.mergeMs ?? 1200;
  const doMerge = opts.doMerge ?? true;

  const caps = await getMediaCapabilities();
  const scdetFilter = caps.hasScdetFilter ? ',scdet=threshold=0.4:sc_pass=0' : '';
  const work = getWorkDir('scenes');
  const metaFile = path.join(work, `sc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.txt`);
  const escapedMeta = metaFile.replace(/\\/g, '/').replace(/:/g, '\\:');

  const vf = `scale=360:-2:flags=area,select='gte(scene,0)'${scdetFilter},blackdetect=d=0.04:pix_th=0.10,metadata=mode=print:file='${escapedMeta}'`;
  const res = await runRawBinary(
    FFMPEG,
    ['-hide_banner', '-nostats', '-i', videoPath, '-an', '-sn', '-vf', vf, '-f', 'null', '-'],
    60000
  );

  const hardCuts: number[] = [];
  const scSignals: Array<{ ms: number; score: number }> = [];
  const blackCuts: number[] = [];
  const blackSpans: Array<{ startSec: number; endSec: number }> = [];

  for (const m of res.stderr.matchAll(/black_start:\s*([-\d.]+)\s+black_end:\s*([-\d.]+)/g)) {
    const startS = Number(m[1]);
    const endS = Number(m[2]);
    if (Number.isFinite(startS) && Number.isFinite(endS)) {
      blackSpans.push({ startSec: startS, endSec: endS });
      blackCuts.push(Math.round(startS * 1000), Math.round(endS * 1000));
    }
  }

  if (fs.existsSync(metaFile)) {
    const raw = fs.readFileSync(metaFile, 'utf8');
    fs.unlinkSync(metaFile);
    let curMs = 0;
    for (const line of raw.split(/\r?\n/)) {
      const fm = line.match(/frame:\d+\s+pts:\S+\s+pts_time:(\S+)/);
      if (fm) {
        const t = Number(fm[1]);
        curMs = Number.isFinite(t) ? Math.round(t * 1000) : curMs;
      } else if (line.startsWith('lavfi.scene_score=')) {
        const sc = Number(line.split('=')[1]);
        if (Number.isFinite(sc) && sc >= threshold && curMs > frameMs * 2) {
          hardCuts.push(curMs);
        }
      } else if (line.startsWith('lavfi.scd.score=')) {
        const sc = Number(line.split('=')[1]);
        if (Number.isFinite(sc) && curMs > 0) {
          scSignals.push({ ms: curMs, score: sc });
        }
      }
    }
  }

  const scdetCuts: number[] = [];
  const weakChanges: Array<{ ms: number; score: number }> = [];
  for (let i = 0; i < scSignals.length; i++) {
    const s = scSignals[i];
    const prev = scSignals[i - 1]?.score ?? 0;
    const next = scSignals[i + 1]?.score ?? 0;
    if (s.score >= 5.0 && s.score >= prev && s.score >= next) {
      scdetCuts.push(s.ms);
    } else if (s.score >= 0.4 && s.score < 5.0 && s.score >= prev && s.score >= next) {
      weakChanges.push({ ms: s.ms, score: Number(s.score.toFixed(2)) });
    }
  }

  const combined = [...hardCuts, ...scdetCuts, ...blackCuts]
    .filter((ms) => ms > 0 && ms < durationMs)
    .sort((a, b) => a - b);

  // Deduplicate within 2 frames
  const deduped: number[] = [];
  for (const cut of combined) {
    if (!deduped.length || cut - deduped[deduped.length - 1] >= frameMs * 2) {
      deduped.push(cut);
    }
  }

  // Flash filter: drop cuts creating <200ms slices on both sides
  const filtered: number[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const ms = deduped[i];
    const prev = filtered.length ? filtered[filtered.length - 1] : 0;
    const next = i + 1 < deduped.length ? deduped[i + 1] : durationMs;
    if (ms - prev < 200 && next - ms < 200) continue;
    filtered.push(ms);
  }

  const weakFiltered = weakChanges.filter(
    (w) => !filtered.some((cut) => Math.abs(cut - w.ms) < frameMs * 2)
  );

  let scenes: SceneSegment[] = [];
  let prev = 0;
  for (const cut of filtered) {
    if (cut > prev && cut < durationMs) {
      scenes.push({ idx: scenes.length, startMs: prev, endMs: cut });
      prev = cut;
    }
  }
  if (prev < durationMs) {
    scenes.push({ idx: scenes.length, startMs: prev, endMs: durationMs });
  }
  if (!scenes.length) {
    scenes.push({ idx: 0, startMs: 0, endMs: durationMs });
  }

  if (doMerge && scenes.length > 1) {
    const merged: SceneSegment[] = [{ ...scenes[0] }];
    for (let i = 1; i < scenes.length; i++) {
      if (scenes[i].endMs - scenes[i].startMs < mergeMs) {
        merged[merged.length - 1].endMs = scenes[i].endMs;
      } else {
        merged.push({ ...scenes[i] });
      }
    }
    if (merged.length > 1 && merged[0].endMs - merged[0].startMs < mergeMs) {
      merged[1].startMs = merged[0].startMs;
      merged.shift();
    }
    scenes = merged.map((s, idx) => ({ ...s, idx }));
  }

  return {
    durationMs,
    sceneCount: scenes.length,
    mergeThresholdMs: mergeMs,
    scenes,
    weakChanges: weakFiltered,
    blackSpans,
  };
}

export async function analyzeAudioSignals(
  videoPath: string,
  scenes: SceneSegment[],
  hasAudio: boolean
): Promise<AudioSignalReport> {
  if (!hasAudio) {
    return {
      integratedLufs: -70,
      truePeakDb: -70,
      lra: 0,
      firstAudioOnsetSec: null,
      silences: [],
      rmsTimeline: [],
      perScene: [],
    };
  }

  const caps = await getMediaCapabilities();
  const afParts = ['silencedetect=n=-35dB:d=0.3', 'astats=metadata=1:reset=1'];
  if (caps.hasEbur128Filter) afParts.push('ebur128=peak=true');

  const work = getWorkDir('audio');
  const astatsFile = path.join(work, `ast_${Date.now()}.txt`);
  const escA = astatsFile.replace(/\\/g, '/').replace(/:/g, '\\:');
  afParts.push(`ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file='${escA}'`);

  const res = await runRawBinary(
    FFMPEG,
    ['-hide_banner', '-nostats', '-i', videoPath, '-vn', '-sn', '-af', afParts.join(','), '-f', 'null', '-'],
    60000
  );

  let integratedLufs = -23;
  let truePeakDb = -1.5;
  let lra = 6;
  const iMatch = res.stderr.match(/Summary:[\s\S]*?\n\s*I:\s*([-\d.]+)\s*LUFS/);
  if (iMatch) integratedLufs = Number(iMatch[1]);
  const tpMatch = res.stderr.match(/True peak:[\s\S]*?Peak:\s*([-\d.]+)\s*dBFS/);
  if (tpMatch) truePeakDb = Number(tpMatch[1]);
  const lraMatch = res.stderr.match(/Loudness range:[\s\S]*?LRA:\s*([-\d.]+)\s*LU/);
  if (lraMatch) lra = Number(lraMatch[1]);

  const silences: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
  const starts: number[] = [];
  for (const m of res.stderr.matchAll(/silence_start:\s*([-\d.]+)/g)) {
    starts.push(Number(m[1]));
  }
  const ends = Array.from(
    res.stderr.matchAll(/silence_end:\s*([-\d.]+)\s*\|\s*silence_duration:\s*([-\d.]+)/g)
  );
  ends.forEach((m, i) => {
    const startSec = starts[i] ?? Math.max(0, Number(m[1]) - Number(m[2]));
    silences.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(Number(m[1]).toFixed(2)),
      durationSec: Number(Number(m[2]).toFixed(2)),
    });
  });

  const rmsTimeline: Array<{ sec: number; rmsDb: number }> = [];
  if (fs.existsSync(astatsFile)) {
    const raw = fs.readFileSync(astatsFile, 'utf8');
    fs.unlinkSync(astatsFile);
    let curSec = 0;
    const buckets = new Map<number, number[]>();
    for (const line of raw.split(/\r?\n/)) {
      const pm = line.match(/pts_time:(\S+)/);
      if (pm) {
        const t = Number(pm[1]);
        if (Number.isFinite(t)) curSec = Math.floor(t * 2) / 2; // 0.5s buckets
      } else if (line.startsWith('lavfi.astats.Overall.RMS_level=')) {
        const val = Number(line.split('=')[1]);
        const clamped = Number.isFinite(val) ? Math.max(-70, Math.min(0, val)) : -70;
        const arr = buckets.get(curSec) ?? [];
        arr.push(clamped);
        buckets.set(curSec, arr);
      }
    }
    for (const [sec, vals] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
      const maxDb = Math.max(...vals);
      rmsTimeline.push({ sec, rmsDb: Number(maxDb.toFixed(1)) });
    }
  }

  let firstAudioOnsetSec: number | null = 0;
  if (silences.length > 0 && silences[0].startSec < 0.05) {
    firstAudioOnsetSec = silences[0].endSec;
  }

  const perScene: SceneAudioProfile[] = scenes.slice(0, 24).map((sc) => {
    const s0 = sc.startMs / 1000;
    const s1 = sc.endMs / 1000;
    const slice = rmsTimeline.filter((r) => r.sec >= s0 && r.sec <= s1);
    const peakRmsDb = slice.length ? Math.max(...slice.map((r) => r.rmsDb)) : integratedLufs;
    const avgRmsDb = slice.length
      ? slice.reduce((acc, r) => acc + r.rmsDb, 0) / slice.length
      : integratedLufs;
    return {
      sceneIdx: sc.idx,
      startMs: sc.startMs,
      endMs: sc.endMs,
      integratedLufs: Number(avgRmsDb.toFixed(1)),
      truePeakDb: Number(peakRmsDb.toFixed(1)),
      lra: Number(Math.max(1, peakRmsDb - avgRmsDb).toFixed(1)),
      peakRmsDb: Number(peakRmsDb.toFixed(1)),
    };
  });

  return {
    integratedLufs: Number(integratedLufs.toFixed(1)),
    truePeakDb: Number(truePeakDb.toFixed(1)),
    lra: Number(lra.toFixed(1)),
    firstAudioOnsetSec,
    silences,
    rmsTimeline,
    perScene,
  };
}

function classifyMotion(intensity030: number): MotionClass {
  if (intensity030 < 3.0) return 'static';
  if (intensity030 < 15.0) return 'subtle';
  if (intensity030 < 40.0) return 'moderate';
  if (intensity030 < 80.0) return 'dynamic';
  return 'chaotic';
}

export async function runMotionSNN(
  videoPath: string,
  scenes: SceneSegment[],
  meta: MediaProbe,
  opts: {
    pixelTheta?: number;
    membraneDecay?: number;
    vTh?: number;
    refractory?: number;
    downsample?: number;
    sampleFps?: number;
  } = {}
): Promise<MotionSnnReport> {
  const downsample = opts.downsample ?? 4;
  const sampleFps = opts.sampleFps ?? Math.min(12, Math.max(4, Math.round(meta.fps || 12)));
  const w = Math.max(16, Math.floor(meta.width / downsample / 2) * 2);
  const h = Math.max(16, Math.floor(meta.height / downsample / 2) * 2);
  const pixelCount = w * h;
  const pixelTheta = opts.pixelTheta ?? 30;
  const decay = opts.membraneDecay ?? 0.7;
  const vTh = opts.vTh ?? 4.0;
  const refractoryLimit = opts.refractory ?? 2;

  const { stdout } = await runRawBinary(
    FFMPEG,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      videoPath,
      '-vf',
      `fps=${sampleFps},scale=${w}:${h}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      'pipe:1',
    ],
    60000
  );

  const period = 1 / sampleFps;
  const totalFrames = Math.floor(stdout.length / pixelCount);
  const perFrame: Array<{ frame: number; pts: number; intensity: number; spike: boolean }> = [];
  let prev: Uint8Array | null = null;
  let v = 0;
  let refr = 0;

  for (let idx = 0; idx < totalFrames; idx++) {
    const startOff = idx * pixelCount;
    const frame = stdout.subarray(startOff, startOff + pixelCount);
    const pts = Number((idx * period).toFixed(3));
    if (!prev) {
      prev = new Uint8Array(frame);
      perFrame.push({ frame: idx, pts, intensity: 0, spike: false });
      continue;
    }
    let changed = 0;
    for (let p = 0; p < pixelCount; p++) {
      const d = frame[p] - prev[p];
      if (d > pixelTheta || d < -pixelTheta) changed++;
      prev[p] = frame[p];
    }
    const eventRate = changed / pixelCount;
    let spike = false;
    if (refr > 0) {
      refr--;
      v = 0;
    } else {
      v = decay * v + eventRate * 10.0;
      if (v > vTh) {
        spike = true;
        refr = refractoryLimit;
      }
    }
    const intensity = spike ? 1.0 : Math.min(1.0, v / vTh);
    perFrame.push({
      frame: idx,
      pts,
      intensity: Number(intensity.toFixed(4)),
      spike,
    });
    if (spike) v = 0;
  }

  const perScene: MotionSnnScene[] = scenes.map((sc) => {
    const s0 = sc.startMs / 1000;
    const s1 = sc.endMs / 1000;
    const rows = perFrame.filter((f) => f.pts >= s0 && f.pts < s1);
    if (!rows.length) {
      return {
        sceneIdx: sc.idx,
        startMs: sc.startMs,
        endMs: sc.endMs,
        motionIntensity: 0,
        motionClass: 'static',
        spikeCount: 0,
        peakPtsSec: Number(s0.toFixed(2)),
      };
    }
    const mean = rows.reduce((a, b) => a + b.intensity, 0) / rows.length;
    const scaled = Number((mean * 30.0).toFixed(2));
    const peakRow = rows.reduce((best, r) => (r.intensity > best.intensity ? r : best), rows[0]);
    return {
      sceneIdx: sc.idx,
      startMs: sc.startMs,
      endMs: sc.endMs,
      motionIntensity: scaled,
      motionClass: classifyMotion(scaled),
      spikeCount: rows.filter((r) => r.spike).length,
      peakPtsSec: Number(peakRow.pts.toFixed(2)),
    };
  });

  // Extract separated motion peaks (>2s apart) for viral moment scoring
  const peaks: Array<{ sec: number; intensity: number }> = [];
  for (const f of perFrame) {
    if (f.intensity >= 0.45) {
      const last = peaks[peaks.length - 1];
      if (!last || f.pts - last.sec >= 2.0) {
        peaks.push({ sec: Number(f.pts.toFixed(2)), intensity: f.intensity });
      } else if (f.intensity > last.intensity) {
        peaks[peaks.length - 1] = { sec: Number(f.pts.toFixed(2)), intensity: f.intensity };
      }
    }
  }

  return {
    fps: sampleFps,
    frameCount: perFrame.length,
    durationSec: meta.durationSec,
    perFrame,
    perScene,
    peaks,
  };
}

export async function detectLayoutAndFaceRoi(
  videoPath: string,
  meta: MediaProbe
): Promise<LayoutAnalysis> {
  const fallback: LayoutAnalysis = {
    layout: 'standard',
    bars: { top: 0, bottom: 0, left: 0, right: 0 },
    contentRegion: { x: 0, y: 0, w: meta.width, h: meta.height },
    facecamRoi: { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
  };

  try {
    const work = getWorkDir('layout');
    const framePath = path.join(work, `frame_${Date.now()}.png`);
    const sampleT = Math.min(Math.max(0.5, meta.durationSec * 0.35), Math.max(0.5, meta.durationSec - 0.5));
    await execFileAsync(
      FFMPEG,
      ['-hide_banner', '-v', 'error', '-y', '-ss', sampleT.toFixed(2), '-i', videoPath, '-frames:v', '1', framePath],
      { timeout: 15000 }
    );

    if (!fs.existsSync(framePath)) return fallback;

    const pyCode = `
import json, sys
from PIL import Image
img = Image.open(sys.argv[1]).convert('RGB')
w, h = img.size
gray = img.convert('L')
px = gray.load()
rgb = img.load()

row_means = [sum(px[x, y] for x in range(0, w, max(1, w//64))) / len(range(0, w, max(1, w//64))) for y in range(h)]
col_means = [sum(px[x, y] for y in range(0, h, max(1, h//64))) / len(range(0, h, max(1, h//64))) for x in range(w)]

top = next((i for i, v in enumerate(row_means[:h//4]) if v >= 15.0), 0) if row_means[0] < 15.0 else 0
bottom = next((i for i, v in enumerate(reversed(row_means[-h//4:])) if v >= 15.0), 0) if row_means[-1] < 15.0 else 0
left = next((i for i, v in enumerate(col_means[:w//4]) if v >= 15.0), 0) if col_means[0] < 15.0 else 0
right = next((i for i, v in enumerate(reversed(col_means[-w//4:])) if v >= 15.0), 0) if col_means[-1] < 15.0 else 0

layout = 'standard'
if top > 12 or bottom > 12:
    layout = 'letterbox'
elif left > 12 or right > 12:
    layout = 'pillarbox'
else:
    mid_c = len(col_means) // 2
    mid_r = len(row_means) // 2
    if abs(sum(col_means[:mid_c])/max(1,mid_c) - sum(col_means[mid_c:])/max(1,len(col_means)-mid_c)) > 40:
        layout = 'split_v'
    elif abs(sum(row_means[:mid_r])/max(1,mid_r) - sum(row_means[mid_r:])/max(1,len(row_means)-mid_r)) > 40:
        layout = 'split_h'

# Estimate most likely facecam overlay corner via skin-tone & local variance concentration
corners = [
    ('bl', 0.02, 0.62, 0.25, 0.34),
    ('br', 0.73, 0.62, 0.25, 0.34),
    ('tl', 0.02, 0.04, 0.25, 0.34),
    ('tr', 0.73, 0.04, 0.25, 0.34),
]
best_roi = corners[0][1:]
best_score = -1.0
for name, rx, ry, rw, rh in corners:
    x0, y0 = int(rx*w), int(ry*h)
    x1, y1 = int((rx+rw)*w), int((ry+rh)*h)
    skin = 0
    cnt = 0
    for yy in range(y0, y1, max(1, (y1-y0)//18)):
        for xx in range(x0, x1, max(1, (x1-x0)//18)):
            r, g, b = rgb[xx, yy]
            cnt += 1
            if r > 95 and g > 40 and b > 20 and (max(r,g,b)-min(r,g,b)) > 15 and abs(r-g) > 15 and r > g and r > b:
                skin += 1
    sc = skin / max(1, cnt)
    if sc > best_score:
        best_score = sc
        best_roi = (rx, ry, rw, rh)

print(json.dumps({
    'layout': layout,
    'bars': {'top': int(top), 'bottom': int(bottom), 'left': int(left), 'right': int(right)},
    'contentRegion': {'x': int(left), 'y': int(top), 'w': max(1, w-left-right), 'h': max(1, h-top-bottom)},
    'facecamRoi': {'x': best_roi[0], 'y': best_roi[1], 'w': best_roi[2], 'h': best_roi[3]},
}))
`;
    const caps = await getMediaCapabilities();
    if (caps.hasPillow) {
      const pyRes = await execFileAsync(PYTHON3, ['-c', pyCode, framePath], { timeout: 10000 });
      fs.unlinkSync(framePath);
      return JSON.parse(pyRes.stdout.trim()) as LayoutAnalysis;
    }
    fs.unlinkSync(framePath);
    return fallback;
  } catch {
    return fallback;
  }
}

export async function measureAvSync(
  videoPath: string,
  meta: MediaProbe,
  audioReport: AudioSignalReport,
  motionReport: MotionSnnReport
): Promise<AvSyncReport> {
  if (!meta.hasAudio || audioReport.rmsTimeline.length < 4 || motionReport.perFrame.length < 4) {
    return {
      hasAudio: meta.hasAudio,
      audioDurationMs: Math.round(meta.durationSec * 1000),
      videoDurationMs: Math.round(meta.durationSec * 1000),
      estimatedOffsetMs: 0,
      correlationPeak: 0,
    };
  }

  // Sample both signals onto a common 10Hz grid (100ms bins) across ±500ms lag (±5 bins)
  const bins = Math.max(10, Math.min(600, Math.floor(meta.durationSec * 10)));
  const aVec = new Float64Array(bins);
  const vVec = new Float64Array(bins);

  for (let i = 0; i < bins; i++) {
    const t = i * 0.1;
    const aSample = audioReport.rmsTimeline.reduce((best, r) =>
      Math.abs(r.sec - t) < Math.abs(best.sec - t) ? r : best
    );
    aVec[i] = Math.max(0, (aSample.rmsDb + 60) / 60);
    const vSample = motionReport.perFrame.reduce((best, f) =>
      Math.abs(f.pts - t) < Math.abs(best.pts - t) ? f : best
    );
    vVec[i] = vSample.intensity;
  }

  let bestLag = 0;
  let bestCorr = -Infinity;
  for (let lag = -5; lag <= 5; lag++) {
    let dot = 0;
    let na = 0;
    let nv = 0;
    for (let i = 0; i < bins; i++) {
      const j = i + lag;
      if (j < 0 || j >= bins) continue;
      dot += aVec[i] * vVec[j];
      na += aVec[i] * aVec[i];
      nv += vVec[j] * vVec[j];
    }
    const corr = na > 0 && nv > 0 ? dot / Math.sqrt(na * nv) : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  return {
    hasAudio: true,
    audioDurationMs: Math.round(meta.durationSec * 1000),
    videoDurationMs: Math.round(meta.durationSec * 1000),
    estimatedOffsetMs: bestLag * 100,
    correlationPeak: Number((Number.isFinite(bestCorr) ? bestCorr : 0).toFixed(3)),
  };
}

export const DEFAULT_VLM_MAX_SIZE = 960;

export interface SourceFingerprint {
  canonicalPath: string;
  sizeBytes: number;
  modifiedMs: number;
  sha256: string;
  changed: boolean;
}

/**
 * Lazy SHA-256 source fingerprinting (`video-perception` pattern):
 * checks sizeBytes + modifiedMs first and only hashes when file metadata differs.
 */
export function fingerprintSourceFile(
  filePath: string,
  previous?: Pick<SourceFingerprint, 'sizeBytes' | 'modifiedMs' | 'sha256'>
): SourceFingerprint | null {
  try {
    const canonicalPath = fs.realpathSync(filePath);
    const stat = fs.statSync(canonicalPath);
    if (!stat.isFile()) return null;
    if (
      previous &&
      previous.sizeBytes === stat.size &&
      Math.abs(previous.modifiedMs - stat.mtimeMs) < 1
    ) {
      return {
        canonicalPath,
        sizeBytes: stat.size,
        modifiedMs: stat.mtimeMs,
        sha256: previous.sha256,
        changed: false,
      };
    }
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(canonicalPath, 'r');
    try {
      const buf = Buffer.allocUnsafe(64 * 1024);
      let bytesRead = 0;
      while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        hash.update(buf.subarray(0, bytesRead));
      }
    } finally {
      fs.closeSync(fd);
    }
    const sha256 = hash.digest('hex');
    return {
      canonicalPath,
      sizeBytes: stat.size,
      modifiedMs: stat.mtimeMs,
      sha256,
      changed: Boolean(previous && previous.sha256 !== sha256),
    };
  } catch {
    return null;
  }
}

export interface DeduplicatedKeyframe {
  framePath: string;
  ptsSec: number;
}

export interface DeduplicatedSampleResult {
  frames: DeduplicatedKeyframe[];
  droppedDuplicates: number;
  maxSize: number;
}

/**
 * `video-perception` `sample --dedupe` pattern:
 * inserts `mpdecimate` BEFORE scaling to `maxSize` (default 960px) so static/repeated
 * frames are dropped at source resolution, cutting VLM token cost without losing text legibility.
 */
export async function extractDeduplicatedKeyframes(
  videoPath: string,
  opts?: {
    startSec?: number;
    endSec?: number;
    fps?: number;
    maxFrames?: number;
    maxSize?: number;
    dedupe?: boolean;
    outDir?: string;
  }
): Promise<DeduplicatedSampleResult> {
  const fps = Math.max(0.1, Math.min(4, opts?.fps ?? 0.5));
  const maxFrames = Math.max(1, Math.min(240, opts?.maxFrames ?? 24));
  const maxSize = Math.max(128, Math.min(1920, opts?.maxSize ?? DEFAULT_VLM_MAX_SIZE));
  const dedupe = opts?.dedupe !== false;
  const outDir = opts?.outDir || path.join(getWorkDir('keyframes'), `kf_dedupe_${Date.now().toString(36)}`);
  fs.mkdirSync(outDir, { recursive: true });

  const startSec = Math.max(0, opts?.startSec ?? 0);
  const endClause = opts?.endSec && opts.endSec > startSec ? `:end=${opts.endSec.toFixed(3)}` : '';
  const dedupeFilter = dedupe ? 'showinfo@all,mpdecimate,' : 'showinfo@all,';
  const vf = `setpts=PTS-STARTPTS,trim=start=${startSec.toFixed(3)}${endClause},select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${(1 / fps).toFixed(4)})',${dedupeFilter}scale='min(${maxSize}\\,iw)':'min(${maxSize}\\,ih)':force_original_aspect_ratio=decrease,showinfo@kept`;

  const outPattern = path.join(outDir, 'frame_%04d.jpg');
  const res = await execFileAsync(
    FFMPEG,
    [
      '-y',
      '-v',
      'info',
      '-i',
      videoPath,
      '-an',
      '-sn',
      '-dn',
      '-fps_mode',
      'passthrough',
      '-vf',
      vf,
      '-frames:v',
      String(maxFrames),
      '-q:v',
      '3',
      outPattern,
    ],
    { timeout: 60_000, maxBuffer: 6 * 1024 * 1024 }
  ).catch(() => ({ stdout: '', stderr: '' }));

  const stderr = res.stderr || '';
  const allCount = (stderr.match(/\[Parsed_showinfo_.*@all\]/g) || []).length;
  const keptPts: number[] = [];
  for (const m of stderr.matchAll(/\[Parsed_showinfo_.*@kept\].*?pts_time:([0-9.]+)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) keptPts.push(Number((startSec + val).toFixed(3)));
  }

  const files = fs
    .readdirSync(outDir)
    .filter((f) => /^frame_\d+\.jpg$/.test(f))
    .sort();
  const frames: DeduplicatedKeyframe[] = files.map((file, i) => ({
    framePath: path.join(outDir, file),
    ptsSec: keptPts[i] ?? Number((startSec + i / fps).toFixed(3)),
  }));

  return {
    frames,
    droppedDuplicates: Math.max(0, allCount - frames.length),
    maxSize,
  };
}

export async function perceiveVideo(videoPath: string): Promise<FullPerceptionReport> {
  const meta = await probeMedia(videoPath);
  const scenes = await detectScenes(videoPath, { meta });
  const [audio, motion, layout] = await Promise.all([
    analyzeAudioSignals(videoPath, scenes.scenes, meta.hasAudio),
    runMotionSNN(videoPath, scenes.scenes, meta),
    detectLayoutAndFaceRoi(videoPath, meta),
  ]);
  const avSync = await measureAvSync(videoPath, meta, audio, motion);
  return { meta, scenes, audio, motion, layout, avSync };
}
