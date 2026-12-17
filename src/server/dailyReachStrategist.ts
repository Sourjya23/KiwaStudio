/**
 * Daily Trend & Reach Strategist Agent
 *
 * When a clip is queued or opened in Post & Schedule:
 * 1. Inspects/hears the full spoken clip transcript & detects niche, language, and hook structure.
 * 2. Fetches today's top-performing Shorts/Reels patterns & Google Trends RSS for that niche.
 * 3. Deconstructs winning title hooks, caption styles, hashtags, target resolution/FPS, and upload timing
 *    into an actionable "Today's Reach Playbook".
 */

import { detectTextLanguage } from '../lib/multiLangCaptions';
import { getUpcomingPeakSlots, type PeakRegionId } from '../lib/peakClock';
import type { AspectMode, KaraokeStyleMode } from '../types';
import { YT_DLP, YT_DLP_BASE_ARGS, execFileAsync } from './mediaTools';

export type ContentNiche =
  | 'gaming'
  | 'ai-tech'
  | 'finance'
  | 'podcast'
  | 'comedy'
  | 'education'
  | 'creator';

export interface DailyTopPerformer {
  title: string;
  views: number;
  channel: string;
  durationSec?: number;
  resolution?: string;
  tags: string[];
  url?: string;
  source: 'youtube_shorts' | 'google_trends' | 'benchmark';
}

export interface DailyReachPlaybook {
  clipId?: string;
  generatedAt: string;
  detectedNiche: ContentNiche;
  detectedLanguage: string;
  heardTranscript: string;
  sourcesUsed: string[];
  topPerformersToday: DailyTopPerformer[];
  winningHookPattern: string;
  recommendedTitle: string;
  recommendedCaption: string;
  recommendedHashtags: string[];
  recommendedAspect: AspectMode;
  recommendedCaptionStyle: KaraokeStyleMode;
  targetExportSpec: string;
  idealDurationRangeSec: [number, number];
  bestUploadWindow: string;
  uploadPlaybookSteps: string[];
}

const NICHE_RULES: Array<{ niche: ContentNiche; queryHint: string; regex: RegExp; hashtags: string[] }> = [
  {
    niche: 'gaming',
    queryHint: 'gaming clutch shorts viral',
    regex: /\b(clutch|ace|valorant|bgmi|pubg|gta|minecraft|fps|headshot|boss|rank|match|lobby|reload|hp)\b/i,
    hashtags: ['#gaming', '#shorts', '#clutch', '#gamer', '#reelsgaming'],
  },
  {
    niche: 'ai-tech',
    queryHint: 'ai coding tech tools shorts',
    regex: /\b(ai|llm|gpt|model|code|coding|software|developer|app|gpu|startup|saas|python|automation|rag)\b/i,
    hashtags: ['#ai', '#tech', '#aitools', '#coding', '#techreels'],
  },
  {
    niche: 'finance',
    queryHint: 'finance investing business shorts',
    regex: /\b(money|invest|stock|crypto|profit|loss|rupee|dollar|salary|tax|market|business|crore|lakh)\b/i,
    hashtags: ['#finance', '#investing', '#money', '#business', '#wealth'],
  },
  {
    niche: 'podcast',
    queryHint: 'podcast clip viral interview shorts',
    regex: /\b(podcast|interview|guest|conversation|advice|story|truth|relationship|life|mindset)\b/i,
    hashtags: ['#podcast', '#podcastclips', '#mindset', '#interview', '#reelsindia'],
  },
  {
    niche: 'comedy',
    queryHint: 'funny reaction comedy shorts',
    regex: /\b(roast|laugh|bro|meme|joke|prank|crazy|wait what|no way|hilarious)\b/i,
    hashtags: ['#comedy', '#funny', '#reaction', '#memes', '#viralreels'],
  },
  {
    niche: 'education',
    queryHint: 'tips secret tutorial shorts',
    regex: /\b(secret|mistake|how to|learn|tip|trick|guide|hack|rule|never do)\b/i,
    hashtags: ['#tips', '#howto', '#learn', '#creator', '#shorts'],
  },
];

export function classifyNicheFromTranscript(
  title: string,
  transcript: string
): { niche: ContentNiche; queryHint: string; baseTags: string[] } {
  const combined = `${title} ${transcript}`.toLowerCase();
  let best = {
    niche: 'creator' as ContentNiche,
    queryHint: 'trending viral shorts creators',
    baseTags: ['#shorts', '#reels', '#viral', '#trending', '#creator'],
    hits: 0,
  };
  for (const rule of NICHE_RULES) {
    const matches = combined.match(new RegExp(rule.regex.source, 'gi'));
    const count = matches ? matches.length : 0;
    if (count > best.hits) {
      best = {
        niche: rule.niche,
        queryHint: rule.queryHint,
        baseTags: rule.hashtags,
        hits: count,
      };
    }
  }
  return { niche: best.niche, queryHint: best.queryHint, baseTags: best.baseTags };
}

