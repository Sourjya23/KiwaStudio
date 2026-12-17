import React from 'react';
import { ArrowRight, Cpu, Film, Sparkles, Video } from 'lucide-react';

const UPCOMING_LABS = [
  {
    code: '01',
    icon: Video,
    title: 'Smart Speaker Switch',
    desc: 'Switches frame automatically between co-hosts and split views when each person speaks.',
  },
  {
    code: '02',
    icon: Film,
    title: 'Context B-Roll Drops',
    desc: 'Detects story moments in dialogue and inserts clean cutaway scenes automatically.',
  },
  {
    code: '03',
    icon: Sparkles,
    title: 'Channel Look Presets',
    desc: 'Reuse your channel fonts, watermarks, and color style across future streams in 1 click.',
  },
];

export const OpsRndView: React.FC = () => {
  return (
    <div className="max-w-[1160px] mx-auto space-y-8 pb-8">
      <section className="rounded-[28px] border border-[var(--line)] bg-[var(--card)] p-6 sm:p-10 space-y-8">
        <div className="text-center space-y-4 max-w-xl mx-auto py-4">
          <div className="w-11 h-11 mx-auto rounded-full bg-[#ff4f18] text-[#141517] flex items-center justify-center">
            <Cpu className="w-5 h-5" />
          </div>
          <h1 className="font-serif-lv text-4xl sm:text-5xl leading-[1.04]">
            <span className="block text-[var(--ink)]">R&amp;D Lab.</span>
            <span className="block text-[var(--muted)]">Stay tuned for new updates.</span>
          </h1>
          <p className="text-[14.5px] text-[var(--muted)] leading-relaxed">
            New creative tools and faster editing workflows are in early testing and will roll out here soon.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {UPCOMING_LABS.map((item) => {
            const Icon = item.icon;
            return (
              <article key={item.title} className="rounded-2xl border border-[var(--line)] bg-[var(--field)] p-5 space-y-4 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
                    <Icon className="w-4 h-4 text-[#ff4f18]" />
                    <span className="font-mono-tabular text-xs text-[var(--muted)]">{item.code}</span>
                  </div>
                  <h2 className="text-[16px] font-semibold text-[var(--ink)]">{item.title}</h2>
                  <p className="text-[13px] text-[var(--muted)] leading-relaxed">{item.desc}</p>
                </div>
                <div className="pt-3 flex items-center justify-between text-[12px] text-[var(--muted)] border-t border-[var(--line)]">
                  <span>Coming soon</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#ff4f18]" />
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
