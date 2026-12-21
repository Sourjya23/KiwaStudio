/**
 * KiwaStudio Caption & Transcript Alignment Library
 * Ports logic from `opus-pro/ai-producer-plugin` (`caption_cues.py`)
 * and `opus-pro/reelmakeeasy` (`stt.py`), plus `opus-skills` profanity censor & edits.
 */
import type { WordCue } from '../types';

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimedSegment {
  text: string;
  startSec: number;
  endSec: number;
  words?: TimedWord[];
}

export const DEFAULT_MAX_WORDS = 4;
export const MAX_MOMENT_MS = 8000;
export const MOMENT_PAUSE_MS = 1000;
export const CUE_JOIN_MS = 500;
export const CUE_HOLD_MS = 200;
export const MICRO_GAP_CLOSE_SEC = 0.22; // ViralCutter close-gap anti-flicker window
export const SUPOCLIP_LOOK_LEAD_SEC = 0.033; // -1/30s ASR onset lead compensation

const SENTENCE_END = /[.!?。！？…]$/;
const CLAUSE_END = /[,;:、，；：]$/;
const CLOSERS = /["')\]}”’」』）]+$/;

const EXCITEMENT_TERMS = [
  'no way',
  'what the',
  'oh my god',
  'omg',
  'clip that',
  'clip it',
  'insane',
  'crazy',
  'bro',
  'wait what',
  'literally',
  'actually',
  'holy',
  'clutch',
  'let\'s go',
  'lets go',
  'are you serious',
  'unbelievable',
  'donation',
  'donated',
  'hundred',
  'thousand',
  'million',
  'record',
  'banned',
  'chat',
  'win',
  'won',
  'fail',
  'scream',
  'scared',
  'turn around',
  '!',
];

export const PROFANITY_TERMS = [
  'fuck',
  'fucking',
  'fucked',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'damn',
  'dick',
  'crap',
  'motherfucker',
  'wtf',
  'hell',
];

export const FILLER_TICS = new Set(['um', 'uh', 'umm', 'uhh', 'er', 'erm', 'ah', 'hmm']);

function stripClosers(w: string): string {
  return w.trim().replace(CLOSERS, '');
}

function endsWithMark(text: string, re: RegExp): boolean {
  return re.test(stripClosers(text));
}

export function isExcitementText(text: string, extraKeywords: string[] = []): boolean {
  const low = text.toLowerCase();
  if (EXCITEMENT_TERMS.some((term) => low.includes(term))) return true;
  return extraKeywords.some((k) => k && low.includes(k.toLowerCase().trim()));
}

/**
 * Exact TypeScript port of `ai-producer-plugin/caption_cues.py`:
 * Groups timed words into short dynamic cues (default max 4 words), breaking at sentence/clause marks
 * and >500ms gaps while holding cues smoothly up to 200ms without overlap.
 */
export function groupTimedWordsToCues(
  words: TimedWord[],
  opts: { maxWords?: number; windowStartSec?: number; extraKeywords?: string[] } = {}
): WordCue[] {
  const maxWords = Math.max(1, Math.min(16, opts.maxWords ?? DEFAULT_MAX_WORDS));
  const baseMs = (opts.windowStartSec ?? 0) * 1000;
  const cleanWords = words
    .filter((w) => w.text.trim().length > 0 && w.endMs > w.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (!cleanWords.length) return [];

  const moments: TimedWord[][][] = [];
  for (const w of cleanWords) {
    const curMoment = moments[moments.length - 1];
    const prevWord = curMoment?.[curMoment.length - 1]?.[curMoment[curMoment.length - 1].length - 1];

    if (
      !prevWord ||
      endsWithMark(prevWord.text, SENTENCE_END) ||
      w.startMs - prevWord.endMs > MOMENT_PAUSE_MS ||
      w.endMs - curMoment[0][0].startMs > MAX_MOMENT_MS
    ) {
      moments.push([[w]]);
    } else if (
      curMoment[curMoment.length - 1].length >= maxWords ||
      endsWithMark(prevWord.text, CLAUSE_END) ||
      w.startMs - prevWord.endMs > CUE_JOIN_MS
    ) {
      curMoment.push([w]);
    } else {
      curMoment[curMoment.length - 1].push(w);
    }
  }

  const cues: WordCue[] = [];
  let cueIdx = 0;

  for (let mIdx = 0; mIdx < moments.length; mIdx++) {
    const momentCues = moments[mIdx];
    const nextMomentStart =
      mIdx + 1 < moments.length ? moments[mIdx + 1][0][0].startMs : Infinity;

    for (let cIdx = 0; cIdx < momentCues.length; cIdx++) {
      const group = momentCues[cIdx];
      const firstIn = group[0].startMs;
      const lastOut = group[group.length - 1].endMs;
      const nextCueStart = cIdx + 1 < momentCues.length ? momentCues[cIdx + 1][0].startMs : null;

      let outMs: number;
      if (nextCueStart !== null && nextCueStart - lastOut <= CUE_JOIN_MS) {
        outMs = nextCueStart;
      } else {
        outMs = Math.max(firstIn + 150, Math.min(lastOut + CUE_HOLD_MS, nextMomentStart));
      }

      const relStart = Math.max(0, Number(((firstIn - baseMs) / 1000).toFixed(2)));
      const relEnd = Math.max(relStart + 0.15, Number(((outMs - baseMs) / 1000).toFixed(2)));
      const phrase = group.map((g) => g.text.trim()).join(' ');
      const cleanedLower = phrase.toLowerCase().replace(/[^a-z\s]/g, '').trim();
      const wordsArr = cleanedLower.split(/\s+/).filter(Boolean);
      const isFiller = wordsArr.length > 0 && wordsArr.every((tok) => FILLER_TICS.has(tok));
      const timedWords = group.map((g) => {
        const ws = Math.max(relStart, Number(((g.startMs - baseMs) / 1000).toFixed(2)));
        const we = Math.max(ws + 0.08, Math.min(relEnd, Number(((g.endMs - baseMs) / 1000).toFixed(2))));
        return { text: g.text.trim(), startSec: ws, endSec: we };
      });

      cueIdx += 1;
      cues.push({
        id: `cue_${Date.now()}_${cueIdx}`,
        startSec: relStart,
        endSec: relEnd,
        text: phrase,
        words: timedWords,
        isFiller,
        highlight: isExcitementText(phrase, opts.extraKeywords),
      });
    }
  }

  return cues;
}

/**
 * Convert TimedSegment[] inside a clip window [startSec, endSec] into crisp clip-relative WordCue[]
 */
export function buildClipCuesFromSegments(
  segments: TimedSegment[],
  clipStartSec: number,
  clipEndSec: number,
  opts: { maxWords?: number; extraKeywords?: string[] } = {}
): WordCue[] {
  const words: TimedWord[] = [];
  for (const seg of segments) {
    if (seg.endSec < clipStartSec || seg.startSec > clipEndSec) continue;
    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        if (w.endMs / 1000 < clipStartSec || w.startMs / 1000 > clipEndSec) continue;
        words.push({
          text: w.text,
          startMs: Math.max(clipStartSec * 1000, w.startMs),
          endMs: Math.min(clipEndSec * 1000, w.endMs),
        });
      }
    } else {
      const tokens = seg.text.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      const segStart = Math.max(clipStartSec, seg.startSec);
      const segEnd = Math.min(clipEndSec, Math.max(segStart + 0.25, seg.endSec));
      const span = (segEnd - segStart) / tokens.length;
      tokens.forEach((tok, i) => {
        words.push({
          text: tok,
          startMs: Math.round((segStart + i * span) * 1000),
          endMs: Math.round((segStart + (i + 1) * span) * 1000),
        });
      });
    }
  }

  return groupTimedWordsToCues(words, {
    maxWords: opts.maxWords ?? DEFAULT_MAX_WORDS,
    windowStartSec: clipStartSec,
    extraKeywords: opts.extraKeywords,
  });
}