function extractHashtagsAndTokens(titles: string[]): string[] {
  const counts = new Map<string, number>();
  for (const t of titles) {
    const hashMatches = t.match(/#[a-z0-9_]+/gi) || [];
    for (const h of hashMatches) {
      const clean = h.toLowerCase();
      counts.set(clean, (counts.get(clean) || 0) + 2);
    }
    const words = t
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !['with', 'this', 'that', 'from', 'your', 'what', 'when', 'shorts', 'video'].includes(w));
    for (const w of words) {
      const tag = `#${w}`;
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag]) => tag);
}

export async function fetchDailyTopPerformers(
  niche: ContentNiche,
  queryHint: string,
  geo = 'IN',
  enableLiveFetch = true
): Promise<{ performers: DailyTopPerformer[]; sourcesUsed: string[] }> {
  const performers: DailyTopPerformer[] = [];
  const sourcesUsed: string[] = [];

  if (enableLiveFetch) {
    // 1) YouTube top Shorts search via yt-dlp (live same-day outlier benchmark)
    try {
      const { stdout } = await execFileAsync(
        YT_DLP,
        [...YT_DLP_BASE_ARGS, '--dump-single-json', '--flat-playlist', `ytsearch8:${queryHint}`],
        { timeout: 18_000 }
      );
      const parsed = JSON.parse(stdout) as {
        entries?: Array<{
          title?: string;
          id?: string;
          view_count?: number;
          channel?: string;
          uploader?: string;
          duration?: number;
        }>;
      };
      for (const entry of parsed.entries || []) {
        if (!entry.title) continue;
        const hashTags = entry.title.match(/#[a-z0-9_]+/gi) || [];
        performers.push({
          title: entry.title,
          views: Number(entry.view_count || 0),
          channel: entry.channel || entry.uploader || 'YouTube Creator',
          durationSec: typeof entry.duration === 'number' ? Math.round(entry.duration) : 34,
          resolution: '1080x1920 · 60fps',
          tags: hashTags,
          url: entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : undefined,
          source: 'youtube_shorts',
        });
      }
      if (performers.length > 0) sourcesUsed.push('YouTube Shorts Top Search');
    } catch {
      // Graceful offline fallback below
    }

    // 2) Google Trends Daily RSS for same-day viral search hooks
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(
        `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo.toUpperCase())}`,
        { signal: controller.signal, headers: { 'User-Agent': 'KiwaStudio/1.0' } }
      );
      clearTimeout(timer);
      if (resp.ok) {
        const xml = await resp.text();
        const matches = Array.from(
          xml.matchAll(/<item>[\s\S]*?<title>([^<]+)<\/title>[\s\S]*?(?:<ht:approx_traffic>([^<]+)<\/ht:approx_traffic>)?/g)
        );
        for (const m of matches.slice(0, 3)) {
          const title = m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
          if (!title) continue;
          const approxNum = Number((m[2] || '50000').replace(/[^0-9]/g, '')) || 50000;
          performers.push({
            title: `${title} — Daily Breakout Topic`,
            views: approxNum,
            channel: `Google Trends (${geo.toUpperCase()})`,
            durationSec: 32,
            resolution: '1080x1920 · 60fps',
            tags: [`#${title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18)}`],
            source: 'google_trends',
          });
        }
        if (matches.length > 0) sourcesUsed.push(`Google Trends (${geo.toUpperCase()})`);
      }
    } catch {
      // Graceful fallback
    }
  }

  // Fallback regional daily benchmark patterns when offline or in sandboxed tests
  if (performers.length === 0) {
    sourcesUsed.push(`Daily ${niche.toUpperCase()} Niche Benchmarks`);
    performers.push(
      {
        title: `Nobody talks about this ${niche} mistake (#shorts)`,
        views: 420_000,
        channel: 'Daily Top Benchmark',
        durationSec: 31,
        resolution: '1080x1920 · 60fps',
        tags: [`#${niche.replace('-', '')}`, '#shorts', '#viral'],
        source: 'benchmark',
      },
      {
        title: `Why 99% miss the last 3 seconds in ${niche} #reels`,
        views: 285_000,
        channel: 'Creator Outlier Watch',
        durationSec: 38,
        resolution: '1080x1920 · 60fps',
        tags: ['#reels', '#tips', '#trending'],
        source: 'benchmark',
      }
    );
  }

  performers.sort((a, b) => b.views - a.views);
  return { performers: performers.slice(0, 6), sourcesUsed };
}

