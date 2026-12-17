/**
 * Pure EditingScript state & operations engine (ports opus-pro/ai-producer-plugin & opus-skills).
 * Supports non-destructive timeline cuts, phrase deletion/replacement, profanity bleeping,
 * Hook Title Cards, speaker zoom framing, and compilation into FFmpeg segment plans.
 */

import type { AspectMode, CaptionStyle, VideoFilterConfig, WordCue } from '../types';
import { findProfanitySpans } from './opusCaptions';

export interface EditingSection {
  id: string;
  startSec: number;
  endSec: number;
  enabled: boolean;
  label?: string;
}

export interface TextOverlay {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  variant: 'hook-card' | 'callout';
  accentColor?: string;
}

export interface SpeakerFocusEffect {
  id: string;
  startSec: number;
  endSec: number;
  scale: number;
  focusX: number; // 0..1 normalized
  focusY: number; // 0..1 normalized
}

export interface CensorSpan {
  id: string;
  startSec: number;
  endSec: number;
  originalWord: string;
  maskedWord: string;
  beep: boolean;
}

export type EditingOp =
  | { type: 'trim_section'; startSec: number; endSec: number; sectionId?: string }
  | { type: 'split_section'; atSec: number }
  | { type: 'drop_section'; sectionId: string }
  | { type: 'reorder_sections'; sectionIds: string[] }
  | { type: 'delete_phrase'; phrase: string; startSec?: number; endSec?: number }
  | { type: 'replace_phrase'; fromText: string; toText: string; cueId?: string }
  | { type: 'set_style'; captionStyle?: Partial<CaptionStyle>; aspectMode?: AspectMode; videoFilter?: Partial<VideoFilterConfig> }
  | { type: 'add_text_overlay'; text: string; startSec?: number; endSec?: number; variant?: 'hook-card' | 'callout'; accentColor?: string }
  | { type: 'censor'; words?: string[]; beep?: boolean; cueId?: string }
  | { type: 'add_speaker_zoom'; startSec: number; endSec: number; scale?: number; focusX?: number; focusY?: number }
  | { type: 'remove_fillers'; words?: string[] }
  | { type: 'attach_intro_outro'; introText?: string; outroText?: string; durationSec?: number }
  | { type: 'add_broll_overlay'; label: string; startSec: number; endSec?: number; accentColor?: string };

export interface EditingScriptState {
  clipId: string;
  durationSec: number;
  aspectMode: AspectMode;
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  cues: WordCue[];
  sections: EditingSection[];
  deletedRanges: Array<{ startSec: number; endSec: number; reason: string }>;
  textOverlays: TextOverlay[];
  speakerEffects: SpeakerFocusEffect[];
  censorSpans: CensorSpan[];
  opHistory: EditingOp[];
}

export function createInitialEditingScript(params: {
  clipId: string;
  durationSec: number;
  aspectMode: AspectMode;
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  cues: WordCue[];
}): EditingScriptState {
  const dur = Math.max(0.5, Number(params.durationSec.toFixed(2)));
  return {
    clipId: params.clipId,
    durationSec: dur,
    aspectMode: params.aspectMode,
    captionStyle: { ...params.captionStyle },
    videoFilter: { ...params.videoFilter },
    cues: params.cues.map((c) => ({ ...c })),
    sections: [
      {
        id: 'sec_main_1',
        startSec: 0,
        endSec: dur,
        enabled: true,
        label: 'Main Clip',
      },
    ],
    deletedRanges: [],
    textOverlays: [],
    speakerEffects: [],
    censorSpans: [],
    opHistory: [],
  };
}

function maskProfaneWord(word: string): string {
  const clean = word.trim();
  if (clean.length <= 2) return '*'.repeat(clean.length);
  return clean[0] + '*'.repeat(clean.length - 1);
}

/**
 * Applies a sequence of opus EditingScript ops to produce updated cues, sections, overlays,
 * speaker zooms, and censor ranges without mutating the input state.
 */