export function findProfanitySpans(cues: WordCue[]): Array<{ cueId: string; startSec: number; endSec: number; word: string }> {
  const spans: Array<{ cueId: string; startSec: number; endSec: number; word: string }> = [];
  const re = new RegExp(`\\b(${PROFANITY_TERMS.join('|')})\\b`, 'gi');
  for (const cue of cues) {
    if (cue.muted) continue;
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(cue.text)) !== null) {
      const fracStart = m.index / Math.max(1, cue.text.length);
      const fracEnd = (m.index + m[0].length) / Math.max(1, cue.text.length);
      const span = Math.max(0.25, cue.endSec - cue.startSec);
      spans.push({
        cueId: cue.id,
        startSec: Number((cue.startSec + fracStart * span).toFixed(2)),
        endSec: Number((cue.startSec + fracEnd * span).toFixed(2)),
        word: m[0],
      });
    }
  }
  return spans;
}

export function censorProfanityInCues(cues: WordCue[]): { cues: WordCue[]; censoredCount: number } {
  const re = new RegExp(`\\b(${PROFANITY_TERMS.join('|')})\\b`, 'gi');
  let censoredCount = 0;
  const next = cues.map((cue) => {
    const replaced = cue.text.replace(re, (match) => {
      censoredCount++;
      return match[0] + '*'.repeat(Math.max(2, match.length - 1));
    });
    return replaced === cue.text ? cue : { ...cue, text: replaced };
  });
  return { cues: next, censoredCount };
}

