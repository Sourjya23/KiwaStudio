import React, { useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';

export const BeforeAfterSlider: React.FC = () => {
  const [pos, setPos] = useState(52);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setPos(Math.max(4, Math.min(96, pct)));
  };

  return (
    <section className="py-20 px-4 sm:px-6 max-w-[1060px] mx-auto space-y-10 border-t border-[var(--lv-border)]">
      <div className="text-center space-y-3">
        <h2 className="lv-h2">
          <span className="block text-[var(--lv-fg)]">Raw stream in.</span>
          <span className="block text-[var(--lv-muted)]">Poster-ready short out.</span>
        </h2>
        <p className="text-[14.5px] sm:text-[16px] text-[var(--lv-muted)]">
          Drag the divider to compare an untouched podcast frame against KiwaStudio&apos;s Auto Cover output.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[1fr_360px] gap-8 items-center">
        {/* Left: Feature Morph Cards */}
        <div className="space-y-4 order-2 md:order-1">
          {[
            ['01', 'Auto frame selection', 'Picks the sharpest speaker moment and skips blurry or dark frames.'],
            ['02', 'Contextual 2-tone headline', 'Reads the full clip transcript to write a curiosity-driven cover title.'],
            ['03', 'Full-bleed 9:16 framing', 'Reframes wide 16:9 streams cleanly behind a smooth dark editorial scrim.'],
          ].map(([num, title, desc]) => (
            <div
              key={num}
              className="lv-morph-surface p-5 sm:p-6 flex items-start gap-4 hover:-translate-y-0.5"
            >
              <span className="lv-mono text-[12px] font-bold text-[#ff4f18] bg-[#ff4f18]/12 border border-[#ff4f18]/30 rounded-full px-2.5 py-1 shrink-0">
                {num}
              </span>
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--lv-fg)]">{title}</h3>
                <p className="text-[13.5px] text-[var(--lv-muted)] leading-relaxed mt-1">{desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Right: Draggable 9:16 Morph-Framed Comparison Card */}
        <div className="flex flex-col items-center gap-3 order-1 md:order-2">
          <div className="lv-morph-surface p-[7px] w-[314px] sm:w-[354px]">
            <div
              ref={trackRef}
              onPointerDown={(e) => {
                draggingRef.current = true;
                (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                updateFromClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                if (draggingRef.current) updateFromClientX(e.clientX);
              }}
              onPointerUp={() => {
                draggingRef.current = false;
              }}
              onPointerCancel={() => {
                draggingRef.current = false;
              }}
              className="relative w-full aspect-[9/16] rounded-[15px] overflow-hidden bg-[var(--lv-bg-2)] select-none touch-none cursor-ew-resize"
            >
              {/* Bottom Layer: AFTER (KiwaStudio Auto Cover) */}
              <img
                src="/showcase/clip_mxwwg19d_46sr_cover.jpg"
                alt="KiwaStudio generated 9:16 Auto Cover"
                draggable={false}
                className="absolute inset-0 w-full h-full object-cover"
              />
              <span className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-[#ff4f18] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-white shadow">
                KiwaStudio
              </span>

              {/* Top Clipped Layer: BEFORE (Raw Stream Frame) */}
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
              >
                <img
                  src="/showcase/before_after_raw.jpg"
                  alt="Raw unedited stream frame"
                  draggable={false}
                  className="w-full h-full object-cover filter saturate-75 brightness-95"
                />
                <span className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-white/15 backdrop-blur-md border border-white/30 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-white">
                  Raw frame
                </span>
              </div>

              {/* Divider Line & Handle */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow-[0_0_12px_rgba(0,0,0,0.8)]"
                style={{ left: `${pos}%`, transform: 'translateX(-50%)' }}
              >
                <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-10 h-10 rounded-full bg-white text-[#141517] shadow-xl border-2 border-[#ff4f18] flex items-center justify-center">
                  <MoveHorizontal className="w-4 h-4" />
                </div>
              </div>
            </div>
          </div>
          <span className="text-[12px] text-[var(--lv-muted)]">Drag left or right to compare</span>
        </div>
      </div>
    </section>
  );
};
