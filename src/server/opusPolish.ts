/**
 * Phase 3: 1-Click Auto-Polish Engine & Reaction SFX Synthesizer
 * (MIT-inspired: OpenShorts `pro_mode.py`, `reel-runbook` tightening, `guleriaakshit/clipper`
 * /short polish & audio-ducked sound effects).
 *
 * Provides:
 *  1) Dead-air silence tightener (>= 0.36s tightened to ~0.12s padding) + exact WordCue remapping
 *  2) Beat-aligned subtle punch-in zoom plan across spoken sections
 *  3) Zero-dependency 44.1kHz mono PCM WAV SFX synthesizer (6 presets)
 *  4) Profanity mute/bleep + SFX mixing with automatic source audio ducking + `-14 LUFS` loudnorm
 */

import fs from 'node:fs';
import path from 'node:path';
import type { SfxMarker, SfxPresetId, WordCue } from '../types';
import { censorProfanityInCues, findProfanitySpans } from '../lib/opusCaptions';
import { FFMPEG, FINAL_AAC_AUDIO_FILTER, execFileAsync, getPublicClipsDir, getWorkDir } from './mediaTools';
import { analyzeAudioSignals, probeMedia } from './opusPerception';
import { writeBleepToneWav } from './opusTranscript';

export interface KeepSegment {
  startSec: number;
  endSec: number;
  zoomScale: number; // 1.0, 1.10, 1.14
}

export interface SfxCatalogEntry {
  id: SfxPresetId;
  label: string;
  durationSec: number;
  description: string;
}

export const SFX_CATALOG: SfxCatalogEntry[] = [
  { id: 'vine-boom', label: 'Vine Boom', durationSec: 1.0, description: 'Deep dramatic sub-bass drop' },
  { id: 'whoosh', label: 'Fast Whoosh', durationSec: 0.45, description: 'Crisp scene/caption transition sweep' },
  { id: 'pop-ding', label: 'Pop Ding', durationSec: 0.35, description: 'Clean bright highlight chime' },
  { id: 'record-scratch', label: 'Record Scratch', durationSec: 0.55, description: 'Comedic interrupt freeze chirp' },
  { id: 'glitch-blip', label: 'Glitch Blip', durationSec: 0.4, description: 'Tech/gaming digital pulse' },
  { id: 'riser-hit', label: 'Tension Riser', durationSec: 0.85, description: 'Quick pitch rise into payoff' },
];

/**
 * Pure algorithm: tightens long silent pauses (`>= minSilenceSec`, default 0.36s)
 * down to `keepPauseSec` (~0.12s) while returning continuous keep-segments.
 */
export function planSilenceTightening(
  durationSec: number,
  silences: Array<{ startSec: number; endSec: number; durationSec: number }>,
  minSilenceSec = 0.36,
  keepPauseSec = 0.12
): Array<{ startSec: number; endSec: number }> {
  if (durationSec <= 1 || silences.length === 0) {
    return [{ startSec: 0, endSec: Number(durationSec.toFixed(2)) }];
  }

  const halfKeep = keepPauseSec / 2;
  const cuts: Array<[number, number]> = [];
  for (const s of [...silences].sort((a, b) => a.startSec - b.startSec)) {
    const dur = s.endSec - s.startSec;
    if (dur < minSilenceSec) continue;
    const cutStart = Math.max(0.05, s.startSec + halfKeep);
    const cutEnd = Math.min(durationSec - 0.05, s.endSec - halfKeep);
    if (cutEnd - cutStart >= 0.14) {
      cuts.push([Number(cutStart.toFixed(2)), Number(cutEnd.toFixed(2))]);
    }
  }

  if (cuts.length === 0) {
    return [{ startSec: 0, endSec: Number(durationSec.toFixed(2)) }];
  }

  const keeps: Array<{ startSec: number; endSec: number }> = [];
  let cursor = 0;
  for (const [cs, ce] of cuts) {
    if (cs - cursor >= 0.18) {
      keeps.push({ startSec: Number(cursor.toFixed(2)), endSec: cs });
    }
    cursor = Math.max(cursor, ce);
  }
  if (durationSec - cursor >= 0.18) {
    keeps.push({ startSec: Number(cursor.toFixed(2)), endSec: Number(durationSec.toFixed(2)) });
  }

  return keeps.length > 0 ? keeps : [{ startSec: 0, endSec: Number(durationSec.toFixed(2)) }];
}

