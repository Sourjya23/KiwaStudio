/**
 * Pre-Cut Full-Stream Audio Dynamics & Silence Scanner
 * (MIT-inspired: guleriaakshit/clipper AudioScan + autoclip game_highlights reaction_times).
 *
 * Streams audio-only (`yt-dlp -f ba/b` for remote URLs, or direct `ffmpeg` for local files)
 * at 16 kHz mono f32le PCM into 5-second bins (max 0.5s sub-window RMS dBFS) plus a 50ms
 * silence map, normalized against a 10-minute rolling median baseline (immune to mic bumps).
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FFMPEG, YT_DLP, YT_DLP_BASE_ARGS, execFileAsync } from './mediaTools';

export interface AudioDynamicsBin {
  binIndex: number;
  startSec: number;
  rmsDb: number; // Max 0.5s sub-window RMS dBFS in this 5s bin
  median10mDb: number;
  aboveMedianDb: number;
  burstRatio2sOver16s: number;
  excitement: number; // 0..1
  isPeak: boolean;
  isSilentBin: boolean;
  pitchHz?: number;
  pitchExcitement?: number;
}

export interface AudioPrescanResult {
  available: boolean;
  durationSec: number;
  bins: AudioDynamicsBin[];
  /** 0.25s resolution silence flags (`true` when RMS < -42 dBFS) for context boundary expansion */
  silenceQuarterSec: boolean[];
  warnings: string[];
  /** Optional retained audio file path when caller needs pre-cut Whisper STT fallback; caller must call cleanupRetainedAudio() */
  retainedAudioPath?: string;
  cleanupRetainedAudio?: () => void;
}

export const AUDIO_BIN_SEC = 5.0;
const SAMPLE_RATE = 16_000;
const SUB_WIN_SAMPLES = SAMPLE_RATE / 2; // 0.5s sub-windows inside each 5s bin
const QUARTER_SEC_SAMPLES = SAMPLE_RATE / 4; // 0.25s silence resolution
const SILENCE_FLOOR_DB = -42.0;
const ROLLING_BINS = 120; // 10 minutes (120 * 5s)

