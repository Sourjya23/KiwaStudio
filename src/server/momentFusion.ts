/**
 * High-Recall Multi-Stage Viral Moment Discovery & Fusion Engine
 *
 * Synthesized from:
 *  - OpenShorts (`clip_selection.py`: overlapping transcript windows, `snap_clip_to_words`, post-score NMS)
 *  - AutoClip (`clip_finder.py`, `quality.py`: full-stream coverage, `refine_timeline`, Q&A completeness)
 *  - guleriaakshit/clipper (`signals.py`, `spikes.py`: 5s grid, -10s chat lag, 60/40 max-mean fusion, cold-open hook)
 *  - opus-pro/reel-runbook (`readability.py`, `review-rubric.md`: turn markers, first-3s hook scoring)
 *
 * Core Principle: Discovery optimizes for HIGH RECALL across the entire 6–7+ hour stream;
 * Ranking optimizes for HIGH QUALITY via cross-signal corroboration + post-scoring NMS.
 */

import type { TimedSegment } from '../lib/opusCaptions';
import { isExcitementText } from '../lib/opusCaptions';
import { findTurnMarkers } from '../lib/opusReadability';
import type { AudioPrescanResult } from './audioPrescan';
import type { ChatReplayAnalysis, ViewerClipBoost } from './chatReplay';
import { runTemporalTcnHighlightScorer, type TemporalStepFeatures } from './temporalTcn';
import { snapRangeToVoiceValleys, type VoiceValley } from './voiceValleys';
import {
  evaluateEntertainmentTopic,
  type EntertainmentProfile,
  type EntertainmentVerdict,
} from './entertainmentGate';
import {
  applyBoundaryHygiene,
  BOUNDARY_HYGIENE_CONSTANTS,
  overlapContainmentRatio,
  type TailTrimReason,
} from './clipBoundaryHygiene';

export type SelectionDisposition = 'selected' | 'filtered_overlap' | 'filtered_limit';

export interface SelectionAudit {
  candidateId: string;
  startSec: number;
  endSec: number;
  viralScore99: number;
  disposition: SelectionDisposition;
  reason: string;
  absorbedColdOpen?: boolean;
  trimmedTailReason?: TailTrimReason;
  chapterTitle?: string;
  chapterStartSec?: number;
  chapterEndSec?: number;
}

export type SignalSource = 'chat' | 'audio' | 'transcript' | 'heatmap' | 'motion' | 'chapter' | 'viewer-clip';

export interface TimelineSignalPoint {
  tSec: number;
  chat: number;
  audio: number;
  heatmap: number;
  transcript: number;
}

export interface HeatmapPointInput {
  start_time: number;
  end_time: number;
  value: number;
}

export interface ChapterInput {
  start_time: number;
  end_time: number;
  title?: string;
}

export interface MotionPeakInput {
  sec: number;
  intensity: number;
}

export interface FusionCandidate {
  id: string;
  startSec: number;
  endSec: number;
  peakSec: number;
  durationSec: number;
  text: string;
  segments: TimedSegment[];
  subscores: Partial<Record<SignalSource, number>>;
  corroboratingSignals: SignalSource[];
  viralScore99: number;
  audioEnergy: number;
  motionDelta: number;
  chatVelocity: number;
  transcriptExcitement: number;
  tier: 'top' | 'strong' | 'review';
  coldOpenHookSec?: number;
  hookSentence?: string;
  reasonTags: string[];
  dominantChatReaction?: string;
  whyViral?: string;
  suggestedTitle?: string;
  tcnArcProb?: number;
  tcnPattern?: string;
  entertainmentVerdict?: EntertainmentVerdict;
  entertainmentProfile?: EntertainmentProfile;
  absorbedColdOpen?: boolean;
  trimmedTailReason?: TailTrimReason;
  chapterTitle?: string;
  chapterStartSec?: number;
  chapterEndSec?: number;
}

export interface FusionPipelineInput {
  sourceKey: string;
  voiceValleys?: VoiceValley[];
  durationSec: number;
  targetDurationSec: number;
  maxClips: number;
  promptKeywords?: string[];
  segments: TimedSegment[];
  chat?: ChatReplayAnalysis | null;
  audio?: AudioPrescanResult | null;
  heatmap?: HeatmapPointInput[];
  chapters?: ChapterInput[];
  motionPeaks?: MotionPeakInput[];
  viewerClips?: ViewerClipBoost[];
}

export interface FusionPipelineOutput {
  moments: FusionCandidate[];
  reviewMoments: FusionCandidate[];
  totalAnchorsDiscovered: number;
  totalFusedCandidates: number;
  signalsUsed: SignalSource[];
  timelineSeries: TimelineSignalPoint[];
  audit?: SelectionAudit[];
}

const BIN_SEC = 5.0;

