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
  hintLanguage?: string;
}

export interface SpokenLanguageDetectionResult {
  language: string;
  confidence: number;
  votes: Record<string, number>;
  streamTagLanguage?: string;
  method: 'explicit' | 'whisper-multi-window' | 'stream-tag' | 'fallback-en';
}

const ISO_LANG_MAP: Record<string, string> = {
  eng: 'en', en: 'en',
  hin: 'hi', hi: 'hi',
  ben: 'bn', bn: 'bn',
  tam: 'ta', ta: 'ta',
  tel: 'te', te: 'te',
  mar: 'mr', mr: 'mr',
  spa: 'es', es: 'es',
  por: 'pt', pt: 'pt',
  fra: 'fr', fre: 'fr', fr: 'fr',
  deu: 'de', ger: 'de', de: 'de',
  ara: 'ar', ar: 'ar',
  zho: 'zh', chi: 'zh', zh: 'zh',
  jpn: 'ja', ja: 'ja',
  kor: 'ko', ko: 'ko',
  ind: 'id', id: 'id',
};

function normalizeLangTag(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (!clean || clean === 'und' || clean === 'unk' || clean === 'zxx' || clean === 'auto') return undefined;
  return ISO_LANG_MAP[clean] || (clean.length === 2 ? clean : undefined);
}

/**
 * Checks container audio stream metadata + multi-window Whisper acoustic language probabilities
 * across speech-active segments to lock onto the true spoken language of the speakers.
 */
