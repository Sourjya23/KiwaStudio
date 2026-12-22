import React, { useState } from 'react';
import { Check, Copy, Link2, Scissors, Sparkles, UploadCloud } from 'lucide-react';
import showcaseData from '../data/showcaseClips.json';
import type { ShowcaseClipItem } from './ShowcaseSection';
import { SyncedClipPlayer } from './OpusSmartTools';

const FEATURED_CLIP = (showcaseData as ShowcaseClipItem[])[0];

const STEPS = [
  {
    id: '01',
    label: 'Paste URL',
    title: 'Start with any long video',
    desc: 'Drop a YouTube, Twitch, Kick link, or local recording. Auto-detects language and chapters.',
    icon: Link2,
  },
  {
    id: '02',
    label: 'Find Moments',
    title: 'Complete thoughts, not random spikes',
    desc: 'Tracks audio cadence, transcript hooks, and chapters while trimming dangling starts and endings.',
    icon: Scissors,
  },
  {
    id: '03',
    label: 'Cover & Captions',
    title: 'Word-synced clip beside its Auto Cover',
    desc: 'Toggle between the framed highlight clip and its 2-tone poster cover before exporting.',
    icon: Sparkles,
  },
  {
    id: '04',
    label: 'Ready to Post',
    title: 'Full post copy + hashtags generated',
    desc: 'Reads the entire clip transcript to write a curiosity-driven title and summary ready to copy.',
    icon: UploadCloud,
  },
] as const;

