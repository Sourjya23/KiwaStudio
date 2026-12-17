/**
 * Independent Chat Replay Acquisition & Burst Analysis (MIT-inspired: guleriaakshit/clipper,
 * TwitchDownloader, chat-downloader-fork, kickdownloader).
 *
 * Acquires timestamped chat replay messages for YouTube (`yt-dlp live_chat`), Twitch VODs
 * (GQL `VideoCommentsByOffsetOrCursor` parallel range chunks), and Kick VODs (best-effort),
 * then computes 5s binned velocity with -10s lag compensation, 10-min rolling median + MAD,
 * 5 reaction categories, and unique-token diversity.
 *
 * Gracefully degrades to `[]` if chat is unavailable or blocked — never crashes discovery.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Platform } from '../types';
import { PYTHON3, YT_DLP, YT_DLP_BASE_ARGS, execFileAsync } from './mediaTools';

export interface ChatReplayMessage {
  tSec: number;
  user: string;
  text: string;
}

export interface ChatBinMetric {
  binIndex: number;
  startSec: number;
  count: number;
  smoothed: number;
  multiple: number;
  zScore: number;
  reactionShare: number;
  uniqueRatio: number;
  excitement: number; // 0..1 (lag-compensated)
  isSpike: boolean;
  dominantReaction?: 'laugh' | 'hype' | 'shock' | 'clip' | 'sad';
}

export interface ChatReplayAnalysis {
  available: boolean;
  source: 'youtube-live-chat' | 'twitch-gql' | 'kick-api' | 'none';
  messageCount: number;
  uniqueUsers: number;
  bins: ChatBinMetric[];
  warnings: string[];
}

export const CHAT_BIN_SEC = 5.0;
const CHAT_LAG_BINS = 2; // 10s viewer reaction lag compensation
const ROLLING_WINDOW_BINS = 120; // 10 minutes (120 * 5s)

const REACTION_PATTERNS: Record<'laugh' | 'hype' | 'shock' | 'clip' | 'sad', RegExp> = {
  laugh: /\b(lulw?|kekw?|omegalul|lmao+|lmfao|rofl|haha+\w*|xd+|icant|lol+)\b|[💀😂🤣]/i,
  hype: /\b(pog\w*|poggers|w+|lets\s*go+|hype|goat|insane|clean|cracked|ez|gg)\b|!{2,}|🔥/i,
  shock: /\b(wtf|what+|omg|no\s*way|holy|monkas|wait+|bro+|huh+|nah+)\b|\?{2,}|[😱😳]/i,
  clip: /\b(clip|clip\s*it|clipped|clippers?)\b/i,
  sad: /\b(f+|rip|sadge|pain|noo+|l+)\b|[😭😢]/i,
};

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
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

function parseTwitchVodId(url: string): string | null {
  const m = url.match(/twitch\.tv\/videos\/(\d+)/i);
  return m?.[1] ?? null;
}

function parseKickVodId(url: string): string | null {
  const m = url.match(/kick\.com\/[^/]+\/videos\/([0-9a-f-]+)/i);
  return m?.[1] ?? null;
}

async function fetchYoutubeLiveChat(url: string): Promise<ChatReplayMessage[]> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-ytchat-'));
  try {
    const outTpl = path.join(tmpDir, 'yt_chat');
    await execFileAsync(
      YT_DLP,
      [
        ...YT_DLP_BASE_ARGS,
        '--skip-download',
        '--write-subs',
        '--sub-langs',
        'live_chat',
        '--no-playlist',
        '-o',
        outTpl,
        url,
      ],
      { timeout: 35_000, maxBuffer: 16 * 1024 * 1024 }
    );

    const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.live_chat.json'));
    if (files.length === 0) return [];

    const raw = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8');
    const msgs: ChatReplayMessage[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const action = obj?.replayChatItemAction;
        const offsetMsec = Number(action?.videoOffsetTimeMsec);
        if (!Number.isFinite(offsetMsec) || offsetMsec < 0) continue;

        const innerActions = Array.isArray(action?.actions) ? action.actions : [];
        for (const inner of innerActions) {
          const item = inner?.addChatItemAction?.item;
          const renderer = item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
          if (!renderer) continue;

          const user = String(renderer?.authorName?.simpleText || 'viewer');
          const runs = Array.isArray(renderer?.message?.runs) ? renderer.message.runs : [];
          const text = runs
            .map((r: { text?: string; emoji?: { shortcuts?: string[]; emojiId?: string } }) =>
              r.text ?? r.emoji?.shortcuts?.[0] ?? r.emoji?.emojiId ?? ''
            )
            .join('')
            .trim();
          if (text) {
            msgs.push({ tSec: offsetMsec / 1000, user, text });
          }
        }
      } catch {
        // Ignore malformed NDJSON lines
      }
    }
    return msgs.sort((a, b) => a.tSec - b.tSec);
  } catch {
    return [];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function fetchTwitchVodChat(vodId: string, durationSec: number): Promise<ChatReplayMessage[]> {
  const endpoint = 'https://gql.twitch.tv/gql';
  const clientId = 'kd1unb4b3q4t58fwlpcbzcbnm76a8fp';
  const sha256Hash = 'b70a3591ff0f4e0313d126c6a1502d79a1c02baebb288227c582044aa76adf6a';
  const workers = 4;
  const totalDur = Math.max(60, durationSec || 3600);
  const chunkSpan = totalDur / workers;
  const seenIds = new Set<string>();
  const allMsgs: ChatReplayMessage[] = [];

  const fetchSlice = async (startOffset: number, endOffset: number) => {
    let cursor: string | undefined;
    let offset = Math.floor(startOffset);
    let pages = 0;
    const maxPagesPerSlice = 60; // Cap per slice to keep discovery fast on massive VODs

    while (pages < maxPagesPerSlice) {
      pages += 1;
      const variables = cursor
        ? { videoID: vodId, cursor }
        : { videoID: vodId, contentOffsetSeconds: offset };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Client-ID': clientId,
          'Content-Type': 'text/plain;charset=UTF-8',
        },
        body: JSON.stringify({
          operationName: 'VideoCommentsByOffsetOrCursor',
          variables,
          extensions: { persistedQuery: { version: 1, sha256Hash } },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) break;

      const json = (await res.json()) as {
        data?: {
          video?: {
            comments?: {
              edges?: Array<{
                cursor?: string;
                node?: {
                  id?: string;
                  contentOffsetSeconds?: number;
                  commenter?: { displayName?: string; login?: string } | null;
                  message?: { fragments?: Array<{ text?: string }> };
                };
              }>;
              pageInfo?: { hasNextPage?: boolean };
            };
          };
        };
      };

      const comments = json?.data?.video?.comments;
      const edges = comments?.edges ?? [];
      if (edges.length === 0) break;

      let lastOffset = offset;
      for (const edge of edges) {
        const node = edge.node;
        if (!node?.id || seenIds.has(node.id)) continue;
        const tSec = Number(node.contentOffsetSeconds ?? -1);
        if (tSec < 0 || tSec > endOffset + 2) continue;
        seenIds.add(node.id);
        lastOffset = Math.max(lastOffset, tSec);

        const text = (node.message?.fragments ?? []).map((f) => f.text ?? '').join('').trim();
        if (text) {
          allMsgs.push({
            tSec,
            user: node.commenter?.displayName || node.commenter?.login || 'viewer',
            text,
          });
        }
      }

      if (!comments?.pageInfo?.hasNextPage || lastOffset >= endOffset) break;
      const nextCursor = edges[edges.length - 1]?.cursor;
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
  };

  await Promise.allSettled(
    Array.from({ length: workers }, (_, i) => fetchSlice(i * chunkSpan, (i + 1) * chunkSpan))
  );
  return allMsgs.sort((a, b) => a.tSec - b.tSec);
}

async function fetchKickVodChat(vodId: string): Promise<ChatReplayMessage[]> {
  // Best-effort via Python curl_cffi if installed to bypass Cloudflare TLS checks
  const pyCode = `
import json, sys
try:
    from curl_cffi import requests
    s = requests.Session(impersonate="chrome")
    v = s.get(f"https://kick.com/api/v1/video/${vodId}", timeout=10).json()
    ls = v.get("livestream") or {}
    ch_id = ls.get("channel_id") or (ls.get("channel") or {}).get("id")
    start_iso = ls.get("start_time")
    if not ch_id or not start_iso:
        print("[]")
        sys.exit(0)
    from datetime import datetime, timezone, timedelta
    t0 = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
    dur = float(ls.get("duration") or 0) / 1000.0
    end = t0 + timedelta(seconds=max(dur, 3600))
    cur = t0
    seen = set()
    out = []
    for _ in range(40):
        if cur > end: break
        iso = cur.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{cur.microsecond // 1000:03d}Z"
        r = s.get(f"https://kick.com/api/v2/chat/{ch_id}?start_time={iso}", timeout=10)
        if r.status_code != 200: break
        msgs = (r.json().get("data") or {}).get("messages") or []
        if not msgs:
            cur += timedelta(seconds=15)
            continue
        batch_last = cur
        for m in msgs:
            mid = m.get("id")
            if mid in seen: continue
            seen.add(mid)
            ca = m.get("created_at")
            if not ca: continue
            dt = datetime.fromisoformat(ca.replace("Z", "+00:00"))
            if dt > batch_last: batch_last = dt
            off = (dt - t0).total_seconds()
            if off >= 0:
                out.append({"tSec": round(off, 2), "user": ((m.get("sender") or {}).get("username") or "viewer"), "text": m.get("content") or ""})
        cur = batch_last if batch_last > cur else cur + timedelta(seconds=10)
    print(json.dumps(out))
except Exception:
    print("[]")
`;
  try {
    const { stdout } = await execFileAsync(PYTHON3, ['-c', pyCode], {
      timeout: 25_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim() || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Pure computational analyzer: bins chat messages into 5s buckets, shifts -10s for lag,
 * computes 10-min rolling median + MAD z-score, reaction categories, and unique-token ratio.
 */
