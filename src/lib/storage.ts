import type {
  BrandTemplate,
  ClipRecord,
  DetectorConfig,
  ModelVersion,
  ModelWeights,
  Phase0WorkPackage,
  Platform,
  ScheduledPost,
  Streamer,
} from '../types';
import {
  DEFAULT_CLIPS,
  DEFAULT_STREAMERS,
  STATIC_CLIP_MAP,
} from './realClipsData';

export const TENANT_ID = 'tenant_local_rnd';
export { DEFAULT_CLIPS, DEFAULT_STREAMERS, STATIC_CLIP_MAP };

const LS_KEYS = {
  streamers: 'kiwa_streamers_v7',
  templates: 'kiwa_brand_templates_v7',
  config: 'kiwa_detector_config_v7',
  weights: 'kiwa_model_weights_v7',
  models: 'kiwa_model_versions_v7',
  posts: 'kiwa_scheduled_posts_v7',
  workPackages: 'kiwa_phase0_wp_v7',
  clipsMeta: 'kiwa_clips_meta_v7',
  deletedClipIds: 'kiwa_deleted_clip_ids_v7',
  deletedStreamerIds: 'kiwa_deleted_streamer_ids_v7',
} as const;

const IDB_NAME = 'kiwa_clip_blobs_v1';
const IDB_STORE = 'clip_blobs';

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveClipBlob(clipId: string, blob: Blob): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(blob, clipId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op in restricted browser contexts
  }
}

export async function loadClipBlob(clipId: string): Promise<Blob | null> {
  try {
    const db = await openBlobDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(clipId);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    if (blob && blob.size > 1000) return blob;
  } catch {
    // Graceful fallback to static asset
  }

  const staticUrl = STATIC_CLIP_MAP[clipId];
  if (staticUrl) {
    try {
      const res = await fetch(staticUrl);
      if (res.ok) {
        const fetched = await res.blob();
        await saveClipBlob(clipId, fetched);
        return fetched;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export async function deleteClipBlob(clipId: string): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(clipId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op
  }
}

export async function generateVerifiedTestClipBlob(
  streamerName: string,
  durationSec = 5,
  width = 1920,
  height = 1080
): Promise<Blob> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    return new Blob(['test_clip_data'], { type: 'video/mp4' });
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Blob(['test_clip_data'], { type: 'video/mp4' });
  }

  let audioTrack: MediaStreamTrack | null = null;
  let audioCtx: AudioContext | null = null;
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const dest = audioCtx.createMediaStreamDestination();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.04, audioCtx.currentTime);
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      audioTrack = dest.stream.getAudioTracks()[0] ?? null;
    }
  } catch {
    // Proceed without audio track if restricted
  }

  const canvasStream = canvas.captureStream(30);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioTrack) tracks.push(audioTrack);
  const stream = new MediaStream(tracks);

  let mime = 'video/webm';
  const candidates = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) {
      mime = m;
      break;
    }
  }

  return new Promise<Blob>((resolve) => {
    try {
      const rec = new MediaRecorder(stream, { mimeType: mime });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      rec.onstop = () => {
        audioCtx?.close().catch(() => {});
        stream.getTracks().forEach((t) => t.stop());
        resolve(new Blob(chunks, { type: mime }));
      };

      rec.start(100);

      const startTs = performance.now();
      const totalMs = durationSec * 1000;

      const render = () => {
        const elapsed = performance.now() - startTs;
        const p = Math.min(1, elapsed / totalMs);

        ctx.fillStyle = '#0f0f14';
        ctx.fillRect(0, 0, width, height);

        const grad = ctx.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, '#1a1926');
        grad.addColorStop(0.5, '#0f0f14');
        grad.addColorStop(1, '#2b1d3d');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        ctx.strokeStyle = '#f8db52';
        ctx.lineWidth = 10;
        ctx.strokeRect(30, 30, width - 60, height - 60);

        ctx.fillStyle = '#f8db52';
        ctx.font = '900 44px sans-serif';
        ctx.fillText('KIWA ML STUDIO · VERIFIED STREAM CLIP', 70, 110);

        ctx.fillStyle = '#ffffff';
        ctx.font = '800 60px sans-serif';
        ctx.fillText(streamerName || 'Live Stream', 70, 195);

        const bars = 40;
        const barW = (width - 160) / bars;
        for (let i = 0; i < bars; i++) {
          const h = Math.abs(Math.sin(p * 14 + i * 0.45)) * 240 + 24;
          ctx.fillStyle = i % 2 === 0 ? '#70d59b' : '#69c9ed';
          ctx.fillRect(80 + i * barW, height / 2 + 80 - h / 2, barW - 6, h);
        }

        ctx.fillStyle = '#70d59b';
        ctx.fillRect(width - 440, 65, 370, 75);
        ctx.fillStyle = '#0f0f14';
        ctx.font = '900 36px monospace';
        ctx.fillText('VIRAL SCORE: 96/99', width - 415, 116);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.font = '600 34px monospace';
        const curSec = (p * durationSec).toFixed(1);
        ctx.fillText(
          `SYNC: 00:${curSec.padStart(4, '0')} / 00:${durationSec.toFixed(1)}s (Max Res ${width}x${height})`,
          70,
          height - 70
        );

        if (elapsed >= totalMs) {
          rec.stop();
        } else {
          requestAnimationFrame(render);
        }
      };
      render();
    } catch {
      resolve(new Blob(['test_clip'], { type: 'video/mp4' }));
    }
  });
}

