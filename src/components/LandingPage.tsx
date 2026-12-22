import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  ExternalLink,
  Globe,
  Info,
  Menu,
  Moon,
  Play,
  Plus,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type { WorkspaceView } from '../types';
import { FooterDotWordmarkCanvas, HeroHalftoneCanvas } from './HalftoneCanvas';
import { KiwaLogoMark } from './KiwaIcons';
import { HeroCoverStack } from './HeroCoverStack';
const ShowcaseSection = lazy(() => import('./ShowcaseSection').then((m) => ({ default: m.ShowcaseSection })));
const BeforeAfterSlider = lazy(() => import('./BeforeAfterSlider').then((m) => ({ default: m.BeforeAfterSlider })));
const CaptionStylePreviewer = lazy(() => import('./CaptionStylePreviewer').then((m) => ({ default: m.CaptionStylePreviewer })));
const InteractiveWorkflowDeck = lazy(() => import('./InteractiveWorkflowDeck').then((m) => ({ default: m.InteractiveWorkflowDeck })));
const MultilingualDemo = lazy(() => import('./MultilingualDemo').then((m) => ({ default: m.MultilingualDemo })));
import '../styles/landing.css';

interface LandingPageProps {
  onEnterDashboard: (initialView?: WorkspaceView, prefillUrl?: string) => void;
}

const PRESET_STREAMS = [
  { label: 'youtube.com/live', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  { label: 'twitch.tv/stream', url: 'https://www.twitch.tv/videos/2200000000' },
  { label: 'kick.com/vod', url: 'https://kick.com/xqc' },
  { label: 'upload video', url: '' },
];

const PLATFORM_MARQUEE: Array<{ name: string; color: string; icon: React.ReactNode }> = [
  {
    name: 'YouTube Shorts',
    color: 'group-hover:text-[#FF0033]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M17.77 10.32c-.77-.32-1.2-.5-1.2-.5L18 9.06c1.84-.96 2.53-3.23 1.56-5.06s-3.24-2.53-5.07-1.56L6 6.94c-1.29.68-2.07 2.04-2 3.49.07 1.42.93 2.67 2.22 3.25.03.01 1.2.5 1.2.5L6 14.93c-1.83.97-2.53 3.24-1.56 5.07.97 1.83 3.24 2.53 5.07 1.56l8.5-4.5c1.29-.68 2.06-2.04 1.99-3.49-.07-1.42-.94-2.68-2.23-3.25zM10 14.65v-5.3L15 12l-5 2.65z" />
      </svg>
    ),
  },
  {
    name: 'Instagram Reels',
    color: 'group-hover:text-[#E1306C]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current shrink-0" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <line x1="3" y1="8.5" x2="21" y2="8.5" />
        <line x1="8.5" y1="3" x2="11.5" y2="8.5" />
        <line x1="14.5" y1="3" x2="17.5" y2="8.5" />
        <path d="M10.2 12.2l4.8 2.8-4.8 2.8v-5.6z" className="fill-current stroke-none" />
      </svg>
    ),
  },
  {
    name: 'TikTok',
    color: 'group-hover:text-[#25F4EE]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z" />
      </svg>
    ),
  },
  {
    name: 'Facebook Reels',
    color: 'group-hover:text-[#1877F2]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.84 3.44 8.87 8 9.8V15H8v-3h2V9.5C10 7.57 11.57 6 13.5 6H16v3h-2c-.55 0-1 .45-1 1v2h3v3h-3v6.95c5.05-.5 9-4.76 9-9.95z" />
      </svg>
    ),
  },
  {
    name: 'Twitch',
    color: 'group-hover:text-[#9146FF]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M4.28 2L3 5.29V19h4.29v3h3l3-3h3.43L21 14.71V2H4.28zm15 11.86l-2.57 2.57h-4.28l-2.58 2.57v-2.57H6V3.71h13.28v10.15zM15.86 7.5h1.71v5.14h-1.71V7.5zm-4.72 0h1.72v5.14h-1.72V7.5z" />
      </svg>
    ),
  },
  {
    name: 'Kick',
    color: 'group-hover:text-[#53FC18]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M4 3h5v6h2V6h2V3h7v5h-3v2h-2v4h2v2h3v5h-7v-3h-2v-3H9v6H4V3z" />
      </svg>
    ),
  },
  {
    name: 'Premiere Pro',
    color: 'group-hover:text-[#9999FF]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="4.5" className="fill-none stroke-current" strokeWidth="1.9" />
        <text x="12" y="16" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="currentColor" fontFamily="system-ui, -apple-system, sans-serif">
          Pr
        </text>
      </svg>
    ),
  },
  {
    name: 'Final Cut',
    color: 'group-hover:text-[#FF9F0A]',
    icon: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" className="fill-none stroke-current" strokeWidth="1.9" />
        <path d="M3 9h18M7.5 4l2.5 5M13.5 4l2.5 5" className="fill-none stroke-current" strokeWidth="1.9" strokeLinecap="round" />
        <path d="M9.5 12.2l5.2 2.6-5.2 2.6v-5.2z" className="fill-current" />
      </svg>
    ),
  },
];

const SKIP_ITEMS = [
  { name: 'Expensive clipping subscriptions', desc: 'Another $29/mo tool on your card' },
  { name: 'Scrubbing 6-hour timelines', desc: 'Hours skipping dead air manually' },
  { name: 'Waiting on upload queues', desc: 'Slow transfers for every stream' },
  { name: 'Fixing out-of-sync captions', desc: 'Words drifting away from speech' },
  { name: 'Complex video editors', desc: 'Twenty timelines just for one Short' },
];

const STYLE_FILTERS = [
  { id: 'all', label: 'All styles', count: 6 },
  { id: 'split', label: 'Dual split', count: 2 },
  { id: 'pop', label: 'Word pop', count: 2 },
  { id: 'focus', label: 'Speaker focus', count: 2 },
] as const;

const STYLE_CARDS = [
  { id: 's1', cat: 'split', title: 'Dual Speaker Stack', sample: 'BOTH HOSTS IN FRAME', bg: 'bg-[#16181c]', videoUrl: '/media/Raj_Shamani_1920x1080_30fps_subtitled (1).mp4' },
  { id: 's2', cat: 'pop', title: 'Kinetic Hook Bounce', sample: 'WATCH UNTIL THE END', bg: 'bg-[#18171c]', videoUrl: '/media/MrBeast_1920x1080_30fps_subtitled.mp4' },
  { id: 's3', cat: 'split', title: 'Facecam + Full Screen', sample: 'LIVE REACTION SPLIT', bg: 'bg-[#15181a]', videoUrl: '/media/xQc_1920x1080_60fps_subtitled (1).mp4' },
  { id: 's4', cat: 'focus', title: 'Smooth Solo Tracking', sample: 'CENTERED ON SPEAKER', bg: 'bg-[#18181b]', videoUrl: '/media/MrBeast_1920x1080_captioned.mp4' },
  { id: 's5', cat: 'pop', title: 'Cold-Open Teaser', sample: 'HOOK FIRST, STORY SECOND', bg: 'bg-[#1a1616]', videoUrl: '/media/Raj_Shamani_1920x1080_captioned.mp4' },
  { id: 's6', cat: 'focus', title: 'Multilingual Captions', sample: 'AUTO-LANGUAGE SYNC', bg: 'bg-[#161719]', videoUrl: '/media/IShowSpeed_1920x1080_captioned (1).mp4' },
];