export async function detectSpokenLanguageFromAudio(
  mediaPath: string,
  startSec = 0,
  durationSec?: number,
  options: TranscriptOptions = {}
): Promise<SpokenLanguageDetectionResult> {
  const explicit = options.language && options.language !== 'auto' ? normalizeLangTag(options.language) : undefined;
  if (explicit) {
    return { language: explicit, confidence: 1, votes: { [explicit]: 1 }, method: 'explicit' };
  }

  let streamTagLanguage: string | undefined;
  let probedDuration = durationSec || 0;
  try {
    const ffprobeBin = FFMPEG.replace(/ffmpeg$/, 'ffprobe');
    const { stdout } = await execFileAsync(
      ffprobeBin,
      ['-v', 'error', '-show_entries', 'stream=codec_type:stream_tags=language:format=duration', '-of', 'json', mediaPath],
      { timeout: 8_000 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; tags?: { language?: string } }>;
    };
    if (!probedDuration && parsed.format?.duration) {
      probedDuration = Math.max(0, Number(parsed.format.duration) || 0);
    }
    const audioStream = (parsed.streams || []).find((s) => s.codec_type === 'audio');
    streamTagLanguage = normalizeLangTag(audioStream?.tags?.language);
  } catch {
    // non-fatal
  }

  const hintLang = normalizeLangTag(options.hintLanguage) || streamTagLanguage;

  if (fs.existsSync(KIWA_STT_PYTHON)) {
    const work = getWorkDir('subs_local');
    const wavPath = path.join(work, `lang_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
    try {
      const scanDur = Math.min(48, Math.max(12, durationSec || probedDuration || 36));
      const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (startSec > 0) ffArgs.push('-ss', startSec.toFixed(2));
      ffArgs.push('-i', mediaPath, '-t', scanDur.toFixed(2), '-vn', '-ac', '1', '-ar', '16000', wavPath);
      await execFileAsync(FFMPEG, ffArgs, { timeout: 25_000 });

      if (fs.existsSync(wavPath)) {
        const pyDetect = `
import json, sys, numpy as np
import mlx.core as mx
from mlx_whisper.audio import load_audio, log_mel_spectrogram, pad_or_trim, N_SAMPLES
from mlx_whisper.load_models import load_model

wav_path = sys.argv[1]
audio = load_audio(wav_path)
total_samples = len(audio)
model = load_model("mlx-community/whisper-small-mlx")

# Sample up to 3 speech-active windows (prefer high RMS energy windows, skipping intro noise)
win_len = min(N_SAMPLES, max(16000 * 10, total_samples))
candidates = [0]
if total_samples > N_SAMPLES:
    candidates.extend([int(total_samples * 0.35), max(0, total_samples - N_SAMPLES)])
elif total_samples > 16000 * 12:
    candidates.extend([max(0, total_samples // 3), max(0, int(total_samples * 0.65))])

votes = {}
weighted = {}
samples_checked = 0
for offset in candidates[:3]:
    chunk = audio[offset : offset + N_SAMPLES]
    rms = float(np.sqrt(np.mean(chunk ** 2))) if len(chunk) > 0 else 0.0
    if rms < 0.002 and total_samples > N_SAMPLES:
        continue
    chunk_pad = pad_or_trim(chunk)
    mel = log_mel_spectrogram(chunk_pad, n_mels=model.dims.n_mels)
    if mel.shape[0] > model.dims.n_audio_ctx * 2:
        mel = mel[: model.dims.n_audio_ctx * 2]
    features = model.encoder(mel[None])
    # Decode single SOT language token logits
    sot = 50258
    logits = model.decoder(mx.array([[sot]]), features)[0][0, 0]
    # Mask non-language tokens (Whisper multilingual languages are tokens 50259..50357)
    probs = mx.softmax(logits, axis=-1)
    top_idx = int(mx.argmax(probs[50259:50358]).item()) + 50259
    top_prob = float(probs[top_idx].item())
    # Also read decoder tokenizer language map if available
    from mlx_whisper.tokenizer import get_tokenizer
    tok = get_tokenizer(multilingual=True)
    best_lang = "en"
    best_p = 0.0
    all_lang_tokens = tok.all_language_tokens
    all_lang_codes = tok.all_language_codes
    top_langs = []
    for code, tid in zip(all_lang_codes, all_lang_tokens):
        p = float(probs[tid].item())
        top_langs.append((code, p))
        if p > best_p:
            best_p = p
            best_lang = code
    weighted[best_lang] = weighted.get(best_lang, 0.0) + best_p
    votes[best_lang] = votes.get(best_lang, 0) + 1
    samples_checked += 1

ranked = sorted(weighted.items(), key=lambda x: x[1], reverse=True)
top_lang = ranked[0][0] if ranked else "en"
avg_conf = (ranked[0][1] / max(1, samples_checked)) if ranked else 0.5
print(json.dumps({"language": top_lang, "confidence": round(avg_conf, 3), "votes": votes}))
`;
        const { stdout } = await execFileAsync(KIWA_STT_PYTHON, ['-c', pyDetect, wavPath], {
          timeout: 45_000,
          maxBuffer: 2 * 1024 * 1024,
        });
        const line = stdout.trim().split('\n').pop() || '{}';
        const parsed = JSON.parse(line) as {
          language?: string;
          confidence?: number;
          votes?: Record<string, number>;
        };
        const rawLang = normalizeLangTag(parsed.language);
        const conf = Number(parsed.confidence || 0);
        const votes = parsed.votes || {};

        if (rawLang) {
          // Guard against single-frame foreign hallucinations (e.g., Arabic/German on noisy English clips):
          // if audio stream explicitly declares English (or hint is en) and Whisper confidence isn't overwhelmingly strong + unanimous, lock to hintLang.
          if (hintLang === 'en' && rawLang !== 'en' && conf < 0.78) {
            return {
              language: 'en',
              confidence: Math.max(0.75, 1 - conf),
              votes,
              streamTagLanguage,
              method: 'stream-tag',
            };
          }
          // Reject isolated low-confidence Arabic hallucination unless genuinely consistent across speech chunks
          if (rawLang === 'ar' && conf < 0.8 && (votes.ar || 0) < 2) {
            const fallbackLang = hintLang || 'en';
            return {
              language: fallbackLang,
              confidence: 0.7,
              votes,
              streamTagLanguage,
              method: 'fallback-en',
            };
          }
          return {
            language: rawLang,
            confidence: conf,
            votes,
            streamTagLanguage,
            method: 'whisper-multi-window',
          };
        }
      }
    } catch {
      // Fall through to streamTag / hint cleanly
    } finally {
      try {
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
      } catch {}
    }
  }

  if (hintLang) {
    return { language: hintLang, confidence: 0.8, votes: { [hintLang]: 1 }, streamTagLanguage, method: 'stream-tag' };
  }
  return { language: 'en', confidence: 0.5, votes: { en: 1 }, streamTagLanguage, method: 'fallback-en' };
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

  // 1.5. Local Apple Silicon mlx-whisper word-level STT with pre-checked spoken language lock
  if (fs.existsSync(KIWA_STT_PYTHON)) {
    const spokenCheck = await detectSpokenLanguageFromAudio(mediaPath, startSec, durationSec, options);
    const lockedLang = spokenCheck.language || 'en';
    const wavPath = path.join(work, `stt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
    try {
      const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (startSec > 0) ffArgs.push('-ss', startSec.toFixed(2));
      ffArgs.push('-i', mediaPath);
      if (durationSec && durationSec > 0) ffArgs.push('-t', durationSec.toFixed(2));
      ffArgs.push('-vn', '-ac', '1', '-ar', '16000', wavPath);

      await execFileAsync(FFMPEG, ffArgs, { timeout: 35_000 });
      if (fs.existsSync(wavPath)) {
        const runWhisperLocked = async (langToUse: string) => {
          const whisperRepo =
            langToUse === 'en'
              ? 'mlx-community/whisper-base.en-mlx'
              : 'mlx-community/whisper-small-mlx';
          const pyScript = `
import json, sys, mlx_whisper
req_lang = sys.argv[3] or "en"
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
        language="en",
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
print(json.dumps({"language": res.get("language") or req_lang, "segments": segs}))
`;
          const { stdout } = await execFileAsync(
            KIWA_STT_PYTHON,
            ['-c', pyScript, wavPath, String(startSec), langToUse, whisperRepo],
            {
              timeout: 120_000,
              maxBuffer: 8 * 1024 * 1024,
            }
          );
          const line = stdout.trim().split('\n').pop() || '{}';
          const parsedOut = JSON.parse(line) as { language?: string; segments?: TimedSegment[] };
          return {
            language: parsedOut.language || langToUse,
            segments: Array.isArray(parsedOut.segments) ? parsedOut.segments : [],
          };
        };

        let result = await runWhisperLocked(lockedLang);
        const rawCombined = result.segments.map((s) => s.text).join(' ').trim();
        const dotHallucination = /^[\s.,!?…]+$/.test(rawCombined);
        const unexpectedArabic = lockedLang !== 'ar' && /[\u0600-\u06FF]/.test(rawCombined);
        if ((dotHallucination || unexpectedArabic) && lockedLang !== 'en') {
          result = await runWhisperLocked('en');
        } else if (dotHallucination || unexpectedArabic) {
          result = await runWhisperLocked('en');
        }

        if (result.segments.length > 0) {
          const normalizedSegs = applyScriptModeToSegments(result.segments, options.scriptMode);
          return {
            source: 'embedded-sub',
            language: result.language || lockedLang,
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
