/**
 * Pre-Edit Context-Aware Auto-Caption & Trendy Hook Engine
 *
 * Runs BEFORE a user opens Clip Studio so every clip in Review Queue arrives with:
 * 1. Full word-timed spoken captions (audio STT fallback via mlx-whisper when stream captions are missing/sparse)
 * 2. A context-aware trendy Hook Card banner cue (`id: "hook_auto_..."`, 0.0s..2.8s) derived from spoken content
 * 3. A trendy caption preset recommendation (`hormozi-bounce` / `glass-pill` / `word-pop`) matching the clip's energy
 */

import {
  buildClipCuesFromSegments,
  calibrateCuesToAudioOnset,
} from '../lib/opusCaptions';
import type {
  CaptionLanguage,
  CaptionScriptMode,
  CaptionStyle,
  KaraokeStyleMode,
  WordCue,
} from '../types';
import { draftHookCardOptions, cleanHookPhrase } from './hookCopyDrafter';
import { retrieveEpisodicContext } from './episodicRag';
import { synthesizeNarrativePostCaption, type NarrativeCaptionResult } from './narrativeCaptionWriter';
import { analyzeAudioSignals, probeMedia } from './opusPerception';
import { extractTranscriptFromLocalVideo, extractTranscriptFromUrl } from './opusTranscript';

export interface AutoHookCaptionInput {
  clipId?: string;
  title?: string;
  chapterTitle?: string;
  chapterRangeLabel?: string;
  videoPath?: string | null;
  streamUrl?: string;
  startSec?: number;
  durationSec?: number;
  captions?: WordCue[];
  hookSummary?: string;
  viralScore99?: number;
  captionSourcePref?: 'auto' | 'whisper' | 'youtube';
  language?: CaptionLanguage;
  scriptMode?: CaptionScriptMode;
  audioOnsetSec?: number | null;
  skipPostCaption?: boolean;
}

export interface AutoHookCaptionOutput {
  captions: WordCue[];
  hookBannerText: string;
  suggestedTitle: string;
  narrativePostCaption?: NarrativeCaptionResult;
  recommendedKaraokeMode: KaraokeStyleMode;
  captionStylePatch: Partial<CaptionStyle>;
  captionSourceUsed: 'local-whisper' | 'youtube-subs' | 'existing-cues' | 'context-hook-only';
  wasEnriched: boolean;
}

function isPlaceholderOrSparseCues(cues: WordCue[]): boolean {
  const spoken = cues.filter((c) => !String(c.id || '').startsWith('hook_') && c.text.trim().length > 0);
  if (spoken.length === 0) return true;
  const nonPlaceholder = spoken.filter((c) => !/^\[.*\]$/.test(c.text.trim()));
  if (nonPlaceholder.length === 0) return true;
  const totalWords = nonPlaceholder.reduce((acc, c) => acc + c.text.trim().split(/\s+/).length, 0);
  return nonPlaceholder.length < 2 && totalWords < 6;
}

function pickTrendyKaraokeMode(fullText: string, viralScore99 = 75): KaraokeStyleMode {
  const lower = fullText.toLowerCase();
  if (/\b(ai|llm|code|python|model|gpu|startup|tech|app|workflow)\b/.test(lower)) {
    return 'typewriter-mono';
  }
  if (
    viralScore99 >= 82 ||
    /\b(clutch|ace|insane|no way|stop|secret|never|crazy|omg|bro|wtf)\b/.test(lower) ||
    /[!?]/.test(fullText)
  ) {
    return 'hormozi-bounce';
  }
  return 'glass-pill';
}

