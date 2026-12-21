/**
 * Deterministic Local Quick-Cut Backup Slicer
 * Ported from `zhouxiaoka/autoclip` (`local_fallback_slicer.py`):
 * When LLM/fusion discovery yields 0 clips on a spoken video, partitions transcript
 * at natural pauses (>= 1.2s) and sentence endings so discovery never returns empty.
 */

import { isExcitementText, type TimedSegment } from '../lib/opusCaptions';
import type { FusionCandidate } from './momentFusion';

const PAUSE_BOUNDARY_SEC = 1.2;

export function buildFallbackClipsFromTranscript(
  segments: TimedSegment[],
  opts?: {
    sourceKey?: string;
    targetDurationSec?: number;
    maxClips?: number;
    totalDurationSec?: number;
  }
): FusionCandidate[] {
  if (!Array.isArray(segments) || segments.length === 0) return [];

  const targetDur = Math.max(15, Math.min(60, opts?.targetDurationSec ?? 32));
  const minDur = Math.max(10, Math.round(targetDur * 0.55));
  const maxDur = Math.min(75, Math.round(targetDur * 1.55));
  const maxClips = Math.max(1, Math.min(12, opts?.maxClips ?? 6));
  const totalDur = Math.max(
    opts?.totalDurationSec ?? 0,
    segments[segments.length - 1]?.endSec ?? 0
  );

  const windows: TimedSegment[][] = [];
  let cur: TimedSegment[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (cur.length === 0) {
      cur.push(seg);
      continue;
    }
    const winDur = seg.endSec - cur[0].startSec;
    const prev = cur[cur.length - 1];
    const gap = seg.startSec - prev.endSec;
    const endsSentence = /[.!?。！？]$/.test(prev.text.trim());

    if (
      (winDur >= targetDur && (gap >= PAUSE_BOUNDARY_SEC || endsSentence)) ||
      winDur > maxDur
    ) {
      windows.push(cur);
      cur = [seg];
    } else {
      cur.push(seg);
    }
  }
  if (cur.length > 0) windows.push(cur);

  const candidates: FusionCandidate[] = [];
  for (let idx = 0; idx < windows.length; idx++) {
    const win = windows[idx];
    const startSec = Number(Math.max(0, win[0].startSec - 0.15).toFixed(2));
    const endSec = Number(
      Math.min(totalDur || win[win.length - 1].endSec + 0.25, win[win.length - 1].endSec + 0.25).toFixed(2)
    );
    const dur = endSec - startSec;
    if (dur < minDur) continue;

    const text = win.map((s) => s.text.trim()).filter(Boolean).join(' ');
    const words = text.split(/\s+/).filter(Boolean).length;
    const wps = words / Math.max(1, dur);
    const densityNorm = Math.max(0, Math.min(1, wps / 3.2));
    const hookNorm = isExcitementText(text) || /\?/.test(win[0]?.text || '') ? 1.0 : 0.35;
    const rawScore = 0.6 * densityNorm + 0.4 * hookNorm;
    const finalScore = Number((0.62 + 0.26 * rawScore).toFixed(3));
    const viralScore99 = Math.round(finalScore * 99);

    candidates.push({
      id: `fb_${idx + 1}_${Math.round(startSec * 10)}`,
      startSec,
      endSec,
      peakSec: Number(((startSec + endSec) / 2).toFixed(2)),
      durationSec: Number(dur.toFixed(2)),
      text,
      segments: win,
      subscores: { transcript: Number(finalScore.toFixed(2)) },
      corroboratingSignals: ['transcript'],
      viralScore99,
      audioEnergy: 0.55,
      motionDelta: 0.5,
      chatVelocity: 0.45,
      transcriptExcitement: Number(finalScore.toFixed(2)),
      tier: viralScore99 >= 76 ? 'strong' : 'review',
      hookSentence: win[0]?.text?.trim() || '',
      reasonTags: ['Local Quick-Cut Fallback'],
      whyViral: 'Recovered via deterministic pause-and-density speech slicer.',
    });
  }

  return candidates.sort((a, b) => b.viralScore99 - a.viralScore99).slice(0, maxClips);
}