export const InteractiveWorkflowDeck: React.FC = () => {
  const [activeIdx, setActiveIdx] = useState(0);
  const [mediaMode, setMediaMode] = useState<'clip' | 'cover'>('cover');
  const [copied, setCopied] = useState(false);

  const step = STEPS[activeIdx];
  const sampleCopy = 'Why Sam Altman Refused to Give Up on Codex — full story in 90s. #AI #OpenAI #Startups';

  const handleCopy = () => {
    navigator.clipboard?.writeText(sampleCopy).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="py-20 px-4 sm:px-6 max-w-[1140px] mx-auto space-y-10 border-t border-[var(--lv-border)]">
      <div className="text-center space-y-3">
        <span className="lv-mono text-[11.5px] uppercase tracking-widest text-[#ff4f18]">
          KS / 01 — 04
        </span>
        <h2 className="lv-h2">
          <span className="block text-[var(--lv-fg)]">From source to series.</span>
          <span className="block text-[var(--lv-muted)]">Click through every step.</span>
        </h2>
      </div>

      {/* Step Selector Cards (Unified 22px Kiwa Morph Surface) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {STEPS.map((s, idx) => {
          const Icon = s.icon;
          const active = idx === activeIdx;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`text-left rounded-[22px] border px-4 py-4 transition-all duration-200 cursor-pointer ${
                active
                  ? 'border-[#ff4f18]/70 bg-[var(--lv-card)] text-[var(--lv-fg)] shadow-[0_18px_40px_-18px_rgba(255,79,24,0.45),inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border-[var(--lv-border)] bg-[var(--lv-card)]/70 text-[var(--lv-muted)] hover:text-[var(--lv-fg)] hover:border-[var(--lv-border-hi)]'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="lv-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff4f18]/12 text-[#ff4f18]">
                  {s.id}
                </span>
                <Icon className={`w-4 h-4 ${active ? 'text-[#ff4f18]' : 'opacity-60'}`} />
              </div>
              <div className="text-[14.5px] font-semibold truncate">{s.label}</div>
            </button>
          );
        })}
      </div>

      {/* Interactive Deck Stage (Dual-Plane Surface matching KiwaMorphCard) */}
      <div className="lv-morph-surface p-2 grid grid-cols-1 lg:grid-cols-[1.02fr_0.98fr] gap-4 items-stretch min-h-[340px]">
        <div className="p-5 sm:p-7 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full bg-[#ff4f18]/12 border border-[#ff4f18]/30 px-3 py-1 lv-mono text-[11px] font-semibold text-[#ff4f18]">
              Step {step.id} · {step.label}
            </span>
            <h3 className="text-[26px] sm:text-[30px] font-semibold leading-tight text-[var(--lv-fg)]">
              {step.title}
            </h3>
            <p className="text-[15px] text-[var(--lv-muted)] leading-relaxed max-w-[44ch]">
              {step.desc}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--lv-border)]">
            {activeIdx === 2 && (
              <div className="inline-flex rounded-full border border-[var(--lv-border)] bg-[var(--lv-bg)] p-1 gap-1">
                {(['clip', 'cover'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMediaMode(m)}
                    className={`px-4 py-1.5 rounded-full text-[12px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                      mediaMode === m
                        ? 'bg-[#ff4f18] text-white'
                        : 'text-[var(--lv-muted)] hover:text-[var(--lv-fg)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}

            {activeIdx === 3 && (
              <button
                type="button"
                onClick={handleCopy}
                className="lv-btn-cue rounded-full px-4 py-2 text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied post caption!' : 'Copy sample post text'}</span>
              </button>
            )}

            {activeIdx < 2 && (
              <button
                type="button"
                onClick={() => setActiveIdx((i) => Math.min(3, i + 1))}
                className="lv-btn-secondary rounded-full px-4 py-2 text-[12.5px] font-medium cursor-pointer"
              >
                Next step →
              </button>
            )}
          </div>
        </div>

        {/* Right Inset Visual Frame (15px inner radius matching KiwaMorphCard ghost-b inset) */}
        <div className="rounded-[15px] border border-[var(--lv-border)] bg-[var(--lv-bg-2)] p-5 flex items-center justify-center min-h-[260px] overflow-hidden">
          {activeIdx === 0 && (
            <div className="w-full space-y-3.5">
              <div className="rounded-2xl border border-[#ff4f18]/40 bg-[var(--lv-card)] px-4 py-3.5 flex items-center gap-3 shadow-sm">
                <Link2 className="w-4 h-4 text-[#ff4f18] shrink-0" />
                <span className="font-mono text-[12.5px] text-[var(--lv-fg)] truncate">
                  https://youtu.be/f4cdu-QiKHo
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-[var(--lv-muted)]">
                <span className="rounded-full bg-[var(--lv-card)] border border-[var(--lv-border)] px-3 py-1">English audio locked</span>
                <span className="rounded-full bg-[var(--lv-card)] border border-[var(--lv-border)] px-3 py-1">Chapters detected</span>
                <span className="rounded-full bg-[var(--lv-card)] border border-[var(--lv-border)] px-3 py-1">Auto length</span>
              </div>
            </div>
          )}

          {activeIdx === 1 && (
            <div className="w-full space-y-2.5">
              {[
                ['#1', 'Codex Bet · 90s', 'Hook Locked'],
                ['#2', 'Third Wave AI · 63s', 'Story Arc'],
                ['#3', 'Market Blind Spot · 32s', 'Punchy Take'],
              ].map(([rank, name, tag]) => (
                <div
                  key={rank}
                  className="rounded-2xl border border-[var(--lv-border)] bg-[var(--lv-card)] px-4 py-3 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="lv-mono text-[11px] font-bold text-[#ff4f18] shrink-0">{rank}</span>
                    <span className="text-[13.5px] font-medium text-[var(--lv-fg)] truncate">{name}</span>
                  </div>
                  <span className="lv-mono text-[11px] font-semibold text-[#ff7a4d] bg-[#ff4f18]/12 px-2.5 py-0.5 rounded-full shrink-0">
                    {tag}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeIdx === 2 && FEATURED_CLIP && (
            mediaMode === 'cover' ? (
              <img
                src={FEATURED_CLIP.coverUrl}
                alt="Generated cover"
                className="h-[280px] aspect-[9/16] object-cover rounded-[15px] border border-[var(--lv-border)] shadow-xl"
              />
            ) : (
              <div
                className="w-full rounded-[15px] border border-[var(--lv-border)] overflow-hidden bg-[var(--lv-card)]"
                style={{ aspectRatio: `${FEATURED_CLIP.width || 1920} / ${FEATURED_CLIP.height || 1080}` }}
              >
                <SyncedClipPlayer
                  videoUrl={FEATURED_CLIP.videoUrl}
                  captions={FEATURED_CLIP.captions || []}
                  captionStyle={FEATURED_CLIP.captionStyle}
                  autoPlay={false}
                  compact
                  bgClassName="bg-[var(--lv-card)]"
                  objectFit="cover"
                />
              </div>
            )
          )}

          {activeIdx === 3 && (
            <div className="w-full rounded-2xl border border-[var(--lv-border)] bg-[var(--lv-card)] p-5 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--lv-muted)]">
                <span className="font-semibold text-[#ff4f18] uppercase tracking-wider">Ready for Reels &amp; Shorts</span>
                <span className="lv-mono">MP4 + JPG</span>
              </div>
              <p className="text-[14px] text-[var(--lv-fg)] leading-relaxed">{sampleCopy}</p>
              <div className="flex gap-2 text-[11px] text-[var(--lv-muted)] pt-1">
                <span>#AI</span>
                <span>#OpenAI</span>
                <span>#Startups</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