export function applyEditingOps(
  initial: EditingScriptState,
  ops: EditingOp[]
): { state: EditingScriptState; warnings: string[]; summary: string[] } {
  const state: EditingScriptState = {
    ...initial,
    captionStyle: { ...initial.captionStyle },
    videoFilter: { ...initial.videoFilter },
    cues: initial.cues.map((c) => ({ ...c })),
    sections: initial.sections.map((s) => ({ ...s })),
    deletedRanges: initial.deletedRanges.map((d) => ({ ...d })),
    textOverlays: initial.textOverlays.map((o) => ({ ...o })),
    speakerEffects: initial.speakerEffects.map((e) => ({ ...e })),
    censorSpans: initial.censorSpans.map((c) => ({ ...c })),
    opHistory: [...initial.opHistory],
  };

  const warnings: string[] = [];
  const summary: string[] = [];

  for (const op of ops) {
    state.opHistory.push(op);

    switch (op.type) {
      case 'trim_section': {
        const s = Math.max(0, Number(op.startSec.toFixed(2)));
        const e = Math.min(state.durationSec, Number(op.endSec.toFixed(2)));
        if (e - s < 0.5) {
          warnings.push('Trim skipped: selection must be at least 0.5s long.');
          break;
        }
        if (op.sectionId) {
          const target = state.sections.find((sec) => sec.id === op.sectionId);
          if (target) {
            target.startSec = Math.max(target.startSec, s);
            target.endSec = Math.min(target.endSec, e);
          }
        } else {
          state.sections = [{ id: 'sec_trimmed', startSec: s, endSec: e, enabled: true, label: 'Trimmed Cut' }];
        }
        state.cues = state.cues
          .filter((c) => c.endSec > s && c.startSec < e)
          .map((c) => ({
            ...c,
            startSec: Number(Math.max(0, c.startSec - s).toFixed(2)),
            endSec: Number(Math.max(0.25, c.endSec - s).toFixed(2)),
          }));
        summary.push(`Trimmed clip window to ${s.toFixed(1)}s–${e.toFixed(1)}s.`);
        break;
      }

      case 'split_section': {
        const at = Number(op.atSec.toFixed(2));
        const idx = state.sections.findIndex((sec) => sec.enabled && at > sec.startSec + 0.3 && at < sec.endSec - 0.3);
        if (idx === -1) {
          warnings.push(`Split point ${at.toFixed(1)}s is too close to section edge.`);
          break;
        }
        const orig = state.sections[idx];
        const partA: EditingSection = {
          id: `${orig.id}_a`,
          startSec: orig.startSec,
          endSec: at,
          enabled: true,
          label: `${orig.label || 'Part'} A`,
        };
        const partB: EditingSection = {
          id: `${orig.id}_b`,
          startSec: at,
          endSec: orig.endSec,
          enabled: true,
          label: `${orig.label || 'Part'} B`,
        };
        state.sections.splice(idx, 1, partA, partB);
        summary.push(`Split timeline cleanly at ${at.toFixed(1)}s.`);
        break;
      }

      case 'drop_section': {
        const target = state.sections.find((s) => s.id === op.sectionId);
        if (!target) {
          warnings.push(`Section "${op.sectionId}" not found.`);
          break;
        }
        target.enabled = false;
        state.deletedRanges.push({
          startSec: target.startSec,
          endSec: target.endSec,
          reason: `Dropped section ${target.label || target.id}`,
        });
        summary.push(`Removed section (${target.startSec.toFixed(1)}s–${target.endSec.toFixed(1)}s).`);
        break;
      }

      case 'reorder_sections': {
        const byId = new Map(state.sections.map((s) => [s.id, s]));
        const reordered: EditingSection[] = [];
        for (const id of op.sectionIds) {
          const item = byId.get(id);
          if (item) {
            reordered.push(item);
            byId.delete(id);
          }
        }
        for (const leftover of byId.values()) reordered.push(leftover);
        state.sections = reordered;
        summary.push(`Reordered ${reordered.length} timeline sections.`);
        break;
      }

      case 'delete_phrase': {
        const needle = op.phrase.trim().toLowerCase();
        let cutStart = op.startSec;
        let cutEnd = op.endSec;

        if (cutStart === undefined || cutEnd === undefined) {
          const match = state.cues.find((c) => c.text.toLowerCase().includes(needle));
          if (!match) {
            warnings.push(`Phrase "${op.phrase}" was not found in spoken captions.`);
            break;
          }
          cutStart = match.startSec;
          cutEnd = match.endSec;
        }

        const safeStart = Math.max(0, Number(cutStart.toFixed(2)));
        const safeEnd = Math.min(state.durationSec, Number(cutEnd.toFixed(2)));
        const removedDur = safeEnd - safeStart;
        if (removedDur <= 0.12) {
          warnings.push('Matched phrase span is too short to splice safely.');
          break;
        }

        state.deletedRanges.push({
          startSec: safeStart,
          endSec: safeEnd,
          reason: `Deleted phrase "${op.phrase}"`,
        });

        // Remove cues overlapping the deleted slice and shift later cues back
        state.cues = state.cues
          .filter((c) => c.endSec <= safeStart + 0.05 || c.startSec >= safeEnd - 0.05)
          .map((c) =>
            c.startSec >= safeEnd - 0.05
              ? {
                  ...c,
                  startSec: Number(Math.max(0, c.startSec - removedDur).toFixed(2)),
                  endSec: Number(Math.max(0.25, c.endSec - removedDur).toFixed(2)),
                }
              : c
          );

        summary.push(`Cut phrase (${safeStart.toFixed(1)}s–${safeEnd.toFixed(1)}s) from audio & video.`);
        break;
      }

      case 'replace_phrase': {
        const from = op.fromText.trim();
        const to = op.toText.trim();
        if (!from || !to) break;
        const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, 'gi');
        let replaced = 0;
        state.cues = state.cues.map((c) => {
          if (op.cueId && c.id !== op.cueId) return c;
          if (!re.test(c.text)) return c;
          replaced++;
          return {
            ...c,
            text: c.text.replace(re, to),
          };
        });
        if (replaced > 0) {
          summary.push(`Updated caption text ("${from}" → "${to}").`);
        } else {
          warnings.push(`No caption matched "${from}".`);
        }
        break;
      }

      case 'set_style': {
        if (op.aspectMode) state.aspectMode = op.aspectMode;
        if (op.captionStyle) {
          state.captionStyle = { ...state.captionStyle, ...op.captionStyle };
        }
        if (op.videoFilter) {
          state.videoFilter = { ...state.videoFilter, ...op.videoFilter };
        }
        summary.push('Updated visual & caption style settings.');
        break;
      }

      case 'add_text_overlay': {
        const cleanText = op.text.trim().slice(0, 64);
        if (!cleanText) break;
        const startSec = Math.max(0, Number((op.startSec ?? 0).toFixed(2)));
        const endSec = Math.min(state.durationSec, Number((op.endSec ?? Math.min(3.2, state.durationSec)).toFixed(2)));
        state.textOverlays.push({
          id: `ov_${Date.now()}_${state.textOverlays.length}`,
          text: cleanText,
          startSec,
          endSec: Math.max(startSec + 0.8, endSec),
          variant: op.variant ?? 'hook-card',
          accentColor: op.accentColor ?? state.captionStyle.highlightColor ?? '#f8db52',
        });
        summary.push(`Added ${op.variant === 'callout' ? 'callout badge' : 'Hook Title Card'}: "${cleanText}".`);
        break;
      }

      case 'censor': {
        const beep = op.beep !== false;
        const customTargets = (op.words || []).map((w) => w.toLowerCase().trim()).filter(Boolean);
        let hits = 0;

        if (customTargets.length > 0) {
          for (const cue of state.cues) {
            if (op.cueId && cue.id !== op.cueId) continue;
            const lower = cue.text.toLowerCase();
            for (const target of customTargets) {
              if (!lower.includes(target)) continue;
              hits++;
              const masked = maskProfaneWord(target);
              const re = new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
              cue.text = cue.text.replace(re, masked);
              state.censorSpans.push({
                id: `cen_${state.censorSpans.length}`,
                startSec: cue.startSec,
                endSec: cue.endSec,
                originalWord: target,
                maskedWord: masked,
                beep,
              });
            }
          }
        } else {
          const detected = findProfanitySpans(state.cues);
          for (const span of detected) {
            if (op.cueId && span.cueId !== op.cueId) continue;
            const cue = state.cues.find((c) => c.id === span.cueId);
            if (!cue) continue;
            hits++;
            const masked = maskProfaneWord(span.word);
            const re = new RegExp(`\\b${span.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
            cue.text = cue.text.replace(re, masked);
            state.censorSpans.push({
              id: `cen_${state.censorSpans.length}`,
              startSec: span.startSec,
              endSec: span.endSec,
              originalWord: span.word,
              maskedWord: masked,
              beep,
            });
          }
        }

        if (hits > 0) {
          summary.push(
            `Censored ${hits} word(s) in subtitles${beep ? ' with a clean TV bleep tone' : ' (muted)'}.`
          );
        } else {
          warnings.push('No matching profanity or target words found to censor.');
        }
        break;
      }

      case 'add_speaker_zoom': {
        const s = Math.max(0, Number(op.startSec.toFixed(2)));
        const e = Math.min(state.durationSec, Number(op.endSec.toFixed(2)));
        if (e - s < 0.8) {
          warnings.push('Speaker zoom ignored: duration under 0.8s feels jumpy.');
          break;
        }
        const scale = Math.max(1.05, Math.min(1.85, op.scale ?? 1.25));
        const focusX = Math.max(0.18, Math.min(0.82, op.focusX ?? 0.5));
        const focusY = Math.max(0.18, Math.min(0.82, op.focusY ?? 0.45));
        state.speakerEffects.push({
          id: `spk_${state.speakerEffects.length}`,
          startSec: s,
          endSec: e,
          scale,
          focusX,
          focusY,
        });
        summary.push(`Added ${scale.toFixed(2)}x speaker focus zoom (${s.toFixed(1)}s–${e.toFixed(1)}s).`);
        break;
      }

      case 'remove_fillers': {
        const fillerPattern = op.words?.length
          ? new RegExp(`\\b(${op.words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi')
          : /\b(um+|uh+|uhh+|erm+|hmm+|you\s+know|basically)\b/gi;
        let removedCount = 0;
        const keptCues: WordCue[] = [];
        for (const cue of state.cues) {
          const nextText = cue.text.replace(fillerPattern, '').replace(/\s{2,}/g, ' ').replace(/^\s*[,.-]+\s*/, '').trim();
          if (nextText !== cue.text.trim()) removedCount++;
          if (!nextText) {
            state.deletedRanges.push({
              startSec: cue.startSec,
              endSec: cue.endSec,
              reason: `Removed filler "${cue.text.trim()}"`,
            });
          } else {
            keptCues.push({ ...cue, text: nextText });
          }
        }
        state.cues = keptCues;
        if (removedCount > 0) {
          summary.push(`Cleaned filler words/pauses across ${removedCount} cue(s).`);
        } else {
          warnings.push('No "um/uh/erm" filler phrases detected in transcript.');
        }
        break;
      }

      case 'attach_intro_outro': {
        const cardDur = Math.max(1.2, Math.min(4.0, op.durationSec ?? 2.4));
        let added = 0;
        if (op.introText?.trim()) {
          state.textOverlays.push({
            id: `ov_intro_${state.textOverlays.length}`,
            text: op.introText.trim(),
            startSec: 0,
            endSec: Math.min(state.durationSec, cardDur),
            variant: 'hook-card',
            accentColor: '#f8db52',
          });
          added++;
        }
        if (op.outroText?.trim()) {
          const outStart = Math.max(0, Number((state.durationSec - cardDur).toFixed(2)));
          state.textOverlays.push({
            id: `ov_outro_${state.textOverlays.length}`,
            text: op.outroText.trim(),
            startSec: outStart,
            endSec: state.durationSec,
            variant: 'callout',
            accentColor: '#8ce99a',
          });
          added++;
        }
        if (added > 0) {
          summary.push(`Attached ${added} intro/outro card(s).`);
        } else {
          warnings.push('No intro or outro text provided.');
        }
        break;
      }

      case 'add_broll_overlay': {
        const label = op.label.trim();
        if (!label) break;
        const s = Math.max(0, Number(op.startSec.toFixed(2)));
        const e = Math.min(state.durationSec, Math.max(s + 1.2, Number((op.endSec ?? s + 2.5).toFixed(2))));
        state.textOverlays.push({
          id: `ov_broll_${state.textOverlays.length}`,
          text: `B-ROLL: ${label.toUpperCase()}`,
          startSec: s,
          endSec: e,
          variant: 'callout',
          accentColor: op.accentColor || '#74c0fc',
        });
        summary.push(`Added visual B-Roll callout "${label}" (${s.toFixed(1)}s–${e.toFixed(1)}s).`);
        break;
      }
    }
  }

  return { state, warnings, summary };
}

/**
 * Compiles enabled sections minus deleted ranges into contiguous FFmpeg keep segments.
 */
export function compileKeepSegments(state: EditingScriptState): Array<{ startSec: number; endSec: number }> {
  const activeSections = state.sections.filter((s) => s.enabled && s.endSec - s.startSec > 0.15);
  const deleted = [...state.deletedRanges].sort((a, b) => a.startSec - b.startSec);

  const out: Array<{ startSec: number; endSec: number }> = [];
  for (const sec of activeSections) {
    let cursor = sec.startSec;
    for (const del of deleted) {
      if (del.endSec <= cursor || del.startSec >= sec.endSec) continue;
      if (del.startSec > cursor + 0.08) {
        out.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(del.startSec.toFixed(3)) });
      }
      cursor = Math.max(cursor, del.endSec);
    }
    if (sec.endSec - cursor > 0.08) {
      out.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(sec.endSec.toFixed(3)) });
    }
  }
  return out;
}
