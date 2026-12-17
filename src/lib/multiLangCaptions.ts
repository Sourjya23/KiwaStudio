/**
 * Multi-Language Caption & Script Transliteration Engine
 * Supports 9 caption languages (`auto`, `en`, `hi`, `bn`, `ta`, `te`, `es`, `ar`, `ja`)
 * and zero-dependency Devanagari->Hinglish / Bengali->Banglish phonetic transliteration.
 */

import type { CaptionLanguage, CaptionScriptMode, WordCue } from '../types';

export interface CaptionLanguageMeta {
  code: CaptionLanguage;
  label: string;
  shortLabel: string;
  speechLocale: string;
  ytSubLang: string;
  supportsRomanized: boolean;
}

export const CAPTION_LANGUAGES: CaptionLanguageMeta[] = [
  { code: 'auto', label: 'Auto Detect', shortLabel: 'AUTO', speechLocale: 'en-US', ytSubLang: 'en.*,hi.*,bn.*', supportsRomanized: true },
  { code: 'en', label: 'English', shortLabel: 'EN', speechLocale: 'en-US', ytSubLang: 'en.*', supportsRomanized: false },
  { code: 'hi', label: 'Hindi / Hinglish', shortLabel: 'HI', speechLocale: 'hi-IN', ytSubLang: 'hi.*', supportsRomanized: true },
  { code: 'bn', label: 'Bengali / Banglish', shortLabel: 'BN', speechLocale: 'bn-IN', ytSubLang: 'bn.*', supportsRomanized: true },
  { code: 'ta', label: 'Tamil', shortLabel: 'TA', speechLocale: 'ta-IN', ytSubLang: 'ta.*', supportsRomanized: false },
  { code: 'te', label: 'Telugu', shortLabel: 'TE', speechLocale: 'te-IN', ytSubLang: 'te.*', supportsRomanized: false },
  { code: 'es', label: 'Spanish', shortLabel: 'ES', speechLocale: 'es-ES', ytSubLang: 'es.*', supportsRomanized: false },
  { code: 'ar', label: 'Arabic', shortLabel: 'AR', speechLocale: 'ar-SA', ytSubLang: 'ar.*', supportsRomanized: false },
  { code: 'ja', label: 'Japanese', shortLabel: 'JA', speechLocale: 'ja-JP', ytSubLang: 'ja.*', supportsRomanized: false },
];

export function getLanguageMeta(code?: CaptionLanguage): CaptionLanguageMeta {
  return CAPTION_LANGUAGES.find((l) => l.code === code) || CAPTION_LANGUAGES[0];
}

export function detectTextLanguage(text: string): CaptionLanguage {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(text)) return 'ja';
  return 'en';
}

const DEVA_VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'अं': 'am', 'अः': 'ah',
};

const DEVA_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', 'ः': 'h',
};

const DEVA_CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f',
};

const BN_VOWELS: Record<string, string> = {
  'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u',
  'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
};

const BN_MATRAS: Record<string, string> = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
  'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', 'ং': 'ng', 'ঁ': 'n', 'ঃ': 'h',
};

const BN_CONSONANTS: Record<string, string> = {
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
  'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y', 'ৎ': 't',
};

const VIRAMA_DEVA = '्';
const VIRAMA_BN = '্';

function transliterateIndicWord(
  word: string,
  vowels: Record<string, string>,
  matras: Record<string, string>,
  consonants: Record<string, string>,
  virama: string,
  inherentVowel: string
): string {
  const chars = Array.from(word);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '़' || ch === '়') continue;
    if (vowels[ch]) {
      out += vowels[ch];
      continue;
    }
    if (matras[ch]) {
      out += matras[ch];
      continue;
    }
    if (ch === virama) continue;
    if (consonants[ch]) {
      out += consonants[ch];
      const next = chars[i + 1];
      const isConsOrMatraNext = next && (Boolean(matras[next]) || next === virama);
      if (!isConsOrMatraNext && i < chars.length - 1) {
        out += inherentVowel;
      } else if (i === chars.length - 1 && (ch === 'र' || ch === 'র' || ch === 'य' || ch === 'য়')) {
        // common final inherent vowel suppression
      }
      continue;
    }
    out += ch;
  }
  return out;
}

export function transliterateDevanagariToHinglish(text: string): string {
  return text
    .split(/(\s+)/)
    .map((part) =>
      /[\u0900-\u097F]/.test(part)
        ? transliterateIndicWord(part, DEVA_VOWELS, DEVA_MATRAS, DEVA_CONSONANTS, VIRAMA_DEVA, 'a')
        : part
    )
    .join('');
}

export function transliterateBengaliToBanglish(text: string): string {
  return text
    .split(/(\s+)/)
    .map((part) =>
      /[\u0980-\u09FF]/.test(part)
        ? transliterateIndicWord(part, BN_VOWELS, BN_MATRAS, BN_CONSONANTS, VIRAMA_BN, 'o')
        : part
    )
    .join('');
}

export function formatTextForScriptMode(
  text: string,
  scriptMode: CaptionScriptMode = 'native'
): string {
  if (scriptMode !== 'romanized' || !text) return text;
  let out = text;
  if (/[\u0900-\u097F]/.test(out)) out = transliterateDevanagariToHinglish(out);
  if (/[\u0980-\u09FF]/.test(out)) out = transliterateBengaliToBanglish(out);
  return out;
}

export function romanizeCuesIfRequested(
  cues: WordCue[],
  scriptMode: CaptionScriptMode = 'native'
): WordCue[] {
  if (scriptMode !== 'romanized') return cues;
  return cues.map((cue) => ({
    ...cue,
    text: formatTextForScriptMode(cue.text, scriptMode),
    words: cue.words?.map((w) => ({
      ...w,
      text: formatTextForScriptMode(w.text, scriptMode),
    })),
  }));
}