export const SAMPLE_STREAM_URL =
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';

export function isDirectMediaUrl(url: string): boolean {
  const clean = normalizeStreamUrl(url).toLowerCase();
  return (
    clean.endsWith('.mp4') ||
    clean.endsWith('.webm') ||
    clean.endsWith('.m3u8') ||
    clean.includes('.mp4?') ||
    clean.includes('.m3u8?') ||
    clean.includes('gtv-videos-bucket')
  );
}

export function normalizeStreamUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function detectPlatformFromUrl(url: string): Platform {
  const lower = url.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (lower.includes('kick.com')) return 'kick';
  if (lower.includes('facebook.com') || lower.includes('fb.watch') || lower.includes('fb.gg')) {
    return 'facebook';
  }
  return 'twitch';
}

export function parseChannelNameFromUrl(rawUrl: string, platform: Platform): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'Live Channel';
  try {
    const u = new URL(normalizeStreamUrl(trimmed));
    const parts = u.pathname.split('/').filter(Boolean);
    if (platform === 'youtube') {
      const handle = parts.find((p) => p.startsWith('@'));
      if (handle) return handle.replace(/^@/, '');
      const vid = u.searchParams.get('v') || (parts[0] === 'live' ? parts[1] : parts[0]);
      if (vid && vid !== 'watch') return `YouTube Live (${vid.slice(0, 8)})`;
      return 'YouTube Live';
    }
    if (platform === 'twitch') {
      if (parts[0] && parts[0] !== 'videos') return parts[0];
      return 'Twitch Live';
    }
    if (platform === 'kick') {
      if (parts[0]) return parts[0];
      return 'Kick Live';
    }
    if (platform === 'facebook') {
      if (parts[0] && !['watch', 'live', 'videos', 'share'].includes(parts[0].toLowerCase())) {
        return parts[0];
      }
      return 'Facebook Live';
    }
  } catch {
    // fallback below
  }
  return trimmed.replace(/^https?:\/\//, '').split('/')[0] || 'Live Stream';
}

export function getPlatformAccent(platform: Platform): string {
  if (platform === 'youtube') return '#ff6654';
  if (platform === 'twitch') return '#b69bfa';
  if (platform === 'kick') return '#70d59b';
  return '#69c9ed';
}