interface RawAnchor {
  peakSec: number;
  startSec: number;
  endSec: number;
  origin: SignalSource;
  strength: number; // 0..1
  titleHint?: string;
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

export function intervalIoU(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const inter = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  if (inter <= 0) return 0;
  const union = Math.max(aEnd, bEnd) - Math.min(aStart, bStart);
  return union > 0 ? inter / union : 0;
}

/**
 * OpenShorts-style word-level boundary snapping with fallback to segment boundaries.
 * Never cuts mid-word when word timestamps are available.
 */
export function snapBoundariesToWords(
  rawStart: number,
  rawEnd: number,
  segments: TimedSegment[],
  minDur: number,
  maxDur: number,
  totalDur: number,
  voiceValleys?: VoiceValley[]
): { startSec: number; endSec: number } {
  const words: Array<{ startSec: number; endSec: number }> = [];
  for (const s of segments) {
    if (Array.isArray(s.words) && s.words.length > 0) {
      for (const w of s.words) {
        words.push({ startSec: w.startMs / 1000, endSec: w.endMs / 1000 });
      }
    } else {
      words.push({ startSec: s.startSec, endSec: s.endSec });
    }
  }

  if (words.length === 0) {
    const startSec = Math.max(0, Math.min(totalDur - minDur, rawStart));
    const endSec = Math.min(totalDur, Math.max(startSec + minDur, Math.min(startSec + maxDur, rawEnd)));
    return { startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)) };
  }

  const searchWin = 2.0;
  let snappedStart = rawStart;
  let bestStartDist = Infinity;
  for (let i = 0; i < words.length; i++) {
    const d = Math.abs(words[i].startSec - rawStart);
    if (d <= searchWin && d < bestStartDist) {
      bestStartDist = d;
      const prevEnd = i > 0 ? words[i - 1].endSec : 0;
      const gap = Math.max(0, words[i].startSec - prevEnd);
      const lead = Math.min(0.35, gap / 2);
      snappedStart = Math.max(0, words[i].startSec - lead);
    }
  }

  let snappedEnd = rawEnd;
  let bestEndDist = Infinity;
  for (let i = 0; i < words.length; i++) {
    // If rawEnd falls mid-word, prefer completing the active word forward rather than truncating it
    const midWord = words[i].startSec < rawEnd && rawEnd < words[i].endSec;
    const d = midWord ? 0 : Math.abs(words[i].endSec - rawEnd);
    if (d <= searchWin && d < bestEndDist) {
      bestEndDist = d;
      const nextStart = i + 1 < words.length ? words[i + 1].startSec : totalDur;
      const gap = Math.max(0, nextStart - words[i].endSec);
      const tail = Math.min(0.45, gap / 2);
      snappedEnd = Math.min(totalDur, words[i].endSec + tail);
    }
  }

  if (snappedEnd - snappedStart < minDur) {
    const targetEnd = Math.min(totalDur, snappedStart + minDur);
    const extWord = words.find((w) => w.endSec >= targetEnd && w.endSec - snappedStart <= maxDur);
    snappedEnd = extWord ? Math.min(totalDur, extWord.endSec + 0.2) : targetEnd;
  }

  if (snappedEnd - snappedStart > maxDur) {
    const capEnd = snappedStart + maxDur;
    const earlier = [...words].reverse().find((w) => w.endSec <= capEnd && w.endSec - snappedStart >= minDur);
    snappedEnd = earlier ? Math.min(totalDur, earlier.endSec + 0.2) : capEnd;
  }

  snappedStart = Math.max(0, snappedStart);
  snappedEnd = Math.min(totalDur, Math.max(snappedStart + 4, snappedEnd));

  if (voiceValleys && voiceValleys.length > 0) {
    const vSnapped = snapRangeToVoiceValleys(snappedStart, snappedEnd, voiceValleys, totalDur);
    if (vSnapped.endSec - vSnapped.startSec >= minDur && vSnapped.endSec - vSnapped.startSec <= maxDur) {
      snappedStart = vSnapped.startSec;
      snappedEnd = vSnapped.endSec;
    }
  }

  return {
    startSec: Number(snappedStart.toFixed(2)),
    endSec: Number(snappedEnd.toFixed(2)),
  };
}

const DANGLING_OPENER_RE =
  /^(?:he|she|it|they|them|his|her|its|their|that|this|those|these|which|so|but|and\s+then|because)\b/i;