function medianOf(values: number[]): number {
  if (values.length === 0) return -60;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function rollingMedian(arr: number[], windowSize: number): number[] {
  const half = Math.floor(windowSize / 2);
  return arr.map((_, i) => {
    const lo = Math.max(0, i - half);
    const hi = Math.min(arr.length, i + half + 1);
    return medianOf(arr.slice(lo, hi));
  });
}

/**
 * Estimates dominant vocal pitch (F0 in Hz over 80..400 Hz) from 16 kHz mono samples
 * via normalized autocorrelation (captures quiet intense delivery, whispers & tonal peaks).
 */
export function estimateVoicePitchHz(samples: Float32Array): number {
  const winLen = Math.min(samples.length, 2048); // ~128ms slice
  if (winLen < 512) return 0;

  let energy = 0;
  for (let i = 0; i < winLen; i++) energy += samples[i] * samples[i];
  const rms = Math.sqrt(energy / winLen);
  if (rms < 0.012) return 0; // silence gate

  const minLag = Math.floor(SAMPLE_RATE / 400); // 40 samples (400 Hz)
  const maxLag = Math.min(winLen - 64, Math.floor(SAMPLE_RATE / 80)); // 200 samples (80 Hz)
  let bestLag = 0;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let normA = 0;
    let normB = 0;
    const len = winLen - lag;
    for (let i = 0; i < len; i += 2) {
      const a = samples[i];
      const b = samples[i + lag];
      cross += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB) + 1e-9;
    const corr = cross / denom;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  return bestCorr >= 0.42 && bestLag > 0 ? Number((SAMPLE_RATE / bestLag).toFixed(1)) : 0;
}

/**
 * Computes 5s audio dynamics bins + prosody pitch + 0.25s silence flags from 16 kHz mono PCM.
 */
export function analyzePcmStream(
  subWinRmsDb: number[],
  quarterSilentFlags: boolean[],
  durationSec: number,
  subWinPitchHz?: number[]
): AudioPrescanResult {
  if (subWinRmsDb.length < 4) {
    return {
      available: false,
      durationSec,
      bins: [],
      silenceQuarterSec: [],
      warnings: ['Audio stream too short for dynamics analysis.'],
    };
  }

  const subPerBin = 10; // 10 * 0.5s = 5.0s
  const numBins = Math.max(1, Math.ceil(subWinRmsDb.length / subPerBin));
  const rawBinDb: number[] = [];
  const rawBinLinear: number[] = [];
  const rawBinPitch: number[] = [];

  for (let b = 0; b < numBins; b++) {
    const slice = subWinRmsDb.slice(b * subPerBin, (b + 1) * subPerBin);
    const peakDb = slice.length > 0 ? Math.max(...slice) : -90;
    rawBinDb.push(peakDb);
    rawBinLinear.push(Math.pow(10, peakDb / 20));

    if (subWinPitchHz && subWinPitchHz.length > 0) {
      const pSlice = subWinPitchHz
        .slice(b * subPerBin, (b + 1) * subPerBin)
        .filter((hz) => hz >= 75 && hz <= 420);
      rawBinPitch.push(pSlice.length > 0 ? Math.max(...pSlice) : 0);
    } else {
      rawBinPitch.push(0);
    }
  }

  const med10m = rollingMedian(rawBinDb, ROLLING_BINS);
  const validPitches = rawBinPitch.filter((p) => p > 0);
  const medPitch = validPitches.length > 0 ? medianOf(validPitches) : 0;

  const bins: AudioDynamicsBin[] = rawBinDb.map((db, i) => {
    const above = db - med10m[i];
    // 2s-like peak (linear) over 16s local median (3 bins ~ 15s)
    const localMedLin = Math.max(
      1e-5,
      medianOf(rawBinLinear.slice(Math.max(0, i - 2), Math.min(numBins, i + 2)))
    );
    const burstRatio = rawBinLinear[i] / localMedLin;

    const pitchHz = rawBinPitch[i];
    const pitchExcitement =
      medPitch > 0 && pitchHz > 0
        ? Math.min(1, Math.max(0, (pitchHz - medPitch) / Math.max(35, medPitch * 0.45)))
        : 0;

    const energyExcite =
      0.7 * Math.min(1, Math.max(0, (above - 3.0) / 9.0)) +
      0.3 * Math.min(1, Math.max(0, (burstRatio - 1.2) / 1.4));

    const excitement =
      db > -35
        ? Math.min(1, Math.max(0, energyExcite * (pitchExcitement > 0 ? 0.86 : 1.0) + pitchExcitement * 0.16))
        : pitchExcitement > 0.45 && db > -40
          ? Number((pitchExcitement * 0.55).toFixed(3))
          : 0;

    return {
      binIndex: i,
      startSec: i * AUDIO_BIN_SEC,
      rmsDb: Number(db.toFixed(2)),
      median10mDb: Number(med10m[i].toFixed(2)),
      aboveMedianDb: Number(above.toFixed(2)),
      burstRatio2sOver16s: Number(burstRatio.toFixed(2)),
      excitement: Number(excitement.toFixed(3)),
      isPeak: db > -30 && (above >= 5.5 || burstRatio >= 1.8),
      isSilentBin: db <= SILENCE_FLOOR_DB,
      ...(pitchHz > 0 ? { pitchHz, pitchExcitement: Number(pitchExcitement.toFixed(3)) } : {}),
    };
  });

  return {
    available: true,
    durationSec: Math.max(durationSec, numBins * AUDIO_BIN_SEC),
    bins,
    silenceQuarterSec: quarterSilentFlags,
    warnings: [],
  };
}

async function decodeFileToAudioPrescan(filePath: string, durationSec: number): Promise<AudioPrescanResult> {
  return new Promise((resolve) => {
    const proc = spawn(
      FFMPEG,
      ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-'],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const subWinRmsDb: number[] = [];
    const subWinPitchHz: number[] = [];
    const silenceQuarterSec: boolean[] = [];

    let residual: Buffer = Buffer.alloc(0);
    let qSqSum = 0;
    let qCount = 0;
    let sSqSum = 0;
    let sCount = 0;
    const pitchBuf = new Float32Array(2048);

    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
    }, 90_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      const buf = residual.length > 0 ? Buffer.concat([residual, chunk]) : chunk;
      const sampleCount = Math.floor(buf.length / 4);
      const byteAligned = sampleCount * 4;
      residual = buf.subarray(byteAligned);

      for (let i = 0; i < sampleCount; i++) {
        const sample = buf.readFloatLE(i * 4);
        const sq = sample * sample;

        qSqSum += sq;
        qCount += 1;
        if (qCount === QUARTER_SEC_SAMPLES) {
          const rms = Math.sqrt(qSqSum / qCount + 1e-12);
          const db = 20 * Math.log10(rms);
          silenceQuarterSec.push(db < SILENCE_FLOOR_DB);
          qSqSum = 0;
          qCount = 0;
        }

        if (sCount < pitchBuf.length) {
          pitchBuf[sCount] = sample;
        }
        sSqSum += sq;
        sCount += 1;
        if (sCount === SUB_WIN_SAMPLES) {
          const rms = Math.sqrt(sSqSum / sCount + 1e-12);
          subWinRmsDb.push(Math.max(-90, 20 * Math.log10(rms)));
          subWinPitchHz.push(estimateVoicePitchHz(pitchBuf));
          sSqSum = 0;
          sCount = 0;
        }
      }
    });

    proc.on('close', () => {
      clearTimeout(timeout);
      resolve(analyzePcmStream(subWinRmsDb, silenceQuarterSec, durationSec, subWinPitchHz));
    });

    proc.on('error', () => {
      clearTimeout(timeout);
      resolve({
        available: false,
        durationSec,
        bins: [],
        silenceQuarterSec: [],
        warnings: ['FFmpeg audio pre-scan failed.'],
      });
    });
  });
}