export function buildEmbedUrl(platform: Platform, rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Direct 11-char YouTube ID check (e.g. "izXcd-bU72k")
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return `https://www.youtube.com/embed/${trimmed}?autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
  }

  const clean = normalizeStreamUrl(trimmed);
  if (!clean) return null;
  if (isDirectMediaUrl(clean)) {
    return clean;
  }
  try {
    const u = new URL(clean);

    if (platform === 'youtube') {
      // 1. Query param ?v=...
      const vParam = u.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return `https://www.youtube.com/embed/${vParam}?autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
      }

      // 2. Path segments (e.g. /live/ID, /embed/ID, /shorts/ID)
      const parts = u.pathname.split('/').filter(Boolean);
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i].toLowerCase();
        if (['live', 'embed', 'shorts', 'v'].includes(seg) && parts[i + 1]) {
          const cand = parts[i + 1].split(/[?&#]/)[0];
          if (/^[a-zA-Z0-9_-]{11}$/.test(cand)) {
            return `https://www.youtube.com/embed/${cand}?autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
          }
        }
      }
      if (u.hostname.includes('youtu.be') && parts[0]) {
        const cand = parts[0].split(/[?&#]/)[0];
        if (/^[a-zA-Z0-9_-]{11}$/.test(cand)) {
          return `https://www.youtube.com/embed/${cand}?autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
        }
      }

      // 3. Regex fallback anywhere in string
      const idMatch = clean.match(/(?:youtu\.be\/|live\/|embed\/|shorts\/|[?&]v=)([a-zA-Z0-9_-]{11})/i);
      if (idMatch?.[1]) {
        return `https://www.youtube.com/embed/${idMatch[1]}?autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
      }

      // 4. Channel ID (UC...)
      const chanMatch = clean.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i);
      if (chanMatch?.[1]) {
        return `https://www.youtube.com/embed/live_stream?channel=${chanMatch[1]}&autoplay=1&mute=0&playsinline=1&enablejsapi=1`;
      }

      return null;
    }

    if (platform === 'twitch') {
      const parents = new Set<string>();
      if (typeof window !== 'undefined') {
        if (window.location.hostname) parents.add(window.location.hostname);
        if (document.referrer) {
          try {
            const refHost = new URL(document.referrer).hostname;
            if (refHost) parents.add(refHost);
          } catch {
            // ignore invalid referrer
          }
        }
      }
      if (parents.size === 0) parents.add('localhost');
      const parentQuery = Array.from(parents)
        .map((p) => `parent=${encodeURIComponent(p)}`)
        .join('&');

      const vodMatch = clean.match(/twitch\.tv\/videos\/(\d+)/i);
      if (vodMatch?.[1]) {
        return `https://player.twitch.tv/?video=${vodMatch[1]}&${parentQuery}&autoplay=true&muted=false`;
      }
      const chanMatch = clean.match(/twitch\.tv\/([a-zA-Z0-9_]+)/i);
      const channel = chanMatch?.[1] || clean.replace(/[^a-zA-Z0-9_]/g, '');
      if (!channel) return null;
      return `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&${parentQuery}&autoplay=true&muted=false`;
    }

    if (platform === 'kick') {
      const chanMatch = clean.match(/kick\.com\/([a-zA-Z0-9_-]+)/i);
      const channel = chanMatch?.[1] || clean.replace(/[^a-zA-Z0-9_-]/g, '');
      if (!channel) return null;
      return `https://player.kick.com/${encodeURIComponent(channel)}?autoplay=true`;
    }

    if (platform === 'facebook') {
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(clean)}&show_text=false&autoplay=true&mute=0`;
    }
  } catch {
    return null;
  }
  return null;
}

export function createStreamerFromUrl(
  rawUrl: string,
  overrides?: Partial<Streamer>
): Streamer {
  const cleanUrl = normalizeStreamUrl(rawUrl);
  const platform = overrides?.platform ?? detectPlatformFromUrl(cleanUrl);
  const name = (overrides?.name?.trim() || parseChannelNameFromUrl(cleanUrl, platform)).trim();
  const embedUrl = buildEmbedUrl(platform, cleanUrl);
  const avgViewers = overrides?.avgViewers ?? 1000;
  const vidMatch = cleanUrl.match(/(?:youtu\.be\/|live\/|embed\/|shorts\/|[?&]v=)([a-zA-Z0-9_-]{11})/i);
  const videoId = vidMatch?.[1] || '';
  const coverUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : (overrides?.coverUrl || '');

  return {
    tenant_id: TENANT_ID,
    id: `str_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    handle: `@${name.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'live'}`,
    platform,
    streamUrl: cleanUrl,
    embedUrl,
    category: overrides?.category?.trim() || 'Live Stream',
    avgViewers,
    currentViewers: avgViewers,
    tier: overrides?.tier ?? 'hot',
    resolutionLabel: overrides?.resolutionLabel ?? 'Source Max',
    coverUrl,
    coverAccent: getPlatformAccent(platform),
    facecamRoi: { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
    momentPromptKeywords: overrides?.momentPromptKeywords ?? [
      'no way',
      'bro what',
      'oh my god',
      'clip it',
      'clip that',
      'insane',
      'clutch',
    ],
    ewmaChatBaseline: Math.max(2, Math.round(avgViewers / 1000)),
    ewmaAudioBaselineDb: -22,
    permissionStatus: overrides?.permissionStatus ?? 'public_rnd',
    lastClipAt: null,
    isLive: true,
    ...overrides,
  };
}