/**
 * Splits long keep-segments into 2.8s–4.5s visual beats and cycles subtle zoom levels
 * (1.00 -> 1.10 -> 1.00 -> 1.14) matching OpenShorts `pro_mode.py` pacing.
 */
export function planBeatPunchInZooms(
  segments: Array<{ startSec: number; endSec: number }>,
  enableBeatZooms: boolean
): KeepSegment[] {
  const levels = [1.0, 1.1, 1.0, 1.14];
  if (!enableBeatZooms) {
    return segments.map((s) => ({ ...s, zoomScale: 1.0 }));
  }

  const out: KeepSegment[] = [];
  let beatIdx = 0;
  for (const seg of segments) {
    const segDur = seg.endSec - seg.startSec;
    if (segDur <= 4.5) {
      out.push({ ...seg, zoomScale: levels[beatIdx % levels.length] });
      beatIdx += 1;
      continue;
    }
    const beats = Math.max(2, Math.round(segDur / 3.4));
    const step = segDur / beats;
    for (let i = 0; i < beats; i++) {
      const a = Number((seg.startSec + i * step).toFixed(2));
      const b = i === beats - 1 ? seg.endSec : Number((seg.startSec + (i + 1) * step).toFixed(2));
      if (b - a >= 0.4) {
        out.push({ startSec: a, endSec: b, zoomScale: levels[beatIdx % levels.length] });
        beatIdx += 1;
      }
    }
  }
  return out;
}

/**
 * Remaps WordCue & nested word timestamps after silence removal so karaoke word sync stays exact.
 */
export function remapCuesForKeepSegments(
  cues: WordCue[],
  keeps: Array<{ startSec: number; endSec: number }>
): WordCue[] {
  const mapTime = (srcT: number): number | null => {
    let newAcc = 0;
    for (const seg of keeps) {
      if (srcT >= seg.startSec - 0.05 && srcT <= seg.endSec + 0.05) {
        const clamped = Math.max(seg.startSec, Math.min(seg.endSec, srcT));
        return Number((newAcc + (clamped - seg.startSec)).toFixed(3));
      }
      newAcc += seg.endSec - seg.startSec;
    }
    return null;
  };

  const remapped: WordCue[] = [];
  for (const cue of cues) {
    const mid = (cue.startSec + cue.endSec) / 2;
    const ns = mapTime(cue.startSec) ?? mapTime(mid);
    if (ns === null) continue;
    const origDur = Math.max(0.2, cue.endSec - cue.startSec);
    const ne = mapTime(cue.endSec) ?? Number((ns + origDur).toFixed(3));

    remapped.push({
      ...cue,
      startSec: ns,
      endSec: Math.max(Number((ns + 0.18).toFixed(3)), ne),
      ...(Array.isArray(cue.words)
        ? {
            words: cue.words.map((w) => {
              const ws = mapTime(w.startSec) ?? ns;
              const we = mapTime(w.endSec) ?? Math.max(ws + 0.12, ws + (w.endSec - w.startSec));
              return { ...w, startSec: ws, endSec: Math.max(Number((ws + 0.08).toFixed(3)), we) };
            }),
          }
        : {}),
    });
  }
  return remapped;
}

/**
 * Synthesizes 16-bit 44.1kHz mono PCM WAV sound effects in pure Node (zero external assets).
 */
