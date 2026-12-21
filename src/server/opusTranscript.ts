/**
 * KiwaStudio Free Local Transcript, Speech Alignment & Voice Synthesis
 * Replaces paid OpusClip ASR / ElevenLabs TTS / FAL Audio APIs with:
 *  - yt-dlp zero-cost word-timed caption extraction (`json3` -> `vtt` -> `srt`)
 *  - Local embedded subtitle extraction / FFmpeg whisper filter / speech-burst cadence alignment
 *  - macOS `/usr/bin/say` neural/system voiceover renderer (`synthesizeLocalVoiceover`)
 *  - Pure Node PCM WAV censor bleep & chime synthesizer (`writeBleepToneWav`)
 */
import fs from 'fs';
import path from 'path';
import {
  FFMPEG,
  KIWA_STT_PYTHON,
  SAY_BIN,
  YT_DLP,
  YT_DLP_BASE_ARGS,
  execFileAsync,
  getMediaCapabilities,
  getWorkDir,
} from './mediaTools';
import {
  type TimedSegment,
  type TimedWord,
  parseVttOrSrtToSegments,
  parseYouTubeJson3ToSegments,
} from '../lib/opusCaptions';
import {
  detectTextLanguage,
  formatTextForScriptMode,
  getLanguageMeta,
} from '../lib/multiLangCaptions';
import type { CaptionLanguage, CaptionScriptMode } from '../types';
import type { AudioSignalReport } from './opusPerception';

export interface TranscriptExtractionResult {
  source: 'youtube-json3' | 'ytdlp-sub' | 'embedded-sub' | 'audio-cadence' | 'none';
  language: string;
  segments: TimedSegment[];
  fullText: string;
}

export interface TranscriptOptions {
  language?: CaptionLanguage;
  scriptMode?: CaptionScriptMode;
}

function applyScriptModeToSegments(
  segments: TimedSegment[],
  scriptMode?: CaptionScriptMode
): TimedSegment[] {
  if (scriptMode !== 'romanized') return segments;
  return segments.map((seg) => ({
    ...seg,
    text: formatTextForScriptMode(seg.text, 'romanized'),
    words: seg.words?.map((w) => ({
      ...w,
      text: formatTextForScriptMode(w.text, 'romanized'),
    })),
  }));
}

export async function extractTranscriptFromUrl(
  url: string,
  options: TranscriptOptions = {}
): Promise<TranscriptExtractionResult> {
  const work = getWorkDir('subs');
  const tag = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const outTemplate = path.join(work, `${tag}.%(ext)s`);
  const langCode = options.language || 'auto';
  const langMeta = getLanguageMeta(langCode);
  const subLangsArg = langCode === 'auto' ? 'en.*,hi.*,bn.*,ta.*,es.*' : `${langMeta.ytSubLang},en.*,en`;

  try {
    await execFileAsync(
      YT_DLP,
      [
        ...YT_DLP_BASE_ARGS,
        '--skip-download',
        '--write-auto-subs',
        '--write-subs',
        '--sub-langs',
        subLangsArg,
        '--sub-format',
        'json3/vtt/srt',
        '--no-playlist',
        '-o',
        outTemplate,
        url,
      ],
      { timeout: 35_000 }
    );

    const files = fs.readdirSync(work).filter((f) => f.startsWith(tag));
    const preferredOrder = (list: string[]) =>
      [...list].sort((a, b) => {
        const rank = (name: string) => {
          const lower = name.toLowerCase();
          if (langCode !== 'auto' && lower.includes(`.${langMeta.ytSubLang.toLowerCase()}`)) return 0;
          if (/\.en-orig\./.test(lower)) return 1;
          if (/\.en\./.test(lower)) return 2;
          if (/\.en-(us|gb)\./.test(lower)) return 3;
          if (/\.en-/.test(lower)) return 4;
          return 10;
        };
        return rank(a) - rank(b);
      });
    const json3File = preferredOrder(files.filter((f) => f.endsWith('.json3')))[0];
    const textSubFile = preferredOrder(files.filter((f) => f.endsWith('.vtt') || f.endsWith('.srt')))[0];

    let segments: TimedSegment[] = [];
    let source: TranscriptExtractionResult['source'] = 'none';

    if (json3File) {
      const p = path.join(work, json3File);
      segments = parseYouTubeJson3ToSegments(fs.readFileSync(p, 'utf8'));
      source = 'youtube-json3';
    } else if (textSubFile) {
      const p = path.join(work, textSubFile);
      segments = parseVttOrSrtToSegments(fs.readFileSync(p, 'utf8'));
      source = 'ytdlp-sub';
    }

    for (const f of files) {
      try {
        fs.unlinkSync(path.join(work, f));
      } catch {}
    }

    const rawText = segments.map((s) => s.text).join(' ');
    const detectedLang = langCode !== 'auto' ? langCode : detectTextLanguage(rawText);
    const normalizedSegs = applyScriptModeToSegments(segments, options.scriptMode);

    return {
      source,
      language: detectedLang,
      segments: normalizedSegs,
      fullText: normalizedSegs.map((s) => s.text).join(' '),
    };
  } catch {
    return { source: 'none', language: langCode === 'auto' ? 'en' : langCode, segments: [], fullText: '' };
  }
}