export function parseVttOrSrtToSegments(raw: string): TimedSegment[] {
  const clean = raw
    .replace(/^WEBVTT[\s\S]*?\n\n/i, '')
    .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '')
    .replace(/<\/?c[^>]*>/g, '');

  const timeToSec = (t: string): number => {
    const parts = t.trim().replace(',', '.').split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  };

  const segments: TimedSegment[] = [];
  for (const block of clean.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const tLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (tLineIdx < 0) continue;
    const [a, b] = lines[tLineIdx].split('-->');
    const startSec = timeToSec(a);
    const endSec = Math.max(startSec + 0.1, timeToSec(b.split(/\s+/)[0]));
    const text = lines
      .slice(tLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const prev = segments[segments.length - 1];
    if (prev && prev.text === text && Math.abs(prev.endSec - startSec) < 0.35) {
      prev.endSec = Math.max(prev.endSec, endSec);
    } else {
      segments.push({ text, startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)) });
    }
  }
  return segments;
}

export function parseYouTubeJson3ToSegments(json3Raw: string): TimedSegment[] {
  try {
    const parsed = JSON.parse(json3Raw);
    const events: any[] = parsed.events || [];
    const segments: TimedSegment[] = [];
    for (const ev of events) {
      if (!Array.isArray(ev.segs) || typeof ev.tStartMs !== 'number') continue;
      const startMs = ev.tStartMs;
      const durMs = Math.min(6000, typeof ev.dDurationMs === 'number' ? ev.dDurationMs : 2500);
      const words: TimedWord[] = [];
      let fullText = '';

      const validSegs = ev.segs.filter(
        (seg: any) => String(seg?.utf8 || '').replace(/\n/g, ' ').trim().length > 0
      );
      validSegs.forEach((seg: any, idx: number) => {
        const txt = String(seg.utf8 || '').replace(/\n/g, ' ').trim();
        const wStartMs = startMs + (Number(seg.tOffsetMs) || 0);
        const nextSeg = validSegs[idx + 1];
        const rawEndMs =
          nextSeg && typeof nextSeg.tOffsetMs === 'number'
            ? startMs + Number(nextSeg.tOffsetMs)
            : startMs + durMs;
        const wEndMs = Math.min(wStartMs + 950, Math.max(wStartMs + 90, rawEndMs));
        fullText += (fullText ? ' ' : '') + txt;
        words.push({
          text: txt,
          startMs: wStartMs,
          endMs: wEndMs,
        });
      });

      const cleanText = fullText.replace(/\s+/g, ' ').trim();
      if (!cleanText) continue;
      const prev = segments[segments.length - 1];
      if (prev && (prev.text === cleanText || (cleanText.startsWith(prev.text) && startMs / 1000 - prev.startSec < 0.8))) {
        prev.text = cleanText;
        prev.endSec = Number(((startMs + durMs) / 1000).toFixed(2));
        if (words.length >= (prev.words?.length ?? 0)) prev.words = words;
        continue;
      }
      segments.push({
        text: cleanText,
        startSec: Number((startMs / 1000).toFixed(2)),
        endSec: Number(((startMs + durMs) / 1000).toFixed(2)),
        words,
      });
    }
    return segments;
  } catch {
    return [];
  }
}

/**
 * Finds exact active word index inside a cue for word-pop highlighting using per-word timestamps
 * when available, or character-weighted progress as an accurate fallback for plain text / SRT cues.
 */
