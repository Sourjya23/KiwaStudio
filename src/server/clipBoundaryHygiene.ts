/**
 * Phase 1 Clip Selection Hygiene (ported from AutoClip v1.8.0 `boundaries.py` & `subtitle_highlights.py`).
 *
 * Ensures every discovered viral moment:
 *  1. Never starts on a bare causal cold-open connector ("So...", "That's why...") without its anchor.
 *  2. Never ends on an unanswered next-topic question, bare dangling connector stub, or host prompt.
 *  3. Never ships a short clip heavily contained inside a higher-scoring longer clip (overlap/min > 0.80).
 *  4. Always records a plain-English `SelectionAudit` disposition explaining why it was kept or dropped.
 */

import type { TimedSegment } from '../lib/opusCaptions';

export const BOUNDARY_HYGIENE_CONSTANTS = {
  COLD_OPEN_LEAD_MAX_SEC: 10.0,
  COLD_OPEN_GAP_MAX_SEC: 2.0,
  TRAILING_QUESTION_SEC: 20.0,
  ANSWER_STUB_SEC: 12.0,
  TRAILING_BARE_STUB_MAX_SEC: 2.2,
  TRAILING_HOST_PROMPT_MAX_SEC: 3.2,
  MIN_KEEP_RATIO: 0.58,
  OVERLAP_CONTAINMENT_MAX: 0.80,
} as const;

const COLD_OPEN_CONNECTOR_RE =
  /^(?:>>\s*)?(?:so\b|therefore\b|that'?s why\b|this is why\b|which is why\b|hence\b|so basically\b|所以(?:现在|说|呢|其实)?|因此|这就是为什么|结果就是)/i;

const TRAILING_BARE_STUB_RE =
  /^(?:>>\s*)?(?:so|and|but|well|because|however|therefore|like|um|uh|yeah|right|okay|ok|所以|然后|但是|不过|那么|而且|因为|其实|那|对吧|还有|另外)[,，.。…\s!?？！]*$/i;

const TRAILING_HOST_PROMPT_RE =
  /^(?:>>\s*)?(?:last question|one more question|final question|what do you think|tell me about|let'?s talk about|moving on|next topic|可能你(?:那时候|当时)?|那你(?:当时|觉得|那时候)?|最后一个问题|还有一个问题)/i;

const QUESTION_RE = /(?:\?|？|吗|呢|ですか|ますか|でしょうか)["”」』]?\s*$/;

export type TailTrimReason =
  | 'trailing_question'
  | 'bare_stub'
  | 'host_prompt';

export interface HygieneResult {
  startSec: number;
  endSec: number;
  absorbedColdOpen: boolean;
  trimmedTailReason?: TailTrimReason;
}

/**
 * Overlap containment ratio: `overlap / min(durA, durB)`.
 * Unlike IoU, this catches a short clip fully swallowed inside a longer clip.
 */
export function overlapContainmentRatio(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): number {
  const overlap = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  const minDur = Math.min(Math.max(0.001, aEnd - aStart), Math.max(0.001, bEnd - bStart));
  return overlap / minDur;
}

/**
 * Applies deterministic start/end boundary hygiene to a candidate clip range.
 * Always guards tail trims so at least 58% of the original clip duration is preserved.
 */
export function applyBoundaryHygiene(
  allSegments: TimedSegment[],
  startSec: number,
  endSec: number,
  sourceDurationSec: number
): HygieneResult {
  const originalDur = Math.max(0.001, endSec - startSec);
  const minEndForGuard = (s: number) => s + originalDur * BOUNDARY_HYGIENE_CONSTANTS.MIN_KEEP_RATIO;

  let newStart = Math.max(0, startSec);
  let newEnd = Math.min(sourceDurationSec > 0 ? sourceDurationSec : endSec, endSec);
  let absorbedColdOpen = false;
  let trimmedTailReason: TailTrimReason | undefined;

  if (!allSegments.length) {
    return { startSec: newStart, endSec: newEnd, absorbedColdOpen };
  }

  // Find first segment inside [newStart, newEnd]
  const firstIdx = allSegments.findIndex((s) => s.endSec > newStart && s.startSec < newEnd);
  if (firstIdx > 0) {
    const firstSeg = allSegments[firstIdx];
    const prevSeg = allSegments[firstIdx - 1];
    const gap = firstSeg.startSec - prevSeg.endSec;
    const pullback = firstSeg.startSec - prevSeg.startSec;

    // 1. Absorb leading bare causal cold-open connector if tightly attached to prior sentence
    if (
      COLD_OPEN_CONNECTOR_RE.test(firstSeg.text.trim()) &&
      gap <= BOUNDARY_HYGIENE_CONSTANTS.COLD_OPEN_GAP_MAX_SEC &&
      pullback > 0 &&
      pullback <= BOUNDARY_HYGIENE_CONSTANTS.COLD_OPEN_LEAD_MAX_SEC
    ) {
      newStart = Math.max(0, prevSeg.startSec);
      absorbedColdOpen = true;
    }
  }

  // Gather segments inside [newStart, newEnd] for tail checks
  const winSegs = allSegments.filter((s) => s.endSec > newStart && s.startSec < newEnd);
  if (winSegs.length >= 2) {
    const lastSeg = winSegs[winSegs.length - 1];
    const prevSeg = winSegs[winSegs.length - 2];
    const lastDur = Math.max(0, lastSeg.endSec - lastSeg.startSec);
    const lastText = lastSeg.text.trim();

    // 2a. Drop trailing bare dangling stub ("So...", "And...", "But...")
    if (
      TRAILING_BARE_STUB_RE.test(lastText) &&
      lastDur <= BOUNDARY_HYGIENE_CONSTANTS.TRAILING_BARE_STUB_MAX_SEC &&
      prevSeg.endSec >= minEndForGuard(newStart)
    ) {
      newEnd = prevSeg.endSec;
      trimmedTailReason = 'bare_stub';
    }
    // 2b. Drop trailing host prompt ("Last question...", "Moving on...")
    else if (
      TRAILING_HOST_PROMPT_RE.test(lastText) &&
      lastDur <= BOUNDARY_HYGIENE_CONSTANTS.TRAILING_HOST_PROMPT_MAX_SEC &&
      prevSeg.endSec >= minEndForGuard(newStart)
    ) {
      newEnd = prevSeg.endSec;
      trimmedTailReason = 'host_prompt';
    }
    // 2c. Drop trailing unanswered next-topic question within last 20s (answer stub <= 12s)
    else {
      for (let i = winSegs.length - 1; i >= 1; i--) {
        const seg = winSegs[i];
        if (seg.startSec < newEnd - BOUNDARY_HYGIENE_CONSTANTS.TRAILING_QUESTION_SEC) break;
        const txt = seg.text.trim();
        if (QUESTION_RE.test(txt) && newEnd - seg.endSec <= BOUNDARY_HYGIENE_CONSTANTS.ANSWER_STUB_SEC) {
          const cutEnd = winSegs[i - 1].endSec;
          if (cutEnd >= minEndForGuard(newStart)) {
            newEnd = cutEnd;
            trimmedTailReason = 'trailing_question';
          }
          break;
        }
      }
    }
  }

  return {
    startSec: Number(newStart.toFixed(2)),
    endSec: Number(Math.max(newStart + 1, newEnd).toFixed(2)),
    absorbedColdOpen,
    trimmedTailReason,
  };
}
