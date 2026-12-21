import React, { useState } from 'react';
import { Flame, Layers, Play, X } from 'lucide-react';
import showcaseData from '../data/showcaseClips.json';
import type { ShowcaseClipItem } from './ShowcaseSection';

const ALL_CLIPS = showcaseData as ShowcaseClipItem[];

// Pick the #1 highest-scoring clip from each of the 3 featured streams
const HERO_STACK_CLIPS: ShowcaseClipItem[] = (() => {
  const seen = new Set<string>();
  const picked: ShowcaseClipItem[] = [];
  for (const clip of ALL_CLIPS) {
    if (!seen.has(clip.streamerName)) {
      seen.add(clip.streamerName);
      picked.push(clip);
    }
    if (picked.length === 3) break;
  }
  return picked;
})();

export const HeroCoverStack: React.FC = () => {
  const [spread, setSpread] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [activeClip, setActiveClip] = useState<ShowcaseClipItem | null>(null);

  if (HERO_STACK_CLIPS.length < 3) return null;

  const isFanned = spread || hovered;

  // Center card on top (index 1 = Huberman, index 0 = Sam Altman, index 2 = MrBeast)
  const ordered = [HERO_STACK_CLIPS[0], HERO_STACK_CLIPS[1], HERO_STACK_CLIPS[2]];

  const getTransform = (idx: number): string => {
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
    // Resting tight polaroid fan
    if (idx === 0) return 'translate(-44px, 16px) rotate(-8deg) scale(0.92)';
    if (idx === 1) return 'translate(0px, 0px) rotate(0deg) scale(1)';
    return 'translate(44px, 18px) rotate(8deg) scale(0.92)';
  };

  return (
    <div className="flex flex-col items-center justify-center gap-5 select-none">
      {/* Interactive Stacked Cover Cards */}
      <div
        className="relative w-[340px] sm:w-[440px] h-[340px] sm:h-[390px] flex items-center justify-center"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {/* Subtle ambient orange glow behind stack */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute w-[260px] h-[260px] rounded-full bg-[#ff4f18]/20 blur-[72px] transition-opacity duration-500 ${
            isFanned ? 'opacity-90' : 'opacity-50'
          }`}
        />

        {ordered.map((clip, idx) => (
          <button
            key={clip.id}
            type="button"
            onClick={() => setActiveClip(clip)}
            aria-label={`Play ${clip.title}`}
            style={{
              transform: getTransform(idx),
              zIndex: idx === 1 ? 30 : idx === 0 ? 20 : 10,
            }}
            className="group absolute w-[178px] sm:w-[206px] aspect-[9/16] rounded-2xl overflow-hidden border border-white/20 bg-[#121215] shadow-[0_24px_60px_rgba(0,0,0,0.55)] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:!z-40 hover:!scale-[1.06] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#ff4f18]"
          >
            <img
              src={clip.coverUrl}
              alt={clip.headline}
              draggable={false}
              className="w-full h-full object-cover"
            />

            {/* Top score badge */}
            <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-black/75 border border-white/15 backdrop-blur-sm px-2 py-0.5 text-[10px] font-mono font-bold text-[#ff7a4d]">
              <Flame className="w-2.5 h-2.5 fill-current" />
              {clip.score}
            </span>

            {/* Play pill on hover */}
            <span className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
              <span className="w-11 h-11 rounded-full bg-[#ff4f18] text-white flex items-center justify-center shadow-lg">
                <Play className="w-4 h-4 fill-current ml-0.5" />
              </span>
            </span>

            {/* Bottom subtle creator pill */}
            <span className="absolute bottom-2 inset-x-2 rounded-lg bg-black/70 backdrop-blur-sm border border-white/10 px-2 py-1 text-[10px] font-medium text-white/90 truncate text-center">
              {clip.streamerName} · {clip.durationSec}s
            </span>
          </button>
        ))}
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
          Click any cover to watch
        </span>
      </div>

      {/* Playable Clip Popup Modal */}
      {activeClip && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveClip(null)}
          className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-[760px] w-full rounded-2xl border border-white/15 bg-[#111214] overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">{activeClip.title}</p>
                <p className="text-xs text-white/60">
                  {activeClip.streamerName} · Score {activeClip.score}/99 · {activeClip.durationSec}s
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveClip(null)}
                aria-label="Close video preview"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black aspect-video">
              <video
                src={activeClip.videoUrl}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain"
              />
            </div>
            <div className="px-4 py-3 text-xs text-white/75 leading-relaxed">
              {activeClip.summary}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