export function matchActiveWordInCue(
  cue: WordCue,
  effectiveTimeSec: number,
  textSpeed = 1.0
): number {
  const words = cue.text.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return 0;

  const speed = Math.max(0.4, Math.min(2.5, textSpeed || 1));
  const scaledT = cue.startSec + (effectiveTimeSec - cue.startSec) * speed;

  if (cue.words && cue.words.length === words.length) {
    const exactIdx = cue.words.findIndex((w) => scaledT >= w.startSec - 0.03 && scaledT <= w.endSec + 0.03);
    if (exactIdx !== -1) return exactIdx;
    if (scaledT < cue.words[0].startSec) return 0;
    for (let i = cue.words.length - 1; i >= 0; i--) {
      if (scaledT >= cue.words[i].startSec) return i;
    }
    return 0;
  }

  // Character-weighted progression (short words "to"/"a" move faster than long multi-syllable words)
  const baseDur = Math.max(0.2, cue.endSec - cue.startSec);
  const elapsed = Math.max(0, scaledT - cue.startSec);
  const ratio = Math.max(0, Math.min(0.999, elapsed / baseDur));
  const weights = words.map((w) => Math.max(2, w.replace(/[^a-z0-9]/gi, '').length + 1.5));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let targetW = ratio * totalWeight;
  for (let i = 0; i < weights.length; i++) {
    targetW -= weights[i];
    if (targetW <= 0) return i;
  }
  return words.length - 1;
}

/**
 * Shifts or aligns WordCue[] cleanly to match detected audio voice onset / keyframe offset.
 */
export function calibrateCuesToAudioOnset(
  cues: WordCue[],
  firstSpeechSec: number | null,
  clipDurationSec: number
): WordCue[] {
  if (!cues.length || firstSpeechSec === null || !Number.isFinite(firstSpeechSec)) return cues;
  const firstCueStart = cues[0].startSec;
  const delta = firstSpeechSec - firstCueStart;
  // Never pull cues earlier based on generic audio onset (mic bumps/noise make subtitles appear early!).
  // Only delay cues forward when speech clearly starts after the first subtitle timestamp.
  if (delta <= 0.25 || delta > 4.0) return cues;
  return cues
    .map((c) => {
      const startSec = Math.max(0, Number((c.startSec + delta).toFixed(2)));
      const endSec = Math.min(clipDurationSec, Math.max(startSec + 0.25, Number((c.endSec + delta).toFixed(2))));
      const words = c.words?.map((w) => {
        const ws = Math.max(startSec, Number((w.startSec + delta).toFixed(2)));
        const we = Math.min(endSec, Math.max(ws + 0.08, Number((w.endSec + delta).toFixed(2))));
        return { ...w, startSec: ws, endSec: we };
      });
      return { ...c, startSec, endSec, words };
    })
    .filter((c) => c.startSec < clipDurationSec - 0.1);
}

/**
 * Shifts all cues and their word timestamps by `offsetSec`, clamping cleanly to `[0, clipDurationSec]`.
 */
export function shiftCuesByOffset(
  cues: WordCue[],
  offsetSec: number,
  clipDurationSec: number
): WordCue[] {
  if (!cues.length || !Number.isFinite(offsetSec) || Math.abs(offsetSec) < 0.01) return cues;
  const maxDur = Math.max(0.5, clipDurationSec);
  return cues
    .map((c) => {
      const startSec = Math.max(0, Number((c.startSec + offsetSec).toFixed(2)));
      const endSec = Math.min(maxDur, Math.max(startSec + 0.2, Number((c.endSec + offsetSec).toFixed(2))));
      const words = c.words?.map((w) => {
        const ws = Math.max(startSec, Number((w.startSec + offsetSec).toFixed(2)));
        const we = Math.min(endSec, Math.max(ws + 0.06, Number((w.endSec + offsetSec).toFixed(2))));
        return { ...w, startSec: ws, endSec: we };
      });
      return { ...c, startSec, endSec, words };
    })
    .filter((c) => c.startSec < maxDur - 0.08);
}

export interface AudioSyncSample {
  sec?: number;
  t?: number;
  rmsDb: number;
}

