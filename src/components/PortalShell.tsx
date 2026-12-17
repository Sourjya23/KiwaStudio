import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  CalendarClock,
  Check,
  ChevronDown,
  Clock,
  Cpu,
  Crown,
  Film,
  Flame,
  Layers,
  Loader2,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  ThumbsDown,
  Tv,
  User,
  X,
} from 'lucide-react';
import type { ClipDurationBucket, ClipVerdict, FunnelTier, Platform, StudioSection, WorkspaceView } from '../types';
import { InfoTip } from './InfoTip';
import { KiwaLogoMark, PlatformSvgIcon } from './KiwaIcons';

export interface SidebarFilterState {
  tier: FunnelTier | 'all';
  platform: Platform | 'all';
  signalTag: string | 'all';
  queuePreset: 'all' | 'uncertain' | 'good' | 'expiring' | 'bookmarked';
  verdictFilter?: 'all' | ClipVerdict;
  durationFilter?: ClipDurationBucket;
}

interface PortalShellProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onOpenAddStreamer: () => void;
  filters: SidebarFilterState;
  onChangeFilters: (next: Partial<SidebarFilterState>, jumpView?: WorkspaceView) => void;
  counts: {
    allChannels: number;
    hot: number;
    warm: number;
    cold: number;
    twitch: number;
    kick: number;
    youtube: number;
    facebook: number;
    clipsTotal: number;
    clipsUncertain: number;
    clipsGood: number;
    clipsExpiring: number;
    templates: number;
    posts: number;
  };
  isRecordingLive: boolean;
  studioSection?: StudioSection;
  onSelectStudioSection?: (sec: StudioSection) => void;
  accountSummary?: string;
  isSignedIn?: boolean;
  onOpenLogin?: () => void;
  onSignOut?: () => Promise<void> | void;
  children: React.ReactNode;
}

const VIEW_META: Record<
  WorkspaceView,
  { group: string; title: string; accentColor: string; icon: React.ReactNode }
> = {
  monitor: {
    group: 'CAPTURE',
    title: 'Live Stream',
    accentColor: 'text-[#ff4f18]',
    icon: <Radio className="w-4 h-4 text-[#ff4f18]" />,
  },
  queue: {
    group: 'MEDIA',
    title: 'Review Clips',
    accentColor: 'text-[#fb7185]',
    icon: <Layers className="w-4 h-4 text-[#fb7185]" />,
  },
  studio: {
    group: 'EDITOR',
    title: 'Clip Studio',
    accentColor: 'text-[#60a5fa]',
    icon: <Scissors className="w-4 h-4 text-[#60a5fa]" />,
  },
  posts: {
    group: 'SOCIAL',
    title: 'Post & Schedule',
    accentColor: 'text-[#34d399]',
    icon: <CalendarClock className="w-4 h-4 text-[#34d399]" />,
  },
  plan: {
    group: 'BILLING',
    title: 'Pricing & Credits',
    accentColor: 'text-[#ff4f18]',
    icon: <Crown className="w-4 h-4 text-[#ff4f18]" />,
  },
  ops: {
    group: 'PREVIEW',
    title: 'R&D Lab',
    accentColor: 'text-[#a78bfa]',
    icon: <Cpu className="w-4 h-4 text-[#a78bfa]" />,
  },
  guide: {
    group: 'DOCS',
    title: 'How It Works',
    accentColor: 'text-[#38bdf8]',
    icon: <BookOpen className="w-4 h-4 text-[#38bdf8]" />,
  },
};

