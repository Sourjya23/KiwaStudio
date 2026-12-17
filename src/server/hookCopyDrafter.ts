import type { WordCue } from '../types';
import { deriveEnglishHookHeadline, sanitizeEnglishCoverText } from './opusCoverGenerator';

export type HookCardPresetStyle = 'curiosity' | 'quote' | 'contrarian';

export interface HookCardDraft {
  id: string;
  style: HookCardPresetStyle;
  badge: string;
  text: string;
  visualPreset: 'yellow-pill' | 'editorial-serif' | 'neon-gaming';
}

export interface PlatformPostBundle {
  hookOptions: HookCardDraft[];
  recommendedHookCard: string;
  instagram: {
    hookLine: string;
    caption: string;
    hashtags: string[];
  };
  youtubeShorts: {
    title: string;
    description: string;
    hashtags: string[];
  };
  facebookReels: {
    title: string;
    description: string;
    hashtags: string[];
  };
}

interface TopicProfile {
  id: string;
  pattern: RegExp;
  igTags: string[];
  shortTags: string[];
  ctaIg: string;
  ctaFb: string;
  ctaYt: string;
  curiosityHook: string;
  contrarianHook: string;
  visualPreset: HookCardDraft['visualPreset'];
}

const TOPIC_PROFILES: TopicProfile[] = [
  {
    id: 'business',
    pattern: /\b(money|rich|wealth|billion|million|invest|finance|profit|revenue|business|startup|founder|company|ceo)\b/i,
    igTags: ['#business', '#wealthmindset', '#entrepreneur', '#finance', '#startup'],
    shortTags: ['#Business', '#Startup', '#Entrepreneur'],
    ctaIg: 'Would you bet on this strategy or pass? Drop your take below 👇',
    ctaFb: 'Smart move or huge risk? Share your thoughts in the comments 👇',
    ctaYt: 'Would you try this strategy? Let us know in the comments.',
    curiosityHook: 'THE SECRET FOUNDERS MISS',
    contrarianHook: 'STOP CHASING VANITY METRICS',
    visualPreset: 'yellow-pill',
  },
  {
    id: 'ai-tech',
    pattern: /\b(ai|tech|code|software|app|model|future|robot|build|saas|developer|llm)\b/i,
    igTags: ['#tech', '#ai', '#innovation', '#futuretech', '#buildinpublic'],
    shortTags: ['#AI', '#Tech', '#Coding'],
    ctaIg: 'Game-changer or overhyped? Let me know what you think 👇',
    ctaFb: 'How fast is AI changing your daily work? Comment below 👇',
    ctaYt: 'Real breakthrough or hype? Tell us your take below.',
    curiosityHook: 'WHAT AI CHANGES NEXT',
    contrarianHook: 'WHY MOST AI PROJECTS FAIL',
    visualPreset: 'yellow-pill',
  },
  {
    id: 'gaming',
    pattern: /\b(game|gaming|clutch|stream|twitch|kick|rank|win|lose|kill|aim|fps|esports)\b/i,
    igTags: ['#gamingclips', '#streamer', '#twitchclips', '#gamer', '#clutch'],
    shortTags: ['#Gaming', '#Clutch', '#Streamer'],
    ctaIg: 'Rate that play from 1 to 10 in the comments 👇',
    ctaFb: 'Could you pull off this clutch? Tag your duo below 👇',
    ctaYt: 'Rate this moment 1-10 in the comments!',
    curiosityHook: 'WAIT FOR THE CLUTCH',
    contrarianHook: 'NO ONE SAW THAT PLAY',
    visualPreset: 'neon-gaming',
  },
  {
    id: 'fitness',
    pattern: /\b(fitness|workout|gym|health|diet|sleep|protein|muscle|training|run)\b/i,
    igTags: ['#fitness', '#healthmindset', '#workouttips', '#discipline', '#selfimprovement'],
    shortTags: ['#Fitness', '#Training', '#Health'],
    ctaIg: 'Save this for your next session — do you agree with this approach? 👇',
    ctaFb: 'Drop a 💪 if this fits your training mindset.',
    ctaYt: 'Save this tip and comment your routine below.',
    curiosityHook: 'ONE HABIT THAT CHANGES ALL',
    contrarianHook: 'STOP SKIPPING THIS STEP',
    visualPreset: 'yellow-pill',
  },
  {
    id: 'speech-mindset',
    pattern: /\b(life|mindset|success|fail|truth|question|habit|focus|discipline|fear|afraid|people|create|world|jobs|steve|why|lesson)\b/i,
    igTags: ['#mindset', '#success', '#motivation', '#selfgrowth', '#perspective'],
    shortTags: ['#Mindset', '#Success', '#Motivation'],
    ctaIg: 'Which part hit home the hardest? Drop it below 👇',
    ctaFb: 'Read that again. What is your biggest takeaway from this? 👇',
    ctaYt: 'Which line hit the hardest? Share your takeaway below.',
    curiosityHook: 'HEAR THIS BEFORE GIVING UP',
    contrarianHook: 'STOP WAITING FOR PERMISSION',
    visualPreset: 'editorial-serif',
  },
];

