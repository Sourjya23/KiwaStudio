/**
 * Phase 3: Shorts Cover Art Director & Safe-Zone Planner
 *
 * Mirrors AutoClip v1.8.0:
 *  - `backend/services/cover_brief_parts/planning.py` (recipes, scene-adaptive palettes)
 *  - `backend/services/cover_brief_parts/typesetting.py` (safe margins & face-chin clamp)
 *  - `backend/services/cover_fidelity.py` (zero-LLM YuNet nose-offset flip veto)
 */

export type CoverRecipe =
  | 'bold_statement'    // Multi-word EN condensed poster ("I LOVE COMPETITION")
  | 'tech_question'     // Question hook ending in ?
  | 'culture_editorial' // Calm editorial serif
  | 'photo_focus';      // Minimal high-contrast fallback

export type CoverTextZone = 'bottom' | 'left' | 'right';

export interface CoverSafeBox {
  x: number;
  y: number;
  maxWidth: number;
  maxHeight: number;
  textZone: CoverTextZone;
  chinClearancePx?: number;
}

export interface CoverBrief {
  version: 'brief-1';
  recipe: CoverRecipe;
  aspect: '9:16' | '16:9';
  textZone: CoverTextZone;
  lines: string[];
  emphasisPhrase: string;
  primaryColor: string;
  accentColor: string;
  fontFamily: 'BarlowCondensed-Black' | 'Impact' | 'Georgia';
  safeBox: CoverSafeBox;
}

export interface FaceBox {
  x: number; // left px
  y: number; // top px
  w: number; // width px
  h: number; // height px
}

export function classifyCoverRecipe(headline: string): CoverRecipe {
  const clean = (headline || '').trim();
  if (/[?？]$/.test(clean)) return 'tech_question';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && /^[\x20-\x7E]+$/.test(clean)) return 'bold_statement';
  return 'photo_focus';
}

export function pickSceneAdaptivePalette(
  recipe: CoverRecipe,
  avgRgb?: { r: number; g: number; b: number }
): { primaryColor: string; accentColor: string } {
  const r = avgRgb?.r ?? 24;
  const g = avgRgb?.g ?? 22;
  const b = avgRgb?.b ?? 22;

  switch (recipe) {
    case 'culture_editorial':
      return { primaryColor: '#FFF2DA', accentColor: g >= r ? '#FFD994' : '#F7C86A' };
    case 'tech_question':
      return { primaryColor: '#FAFAF8', accentColor: r - b > 8 ? '#A7F0E0' : '#FF866B' };
    case 'bold_statement':
      return { primaryColor: '#FFF8E9', accentColor: b - r > 12 ? '#FFD694' : '#FFD54C' };
    case 'photo_focus':
    default:
      return { primaryColor: '#FFF9F0', accentColor: '#9EDBCF' };
  }
}

/**
 * Splits a headline verbatim into 1–2 balanced lines (never invents words).
 * Example: "I LOVE COMPETITION" -> ["I LOVE", "COMPETITION"]
 */
export function splitHeadlineLines(headline: string, maxLines = 2): string[] {
  const words = (headline || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1 || maxLines <= 1) return words.length ? [words.join(' ')] : [];
  if (words.length === 2) return [words[0], words[1]];

  const totalChars = words.join(' ').length;
  const target = totalChars / 2;
  let bestSplit = 1;
  let bestDiff = Infinity;

  for (let i = 1; i < words.length; i++) {
    const firstLen = words.slice(0, i).join(' ').length;
    const diff = Math.abs(firstLen - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }

  return [
    words.slice(0, bestSplit).join(' '),
    words.slice(bestSplit).join(' '),
  ];
}

/**
 * Computes safe margins (L/R 7%, T 6%, B 8%) and clamps vertical cover headline
 * below the speaker's chin so text never overlaps the face.
 */
export function computeCoverSafeBox(params: {
  width: number;
  height: number;
  recipe: CoverRecipe;
  faceBox?: FaceBox;
}): CoverSafeBox {
  const { width: w, height: h, recipe, faceBox } = params;
  const isPortrait = h > w;

  let textZone: CoverTextZone = 'bottom';
  if (!isPortrait && faceBox) {
    const faceCenter = (faceBox.x + faceBox.w / 2) / Math.max(1, w);
    textZone = faceCenter < 0.46 ? 'right' : faceCenter > 0.54 ? 'left' : 'bottom';
  }

  const maxWidth = Math.round(
    w * (textZone === 'bottom' ? 0.86 : recipe === 'culture_editorial' ? 0.35 : 0.43)
  );
  let maxHeight = Math.round(h * (textZone === 'bottom' ? 0.32 : 0.66));
  let chinClearancePx: number | undefined;

  if (textZone === 'bottom' && faceBox) {
    const chinY = faceBox.y + faceBox.h;
    const room = Math.round(h * 0.91 - chinY);
    if (room > h * 0.14) {
      maxHeight = Math.min(maxHeight, room);
      chinClearancePx = room;
    }
  }

  const x = textZone === 'right' ? w - Math.round(w * 0.07) - maxWidth : Math.round(w * 0.07);
  const y = textZone === 'bottom' ? Math.round(h * 0.92) - maxHeight : Math.round((h - maxHeight) * 0.52);

  return { x, y, maxWidth, maxHeight, textZone, chinClearancePx };
}

/**
 * Zero-LLM flip veto (ported from AutoClip `cover_fidelity.py:_nose_offset`).
 * Rejects AI-edited covers when the speaker's facing direction flipped left <-> right.
 */
export function isFaceFlippedByNoseOffset(srcOffset: number, artOffset: number): boolean {
  return Math.min(srcOffset, artOffset) < -0.18 && Math.max(srcOffset, artOffset) > 0.18;
}

export function planCoverBrief(params: {
  headline: string;
  aspect: '9:16' | '16:9';
  width: number;
  height: number;
  faceBox?: FaceBox;
  avgBgRgb?: { r: number; g: number; b: number };
}): CoverBrief {
  const recipe = classifyCoverRecipe(params.headline);
  const { primaryColor, accentColor } = pickSceneAdaptivePalette(recipe, params.avgBgRgb);
  const lines = splitHeadlineLines(params.headline.toUpperCase(), 2);
  const emphasisPhrase = lines.length >= 2 ? lines[1] : lines[0] || '';
  const fontFamily =
    recipe === 'culture_editorial'
      ? 'Georgia'
      : recipe === 'bold_statement'
      ? 'BarlowCondensed-Black'
      : 'Impact';

  const safeBox = computeCoverSafeBox({
    width: params.width,
    height: params.height,
    recipe,
    faceBox: params.faceBox,
  });

  return {
    version: 'brief-1',
    recipe,
    aspect: params.aspect,
    textZone: safeBox.textZone,
    lines,
    emphasisPhrase,
    primaryColor,
    accentColor,
    fontFamily,
    safeBox,
  };
}