export const PortalShell: React.FC<PortalShellProps> = ({
  activeView,
  onSelectView,
  onOpenAddStreamer,
  filters,
  onChangeFilters,
  counts,
  isRecordingLive,
  studioSection = 'frame',
  onSelectStudioSection,
  accountSummary,
  isSignedIn = false,
  onOpenLogin,
  onSignOut,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(ev.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAccountMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountMenuOpen]);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('kiwa_theme_v2');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    try {
      localStorage.setItem('kiwa_theme_v2', theme);
    } catch {}
  }, [theme]);

  const primaryNav: {
    id: WorkspaceView;
    label: string;
    count?: number;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'monitor',
      label: 'Live Stream',
      count: counts.allChannels,
      icon: <Radio className="w-3.5 h-3.5" />,
    },
    {
      id: 'queue',
      label: 'Review Clips',
      count: counts.clipsTotal,
      icon: <Layers className="w-3.5 h-3.5" />,
    },
    {
      id: 'studio',
      label: 'Clip Studio',
      icon: <Scissors className="w-3.5 h-3.5" />,
    },
    {
      id: 'posts',
      label: 'Post & Schedule',
      count: counts.posts,
      icon: <CalendarClock className="w-3.5 h-3.5" />,
    },
  ];

  const closeAnd = (fn: () => void) => {
    fn();
    setMobileMenuOpen(false);
  };

  const activeMeta = VIEW_META[activeView];

  return (
    <div className="kiwa-shell h-screen overflow-hidden flex bg-[var(--paper)] text-[var(--ink)]">
      {/* Mobile backdrop */}
      {mobileMenuOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Sleek LaunchVideo-Styled Left Studio Rail (248px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 lg:static flex flex-col shrink-0 bg-[var(--sidebar)] border-r border-[var(--line)] transition-all duration-200 ${
          mobileMenuOpen ? 'translate-x-0 w-[248px]' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-0 lg:overflow-hidden lg:border-r-0' : 'lg:w-[248px]'}`}
        aria-label="Kiwa workspace navigation"
      >
        {/* Top 56px Brand Header */}
        <div className="h-[56px] shrink-0 border-b border-[var(--line)] px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => closeAnd(() => onSelectView('monitor'))}
            className="flex items-center gap-2 text-left cursor-pointer group min-w-0"
          >
            <img
              src="/brand-icon.png"
              alt=""
              className="w-7 h-7 rounded-lg shrink-0 object-contain"
            />
            <img
              src={theme === 'light' ? '/kiwastudio-wordmark-light.png' : '/kiwastudio-wordmark.png'}
              alt="KiwaStudio"
              className="h-6 w-auto object-contain"
            />
          </button>

          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            className="hidden lg:flex w-7 h-7 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--line-mid)] cursor-pointer shrink-0 transition-colors"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden w-7 h-7 flex items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] cursor-pointer shrink-0"
            aria-label="Close menu"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Scrollable Workspace & Contextual Rail */}
        <div className="flex-1 overflow-y-auto kiwa-scroll px-3 py-4 space-y-5">
          {/* Primary Navigation */}
          <nav className="flex flex-col gap-1" aria-label="Workspaces">
            <span className="jk-label px-2.5 pb-1">Workspace</span>
            {primaryNav.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => closeAnd(() => onSelectView(item.id))}
                  className={`kiwa-sidebar-link ${active ? 'kiwa-sidebar-link-active' : ''}`}
                >
                  <span
                    className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      active
                        ? 'bg-[#ff4f18] border-[#e2400e] text-[#141517]'
                        : 'bg-[var(--surface)] border-[var(--line)] text-[var(--muted)]'
                    }`}
                  >
                    {item.icon}
                  </span>
                  <span className="truncate flex-1">{item.label}</span>
                  {typeof item.count === 'number' && (
                    <span
                      className={`font-mono-tabular text-[11px] font-medium px-2 py-0.5 rounded-full leading-none ${
                        active
                          ? 'bg-white/10 text-[var(--ink)]'
                          : 'text-[var(--muted)]'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Expandable Studio Tool Rail (only on Clip Studio) */}
          {activeView === 'studio' && onSelectStudioSection && (
            <section className="space-y-1.5">
              <span className="jk-label px-2.5 block">Clip Tools (5)</span>
              <nav
                className="ml-2.5 pl-2.5 border-l border-[var(--line)] flex flex-col gap-1 pt-0.5"
                aria-label="Clip Studio sections"
              >
                {(
                  [
                    {
                      id: 'frame',
                      label: '1. Frame & Trim',
                      icon: <Sliders className="w-3.5 h-3.5 shrink-0" />,
                      what: 'Changes video shape for phone/TV, keeps faces inside frame, and cuts clip start/end.',
                    },
                    {
                      id: 'subtitles',
                      label: '2. Subtitles & Sync',
                      icon: <Layers className="w-3.5 h-3.5 shrink-0" />,
                      what: 'Edits spoken English words and lines them up directly with voice sound bars.',
                    },
                    {
                      id: 'style',
                      label: '3. Look & Style',
                      icon: <Sparkles className="w-3.5 h-3.5 shrink-0" />,
                      what: 'Picks text fonts, highlight colors, filters, and saved channel looks.',
                    },
                    {
                      id: 'fixes',
                      label: '4. Smart Fixes',
                      icon: <Flame className="w-3.5 h-3.5 shrink-0" />,
                      what: 'Adds top Hook Card, cuts dead silences & "um/uh", levels sound, and adds sound effects.',
                    },
                    {
                      id: 'publish',
                      label: '5. Cover & Post',
                      icon: <CalendarClock className="w-3.5 h-3.5 shrink-0" />,
                      what: 'Makes a sharp thumbnail image and posts clip + hashtags in 1 click.',
                    },
                  ] as const
                ).map((sec) => {
                  const active = studioSection === sec.id;
                  return (
                    <div key={sec.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          closeAnd(() => {
                            onSelectStudioSection(sec.id);
                            onSelectView('studio');
                          })
                        }
                        className={`kiwa-sidebar-link flex-1 min-w-0 !min-h-[32px] !py-1 text-[12.5px] ${
                          active ? 'kiwa-sidebar-link-active' : ''
                        }`}
                      >
                        <span className={active ? 'text-[#ff4f18]' : ''}>{sec.icon}</span>
                        <span className="truncate flex-1">{sec.label}</span>
                      </button>
                      <InfoTip
                        title={sec.label}
                        whatItDoes={sec.what}
                        align="right"
                        placement="bottom"
                        compact
                      />
                    </div>
                  );
                })}
              </nav>
            </section>
          )}

          {/* Review Clips Breakdown Rail */}
          {activeView === 'queue' && (
            <>
              <section className="space-y-1.5">
                <span className="jk-label px-2.5 block">Clip Status</span>
                <nav
                  className="ml-2.5 pl-2.5 border-l border-[var(--line)] flex flex-col gap-0.5"
                  aria-label="Clip status filters"
                >
                  {(
                    [
                      { id: 'all', label: 'All Clips', icon: <Film className="w-3.5 h-3.5 shrink-0" />, preset: 'all' as const, verdict: 'all' as const },
                      { id: 'unreviewed', label: 'New Only', icon: <Sparkles className="w-3.5 h-3.5 shrink-0" />, preset: 'all' as const, verdict: 'unreviewed' as const },
                      { id: 'good', label: 'Approved', icon: <Check className="w-3.5 h-3.5 shrink-0" />, preset: 'all' as const, verdict: 'good' as const },
                      { id: 'bad', label: 'Rejected', icon: <ThumbsDown className="w-3.5 h-3.5 shrink-0" />, preset: 'all' as const, verdict: 'bad' as const },
                      { id: 'bookmarked', label: 'Pinned', icon: <Bookmark className="w-3.5 h-3.5 shrink-0" />, preset: 'bookmarked' as const, verdict: 'all' as const },
                    ]
                  ).map((item) => {
                    const active =
                      item.preset === 'bookmarked'
                        ? filters.queuePreset === 'bookmarked'
                        : filters.queuePreset !== 'bookmarked' && (filters.verdictFilter || 'all') === item.verdict;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          closeAnd(() =>
                            onChangeFilters(
                              { queuePreset: item.preset, verdictFilter: item.verdict, signalTag: 'all' },
                              'queue'
                            )
                          )
                        }
                        className={`kiwa-sidebar-link !min-h-[32px] !py-1 ${active ? 'kiwa-sidebar-link-active' : ''}`}
                      >
                        <span className={active ? 'text-[#ff4f18]' : ''}>{item.icon}</span>
                        <span className="truncate flex-1">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </section>

              <section className="space-y-1.5">
                <span className="jk-label px-2.5 block">Clip Length</span>
                <nav
                  className="ml-2.5 pl-2.5 border-l border-[var(--line)] flex flex-col gap-0.5"
                  aria-label="Clip length filters"
                >
                  {(
                    [
                      { id: 'all', label: 'All Lengths' },
                      { id: 'under30', label: 'Quick (<30s)' },
                      { id: '30to60', label: 'Reels (30–60s)' },
                      { id: '60to120', label: 'Long (60–120s)' },
                    ] as const
                  ).map((len) => {
                    const active = (filters.durationFilter || 'all') === len.id;
                    return (
                      <button
                        key={len.id}
                        type="button"
                        onClick={() => closeAnd(() => onChangeFilters({ durationFilter: len.id }, 'queue'))}
                        className={`kiwa-sidebar-link !min-h-[32px] !py-1 ${active ? 'kiwa-sidebar-link-active' : ''}`}
                      >
                        <Clock className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#ff4f18]' : ''}`} />
                        <span className="truncate flex-1">{len.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </section>
            </>
          )}

          {/* Platforms Filter on Live Stream & Review Clips */}
          {(activeView === 'monitor' || activeView === 'queue') && (
            <section className="space-y-1.5">
              <span className="jk-label px-2.5 block">Platforms</span>
              <nav className="flex flex-col gap-0.5">
                {(
                  [
                    { id: 'all', label: 'All Channels', count: counts.allChannels },
                    { id: 'youtube', label: 'YouTube', count: counts.youtube },
                    { id: 'twitch', label: 'Twitch', count: counts.twitch },
                    { id: 'kick', label: 'Kick', count: counts.kick },
                    { id: 'facebook', label: 'Facebook', count: counts.facebook },
                  ] as const
                ).map((p) => {
                  const active = filters.platform === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        closeAnd(() =>
                          onChangeFilters(
                            { platform: p.id === 'all' ? 'all' : filters.platform === p.id ? 'all' : p.id },
                            activeView
                          )
                        )
                      }
                      className={`kiwa-sidebar-link !min-h-[32px] !py-1 ${active ? 'kiwa-sidebar-link-active' : ''}`}
                    >
                      {p.id === 'all' ? (
                        <Tv className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#ff4f18]' : ''}`} />
                      ) : (
                        <PlatformSvgIcon platform={p.id} className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate flex-1">{p.label}</span>
                      <span className="font-mono-tabular text-[11px] opacity-70">
                        {p.count}
                      </span>
                    </button>
                  );
                })}
              </nav>
            </section>
          )}
        </div>

        {/* Bottom Pinned Footer (LaunchVideo Orange Credits CTA + Secondary Links) */}
        <div className="shrink-0 border-t border-[var(--line)] px-3 py-3 space-y-1.5 bg-[var(--sidebar)]">
          <button
            type="button"
            onClick={() => closeAnd(() => onSelectView('plan'))}
            className="lv-btn-cue w-full rounded-full h-9 px-3 text-[11.5px] flex items-center justify-between gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold shrink-0">
              <Crown className="w-3.5 h-3.5 shrink-0" />
              <span>Pricing</span>
            </span>
            <span className="kiwa-dark-badge text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#141517] text-white shrink-0">
              {accountSummary || '10 CR'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => closeAnd(() => onSelectView('ops'))}
            className={`kiwa-sidebar-link !min-h-[32px] !py-1 ${
              activeView === 'ops' ? 'kiwa-sidebar-link-active' : ''
            }`}
          >
            <Cpu className={`w-3.5 h-3.5 shrink-0 ${activeView === 'ops' ? 'text-[#ff4f18]' : ''}`} />
            <span className="truncate flex-1">R&amp;D Lab</span>
          </button>

          <button
            type="button"
            onClick={() => closeAnd(() => onSelectView('guide'))}
            className={`kiwa-sidebar-link !min-h-[32px] !py-1 ${
              activeView === 'guide' ? 'kiwa-sidebar-link-active' : ''
            }`}
          >
            <BookOpen className={`w-3.5 h-3.5 shrink-0 ${activeView === 'guide' ? 'text-[#ff4f18]' : ''}`} />
            <span className="truncate flex-1">How It Works</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top 56px Floating Hairline Header */}
        <header className="h-[56px] shrink-0 border-b border-[var(--line)] bg-[var(--paper-2)]/90 backdrop-blur-md px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation"
              className="lg:hidden w-8 h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="hidden lg:flex w-8 h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] items-center justify-center shrink-0 cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] flex items-center justify-center shrink-0">
                {activeMeta.icon}
              </span>
              <div className="leading-tight min-w-0">
                <span className="block text-[10px] font-bold tracking-[0.06em] text-[var(--muted)] uppercase">
                  {activeMeta.group}
                </span>
                <span className="block font-arcade font-bold text-[19px] leading-none text-[var(--ink)] truncate">
                  {activeMeta.title}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isRecordingLive && (
              <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-[#ff4f18]/40 bg-[#ff4f18]/15 text-[#ff4f18] text-[11px] font-bold uppercase">
                <span className="w-2 h-2 rounded-full bg-[#ff4f18] animate-pulse" />
                <span>REC LIVE</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              className="kiwa-btn kiwa-btn-white w-8 h-8 !p-0"
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            {onOpenLogin && !isSignedIn && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="kiwa-btn kiwa-btn-white h-8 px-3 text-[12px] font-medium"
              >
                <span>Sign In</span>
              </button>
            )}

            {isSignedIn && (
              <div className="relative" ref={accountMenuRef}>
                <button
                  type="button"
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  className="kiwa-btn kiwa-btn-white h-8 px-3 text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Account</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${accountMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {accountMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-56 rounded-2xl border border-[var(--line-mid)] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_50px_-14px_rgba(0,0,0,0.65)] p-1.5 z-50"
                  >
                    <div className="px-3 py-2 border-b border-[var(--line-soft)] space-y-0.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Private Session Active</span>
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">
                        {accountSummary || '10 CR · 1 EXP'}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onSelectView('plan');
                      }}
                      className="w-full text-left px-3 py-2 mt-1 rounded-xl text-xs font-medium hover:bg-[var(--surface-2)] flex items-center gap-2 cursor-pointer"
                    >
                      <Crown className="w-3.5 h-3.5 text-[#ff4f18]" />
                      <span>Plan &amp; Credits</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={async () => {
                        setSigningOut(true);
                        try {
                          await onSignOut?.();
                        } finally {
                          setSigningOut(false);
                          setAccountMenuOpen(false);
                        }
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                    >
                      {signingOut ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <LogOut className="w-3.5 h-3.5" />
                      )}
                      <span>{signingOut ? 'Logging out…' : 'Log out'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onOpenAddStreamer}
              className="lv-btn-primary rounded-full h-8 px-3.5 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Stream</span>
            </button>
          </div>
        </header>

        {/* Independent Scrollable Workspace Body */}
        <main id="main" className="flex-1 overflow-y-auto kiwa-scroll px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
      </div>
    </div>
  );
};
