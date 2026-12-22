import React, { useState } from 'react';
import { Captions, Layers, Play, X } from 'lucide-react';
import showcaseData from '../data/showcaseClips.json';
import type { ShowcaseClipItem } from './ShowcaseSection';
import { SyncedClipPlayer } from './OpusSmartTools';

const ALL_CLIPS = showcaseData as ShowcaseClipItem[];

// Pick the featured highlight clip from each of the 4 featured streams (including IShowSpeed)
const HERO_STACK_CLIPS: ShowcaseClipItem[] = (() => {
  const seen = new Set<string>();
  const picked: ShowcaseClipItem[] = [];
  for (const clip of ALL_CLIPS) {
    if (!seen.has(clip.streamerName)) {
      seen.add(clip.streamerName);
      picked.push(clip);
    }
    if (picked.length === 4) break;
  }
  return picked;
})();

export const HeroCoverStack: React.FC = () => {
  const [spread, setSpread] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [activeClip, setActiveClip] = useState<ShowcaseClipItem | null>(null);

  if (HERO_STACK_CLIPS.length < 3) return null;

  const isFanned = spread || hovered;
  // Stage IShowSpeed right in the foreground beside Sam Altman, Huberman, and MrBeast
  const ordered = HERO_STACK_CLIPS.length >= 4
    ? [HERO_STACK_CLIPS[0], HERO_STACK_CLIPS[1], HERO_STACK_CLIPS[3], HERO_STACK_CLIPS[2]]
    : [HERO_STACK_CLIPS[0], HERO_STACK_CLIPS[1], HERO_STACK_CLIPS[2]];

  const getTransform = (idx: number): string => {
    if (ordered.length === 4) {
      if (spread) {
        if (idx === 0) return 'translate(-156px, 18px) rotate(-9deg) scale(0.90)';
        if (idx === 1) return 'translate(-54px, -4px) rotate(-3deg) scale(0.98)';
        if (idx === 2) return 'translate(52px, -10px) rotate(3deg) scale(1.02)';
        return 'translate(156px, 18px) rotate(9deg) scale(0.90)';
      }
      if (hovered) {
        if (idx === 0) return 'translate(-118px, 18px) rotate(-11deg) scale(0.92)';
        if (idx === 1) return 'translate(-40px, -2px) rotate(-4deg) scale(0.98)';
        if (idx === 2) return 'translate(38px, -8px) rotate(4deg) scale(1.02)';
        return 'translate(118px, 18px) rotate(11deg) scale(0.92)';
      }
      if (idx === 0) return 'translate(-62px, 18px) rotate(-10deg) scale(0.89)';
      if (idx === 1) return 'translate(-20px, 4px) rotate(-4deg) scale(0.96)';
      if (idx === 2) return 'translate(22px, -4px) rotate(3deg) scale(1)';
      return 'translate(62px, 20px) rotate(10deg) scale(0.89)';
    }
    if (spread) {
      if (idx === 0) return 'translate(-122px, 10px) rotate(-5deg) scale(0.95)';
      if (idx === 1) return 'translate(0px, -10px) rotate(0deg) scale(1.02)';
      return 'translate(122px, 10px) rotate(5deg) scale(0.95)';
    }
    if (hovered) {
      if (idx === 0) return 'translate(-96px, 12px) rotate(-10deg) scale(0.96)';
      if (idx === 1) return 'translate(0px, -8px) rotate(0deg) scale(1.03)';
      return 'translate(96px, 12px) rotate(10deg) scale(0.96)';
    }
    if (idx === 0) return 'translate(-44px, 16px) rotate(-8deg) scale(0.92)';
    if (idx === 1) return 'translate(0px, 0px) rotate(0deg) scale(1)';
    return 'translate(44px, 18px) rotate(8deg) scale(0.92)';
  };

  return (
    <div className="flex flex-col items-center justify-center gap-5 select-none">
      {/* Interactive Stacked Cover Cards */}
      <div
        className="relative w-[340px] sm:w-[490px] h-[340px] sm:h-[395px] flex items-center justify-center"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute w-[260px] h-[260px] rounded-full bg-[#ff4f18]/20 blur-[72px] transition-opacity duration-500 ${
            isFanned ? 'opacity-90' : 'opacity-50'
          }`}
        />

        {ordered.map((clip, idx) => {
          const openerLine = (clip.captions || [])
            .slice(0, 2)
            .map((c) => c.text)
            .join(' ')
            .trim();
          const zIdx = ordered.length === 4 ? [10, 20, 40, 15][idx] : idx === 1 ? 30 : idx === 0 ? 20 : 10;
          return (
            <button
              key={clip.id}
              type="button"
              onClick={() => setActiveClip(clip)}
              aria-label={`Play ${clip.title}`}
              style={{
                transform: getTransform(idx),
                zIndex: zIdx,
              }}
              className="group absolute w-[178px] sm:w-[206px] aspect-[9/16] rounded-[22px] overflow-hidden border border-[var(--lv-border-hi)] bg-[var(--lv-card)] shadow-[0_28px_60px_-24px_rgba(0,0,0,0.65)] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:!z-40 hover:!scale-[1.06] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#ff4f18]"
            >
              <img
                src={clip.coverUrl}
                alt={clip.headline}
                draggable={false}
                className="w-full h-full object-cover object-top"
              />

              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/75"
              />

              {/* Top frosted glass Captions pill (no virality score) */}
              <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-white/15 border border-white/30 backdrop-blur-md px-2.5 py-0.5 text-[10px] font-semibold text-white">
                <Captions className="w-2.5 h-2.5 text-[#ff7a4d]" />
                <span>{clip.durationSec}s</span>
              </span>

              {/* Play pill on hover */}
              <span className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
                <span className="w-11 h-11 rounded-full bg-[#ff4f18] text-white flex items-center justify-center shadow-[0_10px_24px_-6px_rgba(255,79,24,0.85)]">
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </span>
              </span>

              {/* Bottom caption teaser + creator pill */}
              <div className="absolute bottom-2 inset-x-2 space-y-1">
                {openerLine && (
                  <div className="rounded-lg bg-black/70 backdrop-blur-md border border-white/15 px-2 py-1 text-[10px] font-bold text-[#ff7a4d] truncate text-center">
                    &ldquo;{openerLine}&rdquo;
                  </div>
                )}
                <div className="rounded-full bg-white/12 backdrop-blur-md border border-white/25 px-2.5 py-1 text-[10px] font-medium text-white/95 truncate text-center">
                  {clip.streamerName}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Controls Strip */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setSpread((s) => !s)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)]/90 hover:border-[#ff4f18]/60 px-3.5 py-1.5 text-[12px] font-medium text-[var(--lv-fg)] transition-colors cursor-pointer"
        >
          <Layers className="w-3.5 h-3.5 text-[#ff4f18]" />
          <span>{spread ? 'Gather stack' : 'Spread out'}</span>
        </button>
        <span className="text-[12px] text-[var(--lv-muted)]">
          Click any cover to watch with captions
        </span>
      </div>

      {/* Playable Clip Popup Modal (Theme-matched, zero black letterbox bg, full SyncedClipPlayer captions) */}
      {activeClip && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveClip(null)}
          className="fixed inset-0 z-[100] bg-[var(--lv-bg)]/75 backdrop-blur-lg flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-[780px] w-full rounded-[22px] border border-[var(--lv-border)] bg-[var(--lv-card)] overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)]"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--lv-border)]">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--lv-fg)] truncate">{activeClip.title}</p>
                <p className="text-xs text-[var(--lv-muted)]">
                  {activeClip.streamerName} · {activeClip.durationSec}s · Word-synced captions
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveClip(null)}
                aria-label="Close video preview"
                className="w-8 h-8 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card-2)] hover:border-[#ff4f18] text-[var(--lv-fg)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              className="w-full overflow-hidden bg-[var(--lv-card-2)]"
              style={{
                aspectRatio: `${activeClip.width || 1920} / ${activeClip.height || 1080}`,
              }}
            >
              <SyncedClipPlayer
                videoUrl={activeClip.videoUrl}
                captions={activeClip.captions || []}
                captionStyle={activeClip.captionStyle}
                bgClassName="bg-[var(--lv-card-2)]"
                objectFit="cover"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[var(--lv-border)] text-xs text-[var(--lv-muted)] leading-relaxed flex flex-wrap items-center justify-between gap-3">
              <span className="flex-1 min-w-[200px]">{activeClip.summary}</span>
              <div className="flex flex-wrap gap-1.5">
                {activeClip.tags.map((t) => (
                  <span
                    key={t}
                    className="rounded-full border border-[var(--lv-border)] bg-[var(--lv-card-2)] px-2.5 py-0.5 text-[11px] text-[var(--lv-muted)]"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
