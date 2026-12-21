/**
 * Phase 2: Caption & Pre-Edit Packaging Templates + Template Matcher v2
 *
 * Mirrors AutoClip v1.8.0:
 *  - `backend/services/studio/template_matcher_v2.py` (deterministic <5ms scorer)
 *  - `backend/services/studio/packaging_plan.py` (single caption-owner arbiter)
 *  - Curated flagship archetypes verified in `Research-Media-Autoclip/`
 */

export type LayoutArchetype =
  | 'full_bleed_pill'   // highlight_note: white pills, active word flips color
  | 'sandwich_podcast'  // podcast_dark: ON AIR header + uncropped 16:9 + serif quote
  | 'sandwich_replay'   // replay_pulse: elapsed timer + Replay tag + uncropped 16:9
  | 'dual_split_seam'   // clock_table: top action / center seam bar / bottom cam
  | 'editorial_serif'   // wingspan: calm cream/dark-green serif sandwich
  | 'depth_glow';       // depth_neon_glow: outlined neon word behind speaker

export type ContentFormat =
  | 'talking_head'
  | 'podcast_duo'
  | 'gaming'
  | 'sports'
  | 'keynote'
  | 'vlog'
  | 'documentary';

export type EnergyLevel = 'calm' | 'moderate' | 'punchy';
export type CaptionDensity = 'sparse' | 'standard' | 'heavy';
export type CaptionOwner = 'ffmpeg_burn' | 'html_template' | 'none';

export interface TemplateMatchProfile {
  id: string;
  name: string;
  archetype: LayoutArchetype;
  aspects: Array<'9:16' | '16:9'>;
  needsFace: boolean;
  subjectLayer: boolean;
  formats: Partial<Record<ContentFormat, number>>; // 0..1 fit score
  energy: EnergyLevel;
  captionDensity: CaptionDensity;
  languageFit: Array<'en' | 'zh' | 'hi' | 'bn' | 'ar' | 'bilingual'>;
  platforms: Array<'shorts' | 'tiktok' | 'reels' | 'youtube'>;
  /** Default visual palette tokens for pre-edit rendering */
  palette: {
    headerBg: string;
    bottomBg: string;
    primaryText: string;
    accent: string;
  };
  /** Where the caption band sits (0..1 of frame height) */
  captionY: number;
  ordinaryFootageVerified: boolean;
}

export interface TemplateMatchInput {
  aspect: '9:16' | '16:9';
  format: ContentFormat;
  energy: EnergyLevel;
  language: 'en' | 'zh' | 'hi' | 'bn' | 'ar' | 'bilingual';
  platform: 'shorts' | 'tiktok' | 'reels' | 'youtube';
  hasFace: boolean;
  hasSubtitles: boolean;
}

export interface TemplateMatchResult {
  template: TemplateMatchProfile;
  score: number;
  reasons: string[];
}

export const FLAGSHIP_CAPTION_TEMPLATES: TemplateMatchProfile[] = [
  {
    id: 'highlight_note',
    name: 'Highlighter Pills',
    archetype: 'full_bleed_pill',
    aspects: ['9:16'],
    needsFace: true,
    subjectLayer: false,
    formats: { talking_head: 0.97, keynote: 0.85, vlog: 0.72 },
    energy: 'moderate',
    captionDensity: 'heavy',
    languageFit: ['en', 'hi', 'bn', 'zh', 'bilingual'],
    platforms: ['shorts', 'tiktok', 'reels'],
    palette: {
      headerBg: 'transparent',
      bottomBg: 'transparent',
      primaryText: '#14151A',
      accent: '#FFE548',
    },
    captionY: 0.58,
    ordinaryFootageVerified: true,
  },
  {
    id: 'podcast_dark',
    name: 'Midnight FM',
    archetype: 'sandwich_podcast',
    aspects: ['9:16'],
    needsFace: true,
    subjectLayer: false,
    formats: { podcast_duo: 0.97, talking_head: 0.78, keynote: 0.65 },
    energy: 'moderate',
    captionDensity: 'standard',
    languageFit: ['en', 'hi', 'bn', 'bilingual'],
    platforms: ['shorts', 'tiktok', 'reels'],
    palette: {
      headerBg: '#1C130C',
      bottomBg: '#18110C',
      primaryText: '#F5EFE6',
      accent: '#FF4F18',
    },
    captionY: 0.74,
    ordinaryFootageVerified: true,
  },
  {
    id: 'replay_pulse',
    name: 'Replay Pulse',
    archetype: 'sandwich_replay',
    aspects: ['9:16'],
    needsFace: false,
    subjectLayer: false,
    formats: { gaming: 0.96, sports: 0.94, vlog: 0.62 },
    energy: 'punchy',
    captionDensity: 'sparse',
    languageFit: ['en', 'hi', 'bn', 'zh', 'ar', 'bilingual'],
    platforms: ['shorts', 'tiktok', 'reels'],
    palette: {
      headerBg: '#141214',
      bottomBg: '#141214',
      primaryText: '#FFFFFF',
      accent: '#FF4F18',
    },
    captionY: 0.72,
    ordinaryFootageVerified: true,
  },
  {
    id: 'clock_table',
    name: 'Split Seam Clock',
    archetype: 'dual_split_seam',
    aspects: ['9:16'],
    needsFace: true,
    subjectLayer: false,
    formats: { gaming: 0.92, podcast_duo: 0.80, sports: 0.78 },
    energy: 'moderate',
    captionDensity: 'standard',
    languageFit: ['en', 'bilingual'],
    platforms: ['shorts', 'tiktok', 'reels'],
    palette: {
      headerBg: '#EFE9D9',
      bottomBg: '#17191A',
      primaryText: '#FFFFFF',
      accent: '#17191A',
    },
    captionY: 0.86,
    ordinaryFootageVerified: true,
  },
  {
    id: 'wingspan',
    name: 'Editorial Frame',
    archetype: 'editorial_serif',
    aspects: ['9:16'],
    needsFace: false,
    subjectLayer: false,
    formats: { documentary: 0.96, keynote: 0.80, vlog: 0.74 },
    energy: 'calm',
    captionDensity: 'sparse',
    languageFit: ['en', 'bilingual'],
    platforms: ['shorts', 'reels'],
    palette: {
      headerBg: '#F4EDDB',
      bottomBg: '#0E3F35',
      primaryText: '#F4EDDB',
      accent: '#D8A24A',
    },
    captionY: 0.74,
    ordinaryFootageVerified: true,
  },
  {
    id: 'depth_neon_glow',
    name: 'Depth Neon Glow',
    archetype: 'depth_glow',
    aspects: ['9:16'],
    needsFace: true,
    subjectLayer: true,
    formats: { talking_head: 0.94, keynote: 0.88, podcast_duo: 0.52 },
    energy: 'punchy',
    captionDensity: 'sparse',
    languageFit: ['en', 'bilingual'],
    platforms: ['shorts', 'tiktok', 'reels'],
    palette: {
      headerBg: 'transparent',
      bottomBg: 'transparent',
      primaryText: '#FFFFFF',
      accent: '#37E7FF',
    },
    captionY: 0.72,
    ordinaryFootageVerified: true,
  },
];