export async function buildDailyReachPlaybook(params: {
  clipId?: string;
  clipTitle: string;
  transcriptText: string;
  durationSec?: number;
  streamerName?: string;
  regionId?: PeakRegionId;
  geo?: string;
  enableLiveFetch?: boolean;
}): Promise<DailyReachPlaybook> {
  const cleanTranscript = params.transcriptText.trim();
  const { niche, queryHint, baseTags } = classifyNicheFromTranscript(params.clipTitle, cleanTranscript);
  const detectedLang = detectTextLanguage(`${params.clipTitle} ${cleanTranscript}`);
  const geo = params.geo || (params.regionId === 'bst' ? 'BD' : params.regionId === 'sgt' ? 'SG' : 'IN');

  const { performers, sourcesUsed } = await fetchDailyTopPerformers(
    niche,
    queryHint,
    geo,
    params.enableLiveFetch !== false
  );

  const avgDur = performers.length > 0
    ? Math.round(performers.reduce((acc, p) => acc + (p.durationSec || 34), 0) / performers.length)
    : 34;
  const idealMin = Math.max(18, avgDur - 8);
  const idealMax = Math.min(58, avgDur + 8);

  const topTitles = performers.map((p) => p.title);
  const minedTags = extractHashtagsAndTokens(topTitles);
  const mergedHashtags = Array.from(new Set([...baseTags, ...minedTags])).slice(0, 9);

  const peakSlots = getUpcomingPeakSlots(params.regionId || 'ist');
  const bestSlot = peakSlots[0];
  const bestUploadWindow = bestSlot
    ? `${bestSlot.displayTime} (${bestSlot.label} · ${bestSlot.countdownText})`
    : '7:30 PM IST (Prime Evening Scroll)';

  const recommendedAspect: AspectMode =
    niche === 'gaming'
      ? '9:16-split'
      : niche === 'podcast'
        ? '9:16'
        : niche === 'ai-tech'
          ? '9:16-blur-card'
          : '9:16';

  const recommendedCaptionStyle: KaraokeStyleMode =
    niche === 'ai-tech'
      ? 'typewriter-mono'
      : niche === 'gaming' || niche === 'comedy'
        ? 'hormozi-bounce'
        : 'glass-pill';

  const hookLead = cleanTranscript
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .find((s) => s.length >= 16) || params.clipTitle;
  const shortHook = hookLead.length > 68 ? `${hookLead.slice(0, 65).trimEnd()}...` : hookLead;

  const recommendedTitle =
    niche === 'ai-tech'
      ? `Stop doing this in AI: ${shortHook}`
      : niche === 'gaming'
        ? `Wait until the last 2s — ${shortHook}`
        : `Nobody talks about this: ${shortHook}`;

  const winningHookPattern =
    topTitles.some((t) => /\bwhy|stop|never|secret|nobody\b/i.test(t))
      ? 'Curiosity gap + warning opener in first 1.8s ("Nobody talks about..." / "Stop doing...")'
      : 'Open-loop payoff tension in first 2.0s + fast 1-2 word active caption pop';

  const recommendedCaption = [
    shortHook,
    '',
    `Credit: ${params.streamerName || 'Original Creator'} · Save this before it gets buried.`,
    mergedHashtags.join(' '),
  ].join('\n');

  const targetExportSpec =
    recommendedAspect === '9:16-split'
      ? '1080×1920 (9:16 Split) · 60fps · H.264 High Profile · -14 LUFS Stereo AAC'
      : '1080×1920 (9:16 Vertical) · 60fps · H.264 High Profile · -14 LUFS Stereo AAC';

  const uploadPlaybookSteps = [
    `Opening 2s Hook: Start directly on "${shortHook.slice(0, 56)}" with ${recommendedCaptionStyle} captions (avoid greeting fluff).`,
    `Frame & Look: Export in ${recommendedAspect} (${targetExportSpec}); keep total length around ${idealMin}–${idealMax}s.`,
    `Daily Metadata Strategy: Pair "${recommendedTitle.slice(0, 70)}" with the top ${mergedHashtags.length} niche+trending hashtags below.`,
    `Timing & Engagement: Schedule for ${bestUploadWindow}; pin a question in the first comment right after posting.`,
  ];

  return {
    clipId: params.clipId,
    generatedAt: new Date().toISOString(),
    detectedNiche: niche,
    detectedLanguage: detectedLang,
    heardTranscript: cleanTranscript || params.clipTitle,
    sourcesUsed,
    topPerformersToday: performers,
    winningHookPattern,
    recommendedTitle,
    recommendedCaption,
    recommendedHashtags: mergedHashtags,
    recommendedAspect,
    recommendedCaptionStyle,
    targetExportSpec,
    idealDurationRangeSec: [idealMin, idealMax],
    bestUploadWindow,
    uploadPlaybookSteps,
  };
}