const CORE_IG_REACH_TAGS = ['#reels', '#reelsinstagram', '#viralclips', '#trendingreels', '#explorepage'];
const LEADING_FILLER_RE =
  /^(?:well|so|and|but|because|long,?\s*long\s+time\s+because\s+of|long\s+time\s+ago|basically|actually|literally|honestly|i\s+mean|you\s+know|um+|uh+|like)\b[\s,:-]*/i;
const TRAILING_WEAK_RE = /\b(?:to|of|for|with|and|or|but|that|which|the|a|an|in|on|at)$/i;

/**
 * Strips broken transcript openers/fillers and condenses a sentence into a punchy headline.
 */
export function cleanHookPhrase(raw: string, maxWords = 6, fallback = 'THE TURNING POINT'): string {
  let clean = sanitizeEnglishCoverText(raw, '').trim();
  for (let i = 0; i < 3; i++) {
    const next = clean.replace(LEADING_FILLER_RE, '').trim();
    if (next === clean) break;
    clean = next;
  }
  if (!clean) return fallback;

  const words = clean.split(/\s+/).filter(Boolean);
  let slice = words.slice(0, maxWords);
  while (slice.length > 2 && TRAILING_WEAK_RE.test(slice[slice.length - 1])) {
    slice = slice.slice(0, -1);
  }
  const joined = slice.join(' ').replace(/[,:;]+$/, '').trim();
  return joined.length >= 4 ? joined : fallback;
}