/**
 * Runs pre-cut full-VOD audio dynamics scan.
 * - For local files: streams directly through FFmpeg.
 * - For remote URLs: downloads lightweight `bestaudio` (`yt-dlp -f ba/b`) to temp dir and scans.
 */
export async function prescanStreamAudio(params: {
  url: string;
  localFilePath?: string | null;
  durationSec: number;
  retainAudioForStt?: boolean;
}): Promise<AudioPrescanResult> {
  if (params.localFilePath && fs.existsSync(params.localFilePath)) {
    return decodeFileToAudioPrescan(params.localFilePath, params.durationSec);
  }

  if (!/^https?:\/\//i.test(params.url)) {
    return {
      available: false,
      durationSec: params.durationSec,
      bins: [],
      silenceQuarterSec: [],
      warnings: [],
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-audscan-'));
  let retained = false;
  try {
    const outTpl = path.join(tmpDir, 'audio.%(ext)s');
    await execFileAsync(
      YT_DLP,
      [
        ...YT_DLP_BASE_ARGS,
        '-f',
        'bestaudio[format_note*=original]/bestaudio[language^=en]/worstaudio[format_note*=original]/worstaudio[language^=en]/bestaudio[ext=m4a]/ba/b',
        '--no-playlist',
        '--max-filesize',
        '220M',
        '-o',
        outTpl,
        params.url,
      ],
      { timeout: 65_000, maxBuffer: 8 * 1024 * 1024 }
    );

    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith('audio.') && !f.endsWith('.part'));
    if (files.length === 0) {
      return {
        available: false,
        durationSec: params.durationSec,
        bins: [],
        silenceQuarterSec: [],
        warnings: ['Audio-only pre-scan skipped (audio stream unavailable or >220MB).'],
      };
    }

    const audioFilePath = path.join(tmpDir, files[0]);
    const res = await decodeFileToAudioPrescan(audioFilePath, params.durationSec);
    if (params.retainAudioForStt && res.available) {
      retained = true;
      res.retainedAudioPath = audioFilePath;
      res.cleanupRetainedAudio = () => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      };
    }
    return res;
  } catch {
    return {
      available: false,
      durationSec: params.durationSec,
      bins: [],
      silenceQuarterSec: [],
      warnings: ['Audio-only pre-scan timed out or unavailable; continuing with remaining signals.'],
    };
  } finally {
    if (!retained) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
