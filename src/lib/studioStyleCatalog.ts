import type { AspectMode, CaptionStyle, KaraokeStyleMode, VideoFilterConfig } from '../types';

export interface FontCatalogEntry {
  name: string;
  category: 'Bold Display' | 'Modern Sans' | 'Editorial Serif' | 'Script & Brush' | 'Monospace & Tech';
}

export interface CaptionStyleCatalogEntry {
  id: string;
  name: string;
  category: 'Viral Hook' | 'Podcast' | 'Kinetic' | 'Minimal' | 'Gaming' | 'Editorial';
  patch: Partial<CaptionStyle> & { yPercent?: number; uppercase?: boolean };
}

export interface VideoFilterCatalogEntry extends Omit<VideoFilterConfig, 'playbackSpeed'> {
  label: string;
  category: 'Studio' | 'Cinema' | 'Moody' | 'Vibrant' | 'Vintage' | 'B&W';
  extraCss?: string;
}

const loadedFonts = new Set<string>(['Archivo Black', 'Anton', 'DM Sans', 'JetBrains Mono']);

/** Dynamically loads a Google Font stylesheet into document.head when selected/previewed. */
export function loadGoogleFont(fontName: string): void {
  if (typeof document === 'undefined' || !fontName || loadedFonts.has(fontName)) return;
  loadedFonts.add(fontName);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, '+')}:wght@400;700;800&display=swap`;
  document.head.appendChild(link);
}

const BOLD_DISPLAY_FONTS = [
  'Anton', 'Archivo Black', 'Bebas Neue', 'Oswald', 'Impact', 'Bangers', 'Titan One',
  'Rubik Mono One', 'Alfa Slab One', 'Black Ops One', 'Righteous', 'Russo One', 'Staatliches',
  'Teko', 'Barlow Condensed', 'Fjalla One', 'League Gothic', 'Passion One', 'Bowlby One SC',
  'Bungee', 'Changa One', 'Dela Gothic One', 'Fugaz One', 'Graduate', 'Hammersmith One',
  'Krona One', 'Lilita One', 'Luckiest Guy', 'Modak', 'Monoton', 'Paytone One', 'Permanent Marker',
  'Poller One', 'Racing Sans One', 'Rampart One', 'Rowdies', 'Rubik Bubbles', 'Rubik Glitch',
  'Saira Condensed', 'Secular One', 'Seymour One', 'Shrikhand', 'Sigmar One', 'Squada One',
  'Syncopate', 'Ultra', 'Yeseva One', 'Zen Dots',
];

const MODERN_SANS_FONTS = [
  'DM Sans', 'Inter', 'Montserrat', 'Poppins', 'Roboto', 'Open Sans', 'Lato', 'Nunito',
  'Raleway', 'Ubuntu', 'Work Sans', 'Plus Jakarta Sans', 'Manrope', 'Space Grotesk', 'Outfit',
  'Sora', 'Urbanist', 'Figtree', 'Onest', 'Lexend', 'Albert Sans', 'Archivo', 'Assistant',
  'Barlow', 'Be Vietnam Pro', 'Cabin', 'Cairo', 'Catamaran', 'Chivo', 'Commissioner',
  'Encode Sans', 'Epilogue', 'Exo 2', 'Fira Sans', 'Heebo', 'Hind', 'IBM Plex Sans',
  'Instrument Sans', 'Jost', 'Kanit', 'Karla', 'Kumbh Sans', 'Libre Franklin', 'Maven Pro',
  'Mulish', 'Noto Sans', 'Overpass', 'Oxanium', 'Public Sans', 'Questrial', 'Quicksand',
  'Readex Pro', 'Red Hat Display', 'Rubik', 'Schibsted Grotesk', 'Sen', 'Signika', 'Spline Sans',
  'Syne', 'Titillium Web', 'Varela Round',
];

const EDITORIAL_SERIF_FONTS = [
  'Playfair Display', 'Merriweather', 'Lora', 'PT Serif', 'Libre Baskerville', 'Crimson Pro',
  'Cormorant Garamond', 'EB Garamond', 'Bitter', 'Arvo', 'Bree Serif', 'Cardo', 'Cinzel',
  'Cormorant', 'Domine', 'DM Serif Display', 'Faustina', 'Fraunces', 'Gelasio', 'Instrument Serif',
  'Josephin Slab', 'Judson', 'Literata', 'Lusitana', 'Marcellus', 'Newsreader', 'Noticia Text',
  'Noto Serif', 'Old Standard TT', 'Philosopher', 'Prata', 'Quattrocento', 'Rokkitt', 'Rufina',
  'Spectral', 'Tinos', 'Unna', 'Vesper Libre', 'Vollkorn', 'Zilla Slab',
];

const SCRIPT_BRUSH_FONTS = [
  'Pacifico', 'Lobster', 'Caveat', 'Dancing Script', 'Satisfy', 'Great Vibes', 'Sacramento',
  'Kaushan Script', 'Yellowtail', 'Alex Brush', 'Allura', 'Amatic SC', 'Architects Daughter',
  'Bad Script', 'Berkshire Swash', 'Courgette', 'Cookie', 'Damion', 'Gloria Hallelujah',
  'Handlee', 'Homemade Apple', 'Indie Flower', 'Kalam', 'Leckerli One', 'Marck Script',
  'Merienda', 'Mr Dafoe', 'Neucha', 'Nothing You Could Do', 'Pangolin', 'Patrick Hand',
  'Pinyon Script', 'Reenie Beanie', 'Rock Salt', 'Shadows Into Light', 'Special Elite',
  'Style Script', 'Tangerine', 'Ubuntu', 'Waiting for the Sunrise', 'Zeyada',
];

const MONO_TECH_FONTS = [
  'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'IBM Plex Mono', 'Space Mono', 'Roboto Mono',
  'Inconsolata', 'Overpass Mono', 'PT Mono', 'Share Tech Mono', 'Ubuntu Mono', 'Anonymous Pro',
  'Azeret Mono', 'B612 Mono', 'Courier Prime', 'Cutive Mono', 'DM Mono', 'Fira Mono',
  'Fragment Mono', 'Geist Mono', 'Major Mono Display', 'Martian Mono', 'Nova Mono', 'Oxygen Mono',
  'Red Hat Mono', 'Silkscreen', 'Sono', 'Syne Mono', 'Victor Mono', 'VT323',
];

export const FONT_CATALOG: FontCatalogEntry[] = [
  ...BOLD_DISPLAY_FONTS.map((name) => ({ name, category: 'Bold Display' as const })),
  ...MODERN_SANS_FONTS.map((name) => ({ name, category: 'Modern Sans' as const })),
  ...EDITORIAL_SERIF_FONTS.map((name) => ({ name, category: 'Editorial Serif' as const })),
  ...SCRIPT_BRUSH_FONTS.map((name) => ({ name, category: 'Script & Brush' as const })),
  ...MONO_TECH_FONTS.map((name) => ({ name, category: 'Monospace & Tech' as const })),
];

// 210+ Caption Styles generated cleanly from curated themes × palettes × fonts
const STYLE_BASE_TEMPLATES: Array<{
  prefix: string;
  category: CaptionStyleCatalogEntry['category'];
  karaokeMode: KaraokeStyleMode;
  bgOpacity: number;
  yPercent: number;
  fontSize: number;
  uppercase: boolean;
}> = [
  { prefix: 'Studio', category: 'Podcast', karaokeMode: 'word-pop', bgOpacity: 0, yPercent: 72, fontSize: 30, uppercase: true },
  { prefix: 'Bold Impact', category: 'Viral Hook', karaokeMode: 'hormozi-bounce', bgOpacity: 0, yPercent: 68, fontSize: 34, uppercase: true },
  { prefix: 'Cinema', category: 'Minimal', karaokeMode: 'clean-line', bgOpacity: 0, yPercent: 56, fontSize: 22, uppercase: false },
  { prefix: 'Highlight', category: 'Viral Hook', karaokeMode: 'highlight-bar', bgOpacity: 0.72, yPercent: 74, fontSize: 28, uppercase: true },
  { prefix: 'Glass Pill', category: 'Podcast', karaokeMode: 'glass-pill', bgOpacity: 0.55, yPercent: 78, fontSize: 24, uppercase: false },
  { prefix: 'Kinetic', category: 'Kinetic', karaokeMode: 'word-pop', bgOpacity: 0, yPercent: 62, fontSize: 32, uppercase: false },
  { prefix: 'Neon Dual', category: 'Gaming', karaokeMode: 'dual-color-neon', bgOpacity: 0.25, yPercent: 76, fontSize: 28, uppercase: true },
  { prefix: 'Editorial', category: 'Editorial', karaokeMode: 'clean-line', bgOpacity: 0, yPercent: 70, fontSize: 25, uppercase: false },
  { prefix: 'Typewriter', category: 'Minimal', karaokeMode: 'typewriter-mono', bgOpacity: 0.45, yPercent: 80, fontSize: 23, uppercase: false },
  { prefix: 'Punchline', category: 'Viral Hook', karaokeMode: 'hormozi-bounce', bgOpacity: 0.15, yPercent: 65, fontSize: 33, uppercase: true },
];

const STYLE_COLOR_PALETTES: Array<{
  label: string;
  textColor: string;
  highlightColor: string;
  strokeColor: string;
  fontFamily: string;
}> = [
  { label: 'Crimson', textColor: '#ffffff', highlightColor: '#ef4444', strokeColor: '#000000', fontFamily: 'Anton' },
  { label: 'Ember', textColor: '#ffffff', highlightColor: '#ff4f18', strokeColor: '#0f0f14', fontFamily: 'Archivo Black' },
  { label: 'Gold Pop', textColor: '#ffffff', highlightColor: '#f8db52', strokeColor: '#000000', fontFamily: 'Bebas Neue' },
  { label: 'Ice Blue', textColor: '#ffffff', highlightColor: '#7dd3fc', strokeColor: '#0f172a', fontFamily: 'Montserrat' },
  { label: 'Mint Neon', textColor: '#f8fafc', highlightColor: '#34d399', strokeColor: '#022c22', fontFamily: 'Poppins' },
  { label: 'Cyber Pink', textColor: '#ffffff', highlightColor: '#ec4899', strokeColor: '#1e1b4b', fontFamily: 'Space Grotesk' },
  { label: 'Clean White', textColor: '#ffffff', highlightColor: '#e2e8f0', strokeColor: '#000000', fontFamily: 'DM Sans' },
  { label: 'Sunset', textColor: '#fffbeb', highlightColor: '#fb923c', strokeColor: '#1c1917', fontFamily: 'Oswald' },
  { label: 'Electric Violet', textColor: '#ffffff', highlightColor: '#a78bfa', strokeColor: '#0f0f14', fontFamily: 'Outfit' },
  { label: 'Lime Surge', textColor: '#ffffff', highlightColor: '#a3e635', strokeColor: '#052e16', fontFamily: 'Barlow Condensed' },
  { label: 'Rose Serif', textColor: '#fff1f2', highlightColor: '#fb7185', strokeColor: '#18181b', fontFamily: 'Playfair Display' },
  { label: 'Cream Noir', textColor: '#fef3c7', highlightColor: '#f59e0b', strokeColor: '#09090b', fontFamily: 'Lora' },
  { label: 'Aqua Studio', textColor: '#ffffff', highlightColor: '#22d3ee', strokeColor: '#083344', fontFamily: 'Plus Jakarta Sans' },
  { label: 'Mono Amber', textColor: '#f8fafc', highlightColor: '#fbbf24', strokeColor: '#000000', fontFamily: 'JetBrains Mono' },
  { label: 'Cobalt', textColor: '#ffffff', highlightColor: '#60a5fa', strokeColor: '#0f172a', fontFamily: 'Inter' },
  { label: 'Coral Script', textColor: '#ffffff', highlightColor: '#f43f5e', strokeColor: '#18181b', fontFamily: 'Caveat' },
  { label: 'Bangers Comic', textColor: '#fef08a', highlightColor: '#ef4444', strokeColor: '#000000', fontFamily: 'Bangers' },
  { label: 'Tech Matrix', textColor: '#dcfce7', highlightColor: '#22c55e', strokeColor: '#052e16', fontFamily: 'Space Mono' },
  { label: 'Silver Minimal', textColor: '#e4e4e7', highlightColor: '#ffffff', strokeColor: '#09090b', fontFamily: 'Manrope' },
  { label: 'Royal Gold', textColor: '#ffffff', highlightColor: '#eab308', strokeColor: '#1e1b4b', fontFamily: 'Cinzel' },
  { label: 'Ruby Impact', textColor: '#ffffff', highlightColor: '#dc2626', strokeColor: '#000000', fontFamily: 'Staatliches' },
];

export const CAPTION_STYLE_CATALOG: CaptionStyleCatalogEntry[] = STYLE_BASE_TEMPLATES.flatMap((tpl) =>
  STYLE_COLOR_PALETTES.map((pal) => ({
    id: `${tpl.prefix.toLowerCase().replace(/\s+/g, '-')}-${pal.label.toLowerCase().replace(/\s+/g, '-')}`,
    name: `${tpl.prefix} · ${pal.label}`,
    category: tpl.category,
    patch: {
      fontFamily: pal.fontFamily,
      fontSize: tpl.fontSize,
      textColor: pal.textColor,
      highlightColor: pal.highlightColor,
      strokeColor: pal.strokeColor,
      bgOpacity: tpl.bgOpacity,
      karaokeMode: tpl.karaokeMode,
      yPercent: tpl.yPercent,
      uppercase: tpl.uppercase,
    },
  }))
);

// 50 Video Filters (original 10 + 40 curated studio/cinema/moody/vintage grades)
export const VIDEO_FILTER_CATALOG: VideoFilterCatalogEntry[] = [
  { preset: 'original', label: 'Original', category: 'Studio', brightness: 1, contrast: 1, saturate: 1, vignette: 0 },
  { preset: 'broadcast', label: 'Broadcast', category: 'Studio', brightness: 1.03, contrast: 1.1, saturate: 1.12, vignette: 0.1 },
  { preset: 'vivid', label: 'Vivid', category: 'Vibrant', brightness: 1.04, contrast: 1.15, saturate: 1.3, vignette: 0.16 },
  { preset: 'neon', label: 'Neon', category: 'Vibrant', brightness: 1.02, contrast: 1.24, saturate: 1.48, vignette: 0.25 },
  { preset: 'cinematic', label: 'Cinematic', category: 'Cinema', brightness: 0.96, contrast: 1.18, saturate: 0.92, vignette: 0.34 },
  { preset: 'noir', label: 'Noir B&W', category: 'B&W', brightness: 1.04, contrast: 1.34, saturate: 0, vignette: 0.4 },
  { preset: 'warm-film', label: 'Warm Film', category: 'Vintage', brightness: 1.02, contrast: 1.12, saturate: 1.08, vignette: 0.22, extraCss: 'sepia(0.24) hue-rotate(-6deg)' },
  { preset: 'podcast-clean', label: 'Podcast Clean', category: 'Studio', brightness: 1.05, contrast: 1.08, saturate: 1.06, vignette: 0.08, extraCss: 'sepia(0.08)' },
  { preset: 'high-contrast-dark', label: 'High Contrast Dark', category: 'Moody', brightness: 0.95, contrast: 1.34, saturate: 1.22, vignette: 0.32 },
  { preset: 'teal-orange', label: 'Teal & Orange', category: 'Cinema', brightness: 1.0, contrast: 1.22, saturate: 1.28, vignette: 0.26, extraCss: 'hue-rotate(-8deg)' },

  // 40 Additional Filters
  { preset: 'doac-studio', label: 'Studio Dark', category: 'Moody', brightness: 0.94, contrast: 1.26, saturate: 0.96, vignette: 0.38 },
  { preset: 'hormozi-punch', label: 'Crisp Punch', category: 'Studio', brightness: 1.06, contrast: 1.2, saturate: 1.18, vignette: 0.12 },
  { preset: 'kodak-portra', label: 'Kodak Portra 400', category: 'Vintage', brightness: 1.03, contrast: 1.08, saturate: 1.05, vignette: 0.18, extraCss: 'sepia(0.14)' },
  { preset: 'fuji-velvia', label: 'Fuji Velvia', category: 'Vibrant', brightness: 1.02, contrast: 1.18, saturate: 1.36, vignette: 0.2 },
  { preset: 'arctic-blue', label: 'Arctic Blue', category: 'Moody', brightness: 1.01, contrast: 1.14, saturate: 0.88, vignette: 0.22, extraCss: 'hue-rotate(12deg)' },
  { preset: 'golden-hour', label: 'Golden Hour', category: 'Vibrant', brightness: 1.05, contrast: 1.1, saturate: 1.22, vignette: 0.15, extraCss: 'sepia(0.22) hue-rotate(-10deg)' },
  { preset: 'matte-charcoal', label: 'Matte Charcoal', category: 'Moody', brightness: 0.93, contrast: 1.16, saturate: 0.82, vignette: 0.35 },
  { preset: 'crisp-daylight', label: 'Crisp Daylight', category: 'Studio', brightness: 1.07, contrast: 1.12, saturate: 1.08, vignette: 0.05 },
  { preset: 'cyberpunk-magenta', label: 'Cyberpunk Magenta', category: 'Vibrant', brightness: 0.99, contrast: 1.26, saturate: 1.44, vignette: 0.28, extraCss: 'hue-rotate(-24deg)' },
  { preset: 'vintage-16mm', label: 'Vintage 16mm', category: 'Vintage', brightness: 0.98, contrast: 1.15, saturate: 0.86, vignette: 0.36, extraCss: 'sepia(0.3)' },
  { preset: 'emerald-cinema', label: 'Emerald Cinema', category: 'Cinema', brightness: 0.97, contrast: 1.2, saturate: 1.06, vignette: 0.28, extraCss: 'hue-rotate(18deg)' },
  { preset: 'silver-halide', label: 'Silver Halide B&W', category: 'B&W', brightness: 1.02, contrast: 1.42, saturate: 0, vignette: 0.34 },
  { preset: 'soft-bw', label: 'Soft Editorial B&W', category: 'B&W', brightness: 1.06, contrast: 1.14, saturate: 0, vignette: 0.22 },
  { preset: 'documentary-bw', label: 'Documentary B&W', category: 'B&W', brightness: 0.96, contrast: 1.28, saturate: 0, vignette: 0.44 },
  { preset: 'warm-espresso', label: 'Warm Espresso', category: 'Moody', brightness: 0.95, contrast: 1.22, saturate: 0.94, vignette: 0.3, extraCss: 'sepia(0.28)' },
  { preset: 'high-key-studio', label: 'High-Key Studio', category: 'Studio', brightness: 1.1, contrast: 1.06, saturate: 1.04, vignette: 0 },
  { preset: 'moody-indigo', label: 'Moody Indigo', category: 'Moody', brightness: 0.94, contrast: 1.24, saturate: 1.08, vignette: 0.36, extraCss: 'hue-rotate(20deg)' },
  { preset: 'sunset-amber', label: 'Sunset Amber', category: 'Vintage', brightness: 1.04, contrast: 1.14, saturate: 1.18, vignette: 0.2, extraCss: 'sepia(0.32) hue-rotate(-14deg)' },
  { preset: 'tokyo-night', label: 'Tokyo Night', category: 'Cinema', brightness: 0.96, contrast: 1.28, saturate: 1.32, vignette: 0.3, extraCss: 'hue-rotate(10deg)' },
  { preset: 'pastel-clean', label: 'Pastel Clean', category: 'Studio', brightness: 1.08, contrast: 0.96, saturate: 0.92, vignette: 0.06 },
  { preset: 'blockbuster-lut', label: 'Blockbuster LUT', category: 'Cinema', brightness: 0.98, contrast: 1.24, saturate: 1.16, vignette: 0.28, extraCss: 'hue-rotate(-6deg)' },
  { preset: 'retro-vhs', label: 'Retro VHS', category: 'Vintage', brightness: 1.02, contrast: 1.08, saturate: 1.26, vignette: 0.25, extraCss: 'sepia(0.18) hue-rotate(8deg)' },
  { preset: 'cobalt-frost', label: 'Cobalt Frost', category: 'Moody', brightness: 0.99, contrast: 1.18, saturate: 0.9, vignette: 0.24, extraCss: 'hue-rotate(26deg)' },
  { preset: 'copper-tone', label: 'Copper Tone', category: 'Vintage', brightness: 1.01, contrast: 1.16, saturate: 1.04, vignette: 0.26, extraCss: 'sepia(0.36) hue-rotate(-8deg)' },
  { preset: 'ultra-sharp-hd', label: 'Ultra Crisp HD', category: 'Studio', brightness: 1.04, contrast: 1.18, saturate: 1.1, vignette: 0.04 },
  { preset: 'midnight-noir', label: 'Midnight Noir', category: 'B&W', brightness: 0.9, contrast: 1.45, saturate: 0, vignette: 0.48 },
  { preset: 'chrome-pop', label: 'Chrome Pop', category: 'Vibrant', brightness: 1.03, contrast: 1.22, saturate: 1.38, vignette: 0.14 },
  { preset: 'desert-sand', label: 'Desert Sand', category: 'Vintage', brightness: 1.05, contrast: 1.08, saturate: 0.94, vignette: 0.18, extraCss: 'sepia(0.26)' },
  { preset: 'velvet-red', label: 'Velvet Red', category: 'Moody', brightness: 0.96, contrast: 1.2, saturate: 1.14, vignette: 0.32, extraCss: 'hue-rotate(-16deg)' },
  { preset: 'studio-neutral', label: 'Studio Neutral+', category: 'Studio', brightness: 1.02, contrast: 1.05, saturate: 1.02, vignette: 0.04 },
  { preset: 'solar-flare', label: 'Solar Flare', category: 'Vibrant', brightness: 1.08, contrast: 1.14, saturate: 1.34, vignette: 0.12, extraCss: 'sepia(0.16) hue-rotate(-12deg)' },
  { preset: 'deep-ocean', label: 'Deep Ocean', category: 'Cinema', brightness: 0.95, contrast: 1.22, saturate: 1.12, vignette: 0.3, extraCss: 'hue-rotate(16deg)' },
  { preset: 'polaroid-70s', label: 'Polaroid 70s', category: 'Vintage', brightness: 1.04, contrast: 1.04, saturate: 0.9, vignette: 0.24, extraCss: 'sepia(0.28) hue-rotate(-4deg)' },
  { preset: 'stark-bw', label: 'Stark Graphic B&W', category: 'B&W', brightness: 1.0, contrast: 1.5, saturate: 0, vignette: 0.26 },
  { preset: 'amber-podcast', label: 'Amber Podcast', category: 'Studio', brightness: 1.03, contrast: 1.12, saturate: 1.1, vignette: 0.14, extraCss: 'sepia(0.12) hue-rotate(-4deg)' },
  { preset: 'neon-arcade', label: 'Neon Arcade', category: 'Vibrant', brightness: 1.01, contrast: 1.28, saturate: 1.52, vignette: 0.22, extraCss: 'hue-rotate(-18deg)' },
  { preset: 'slate-minimal', label: 'Slate Minimal', category: 'Moody', brightness: 0.98, contrast: 1.1, saturate: 0.78, vignette: 0.2 },
  { preset: 'cinematic-bleach', label: 'Bleach Bypass', category: 'Cinema', brightness: 0.97, contrast: 1.32, saturate: 0.65, vignette: 0.34 },
  { preset: 'warm-skin-pro', label: 'Warm Skin Pro', category: 'Studio', brightness: 1.05, contrast: 1.06, saturate: 1.08, vignette: 0.08, extraCss: 'sepia(0.1)' },
  { preset: 'emerald-noir', label: 'Emerald Noir', category: 'Cinema', brightness: 0.94, contrast: 1.24, saturate: 0.88, vignette: 0.36, extraCss: 'hue-rotate(24deg)' },
];

export interface ViralReelPresetEntry {
  id: string;
  label: string;
  category: string;
  aspect: AspectMode;
  cap: Partial<CaptionStyle> & { yPercent?: number; uppercase?: boolean };
  flt: Omit<VideoFilterConfig, 'playbackSpeed'>;
}

const CORE_FIVE_VIRAL_PRESETS: ViralReelPresetEntry[] = [
  {
    id: 'cinema-letterbox',
    label: 'Cinema Letterbox',
    category: 'Minimal',
    aspect: '9:16-blur-card',
    cap: { fontFamily: 'DM Sans', fontSize: 22, textColor: '#ffffff', highlightColor: '#ffffff', strokeColor: '#000000', bgOpacity: 0, yPercent: 52, uppercase: false, karaokeMode: 'clean-line' },
    flt: { preset: 'cinematic', contrast: 1.08, saturate: 1.04, brightness: 1.0, vignette: 0.25 },
  },
  {
    id: 'hook-header',
    label: 'Hook Header',
    category: 'Podcast',
    aspect: '9:16-blur-card',
    cap: { fontFamily: 'Anton', fontSize: 26, textColor: '#ffffff', highlightColor: '#ef4444', strokeColor: '#000000', bgOpacity: 0, yPercent: 64, uppercase: true, karaokeMode: 'word-pop' },
    flt: { preset: 'cinematic', contrast: 1.14, saturate: 0.92, brightness: 1.0, vignette: 0.25 },
  },
  {
    id: 'editorial-spotlight',
    label: 'Editorial Spotlight',
    category: 'Editorial',
    aspect: '9:16',
    cap: { fontFamily: 'DM Sans', fontSize: 24, textColor: '#ffffff', highlightColor: '#ff2e3b', strokeColor: '#000000', bgOpacity: 0.15, yPercent: 78, uppercase: false, karaokeMode: 'word-pop' },
    flt: { preset: 'cinematic', contrast: 1.16, saturate: 0.94, brightness: 0.96, vignette: 0.34 },
  },
  {
    id: 'kinetic-mixed',
    label: 'Kinetic Mixed',
    category: 'Kinetic',
    aspect: '9:16',
    cap: { fontFamily: 'Archivo Black', fontSize: 30, textColor: '#ffffff', highlightColor: '#ff2e3b', strokeColor: '#000000', bgOpacity: 0, yPercent: 68, uppercase: false, karaokeMode: 'word-pop' },
    flt: { preset: 'high-contrast-dark', contrast: 1.16, saturate: 1.02, brightness: 0.96, vignette: 0.32 },
  },
  {
    id: 'kinetic-ice',
    label: 'Kinetic Ice-Blue',
    category: 'Kinetic',
    aspect: '4:5',
    cap: { fontFamily: 'Archivo Black', fontSize: 34, textColor: '#ffffff', highlightColor: '#7dd3fc', strokeColor: '#0f172a', bgOpacity: 0, yPercent: 45, uppercase: false, karaokeMode: 'word-pop' },
    flt: { preset: 'vivid', contrast: 1.1, saturate: 1.12, brightness: 1.02, vignette: 0.16 },
  },
];

const ARCHETYPE_TEMPLATES: Array<{
  name: string;
  category: string;
  aspect: AspectMode;
  fontFamily: string;
  fontSize: number;
  karaokeMode: KaraokeStyleMode;
  bgOpacity: number;
  yPercent: number;
  uppercase: boolean;
  flt: Omit<VideoFilterConfig, 'playbackSpeed'>;
}> = [
  { name: 'Bold Impact', category: 'High Energy', aspect: '9:16', fontFamily: 'Montserrat', fontSize: 34, karaokeMode: 'hormozi-bounce', bgOpacity: 0, yPercent: 68, uppercase: true, flt: { preset: 'hormozi-punch', brightness: 1.04, contrast: 1.18, saturate: 1.14, vignette: 0.12 } },
  { name: 'Studio Dark', category: 'Podcast', aspect: '9:16', fontFamily: 'Anton', fontSize: 30, karaokeMode: 'word-pop', bgOpacity: 0, yPercent: 72, uppercase: true, flt: { preset: 'doac-studio', brightness: 0.95, contrast: 1.24, saturate: 0.96, vignette: 0.36 } },
  { name: 'Soft Glass', category: 'Clean Pill', aspect: '9:16', fontFamily: 'Inter', fontSize: 24, karaokeMode: 'glass-pill', bgOpacity: 0.55, yPercent: 76, uppercase: false, flt: { preset: 'podcast-clean', brightness: 1.05, contrast: 1.08, saturate: 1.06, vignette: 0.08 } },
  { name: 'Stealth Minimal', category: 'Minimal', aspect: '9:16', fontFamily: 'Plus Jakarta Sans', fontSize: 25, karaokeMode: 'clean-line', bgOpacity: 0, yPercent: 74, uppercase: false, flt: { preset: 'matte-charcoal', brightness: 0.94, contrast: 1.16, saturate: 0.86, vignette: 0.32 } },
  { name: 'Comic Pop', category: 'Dynamic', aspect: '9:16', fontFamily: 'Bangers', fontSize: 34, karaokeMode: 'hormozi-bounce', bgOpacity: 0, yPercent: 66, uppercase: true, flt: { preset: 'vivid', brightness: 1.04, contrast: 1.16, saturate: 1.28, vignette: 0.14 } },
  { name: 'Podcast Split', category: 'Dual Speaker', aspect: '9:16-split', fontFamily: 'Archivo Black', fontSize: 28, karaokeMode: 'highlight-bar', bgOpacity: 0.65, yPercent: 50, uppercase: true, flt: { preset: 'broadcast', brightness: 1.03, contrast: 1.1, saturate: 1.1, vignette: 0.1 } },
  { name: 'Gaming PiP', category: 'Gaming', aspect: '9:16-pip', fontFamily: 'Russo One', fontSize: 28, karaokeMode: 'dual-color-neon', bgOpacity: 0.25, yPercent: 72, uppercase: true, flt: { preset: 'neon', brightness: 1.02, contrast: 1.22, saturate: 1.38, vignette: 0.22 } },
  { name: 'Noir Doc', category: 'Documentary', aspect: '9:16-blur-card', fontFamily: 'Playfair Display', fontSize: 25, karaokeMode: 'typewriter-mono', bgOpacity: 0.4, yPercent: 78, uppercase: false, flt: { preset: 'noir', brightness: 1.02, contrast: 1.32, saturate: 0, vignette: 0.38 } },
  { name: 'Finance Desk', category: 'Finance & Tech', aspect: '9:16', fontFamily: 'JetBrains Mono', fontSize: 23, karaokeMode: 'highlight-bar', bgOpacity: 0.72, yPercent: 75, uppercase: true, flt: { preset: 'teal-orange', brightness: 1.0, contrast: 1.2, saturate: 1.22, vignette: 0.24 } },
  { name: 'Square Creator', category: 'Social 1:1', aspect: '1:1', fontFamily: 'Poppins', fontSize: 27, karaokeMode: 'word-pop', bgOpacity: 0.18, yPercent: 74, uppercase: false, flt: { preset: 'golden-hour', brightness: 1.04, contrast: 1.1, saturate: 1.18, vignette: 0.14 } },
];

const ARCHETYPE_ACCENTS: Array<{
  tag: string;
  textColor: string;
  highlightColor: string;
  strokeColor: string;
}> = [
  { tag: 'Yellow Pop', textColor: '#ffffff', highlightColor: '#f8db52', strokeColor: '#000000' },
  { tag: 'Crimson', textColor: '#ffffff', highlightColor: '#ef4444', strokeColor: '#000000' },
  { tag: 'Ember', textColor: '#ffffff', highlightColor: '#ff4f18', strokeColor: '#0f0f14' },
  { tag: 'Emerald', textColor: '#ffffff', highlightColor: '#22c55e', strokeColor: '#052e16' },
  { tag: 'Cyan Glow', textColor: '#ffffff', highlightColor: '#22d3ee', strokeColor: '#083344' },
  { tag: 'Luxury Gold', textColor: '#fffbeb', highlightColor: '#d4af37', strokeColor: '#1c1917' },
  { tag: 'Ice Blue', textColor: '#ffffff', highlightColor: '#7dd3fc', strokeColor: '#0f172a' },
  { tag: 'Cyber Pink', textColor: '#ffffff', highlightColor: '#ec4899', strokeColor: '#1e1b4b' },
  { tag: 'Lime', textColor: '#ffffff', highlightColor: '#a3e635', strokeColor: '#052e16' },
  { tag: 'Violet', textColor: '#ffffff', highlightColor: '#a78bfa', strokeColor: '#0f0f14' },
  { tag: 'Sunset', textColor: '#fff7ed', highlightColor: '#fb923c', strokeColor: '#1c1917' },
  { tag: 'Pure White', textColor: '#ffffff', highlightColor: '#e2e8f0', strokeColor: '#000000' },
  { tag: 'Rose', textColor: '#fff1f2', highlightColor: '#fb7185', strokeColor: '#18181b' },
  { tag: 'Cobalt', textColor: '#ffffff', highlightColor: '#60a5fa', strokeColor: '#0f172a' },
  { tag: 'Mint', textColor: '#f8fafc', highlightColor: '#34d399', strokeColor: '#022c22' },
  { tag: 'Amber', textColor: '#fffbeb', highlightColor: '#f59e0b', strokeColor: '#09090b' },
  { tag: 'Coral', textColor: '#ffffff', highlightColor: '#f43f5e', strokeColor: '#18181b' },
  { tag: 'Electric', textColor: '#ffffff', highlightColor: '#38bdf8', strokeColor: '#09090b' },
  { tag: 'Silver', textColor: '#e4e4e7', highlightColor: '#ffffff', strokeColor: '#09090b' },
  { tag: 'Ruby', textColor: '#ffffff', highlightColor: '#dc2626', strokeColor: '#000000' },
];

export const VIRAL_REEL_PRESETS: ViralReelPresetEntry[] = [
  ...CORE_FIVE_VIRAL_PRESETS,
  ...ARCHETYPE_TEMPLATES.flatMap((tpl) =>
    ARCHETYPE_ACCENTS.map((acc) => ({
      id: `${tpl.name.toLowerCase().replace(/\s+/g, '-')}-${acc.tag.toLowerCase().replace(/\s+/g, '-')}`,
      label: `${tpl.name} · ${acc.tag}`,
      category: tpl.category,
      aspect: tpl.aspect,
      cap: {
        fontFamily: tpl.fontFamily,
        fontSize: tpl.fontSize,
        textColor: acc.textColor,
        highlightColor: acc.highlightColor,
        strokeColor: acc.strokeColor,
        bgOpacity: tpl.bgOpacity,
        karaokeMode: tpl.karaokeMode,
        yPercent: tpl.yPercent,
        uppercase: tpl.uppercase,
      },
      flt: tpl.flt,
    }))
  ),
];

export interface CalligraphicTypographyEntry {
  id: string;
  label: string;
  fontFamily: string;
  patch: Partial<CaptionStyle> & { yPercent?: number; uppercase?: boolean };
}

export const CALLIGRAPHIC_TYPOGRAPHY_STYLES: CalligraphicTypographyEntry[] = [
  { id: 'cal-playfair', label: 'Playfair Editorial', fontFamily: 'Playfair Display', patch: { fontFamily: 'Playfair Display', fontSize: 28, textColor: '#ffffff', highlightColor: '#f8db52', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-cormorant', label: 'Cormorant Luxury', fontFamily: 'Cormorant Garamond', patch: { fontFamily: 'Cormorant Garamond', fontSize: 30, textColor: '#fffbeb', highlightColor: '#d4af37', strokeColor: '#09090b', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-caveat', label: 'Caveat Ink', fontFamily: 'Caveat', patch: { fontFamily: 'Caveat', fontSize: 34, textColor: '#ffffff', highlightColor: '#ff4f18', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-dancing', label: 'Dancing Script', fontFamily: 'Dancing Script', patch: { fontFamily: 'Dancing Script', fontSize: 32, textColor: '#ffffff', highlightColor: '#fb7185', strokeColor: '#09090b', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-pacifico', label: 'Pacifico Flow', fontFamily: 'Pacifico', patch: { fontFamily: 'Pacifico', fontSize: 28, textColor: '#ffffff', highlightColor: '#7dd3fc', strokeColor: '#0f172a', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-kaushan', label: 'Kaushan Brush', fontFamily: 'Kaushan Script', patch: { fontFamily: 'Kaushan Script', fontSize: 29, textColor: '#ffffff', highlightColor: '#ef4444', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-lobster', label: 'Lobster Classic', fontFamily: 'Lobster', patch: { fontFamily: 'Lobster', fontSize: 30, textColor: '#fffbeb', highlightColor: '#f59e0b', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-satisfy', label: 'Satisfy Quill', fontFamily: 'Satisfy', patch: { fontFamily: 'Satisfy', fontSize: 31, textColor: '#ffffff', highlightColor: '#34d399', strokeColor: '#022c22', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-great-vibes', label: 'Great Vibes', fontFamily: 'Great Vibes', patch: { fontFamily: 'Great Vibes', fontSize: 34, textColor: '#fff1f2', highlightColor: '#f43f5e', strokeColor: '#18181b', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-allura', label: 'Allura Calligraphic', fontFamily: 'Allura', patch: { fontFamily: 'Allura', fontSize: 34, textColor: '#ffffff', highlightColor: '#eab308', strokeColor: '#09090b', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-sacramento', label: 'Sacramento Fine', fontFamily: 'Sacramento', patch: { fontFamily: 'Sacramento', fontSize: 34, textColor: '#f8fafc', highlightColor: '#a78bfa', strokeColor: '#0f0f14', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-yellowtail', label: 'Yellowtail Retro', fontFamily: 'Yellowtail', patch: { fontFamily: 'Yellowtail', fontSize: 31, textColor: '#fef08a', highlightColor: '#fb923c', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-cinzel', label: 'Cinzel Royal', fontFamily: 'Cinzel', patch: { fontFamily: 'Cinzel', fontSize: 26, textColor: '#ffffff', highlightColor: '#d4af37', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: true } },
  { id: 'cal-fraunces', label: 'Fraunces Soft', fontFamily: 'Fraunces', patch: { fontFamily: 'Fraunces', fontSize: 27, textColor: '#fffbeb', highlightColor: '#ff4f18', strokeColor: '#09090b', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-instrument', label: 'Instrument Serif', fontFamily: 'Instrument Serif', patch: { fontFamily: 'Instrument Serif', fontSize: 30, textColor: '#ffffff', highlightColor: '#ef4444', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-dm-serif', label: 'DM Serif Editorial', fontFamily: 'DM Serif Display', patch: { fontFamily: 'DM Serif Display', fontSize: 28, textColor: '#ffffff', highlightColor: '#22d3ee', strokeColor: '#083344', bgOpacity: 0, karaokeMode: 'clean-line', uppercase: false } },
  { id: 'cal-merienda', label: 'Merienda Pen', fontFamily: 'Merienda', patch: { fontFamily: 'Merienda', fontSize: 27, textColor: '#ffffff', highlightColor: '#a3e635', strokeColor: '#052e16', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-courgette', label: 'Courgette Script', fontFamily: 'Courgette', patch: { fontFamily: 'Courgette', fontSize: 28, textColor: '#ffffff', highlightColor: '#ec4899', strokeColor: '#1e1b4b', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-berkshire', label: 'Berkshire Swash', fontFamily: 'Berkshire Swash', patch: { fontFamily: 'Berkshire Swash', fontSize: 28, textColor: '#fffbeb', highlightColor: '#f59e0b', strokeColor: '#000000', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
  { id: 'cal-kalam', label: 'Kalam Hand', fontFamily: 'Kalam', patch: { fontFamily: 'Kalam', fontSize: 29, textColor: '#ffffff', highlightColor: '#38bdf8', strokeColor: '#09090b', bgOpacity: 0, karaokeMode: 'word-pop', uppercase: false } },
];
