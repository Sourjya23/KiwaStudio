import React, { useState } from 'react';
import { Globe } from 'lucide-react';

const LANGUAGES = [
  {
    code: 'en',
    label: 'English',
    font: 'Anton / Inter',
    coverTop: 'I LOVE',
    coverBottom: 'COMPETITION',
    caption: 'Every breakthrough starts with one honest bet.',
    accent: '#FFD54C',
  },
  {
    code: 'bn',
    label: 'বাংলা',
    font: 'Kohinoor Bangla',
    coverTop: 'জীবনের আসল',
    coverBottom: 'সত্যটা কি?',
    caption: 'সঠিক সময়ে সঠিক ক্লিপটাই আসল রিচ আনে।',
    accent: '#FF866B',
  },
  {
    code: 'hi',
    label: 'हिन्दी',
    font: 'Kohinoor Devanagari',
    coverTop: 'असली सच',
    coverBottom: 'कोई नहीं बताता',
    caption: 'हर बड़ा आइडिया एक छोटे सवाल से शुरू होता है।',
    accent: '#FFE548',
  },
  {
    code: 'es',
    label: 'Español',
    font: 'Anton / Inter',
    coverTop: 'LA VERDAD',
    coverBottom: 'DEL ÉXITO',
    caption: 'Cada gran clip empieza con un momento real.',
    accent: '#FF866B',
  },
  {
    code: 'zh',
    label: '中文',
    font: 'PingFang SC',
    coverTop: '真正的机会',
    coverBottom: '就在眼前',
    caption: '选对那个瞬间，比特效更重要。',
    accent: '#FFD54C',
  },
] as const;

export const MultilingualDemo: React.FC = () => {
  const [selected, setSelected] = useState<string>('bn');
  const current = LANGUAGES.find((l) => l.code === selected) ?? LANGUAGES[0];

  return (
    <section className="py-20 px-4 sm:px-6 max-w-[1040px] mx-auto space-y-10 border-t border-[var(--lv-border)]">
      <div className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--lv-border)] bg-[var(--lv-card)] px-3.5 py-1 text-[12px] font-medium text-[var(--lv-muted)]">
          <Globe className="w-3.5 h-3.5 text-[#ff4f18]" />
          <span>Script-aware captions &amp; Auto Covers</span>
        </div>
        <h2 className="lv-h2">
          <span className="block text-[var(--lv-fg)]">Speak any language.</span>
          <span className="block text-[var(--lv-muted)]">Zero broken fonts.</span>
        </h2>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          {LANGUAGES.map((lang) => {
            const active = lang.code === selected;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => setSelected(lang.code)}
                className={`rounded-full px-4 py-1.5 text-[13px] transition-all cursor-pointer ${
                  active
                    ? 'lv-btn-primary font-semibold'
                    : 'lv-btn-secondary text-[var(--lv-muted)] hover:text-[var(--lv-fg)]'
                }`}
              >
                {lang.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="lv-morph-surface p-3 sm:p-5 flex flex-col md:flex-row items-center gap-8">
        <div className="relative w-[224px] aspect-[9/16] shrink-0 rounded-[15px] overflow-hidden border border-[var(--lv-border)] bg-[var(--lv-bg-2)] shadow-xl">
          <img
            src="/showcase/before_after_raw.jpg"
            alt="Multilingual cover preview"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-x-0 top-0 h-[48%] bg-gradient-to-b from-black/90 via-black/55 to-transparent" />
          <div className="absolute inset-x-3 top-5 text-center leading-tight">
            <div className="text-[20px] font-black text-[#FFF8E9] tracking-tight">
              {current.coverTop}
            </div>
            <div
              className="text-[21px] font-black tracking-tight mt-0.5"
              style={{ color: current.accent }}
            >
              {current.coverBottom}
            </div>
          </div>
          <div className="absolute inset-x-3 bottom-4 rounded-xl bg-black/75 border border-white/15 px-3 py-2 text-center">
            <p className="text-[12px] font-bold text-white leading-snug">{current.caption}</p>
          </div>
        </div>

        <div className="space-y-5 text-center md:text-left p-2 sm:p-4 flex-1">
          <span className="inline-flex items-center rounded-full bg-[#ff4f18]/12 border border-[#ff4f18]/30 px-3 py-1 lv-mono text-[11px] uppercase tracking-wider text-[#ff4f18]">
            {current.label} · {current.font}
          </span>
          <h3 className="text-[24px] sm:text-[28px] font-semibold text-[var(--lv-fg)] leading-tight">
            Captions &amp; covers lock to the speaker&apos;s real language.
          </h3>
          <p className="text-[15px] text-[var(--lv-muted)] leading-relaxed max-w-[44ch] mx-auto md:mx-0">
            Automatic script detection routes Bangla, Hindi, English, CJK, and Arabic to sharp native fonts — so conjuncts stay intact and zero tofu boxes ever appear in exports.
          </p>
          <div className="grid grid-cols-3 gap-4 border-t border-[var(--lv-border)] pt-4 max-w-[420px] mx-auto md:mx-0">
            <div>
              <div className="text-[14.5px] font-semibold text-[var(--lv-fg)]">Speaker Lock</div>
              <div className="text-[11px] text-[var(--lv-muted)]">Ignores dubbed tracks</div>
            </div>
            <div>
              <div className="text-[14.5px] font-semibold text-[var(--lv-fg)]">CoreText</div>
              <div className="text-[11px] text-[var(--lv-muted)]">Crisp conjuncts</div>
            </div>
            <div>
              <div className="text-[14.5px] font-semibold text-[var(--lv-fg)]">10+ Scripts</div>
              <div className="text-[11px] text-[var(--lv-muted)]">Native posters</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
