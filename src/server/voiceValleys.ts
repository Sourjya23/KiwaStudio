/**
 * Single-pass FFmpeg voice-band (280–3400 Hz) RMS valley detector & O(log N) snapper.
 * Adapted from zhouxiaoka/autoclip Editorial v2 (`srt_acoustics.py` & `valleys.py`).
 */

import { spawn } from 'node:child_process';
import { FFMPEG } from './mediaTools';

export interface VoiceValley {
  startSec: number;
  endSec: number;
  durationSec: number;
  contrast: number;
}

const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 400; // 25 ms @ 16 kHz
const FRAME_SEC = FRAME_SAMPLES / SAMPLE_RATE;
const LOCAL_WINDOW_FRAMES = Math.round(30.0 / FRAME_SEC); // 30s rolling window
const VALLEY_CONTRAST_MIN = 2.1;
const MIN_VALLEY_SEC = 0.18;
const HEAD_VALLEY_LEAD_SEC = 0.08;
const TAIL_VALLEY_MAX_PAD_SEC = 0.26;
const TAIL_VALLEY_FRAC = 0.55;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

/**
 * Detects natural inter-word / breath silence valleys from 16 kHz mono f32le PCM samples.
 */
export function detectVoiceBandValleysFromPcm(samples: Float32Array): VoiceValley[] {
  const numFrames = Math.floor(samples.length / FRAME_SAMPLES);
  if (numFrames < 8) return [];

  const frameRms = new Float64Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const base = f * FRAME_SAMPLES;
    for (let i = 0; i < FRAME_SAMPLES; i++) {
      const s = samples[base + i];
      sumSq += s * s;
    }
    frameRms[f] = Math.sqrt(sumSq / FRAME_SAMPLES);
  }

  const isValley = new Uint8Array(numFrames);
  const step = Math.max(1, Math.floor(LOCAL_WINDOW_FRAMES / 2));

  for (let winStart = 0; winStart < numFrames; winStart += step) {
    const winEnd = Math.min(numFrames, winStart + LOCAL_WINDOW_FRAMES);
    const slice = Array.from(frameRms.subarray(winStart, winEnd)).sort((a, b) => a - b);
    const p12 = percentile(slice, 12);
    const p80 = percentile(slice, 80);
    const contrast = p80 / Math.max(1e-5, p12);
    if (contrast < VALLEY_CONTRAST_MIN || p80 < 5e-4) continue;

    const thresh = p12 + 0.18 * (p80 - p12);
    for (let i = winStart; i < winEnd; i++) {
      if (frameRms[i] <= thresh) {
        isValley[i] = 1;
      }
    }
  }

  const valleys: VoiceValley[] = [];
  let runStart = -1;

  for (let f = 0; f <= numFrames; f++) {
    const active = f < numFrames && isValley[f] === 1;
    if (active && runStart === -1) {
      runStart = f;
    } else if (!active && runStart !== -1) {
      const startSec = Number((runStart * FRAME_SEC).toFixed(3));
      const endSec = Number((f * FRAME_SEC).toFixed(3));
      const durationSec = Number((endSec - startSec).toFixed(3));
      if (durationSec >= MIN_VALLEY_SEC) {
        // Compute local contrast for ranking overlapping candidate valleys
        let minRms = Infinity;
        let maxRms = 0;
        for (let k = runStart; k < f; k++) {
          if (frameRms[k] < minRms) minRms = frameRms[k];
        }
        const ctxLo = Math.max(0, runStart - 40);
        const ctxHi = Math.min(numFrames, f + 40);
        for (let k = ctxLo; k < ctxHi; k++) {
          if (frameRms[k] > maxRms) maxRms = frameRms[k];
        }
        valleys.push({
          startSec,
          endSec,
          durationSec,
          contrast: Number((maxRms / Math.max(1e-5, minRms)).toFixed(2)),
        });
      }
      runStart = -1;
    }
  }

  return valleys;
}

/**
 * Runs a single-pass FFmpeg voice-band filter (`280–3400 Hz`) on `mediaPath` and returns valleys.
 */
export async function extractVoiceBandValleys(
  mediaPath: string,
  timeoutMs = 45_000
): Promise<VoiceValley[]> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const child = spawn(
      FFMPEG,
      [
        '-v',
        'error',
        '-i',
        mediaPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-af',
        'highpass=f=280,lowpass=f=3400',
        '-f',
        'f32le',
        '-',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve([]);
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || chunks.length === 0) {
        resolve([]);
        return;
      }
      const buf = Buffer.concat(chunks);
      const alignedBytes = buf.byteLength - (buf.byteLength % 4);
      const samples = new Float32Array(
        buf.buffer,
        buf.byteOffset,
        alignedBytes / 4
      );
      resolve(detectVoiceBandValleysFromPcm(samples));
    });
  });
}

function lowerBoundByEnd(valleys: VoiceValley[], targetSec: number): number {
  let lo = 0;
  let hi = valleys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (valleys[mid].endSec < targetSec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * O(log N) boundary snapper: shifts clip start/end into natural acoustic speech valleys
 * so cuts never clip words or bleed into the preceding sentence.
 */
export function snapRangeToVoiceValleys(
  startSec: number,
  endSec: number,
  valleys: VoiceValley[],
  totalDurSec: number
): { startSec: number; endSec: number; headSnapped: boolean; tailSnapped: boolean } {
  if (valleys.length === 0) {
    return { startSec, endSec, headSnapped: false, tailSnapped: false };
  }

  let outStart = startSec;
  let headSnapped = false;
  const headMin = startSec - 0.65;
  const headMax = startSec + 0.15;
  let bestHeadScore = -Infinity;

  for (let i = lowerBoundByEnd(valleys, headMin); i < valleys.length; i++) {
    const v = valleys[i];
    if (v.startSec > headMax) break;
    if (v.endSec >= headMin && v.endSec <= headMax) {
      const dist = Math.abs(v.endSec - startSec);
      const score = v.durationSec * 2.0 + v.contrast * 0.15 - dist * 0.5;
      if (score > bestHeadScore) {
        bestHeadScore = score;
        outStart = Math.max(0, Math.max(v.startSec, v.endSec - HEAD_VALLEY_LEAD_SEC));
        headSnapped = true;
      }
    }
  }

  let outEnd = endSec;
  let tailSnapped = false;
  const tailMin = endSec - 0.35;
  const tailMax = endSec + 0.85;
  let bestTailScore = -Infinity;

  for (let i = lowerBoundByEnd(valleys, tailMin); i < valleys.length; i++) {
    const v = valleys[i];
    if (v.startSec > tailMax) break;
    if (v.startSec >= tailMin && v.startSec <= tailMax) {
      const dist = Math.abs(v.startSec - endSec);
      const score = v.durationSec * 2.0 + v.contrast * 0.15 - dist * 0.5;
      if (score > bestTailScore) {
        bestTailScore = score;
        const pad = Math.min(TAIL_VALLEY_MAX_PAD_SEC, TAIL_VALLEY_FRAC * v.durationSec);
        outEnd = Math.min(totalDurSec, Math.max(outStart + 1.0, v.startSec + pad));
        tailSnapped = true;
      }
    }
  }

  return {
    startSec: Number(outStart.toFixed(2)),
    endSec: Number(outEnd.toFixed(2)),
    headSnapped,
    tailSnapped,
  };
}