export function analyzeChatMessages(
  messages: ChatReplayMessage[],
  durationSec: number,
  source: ChatReplayAnalysis['source'] = 'youtube-live-chat'
): ChatReplayAnalysis {
  if (messages.length < 15 || durationSec <= 0) {
    return {
      available: false,
      source: 'none',
      messageCount: messages.length,
      uniqueUsers: new Set(messages.map((m) => m.user)).size,
      bins: [],
      warnings: messages.length > 0 ? ['Insufficient chat messages (<15) for reliable spike detection.'] : [],
    };
  }

  const maxT = Math.max(durationSec, messages[messages.length - 1].tSec + CHAT_BIN_SEC);
  const n = Math.max(1, Math.ceil(maxT / CHAT_BIN_SEC));
  const counts = new Array<number>(n).fill(0);
  const binMsgs: ChatReplayMessage[][] = Array.from({ length: n }, () => []);
  const uniqueUsers = new Set<string>();

  for (const m of messages) {
    if (m.tSec < 0) continue;
    const idx = Math.min(n - 1, Math.floor(m.tSec / CHAT_BIN_SEC));
    counts[idx] += 1;
    binMsgs[idx].push(m);
    uniqueUsers.add(m.user);
  }

  // 15s (3-bin) centered moving average
  const smooth = counts.map((_, i) => {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(n - 1, i + 1);
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += counts[j];
    return sum / (hi - lo + 1);
  });

  const avgCount = Math.max(0.15, counts.reduce((a, b) => a + b, 0) / n);
  const base = rollingMedian(smooth, ROLLING_WINDOW_BINS);
  const absDev = smooth.map((v, i) => Math.abs(v - base[i]));
  const mad = rollingMedian(absDev, ROLLING_WINDOW_BINS).map((d) => d * 1.4826 + 0.5);

  const tokenArrays = binMsgs.map((arr) => {
    const toks = new Set<string>();
    for (const m of arr) {
      const words = m.text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
      for (const w of words) {
        if (w.length > 1 || w === 'w' || w === 'l' || w === 'f') toks.add(w);
      }
    }
    return toks.size;
  });
  const avgUnique = Math.max(0.5, tokenArrays.reduce((a, b) => a + b, 0) / n);

  const rawBins: ChatBinMetric[] = smooth.map((sm, i) => {
    const multiple = sm / avgCount;
    const zScore = (sm - base[i]) / mad[i];
    const uniqueRatio = tokenArrays[i] / avgUnique;

    const rxCounts: Record<'laugh' | 'hype' | 'shock' | 'clip' | 'sad', number> = {
      laugh: 0,
      hype: 0,
      shock: 0,
      clip: 0,
      sad: 0,
    };
    let rxHits = 0;
    for (const m of binMsgs[i]) {
      for (const [k, rx] of Object.entries(REACTION_PATTERNS) as Array<
        [keyof typeof REACTION_PATTERNS, RegExp]
      >) {
        if (rx.test(m.text)) {
          rxCounts[k] += 1;
          rxHits += 1;
        }
      }
    }
    const reactionShare = binMsgs[i].length > 0 ? Math.min(1, rxHits / binMsgs[i].length) : 0;
    const topRx = (Object.entries(rxCounts) as Array<[keyof typeof rxCounts, number]>).sort(
      (a, b) => b[1] - a[1]
    )[0];

    const excitement = Math.min(
      1,
      Math.max(
        0,
        0.55 * Math.min(1, Math.max(0, (multiple - 1) / 5)) +
          0.25 * Math.min(1, Math.max(0, zScore / 8)) +
          0.2 * Math.min(1, reactionShare / 0.4)
      )
    );

    return {
      binIndex: i,
      startSec: i * CHAT_BIN_SEC,
      count: counts[i],
      smoothed: Number(sm.toFixed(2)),
      multiple: Number(multiple.toFixed(2)),
      zScore: Number(zScore.toFixed(2)),
      reactionShare: Number(reactionShare.toFixed(2)),
      uniqueRatio: Number(uniqueRatio.toFixed(2)),
      excitement: Number(excitement.toFixed(3)),
      isSpike: multiple >= 2.0 && counts[i] >= 3,
      dominantReaction: topRx && topRx[1] > 0 ? topRx[0] : undefined,
    };
  });

  // Shift chat reaction earlier by CHAT_LAG_BINS (10s) so it aligns with causal stream event
  const shiftedBins = rawBins.map((b, i) => {
    const src = rawBins[Math.min(n - 1, i + CHAT_LAG_BINS)];
    return {
      ...b,
      multiple: src.multiple,
      zScore: src.zScore,
      reactionShare: src.reactionShare,
      excitement: src.excitement,
      isSpike: src.isSpike,
      dominantReaction: src.dominantReaction,
    };
  });

  return {
    available: true,
    source,
    messageCount: messages.length,
    uniqueUsers: uniqueUsers.size,
    bins: shiftedBins,
    warnings: [],
  };
}

