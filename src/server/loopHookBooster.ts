/**
 * Phase 3: Loop-End Trimmer & 2-Second Hook Booster
 * - Scores the opening 2.0s for immediate voice/hook punch (detects slow dead-air onset,
 *   weak greetings like "hey guys welcome back", or dangling pronouns).
 * - Trims dead intro lead and trailing tail pause right up to crisp word boundaries.
 * - Renders a click-free seamless loop seam (40ms fade-in + 80ms fade-out + -14 LUFS / -2.0 dBTP)
 *   and remaps all WordCue timestamps so burned captions remain frame-accurate.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { WordCue } from '../types';
import { FFMPEG, execFileAsync, getPublicClipsDir } from './mediaTools';
import { analyzeAudioSignals, probeMedia } from './opusPerception';

export interface LoopHookDiagnostic {
  hook2sScore: number;
  loopSeamScore: number;
  leadingSilenceSec: number;
  trailingSilenceSec: number;
  trimStartSec: number;
  trimEndSec: number;
  trimmedLeadSec: number;
  trimmedTailSec: number;
  issues: string[];
  boostTips: string[];
}

export interface LoopHookBoostResult {
  ok: boolean;
  publicUrl?: string;
  outputPath?: string;
  durationSec: number;
  cues: WordCue[];
  diagnostic: LoopHookDiagnostic;
  summary: string[];
  error?: string;
}

const WEAK_GREETING_RE =
  /^(?:hey\s+(?:guys|everyone|everybody|y'all)|what's\s+up|welcome\s+back|hello\s+everyone|good\s+(?:morning|afternoon|evening)|before\s+we\s+start|um+|uh+|so\s+yeah)\b/i;
const DANGLING_START_RE = /^(?:he|she|it|they|them|that|this|those|these|which|because|and\s+then)\b/i;
const HOOK_TRIGGER_RE =
  /\?|\b\d+(?:%|x|k|m|b)?\b|\b(never|always|secret|truth|mistake|wrong|stop|wait|why|how|nobody|everyone)\b/i;

/**
 * Pure planner: computes optimal [trimStartSec, trimEndSec] and 2s-hook + loop-seam diagnostics.
 */