export async function prepareContextHookAndCaptions(
  input: AutoHookCaptionInput
): Promise<AutoHookCaptionOutput> {
  const incoming = Array.isArray(input.captions) ? [...input.captions] : [];
  let spokenCues = incoming.filter((c) => !String(c.id || '').startsWith('hook_'));
  let captionSourceUsed: AutoHookCaptionOutput['captionSourceUsed'] =
    spokenCues.length > 0 ? 'existing-cues' : 'context-hook-only';
  let wasEnriched = false;

  let actualDur = Math.max(4, Number(input.durationSec || 24));
  let detectedOnsetSec = typeof input.audioOnsetSec === 'number' ? input.audioOnsetSec : null;

  const needsTranscript = isPlaceholderOrSparseCues(spokenCues);

  // 1) If clip cues are missing or sparse and we have a local MP4, transcribe ground-truth spoken audio
  if (needsTranscript && input.videoPath) {
    try {
      const probe = await probeMedia(input.videoPath);
      if (probe.durationSec > 1) actualDur = probe.durationSec;
      const audio = probe.hasAudio ? await analyzeAudioSignals(input.videoPath, [], true).catch(() => null) : null;
      if (audio && detectedOnsetSec === null) detectedOnsetSec = audio.firstAudioOnsetSec;

      if (input.captionSourcePref === 'youtube' && input.streamUrl && /^https?:\/\//i.test(input.streamUrl)) {
        const subRes = await extractTranscriptFromUrl(input.streamUrl, {
          language: input.language,
          scriptMode: input.scriptMode,
        }).catch(() => null);
        if (subRes && subRes.segments.length > 0) {
          const s0 = Math.max(0, Number(input.startSec || 0));
          const built = buildClipCuesFromSegments(subRes.segments, s0, s0 + actualDur);
          if (built.length > 0) {
            spokenCues = audio ? calibrateCuesToAudioOnset(built, audio.firstAudioOnsetSec, actualDur) : built;
            captionSourceUsed = 'youtube-subs';
            wasEnriched = true;
          }
        }
      }

      if (isPlaceholderOrSparseCues(spokenCues) && probe.hasAudio) {
        const stt = await extractTranscriptFromLocalVideo(
          input.videoPath,
          probe.subtitleStreams,
          audio ?? undefined,
          { language: input.language, scriptMode: input.scriptMode }
        ).catch(() => null);
        if (stt && stt.segments.length > 0) {
          const built = buildClipCuesFromSegments(stt.segments, 0, actualDur);
          if (built.length > 0) {
            spokenCues = built;
            captionSourceUsed = 'local-whisper';
            wasEnriched = true;
          }
        }
      }
    } catch {
      // Keep best available spokenCues cleanly
    }
  }

  // 2) Optional YouTube URL fallback if still sparse
  if (isPlaceholderOrSparseCues(spokenCues) && input.streamUrl && /^https?:\/\//i.test(input.streamUrl)) {
    const subRes = await extractTranscriptFromUrl(input.streamUrl, {
      language: input.language,
      scriptMode: input.scriptMode,
    }).catch(() => null);
    if (subRes && subRes.segments.length > 0) {
      const s0 = Math.max(0, Number(input.startSec || 0));
      const built = buildClipCuesFromSegments(subRes.segments, s0, s0 + actualDur);
      if (built.length > 0) {
        spokenCues =
          typeof detectedOnsetSec === 'number'
            ? calibrateCuesToAudioOnset(built, detectedOnsetSec, actualDur)
            : built;
        captionSourceUsed = 'youtube-subs';
        wasEnriched = true;
      }
    }
  }

  // 3) Check Episodic RAG / Winner Hook Memory for stronger context phrasing
  const fullSpokenText = spokenCues
    .filter((c) => !/^\[.*\]$/.test(c.text.trim()))
    .map((c) => c.text)
    .join(' ')
    .trim();
  const contextSeed = fullSpokenText || input.hookSummary || input.title || '';

  let ragStyleHint = '';
  try {
    const ragCtx = retrieveEpisodicContext(
      input.streamUrl || input.videoPath || 'global',
      contextSeed.slice(0, 260),
      0,
      actualDur,
      1
    );
    if (ragCtx.winnerExemplars[0]?.text) {
      ragStyleHint = ragCtx.winnerExemplars[0].text;
    }
  } catch {
    // Non-fatal SQLite fallback
  }

  // 4) Draft context-aware trendy Hook Card options
  const hookOptions = draftHookCardOptions({
    title: input.title,
    captions: spokenCues,
    hookSummary: input.hookSummary || ragStyleHint || fullSpokenText,
  });

  // Prefer the content-specific key quote/curiosity hook over generic boilerplate when spoken lines exist
  const keyQuoteDraft = hookOptions.find((h) => h.style === 'quote');
  const curiosityDraft = hookOptions.find((h) => h.style === 'curiosity');
  const chosenHook =
    keyQuoteDraft &&
    keyQuoteDraft.text.length >= 10 &&
    !/^(WATCH THIS|VIRAL MOMENT)/.test(keyQuoteDraft.text)
      ? keyQuoteDraft.text
      : curiosityDraft?.text || cleanHookPhrase(contextSeed, 5, 'WAIT FOR THIS MOMENT').toUpperCase();

  const existingHook = incoming.find((c) => String(c.id || '').startsWith('hook_'));
  const hookBannerText = existingHook?.text?.trim() || chosenHook;

  // Keep spoken cues clean inside the video (do not force an opening banner overlay inside video playback)
  const finalCues: WordCue[] = [...spokenCues];

  if (spokenCues.length > 0 && isPlaceholderOrSparseCues(incoming)) wasEnriched = true;

  const recommendedKaraokeMode = pickTrendyKaraokeMode(contextSeed, input.viralScore99);
  const narrativePostCaption = input.skipPostCaption
    ? undefined
    : await synthesizeNarrativePostCaption({
        clipTitle: input.title,
        chapterTitle: input.chapterTitle,
        chapterRangeLabel: input.chapterRangeLabel,
        durationSec: actualDur,
        videoPath: input.videoPath,
        captions: spokenCues,
        transcriptText: fullSpokenText,
        enableLlm: true,
      }).catch(() => undefined);

  const rawTitleLead = input.skipPostCaption
    ? input.title || hookBannerText
    : narrativePostCaption?.headlineCaption ||
      cleanHookPhrase(fullSpokenText || hookBannerText, 7, input.title || hookBannerText) ||
      input.title ||
      hookBannerText;
  const suggestedTitle =
    rawTitleLead.length > 6
      ? rawTitleLead.charAt(0).toUpperCase() + rawTitleLead.slice(1)
      : input.title || hookBannerText;

  return {
    captions: finalCues,
    hookBannerText: narrativePostCaption?.headlineCaption || hookBannerText,
    suggestedTitle,
    narrativePostCaption,
    recommendedKaraokeMode,
    captionStylePatch: {},
    captionSourceUsed,
    wasEnriched,
  };
}