function getSyncSampleSec(sample: AudioSyncSample | undefined): number | null {
  if (!sample) return null;
  const raw = typeof sample.sec === 'number' ? sample.sec : sample.t;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/**
 * Measures how well caption cues line up with actual detected speech energy (`rmsDb > -34`).
 */
export function computeAudioCaptionSyncMetrics(
  cues: WordCue[],
  rmsTimeline: AudioSyncSample[],
  durationSec: number
): {
  syncScorePct: number;
  alignedCueCount: number;
  totalCueCount: number;
  firstSpeechSec: number | null;
  firstCueSec: number | null;
  suggestedOffsetSec: number;
} {
  const safeRms = Array.isArray(rmsTimeline) ? rmsTimeline : [];
  const safeCues = Array.isArray(cues) ? cues : [];
  const speechSamples = safeRms.filter(
    (p) => typeof p?.rmsDb === 'number' && p.rmsDb > -34 && getSyncSampleSec(p) !== null
  );
  const rawFirstSpeech = getSyncSampleSec(speechSamples[0]);
  const firstSpeechSec = rawFirstSpeech !== null ? Number(rawFirstSpeech.toFixed(2)) : null;
  const rawFirstCue = safeCues[0]?.startSec;
  const firstCueSec =
    typeof rawFirstCue === 'number' && Number.isFinite(rawFirstCue)
      ? Number(rawFirstCue.toFixed(2))
      : null;
  const suggestedOffsetSec =
    firstSpeechSec !== null && firstCueSec !== null
      ? Number((firstSpeechSec - firstCueSec).toFixed(2))
      : 0;

  if (!safeCues.length || !safeRms.length) {
    return {
      syncScorePct: safeCues.length > 0 ? 100 : 0,
      alignedCueCount: 0,
      totalCueCount: safeCues.length,
      firstSpeechSec,
      firstCueSec,
      suggestedOffsetSec,
    };
  }

  let alignedCueCount = 0;
  for (const cue of safeCues) {
    const padStart = Math.max(0, cue.startSec - 0.15);
    const padEnd = Math.min(Math.max(0.5, durationSec), cue.endSec + 0.15);
    const overlapping = safeRms.filter((p) => {
      const t = getSyncSampleSec(p);
      return t !== null && t >= padStart && t <= padEnd;
    });
    const hasSpeech = overlapping.some((p) => p.rmsDb > -34);
    if (hasSpeech) alignedCueCount += 1;
  }

  const syncScorePct = Math.round((alignedCueCount / Math.max(1, safeCues.length)) * 100);
  return {
    syncScorePct,
    alignedCueCount,
    totalCueCount: safeCues.length,
    firstSpeechSec,
    firstCueSec,
    suggestedOffsetSec,
  };
}

/**
 * ViralCutter-inspired micro-gap closer: prevents captions from flickering off during brief <220ms pauses.
 */
export function closeMicroGaps(cues: WordCue[], maxGapSec = MICRO_GAP_CLOSE_SEC): WordCue[] {
  if (!Array.isArray(cues) || cues.length < 2) return cues;
  return cues.map((cue, idx) => {
    const next = cues[idx + 1];
    if (!next) return cue;
    const gap = next.startSec - cue.endSec;
    if (gap > 0 && gap <= maxGapSec) {
      return { ...cue, endSec: Number(next.startSec.toFixed(2)) };
    }
    return cue;
  });
}

/**
 * SupoClip ASR lead compensation (`-1/30s`): brings cue onset slightly earlier so eye hits word on speech beat.
 */
export function applySupoLookLead(cues: WordCue[], leadSec = SUPOCLIP_LOOK_LEAD_SEC): WordCue[] {
  return cues.map((cue) => ({
    ...cue,
    startSec: Number(Math.max(0, cue.startSec - leadSec).toFixed(3)),
    words: cue.words?.map((w) => ({
      ...w,
      startSec: Number(Math.max(0, w.startSec - leadSec).toFixed(3)),
    })),
  }));
}

/**
 * SupoClip sentence_bounds helper: strips weak false-start filler lead-ins ("um", "so like", "yeah", "you know").
 */
export function stripFalseStartPrefix(text: string): string {
  return text
    .trim()
    .replace(/^(?:(?:um+|uh+|er+|ah+|so\s+like|like|yeah|okay|right|you\s+know|i\s+mean|basically)[,\s]+)+/i, '')
    .trim();
}