const CREATOR_QUOTES_TOP = [
  {
    name: 'Arjun Mehta',
    handle: '@arjunbuilds · Founders Pod',
    quote: 'Dropped a 3-hour founder interview link and had 9 tight vertical reels staged before dinner.',
  },
  {
    name: 'Maya Sen',
    handle: '@mayastreams · Gaming',
    quote: 'The split-cam layout finally keeps both my facecam and the clutch cleanly in frame with zero overlap.',
  },
  {
    name: 'Rohan Kapoor',
    handle: '@rohan_casts · Creator',
    quote: 'No messy prompts or sliders. Paste the link, approve the winners, and export clean MP4s.',
  },
  {
    name: 'Tanya Roy',
    handle: '@tanyaroy · Finance Show',
    quote: 'Every clip opens on a complete thought instead of cutting mid-sentence. Huge time saver.',
  },
];

const CREATOR_QUOTES_BOTTOM = [
  {
    name: 'Devansh Gill',
    handle: '@devanshgill · Podcast Host',
    quote: 'Our clips started landing cleanly on the beat with crisp 4K covers ready for Instagram Reels.',
  },
  {
    name: 'Neha Verma',
    handle: '@nehacreates · Educator',
    quote: 'I used to lose two hours every Sunday trimming streams. Now it takes ten minutes end to end.',
  },
  {
    name: 'Kabir Joshi',
    handle: '@kabirplays · Variety',
    quote: 'Captions stay dead locked to fast speech, and opening Premiere XML exports takes one click.',
  },
  {
    name: 'Sana Khan',
    handle: '@sanakhan · Daily Shows',
    quote: 'Having Shorts, Reels, and 4K cover generation in one calm workspace made publishing consistent.',
  },
];

const FREE_PLAN_FEATURES = [
  '5 minutes of clipping',
  '1 export',
  'Basic Trim & subtitle adding',
] as const;

const STARTER_PLAN_FEATURES = [
  'AI clipping with Virality Score',
  'AI animated captions in 20+ languages',
  'Auto post to YouTube Shorts, TikTok, IG Reels, or download as Scheduled',
  'Powerful editor',
  '1 brand kit',
  'Filler & silence removal',
  'Remove Watermark',
] as const;

const PRO_PLAN_FEATURES = [
  'Export to Adobe Premiere Pro & DaVinci Resolve',
  'Custom fonts',
  'Speech enhancement',
  'Viral Hook',
  'Multiple aspect ratios (9:16, 1:1, 16:9)',
  'Shorts Cover (BYOK)',
] as const;

const FAQ_GROUPS = [
  {
    group: 'The basics',
    items: [
      {
        q: 'What does Kiwa Studio do with a stream link?',
        a: 'Paste any YouTube, Twitch, Kick, or Facebook link and Kiwa scans the stream for standout moments, cuts clean standalone clips, locks captions to the voice, and frames everything for Shorts and Reels.',
      },
      {
        q: 'Do I need to write prompts or know video editing?',
        a: 'No. Your link is the entire brief. Kiwa chooses the best moments automatically, and you can review or tweak pacing anytime inside Clip Studio.',
      },
      {
        q: 'Can I upload a video straight from my computer?',
        a: 'Yes. Drop any MP4, MOV, or MKV recording directly inside Live Stream if your video is already saved on your drive.',
      },
    ],
  },
  {
    group: 'The clips',
    items: [
      {
        q: 'Will long 4 to 7 hour streams work?',
        a: 'Yes. Kiwa scans across the full timeline from start to finish so late-stream moments are never skipped.',
      },
      {
        q: 'What happens when a video has two speakers or a corner facecam?',
        a: 'Kiwa detects dual hosts or gameplay facecams and stacks them cleanly into a vertical 9:16 split with centered captions so nothing covers a face.',
      },
    ],
  },
  {
    group: 'Formats and pricing',
    items: [
      {
        q: 'What do I get for free vs paid plans?',
        a: 'Every new account starts free with 5 minutes of clipping (1 credit = 1 minute), 1 export, and Basic Trim & subtitle adding. Starter (₹899 / $10) includes 150 credits/month, and Pro (₹2,500 / $25) includes 400 credits/month with 1-month rollover.',
      },
      {
        q: 'Can I open the cuts in Premiere or Final Cut later?',
        a: 'Yes. Alongside ready-to-post MP4 videos and covers, you can download .SRT subtitle files and Premiere or Final Cut project files.',
      },
    ],
  },
];