function pickStrongestSpokenLine(captions: WordCue[] = []): string {
  const lines = captions
    .map((c) => sanitizeEnglishCoverText(c.text, '').trim())
    .filter((t) => t.length >= 14);
  if (lines.length === 0) return '';

  const scored = lines.map((line, i) => {
    let s = i === 0 ? 1.0 : 0;
    if (/\?/.test(line)) s += 2.6;
    if (/\b\d+(?:%|x|k|m|b)?\b/i.test(line)) s += 2.2;
    if (/\b(never|always|secret|truth|mistake|reason|why|how|nobody|everyone|create|change|built)\b/i.test(line)) {
      s += 1.8;
    }
    if (LEADING_FILLER_RE.test(line)) s -= 1.2;
    return { line, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored[0]?.line || lines[0];
}

function detectTopicProfiles(fullContext: string): TopicProfile[] {
  const matched = TOPIC_PROFILES.filter((p) => p.pattern.test(fullContext));
  return matched.length > 0 ? matched : [TOPIC_PROFILES[4]]; // default speech-mindset
}

/**
 * Drafts 3 clickable first-3-second Hook Card options modeled on OpenShorts/AutoClip/Shorts-Generator.
 */
export function draftHookCardOptions(params: {
  title?: string;
  captions?: WordCue[];
  hookSummary?: string;
}): HookCardDraft[] {
  const strongestLine = pickStrongestSpokenLine(params.captions);
  const fullContext = `${params.title || ''} ${params.hookSummary || ''} ${strongestLine} ${(params.captions || []).map((c) => c.text).join(' ')}`;
  const profiles = detectTopicProfiles(fullContext);
  const primary = profiles[0];

  const derivedCover = deriveEnglishHookHeadline({
    captions: params.captions,
    hookSummary: params.hookSummary || strongestLine,
    fallbackTitle: params.title,
  });

  const rawQuoteSource =
    strongestLine || params.hookSummary || params.title || derivedCover.headline || 'WATCH THIS MOMENT';
  const quoteText = cleanHookPhrase(rawQuoteSource, 5, primary.curiosityHook).toUpperCase();

  const drafts: HookCardDraft[] = [
    {
      id: 'hook_curiosity',
      style: 'curiosity',
      badge: 'Curiosity Gap',
      text: primary.curiosityHook,
      visualPreset: primary.visualPreset,
    },
    {
      id: 'hook_quote',
      style: 'quote',
      badge: 'Key Line',
      text: quoteText,
      visualPreset: primary.visualPreset,
    },
    {
      id: 'hook_contrarian',
      style: 'contrarian',
      badge: 'Pattern Interrupt',
      text: primary.contrarianHook,
      visualPreset: primary.visualPreset,
    },
  ];

  // Deduplicate identical texts cleanly
  const seen = new Set<string>();
  return drafts.filter((d) => {
    const k = d.text.toUpperCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function capYouTubeTitle(raw: string): string {
  const clean = sanitizeEnglishCoverText(raw, 'Viral Highlight')
    .replace(/\s+/g, ' ')
    .trim();
  const suffix = clean.toLowerCase().includes('#shorts') ? '' : ' #Shorts';
  const maxBase = 100 - suffix.length;
  if (clean.length <= maxBase) return `${clean}${suffix}`;
  const cut = clean.slice(0, maxBase);
  const sp = cut.lastIndexOf(' ');
  const trimmed = (sp >= Math.floor(maxBase * 0.5) ? cut.slice(0, sp) : cut).replace(/[.,:;\-]+$/, '');
  return `${trimmed}${suffix}`;
}

/**
 * Generates platform-tailored English copy & hashtags for Instagram Reels, YouTube Shorts, and Facebook Reels.
 */
export function generatePlatformPostBundle(params: {
  title?: string;
  captions?: WordCue[];
  streamerName?: string;
  hookSummary?: string;
  creditAttribution?: string;
}): PlatformPostBundle {
  const strongestLine = pickStrongestSpokenLine(params.captions);
  const { headline } = deriveEnglishHookHeadline({
    captions: params.captions,
    hookSummary: params.hookSummary || strongestLine,
    fallbackTitle: params.title,
  });

  const transcriptText = sanitizeEnglishCoverText(
    (params.captions || []).map((c) => c.text).join(' '),
    ''
  );
  const fullContext = `${headline} ${params.title || ''} ${transcriptText}`.trim();
  const profiles = detectTopicProfiles(fullContext);
  const primary = profiles[0];

  const igTagSet = new Set<string>();
  const shortTagSet = new Set<string>();
  for (const prof of profiles) {
    for (const t of prof.igTags) {
      if (igTagSet.size < 7) igTagSet.add(t);
    }
    for (const st of prof.shortTags) {
      if (shortTagSet.size < 4) shortTagSet.add(st);
    }
  }
  if (params.streamerName) {
    const cleanHandle = params.streamerName.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    if (cleanHandle.length >= 3) igTagSet.add(`#${cleanHandle}`);
  }
  for (const t of CORE_IG_REACH_TAGS) {
    if (igTagSet.size < 12) igTagSet.add(t);
  }
  const igHashtags = Array.from(igTagSet).slice(0, 12);
  const shortHashtags = Array.from(shortTagSet).slice(0, 5);

  const rawHook =
    (params.hookSummary ? sanitizeEnglishCoverText(params.hookSummary, '') : '') ||
    strongestLine ||
    cleanHookPhrase(headline, 7, 'Must-watch moment');
  const hookLine = rawHook ? rawHook.charAt(0).toUpperCase() + rawHook.slice(1) : 'Must-watch moment';

  const fallbackExcerpt = transcriptText.split(/\s+/).filter(Boolean).slice(0, 22).join(' ');
  const quoteText = strongestLine || fallbackExcerpt;
  const quoteLine =
    quoteText.length >= 16
      ? `"${quoteText.slice(0, 140)}${quoteText.length > 140 ? '…' : ''}"`
      : 'Watch till the end for the real takeaway.';

  const creditLine = params.creditAttribution
    ? sanitizeEnglishCoverText(params.creditAttribution, '')
    : params.streamerName
      ? `Credit: ${sanitizeEnglishCoverText(params.streamerName, 'Creator')}`
      : '';

  const igCaption = [
    `${hookLine} 🔥`,
    '',
    quoteLine,
    '',
    primary.ctaIg,
    ...(creditLine ? ['', creditLine] : []),
    '',
    igHashtags.join(' '),
  ].join('\n');

  const ytTitleBase =
    strongestLine && strongestLine.length <= 78
      ? strongestLine
      : cleanHookPhrase(params.hookSummary || strongestLine || params.title || headline, 9, 'Must Watch Moment');
  const ytTitle = capYouTubeTitle(ytTitleBase);
  const ytDesc = [
    quoteLine,
    '',
    primary.ctaYt,
    ...(creditLine ? [creditLine] : []),
    '',
    shortHashtags.join(' '),
  ].join('\n');

  const fbTitle = cleanHookPhrase(rawHook, 8, 'Real Talk Worth Hearing');
  const fbDesc = [
    `${hookLine}`,
    '',
    quoteLine,
    '',
    primary.ctaFb,
    ...(creditLine ? ['', creditLine] : []),
    '',
    [...shortHashtags, '#FacebookReels'].slice(0, 5).join(' '),
  ].join('\n');

  const hookOptions = draftHookCardOptions(params);
  const recommendedHookCard = hookOptions[1]?.text || hookOptions[0]?.text || 'WATCH THIS';

  return {
    hookOptions,
    recommendedHookCard,
    instagram: {
      hookLine,
      caption: igCaption,
      hashtags: igHashtags,
    },
    youtubeShorts: {
      title: ytTitle,
      description: ytDesc,
      hashtags: shortHashtags,
    },
    facebookReels: {
      title: fbTitle,
      description: fbDesc,
      hashtags: [...shortHashtags, '#FacebookReels'].slice(0, 5),
    },
  };
}
