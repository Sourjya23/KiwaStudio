import React from 'react';

export interface KiwaMorphStat {
  value: string;
  label: string;
  /** Shown only on the full-bleed resting face. */
  restOnly?: boolean;
}

export interface KiwaMorphScene {
  src: string;
  alt: string;
}

export interface KiwaMorphCardProps {
  title: string;
  subtitle: string;
  synopsis: string;
  stats: KiwaMorphStat[];
  scenes: KiwaMorphScene[];
  ctaLabel?: string;
  onCtaClick?: () => void;
  onSceneClick?: (sceneIndex: number) => void;
  /** Optional subtle caption teaser pill shown inside expanded/resting frame when appropriate. */
  badgeLabel?: string;
  /** Force a face: true = expanded, false = full-bleed. Leave undefined for hover/focus/tap. */
  open?: boolean;
  width?: string;
  height?: string;
  className?: string;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function seg(x: number, a: number, b: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function springStep(x: number, v: number, target: number, omega: number, dt: number) {
  const d = x - target;
  const c = v + omega * d;
  const e = Math.exp(-omega * dt);
  return [target + (d + c * dt) * e, (c - omega * (d + c * dt)) * e];
}

function ringOffset(j: number, s: number, n: number) {
  const k = j + n * Math.round((s - j) / n);
  return k - s;
}

const lead = (p: number, k: number) => 1 - Math.pow(1 - clamp01(p), k);

function inkCut(y: number, h: number, fb: number) {
  const cut = Math.min(Math.max(fb - y, 0), h);
  return [h - cut, cut];
}

type Box = { x: number; y: number; w: number; h: number };
type Geo = {
  frame: [Box, Box];
  title: [Box, Box];
  author: [Box, Box];
  btn: [Box, Box];
  stats: [Box, Box][];
  dividers: Box[];
  synopsis: Box;
};

const R_OUT = 22;
const INSET = 7;
const R_IN = R_OUT - INSET;
const OMEGA = 6;

type Live = {
  frame: HTMLDivElement | null;
  scrim: HTMLDivElement | null;
  ctl: HTMLDivElement | null;
  title: HTMLDivElement | null;
  author: HTMLDivElement | null;
  btn: HTMLButtonElement | null;
  btnShadow: HTMLDivElement | null;
  glass: HTMLSpanElement | null;
  solid: HTMLSpanElement | null;
  labelL: HTMLSpanElement | null;
  labelD: HTMLSpanElement | null;
  syn: HTMLParagraphElement | null;
  slides: (HTMLImageElement | null)[];
  stats: (HTMLDivElement | null)[];
  dividers: (HTMLDivElement | null)[];
};

export const KiwaMorphCard: React.FC<KiwaMorphCardProps> = ({
  title,
  subtitle,
  synopsis,
  stats,
  scenes,
  ctaLabel = 'Watch Clip',
  onCtaClick,
  onSceneClick,
  open,
  width = '100%',
  height = '492px',
  className,
}) => {
  const cardRef = React.useRef<HTMLDivElement>(null);
  const ghostA = React.useRef<HTMLDivElement>(null);
  const ghostB = React.useRef<HTMLDivElement>(null);
  const live = React.useRef<Live>({
    frame: null,
    scrim: null,
    ctl: null,
    title: null,
    author: null,
    btn: null,
    btnShadow: null,
    glass: null,
    solid: null,
    labelL: null,
    labelD: null,
    syn: null,
    slides: [],
    stats: [],
    dividers: [],
  });
  const geo = React.useRef<Geo | null>(null);
  const anim = React.useRef({ m: 0, mv: 0, s: 0, sv: 0, raf: 0, last: 0, reduced: false });
  const target = React.useRef({ m: 0, s: 0 });

  const [hovered, setHovered] = React.useState(false);
  const [focusOpen, setFocusOpen] = React.useState(false);
  const [tapped, setTapped] = React.useState(false);
  const [index, setIndex] = React.useState(0);
  const isOpen = open ?? (hovered || focusOpen || tapped);
  const n = Math.max(scenes.length, 1);
  const shownStats = stats.filter((s) => !s.restOnly);

  const draw = React.useCallback(() => {
    const g = geo.current;
    const L = live.current;
    const card = cardRef.current;
    if (!g || !card) return;
    const { s } = anim.current;
    const m = seg(anim.current.m, 0, 1);
    const mf = lead(m, 1.5);
    const mt = lead(m, 2.4);
    const mb = lead(m, 3);
    const at = (p: [Box, Box], k: number) => ({
      x: lerp(p[0].x, p[1].x, k),
      y: lerp(p[0].y, p[1].y, k),
      w: lerp(p[0].w, p[1].w, k),
      h: lerp(p[0].h, p[1].h, k),
    });
    const place = (el: HTMLElement, b: Box) => {
      el.style.transform = `translate3d(${b.x}px,${b.y}px,0)`;
    };
    const ink = (el: HTMLElement, b: Box, fb: number) => {
      const c = inkCut(b.y, b.h, fb);
      const l = el.children[0] as HTMLElement;
      const d = el.children[1] as HTMLElement;
      if (l) l.style.clipPath = `inset(0 -40px ${c[0]}px -40px)`;
      if (d) d.style.clipPath = `inset(${c[1]}px -40px 0 -40px)`;
    };

    const f = at(g.frame, mf);
    const fb = f.y + f.h;
    if (L.frame) {
      place(L.frame, f);
      L.frame.style.width = `${f.w}px`;
      L.frame.style.height = `${f.h}px`;
      L.frame.style.borderRadius = `${lerp(R_OUT + 1, R_IN, mf)}px`;
    }
    if (L.scrim) L.scrim.style.opacity = String(1 - seg(m, 0, 0.52));
    const ctl = seg(m, 0.88, 1);
    if (L.ctl) {
      L.ctl.style.opacity = String(ctl);
      L.ctl.style.pointerEvents = ctl > 0.6 ? 'auto' : 'none';
    }
    L.slides.forEach((img, j) => {
      if (!img) return;
      const o = ringOffset(j, s, n);
      const near = Math.abs(o) < 0.999;
      img.style.transform = `translate3d(${near ? o * f.w : 2 * f.w}px,0,0)`;
      img.style.visibility = near ? 'visible' : 'hidden';
    });

    const t = at(g.title, mt);
    if (L.title) {
      place(L.title, t);
      L.title.style.width = `${t.w + 1}px`;
      L.title.style.fontSize = `${lerp(19, 23, mt)}px`;
      ink(L.title, t, fb);
    }
    const a = at(g.author, mt);
    if (L.author) {
      place(L.author, a);
      L.author.style.width = `${a.w + 1}px`;
      ink(L.author, a, fb);
    }
    const b = at(g.btn, mb);
    const cut = inkCut(b.y, b.h, fb);
    if (L.btn) {
      place(L.btn, b);
      L.btn.style.width = `${b.w}px`;
      L.btn.style.height = `${b.h}px`;
    }
    if (L.btnShadow) {
      place(L.btnShadow, b);
      L.btnShadow.style.width = `${b.w}px`;
      L.btnShadow.style.height = `${b.h}px`;
      L.btnShadow.style.opacity = String(cut[1] / Math.max(b.h, 1));
    }
    const top = `inset(0 0 ${cut[0]}px 0)`;
    const bottom = `inset(${cut[1]}px 0 0 0)`;
    if (L.glass) L.glass.style.clipPath = top;
    if (L.labelL) L.labelL.style.clipPath = top;
    if (L.solid) L.solid.style.clipPath = bottom;
    if (L.labelD) L.labelD.style.clipPath = bottom;

    g.stats.forEach((p, i) => {
      const el = L.stats[i];
      if (!el) return;
      const r = at(p, m);
      place(el, r);
      el.style.opacity = String(stats[i] && stats[i].restOnly ? 1 - seg(m, 0, 0.25) : 1);
      ink(el, r, fb);
    });
    g.dividers.forEach((d, i) => {
      const el = L.dividers[i];
      if (!el) return;
      place(el, d);
      el.style.height = `${d.h}px`;
      el.style.opacity = String(1 - seg(m, 0, 0.2));
    });
    const syn = seg(m, 0.84, 1);
    if (L.syn) {
      L.syn.style.transform = `translate3d(${g.synopsis.x}px,${g.synopsis.y + (1 - syn) * 8}px,0)`;
      L.syn.style.width = `${g.synopsis.w}px`;
      L.syn.style.opacity = String(syn);
    }
  }, [n, stats]);

  const measure = React.useCallback(() => {
    const card = cardRef.current;
    const A = ghostA.current;
    const B = ghostB.current;
    if (!card || !A || !B) return;
    const cr = card.getBoundingClientRect();
    const r = (el: Element | null): Box => {
      if (!el) return { x: 0, y: 0, w: 0, h: 0 };
      const q = el.getBoundingClientRect();
      return { x: q.left - cr.left, y: q.top - cr.top, w: q.width, h: q.height };
    };
    const q = (root: HTMLElement, sel: string) => root.querySelector(sel);
    const qa = (root: HTMLElement, sel: string) => Array.from(root.querySelectorAll(sel));
    const statsA = qa(A, '.kmc-gs').map(r);
    const statsBEls = qa(B, '.kmc-gs').map(r);
    let bi = 0;
    const pairs: [Box, Box][] = statsA.map((sa, i) => {
      if (stats[i] && stats[i].restOnly) {
        const prev = statsBEls[Math.max(bi - 1, 0)] || sa;
        const prevA = statsA[Math.max(i - 1, 0)];
        return [sa, { x: prev.x + (sa.x - prevA.x), y: prev.y, w: sa.w, h: sa.h }];
      }
      const sb = statsBEls[bi++] || sa;
      return [sa, sb];
    });
    const dividers = qa(A, '.kmc-gdiv').map(r);
    geo.current = {
      frame: [{ x: -1, y: -1, w: cr.width + 2, h: cr.height + 2 }, r(q(B, '.kmc-gframe'))],
      title: [r(q(A, '.kmc-t')), r(q(B, '.kmc-t'))],
      author: [r(q(A, '.kmc-a')), r(q(B, '.kmc-a'))],
      btn: [r(q(A, '.kmc-gbtn')), r(q(B, '.kmc-gbtn'))],
      stats: pairs,
      dividers,
      synopsis: r(q(B, '.kmc-syn')),
    };
    draw();
  }, [draw, stats]);

  const kick = React.useCallback(() => {
    const st = anim.current;
    if (st.raf) return;
    st.last = 0;
    const step = (now: number) => {
      const dt = st.last ? Math.min((now - st.last) / 1000, 1 / 30) : 1 / 60;
      st.last = now;
      const tg = target.current;
      if (st.reduced) {
        st.m = tg.m;
        st.mv = 0;
        st.s = tg.s;
        st.sv = 0;
      } else {
        const mm = springStep(st.m, st.mv, tg.m, OMEGA, dt);
        st.m = mm[0];
        st.mv = mm[1];
        const ss = springStep(st.s, st.sv, tg.s, 7.5, dt);
        st.s = ss[0];
        st.sv = ss[1];
      }
      const settled =
        Math.abs(st.m - tg.m) < 5e-4 &&
        Math.abs(st.mv) < 5e-3 &&
        Math.abs(st.s - tg.s) < 5e-4 &&
        Math.abs(st.sv) < 5e-3;
      if (settled) {
        st.m = tg.m;
        st.mv = 0;
        st.s = tg.s;
        st.sv = 0;
      }
      draw();
      st.raf = settled ? 0 : requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
  }, [draw]);

  React.useEffect(() => {
    target.current.m = isOpen ? 1 : 0;
    kick();
  }, [isOpen, kick]);

  React.useEffect(() => {
    target.current.s = index;
    kick();
  }, [index, kick]);

  React.useLayoutEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMq = () => {
      anim.current.reduced = mq.matches;
    };
    onMq();
    mq.addEventListener('change', onMq);
    if (open) {
      anim.current.m = 1;
      target.current.m = 1;
    }
    measure();
    const ro = new ResizeObserver(() => measure());
    if (cardRef.current) ro.observe(cardRef.current);
    for (const gh of [ghostA.current, ghostB.current]) {
      if (gh) {
        gh.querySelectorAll('.kmc-t,.kmc-a,.kmc-gbtn,.kmc-gs,.kmc-syn,.kmc-gframe').forEach((el) =>
          ro.observe(el)
        );
      }
    }
    let alive = true;
    const onFonts = () => {
      if (alive) measure();
    };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(onFonts);
    if (document.fonts) document.fonts.addEventListener('loadingdone', onFonts);
    const st = anim.current;
    return () => {
      alive = false;
      ro.disconnect();
      if (document.fonts) document.fonts.removeEventListener('loadingdone', onFonts);
      mq.removeEventListener('change', onMq);
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);

  React.useEffect(() => {
    if (!tapped) return;
    const onDown = (e: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [tapped]);

  const go = (d: number) => setIndex((i) => i + d);
  const goTo = (j: number) =>
    setIndex((i) => {
      const cur = ((i % n) + n) % n;
      let d = j - cur;
      if (d > n / 2) d -= n;
      if (d < -n / 2) d += n;
      return i + d;
    });
  const current = ((index % n) + n) % n;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const L = live.current;
  const statBlock = (s: KiwaMorphStat) => (
    <>
      <span className="kmc-sv">{s.value}</span>
      <span className="kmc-sl">{s.label}</span>
    </>
  );

  return (
    <div
      ref={cardRef}
      className={`kmc-card${className ? ` ${className}` : ''}`}
      style={{ width, height }}
      tabIndex={0}
      role="group"
      aria-roledescription="highlight card"
      aria-label={`${title}, ${subtitle}`}
      data-open={isOpen ? 'true' : 'false'}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setHovered(false);
      }}
      onPointerUp={(e) => {
        if (e.pointerType === 'mouse') return;
        if ((e.target as Element).closest('button')) return;
        setTapped((v) => !v);
      }}
      onFocus={(e) => {
        let visible = false;
        try {
          visible = (e.target as Element).matches(':focus-visible');
        } catch {
          visible = true;
        }
        if (visible) setFocusOpen(true);
      }}
      onBlur={(e) => {
        if (!cardRef.current || !cardRef.current.contains(e.relatedTarget as Node)) setFocusOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setFocusOpen(false);
          setTapped(false);
          return;
        }
        if (!isOpen) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          go(1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          go(-1);
        }
      }}
    >
      {/* Ghost faces (measured only) */}
      <div ref={ghostA} className="kmc-ghost kmc-ghost-a" aria-hidden="true">
        <div className="kmc-head">
          <div className="kmc-headtxt">
            <span className="kmc-t" style={{ fontSize: 19 }}>{title}</span>
            <span className="kmc-a">{subtitle}</span>
          </div>
          <span className="kmc-gbtn">{ctaLabel}</span>
        </div>
        <div className="kmc-gstats">
          {stats.map((s, i) => (
            <div key={i} style={{ position: 'relative' }}>
              {i > 0 ? (
                <span className="kmc-gdiv" style={{ position: 'absolute', left: 0, top: 2, bottom: 2, width: 1 }} />
              ) : null}
              <div className="kmc-gstat">
                <span className="kmc-gs">{statBlock(s)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div ref={ghostB} className="kmc-ghost kmc-ghost-b" aria-hidden="true">
        <div className="kmc-gframe" />
        <div className="kmc-body">
          <span className="kmc-t" style={{ fontSize: 23 }}>{title}</span>
          <span className="kmc-a">{subtitle}</span>
          <p className="kmc-syn">{synopsis}</p>
          <div className="kmc-foot">
            <div className="kmc-gstats">
              {shownStats.map((s, i) => (
                <div key={i} className="kmc-gstat">
                  <span className="kmc-gs">{statBlock(s)}</span>
                </div>
              ))}
            </div>
            <span className="kmc-gbtn">{ctaLabel}</span>
          </div>
        </div>
      </div>

      {/* Live morphing layers */}
      <div className="kmc-frame" ref={(el) => { L.frame = el }}>
        {scenes.map((sc, j) => (
          <img
            key={`${sc.src}-${j}`}
            ref={(el) => { L.slides[j] = el; }}
            className="kmc-slide"
            src={sc.src}
            alt={j === current ? sc.alt : ''}
            aria-hidden={j === current ? undefined : true}
            loading="eager"
            decoding="async"
            draggable={false}
            onClick={() => {
              if (onSceneClick && isOpen) onSceneClick(j);
            }}
            style={{
              maxWidth: 'none',
              width: '100%',
              height: '100%',
              objectPosition: j === 0 ? '50% 20%' : '50% 45%',
              cursor: onSceneClick && isOpen ? 'zoom-in' : undefined,
            }}
          />
        ))}
        <div className="kmc-scrim" ref={(el) => { L.scrim = el; }} />
        {scenes.length > 1 && (
          <div className="kmc-ctl" ref={(el) => { L.ctl = el; }} style={{ opacity: 0 }}>
            <button
              type="button"
              className="kmc-arrow"
              style={{ left: 10 }}
              aria-label="Previous scene"
              onClick={() => go(-1)}
              onPointerUp={stop}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 3.5 5.5 8l4.5 4.5" />
              </svg>
            </button>
            <button
              type="button"
              className="kmc-arrow"
              style={{ right: 10 }}
              aria-label="Next scene"
              onClick={() => go(1)}
              onPointerUp={stop}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
            </button>
            <div className="kmc-dots">
              {scenes.map((_, j) => (
                <button
                  key={j}
                  type="button"
                  className="kmc-dot"
                  aria-label={`Show scene ${j + 1} of ${n}`}
                  aria-current={j === current ? 'true' : 'false'}
                  onClick={() => goTo(j)}
                  onPointerUp={stop}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="kmc-live kmc-ink" ref={(el) => { L.title = el; }} style={{ zIndex: 2 }}>
        <span className="kmc-inkl">
          <span className="kmc-t" style={{ fontSize: 'inherit' }}>{title}</span>
        </span>
        <span className="kmc-inkd" aria-hidden="true">
          <span className="kmc-t" style={{ fontSize: 'inherit' }}>{title}</span>
        </span>
      </div>

      <div className="kmc-live kmc-ink" ref={(el) => { L.author = el; }} style={{ zIndex: 2 }}>
        <span className="kmc-inkl">
          <span className="kmc-a" style={{ marginTop: 0 }}>{subtitle}</span>
        </span>
        <span className="kmc-inkd" aria-hidden="true">
          <span className="kmc-a" style={{ marginTop: 0 }}>{subtitle}</span>
        </span>
      </div>

      <p className="kmc-live kmc-syn" ref={(el) => { L.syn = el; }} style={{ margin: 0, opacity: 0, zIndex: 1 }}>
        {synopsis}
      </p>

      {stats.map((s, i) => (
        <div key={i} className="kmc-live kmc-ink" ref={(el) => { L.stats[i] = el; }} style={{ zIndex: 2 }}>
          <span className="kmc-inkl">{statBlock(s)}</span>
          <span className="kmc-inkd" aria-hidden="true">{statBlock(s)}</span>
        </div>
      ))}

      {stats.slice(1).map((_, i) => (
        <div
          key={i}
          className="kmc-live kmc-div"
          ref={(el) => { L.dividers[i] = el; }}
          style={{ width: 1, zIndex: 2 }}
          aria-hidden="true"
        />
      ))}

      <div className="kmc-btnshadow" ref={(el) => { L.btnShadow = el; }} aria-hidden="true" />
      <button
        type="button"
        className="kmc-btn"
        ref={(el) => { L.btn = el; }}
        onClick={() => {
          if (onCtaClick) onCtaClick();
        }}
        onPointerUp={stop}
      >
        <span className="kmc-glass" ref={(el) => { L.glass = el; }} />
        <span className="kmc-solid" ref={(el) => { L.solid = el; }} />
        <span className="kmc-bl kmc-bl-l" ref={(el) => { L.labelL = el; }}>{ctaLabel}</span>
        <span className="kmc-bl kmc-bl-d" ref={(el) => { L.labelD = el; }} aria-hidden="true">{ctaLabel}</span>
      </button>
    </div>
  );
};