const BRAND_FILM_SCENES = [
  { title: 'Paste a link.', sub: 'STREAM URL', progress: 0.25 },
  { title: 'Find the hook.', sub: 'HYPE PEAK', progress: 0.5 },
  { title: 'Caption every word.', sub: 'VOICE LOCKED', progress: 0.75, eq: true },
  { title: 'Kiwa Studio', sub: 'READY TO POST', progress: 1.0 },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onEnterDashboard }) => {
  const heroRef = useRef<HTMLElement | null>(null);
  const demoPageRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);

  const [heroUrl, setHeroUrl] = useState('');
  const [compareUrl, setCompareUrl] = useState('');
  const [footerUrl, setFooterUrl] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeStyleFilter, setActiveStyleFilter] = useState<(typeof STYLE_FILTERS)[number]['id']>('all');
  const [showStickyCta, setShowStickyCta] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowStickyCta(window.scrollY > 560);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const [previewStyleCard, setPreviewStyleCard] = useState<(typeof STYLE_CARDS)[number] | null>(null);
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [showDemoPage, setShowDemoPage] = useState<boolean>(() => {
    return typeof window !== 'undefined' && window.location.hash === '#/demo';
  });
  const [openFaqKey, setOpenFaqKey] = useState<string>('0-0');
  const [filmIdx, setFilmIdx] = useState(0);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('kiwa_theme_v2') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('kiwa_theme_v2', theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      setFilmIdx((i) => (i + 1) % BRAND_FILM_SCENES.length);
    }, 2400);
    return () => window.clearInterval(t);
  }, []);

  const submitUrl = (raw: string) => {
    const clean = raw.trim();
    if (!clean) {
      onEnterDashboard('monitor');
      return;
    }
    const normalized = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    onEnterDashboard('monitor', normalized);
  };

  const visibleStyles =
    activeStyleFilter === 'all' ? STYLE_CARDS : STYLE_CARDS.filter((c) => c.cat === activeStyleFilter);
  const activeFilm = BRAND_FILM_SCENES[filmIdx];

  useEffect(() => {
    const onHash = () => setShowDemoPage(window.location.hash === '#/demo');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="lv-landing">
      {/* =====================================================================
          1. STICKY MORPHING HEADER
      ===================================================================== */}
      <header className="fixed top-0 inset-x-0 z-50 pointer-events-none flex justify-center px-4">
        <div
          className={`pointer-events-auto w-full flex items-center justify-between gap-4 transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            scrolled
              ? 'max-w-[900px] h-12 mt-4 px-4 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)]/90 backdrop-blur-md shadow-[0_12px_32px_-12px_rgba(0,0,0,0.55)]'
              : 'max-w-[1240px] h-14 mt-2 px-2 sm:px-4 rounded-full border border-transparent bg-transparent'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              if (showDemoPage) {
                setShowDemoPage(false);
                window.location.hash = '#/';
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2 text-left shrink-0 cursor-pointer"
          >
            <img
              src="/brand-icon.png"
              alt=""
              className="w-7 h-7 rounded-lg shrink-0 object-contain"
            />
            <img
              src={theme === 'light' ? '/kiwastudio-wordmark-light.png' : '/kiwastudio-wordmark.png'}
              alt="KiwaStudio"
              className="h-7 w-auto object-contain"
            />
          </button>

          <nav
            className="hidden lg:flex items-center gap-1 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)]/85 px-1.5 py-1 backdrop-blur-sm"
            aria-label="Primary landing navigation"
          >
            {[
              ['#process', 'How it works'],
              ['#showcase', 'Showcase'],
              ['#styles', 'Styles'],
              ['#pricing', 'Pricing'],
              ['#faq', 'FAQ'],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                onClick={() => {
                  if (showDemoPage) {
                    setShowDemoPage(false);
                    if (window.location.hash === '#/demo') window.location.hash = '#/';
                  }
                }}
                className="px-3 py-1 rounded-full text-[13px] font-medium text-[var(--lv-muted)] hover:text-[var(--lv-fg)] hover:bg-white/5 transition-colors"
              >
                {label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                setShowDemoPage(true);
                window.location.hash = '#/demo';
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`px-3 py-1 rounded-full text-[13px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                showDemoPage
                  ? 'bg-[#ff4f18]/15 text-[#ff4f18]'
                  : 'text-[var(--lv-muted)] hover:text-[var(--lv-fg)] hover:bg-white/5'
              }`}
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Demo</span>
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="w-8 h-8 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)] text-[var(--lv-muted)] hover:text-[var(--lv-fg)] flex items-center justify-center transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isLocalhost) {
                  onEnterDashboard('queue');
                } else {
                  document.getElementById('styles')?.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              className="hidden sm:inline-flex px-3 py-1.5 text-[13px] font-medium text-[var(--lv-muted)] hover:text-[var(--lv-fg)] transition-colors cursor-pointer"
            >
              Review clips
            </button>

            {isLocalhost && (
              <button
                type="button"
                onClick={() => onEnterDashboard('monitor')}
                className="lv-btn-primary rounded-full h-9 px-4 text-[13px] font-semibold inline-flex items-center gap-1.5"
              >
                <span>Open studio</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle menu"
              className="lg:hidden w-8 h-8 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)] flex items-center justify-center"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="fixed inset-x-4 top-20 z-50 rounded-2xl border border-[var(--lv-border)] bg-[var(--lv-card)] p-4 space-y-2 shadow-2xl lg:hidden">
          {[
            ['#process', 'How it works'],
            ['#showcase', 'Showcase'],
            ['#styles', 'Styles'],
            ['#pricing', 'Pricing'],
            ['#faq', 'FAQ'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              onClick={() => {
                setShowDemoPage(false);
                setMobileMenuOpen(false);
              }}
              className="block px-3 py-2 rounded-xl text-sm font-medium text-[var(--lv-fg)] hover:bg-white/5"
            >
              {label}
            </a>
          ))}
          <button
            type="button"
            onClick={() => {
              setShowDemoPage(true);
              setMobileMenuOpen(false);
              window.location.hash = '#/demo';
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="w-full text-left px-3 py-2 rounded-xl text-sm font-medium text-[#ff4f18] hover:bg-white/5 flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Demo</span>
          </button>
          {isLocalhost ? (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onEnterDashboard('monitor');
              }}
              className="lv-btn-cue w-full h-10 rounded-full text-sm mt-2"
            >
              Open Studio
            </button>
          ) : (
            <a
              href="https://github.com/Sourjya23/KiwaStudio/releases/latest/download/KiwaStudio-macOS.zip"
              download
              className="lv-btn-cue w-full h-10 rounded-full text-sm mt-2 inline-flex items-center justify-center"
            >
              Download for Mac
            </a>
          )}
        </div>
      )}

      {showDemoPage ? (
        <div ref={demoPageRef} className="relative isolate">
          <HeroHalftoneCanvas containerRef={demoPageRef} fullPage />
          <main className="relative z-10 pt-32 sm:pt-36 pb-20 px-4 sm:px-6 max-w-[1160px] mx-auto space-y-20">
          {/* Demo Header */}
          <div className="space-y-6 text-center max-w-[780px] mx-auto">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#ff4f18]/35 bg-[#ff4f18]/10 px-3.5 py-1 text-[11.5px] font-semibold uppercase tracking-wider text-[#ff4f18]">
              <Play className="w-3 h-3 fill-current" />
              <span>KiwaStudio Product Demo</span>
            </div>
            <h1 className="lv-h1 text-[var(--lv-fg)]">
              Watch KiwaStudio
              <br />
              in action.
            </h1>
            <p className="mx-auto max-w-[54ch] text-[15px] sm:text-[17px] font-medium leading-[1.6] text-[var(--lv-muted)]">
              See how KiwaStudio takes a long podcast or livestream, finds high-retention viral moments, locks voice-synced captions, generates 4K Shorts covers, and publishes straight to your socials.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowDemoPage(false);
                  window.location.hash = '#/';
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="h-10 rounded-full border border-[var(--lv-border)] px-5 text-[13.5px] font-medium text-[var(--lv-fg)] hover:border-[#ff4f18] transition-colors cursor-pointer"
              >
                ← Back to Home
              </button>
              <a
                href="https://drive.google.com/file/d/1loDvG9vl7le5wANPNFhGV-KMPiCO8cwf/view?usp=sharing"
                target="_blank"
                rel="noopener noreferrer"
                className="lv-btn-primary h-10 rounded-full px-5 text-[13.5px] font-semibold inline-flex items-center gap-1.5"
              >
                <span>Open video in Google Drive</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Embedded Google Drive Demo Video */}
          <div className="lv-morph-surface p-2 sm:p-3">
            <div className="relative aspect-video w-full overflow-hidden rounded-[16px] border border-[var(--lv-border)] bg-black">
              <iframe
                src="https://drive.google.com/file/d/1loDvG9vl7le5wANPNFhGV-KMPiCO8cwf/preview"
                title="KiwaStudio Full Product Demo"
                allow="autoplay; encrypted-media; fullscreen"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
          </div>

          {/* Styled Walkthrough Highlights */}
          <div className="grid gap-6 md:grid-cols-3 text-left">
            {[
              {
                step: '01 · Paste & Scan',
                title: 'Full-Timeline Discovery',
                desc: 'Drop any YouTube, Twitch, Kick, or local video. Kiwa scans the entire timeline so late-stream highlights are never missed.',
              },
              {
                step: '02 · Frame & Caption',
                title: 'Voice-Locked Subtitles & Covers',
                desc: 'Speaker-aware reframing, animated multilingual captions, and 4K DOAC-style Shorts covers built automatically.',
              },
              {
                step: '03 · Export & Post',
                title: '1-Click Socials or NLE',
                desc: 'Auto-post to Instagram Reels, YouTube Shorts, and TikTok — or export clean MP4, .SRT, and Premiere / DaVinci XML.',
              },
            ].map((item) => (
              <div key={item.step} className="lv-morph-surface p-6 space-y-2.5">
                <div className="text-[12px] font-semibold uppercase tracking-wider text-[#ff4f18]">
                  {item.step}
                </div>
                <h2 className="text-[18px] font-semibold text-[var(--lv-fg)]">{item.title}</h2>
                <p className="text-[14px] leading-relaxed text-[var(--lv-muted)]">{item.desc}</p>
              </div>
            ))}
          </div>

          {/* Doodles Strip before Footer */}
          <div className="border-t border-[var(--lv-border)] pt-14 space-y-8">
            <div className="text-center space-y-2">
              <h2 className="lv-h2 text-[var(--lv-fg)]">Built for creators.</h2>
              <p className="text-[14.5px] text-[var(--lv-muted)]">
                From live stream capture to studio polish and 1-click publishing.
              </p>
            </div>
            <div className="grid gap-6 sm:grid-cols-3">
              {[
                {
                  src: '/doodles/doodle-monitor.png',
                  alt: 'Live stream monitoring doodle',
                  label: '1. Catch every live moment',
                },
                {
                  src: '/doodles/doodle-studio.png',
                  alt: 'Clip Studio editing doodle',
                  label: '2. Frame, trim & caption fast',
                },
                {
                  src: '/doodles/doodle-publish.png',
                  alt: 'Social publishing doodle',
                  label: '3. Ship to every short feed',
                },
              ].map((d) => (
                <div key={d.src} className="lv-morph-surface p-5 flex flex-col items-center text-center gap-3">
                  <img src={d.src} alt={d.alt} className="h-36 w-auto object-contain" />
                  <span className="text-[13.5px] font-medium text-[var(--lv-fg)]">{d.label}</span>
                </div>
              ))}
            </div>
          </div>
          </main>
        </div>
      ) : (
      <>
      {/* =====================================================================
          2. HERO SECTION (Interactive Halftone Canvas + Cover Fan Stack)
      ===================================================================== */}
      <section ref={heroRef} className="relative isolate pt-32 sm:pt-36 pb-20 px-4 sm:px-6 overflow-hidden">
        <HeroHalftoneCanvas containerRef={heroRef} />

        <div className="relative z-10 max-w-[1180px] mx-auto grid grid-cols-1 lg:grid-cols-[1.08fr_0.92fr] gap-12 lg:gap-8 items-center">
          <div className="text-center lg:text-left space-y-6">
            <h1 className="lv-h1 lv-rise text-[var(--lv-fg)]">
              Paste a stream link.
              <br />
              Get viral shorts.
            </h1>

            <p
              className="lv-rise mx-auto lg:mx-0 max-w-[46ch] text-[15px] sm:text-[17px] font-medium leading-[1.6] text-[var(--lv-muted)]"
              style={{ animationDelay: '0.08s' }}
            >
              It watches your stream, pulls the best moments, captions every word, and frames them for Shorts and Reels.
            </p>

            {/* macOS Download Dock */}
            <div
              className="lv-rise lv-dock max-w-[540px] mx-auto lg:mx-0 p-3 flex flex-col sm:flex-row items-center justify-between gap-4"
              style={{ animationDelay: '0.14s' }}
            >
              <div className="flex items-center gap-3.5 px-2 text-left">
                <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                  <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current text-[var(--lv-fg)]" aria-hidden="true">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.06.62-2.72 1.4-.58.68-1.1 1.78-.96 2.84 1.04.08 2.08-.52 2.72-1.3z" />
                  </svg>
                </div>
                <div>
                  <div className="text-[15px] font-semibold text-[var(--lv-fg)]">
                    KiwaStudio for macOS
                  </div>
                  <div className="text-[12.5px] text-[var(--lv-muted)]">
                    Apple Silicon &amp; Intel · Runs locally on your Mac
                  </div>
                </div>
              </div>
              <a
                href="https://github.com/Sourjya23/KiwaStudio/releases/latest/download/KiwaStudio-macOS.zip"
                download
                className="lv-btn-cue rounded-full h-11 px-6 text-[14px] font-medium inline-flex items-center justify-center gap-2 shrink-0 w-full sm:w-auto cursor-pointer"
              >
                <span>Download for Mac</span>
                <ChevronRight className="w-4 h-4" />
              </a>
            </div>
          </div>

          {/* Right: Interactive Polaroid Cover Fan Stack */}
          <div className="lv-rise flex justify-center lg:justify-end" style={{ animationDelay: '0.18s' }}>
            <HeroCoverStack />
          </div>
        </div>
      </section>

      {/* =====================================================================
          2B. TRUST & SPEED STRIP
      ===================================================================== */}
      <div className="border-t border-[var(--lv-border)] bg-[var(--lv-card)]/40 py-5 px-4">
        <div className="max-w-[1160px] mx-auto flex flex-wrap items-center justify-center gap-x-8 gap-y-2.5 text-[12.5px] font-medium text-[var(--lv-muted)]">
          <span><strong className="text-[var(--lv-fg)]">9:16 + 16:9</strong> Auto Formats</span>
          <span><strong className="text-[var(--lv-fg)]">9+ Languages</strong> incl. Bangla &amp; Hindi</span>
          <span><strong className="text-[var(--lv-fg)]">100% Local</strong> Video Processing</span>
          <span><strong className="text-[var(--lv-fg)]">Zero Watermarks</strong> · Free macOS App</span>
        </div>
      </div>

      {/* =====================================================================
          3. PLATFORM MARQUEE STRIP
      ===================================================================== */}
      <section className="py-10 border-y border-[var(--lv-border)]">
        <div className="max-w-[1240px] mx-auto px-4 space-y-5 text-center">
          <p className="text-[12.5px] text-[var(--lv-muted)]">Made for every platform on launch day</p>
          <div className="lv-marquee-mask overflow-hidden">
            <div className="lv-marquee-track gap-12 py-1">
              {[...PLATFORM_MARQUEE, ...PLATFORM_MARQUEE].map((p, idx) => (
                <span
                  key={`${p.name}-${idx}`}
                  className="group inline-flex items-center gap-2.5 text-[15px] sm:text-[16.5px] font-medium tracking-tight text-[var(--lv-muted)] hover:text-[var(--lv-fg)] transition-colors whitespace-nowrap"
                >
                  <span className={`inline-flex items-center transition-colors ${p.color}`}>{p.icon}</span>
                  <span>{p.name}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          4. COMPARISON + MINIMAL 3-STEP BENTO (#process)
      ===================================================================== */}
      <section id="process" className="py-24 px-4 sm:px-6 max-w-[1160px] mx-auto space-y-16">
        <div className="text-center space-y-4 max-w-[700px] mx-auto">
          <h2 className="lv-h2">
            <span className="block text-[var(--lv-fg)]">No prompt. No editor.</span>
            <span className="block text-[#ff4f18]">Just your link.</span>
          </h2>
          <p className="text-[15px] sm:text-[17px] text-[var(--lv-muted)] leading-relaxed">
            Stop watching hours of long videos and typing captions by hand. One link makes ready-to-post shorts.
          </p>
        </div>

        {/* Clean 2-Col Comparison */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          <div className="lv-card p-6 sm:p-8 flex flex-col justify-center space-y-2.5">
            {SKIP_ITEMS.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-4 rounded-xl border border-[var(--lv-border)] bg-[var(--lv-bg)] px-4 py-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 h-5 rounded-full border border-[var(--lv-border)] flex items-center justify-center text-[var(--lv-muted)] shrink-0">
                    <X className="w-3 h-3" />
                  </span>
                  <span className="text-[14.5px] font-medium text-[var(--lv-muted)] line-through decoration-[#ff4f18] decoration-2 truncate">
                    {item.name}
                  </span>
                </div>
                <span className="hidden sm:inline text-[12.5px] text-[var(--lv-muted)] shrink-0">
                  {item.desc}
                </span>
              </div>
            ))}
          </div>

          <div className="lv-card p-6 sm:p-8 flex flex-col justify-center gap-6">
            <h3 className="lv-serif text-4xl text-[var(--lv-fg)]">Paste one link.</h3>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitUrl(compareUrl || heroUrl);
              }}
              className="lv-dock p-2"
            >
              <label htmlFor="compare-url-input" className="sr-only">
                Paste stream link
              </label>
              <div className="flex items-center gap-2.5 px-3 py-2">
                <Globe className="w-4 h-4 text-[var(--lv-muted)] shrink-0" />
                <input
                  id="compare-url-input"
                  name="compareStreamUrl"
                  type="text"
                  value={compareUrl}
                  onChange={(e) => setCompareUrl(e.target.value)}
                  placeholder="Paste your YouTube or Twitch link"
                  className="w-full bg-transparent text-[14px] text-[var(--lv-fg)] placeholder:text-[var(--lv-muted)] focus:outline-none"
                />
              </div>
              <div className="border-t border-[var(--lv-border)] mt-1 pt-2 px-1 pb-1 flex justify-end">
                <button
                  type="submit"
                  className="lv-btn-cue rounded-full h-9 px-4 text-[13px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Generate</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Exact LaunchVideo 3-Step Bento Grid (Minimal Visual Stage Top + 2-Line Footer) */}
        <ol className="grid gap-5 md:grid-cols-2 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          {/* Box 1: 1 Drop your link */}
          <li className="lv-card p-6 flex flex-col justify-between gap-8">
            <div className="pt-4 space-y-4">
              <div className="rounded-2xl border border-[var(--lv-border)] bg-[var(--lv-bg)] px-4 py-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Globe className="w-4 h-4 text-[var(--lv-muted)] shrink-0" />
                  <span className="lv-mono text-[15px] text-[var(--lv-fg)] lv-typing">
                    yourstream.live
                  </span>
                </div>
                <span className="rounded-full border border-[var(--lv-border)] px-2.5 py-0.5 text-[11px] text-[var(--lv-muted)] shrink-0">
                  Auto captions
                </span>
              </div>
              <div className="flex items-center justify-between px-1">
                <span className="inline-flex items-center gap-2 text-[13px] text-[var(--lv-muted)]">
                  <span className="w-2 h-2 rounded-full bg-[#ff4f18] animate-pulse" />
                  <span>Watching stream…</span>
                </span>
                <span className="lv-btn-cue rounded-full px-3.5 py-1 text-[12px]">
                  Generate &gt;
                </span>
              </div>
            </div>

            <div className="border-t border-[var(--lv-border)] pt-5">
              <div className="text-[17px] font-semibold text-[var(--lv-fg)]">
                <span className="lv-tabular text-[var(--lv-muted)] mr-2 font-medium">1</span>
                Drop your link
              </div>
              <p className="text-[15px] text-[var(--lv-muted)] mt-1">
                Any stream or recorded video. That&apos;s the whole brief.
              </p>
            </div>
          </li>

          {/* Right Stack: Step 2 & Step 3 */}
          <div className="space-y-5">
            <li className="lv-card p-6 space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                {[
                  { label: 'Reads stream', delay: '0s' },
                  { label: 'Picks highlights', delay: '0.35s' },
                  { label: 'Frames faces', delay: '0.7s' },
                  { label: 'Adds captions', delay: '1.05s' },
                ].map((stage) => (
                  <div key={stage.label} className="space-y-2.5">
                    <div className="h-1.5 rounded-full bg-[var(--lv-card-2)] overflow-hidden">
                      <div
                        className="h-full w-full rounded-full bg-[#ff4f18] lv-progress-fill"
                        style={{ animationDelay: stage.delay }}
                      />
                    </div>
                    <p className="text-[12px] text-[var(--lv-muted)]">{stage.label}</p>
                  </div>
                ))}
              </div>

              <div className="border-t border-[var(--lv-border)] pt-5">
                <div className="text-[17px] font-semibold text-[var(--lv-fg)]">
                  <span className="lv-tabular text-[var(--lv-muted)] mr-2 font-medium">2</span>
                  We build the clips
                </div>
                <p className="text-[15px] text-[var(--lv-muted)] mt-1">
                  Kiwa finds the peak moments, centers both speakers, and syncs every word.
                </p>
              </div>
            </li>

            <li className="lv-card p-6 space-y-5">
              <div className="lv-grid-stage relative rounded-xl border border-[var(--lv-border)] p-5 overflow-hidden flex items-center justify-center gap-4 min-h-[196px]">
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(320px 140px at 50% 60%, rgba(255,79,24,0.22), transparent 72%)',
                  }}
                />
                {/* Synchronized 16:9 Animated Preview */}
                <div className="relative z-10 w-[58%] aspect-video rounded-xl border border-[var(--lv-border)] bg-[#141517] p-3.5 flex flex-col justify-between shadow-lg">
                  <span className="lv-mono text-[9.5px] text-[#a3a8b1]">{activeFilm.sub}</span>
                  <div className="text-center font-semibold tracking-tight text-sm sm:text-base text-[#f4f5f7]">
                    {activeFilm.title}
                  </div>
                  <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#ff4f18] transition-all duration-500 rounded-full"
                      style={{ width: `${activeFilm.progress * 100}%` }}
                    />
                  </div>
                </div>

                {/* Synchronized 9:16 Vertical Frame */}
                <div className="relative z-10 w-[86px] sm:w-[98px] aspect-[9/16] rounded-xl border-2 border-[#ff4f18] bg-[#141517] p-2.5 flex flex-col justify-between shadow-[0_12px_30px_-10px_rgba(255,79,24,0.6)]">
                  <span className="lv-mono text-[9px] text-[#ff4f18]">9:16</span>
                  <div className="text-center text-[10.5px] font-semibold leading-tight text-[#f4f5f7]">
                    {activeFilm.title}
                  </div>
                  <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#ff4f18] transition-all duration-500 rounded-full"
                      style={{ width: `${activeFilm.progress * 100}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-[var(--lv-border)] pt-5">
                <div className="text-[17px] font-semibold text-[var(--lv-fg)]">
                  <span className="lv-tabular text-[var(--lv-muted)] mr-2 font-medium">3</span>
                  Boom, it&apos;s ready
                </div>
                <p className="text-[15px] text-[var(--lv-muted)] mt-1">
                  Clean vertical shorts and split cams in minutes, ready for Reels and Shorts.
                </p>
              </div>
            </li>
          </div>
        </ol>
      </section>

      {/* =====================================================================
          5. STYLES SHOWCASE (#styles — Minimal Cards, Zero Clutter)
      ===================================================================== */}
      <section id="styles" className="py-24 px-4 sm:px-6 max-w-[1160px] mx-auto space-y-10">
        <div className="text-center space-y-4">
          <h2 className="lv-h2">
            <span className="block text-[var(--lv-fg)]">Start from a format you like.</span>
            <span className="block text-[var(--lv-muted)]">Your stream, clean pacing.</span>
          </h2>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {STYLE_FILTERS.map((f) => {
              const active = activeStyleFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveStyleFilter(f.id)}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] inline-flex items-center gap-2 transition-all cursor-pointer ${
                    active
                      ? 'lv-btn-primary font-medium'
                      : 'lv-btn-secondary text-[var(--lv-muted)] hover:text-[var(--lv-fg)]'
                  }`}
                >
                  <span>{f.label}</span>
                  <span className="lv-mono text-[11px] opacity-60">{f.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleStyles.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => setPreviewStyleCard(card)}
              className="group text-left lv-morph-surface p-[7px] flex flex-col justify-between gap-2 transition-all duration-300 hover:-translate-y-1 cursor-pointer"
            >
              <div
                className={`relative rounded-[15px] border border-[var(--lv-border)] ${card.bg} h-[200px] overflow-hidden flex items-center justify-center`}
              >
                <video
                  src={encodeURI(card.videoUrl)}
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  onMouseEnter={(e) => {
                    e.currentTarget.play().catch(() => {});
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.pause();
                  }}
                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/25"
                />
                <span className="pointer-events-none absolute top-2.5 right-2.5 rounded-full bg-white/15 backdrop-blur-md border border-white/30 px-2.5 py-0.5 text-[10px] font-semibold text-white uppercase tracking-wider">
                  {card.cat}
                </span>
              </div>

              <div className="px-3 pt-2 pb-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[16px] font-semibold text-[var(--lv-fg)] truncate">{card.title}</div>
                  <div className="text-[11.5px] text-[var(--lv-muted)] truncate mt-0.5">{card.sample}</div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[var(--lv-card-2)] group-hover:bg-[#ff4f18] border border-[var(--lv-border)] group-hover:border-[#ff4f18] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--lv-fg)] group-hover:text-white transition-colors">
                  <span>Preview</span>
                  <ArrowRight className="w-3 h-3" />
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* =====================================================================
          5B. INTERACTIVE SHOWCASE & DEMOS (Phases #2–#6)
      ===================================================================== */}
      <Suspense fallback={null}>
        <InteractiveWorkflowDeck />
        <CaptionStylePreviewer />
        <MultilingualDemo />
        <BeforeAfterSlider />
        <ShowcaseSection />
      </Suspense>

      {/* =====================================================================
          6. HUMAN CREATOR SOCIAL PROOF MARQUEE
      ===================================================================== */}
      <section className="py-20 border-t border-[var(--lv-border)] space-y-10 overflow-hidden">
        <div className="text-center px-4">
          <h2 className="lv-h2">
            <span className="block text-[var(--lv-fg)]">Creators noticed.</span>
            <span className="block text-[var(--lv-muted)]">Clipped in their words.</span>
          </h2>
        </div>

        <div className="space-y-4">
          <div className="lv-marquee-mask overflow-hidden">
            <div className="lv-marquee-track gap-4">
              {[...CREATOR_QUOTES_TOP, ...CREATOR_QUOTES_TOP].map((c, idx) => (
                <article key={`t-${idx}`} className="lv-card w-[360px] sm:w-[416px] shrink-0 p-6 space-y-3">
                  <div>
                    <div className="text-[14.5px] font-semibold text-[var(--lv-fg)]">{c.name}</div>
                    <div className="text-[12px] text-[var(--lv-muted)]">{c.handle}</div>
                  </div>
                  <p className="text-[14px] text-[var(--lv-fg)]/85 leading-relaxed">{c.quote}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="lv-marquee-mask overflow-hidden">
            <div className="lv-marquee-track lv-marquee-reverse gap-4">
              {[...CREATOR_QUOTES_BOTTOM, ...CREATOR_QUOTES_BOTTOM].map((c, idx) => (
                <article key={`b-${idx}`} className="lv-card w-[360px] sm:w-[416px] shrink-0 p-6 space-y-3">
                  <div>
                    <div className="text-[14.5px] font-semibold text-[var(--lv-fg)]">{c.name}</div>
                    <div className="text-[12px] text-[var(--lv-muted)]">{c.handle}</div>
                  </div>
                  <p className="text-[14px] text-[var(--lv-fg)]/85 leading-relaxed">{c.quote}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          7. CLEAN 3-CARD PRICING (#pricing — Free, Starter, Pro)
      ===================================================================== */}
      <section id="pricing" className="py-24 px-4 sm:px-6 max-w-[1120px] mx-auto space-y-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <h2 className="lv-h2">
              <span className="block text-[var(--lv-fg)]">Pricing.</span>
              <span className="block text-[var(--lv-muted)]">1 credit = 1 minute of clipping.</span>
            </h2>
          </div>
          <label className="inline-flex items-center gap-2 text-[13px] text-[var(--lv-muted)]">
            <span>Currency:</span>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}
              aria-label="Select payment currency"
              className="h-9 rounded-full border border-[var(--lv-border)] bg-[var(--lv-surface)] px-3.5 text-[13px] font-medium text-[var(--lv-fg)] outline-none cursor-pointer"
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
            </select>
          </label>
        </div>

        <div className="grid gap-6 text-left md:grid-cols-3">
          {/* Card 1: Free */}
          <div className="lv-morph-surface p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <h3 className="text-[17px] font-semibold text-[var(--lv-fg)]">Free</h3>
              <div className="mt-4 lv-tabular text-[44px] font-semibold tracking-tight leading-none text-[var(--lv-fg)]">
                {currency === 'INR' ? '₹0' : '$0'}
              </div>

              <ul className="mt-6 border-t border-[var(--lv-border)] pt-6 space-y-3 text-[14px] text-[var(--lv-muted)]">
                {FREE_PLAN_FEATURES.map((b) => (
                  <li key={b} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onEnterDashboard('plan')}
              className="mt-8 w-full h-10 rounded-full border border-[var(--lv-border)] text-[14px] font-semibold text-[var(--lv-fg)] hover:border-[#ff4f18] transition-colors cursor-pointer"
            >
              Start Free
            </button>
          </div>

          {/* Card 2: Starter */}
          <div className="lv-morph-surface p-6 sm:p-7 flex flex-col justify-between border-[#ff4f18]/35">
            <div>
              <h3 className="text-[17px] font-semibold text-[var(--lv-fg)]">Starter</h3>
              <div className="mt-4 lv-tabular text-[44px] font-semibold tracking-tight leading-none text-[var(--lv-fg)]">
                {currency === 'INR' ? '₹899' : '$10'}
                <span className="text-[14px] font-normal text-[var(--lv-muted)]">/mo</span>
              </div>
              <div className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--lv-fg)]">
                <span>150 credits per month</span>
                <span
                  className="relative group inline-flex items-center cursor-help"
                  tabIndex={0}
                  aria-label="1 credit equals 1 minute of clipping"
                >
                  <Info className="w-3.5 h-3.5 text-[var(--lv-muted)]" />
                  <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-max max-w-[210px] rounded-md bg-[#141517] border border-white/15 px-2.5 py-1.5 text-[12px] font-normal text-white opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity z-20 shadow-lg">
                    1 credit = 1 minute of clipping
                  </span>
                </span>
              </div>

              <ul className="mt-5 border-t border-[var(--lv-border)] pt-5 space-y-2.5 text-[14px] text-[var(--lv-muted)]">
                {STARTER_PLAN_FEATURES.map((b) => (
                  <li key={b} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onEnterDashboard('plan')}
              className="mt-8 w-full lv-btn-primary h-10 rounded-full text-[14px] font-semibold cursor-pointer"
            >
              Choose Starter
            </button>
          </div>

          {/* Card 3: Pro */}
          <div className="lv-morph-surface p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <h3 className="text-[17px] font-semibold text-[var(--lv-fg)]">Pro</h3>
              <div className="mt-4 lv-tabular text-[44px] font-semibold tracking-tight leading-none text-[var(--lv-fg)]">
                {currency === 'INR' ? '₹2,500' : '$25'}
                <span className="text-[14px] font-normal text-[var(--lv-muted)]">/mo</span>
              </div>
              <div className="mt-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--lv-fg)]">
                  <span>400 credits per month</span>
                  <span
                    className="relative group inline-flex items-center cursor-help"
                    tabIndex={0}
                    aria-label="1 credit equals 1 minute of clipping"
                  >
                    <Info className="w-3.5 h-3.5 text-[var(--lv-muted)]" />
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-max max-w-[210px] rounded-md bg-[#141517] border border-white/15 px-2.5 py-1.5 text-[12px] font-normal text-white opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity z-20 shadow-lg">
                      1 credit = 1 minute of clipping
                    </span>
                  </span>
                </div>
                <p className="text-[12px] text-[var(--lv-muted)]">(Unused credits roll over for 1 month)</p>
              </div>

              <div className="mt-4 space-y-2 text-[14px] text-[var(--lv-fg)] font-medium">
                <div className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                  <span>Team workspace with 2 seats</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                  <span>2 brand kits</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                  <span>5 social account connections</span>
                </div>
              </div>

              <p className="mt-4 pt-4 border-t border-[var(--lv-border)] text-[13px] font-semibold text-[var(--lv-fg)]">
                Everything in Starter plan, plus:
              </p>
              <ul className="mt-2.5 space-y-2 text-[14px] text-[var(--lv-muted)]">
                {PRO_PLAN_FEATURES.map((b) => (
                  <li key={b} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#ff4f18] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onEnterDashboard('plan')}
              className="mt-8 w-full lv-btn-primary h-10 rounded-full text-[14px] font-semibold cursor-pointer"
            >
              Choose Pro
            </button>
          </div>
        </div>
      </section>

      {/* =====================================================================
          8. STICKY FAQ ACCORDION (#faq) WITH INTERACTIVE DOODLE STAGE
      ===================================================================== */}
      <section id="faq" className="py-24 px-4 sm:px-6 max-w-[1160px] mx-auto border-t border-[var(--lv-border)]">
        <div className="grid grid-cols-1 lg:grid-cols-[0.8fr_1.2fr] gap-12 items-start">
          <div className="lg:sticky lg:top-24 space-y-6">
            <div className="space-y-3">
              <h2 className="lv-h2 text-[var(--lv-fg)]">Questions.</h2>
              <p className="text-[15px] text-[var(--lv-muted)] max-w-sm leading-relaxed">
                How Kiwa Studio turns long streams into ready-to-post Reels and Shorts.
              </p>
            </div>

            <div className="pt-2 flex items-center justify-center lg:justify-start min-h-[260px]">
              <img
                key={openFaqKey || 'default'}
                src={openFaqKey ? `/doodles/faq-${openFaqKey}.png` : '/doodles/doodle-studio.png'}
                alt="Illustration for selected FAQ question"
                className="lv-rise max-h-[300px] w-auto object-contain"
              />
            </div>
          </div>

          <div className="space-y-8">
            {FAQ_GROUPS.map((grp, gi) => (
              <div key={grp.group} className="space-y-2">
                <div className="text-[12px] font-medium text-[var(--lv-muted)] pb-2">{grp.group}</div>
                <div className="divide-y divide-[var(--lv-border)] border-y border-[var(--lv-border)]">
                  {grp.items.map((item, ii) => {
                    const key = `${gi}-${ii}`;
                    const isOpen = openFaqKey === key;
                    return (
                      <div key={item.q} className="py-4">
                        <button
                          type="button"
                          onClick={() => setOpenFaqKey(isOpen ? '' : key)}
                          className="w-full flex items-center justify-between gap-4 text-left cursor-pointer"
                        >
                          <span className="text-[15px] font-medium text-[var(--lv-fg)]">{item.q}</span>
                          <span className="w-7 h-7 rounded-full border border-[var(--lv-border)] flex items-center justify-center text-[var(--lv-muted)] shrink-0">
                            <Plus
                              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                isOpen ? 'rotate-45 text-[#ff4f18]' : ''
                              }`}
                            />
                          </span>
                        </button>
                        {isOpen && (
                          <p className="pt-3 pr-10 text-[14px] text-[var(--lv-muted)] leading-relaxed">
                            {item.a}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =====================================================================
          9. PRE-FOOTER CTA + INTERACTIVE DOTFIELD FOOTER WORDMARK
      ===================================================================== */}
      <section className="px-4 sm:px-6 pb-16 max-w-[1160px] mx-auto">
        <div className="lv-morph-surface p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center overflow-hidden">
          <div className="lg:col-span-7 space-y-6">
            <h2 className="lv-h2 text-[var(--lv-fg)]">Your stream deserves shorts.</h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitUrl(footerUrl);
              }}
              className="lv-dock p-2"
            >
              <label htmlFor="footer-url-input" className="sr-only">
                Paste stream link
              </label>
              <div className="flex items-center gap-3 px-3 py-2">
                <Globe className="w-4 h-4 text-[var(--lv-muted)] shrink-0" />
                <input
                  id="footer-url-input"
                  name="footerStreamUrl"
                  type="text"
                  value={footerUrl}
                  onChange={(e) => setFooterUrl(e.target.value)}
                  placeholder="Paste your stream URL"
                  className="w-full bg-transparent text-[14px] text-[var(--lv-fg)] placeholder:text-[var(--lv-muted)] focus:outline-none"
                />
              </div>
              <div className="border-t border-[var(--lv-border)] mt-1 pt-2 px-1 pb-1 flex justify-end">
                <button
                  type="submit"
                  className="lv-btn-cue rounded-full h-10 px-5 text-[13.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Generate</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>

          <div className="lg:col-span-5 flex flex-col items-center lg:items-end justify-center">
            <img
              src="/doodles/doodle-hero.png"
              alt="Creator watching KiwaStudio turn a stream link into shorts"
              className="w-full max-w-[380px] h-auto object-contain"
            />
          </div>
        </div>
      </section>
      </>
      )}

      <footer ref={footerRef} className="border-t border-[var(--lv-border)] pt-14 pb-10 px-4 sm:px-6 max-w-[1240px] mx-auto space-y-10">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-8 text-[13px]">
          <div className="col-span-2 space-y-3">
            <div className="flex items-center gap-2">
              <img src="/brand-icon.png" alt="" className="w-6 h-6 rounded-md shrink-0 object-contain" />
              <img
                src={theme === 'light' ? '/kiwastudio-wordmark-light.png' : '/kiwastudio-wordmark.png'}
                alt="KiwaStudio"
                className="h-6 w-auto object-contain"
              />
            </div>
            <p className="text-[var(--lv-muted)] max-w-xs leading-relaxed">
              Paste a stream link and turn hours of live content into captioned shorts ready for every feed.
            </p>
            <img
              src="/doodles/doodle-footer.png"
              alt="Creators walking with KiwaStudio"
              className="h-28 w-auto object-contain pt-1"
            />
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--lv-fg)]">Product</div>
            <button type="button" onClick={() => onEnterDashboard('monitor')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              Live Stream
            </button>
            <button type="button" onClick={() => onEnterDashboard('queue')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              Review Clips
            </button>
            <button type="button" onClick={() => onEnterDashboard('studio')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              Clip Studio
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--lv-fg)]">Workflow</div>
            <button type="button" onClick={() => onEnterDashboard('posts')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              Post &amp; Schedule
            </button>
            <button type="button" onClick={() => onEnterDashboard('ops')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              App Health
            </button>
            <button type="button" onClick={() => onEnterDashboard('guide')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              How It Works
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--lv-fg)]">Account</div>
            <button type="button" onClick={() => onEnterDashboard('plan')} className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              Pricing &amp; Credits
            </button>
            <a href="#faq" className="block text-[var(--lv-muted)] hover:text-[var(--lv-fg)]">
              FAQ
            </a>
          </div>
        </div>

        {/* Interactive DotField Canvas Wordmark (glows #FF4F18 + repels on hover) */}
        <FooterDotWordmarkCanvas text="Kiwa Studio" footerRef={footerRef} />

        <div className="border-t border-[var(--lv-border)] pt-6 flex flex-wrap items-center justify-between gap-4 text-[12px] text-[var(--lv-muted)]">
          <span>Kiwa Studio</span>
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="inline-flex items-center gap-1.5 text-[var(--lv-muted)] hover:text-[var(--lv-fg)] cursor-pointer"
          >
            <span>Back to top</span>
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        </div>
      </footer>
      {/* Sticky Bottom Download Micro-CTA */}
      {showStickyCta && (
        <div className="fixed bottom-5 inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
          <div className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)]/95 backdrop-blur-md pl-4 pr-1.5 py-1.5 shadow-[0_14px_40px_rgba(0,0,0,0.45)]">
            <span className="hidden sm:inline text-[12.5px] font-medium text-[var(--lv-fg)]">
              Ready to clip locally?
            </span>
            <a
              href="https://github.com/Sourjya23/KiwaStudio/releases/latest/download/KiwaStudio-macOS.zip"
              download
              className="lv-btn-cue rounded-full h-8 px-4 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>Download for macOS</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {previewStyleCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--lv-bg)]/75 backdrop-blur-lg p-4"
          onClick={() => setPreviewStyleCard(null)}
        >
          <div
            className="relative w-full max-w-[860px] rounded-[22px] border border-[var(--lv-border)] bg-[var(--lv-card)] overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--lv-border)]">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-[var(--lv-fg)]">{previewStyleCard.title}</span>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card-2)] text-[var(--lv-muted)]">
                  {previewStyleCard.sample}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewStyleCard(null)}
                className="text-xs px-3 py-1 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card-2)] hover:border-[#ff4f18] text-[var(--lv-fg)] cursor-pointer transition-colors"
              >
                Close
              </button>
            </div>
            <div className="bg-[var(--lv-card-2)] aspect-video overflow-hidden">
              <video
                src={encodeURI(previewStyleCard.videoUrl)}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 border-t border-[var(--lv-border)] bg-[var(--lv-card)]">
              <span className="text-xs text-[var(--lv-muted)]">
                Rendered with KiwaStudio · 30fps CFR + burned captions
              </span>
              <button
                type="button"
                onClick={() => {
                  setPreviewStyleCard(null);
                  onEnterDashboard('studio');
                }}
                className="lv-btn-primary rounded-full px-4 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Open in Studio</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
