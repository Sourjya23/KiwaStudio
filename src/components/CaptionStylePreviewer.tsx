import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';

type PreviewPresetId = 'orange_pop' | 'highlight_note' | 'podcast_dark' | 'replay_pulse';

const WORDS = ['CODEX', 'CHANGED', 'HOW', 'WE', 'BUILD', 'SOFTWARE.'];

const PRESETS: Array<{ id: PreviewPresetId; label: string; desc: string; tag: string }> = [
  { id: 'orange_pop', label: 'Orange Pop', desc: 'Bold condensed active-word highlight in KiwaStudio orange.', tag: 'Default Karaoke' },
  { id: 'highlight_note', label: 'Highlighter Pills', desc: 'Rounded white word pills with vivid yellow spoken-word flip.', tag: 'Social Pop' },
  { id: 'podcast_dark', label: 'Midnight FM', desc: 'Uncropped 16:9 sandwich frame with sweeping dial & serif quote.', tag: 'Podcast Editorial' },
  { id: 'replay_pulse', label: 'Replay Pulse', desc: 'Action/gaming frame with live elapsed timer and Replay tag.', tag: 'Highlight Timer' },
];

export const CaptionStylePreviewer: React.FC = () => {
  const [preset, setPreset] = useState<PreviewPresetId>('orange_pop');
  const [activeWord, setActiveWord] = useState(1);

  useEffect(() => {
    const id = window.setInterval(() => {
      setActiveWord((w) => (w + 1) % WORDS.length);
    }, 650);
    return () => window.clearInterval(id);
  }, []);

  const currentMeta = PRESETS.find((p) => p.id === preset)!;
  const elapsed = `00:0${Math.floor((activeWord * 6) / 10)}.${(activeWord * 6) % 10}`;

  return (
    <section className="py-20 px-4 sm:px-6 max-w-[1060px] mx-auto space-y-10 border-t border-[var(--lv-border)]">
      <div className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)] px-3.5 py-1 text-[12px] font-medium text-[var(--lv-muted)]">
          <Sparkles className="w-3.5 h-3.5 text-[#ff4f18]" />
          <span>Interactive live preview · No signup needed</span>
        </div>
        <h2 className="lv-h2">
          <span className="block text-[var(--lv-fg)]">Pick a caption look.</span>
          <span className="block text-[var(--lv-muted)]">Watch it update live.</span>
        </h2>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          {PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`rounded-full px-4 py-1.5 text-[13px] transition-all cursor-pointer ${
                  active
                    ? 'lv-btn-primary font-semibold'
                    : 'lv-btn-secondary text-[var(--lv-muted)] hover:text-[var(--lv-fg)]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="lv-morph-surface p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[310px_1fr] gap-8 items-center justify-items-center">
        {/* Live 9:16 Inset Frame (matches KiwaMorphCard geometry) */}
        <div className="relative w-[280px] sm:w-[300px] aspect-[9/16] rounded-[15px] overflow-hidden border border-[var(--lv-border)] bg-[var(--lv-bg-2)] shadow-xl">
          {preset === 'podcast_dark' && (
            <div className="w-full h-full flex flex-col justify-between bg-[#18110C] text-[#F5EFE6]">
              <div className="px-4 pt-5 pb-3 text-center bg-gradient-to-b from-[#3A2210] to-[#18110C]">
                <span className="inline-block rounded-full bg-[#ff4f18] px-2.5 py-0.5 text-[9px] font-bold tracking-widest uppercase text-white">
                  ON AIR
                </span>
                <p className="font-black text-[22px] tracking-tight mt-1.5">OPEN CHANNEL</p>
                <div className="relative mt-2 h-5 border-t border-white/25 flex items-start justify-between px-1">
                  {Array.from({ length: 13 }).map((_, i) => (
                    <span
                      key={i}
                      className={`w-[1px] bg-white/40 ${i % 3 === 0 ? 'h-3' : 'h-1.5'}`}
                    />
                  ))}
                  <span
                    className="absolute top-0 w-[2px] h-5 bg-[#ff4f18] transition-all duration-500"
                    style={{ left: `${10 + activeWord * 14}%` }}
                  />
                </div>
              </div>
              <div className="w-full aspect-video overflow-hidden bg-[var(--lv-bg-2)]">
                <img
                  src="/showcase/before_after_raw.jpg"
                  alt="Podcast preview"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="px-5 py-6 flex-1 flex flex-col justify-between">
                <p className="font-serif italic text-[20px] leading-snug text-[#F5EFE6]">
                  <span className="text-[#ff8a3d] text-[26px] leading-none mr-1">&ldquo;</span>
                  {WORDS.map((w, i) => (
                    <span
                      key={w}
                      className={i === activeWord ? 'text-[#ff8a3d]' : 'text-[#F5EFE6]/85'}
                    >
                      {w.toLowerCase()}{' '}
                    </span>
                  ))}
                </p>
                <div className="flex items-center justify-between text-[10px] text-[#d6b99c] uppercase tracking-wider border-t border-white/10 pt-2">
                  <span>Sam Altman</span>
                  <span>KiwaStudio</span>
                </div>
              </div>
            </div>
          )}

          {preset === 'replay_pulse' && (
            <div className="w-full h-full flex flex-col justify-between bg-[#141214] text-white">
              <div className="px-5 pt-6 pb-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-white/75">
                  <span>{elapsed}</span>
                  <span className="text-[#ff4f18] font-bold">● LIVE</span>
                </div>
                <div className="h-[2px] bg-white/15 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#ff4f18] transition-all duration-500"
                    style={{ width: `${((activeWord + 1) / WORDS.length) * 100}%` }}
                  />
                </div>
                <p className="text-[22px] font-black tracking-tight pt-1">The big bet</p>
              </div>
              <div className="w-full aspect-video overflow-hidden bg-[var(--lv-bg-2)]">
                <img
                  src="/showcase/before_after_raw.jpg"
                  alt="Replay preview"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="px-5 py-6 flex-1 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#ff6b42]">
                  Replay
                </span>
                <p className="text-[19px] font-extrabold leading-snug">
                  {WORDS.map((w, i) => (
                    <span
                      key={w}
                      className={i === activeWord ? 'text-[#ff6b42]' : 'text-white/90'}
                    >
                      {w}{' '}
                    </span>
                  ))}
                </p>
              </div>
            </div>
          )}

          {(preset === 'orange_pop' || preset === 'highlight_note') && (
            <>
              <img
                src="/showcase/before_after_raw.jpg"
                alt="Caption preview"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <div
                className={`absolute inset-x-4 flex flex-wrap justify-center gap-1.5 ${
                  preset === 'highlight_note' ? 'bottom-[34%]' : 'bottom-[16%]'
                }`}
              >
                {WORDS.map((w, i) => {
                  const isActive = i === activeWord;
                  if (preset === 'highlight_note') {
                    return (
                      <span
                        key={w}
                        className={`px-2 py-0.5 rounded-md text-[13px] font-extrabold tracking-tight transition-all duration-200 shadow ${
                          isActive
                            ? 'bg-[#FFE548] text-[#141517] scale-105'
                            : 'bg-white text-[#141517]'
                        }`}
                      >
                        {w.toLowerCase()}
                      </span>
                    );
                  }
                  return (
                    <span
                      key={w}
                      className={`text-[21px] font-black uppercase tracking-tight leading-none transition-all duration-200 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] ${
                        isActive ? 'text-[#ff4f18] scale-110' : 'text-white'
                      }`}
                    >
                      {w}
                    </span>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Right: Structured Details Panel matching KiwaMorphCard Body */}
        <div className="space-y-6 w-full p-2 sm:p-4">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#ff4f18]/12 border border-[#ff4f18]/30 px-3 py-1 lv-mono text-[11px] uppercase tracking-wider text-[#ff4f18]">
              {currentMeta.tag}
            </div>
            <h3 className="text-[28px] font-semibold text-[var(--lv-fg)] tracking-tight">{currentMeta.label}</h3>
            <p className="text-[15px] text-[var(--lv-muted)] leading-relaxed max-w-[42ch]">{currentMeta.desc}</p>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-[var(--lv-border)] pt-5">
            <div>
              <div className="text-[15px] font-semibold text-[var(--lv-fg)]">±20ms</div>
              <div className="text-[11px] text-[var(--lv-muted)] mt-0.5">Audio Lock</div>
            </div>
            <div>
              <div className="text-[15px] font-semibold text-[var(--lv-fg)]">9:16 Safe</div>
              <div className="text-[11px] text-[var(--lv-muted)] mt-0.5">Reels Zone</div>
            </div>
            <div>
              <div className="text-[15px] font-semibold text-[var(--lv-fg)]">30/60fps</div>
              <div className="text-[11px] text-[var(--lv-muted)] mt-0.5">Zero Jitter</div>
            </div>
          </div>

          <p className="text-[12.5px] text-[var(--lv-muted)] leading-relaxed">
            Automatically selected per clip mood by KiwaStudio&apos;s Template Matcher v2 inside the Mac app.
          </p>
        </div>
      </div>
    </section>
  );
};