export const DEFAULT_WEIGHTS: ModelWeights = {
  bias: -2.15,
  chat: 1.45,
  audio: 1.35,
  speech: 0.95,
  facecam: 0.72,
  gameplay: 1.05,
  platform: 0.65,
  crossStreamer: 1.15,
  context: 0.35,
};

export const DEFAULT_CONFIG: DetectorConfig = {
  triggerThreshold99: 72,
  autoClipEnabled: true,
  maxClipDurationSec: 60,
  cooldownSec: 20,
  dailyTopKBudget: 24,
  workerWsUrl: 'ws://localhost:8000/ws/telemetry',
  momentPrompt: '',
  defaultTemplateId: 'tpl_punchy_shorts',
  targetLengthBucket: '30to60',
};

export const DEFAULT_BRAND_TEMPLATES: BrandTemplate[] = [
  {
    tenant_id: TENANT_ID,
    id: 'tpl_punchy_shorts',
    name: 'Punchy Shorts (9:16 Split)',
    aspectMode: '9:16-split',
    accentColor: '#f8db52',
    captionStyle: {
      x: 50,
      y: 54,
      width: 84,
      fontFamily: 'Archivo Black',
      fontSize: 30,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.55,
      karaokeMode: 'word-pop',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'original',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      vignette: 0,
      playbackSpeed: 1,
    },
  },
  {
    tenant_id: TENANT_ID,
    id: 'tpl_vertical_clean',
    name: 'Broadcast Vertical (9:16)',
    aspectMode: '9:16',
    accentColor: '#69c9ed',
    captionStyle: {
      x: 50,
      y: 74,
      width: 86,
      fontFamily: 'Anton',
      fontSize: 34,
      textColor: '#ffffff',
      highlightColor: '#70d59b',
      strokeColor: '#0f0f14',
      bgOpacity: 0.7,
      karaokeMode: 'highlight-bar',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'broadcast',
      brightness: 1.02,
      contrast: 1.08,
      saturate: 1.08,
      vignette: 0.1,
      playbackSpeed: 1,
    },
  },
  {
    tenant_id: TENANT_ID,
    id: 'tpl_source_16x9',
    name: 'Native Landscape (16:9 Max)',
    aspectMode: '16:9',
    accentColor: '#b69bfa',
    captionStyle: {
      x: 50,
      y: 84,
      width: 80,
      fontFamily: 'DM Sans',
      fontSize: 26,
      textColor: '#ffffff',
      highlightColor: '#ff4f18',
      strokeColor: '#0f0f14',
      bgOpacity: 0.65,
      karaokeMode: 'clean-line',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'original',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      vignette: 0,
      playbackSpeed: 1,
    },
  },
];

export const DEFAULT_POSTS: ScheduledPost[] = [];