function startsWithDanglingPronoun(text: string): boolean {
  const clean = text.replace(/^["'“‘(\[\s]+/, '').trim();
  if (!clean) return false;
  return DANGLING_OPENER_RE.test(clean);
}

function extractHookSentence(
  winSegs: TimedSegment[],
  openingText: string,
  promptKeywords: string[]
): string {
  const candidates = winSegs
    .map((s) => s.text.replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 12);
  if (candidates.length === 0) {
    return openingText.replace(/\s+/g, ' ').trim().slice(0, 110);
  }
  const scored = candidates.map((t, idx) => {
    let score = idx <= 1 ? 2.5 : 0; // strongly prefer opening lines
    if (/\?/.test(t)) score += 3;
    if (/\b\d+(?:%|x|k|m|b)?\b/i.test(t)) score += 2;
    if (/\b(never|always|secret|truth|mistake|wrong|stop|wait|why|how|nobody|everyone)\b/i.test(t)) score += 2.2;
    if (isExcitementText(t, promptKeywords)) score += 2;
    if (startsWithDanglingPronoun(t)) score -= 2;
    if (t.length >= 24 && t.length <= 105) score += 1;
    return { t, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]?.t || openingText;
  return best.length > 110 ? `${best.slice(0, 107).trimEnd()}...` : best;
}

/**
 * Two-sided Page-Hinkley / CUSUM online change-point detector.
 * Returns indices where the cumulative deviation from the running mean shifts regimes.
 */
export function detectChangePointsCUSUM(
  series: number[],
  threshold = 1.6,
  drift = 0.25
): number[] {
  if (series.length < 4) return [];
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const variance = series.reduce((a, b) => a + (b - mean) ** 2, 0) / series.length;
  const std = Math.max(0.05, Math.sqrt(variance));

  let gPos = 0;
  let gNeg = 0;
  const cps: number[] = [];

  for (let i = 0; i < series.length; i++) {
    const z = (series[i] - mean) / std;
    gPos = Math.max(0, gPos + z - drift);
    gNeg = Math.max(0, gNeg - z - drift);
    if (gPos > threshold || gNeg > threshold) {
      cps.push(i);
      gPos = 0;
      gNeg = 0;
    }
  }
  return cps;
}

/**
 * Maximal Marginal Relevance (MMR) lexical diversity reranker.
 * Keeps top-scored clips while pushing near-duplicate topics down so final clips cover distinct hooks.
 */
export function applyMMRDiversity(
  candidates: FusionCandidate[],
  lambda = 0.72
): FusionCandidate[] {
  if (candidates.length <= 2) return candidates;
  const tokenize = (text: string): Set<string> =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    );
  const jaccard = (a: Set<string>, b: Set<string>): number => {
    if (a.size === 0 || b.size === 0) return 0;
    let inter = 0;
    for (const w of a) if (b.has(w)) inter += 1;
    return inter / (a.size + b.size - inter);
  };

  const tokenCache = new Map<string, Set<string>>();
  for (const c of candidates) {
    tokenCache.set(c.id, tokenize(`${c.hookSentence || ''} ${c.text.slice(0, 260)}`));
  }

  const remaining = [...candidates];
  const selected: FusionCandidate[] = [];
  const first = remaining.shift()!;
  selected.push(first);

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const normScore = cand.viralScore99 / 99;
      const candToks = tokenCache.get(cand.id)!;
      let maxSim = 0;
      for (const s of selected) {
        const sim = jaccard(candToks, tokenCache.get(s.id)!);
        if (sim > maxSim) maxSim = sim;
      }
      const mmr = lambda * normScore - (1 - lambda) * maxSim;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    selected.push(remaining.splice(bestIdx, 1)[0]);
  }
  return selected;
}

/**
 * Expands [rawStart, rawEnd] around peakSec using 0.25s audio silence flags (>= 0.75s pause),
 * CUSUM acoustic regime shifts, and chat decay so setup & reaction aftermath are preserved.
 */
function expandContextWindow(
  peakSec: number,
  rawStart: number,
  rawEnd: number,
  minDur: number,
  maxDur: number,
  totalDur: number,
  audio?: AudioPrescanResult | null,
  chat?: ChatReplayAnalysis | null
): { startSec: number; endSec: number } {
  let start = Math.max(0, rawStart);
  let end = Math.min(totalDur, rawEnd);

  // Use 0.25s silence map to find natural pauses near start and end
  if (audio?.available && audio.silenceQuarterSec.length > 0) {
    const sFlags = audio.silenceQuarterSec;
    let foundPauseStart = false;
    const minStartIdx = Math.max(0, Math.floor((peakSec - maxDur * 0.65) * 4));
    const curStartIdx = Math.max(0, Math.floor(start * 4));
    for (let idx = curStartIdx; idx >= minStartIdx + 2; idx--) {
      if (sFlags[idx] && sFlags[idx - 1] && sFlags[idx - 2]) {
        start = Math.max(0, (idx + 1) * 0.25);
        foundPauseStart = true;
        break;
      }
    }

    let foundPauseEnd = false;
    const maxEndIdx = Math.min(sFlags.length - 1, Math.ceil((peakSec + maxDur * 0.6) * 4));
    const curEndIdx = Math.min(sFlags.length - 1, Math.ceil(end * 4));
    for (let idx = curEndIdx; idx <= maxEndIdx - 2; idx++) {
      if (sFlags[idx] && sFlags[idx + 1] && sFlags[idx + 2]) {
        end = Math.min(totalDur, idx * 0.25);
        foundPauseEnd = true;
        break;
      }
    }

    // CUSUM change-point fallback on audio excitement when no silence gap was found
    if ((!foundPauseStart || !foundPauseEnd) && audio.bins.length >= 6) {
      const winStart = Math.max(0, peakSec - maxDur * 0.65);
      const winEnd = Math.min(totalDur, peakSec + maxDur * 0.6);
      const localBins = audio.bins.filter((b) => b.startSec >= winStart && b.startSec <= winEnd);
      if (localBins.length >= 5) {
        const cps = detectChangePointsCUSUM(localBins.map((b) => b.excitement), 1.4, 0.22);
        if (cps.length > 0) {
          if (!foundPauseStart) {
            const beforePeak = cps
              .map((idx) => localBins[idx].startSec)
              .filter((t) => t <= peakSec - 2.5 && peakSec - t <= maxDur * 0.65);
            if (beforePeak.length > 0) {
              start = Math.max(0, beforePeak[beforePeak.length - 1]);
            }
          }
          if (!foundPauseEnd) {
            const afterPeak = cps
              .map((idx) => localBins[idx].startSec + BIN_SEC)
              .filter((t) => t >= peakSec + 2.5 && t - start <= maxDur);
            if (afterPeak.length > 0) {
              end = Math.min(totalDur, afterPeak[0]);
            }
          }
        }
      }
    }
  }

  // If chat is still surging (>= 1.5x avg) right after end, extend up to maxDur
  if (chat?.available && chat.bins.length > 0) {
    let binIdx = Math.min(chat.bins.length - 1, Math.floor(end / BIN_SEC));
    while (
      binIdx < chat.bins.length &&
      chat.bins[binIdx].multiple >= 1.5 &&
      (binIdx + 1) * BIN_SEC - start <= maxDur
    ) {
      end = Math.min(totalDur, (binIdx + 1) * BIN_SEC + 3.0);
      binIdx += 1;
    }
  }

  if (end - start < minDur) {
    const deficit = minDur - (end - start);
    start = Math.max(0, start - deficit * 0.5);
    end = Math.min(totalDur, start + minDur);
    if (end - start < minDur) {
      start = Math.max(0, end - minDur);
    }
  }

  if (end - start > maxDur) {
    start = Math.max(0, Math.min(start, peakSec - maxDur * 0.55));
    end = Math.min(totalDur, start + maxDur);
  }

  return { startSec: start, endSec: end };
}

function scoreTranscriptWindow(
  text: string,
  durSec: number,
  promptKeywords: string[]
): { score: number; turns: number; hasExcite: boolean; questions: number; promptHit: boolean } {
  const wordsCount = text.split(/\s+/).filter(Boolean).length;
  const turns = findTurnMarkers(text).length;
  const hasExcite = isExcitementText(text, promptKeywords);
  const questions = (text.match(/\?/g) || []).length;
  const numbers = (text.match(/\b\d+\b/g) || []).length;
  const promptHit = promptKeywords.some((k) => text.toLowerCase().includes(k));
  const wordRate = Math.min(1, wordsCount / Math.max(20, durSec * 2.8));

  const score = Math.min(
    0.99,
    0.22 +
      (hasExcite ? 0.28 : 0) +
      Math.min(0.22, turns * 0.11) +
      Math.min(0.12, questions * 0.06) +
      Math.min(0.08, numbers * 0.04) +
      wordRate * 0.15 +
      (promptHit ? 0.18 : 0)
  );
  return { score, turns, hasExcite, questions, promptHit };
}

/**
 * Executes the full high-recall multi-stage discovery & fusion pipeline across any stream duration.
 */

const AUTO_KEYWORD_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'are', 'was', 'were', 'have', 'has',
  'had', 'not', 'but', 'what', 'all', 'can', 'her', 'his', 'she', 'him', 'out', 'use', 'how',
  'who', 'its', 'about', 'into', 'just', 'like', 'know', 'take', 'people', 'year', 'good', 'some',
  'could', 'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'over', 'think',
  'also', 'back', 'after', 'well', 'way', 'even', 'want', 'because', 'any', 'these', 'give', 'most',
  'really', 'right', 'going', 'yeah', 'yes', 'okay', 'bro', 'man', 'guys', 'literally', 'actually',
  'thing', 'things', 'something', 'gonna', 'wanna', 'kinda', 'sort', 'there', 'here', 'from', 'they',
  'their', 'been', 'being', 'will', 'would', 'should', 'make', 'made', 'said', 'says', 'very', 'much',
  'more', 'wait', 'look', 'oh', 'uh', 'um', 'ah', 'hey', 'let', 'lets', 'got', 'get', 'getting',
]);