export async function extractTranscriptFromLocalVideo(
  videoPath: string,
  subtitleStreams = 0,
  audioReport?: AudioSignalReport,
  options: TranscriptOptions = {}
): Promise<TranscriptExtractionResult> {
  return extractTranscriptFromAudioRange(videoPath, 0, undefined, subtitleStreams, audioReport, options);
}

/**
 * Extracts word-level transcript (via local mlx-whisper / embedded sub / audio-cadence)
 * for either a full local audio/video file or a bounded `[startSec, startSec + durationSec]` slice
 * (used for pre-cut Whisper discovery on uncaptioned Twitch/Kick/YouTube VODs).
 */
export async function extractTranscriptFromAudioRange(
  mediaPath: string,
  startSec = 0,
  durationSec?: number,
  subtitleStreams = 0,
  audioReport?: AudioSignalReport,
  options: TranscriptOptions = {}
): Promise<TranscriptExtractionResult> {
  const work = getWorkDir('subs_local');

  // 1. Embedded subtitle stream (full file only)
  if (subtitleStreams > 0 && startSec === 0 && !durationSec) {
    const srtOut = path.join(work, `emb_${Date.now()}.srt`);
    try {
      await execFileAsync(
        FFMPEG,
        ['-hide_banner', '-v', 'error', '-y', '-i', mediaPath, '-map', '0:s:0', srtOut],
        { timeout: 12000 }
      );
      if (fs.existsSync(srtOut)) {
        const raw = fs.readFileSync(srtOut, 'utf8');
        fs.unlinkSync(srtOut);
        const segments = parseVttOrSrtToSegments(raw);
        if (segments.length > 0) {
          return {
            source: 'embedded-sub',
            language: 'en',
            segments,
            fullText: segments.map((s) => s.text).join(' '),
          };
        }
      }
    } catch {
      try {
        if (fs.existsSync(srtOut)) fs.unlinkSync(srtOut);
      } catch {}
    }
  }

  // 1.5. Local Apple Silicon mlx-whisper word-level STT (ports opus-pro/reelmakeeasy stt.py)
  if (fs.existsSync(KIWA_STT_PYTHON)) {
    const wavPath = path.join(work, `stt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
    try {
      const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (startSec > 0) ffArgs.push('-ss', startSec.toFixed(2));
      ffArgs.push('-i', mediaPath);
      if (durationSec && durationSec > 0) ffArgs.push('-t', durationSec.toFixed(2));
      ffArgs.push('-vn', '-ac', '1', '-ar', '16000', wavPath);

      await execFileAsync(FFMPEG, ffArgs, { timeout: 35_000 });
      if (fs.existsSync(wavPath)) {
        const reqLang = options.language && options.language !== 'auto' ? options.language : '';
        const whisperRepo =
          reqLang === 'en'
            ? 'mlx-community/whisper-base.en-mlx'
            : 'mlx-community/whisper-small-mlx';
        const pyScript = `
import json, sys, mlx_whisper
req_lang = sys.argv[3] or None
repo = sys.argv[4]
try:
    res = mlx_whisper.transcribe(
        sys.argv[1],
        path_or_hf_repo=repo,
        language=req_lang,
        word_timestamps=True,
        condition_on_previous_text=False,
    )
except Exception:
    res = mlx_whisper.transcribe(
        sys.argv[1],
        path_or_hf_repo="mlx-community/whisper-base.en-mlx",
        word_timestamps=True,
        condition_on_previous_text=False,
    )
offset = float(sys.argv[2])
segs = []
for seg in (res.get("segments") or []):
    txt = (seg.get("text") or "").strip()
    if not txt:
        continue
    words = []
    for w in (seg.get("words") or []):
        wt = (w.get("word") or "").strip()
        if not wt:
            continue
        words.append({
            "text": wt,
            "startMs": int(round((float(w.get("start", 0.0)) + offset) * 1000)),
            "endMs": int(round((float(w.get("end", 0.0)) + offset) * 1000)),
        })
    segs.append({
        "text": txt,
        "startSec": round(float(seg.get("start", 0.0)) + offset, 2),
        "endSec": round(float(seg.get("end", 0.0)) + offset, 2),
        "words": words,
    })
print(json.dumps({"language": res.get("language") or "en", "segments": segs}))
`;
        const { stdout } = await execFileAsync(
          KIWA_STT_PYTHON,
          ['-c', pyScript, wavPath, String(startSec), reqLang, whisperRepo],
          {
            timeout: 120_000,
            maxBuffer: 8 * 1024 * 1024,
          }
        );
        const line = stdout.trim().split('\n').pop() || '{}';
        const parsedOut = JSON.parse(line) as { language?: string; segments?: TimedSegment[] };
        const segments = Array.isArray(parsedOut.segments) ? parsedOut.segments : [];
        if (segments.length > 0) {
          const normalizedSegs = applyScriptModeToSegments(segments, options.scriptMode);
          return {
            source: 'embedded-sub',
            language: parsedOut.language || reqLang || 'en',
            segments: normalizedSegs,
            fullText: normalizedSegs.map((s) => s.text).join(' '),
          };
        }
      }
    } catch {
      // Fall through cleanly if model unavailable
    } finally {
      try {
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
      } catch {}
    }
  }

  // 2. Fallback: align speech-active non-silent intervals from audio perception
  if (audioReport && audioReport.rmsTimeline.length > 0) {
    const activeSpans: TimedSegment[] = [];
    let spanStart: number | null = null;
    for (const pt of audioReport.rmsTimeline) {
      const isSpeech = pt.rmsDb > -34;
      if (isSpeech && spanStart === null) {
        spanStart = pt.sec;
      } else if (!isSpeech && spanStart !== null) {
        if (pt.sec - spanStart >= 0.4) {
          activeSpans.push({
            startSec: spanStart,
            endSec: pt.sec,
            text: pt.rmsDb > -18 ? '[HIGH ENERGY REACTION]' : '[SPEECH BURST]',
          });
        }
        spanStart = null;
      }
    }
    if (spanStart !== null) {
      const lastSec = audioReport.rmsTimeline[audioReport.rmsTimeline.length - 1].sec + 0.5;
      activeSpans.push({ startSec: spanStart, endSec: lastSec, text: '[SPEECH SEGMENT]' });
    }
    if (activeSpans.length > 0) {
      return {
        source: 'audio-cadence',
        language: 'en',
        segments: activeSpans,
        fullText: '',
      };
    }
  }

  return { source: 'none', language: 'en', segments: [], fullText: '' };
}

/**
 * Forced cadence aligner (zero external ASR needed): distributes plain script words across
 * detected non-silent audio intervals proportionally by character/syllable length (`stt.py` pattern).
 */
export function alignScriptTextToAudioSpans(
  scriptText: string,
  durationSec: number,
  silences: Array<{ startSec: number; endSec: number }>
): TimedWord[] {
  const words = scriptText.trim().split(/\s+/).filter(Boolean);
  if (!words.length || durationSec <= 0) return [];

  // Build active speech intervals
  const intervals: Array<[number, number]> = [];
  let cursor = 0;
  for (const s of [...silences].sort((a, b) => a.startSec - b.startSec)) {
    if (s.startSec > cursor + 0.15) intervals.push([cursor, Math.min(durationSec, s.startSec)]);
    cursor = Math.max(cursor, s.endSec);
  }
  if (cursor < durationSec - 0.15) intervals.push([cursor, durationSec]);
  if (!intervals.length) intervals.push([0, durationSec]);

  const totalSpeechSec = intervals.reduce((acc, [a, b]) => acc + (b - a), 0) || durationSec;
  const totalWeight = words.reduce((acc, w) => acc + Math.max(2, w.replace(/[^a-z0-9]/gi, '').length), 0) || words.length;

  const timed: TimedWord[] = [];
  let intervalIdx = 0;
  let intervalPos = intervals[0][0];

  const advanceTime = (secDelta: number): [number, number] => {
    const start = intervalPos;
    let rem = secDelta;
    while (rem > 0.001 && intervalIdx < intervals.length) {
      const endOfCur = intervals[intervalIdx][1];
      const avail = endOfCur - intervalPos;
      if (avail >= rem) {
        intervalPos += rem;
        return [start, intervalPos];
      }
      rem -= avail;
      intervalIdx++;
      if (intervalIdx < intervals.length) {
        intervalPos = intervals[intervalIdx][0];
      }
    }
    return [start, Math.min(durationSec, start + Math.max(0.12, secDelta))];
  };

  for (const w of words) {
    const weight = Math.max(2, w.replace(/[^a-z0-9]/gi, '').length);
    const dur = (weight / totalWeight) * totalSpeechSec;
    const [s, e] = advanceTime(dur);
    timed.push({
      text: w,
      startMs: Math.round(s * 1000),
      endMs: Math.max(Math.round(s * 1000) + 120, Math.round(e * 1000)),
    });
  }

  return timed;
}

/**
 * Pure Node PCM 16-bit mono WAV tone synthesizer (1000 Hz censor bleep / viral chime)
 * Zero external dependencies.
 */
export function writeBleepToneWav(
  outPath: string,
  durationSec = 0.6,
  freqHz = 1000,
  amplitude = 0.42
): void {
  const sampleRate = 44100;
  const numSamples = Math.max(100, Math.round(sampleRate * durationSec));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  const fadeSamples = Math.min(Math.floor(numSamples / 6), Math.round(sampleRate * 0.015));
  for (let i = 0; i < numSamples; i++) {
    let env = 1;
    if (i < fadeSamples) env = i / fadeSamples;
    else if (i > numSamples - fadeSamples) env = (numSamples - i) / fadeSamples;
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude * env;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(outPath, buf);
}

/**
 * Zero-cost local TTS voiceover generator using macOS `say` -> FFmpeg MP3/WAV
 */
export async function synthesizeLocalVoiceover(
  text: string,
  outAudioPath: string,
  voice = 'Samantha',
  rateWpm = 195
): Promise<{ ok: boolean; durationSec: number; error?: string }> {
  const caps = await getMediaCapabilities();
  if (!caps.hasSayTts) {
    return { ok: false, durationSec: 0, error: 'macOS `say` TTS binary not available on this host.' };
  }
  const work = getWorkDir('tts');
  const aiffPath = path.join(work, `tts_${Date.now()}.aiff`);
  try {
    await execFileAsync(SAY_BIN, ['-v', voice, '-r', String(rateWpm), '-o', aiffPath, text], {
      timeout: 25000,
    });
    await execFileAsync(
      FFMPEG,
      ['-hide_banner', '-v', 'error', '-y', '-i', aiffPath, '-c:a', 'libmp3lame', '-b:a', '192k', outAudioPath],
      { timeout: 20000 }
    );
    const { stdout } = await execFileAsync(
      FFMPEG.replace(/ffmpeg$/, 'ffprobe'),
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outAudioPath],
      { timeout: 10000 }
    );
    return { ok: true, durationSec: Number(stdout.trim()) || 2.0 };
  } catch (err) {
    return {
      ok: false,
      durationSec: 0,
      error: err instanceof Error ? err.message : 'Local TTS synthesis failed',
    };
  } finally {
    try {
      if (fs.existsSync(aiffPath)) fs.unlinkSync(aiffPath);
    } catch {}
  }
}