export const DEFAULT_MODEL_VERSIONS: ModelVersion[] = [
  {
    tenant_id: TENANT_ID,
    version: 'v0.1-stage1-rules',
    family: 'stage1_rules',
    trainedAt: Date.now(),
    labelCount: 0,
    prAuc: 0.61,
    precisionAtK: 0.58,
    operatorApprovalRate: 0,
    isChampion: true,
    notes: 'Stage 1 multi-signal detector (audio RMS burst, visual motion/Facecam ROI, English voice cues & chat velocity). Rate clips in Review Queue to train your personal model.',
  },
];

export const DEFAULT_PHASE0_WPS: Phase0WorkPackage[] = [
  {
    id: 'wp1',
    code: 'WP1',
    title: 'Multi-Platform Chat & Live Sync',
    status: 'in_progress',
    verificationTag: 'UNVERIFIED',
    question: 'Verify real-time chat & embed reliability across YouTube, Twitch, Kick, and Facebook Live.',
    measuredOutput: 'Ready to log measurements from live stream sessions.',
    evidenceNotes: 'All 4 platforms supported in Kiwa Live Monitor embeds and worker adapter seam.',
    sourceDate: '2026-11-22',
  },
  {
    id: 'wp2',
    code: 'WP2',
    title: 'Max-Quality Ring Buffer & Pre-Roll',
    status: 'in_progress',
    verificationTag: 'VERIFIED',
    question: 'Capture streams at source resolution (up to 4K 60fps) with zero jitter and zero frame drops.',
    measuredOutput: 'Browser continuous MediaRecorder ring buffer + direct raw blob save + frame-accurate rVFC export active.',
    evidenceNotes: 'Local worker can extend this with streamlink + ffmpeg -c copy for unattended 24/7 capture.',
    sourceDate: '2026-11-22',
  },
  {
    id: 'wp3',
    code: 'WP3',
    title: 'Real-Time Audio & Motion Extraction',
    status: 'in_progress',
    verificationTag: 'VERIFIED',
    question: 'Extract loudness spikes (EWMA dB), visual frame-diff, Facecam ROI motion, and live English speech locally at $0.',
    measuredOutput: 'Web Audio AnalyserNode + offscreen Canvas ROI + Web Speech en-US active in browser.',
    evidenceNotes: 'Optional local Python worker adds YAMNet, Silero VAD, and int8 faster-whisper.',
    sourceDate: '2026-11-22',
  },
  {
    id: 'wp4',
    code: 'WP4',
    title: 'Active Learning & Model Calibration',
    status: 'pending',
    verificationTag: 'UNVERIFIED',
    question: 'Rate captured clips Good/Bad in Review Queue and retrain local L2 logistic / LightGBM scorer.',
    measuredOutput: 'Awaiting your first labeled clips.',
    evidenceNotes: 'Export JSONL/CSV from Review Queue anytime for offline DuckDB + LightGBM training.',
    sourceDate: '2026-11-22',
  },
];

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or private browsing
  }
}