export function synthesizeSfxWav(preset: SfxPresetId, outPath: string): SfxCatalogEntry {
  const meta = SFX_CATALOG.find((s) => s.id === preset) ?? SFX_CATALOG[0];
  const sampleRate = 44100;
  const numSamples = Math.max(200, Math.round(sampleRate * meta.durationSec));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  let phase = 0;
  let noiseState = 1234567;
  const nextNoise = () => {
    noiseState = (Math.imul(1664525, noiseState) + 1013904223) >>> 0;
    return (noiseState / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const p = i / numSamples;
    let sample = 0;

    if (preset === 'vine-boom') {
      const freq = 105 * Math.pow(0.32, p);
      phase += (2 * Math.PI * freq) / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-3.4 * p);
      sample = Math.sin(phase) * 0.85 * env;
    } else if (preset === 'whoosh') {
      const env = Math.sin(Math.PI * p);
      const toneFreq = 180 + 520 * Math.sin(Math.PI * p);
      phase += (2 * Math.PI * toneFreq) / sampleRate;
      sample = (nextNoise() * 0.45 + Math.sin(phase) * 0.25) * env;
    } else if (preset === 'pop-ding') {
      const env = Math.min(1, t / 0.004) * Math.exp(-7.5 * p);
      sample = (Math.sin(2 * Math.PI * 880 * t) * 0.55 + Math.sin(2 * Math.PI * 1320 * t) * 0.25) * env;
    } else if (preset === 'record-scratch') {
      const freq = 420 + 680 * Math.sin(2 * Math.PI * 9 * t) * (1 - p);
      phase += (2 * Math.PI * freq) / sampleRate;
      const env = Math.sin(Math.PI * p);
      sample = (Math.sin(phase) * 0.5 + nextNoise() * 0.18) * env;
    } else if (preset === 'glitch-blip') {
      const stepFreq = p < 0.35 ? 640 : p < 0.7 ? 1280 : 480;
      const square = Math.sin(2 * Math.PI * stepFreq * t) >= 0 ? 1 : -1;
      const env = (p > 0.45 && p < 0.55 ? 0.15 : 1) * (1 - p * 0.6);
      sample = square * 0.35 * env;
    } else {
      // riser-hit
      const freq = 200 + 720 * p * p;
      phase += (2 * Math.PI * freq) / sampleRate;
      const env = Math.min(1, p / 0.85) * (p > 0.9 ? (1 - p) * 10 : 1);
      sample = (Math.sin(phase) * 0.55 + nextNoise() * 0.15) * env;
    }

    const clamped = Math.max(-0.98, Math.min(0.98, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.writeFileSync(outPath, buf);
  return meta;
}

export interface AutoPolishResult {
  ok: boolean;
  outputPath?: string;
  publicUrl?: string;
  durationSec: number;
  cues: WordCue[];
  summary: string[];
  silencesTrimmed: number;
  zoomBeatsApplied: number;
  profanityBleeped: number;
  sfxMixed: number;
  integratedLufsTarget: number;
  error?: string;
}

/**
 * 1-Click Auto-Polish Pipeline:
 * Silence tightener + beat punch-in zooms + profanity mute/bleep + SFX mixing with ducking + `-14 LUFS` loudnorm.
 */
export async function applyAutoPolishPipeline(params: {
  inputPath: string;
  slug: string;
  cues: WordCue[];
  tightenSilences?: boolean;
  beatZooms?: boolean;
  bleepProfanity?: boolean;
  sfxMarkers?: SfxMarker[];
}): Promise<AutoPolishResult> {
  if (!fs.existsSync(params.inputPath)) {
    return {
      ok: false,
      durationSec: 0,
      cues: params.cues,
      summary: [],
      silencesTrimmed: 0,
      zoomBeatsApplied: 0,
      profanityBleeped: 0,
      sfxMixed: 0,
      integratedLufsTarget: -14,
      error: 'Source video file not found for Auto-Polish.',
    };
  }

  const workDir = getWorkDir('polish');
  const publicDir = getPublicClipsDir();
  const safeSlug = `${params.slug.replace(/[^a-zA-Z0-9_-]/g, '_')}_polished_${Date.now().toString(36)}`;
  const outPath = path.join(publicDir, `${safeSlug}.mp4`);
  const probe = await probeMedia(params.inputPath);
  const srcW = probe.width || 1080;
  const srcH = probe.height || 1920;

  const summary: string[] = [];
  const tempFiles: string[] = [];

  try {
    // 1. Analyze silences if tightenSilences enabled (default true)
    let keepRanges: Array<{ startSec: number; endSec: number }> = [
      { startSec: 0, endSec: Number(probe.durationSec.toFixed(2)) },
    ];
    let silencesTrimmed = 0;

    if (params.tightenSilences !== false && probe.hasAudio) {
      const aud = await analyzeAudioSignals(params.inputPath, [], true);
      const nextKeeps = planSilenceTightening(probe.durationSec, aud.silences, 0.36, 0.12);
      if (nextKeeps.length > 1 || (nextKeeps.length === 1 && nextKeeps[0].endSec - nextKeeps[0].startSec < probe.durationSec - 0.3)) {
        silencesTrimmed = aud.silences.filter((s) => s.durationSec >= 0.36).length;
        keepRanges = nextKeeps;
        summary.push(`Tightened ${silencesTrimmed} dead-air pause(s) down to ~0.12s`);
      }
    }

    // 2. Plan beat punch-in zooms across keep segments
    const beatSegs = planBeatPunchInZooms(keepRanges, params.beatZooms !== false);
    const zoomBeatsApplied = beatSegs.filter((b) => b.zoomScale > 1.01).length;
    if (zoomBeatsApplied > 0) {
      summary.push(`Added ${zoomBeatsApplied} subtle beat punch-in zoom cut(s)`);
    }

    // 3. Remap WordCues & optionally mask profanity
    let updatedCues = remapCuesForKeepSegments(params.cues, keepRanges);
    let workingVideoPath = params.inputPath;

    // 4. Cut & zoom-concat video/audio on source timeline if modified
    const needsCutConcat =
      beatSegs.length > 1 ||
      beatSegs[0].zoomScale > 1.01 ||
      beatSegs[0].startSec > 0.05 ||
      beatSegs[0].endSec < probe.durationSec - 0.15;

    if (needsCutConcat) {
      const cutPath = path.join(workDir, `${safeSlug}-cut.mp4`);
      tempFiles.push(cutPath);
      const fpParts: string[] = [];
      const concatPairs: string[] = [];

      beatSegs.forEach((seg, idx) => {
        const zoomFilter =
          seg.zoomScale > 1.01
            ? `,crop=w='round(iw/${seg.zoomScale.toFixed(3)}/2)*2':h='round(ih/${seg.zoomScale.toFixed(3)}/2)*2':x='(iw-ow)/2':y='round((ih-oh)*0.32)',scale=${srcW}:${srcH},setsar=1`
            : `,setsar=1`;
        fpParts.push(
          `[0:v]trim=start=${seg.startSec}:end=${seg.endSec},setpts=PTS-STARTPTS${zoomFilter}[v${idx}]`
        );
        if (probe.hasAudio) {
          fpParts.push(`[0:a]atrim=start=${seg.startSec}:end=${seg.endSec},asetpts=PTS-STARTPTS[a${idx}]`);
          concatPairs.push(`[v${idx}][a${idx}]`);
        } else {
          concatPairs.push(`[v${idx}]`);
        }
      });

      const fc = `${fpParts.join(';')};${concatPairs.join('')}concat=n=${beatSegs.length}:v=1:a=${probe.hasAudio ? 1 : 0}[vout]${probe.hasAudio ? '[aout]' : ''}`;
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          params.inputPath,
          '-filter_complex',
          fc,
          '-map',
          '[vout]',
          ...(probe.hasAudio ? ['-map', '[aout]'] : []),
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '19',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          cutPath,
        ],
        { timeout: 120_000 }
      );
      workingVideoPath = cutPath;
    }

    // 5. Profanity bleeping + SFX audio mixing with voice ducking + `-14 LUFS` loudnorm
    const workProbe = await probeMedia(workingVideoPath);
    const censorSpans = params.bleepProfanity !== false ? findProfanitySpans(updatedCues) : [];
    const profanityBleeped = censorSpans.length;
    if (profanityBleeped > 0) {
      summary.push(`Muted & bleeped ${profanityBleeped} profane word(s)`);
      updatedCues = censorProfanityInCues(updatedCues).cues;
    }

    const sfxList = (params.sfxMarkers ?? []).filter(
      (s) => s.atSec >= 0 && s.atSec <= Math.max(1, workProbe.durationSec - 0.1)
    );
    const sfxMixed = sfxList.length;
    if (sfxMixed > 0) {
      summary.push(`Mixed ${sfxMixed} reaction SFX with automatic voice ducking`);
    }

    const ffInputs: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-i', workingVideoPath];
    let fcAudio = '';

    if (workProbe.hasAudio) {
      let baseAudPad = '[0:a]';
      if (censorSpans.length > 0) {
        const bleepPath = path.join(workDir, `${safeSlug}-bleep.wav`);
        tempFiles.push(bleepPath);
        writeBleepToneWav(bleepPath, Math.max(2, workProbe.durationSec), 1000, 0.35);
        const bIdx = ffInputs.filter((x) => x === '-i').length;
        ffInputs.push('-i', bleepPath);

        const cond = censorSpans
          .map(
            (c) =>
              `between(t,${Math.max(0, c.startSec).toFixed(2)},${Math.max(c.startSec + 0.15, c.endSec).toFixed(2)})`
          )
          .join('+');
        fcAudio += `[0:a]volume=enable='${cond}':volume=0[amuted];[${bIdx}:a]volume=enable='not(${cond})':volume=0[ableep];[amuted][ableep]amix=inputs=2:duration=first:dropout_transition=0[acen]`;
        baseAudPad = '[acen]';
      }

      if (sfxList.length > 0) {
        const sfxPads: string[] = [];
        const duckWindows: string[] = [];

        sfxList.forEach((sfx, idx) => {
          const wavPath = path.join(workDir, `${safeSlug}-sfx-${idx}.wav`);
          tempFiles.push(wavPath);
          const meta = synthesizeSfxWav(sfx.sfxId, wavPath);
          const inputIdx = ffInputs.filter((x) => x === '-i').length;
          ffInputs.push('-i', wavPath);

          const delayMs = Math.max(0, Math.round(sfx.atSec * 1000));
          const vol = Math.min(1.5, Math.max(0.2, sfx.volume ?? 0.85)).toFixed(2);
          fcAudio += `${fcAudio ? ';' : ''}[${inputIdx}:a]adelay=${delayMs}|${delayMs},volume=${vol}[sfx${idx}]`;
          sfxPads.push(`[sfx${idx}]`);
          duckWindows.push(
            `between(t,${sfx.atSec.toFixed(2)},${(sfx.atSec + meta.durationSec).toFixed(2)})`
          );
        });

        const duckCond = duckWindows.join('+');
        fcAudio += `;${baseAudPad}volume=enable='${duckCond}':volume=0.38[aduck];[aduck]${sfxPads.join('')}amix=inputs=${1 + sfxPads.length}:duration=first:normalize=0[amixed];[amixed]${FINAL_AAC_AUDIO_FILTER}[afinal]`;
      } else {
        fcAudio += `${fcAudio ? ';' : ''}${baseAudPad}${FINAL_AAC_AUDIO_FILTER}[afinal]`;
      }
      summary.push('Normalized audio loudness to -14 LUFS broadcast target');

      await execFileAsync(
        FFMPEG,
        [
          ...ffInputs,
          '-filter_complex',
          fcAudio,
          '-map',
          '0:v',
          '-map',
          '[afinal]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { timeout: 120_000 }
      );
    } else {
      fs.copyFileSync(workingVideoPath, outPath);
    }

    const outMeta = await probeMedia(outPath);
    return {
      ok: true,
      outputPath: outPath,
      publicUrl: `/generated-clips/${path.basename(outPath)}`,
      durationSec: Number(outMeta.durationSec.toFixed(2)),
      cues: updatedCues,
      summary,
      silencesTrimmed,
      zoomBeatsApplied,
      profanityBleeped,
      sfxMixed,
      integratedLufsTarget: -14,
    };
  } catch (err) {
    return {
      ok: false,
      durationSec: probe.durationSec,
      cues: params.cues,
      summary,
      silencesTrimmed: 0,
      zoomBeatsApplied: 0,
      profanityBleeped: 0,
      sfxMixed: 0,
      integratedLufsTarget: -14,
      error: err instanceof Error ? err.message : 'Auto-Polish failed.',
    };
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  }
}
