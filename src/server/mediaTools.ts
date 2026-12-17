import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

export const execFileAsync = promisify(execFile);

export function findBinary(name: string, candidates: string[]): string {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return name;
}

export const FFMPEG_FULL = fs.existsSync('/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg')
  ? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
  : '';

export const FFPROBE_FULL = fs.existsSync('/opt/homebrew/opt/ffmpeg-full/bin/ffprobe')
  ? '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe'
  : '';

export const FFMPEG = findBinary('ffmpeg', [
  FFMPEG_FULL,
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
]);

export const FFPROBE = findBinary('ffprobe', [
  FFPROBE_FULL,
  '/opt/homebrew/bin/ffprobe',
  '/usr/local/bin/ffprobe',
]);

export const YT_DLP = findBinary('yt-dlp', [
  '/opt/homebrew/bin/yt-dlp',
  '/usr/local/bin/yt-dlp',
]);

export const PYTHON3 = findBinary('python3', [
  '/opt/homebrew/bin/python3',
  '/usr/bin/python3',
]);

export const DENO = findBinary('deno', [
  '/opt/homebrew/bin/deno',
  '/usr/local/bin/deno',
]);

export const SAY_BIN = findBinary('say', ['/usr/bin/say']);
export const KIWA_STT_PYTHON = path.join(os.homedir(), '.kiwa-stt', 'bin', 'python3');

/** SupoClip ultrasonic AAC guard (>18kHz lowpass before -1.7 dBFS true-peak limiter + -14 LUFS). */
export const FINAL_AAC_AUDIO_FILTER =
  'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,lowpass=f=18000,alimiter=limit=0.82:attack=5:release=50:level=disabled:latency=1';

/** SupoClip luma-only SIMD 3x3 sharpening (~3x faster than scalar unsharp with zero chroma drift). */
export const VERTICAL_LUMA_SHARPEN_FILTER =
  'convolution=0m=0 -18 0 -18 172 -18 0 -18 0:0rdiv=0.01';

let cachedHwEncoder: { codec: string; args: string[] } | null = null;

/**
 * ViralCutter-inspired hardware H.264 encoder detector:
 * probes ffmpeg -encoders in priority order with safe libx264 fallback.
 */
export async function getBestHardwareVideoEncoder(): Promise<{ codec: string; args: string[] }> {
  if (cachedHwEncoder) return cachedHwEncoder;
  try {
    const res = await execFileAsync(FFMPEG, ['-hide_banner', '-encoders'], { timeout: 4000 });
    const text = res.stdout + res.stderr;
    if (process.platform === 'darwin' && /\bh264_videotoolbox\b/.test(text)) {
      cachedHwEncoder = { codec: 'h264_videotoolbox', args: ['-c:v', 'h264_videotoolbox', '-b:v', '8M', '-allow_sw', '1'] };
      return cachedHwEncoder;
    }
    if (/\bh264_nvenc\b/.test(text)) {
      cachedHwEncoder = { codec: 'h264_nvenc', args: ['-c:v', 'h264_nvenc', '-preset', 'p3', '-cq', '20'] };
      return cachedHwEncoder;
    }
    if (/\bh264_qsv\b/.test(text)) {
      cachedHwEncoder = { codec: 'h264_qsv', args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '21'] };
      return cachedHwEncoder;
    }
    if (/\bh264_amf\b/.test(text)) {
      cachedHwEncoder = { codec: 'h264_amf', args: ['-c:v', 'h264_amf', '-quality', 'speed'] };
      return cachedHwEncoder;
    }
  } catch {}
  cachedHwEncoder = { codec: 'libx264', args: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20'] };
  return cachedHwEncoder;
}

/** Shared fast IPv4 + FFmpeg + Deno JS-runtime flags so yt-dlp never stalls on IPv6 or misses binaries. */
export const YT_DLP_BASE_ARGS: string[] = [
  '--force-ipv4',
  '--no-warnings',
  '--ffmpeg-location',
  FFMPEG,
  ...(fs.existsSync(DENO) ? ['--js-runtimes', `deno:${DENO}`] : []),
];

export interface MediaCapabilities {
  ffmpegPath: string;
  ffprobePath: string;
  ytdlpPath: string;
  pythonPath: string;
  hasAssFilter: boolean;
  hasDrawtextFilter: boolean;
  hasWhisperFilter: boolean;
  hasScdetFilter: boolean;
  hasEbur128Filter: boolean;
  hasPillow: boolean;
  hasSayTts: boolean;
  hasDeno: boolean;
}

let cachedCaps: MediaCapabilities | null = null;

export async function getMediaCapabilities(): Promise<MediaCapabilities> {
  if (cachedCaps) return cachedCaps;
  let filtersOut = '';
  try {
    const res = await execFileAsync(FFMPEG, ['-hide_banner', '-filters'], { timeout: 5000 });
    filtersOut = res.stdout + res.stderr;
  } catch {}

  let hasPillow = false;
  try {
    await execFileAsync(PYTHON3, ['-c', 'import PIL'], { timeout: 5000 });
    hasPillow = true;
  } catch {}

  cachedCaps = {
    ffmpegPath: FFMPEG,
    ffprobePath: FFPROBE,
    ytdlpPath: YT_DLP,
    pythonPath: PYTHON3,
    hasAssFilter: /\b(ass|subtitles)\b/.test(filtersOut),
    hasDrawtextFilter: /\bdrawtext\b/.test(filtersOut),
    hasWhisperFilter: /\bwhisper\b/.test(filtersOut),
    hasScdetFilter: /\bscdet\b/.test(filtersOut),
    hasEbur128Filter: /\bebur128\b/.test(filtersOut),
    hasPillow,
    hasSayTts: fs.existsSync(SAY_BIN),
    hasDeno: fs.existsSync(DENO),
  };
  return cachedCaps;
}

export async function runRawBinary(
  bin: string,
  args: string[],
  timeoutMs = 60000
): Promise<{ stdout: Buffer; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        proc.kill('SIGKILL');
      } catch {}
      reject(new Error(`${path.basename(bin)} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(outChunks),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        code: code ?? 0,
      });
    });
  });
}

export function getWorkDir(subdir: string): string {
  const isPersistentSubdir = subdir === 'db' || subdir === 'secrets';
  const isTestRun = Boolean(process.env.NODE_TEST_CONTEXT) || process.argv.some((a) => a.includes('.test.'));
  const baseDir =
    process.env.KIWA_DATA_DIR?.trim() ||
    (isPersistentSubdir && !isTestRun && process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'KiwaStudio')
      : isPersistentSubdir && !isTestRun
        ? path.join(os.homedir(), '.kiwastudio')
        : path.join(os.tmpdir(), 'kiwastudio-opus'));
  const dir = path.join(baseDir, subdir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getPublicClipsDir(): string {
  const dir = path.resolve(process.cwd(), 'public/clips');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function formatSecToTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
}