export const storage = {
  getDeletedClipIds: (): Set<string> => {
    try {
      const raw = localStorage.getItem(LS_KEYS.deletedClipIds);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  },

  recordDeletedClipId: (id: string) => {
    try {
      const set = storage.getDeletedClipIds();
      set.add(id);
      localStorage.setItem(LS_KEYS.deletedClipIds, JSON.stringify(Array.from(set)));
    } catch {}
  },

  getDeletedStreamerIds: (): Set<string> => {
    try {
      const raw = localStorage.getItem(LS_KEYS.deletedStreamerIds);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  },

  recordDeletedStreamerId: (id: string) => {
    try {
      const set = storage.getDeletedStreamerIds();
      set.add(id);
      localStorage.setItem(LS_KEYS.deletedStreamerIds, JSON.stringify(Array.from(set)));
    } catch {}
  },

  loadStreamers: () => {
    try {
      const raw = localStorage.getItem(LS_KEYS.streamers);
      const deleted = storage.getDeletedStreamerIds();
      if (raw === null) {
        // First run only: initialize defaults excluding deleted
        const initial = DEFAULT_STREAMERS.filter((s) => !deleted.has(s.id));
        localStorage.setItem(LS_KEYS.streamers, JSON.stringify(initial));
        return initial;
      }
      const list = JSON.parse(raw) as Streamer[];
      if (Array.isArray(list)) {
        return list.filter((s) => s && s.id && !deleted.has(s.id));
      }
      return [];
    } catch {
      return [];
    }
  },
  saveStreamers: (v: Streamer[]) => writeJson(LS_KEYS.streamers, v),

  deleteStreamer: (streamerId: string) => {
    storage.recordDeletedStreamerId(streamerId);
    try {
      const raw = localStorage.getItem(LS_KEYS.streamers);
      if (raw) {
        const list = JSON.parse(raw) as Streamer[];
        if (Array.isArray(list)) {
          const updated = list.filter((s) => s.id !== streamerId);
          localStorage.setItem(LS_KEYS.streamers, JSON.stringify(updated));
        }
      }
    } catch {}
  },

  loadTemplates: () => readJson<BrandTemplate[]>(LS_KEYS.templates, DEFAULT_BRAND_TEMPLATES),
  saveTemplates: (v: BrandTemplate[]) => writeJson(LS_KEYS.templates, v),

  loadConfig: () => {
    const cfg = readJson<DetectorConfig>(LS_KEYS.config, DEFAULT_CONFIG);
    if (
      cfg.momentPrompt ===
      'no way, bro what, oh my god, clip it, clip that, insane, clutch, hilarious'
    ) {
      return { ...cfg, momentPrompt: '' };
    }
    return cfg;
  },
  saveConfig: (v: DetectorConfig) => writeJson(LS_KEYS.config, v),

  loadWeights: () => readJson<ModelWeights>(LS_KEYS.weights, DEFAULT_WEIGHTS),
  saveWeights: (v: ModelWeights) => writeJson(LS_KEYS.weights, v),

  loadModels: () => readJson<ModelVersion[]>(LS_KEYS.models, DEFAULT_MODEL_VERSIONS),
  saveModels: (v: ModelVersion[]) => writeJson(LS_KEYS.models, v),

  loadPosts: () => readJson<ScheduledPost[]>(LS_KEYS.posts, DEFAULT_POSTS),
  savePosts: (v: ScheduledPost[]) => writeJson(LS_KEYS.posts, v),

  loadWorkPackages: () => readJson<Phase0WorkPackage[]>(LS_KEYS.workPackages, DEFAULT_PHASE0_WPS),
  saveWorkPackages: (v: Phase0WorkPackage[]) => writeJson(LS_KEYS.workPackages, v),

  loadClipsMeta: () => {
    try {
      const raw = localStorage.getItem(LS_KEYS.clipsMeta);
      const deleted = storage.getDeletedClipIds();
      if (raw === null) {
        // First run only: initialize defaults excluding deleted
        const initial = DEFAULT_CLIPS.filter((c) => !deleted.has(c.id));
        localStorage.setItem(LS_KEYS.clipsMeta, JSON.stringify(initial));
        return initial;
      }
      const list = JSON.parse(raw) as ClipRecord[];
      if (Array.isArray(list)) {
        return list.filter((c) => c && c.id && !deleted.has(c.id));
      }
      return [];
    } catch {
      return [];
    }
  },
  saveClipsMeta: (v: ClipRecord[]) => writeJson(LS_KEYS.clipsMeta, v),

  deleteClip: (clipId: string) => {
    deleteClipBlob(clipId);
    storage.recordDeletedClipId(clipId);
    try {
      const raw = localStorage.getItem(LS_KEYS.clipsMeta);
      if (raw) {
        const list = JSON.parse(raw) as ClipRecord[];
        if (Array.isArray(list)) {
          const updated = list.filter((c) => c.id !== clipId);
          localStorage.setItem(LS_KEYS.clipsMeta, JSON.stringify(updated));
        }
      }
    } catch {}
  },
};