export function planLoopEndAndHookTrim(params: {
  durationSec: number;
  silences: Array<{ startSec: number; endSec: number; durationSec: number }>;
  cues: WordCue[];
}): LoopHookDiagnostic {
  const dur = Math.max(0.5, params.durationSec);
  const sortedSilences = [...(params.silences || [])].sort((a, b) => a.startSec - b.startSec);
  const cues = [...(params.cues || [])].sort((a, b) => a.startSec - b.startSec);

  const issues: string[] = [];
  const boostTips: string[] = [];

  // 1. Detect dead-air onset at t=0
  const startSilence = sortedSilences.find((s) => s.startSec <= 0.15);
  const firstCue = cues.find((c) => !c.id?.startsWith('hook_') && c.text.trim().length > 0);
  const audioOnsetSec = startSilence ? startSilence.endSec : 0;
  const captionOnsetSec = firstCue ? firstCue.startSec : 0;
  const leadingSilenceSec = Number(
    Math.max(audioOnsetSec, audioOnsetSec > 0.1 ? audioOnsetSec : Math.min(captionOnsetSec, 1.5)).toFixed(2)
  );

  // Leave a tight 0.06s breath lead; never trim more than 35% of clip
  const maxSafeTrimStart = Math.max(0, Number((dur * 0.35).toFixed(2)));
  const trimStartSec =
    leadingSilenceSec >= 0.22
      ? Number(Math.min(maxSafeTrimStart, Math.max(0, leadingSilenceSec - 0.06)).toFixed(2))
      : 0;

  if (leadingSilenceSec >= 0.25) {
    issues.push(`Slow audio onset (${leadingSilenceSec.toFixed(2)}s silent lead before first word)`);
    boostTips.push(`Trimmed ${trimStartSec.toFixed(2)}s dead intro so speech hits within 60ms.`);
  }

  // 2. Evaluate first 2.0s spoken text after trimStartSec
  const win2sEnd = trimStartSec + 2.2;
  const first2sText = cues
    .filter((c) => !c.id?.startsWith('hook_') && c.endSec > trimStartSec && c.startSec <= win2sEnd)
    .map((c) => c.text.trim())
    .join(' ')
    .trim();

  let hook2sScore = 76;
  if (leadingSilenceSec >= 0.6) hook2sScore -= 22;
  else if (leadingSilenceSec >= 0.25) hook2sScore -= 10;

  if (!first2sText) {
    hook2sScore -= 16;
    issues.push('No spoken caption words in opening 2 seconds');
    boostTips.push('Add a 3-second Hook Card pill or start right on a punchy sentence.');
  } else {
    if (WEAK_GREETING_RE.test(first2sText)) {
      hook2sScore -= 24;
      issues.push('Opening 2s starts with slow filler/greeting');
      boostTips.push('Skip "Hey guys / welcome back" and start directly on the claim or question.');
    }
    if (DANGLING_START_RE.test(first2sText)) {
      hook2sScore -= 12;
      issues.push('Opening 2s starts mid-thought on a pronoun');
      boostTips.push('Include the prior 1–2s subject setup or stamp a clarifying Hook Card.');
    }
    if (HOOK_TRIGGER_RE.test(first2sText)) {
      hook2sScore += 18;
    }
  }
  hook2sScore = Math.max(20, Math.min(99, Math.round(hook2sScore)));

  // 3. Detect trailing dead-air / breath pause for seamless loop-end
  const endSilence = [...sortedSilences]
    .reverse()
    .find((s) => s.endSec >= dur - 0.18 && s.startSec > trimStartSec + 1.5);
  const lastCue = [...cues].reverse().find((c) => !c.id?.startsWith('hook_') && c.text.trim().length > 0);
  const rawTrailStart = endSilence
    ? endSilence.startSec
    : lastCue && lastCue.endSec < dur - 0.35 && lastCue.endSec > trimStartSec + 1.5
      ? lastCue.endSec + 0.08
      : dur;

  const trailingSilenceSec = Number(Math.max(0, dur - rawTrailStart).toFixed(2));
  const minOutEnd = Math.min(dur, trimStartSec + 3.0);
  const trimEndSec =
    trailingSilenceSec >= 0.22
      ? Number(Math.max(minOutEnd, Math.min(dur, rawTrailStart + 0.08)).toFixed(2))
      : Number(dur.toFixed(2));

  if (trailingSilenceSec >= 0.25) {
    issues.push(`Trailing dead-air (${trailingSilenceSec.toFixed(2)}s gap stalls loop replay)`);
    boostTips.push(`Trimmed ${Number((dur - trimEndSec).toFixed(2)).toFixed(2)}s tail gap + added seamless 80ms loop audio fade.`);
  } else {
    boostTips.push('Clean ending cadence — applied 40ms/80ms loop audio feathering.');
  }

  let loopSeamScore = 82;
  if (trailingSilenceSec >= 0.8) loopSeamScore -= 24;
  else if (trailingSilenceSec >= 0.25) loopSeamScore -= 12;
  if (lastCue && /\b(so|because|that's why|which is|watch|wait|look)\b/i.test(lastCue.text)) {
    loopSeamScore += 12; // open-loop ending naturally bridges back to 0s
  }
  loopSeamScore = Math.max(25, Math.min(99, Math.round(loopSeamScore)));

  return {
    hook2sScore,
    loopSeamScore,
    leadingSilenceSec,
    trailingSilenceSec,
    trimStartSec,
    trimEndSec,
    trimmedLeadSec: Number(trimStartSec.toFixed(2)),
    trimmedTailSec: Number(Math.max(0, dur - trimEndSec).toFixed(2)),
    issues,
    boostTips,
  };
}

/**
 * Remaps WordCue timestamps and per-word timings after trimming `[trimStartSec, trimEndSec]`.
 */
export function remapCuesAfterTrim(
  cues: WordCue[],
  trimStartSec: number,
  trimEndSec: number
): WordCue[] {
  const newDur = Math.max(0.4, trimEndSec - trimStartSec);
  const out: WordCue[] = [];
  for (const cue of cues) {
    // Preserve stamped top Hook Cards anchored at [0..3.2s]
    if (cue.id?.startsWith('hook_')) {
      out.push({
        ...cue,
        startSec: 0,
        endSec: Math.min(newDur, cue.endSec),
      });
      continue;
    }
    if (cue.endSec <= trimStartSec + 0.04 || cue.startSec >= trimEndSec - 0.04) {
      continue;
    }
    const s = Number(Math.max(0, cue.startSec - trimStartSec).toFixed(3));
    const e = Number(Math.min(newDur, Math.max(s + 0.12, cue.endSec - trimStartSec)).toFixed(3));
    out.push({
      ...cue,
      startSec: s,
      endSec: e,
      ...(Array.isArray(cue.words)
        ? {
            words: cue.words
              .filter((w) => w.endSec > trimStartSec && w.startSec < trimEndSec)
              .map((w) => ({
                ...w,
                startSec: Number(Math.max(0, w.startSec - trimStartSec).toFixed(3)),
                endSec: Number(Math.min(newDur, Math.max(0.08, w.endSec - trimStartSec)).toFixed(3)),
              })),
          }
        : {}),
    });
  }
  return out;
}

/**
 * Analyzes or applies Phase 3 Loop-End Trimming & 2-Second Hook Boosting via FFmpeg.
 */
export async function applyLoopEndAndHookBoost(params: {
  inputPath: string;
  slug: string;
  cues: WordCue[];
  dryAnalyze?: boolean;
}): Promise<LoopHookBoostResult> {
  if (!fs.existsSync(params.inputPath)) {
    return {
      ok: false,
      durationSec: 0,
      cues: params.cues,
      diagnostic: {
        hook2sScore: 0,
        loopSeamScore: 0,
        leadingSilenceSec: 0,
        trailingSilenceSec: 0,
        trimStartSec: 0,
        trimEndSec: 0,
        trimmedLeadSec: 0,
        trimmedTailSec: 0,
        issues: ['Source MP4 not found locally.'],
        boostTips: [],
      },
      summary: [],
      error: 'Source MP4 file not found locally.',
    };
  }

  const probe = await probeMedia(params.inputPath);
  const audioSig = probe.hasAudio
    ? await analyzeAudioSignals(params.inputPath, [], probe.hasAudio)
    : { silences: [], peakDb: -20, meanDb: -30, rmsTimeline: [] };

  const diagnostic = planLoopEndAndHookTrim({
    durationSec: probe.durationSec,
    silences: audioSig.silences,
    cues: params.cues,
  });

  if (params.dryAnalyze) {
    return {
      ok: true,
      durationSec: Number(probe.durationSec.toFixed(2)),
      cues: params.cues,
      diagnostic,
      summary: diagnostic.boostTips,
    };
  }

  const publicDir = getPublicClipsDir();
  const safeSlug = `${params.slug.replace(/[^a-zA-Z0-9_-]/g, '_')}_loop_${Date.now().toString(36)}`;
  const outPath = path.join(publicDir, `${safeSlug}.mp4`);

  const targetDur = Math.max(0.6, Number((diagnostic.trimEndSec - diagnostic.trimStartSec).toFixed(3)));
  const fadeOutStart = Math.max(0.2, Number((targetDur - 0.08).toFixed(3)));
  const summary: string[] = [];

  try {
    const ffArgs: string[] = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      diagnostic.trimStartSec.toFixed(3),
      '-t',
      targetDur.toFixed(3),
      '-i',
      params.inputPath,
      '-vf',
      'setpts=PTS-STARTPTS',
    ];

    if (probe.hasAudio) {
      ffArgs.push(
        '-af',
        `asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.04,afade=t=out:st=${fadeOutStart}:d=0.08,loudnorm=I=-14:TP=-2.0:LRA=11`
      );
    }

    ffArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-movflags',
      '+faststart',
      outPath
    );

    await execFileAsync(FFMPEG, ffArgs, { timeout: 120_000 });
    const outProbe = await probeMedia(outPath);
    const updatedCues = remapCuesAfterTrim(params.cues, diagnostic.trimStartSec, diagnostic.trimEndSec);

    if (diagnostic.trimmedLeadSec > 0) {
      summary.push(`Trimmed ${diagnostic.trimmedLeadSec.toFixed(2)}s silent intro for instant 2s hook`);
    }
    if (diagnostic.trimmedTailSec > 0) {
      summary.push(`Trimmed ${diagnostic.trimmedTailSec.toFixed(2)}s trailing gap for tight loop-end`);
    }
    summary.push('Applied seamless 40ms/80ms loop audio feather + -14 LUFS / -2.0 dBTP mastering');

    return {
      ok: true,
      outputPath: outPath,
      publicUrl: `/generated-clips/${path.basename(outPath)}`,
      durationSec: Number(outProbe.durationSec.toFixed(2)),
      cues: updatedCues,
      diagnostic,
      summary,
    };
  } catch (err) {
    return {
      ok: false,
      durationSec: probe.durationSec,
      cues: params.cues,
      diagnostic,
      summary,
      error: err instanceof Error ? err.message : 'Loop-end & 2s hook boost failed.',
    };
  }
}