/**
 * Automatically extract the most salient, context-specific keywords from a stream transcript.
 * Scores tokens by frequency and cross-window burstiness so domain/topic terms surface cleanly
 * without relying on hardcoded generic phrases.
 */
export function autoExtractStreamKeywords(segments: TimedSegment[], maxKeywords = 10): string[] {
  if (!segments || segments.length === 0 || maxKeywords <= 0) return [];
  const counts = new Map<string, number>();
  const excitedCounts = new Map<string, number>();

  for (const seg of segments) {
    const rawText = (seg.text || '').toLowerCase();
    if (!rawText) continue;
    const excited = isExcitementText(rawText) || /[!?]{1,}/.test(rawText);
    const words = rawText.replace(/[^a-z0-9\s'-]/g, ' ').split(/\s+/);
    const seenInSeg = new Set<string>();
    for (const rawWord of words) {
      const w = rawWord.replace(/^['-]+|['-]+$/g, '');
      if (w.length < 4 || AUTO_KEYWORD_STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
      if (seenInSeg.has(w)) continue;
      seenInSeg.add(w);
      counts.set(w, (counts.get(w) ?? 0) + 1);
      if (excited) {
        excitedCounts.set(w, (excitedCounts.get(w) ?? 0) + 1);
      }
    }
  }

  if (counts.size === 0) return [];
  const totalSegs = segments.length;
  const minFreq = totalSegs >= 12 ? 2 : 1;
  const maxDocRatio = totalSegs >= 6 ? 0.42 : 1.0;
  const scored: Array<{ word: string; score: number }> = [];
  for (const [word, freq] of counts.entries()) {
    if (freq < minFreq) continue;
    // Skip ubiquitous filler/boilerplate repeated across most of the stream
    if (freq / totalSegs > maxDocRatio) continue;
    const ex = excitedCounts.get(word) ?? 0;
    const idf = Math.log(1 + totalSegs / (1 + freq));
    // Favor salient topic terms that cluster around energetic moments rather than uniform chatter
    const score = freq * idf * (1 + Math.min(2.0, ex * 0.65)) + Math.min(2.5, word.length * 0.1);
    scored.push({ word, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxKeywords).map((item) => item.word);
}

export function runHighRecallMomentFusion(input: FusionPipelineInput): FusionPipelineOutput {
  const durationSec = Math.max(30, input.durationSec);
  const targetDur = Math.max(15, Math.min(90, Math.round(input.targetDurationSec || 32)));
  const minDur = Math.max(15, Math.round(targetDur * 0.6));
  const maxDur = Math.min(95, Math.round(targetDur * 1.65));
  const explicitKeywords = (input.promptKeywords ?? [])
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  const promptKeywords = explicitKeywords.length > 0
    ? explicitKeywords
    : autoExtractStreamKeywords(input.segments, 10);

  const signalsUsed: SignalSource[] = [];
  if (input.chat?.available) signalsUsed.push('chat');
  if (input.audio?.available) signalsUsed.push('audio');
  if (input.segments.length > 0) signalsUsed.push('transcript');
  if ((input.heatmap?.length ?? 0) > 0) signalsUsed.push('heatmap');
  if ((input.motionPeaks?.length ?? 0) > 0) signalsUsed.push('motion');
  if ((input.chapters?.length ?? 0) > 0) signalsUsed.push('chapter');
  if ((input.viewerClips?.length ?? 0) > 0) signalsUsed.push('viewer-clip');

  const anchors: RawAnchor[] = [];

  // 1) Chat burst anchors (no cutoff across entire VOD)
  if (input.chat?.available) {
    for (const b of input.chat.bins) {
      if (b.isSpike || b.excitement >= 0.45) {
        anchors.push({
          peakSec: b.startSec + BIN_SEC / 2,
          startSec: Math.max(0, b.startSec - targetDur * 0.55),
          endSec: Math.min(durationSec, b.startSec + targetDur * 0.45),
          origin: 'chat',
          strength: b.excitement,
        });
      }
    }
  }

  // 2) Audio dynamics anchors (rolling-median peaks + 2s/16s reaction bursts)
  if (input.audio?.available) {
    for (const b of input.audio.bins) {
      if (b.isPeak || b.excitement >= 0.45) {
        anchors.push({
          peakSec: b.startSec + BIN_SEC / 2,
          startSec: Math.max(0, b.startSec - targetDur * 0.45),
          endSec: Math.min(durationSec, b.startSec + targetDur * 0.55),
          origin: 'audio',
          strength: b.excitement,
        });
      }
    }
  }

  // 3) YouTube Most-Replayed heatmap anchors (recall-first threshold >= 0.40)
  if (input.heatmap && input.heatmap.length > 0) {
    for (const h of input.heatmap) {
      if (h.value >= 0.4) {
        const peak = (h.start_time + h.end_time) / 2;
        anchors.push({
          peakSec: peak,
          startSec: Math.max(0, peak - targetDur * 0.35),
          endSec: Math.min(durationSec, peak + targetDur * 0.65),
          origin: 'heatmap',
          strength: Math.min(1, h.value),
        });
      }
    }
  }

  // 4) Full-Stream Transcript Sliding Windows (NO early cutoff — scans 100% of 6–7+ hour streams)
  if (input.segments.length > 0) {
    const stride = Math.max(12, Math.round(targetDur * 0.65));
    let segCursor = 0;
    for (let winStart = 0; winStart + 10 < durationSec; winStart += stride) {
      const winEnd = Math.min(durationSec, winStart + targetDur);
      while (segCursor < input.segments.length && input.segments[segCursor].endSec < winStart) {
        segCursor += 1;
      }
      const winSegs: TimedSegment[] = [];
      for (let j = segCursor; j < input.segments.length; j++) {
        const s = input.segments[j];
        if (s.startSec > winEnd) break;
        if (s.endSec >= winStart) winSegs.push(s);
      }
      if (winSegs.length === 0) continue;

      const text = winSegs.map((s) => s.text).join(' ').trim();
      if (text.split(/\s+/).filter(Boolean).length < 8) continue;

      const evalRes = scoreTranscriptWindow(text, winEnd - winStart, promptKeywords);
      if (evalRes.score >= 0.22 || evalRes.hasExcite || evalRes.turns > 0 || evalRes.promptHit) {
        anchors.push({
          peakSec: (winStart + winEnd) / 2,
          startSec: winStart,
          endSec: winEnd,
          origin: 'transcript',
          strength: evalRes.score,
        });
      }
    }
  }

  // 5) Local motion peaks
  if (input.motionPeaks && input.motionPeaks.length > 0) {
    for (const mp of input.motionPeaks) {
      const norm = Math.min(1, mp.intensity / 18);
      if (norm >= 0.45) {
        anchors.push({
          peakSec: mp.sec,
          startSec: Math.max(0, mp.sec - targetDur * 0.4),
          endSec: Math.min(durationSec, mp.sec + targetDur * 0.6),
          origin: 'motion',
          strength: norm,
        });
      }
    }
  }

  // 6) Chapters (additive anchors, never the sole limit)
  if (input.chapters && input.chapters.length > 0) {
    for (const ch of input.chapters) {
      anchors.push({
        peakSec: Math.min(durationSec, ch.start_time + targetDur * 0.35),
        startSec: Math.max(0, ch.start_time),
        endSec: Math.min(durationSec, ch.start_time + targetDur),
        origin: 'chapter',
        strength: 0.55,
        titleHint: ch.title,
      });
    }
  }

  // 7) Twitch Viewer Clips (OpenShorts promote_hot_windows pattern)
  if (input.viewerClips && input.viewerClips.length > 0) {
    const maxViews = Math.max(10, input.viewerClips[0]?.views || 10);
    for (const vc of input.viewerClips.slice(0, 30)) {
      const mid = (vc.startSec + vc.endSec) / 2;
      const strength = Math.min(0.98, Math.max(0.58, 0.55 + Math.log10(vc.views + 1) / Math.log10(maxViews + 10) * 0.4));
      anchors.push({
        peakSec: mid,
        startSec: Math.max(0, vc.startSec - 4),
        endSec: Math.min(durationSec, Math.max(vc.endSec, vc.startSec + targetDur)),
        origin: 'viewer-clip',
        strength,
        titleHint: vc.title,
      });
    }
  }

  // Fallback ONLY if every single rich signal produced 0 anchors
  if (anchors.length === 0) {
    const seed = stableHash(input.sourceKey);
    const usableSpan = Math.max(targetDur, durationSec - targetDur);
    const count = Math.min(input.maxClips, 6);
    for (let i = 0; i < count; i++) {
      const ratio = count === 1 ? 0.15 : (i + 0.14 + ((seed % 17) / 100)) / count;
      const startSec = Math.max(0, Math.min(usableSpan, Math.round(usableSpan * Math.min(0.92, ratio))));
      const endSec = Math.min(durationSec, startSec + targetDur);
      anchors.push({
        peakSec: (startSec + endSec) / 2,
        startSec,
        endSec,
        origin: 'chapter',
        strength: 0.5,
      });
    }
  }

  // Stage 4: Merge nearby anchors across signals (proximity <= 18s)
  const sortedAnchors = [...anchors].sort((a, b) => b.strength - a.strength);
  const clusters: Array<{
    peakSec: number;
    startSec: number;
    endSec: number;
    origins: Set<SignalSource>;
    titleHint?: string;
  }> = [];

  for (const anc of sortedAnchors) {
    const existing = clusters.find(
      (c) =>
        Math.abs(c.peakSec - anc.peakSec) <= 18 ||
        intervalIoU(c.startSec, c.endSec, anc.startSec, anc.endSec) >= 0.45
    );
    if (existing) {
      existing.origins.add(anc.origin);
      existing.startSec = Math.min(existing.startSec, anc.startSec);
      existing.endSec = Math.max(existing.endSec, anc.endSec);
      if (!existing.titleHint && anc.titleHint) existing.titleHint = anc.titleHint;
    } else {
      clusters.push({
        peakSec: anc.peakSec,
        startSec: anc.startSec,
        endSec: anc.endSec,
        origins: new Set([anc.origin]),
        titleHint: anc.titleHint,
      });
    }
  }

  // Stage 3, 5 & 7: Expand context, snap boundaries, and compute multi-signal corroboration score
  const scored: FusionCandidate[] = clusters.map((cl) => {
    const expanded = expandContextWindow(
      cl.peakSec,
      cl.startSec,
      cl.endSec,
      minDur,
      maxDur,
      durationSec,
      input.audio,
      input.chat
    );
    let snapped = snapBoundariesToWords(
      expanded.startSec,
      expanded.endSec,
      input.segments,
      minDur,
      maxDur,
      durationSec,
      input.voiceValleys
    );

    // STANDS ALONE context guard: avoid opening mid-thought on a dangling pronoun
    let winSegs = input.segments.filter(
      (s) => s.endSec >= snapped.startSec && s.startSec <= snapped.endSec
    );
    let danglingOpener = startsWithDanglingPronoun(winSegs[0]?.text || '');
    if (danglingOpener) {
      const priorSeg = [...input.segments]
        .reverse()
        .find(
          (s) =>
            s.endSec <= snapped.startSec + 0.4 &&
            s.startSec >= Math.max(0, snapped.startSec - 12) &&
            snapped.endSec - s.startSec <= maxDur + 6 &&
            !startsWithDanglingPronoun(s.text)
        );
      if (priorSeg) {
        snapped = {
          startSec: Number(Math.max(0, priorSeg.startSec - 0.25).toFixed(2)),
          endSec: snapped.endSec,
        };
        winSegs = input.segments.filter(
          (s) => s.endSec >= snapped.startSec && s.startSec <= snapped.endSec
        );
        danglingOpener = false;
      }
    }

    // AutoClip Phase 1 boundary hygiene: absorb bare causal cold-open connectors & trim dangling tails
    const hygiene = applyBoundaryHygiene(
      input.segments,
      snapped.startSec,
      snapped.endSec,
      durationSec
    );
    if (hygiene.absorbedColdOpen || hygiene.trimmedTailReason) {
      snapped = { startSec: hygiene.startSec, endSec: hygiene.endSec };
      winSegs = input.segments.filter(
        (s) => s.endSec >= snapped.startSec && s.startSec <= snapped.endSec
      );
      if (hygiene.absorbedColdOpen) danglingOpener = false;
    }
    const text = winSegs.map((s) => s.text).join(' ').trim();

    const subscores: Partial<Record<SignalSource, number>> = {};

    if (input.chat?.available) {
      const cBins = input.chat.bins.filter(
        (b) => b.startSec + BIN_SEC >= snapped.startSec && b.startSec <= snapped.endSec
      );
      if (cBins.length > 0) {
        subscores.chat = Math.max(...cBins.map((b) => b.excitement));
      }
    }

    if (input.audio?.available) {
      const aBins = input.audio.bins.filter(
        (b) => b.startSec + BIN_SEC >= snapped.startSec && b.startSec <= snapped.endSec
      );
      if (aBins.length > 0) {
        subscores.audio = Math.max(...aBins.map((b) => b.excitement));
      }
    }

    if (input.heatmap && input.heatmap.length > 0) {
      const hPts = input.heatmap.filter(
        (h) => h.end_time >= snapped.startSec && h.start_time <= snapped.endSec
      );
      if (hPts.length > 0) {
        subscores.heatmap = Math.min(1, Math.max(...hPts.map((h) => h.value)));
      }
    }

    if (winSegs.length > 0 && text.length > 0) {
      subscores.transcript = scoreTranscriptWindow(
        text,
        snapped.endSec - snapped.startSec,
        promptKeywords
      ).score;
    }

    if (input.motionPeaks && input.motionPeaks.length > 0) {
      const mPts = input.motionPeaks.filter(
        (m) => m.sec >= snapped.startSec && m.sec <= snapped.endSec
      );
      if (mPts.length > 0) {
        subscores.motion = Math.min(
          1,
          mPts.reduce((acc, p) => acc + Math.min(1, p.intensity / 18), 0) / mPts.length
        );
      }
    }

    if (cl.origins.has('chapter') && Object.keys(subscores).length === 0) {
      subscores.chapter = 0.55;
    }

    const vals = Object.values(subscores).filter((v): v is number => typeof v === 'number');
    const maxSub = vals.length > 0 ? Math.max(...vals) : 0.45;
    const meanSub = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0.45;

    const corroboratingSignals = (Object.entries(subscores) as Array<[SignalSource, number]>)
      .filter(([, v]) => v >= 0.35)
      .map(([k]) => k);

    // 60/40 max-mean fusion + corroboration bonus (0.08 per additional agreeing signal)
    const corroborationBonus = Math.min(0.2, Math.max(0, corroboratingSignals.length - 1) * 0.08);

    // First-3s hook check (reel-runbook principle) + STANDS ALONE check
    const openingText = winSegs
      .filter((s) => s.startSec <= snapped.startSec + 4.5)
      .map((s) => s.text)
      .join(' ');
    const hasHookSignal = isExcitementText(openingText, promptKeywords) || /\?/.test(openingText);
    const hookBonus = hasHookSignal ? 0.05 : 0;
    const standalonePenalty = danglingOpener ? -0.07 : 0;

    // 1D Dilated Temporal Convolutional Network (TCN) narrative arc scorer around peakSec
    const seqSteps: TemporalStepFeatures[] = [];
    for (let offset = -30; offset <= 30; offset += BIN_SEC) {
      const bStart = cl.peakSec + offset - BIN_SEC * 0.5;
      const bEnd = bStart + BIN_SEC;
      const aBin = input.audio?.available
        ? input.audio.bins.find((b) => b.startSec + BIN_SEC >= bStart && b.startSec <= bEnd)
        : undefined;
      const cBin = input.chat?.available
        ? input.chat.bins.find((b) => b.startSec + BIN_SEC >= bStart && b.startSec <= bEnd)
        : undefined;
      const hPts = input.heatmap?.filter((h) => h.end_time >= bStart && h.start_time <= bEnd) ?? [];
      const heatStep = hPts.length > 0 ? Math.max(...hPts.map((h) => h.value)) : 0;
      const mPts = input.motionPeaks?.filter((m) => m.sec >= bStart && m.sec <= bEnd) ?? [];
      const motionStep =
        mPts.length > 0
          ? Math.min(1, mPts.reduce((acc, p) => acc + Math.min(1, p.intensity / 18), 0) / mPts.length)
          : 0;
      const stepText = winSegs
        .filter((s) => s.endSec >= bStart && s.startSec <= bEnd)
        .map((s) => s.text)
        .join(' ');
      const txStep = stepText ? scoreTranscriptWindow(stepText, BIN_SEC, promptKeywords).score : 0;
      seqSteps.push({
        audio: aBin?.excitement ?? (subscores.audio ?? 0) * 0.4,
        chat: cBin?.excitement ?? (subscores.chat ?? 0) * 0.4,
        transcript: txStep,
        motion: motionStep,
        prosody: aBin?.pitchExcitement ?? 0,
        heatmap: heatStep,
      });
    }
    const tcnPred = runTemporalTcnHighlightScorer(seqSteps);
    const tcnBonus =
      tcnPred.patternLabel === 'buildup-payoff' || tcnPred.arcProb01 >= 0.72
        ? 0.03
        : 0;

    const combined01 = Math.min(
      0.99,
      Math.max(0.35, 0.6 * maxSub + 0.4 * meanSub + corroborationBonus + hookBonus + standalonePenalty + tcnBonus)
    );
    const viralScore99 = Math.max(45, Math.min(99, Math.round(combined01 * 100)));
    const tier: FusionCandidate['tier'] =
      viralScore99 >= 75 ? 'top' : viralScore99 >= 58 ? 'strong' : 'review';

    const hookSentence = extractHookSentence(winSegs, openingText, promptKeywords);

    // Cold-open hook candidate: loudest/most exciting 2s inside [peak - 15s, peak - 2s]
    let coldOpenHookSec: number | undefined;
    if (input.audio?.available) {
      const hookWin = input.audio.bins.filter(
        (b) =>
          b.startSec >= Math.max(snapped.startSec, cl.peakSec - 15) &&
          b.startSec <= Math.max(snapped.startSec + 1, cl.peakSec - 2)
      );
      if (hookWin.length > 0) {
        const bestHook = [...hookWin].sort((a, b) => b.rmsDb - a.rmsDb)[0];
        coldOpenHookSec = bestHook.startSec;
      }
    }

    const chatBinsInWin =
      input.chat?.available
        ? input.chat.bins.filter((b) => b.startSec + BIN_SEC >= snapped.startSec && b.startSec <= snapped.endSec)
        : [];
    const dominantChatReaction = chatBinsInWin.find((b) => b.dominantReaction)?.dominantReaction;

    const reasonTags: string[] = [];
    if (corroboratingSignals.length >= 2) reasonTags.push(`${corroboratingSignals.length}-Signal Match`);
    if ((subscores.chat ?? 0) >= 0.5) {
      reasonTags.push(dominantChatReaction ? `Chat ${dominantChatReaction.toUpperCase()} Burst` : 'Chat Velocity Spike');
    }
    if ((subscores.audio ?? 0) >= 0.55) reasonTags.push('Audio Dynamics Peak');
    if ((subscores.heatmap ?? 0) >= 0.6) reasonTags.push('Most Replayed Peak');
    if ((subscores.transcript ?? 0) >= 0.6 || hasHookSignal) reasonTags.push('Strong Spoken Hook');
    if (danglingOpener) reasonTags.push('Needs Context Check');
    if (tcnPred.patternLabel === 'buildup-payoff') reasonTags.push('TCN Build-Up Arc');
    if (cl.titleHint) reasonTags.push('Chapter Anchor');
    if (reasonTags.length === 0) reasonTags.push('Balanced Highlight');

    const whyViral = hookSentence
      ? `${hasHookSignal ? 'Strong opening hook' : 'Self-contained insight'}: "${hookSentence}" (${reasonTags.slice(0, 3).join(' • ')})`
      : reasonTags.join(' • ');

    const audioEnergy = Number((subscores.audio ?? Math.max(0.32, combined01 * 0.85)).toFixed(2));
    const motionDelta = Number((subscores.motion ?? Math.max(0.3, combined01 * 0.8)).toFixed(2));
    const chatVelocity = Number((subscores.chat ?? Math.max(0.28, combined01 * 0.78)).toFixed(2));
    const transcriptExcitement = Number((subscores.transcript ?? Math.max(0.3, combined01 * 0.82)).toFixed(2));
    const entGate = evaluateEntertainmentTopic({
      text,
      hookSentence,
      audioEnergy,
      chatVelocity,
      durationSec: snapped.endSec - snapped.startSec,
    });
    if (entGate.verdict === 'GREENLIGHT') {
      reasonTags.push(`Topic: ${entGate.profile}`);
    }

    // Match the best overlapping YouTube/podcast timestamp chapter so captioning knows the exact topic
    let matchedChapter: ChapterInput | undefined;
    let bestChapterOverlap = 0;
    if (input.chapters && input.chapters.length > 0) {
      for (const ch of input.chapters) {
        if (!ch.title || !ch.title.trim()) continue;
        const overlap = Math.max(0, Math.min(snapped.endSec, ch.end_time) - Math.max(snapped.startSec, ch.start_time));
        if (overlap > bestChapterOverlap) {
          bestChapterOverlap = overlap;
          matchedChapter = ch;
        }
      }
    }
    const chapterTitle = matchedChapter?.title?.trim() || cl.titleHint?.trim() || undefined;
    if (chapterTitle && !reasonTags.some((t) => t.startsWith('Chapter:'))) {
      reasonTags.push(`Chapter: ${chapterTitle.slice(0, 40)}`);
    }

    return {
      id: `mom_${stableHash(`${input.sourceKey}:${snapped.startSec}`).toString(36)}`,
      startSec: snapped.startSec,
      endSec: snapped.endSec,
      peakSec: Number(cl.peakSec.toFixed(2)),
      durationSec: Number(Math.max(8, snapped.endSec - snapped.startSec).toFixed(2)),
      text,
      segments: winSegs,
      subscores,
      corroboratingSignals,
      viralScore99,
      audioEnergy,
      motionDelta,
      chatVelocity,
      entertainmentVerdict: entGate.verdict,
      entertainmentProfile: entGate.profile,
      transcriptExcitement,
      tier,
      coldOpenHookSec,
      hookSentence,
      chapterTitle,
      chapterStartSec: matchedChapter?.start_time,
      chapterEndSec: matchedChapter?.end_time,
      whyViral,
      reasonTags,
      dominantChatReaction,
      tcnArcProb: tcnPred.arcProb01,
      tcnPattern: tcnPred.patternLabel,
      absorbedColdOpen: hygiene.absorbedColdOpen || undefined,
      trimmedTailReason: hygiene.trimmedTailReason,
    };
  });

  // Downsample multi-signal timeline into <= 120 points for UI Activity Chart
  const numBuckets = Math.min(120, Math.max(12, Math.ceil(durationSec / Math.max(5, durationSec / 120))));
  const bucketSec = durationSec / numBuckets;
  const timelineSeries: TimelineSignalPoint[] = Array.from({ length: numBuckets }, (_, bi) => {
    const t0 = bi * bucketSec;
    const t1 = t0 + bucketSec;
    const mid = (t0 + t1) / 2;

    let chatVal = 0;
    if (input.chat?.available) {
      const cBins = input.chat.bins.filter((b) => b.startSec + BIN_SEC >= t0 && b.startSec <= t1);
      if (cBins.length > 0) chatVal = Math.max(...cBins.map((b) => b.excitement));
    }

    let audioVal = 0;
    if (input.audio?.available) {
      const aBins = input.audio.bins.filter((b) => b.startSec + BIN_SEC >= t0 && b.startSec <= t1);
      if (aBins.length > 0) audioVal = Math.max(...aBins.map((b) => b.excitement));
    }

    let heatVal = 0;
    if (input.heatmap && input.heatmap.length > 0) {
      const hPts = input.heatmap.filter((h) => h.end_time >= t0 && h.start_time <= t1);
      if (hPts.length > 0) heatVal = Math.max(...hPts.map((h) => h.value));
    }

    let txVal = 0;
    if (input.segments.length > 0) {
      const tSegs = input.segments.filter((s) => s.endSec >= t0 && s.startSec <= t1);
      if (tSegs.length > 0) {
        const joined = tSegs.map((s) => s.text).join(' ');
        txVal = scoreTranscriptWindow(joined, bucketSec, promptKeywords).score;
      }
    }

    return {
      tSec: Number(mid.toFixed(1)),
      chat: Number(chatVal.toFixed(3)),
      audio: Number(audioVal.toFixed(3)),
      heatmap: Number(heatVal.toFixed(3)),
      transcript: Number(txVal.toFixed(3)),
    };
  });

  // Stage 6: Post-scoring Greedy NMS (never drop before scoring!)
  const minPeakGap = Math.max(25, targetDur * 0.75);
  const rankedAll = [...scored].sort((a, b) => b.viralScore99 - a.viralScore99);
  const nmsKept: FusionCandidate[] = [];
  const audit: SelectionAudit[] = [];

  for (const cand of rankedAll) {
    const conflicts = nmsKept.some(
      (k) =>
        Math.abs(k.peakSec - cand.peakSec) < minPeakGap ||
        intervalIoU(k.startSec, k.endSec, cand.startSec, cand.endSec) > 0.35 ||
        overlapContainmentRatio(k.startSec, k.endSec, cand.startSec, cand.endSec) >
          BOUNDARY_HYGIENE_CONSTANTS.OVERLAP_CONTAINMENT_MAX
    );
    if (!conflicts) {
      nmsKept.push(cand);
    } else {
      audit.push({
        candidateId: cand.id,
        startSec: cand.startSec,
        endSec: cand.endSec,
        viralScore99: cand.viralScore99,
        disposition: 'filtered_overlap',
        reason: 'Overlaps a higher-scoring clip (IoU > 0.35 or containment > 80%)',
        absorbedColdOpen: cand.absorbedColdOpen,
        trimmedTailReason: cand.trimmedTailReason,
      });
    }
  }

  // Promote ALL non-overlapping 97+/99 elite highlights even when exceeding maxClips,
  // while still filling at least up to maxClips with highest-ranked candidates.
  const ELITE_SCORE_THRESHOLD = 97;
  const eliteMoments = nmsKept.filter((c) => c.viralScore99 >= ELITE_SCORE_THRESHOLD);
  const nonEliteMoments = applyMMRDiversity(
    nmsKept.filter((c) => c.viralScore99 < ELITE_SCORE_THRESHOLD),
    0.72
  );
  const promotedMoments =
    eliteMoments.length >= input.maxClips
      ? eliteMoments
      : [...eliteMoments, ...nonEliteMoments.slice(0, input.maxClips - eliteMoments.length)];
  const promotedIds = new Set(promotedMoments.map((m) => m.id));
  const reviewMoments = nmsKept.filter((c) => !promotedIds.has(c.id));

  for (const m of promotedMoments) {
    audit.push({
      candidateId: m.id,
      startSec: m.startSec,
      endSec: m.endSec,
      viralScore99: m.viralScore99,
      disposition: 'selected',
      reason: m.whyViral || m.reasonTags.join(' • '),
      absorbedColdOpen: m.absorbedColdOpen,
      trimmedTailReason: m.trimmedTailReason,
    });
  }
  for (const m of reviewMoments) {
    audit.push({
      candidateId: m.id,
      startSec: m.startSec,
      endSec: m.endSec,
      viralScore99: m.viralScore99,
      disposition: 'filtered_limit',
      reason: 'Ranked below top clip limit; kept in review pool',
      absorbedColdOpen: m.absorbedColdOpen,
      trimmedTailReason: m.trimmedTailReason,
    });
  }

  return {
    moments: promotedMoments,
    reviewMoments: reviewMoments.slice(0, Math.max(24, input.maxClips * 4)),
    totalAnchorsDiscovered: anchors.length,
    totalFusedCandidates: scored.length,
    signalsUsed,
    timelineSeries,
    audit,
  };
}