export interface ViewerClipBoost {
  startSec: number;
  endSec: number;
  views: number;
  title?: string;
}

/**
 * OpenShorts `twitch_signals.py` pattern: optional Helix `/helix/clips` viewer-clip boost
 * when `TWITCH_CLIENT_ID` & `TWITCH_CLIENT_SECRET` env vars are configured. Fails open (`[]`).
 */
export async function fetchTwitchViewerClips(url: string): Promise<ViewerClipBoost[]> {
  const vodId = parseTwitchVodId(url);
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!vodId || !clientId || !clientSecret) return [];

  try {
    const tokRes = await fetch(
      `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`,
      { method: 'POST', signal: AbortSignal.timeout(8_000) }
    );
    if (!tokRes.ok) return [];
    const { access_token: token } = (await tokRes.json()) as { access_token?: string };
    if (!token) return [];

    const headers = { 'Client-ID': clientId, Authorization: `Bearer ${token}` };
    const vidRes = await fetch(`https://api.twitch.tv/helix/videos?id=${vodId}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!vidRes.ok) return [];
    const vidData = (await vidRes.json()) as {
      data?: Array<{ user_id?: string; created_at?: string }>;
    };
    const vod = vidData.data?.[0];
    if (!vod?.user_id || !vod?.created_at) return [];

    const startedAt = new Date(vod.created_at).toISOString();
    const endedAt = new Date(Date.parse(vod.created_at) + 14 * 86400 * 1000).toISOString();
    const clipsRes = await fetch(
      `https://api.twitch.tv/helix/clips?broadcaster_id=${vod.user_id}&started_at=${encodeURIComponent(startedAt)}&ended_at=${encodeURIComponent(endedAt)}&first=100`,
      { headers, signal: AbortSignal.timeout(10_000) }
    );
    if (!clipsRes.ok) return [];
    const clipsData = (await clipsRes.json()) as {
      data?: Array<{
        video_id?: string;
        vod_offset?: number | null;
        duration?: number;
        view_count?: number;
        title?: string;
      }>;
    };

    const boosts: ViewerClipBoost[] = [];
    for (const c of clipsData.data ?? []) {
      if (c.video_id !== vodId || c.vod_offset === null || c.vod_offset === undefined) continue;
      const startSec = Math.max(0, Number(c.vod_offset));
      const dur = Math.max(10, Number(c.duration || 30));
      boosts.push({
        startSec,
        endSec: startSec + dur,
        views: Number(c.view_count || 1),
        title: c.title,
      });
    }
    return boosts.sort((a, b) => b.views - a.views);
  } catch {
    return [];
  }
}

export async function acquireChatReplay(
  url: string,
  platform: Platform,
  durationSec: number
): Promise<ChatReplayAnalysis> {
  if (!/^https?:\/\//i.test(url)) {
    return analyzeChatMessages([], durationSec, 'none');
  }

  if (platform === 'youtube' || /youtube\.com|youtu\.be/i.test(url)) {
    const msgs = await fetchYoutubeLiveChat(url);
    return analyzeChatMessages(msgs, durationSec, msgs.length > 0 ? 'youtube-live-chat' : 'none');
  }

  const twitchId = parseTwitchVodId(url);
  if (twitchId) {
    const msgs = await fetchTwitchVodChat(twitchId, durationSec);
    return analyzeChatMessages(msgs, durationSec, msgs.length > 0 ? 'twitch-gql' : 'none');
  }

  const kickId = parseKickVodId(url);
  if (kickId) {
    const msgs = await fetchKickVodChat(kickId);
    return analyzeChatMessages(msgs, durationSec, msgs.length > 0 ? 'kick-api' : 'none');
  }

  return analyzeChatMessages([], durationSec, 'none');
}
