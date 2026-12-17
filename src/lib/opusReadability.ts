/**
 * Spoken-script readability & hook analyzer ported from opus-pro/reel-runbook (readability.py).
 * Zero external API calls; runs in both browser UI and Node server workflows.
 */

export type FlagSeverity = 'BLOCKER' | 'MAJOR' | 'MINOR' | 'INFO';

export interface ReadabilityFlag {
  severity: FlagSeverity;
  code: string;
  headline: string;
  evidence: string;
  tip: string;
}

export interface TurnCandidate {
  offsetChar: number;
  estSeconds: number;
  marker: string;
  line: string;
}

export interface ReadabilityMetrics {
  words: number;
  sentences: number;
  avgWordsPerSentence: number;
  fleschReadingEase: number;
  fkGrade: number;
  pctComplexWords: number;
  hardWords: string[];
  estSeconds: number;
  rateUsed: number;
  numbersCount: number;
  firstSentence: {
    text: string;
    words: number;
    estSeconds: number;
    actualSeconds?: number;
  };
  lastSentence: {
    text: string;
    words: number;
  };
  fillers: {
    hard: string[];
    soft: string[];
  };
  rehooks: {
    candidates: TurnCandidate[];
    limitSec: number;
    longestGapSec: [number, number] | null;
  };
  questionsCount: number;
  exclamationCount: number;
}

/** Long everyday English words excluded from complex-word penalty (mirrors reel-runbook). */
export const EN_COMMON_LONG = new Set([
  'actually', 'anything', 'anyway', 'around', 'already', 'another', 'anybody',
  'anything', 'anywhere', 'attention', 'average', 'awesome', 'beautiful',
  'because', 'beginning', 'between', 'building', 'business', 'businesses',
  'carefully', 'certainly', 'character', 'company', 'companies', 'completely',
  'computer', 'continue', 'creating', 'customer', 'customers', 'decided',
  'definitely', 'delivery', 'depending', 'difference', 'different', 'difficult',
  'direction', 'discovered', 'directly', 'education', 'employee', 'employees',
  'everyone', 'everything', 'everywhere', 'example', 'excited', 'expected',
  'expensive', 'experience', 'explained', 'family', 'favorite', 'finally',
  'followed', 'forever', 'forgotten', 'forward', 'happened', 'happening',
  'however', 'hundred', 'imagine', 'important', 'including', 'industry',
  'instead', 'interest', 'interesting', 'internet', 'interview', 'manager',
  'material', 'meanwhile', 'million', 'minutes', 'morning', 'natural',
  'necessary', 'nobody', 'nothing', 'noticed', 'numbers', 'obvious',
  'obviously', 'opening', 'original', 'package', 'partners', 'personal',
  'picture', 'possible', 'possibly', 'probably', 'problem', 'problems',
  'process', 'product', 'products', 'project', 'promise', 'question',
  'quickly', 'reality', 'realized', 'really', 'reasons', 'recently',
  'remember', 'revenue', 'running', 'saturday', 'seconds', 'section',
  'serious', 'service', 'several', 'someone', 'something', 'sometimes',
  'somewhere', 'special', 'started', 'starting', 'station', 'storyline',
  'suddenly', 'summary', 'support', 'supposed', 'surprise', 'system',
  'talking', 'teaching', 'terrible', 'thousand', 'together', 'tomorrow',
  'tonight', 'totally', 'trouble', 'usually', 'version', 'watched',
  'watching', 'website', 'weekend', 'welcome', 'whatever', 'whenever',
  'wherever', 'whether', 'without', 'wonderful', 'working', 'yesterday',
]);

/** Discourse turn markers that re-hook viewers mid-reel. */
export const TURN_MARKERS: string[] = [
  "here's the thing",
  "here's the catch",
  "the real reason",
  "nobody expected",
  "turns out",
  "plot twist",
  "what happened",
  "better yet",
  "not anymore",
  "the catch",
  "the twist",
  "so here's",
  "what if",
  "wait",
  "until",
  "instead",
  "actually",
  "however",
  "except",
  "suddenly",
  "because",
  "but",
  "wrong",
  "worse",
];

export const HARD_FILLERS: string[] = [
  'hey guys',
  "what's up guys",
  'in this video',
  "today we're going to",
  'today i want to',
  'before we begin',
  'before we get started',
  'without further ado',
  'welcome back to',
  "don't forget to like",
  'like and subscribe',
  'hit the bell',
  "let's dive right in",
  "let's jump into it",
];

export const SOFT_FILLERS: string[] = [
  'so basically',
  'you know what i mean',
  'to be honest',
  'kind of like',
  'sort of like',
  'at the end of the day',
];

export const REHOOK_PAYOFF_SECS = 4.0;
export const DEFAULT_SPOKEN_RATE_WPS = 2.8;

export function enWords(text: string): string[] {
  return text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || [];
}

export function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  let trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
  trimmed = trimmed.replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function splitSentences(text: string, fallbackLines?: string[]): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const raw = normalized
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => enWords(s).length > 0);
  if (raw.length > 1) return raw;
  if (fallbackLines && fallbackLines.length > 1) {
    const cleanLines = fallbackLines.map((l) => l.trim()).filter((l) => enWords(l).length > 0);
    if (cleanLines.length > 1) return cleanLines;
  }
  return raw;
}