const ENERGY_ORDER: Record<EnergyLevel, number> = { calm: 0, moderate: 1, punchy: 2 };

/**
 * Deterministic <5ms Template Matcher v2 (ported from AutoClip `template_matcher_v2.py`).
 */
export function matchTemplatesV2(
  input: TemplateMatchInput,
  catalog: TemplateMatchProfile[] = FLAGSHIP_CAPTION_TEMPLATES,
  topK = 3
): TemplateMatchResult[] {
  const scored: TemplateMatchResult[] = catalog.map((tpl) => {
    let score = 0;
    const reasons: string[] = [];

    // Aspect compatibility (+2.0 match, -4.0 mismatch)
    if (tpl.aspects.includes(input.aspect)) {
      score += 2.0;
      reasons.push(`${input.aspect} fit`);
    } else {
      score -= 4.0;
    }

    // Format weighted match (best_weight * 3.5)
    const fmtWeight = tpl.formats[input.format] ?? 0;
    if (fmtWeight > 0) {
      score += fmtWeight * 3.5;
      reasons.push(`${input.format} (${Math.round(fmtWeight * 100)}%)`);
    }

    // Energy / pace (+1.5 exact, +0.6 adjacent, -0.8 opposite)
    const diff = Math.abs(ENERGY_ORDER[tpl.energy] - ENERGY_ORDER[input.energy]);
    if (diff === 0) {
      score += 1.5;
      reasons.push(`${input.energy} pace`);
    } else if (diff === 1) {
      score += 0.6;
    } else {
      score -= 0.8;
    }

    // Language fit
    if (tpl.languageFit.includes(input.language)) {
      score += input.language === 'zh' ? 1.2 : 1.0;
    } else if (input.language === 'zh') {
      score -= 2.5;
    }

    // Platform fit
    if (tpl.platforms.includes(input.platform)) {
      score += 1.2;
    }

    // Face & subtitle safety checks
    if (!input.hasFace && tpl.needsFace) score -= 2.0;
    else if (input.hasFace && tpl.needsFace) score += 0.4;

    if (!input.hasSubtitles && tpl.captionDensity === 'heavy') score -= 1.5;
    else if (input.hasSubtitles && tpl.captionDensity !== 'sparse') score += 0.5;

    if (score > 0 && tpl.ordinaryFootageVerified) score += 0.8;

    return { template: tpl, score: Number(score.toFixed(2)), reasons };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id))
    .slice(0, Math.max(1, topK));
}

/**
 * Single caption-owner arbiter (ported from AutoClip `packaging_plan.py`).
 * Prevents double-burning captions or stacking conflicting caption layers.
 */
export function resolveCaptionOwner(opts: {
  hasSubtitles: boolean;
  useHtmlOverlay?: boolean;
}): CaptionOwner {
  if (!opts.hasSubtitles) return 'none';
  return opts.useHtmlOverlay ? 'html_template' : 'ffmpeg_burn';
}
