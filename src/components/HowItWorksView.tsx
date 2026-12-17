import React from 'react';
import {
  Instagram,
  Layers,
  Link2,
  Mic,
  PenTool,
  Radio,
  Scissors,
  Search,
  Sparkles,
} from 'lucide-react';
import type { WorkspaceView } from '../types';

interface HowItWorksViewProps {
  onSelectView: (view: WorkspaceView) => void;
}

export const HowItWorksView: React.FC<HowItWorksViewProps> = ({ onSelectView }) => {
  const flowSteps: Array<{ step: string; title: string; target?: WorkspaceView }> = [
    { step: '01', title: 'Add Stream Link', target: 'monitor' },
    { step: '02', title: 'Find Best Moments', target: 'monitor' },
    { step: '03', title: 'Lock Captions', target: 'monitor' },
    { step: '04', title: 'Review Clips', target: 'queue' },
    { step: '05', title: 'Polish & Cover', target: 'studio' },
    { step: '06', title: 'Publish or Export', target: 'studio' },
  ];

  return (
    <div className="space-y-6 max-w-[1160px] mx-auto pb-8">
      <section className="rounded-[28px] border border-[var(--line)] bg-[var(--card)] p-6 sm:p-8 space-y-5">
        <h1 className="font-serif-lv text-4xl sm:text-5xl leading-[1.04]">
          <span className="text-[var(--ink)]">Six steps.</span>{' '}
          <span className="text-[var(--muted)]">From stream link to posted reel.</span>
        </h1>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
          {flowSteps.map((item) => (
            <button
              key={item.step}
              type="button"
              onClick={() => item.target && onSelectView(item.target)}
              className="text-left rounded-xl border border-[var(--line)] bg-[var(--field)] p-3 hover:border-[#ff4f18] transition-colors cursor-pointer"
            >
              <span className="block font-mono-tabular text-[11px] text-[#ff4f18] font-semibold">
                {item.step}
              </span>
              <span className="block font-medium text-[13px] text-[var(--ink)] mt-0.5">{item.title}</span>
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <Link2 className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>1. Add Video</span>
            </h2>
            <button
              type="button"
              onClick={() => onSelectView('monitor')}
              className="kiwa-btn kiwa-btn-yellow h-7 px-3 text-[11.5px]"
            >
              Live Stream
            </button>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Paste a YouTube, Twitch, or Kick link, or upload a recorded file from your computer.</li>
            <li>Queue multiple recent stream VODs directly from any channel.</li>
          </ul>
        </article>

        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <Search className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>2. Hunt Best Moments</span>
            </h2>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Spots hype voice reactions, chat bursts, and replay spikes across the full stream.</li>
            <li>Keeps opening sentences complete so clips never start awkwardly mid-thought.</li>
          </ul>
        </article>

        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <Mic className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>3. Voice-Locked Captions</span>
            </h2>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Generates clean word-by-word captions timed right to the spoken beat.</li>
            <li>Picks the sharpest frame for your 4K English cover automatically.</li>
          </ul>
        </article>

        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <Layers className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>4. Pick Your Clips</span>
            </h2>
            <button
              type="button"
              onClick={() => onSelectView('queue')}
              className="kiwa-btn kiwa-btn-white h-7 px-3 text-[11.5px]"
            >
              Review Clips
            </button>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Review clips grouped by length with fast keyboard shortcuts (<span className="jk-kbd">J</span>/<span className="jk-kbd">K</span>, <span className="jk-kbd">A</span>, <span className="jk-kbd">E</span>).</li>
            <li>Approving or rejecting teaches Kiwa which highlights fit your style best.</li>
          </ul>
        </article>

        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <PenTool className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>5. Edit, Frame &amp; Cover</span>
            </h2>
            <button
              type="button"
              onClick={() => onSelectView('studio')}
              className="kiwa-btn kiwa-btn-white h-7 px-3 text-[11.5px]"
            >
              Clip Studio
            </button>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Switch cleanly between vertical split-cam, single speaker tracking, or landscape.</li>
            <li>Remove awkward pauses, add subtle sound effects, and refine caption styling.</li>
          </ul>
          <img
            src="/doodles/doodle-studio.png"
            alt="Dual speaker vertical split illustration"
            className="h-28 w-auto object-contain pt-1"
          />
        </article>

        <article className="kiwa-card p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--ink)]">
              <Instagram className="w-4 h-4 text-[#ff4f18] shrink-0" />
              <span>6. Post or Download</span>
            </h2>
          </div>
          <ul className="list-disc pl-5 text-[13.5px] text-[var(--muted)] space-y-1.5">
            <li>Publish directly to Instagram Reels, YouTube Shorts, or Facebook Reels with hashtags.</li>
            <li>Or download MP4s, covers, captions, and Premiere / Final Cut project timelines.</li>
          </ul>
          <img
            src="/doodles/doodle-publish.png"
            alt="Creator launching a reel paper airplane"
            className="h-28 w-auto object-contain pt-1"
          />
        </article>
      </div>

      <section className="kiwa-card p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
        <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--field)] space-y-1.5">
          <div className="font-semibold flex items-center gap-1.5 text-[var(--ink)]">
            <Sparkles className="w-3.5 h-3.5 text-[#ff4f18]" />
            <span>Adapts to your taste</span>
          </div>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            Every clip rating helps prioritize stronger hooks on your next stream.
          </p>
        </div>
        <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--field)] space-y-1.5">
          <div className="font-semibold flex items-center gap-1.5 text-[var(--ink)]">
            <Radio className="w-3.5 h-3.5 text-[#ff4f18]" />
            <span>Saved creator looks</span>
          </div>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            Save a channel layout once and reuse its framing, colors, and caption font automatically.
          </p>
        </div>
        <div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--field)] space-y-1.5">
          <div className="font-semibold flex items-center gap-1.5 text-[var(--ink)]">
            <Scissors className="w-3.5 h-3.5 text-[#ff4f18]" />
            <span>Private workspace</span>
          </div>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            Your streams, drafts, and presets remain strictly under your control.
          </p>
        </div>
      </section>
    </div>
  );
};