export function findTurnMarkers(text: string): Array<{ index: number; marker: string }> {
  const lower = text.toLowerCase();
  const hits: Array<{ index: number; marker: string }> = [];
  const occupied = new Set<number>();
  for (const marker of TURN_MARKERS) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(lower)) !== null) {
      const idx = match.index;
      // Avoid overlapping substring triggers
      let overlaps = false;
      for (let p = idx - 2; p <= idx + marker.length + 2; p++) {
        if (occupied.has(p)) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        hits.push({ index: idx, marker });
        for (let p = idx; p < idx + marker.length; p++) occupied.add(p);
      }
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

export function rehookLimitForDuration(durationSec: number): number {
  if (durationSec <= 0) return 12;
  return Math.max(8, Math.min(16, Math.round(durationSec * 0.35)));
}

export function longestRehookGap(
  windowStartSec: number,
  windowEndSec: number,
  turnTimestamps: number[]
): [number, number] | null {
  if (windowEndSec <= windowStartSec) return null;
  const inside = turnTimestamps
    .filter((t) => t > windowStartSec && t < windowEndSec)
    .sort((a, b) => a - b);
  const points = [windowStartSec, ...inside, windowEndSec];
  let best: [number, number] | null = null;
  let bestLen = -1;
  for (let i = 0; i < points.length - 1; i++) {
    const len = points[i + 1] - points[i];
    if (len > bestLen) {
      bestLen = len;
      best = [Number(points[i].toFixed(2)), Number(points[i + 1].toFixed(2))];
    }
  }
  return best;
}

export function findFillers(text: string): { hard: string[]; soft: string[] } {
  const lower = text.toLowerCase();
  return {
    hard: HARD_FILLERS.filter((f) => lower.includes(f)),
    soft: SOFT_FILLERS.filter((f) => lower.includes(f)),
  };
}

export function analyzeScriptReadability(
  text: string,
  opts?: { rateWps?: number; lines?: string[] }
): ReadabilityMetrics {
  const rate = Math.max(1.2, opts?.rateWps ?? DEFAULT_SPOKEN_RATE_WPS);
  const words = enWords(text);
  const nWords = words.length;
  const sentences = splitSentences(text, opts?.lines);
  const nSentences = Math.max(1, sentences.length);
  const totalSyllables = words.reduce((acc, w) => acc + countSyllables(w), 0);

  const avgWordsPerSentence = Number((nWords / nSentences).toFixed(1));
  const avgSyllablesPerWord = nWords > 0 ? totalSyllables / nWords : 1;

  const fleschReadingEase =
    nWords > 0
      ? Number((206.835 - 1.015 * (nWords / nSentences) - 84.6 * avgSyllablesPerWord).toFixed(1))
      : 100;
  const fkGrade =
    nWords > 0
      ? Number(
          Math.max(0, 0.39 * (nWords / nSentences) + 11.8 * avgSyllablesPerWord - 15.59).toFixed(1)
        )
      : 1;

  const hardWordSet = new Set<string>();
  let complexCount = 0;
  for (const w of words) {
    const lower = w.toLowerCase();
    if (countSyllables(lower) >= 3 && !EN_COMMON_LONG.has(lower)) {
      complexCount++;
      if (hardWordSet.size < 12) hardWordSet.add(lower);
    }
  }
  const pctComplexWords = nWords > 0 ? Number(((100 * complexCount) / nWords).toFixed(1)) : 0;
  const estSeconds = Number((nWords / rate).toFixed(1));
  const numbersCount = (text.match(/\b\d+(?:[.,%$kKmMbB]+)?\b/g) || []).length;

  const firstText = sentences[0] || '';
  const firstWords = enWords(firstText).length;
  const firstEst = Number((firstWords / rate).toFixed(2));
  const lastText = sentences[sentences.length - 1] || '';
  const lastWords = enWords(lastText).length;

  const rawTurns = findTurnMarkers(text);
  const turnCandidates: TurnCandidate[] = rawTurns.map((hit) => {
    const prefixWords = enWords(text.slice(0, hit.index)).length;
    const estSec = Number((prefixWords / rate).toFixed(1));
    const snippetStart = Math.max(0, hit.index - 18);
    const snippetEnd = Math.min(text.length, hit.index + 42);
    return {
      offsetChar: hit.index,
      estSeconds: estSec,
      marker: hit.marker,
      line: text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim(),
    };
  });

  const limitSec = rehookLimitForDuration(estSeconds);
  const longestGapSec = longestRehookGap(
    firstEst,
    Math.max(firstEst, estSeconds - REHOOK_PAYOFF_SECS),
    turnCandidates.map((c) => c.estSeconds)
  );

  return {
    words: nWords,
    sentences: sentences.length,
    avgWordsPerSentence,
    fleschReadingEase,
    fkGrade,
    pctComplexWords,
    hardWords: Array.from(hardWordSet),
    estSeconds,
    rateUsed: rate,
    numbersCount,
    firstSentence: {
      text: firstText,
      words: firstWords,
      estSeconds: firstEst,
    },
    lastSentence: {
      text: lastText,
      words: lastWords,
    },
    fillers: findFillers(text),
    rehooks: {
      candidates: turnCandidates,
      limitSec,
      longestGapSec,
    },
    questionsCount: (text.match(/\?/g) || []).length,
    exclamationCount: (text.match(/!/g) || []).length,
  };
}

export function evaluateReadabilityFlags(
  metrics: ReadabilityMetrics,
  targetDurationSec?: number | null
): ReadabilityFlag[] {
  const flags: ReadabilityFlag[] = [];
  const add = (
    severity: FlagSeverity,
    code: string,
    headline: string,
    evidence: string,
    tip: string
  ) => {
    flags.push({ severity, code, headline, evidence, tip });
  };

  if (metrics.fillers.hard.length > 0) {
    add(
      'MAJOR',
      'FILLER_PHRASE',
      'Slow verbal intro detected',
      `Contains "${metrics.fillers.hard[0]}"`,
      'Cut warm-up greetings ("hey guys", "in this video") and start right on the action or claim.'
    );
  } else if (metrics.fillers.soft.length > 0) {
    add(
      'MINOR',
      'SOFT_FILLER',
      'Soft filler phrase weakens punchiness',
      `Contains "${metrics.fillers.soft[0]}"`,
      'Tighten phrasing so every line pushes curiosity forward.'
    );
  }

  const firstDur = metrics.firstSentence.actualSeconds ?? metrics.firstSentence.estSeconds;
  if (metrics.firstSentence.words > 18 || firstDur > 4.2) {
    add(
      'MAJOR',
      'HOOK_LINE_LONG',
      'Opening sentence takes too long',
      `${metrics.firstSentence.words} words (~${firstDur.toFixed(1)}s)`,
      'Trim the opening line to under 12 words (~3 seconds) so viewers get the hook before swiping.'
    );
  }

  if (metrics.lastSentence.words > 22) {
    add(
      'MINOR',
      'ENDING_LINE_LONG',
      'Ending drags slightly',
      `${metrics.lastSentence.words} words in the final line`,
      'Land the ending on one crisp payoff line to encourage replays.'
    );
  }

  if (metrics.fkGrade > 8.5) {
    add(
      'MINOR',
      'HARD_WORDING',
      'Word choices feel slightly formal',
      `Grade ${metrics.fkGrade} reading level (${metrics.pctComplexWords}% complex words)`,
      metrics.hardWords.length > 0
        ? `Swap heavier words (${metrics.hardWords.slice(0, 3).join(', ')}) for conversational speech.`
        : 'Shorten complex sentences so captions are effortless to skim at full speed.'
    );
  }

  if (targetDurationSec && metrics.estSeconds > targetDurationSec * 1.15 && metrics.words > 20) {
    add(
      'MINOR',
      'SCRIPT_TOO_LONG',
      'Spoken pace may run past clip target',
      `~${metrics.estSeconds}s spoken vs ${Math.round(targetDurationSec)}s clip target`,
      'Trim repetitive clauses or tighten pauses between sentences.'
    );
  }

  const gap = metrics.rehooks.longestGapSec;
  if (gap && metrics.estSeconds >= 15 && gap[1] - gap[0] > metrics.rehooks.limitSec) {
    const span = Number((gap[1] - gap[0]).toFixed(1));
    add(
      'MINOR',
      'REHOOK_GAP',
      'Long stretch without a twist or reveal',
      `${gap[0].toFixed(1)}s–${gap[1].toFixed(1)}s (${span}s without a turn cue)`,
      'Add a contrast word ("but", "turns out", "wait") or a visual B-roll change mid-clip.'
    );
  }

  return flags;
}

export function scoreScriptForHook(text: string, targetDurationSec?: number): {
  score: number;
  metrics: ReadabilityMetrics;
  flags: ReadabilityFlag[];
  verdict: 'Strong Hook' | 'Good Base' | 'Needs Punch-Up';
} {
  const metrics = analyzeScriptReadability(text);
  const flags = evaluateReadabilityFlags(metrics, targetDurationSec);

  let score = 74;
  if (metrics.firstSentence.words > 0 && metrics.firstSentence.words <= 14) score += 8;
  if (metrics.questionsCount > 0 || metrics.exclamationCount > 0) score += 6;
  if (metrics.numbersCount > 0) score += 4;
  if (metrics.fkGrade <= 7.0) score += 6;
  if (metrics.rehooks.candidates.length >= 2) score += 5;

  for (const f of flags) {
    if (f.severity === 'BLOCKER') score -= 22;
    else if (f.severity === 'MAJOR') score -= 12;
    else if (f.severity === 'MINOR') score -= 6;
  }

  const clamped = Math.max(20, Math.min(99, Math.round(score)));
  const verdict =
    clamped >= 80 ? 'Strong Hook' : clamped >= 62 ? 'Good Base' : 'Needs Punch-Up';
  return { score: clamped, metrics, flags, verdict };
}
