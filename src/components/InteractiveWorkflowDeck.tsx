import React, { useState } from 'react';
import { Check, Copy, Link2, Scissors, Sparkles, UploadCloud } from 'lucide-react';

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
    desc: 'Scores audio energy, transcript hooks, and chapters while trimming dangling starts and endings.',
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
    <section className="py-20 px-4 sm:px-6 max-w-[1120px] mx-auto space-y-10 border-t border-[var(--lv-border)]">
      <div className="text-center space-y-3">
        <span className="lv-mono text-[11.5px] uppercase tracking-widest text-[#ff4f18]">
          KS / 01 — 04
        </span>
        <h2 className="lv-h2">
          <span className="block text-[var(--lv-fg)]">From source to series.</span>
          <span className="block text-[var(--lv-muted)]">Click through every step.</span>
        </h2>
      </div>

      {/* Step Selector Pills */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {STEPS.map((s, idx) => {
          const Icon = s.icon;
          const active = idx === activeIdx;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`text-left rounded-xl border px-4 py-3.5 transition-all cursor-pointer ${
                active
                  ? 'border-[#ff4f18] bg-[#ff4f18]/10 text-[var(--lv-fg)] shadow-[0_0_0_1px_rgba(255,79,24,0.25)]'
                  : 'border-[var(--lv-border)] bg-[var(--lv-card)] text-[var(--lv-muted)] hover:text-[var(--lv-fg)]'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="lv-mono text-[11px] font-bold text-[#ff4f18]">{s.id}</span>
                <Icon className={`w-4 h-4 ${active ? 'text-[#ff4f18]' : 'opacity-60'}`} />
              </div>
              <div className="text-[14px] font-semibold truncate">{s.label}</div>
            </button>
          );
        })}
      </div>

      {/* Interactive Deck Stage */}
      <div className="lv-card p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-[1.05fr_0.95fr] gap-8 items-center min-h-[300px]">
        <div className="space-y-4">
          <span className="lv-mono text-[12px] font-semibold text-[#ff4f18]">
            Step {step.id} · {step.label}
          </span>
          <h3 className="text-[26px] sm:text-[30px] font-semibold leading-tight text-[var(--lv-fg)]">
            {step.title}
          </h3>
          <p className="text-[15px] text-[var(--lv-muted)] leading-relaxed max-w-[44ch]">
            {step.desc}
          </p>

          {activeIdx === 2 && (
            <div className="inline-flex rounded-full border border-[var(--lv-border)] bg-[var(--lv-bg)] p-1 gap-1 pt-1">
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
              className="lv-btn-secondary rounded-full px-4 py-2 text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied post caption!' : 'Copy sample post text'}</span>
            </button>
          )}
        </div>

        {/* Right Visual Stage */}
        <div className="rounded-2xl border border-[var(--lv-border)] bg-[var(--lv-bg)] p-5 flex items-center justify-center min-h-[240px]">
          {activeIdx === 0 && (
            <div className="w-full space-y-3">
              <div className="rounded-xl border border-[#ff4f18]/40 bg-[var(--lv-card)] px-4 py-3 flex items-center gap-3">
                <Link2 className="w-4 h-4 text-[#ff4f18] shrink-0" />
                <span className="font-mono text-[12.5px] text-[var(--lv-fg)] truncate">
                  https://youtu.be/f4cdu-QiKHo
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-[var(--lv-muted)]">
                <span className="rounded-full bg-white/5 border border-[var(--lv-border)] px-3 py-1">English audio locked</span>
                <span className="rounded-full bg-white/5 border border-[var(--lv-border)] px-3 py-1">Chapters detected</span>
                <span className="rounded-full bg-white/5 border border-[var(--lv-border)] px-3 py-1">Auto length</span>
              </div>
            </div>
          )}

          {activeIdx === 1 && (
            <div className="w-full space-y-2.5">
              {[
                ['#1', 'Codex Bet · 90s', '89/99'],
                ['#2', 'Third Wave AI · 63s', '83/99'],
                ['#3', 'Market Blind Spot · 32s', '78/99'],
              ].map(([rank, name, score]) => (
                <div
                  key={rank}
                  className="rounded-xl border border-[var(--lv-border)] bg-[var(--lv-card)] px-4 py-3 flex items-center justify-between"
                >
                  <div className="flex items-center gap-3">
                    <span className="lv-mono text-[11px] font-bold text-[#ff4f18]">{rank}</span>
                    <span className="text-[13.5px] font-medium text-[var(--lv-fg)]">{name}</span>
                  </div>
                  <span className="lv-mono text-[11.5px] font-bold text-[#ff7a4d] bg-[#ff4f18]/12 px-2.5 py-0.5 rounded-full">
                    {score}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeIdx === 2 && (
            mediaMode === 'cover' ? (
              <img
                src="/showcase/clip_mxwwg19d_46sr_cover.jpg"
                alt="Generated cover"
                className="h-[260px] aspect-[9/16] object-cover rounded-xl border border-white/15 shadow-xl"
              />
            ) : (
              <video
                src="/showcase/clip_mxwwg19d_46sr.mp4"
                controls
                playsInline
                preload="metadata"
                className="w-full aspect-video rounded-xl border border-white/15 bg-black"
              />
            )
          )}

          {activeIdx === 3 && (
            <div className="w-full rounded-xl border border-[var(--lv-border)] bg-[var(--lv-card)] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--lv-muted)]">
                <span className="font-semibold text-[#ff4f18] uppercase tracking-wider">Ready for Reels &amp; Shorts</span>
                <span>MP4 + JPG</span>
              </div>
              <p className="text-[13.5px] text-[var(--lv-fg)] leading-relaxed">{sampleCopy}</p>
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
