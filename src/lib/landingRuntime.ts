/**
 * KiwaStudio Landing Page Interactive Runtime
 * Ports all 9 interactive visual modules (hero-gl WebGL eye & breathing sky,
 * custom blend-difference cursor + magnets + label roll + 3D tilt, intro loader & tear,
 * Lenis smooth scroll + persistent smart nav, velocity-boosted logo marquee,
 * SplitText & ScrollTrigger reveals + scrub statement + counters, live micro-interactions,
 * and pointer-reactive night-clouds ASCII decode field) with strict unmount teardown.
 */

export interface LandingFxHooks {
  getTabIndex: () => number;
  selectTab: (idx: number) => void;
  getTabConfig: (idx: number) => { bars: number[]; hi: number; pillLabel: string };
  drawChart: (tabIdx: number, hi: number) => void;
  barX: number[];
  barW: number;
  isNewsletterDone: () => boolean;
}

export interface LandingFxController {
  cleanup: () => void;
  beforeTabSwap: () => void;
  afterTabSwap: () => void;
  notifyMenu: (open: boolean) => void;
  notifySubscribeError: () => void;
  notifySubscribeOk: () => void;
}

declare global {
  interface Window {
    gsap?: any;
    ScrollTrigger?: any;
    SplitText?: any;
    Lenis?: any;
  }
}

let vendorPromise: Promise<boolean> | null = null;

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === '1') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed: ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = () => {
      s.dataset.loaded = '1';
      resolve();
    };
    s.onerror = () => reject(new Error(`Failed: ${src}`));
    document.head.appendChild(s);
  });
}

export function ensureLandingVendorLibs(): Promise<boolean> {
  if (window.gsap && window.ScrollTrigger && window.SplitText && window.Lenis) {
    return Promise.resolve(true);
  }
  if (!vendorPromise) {
    vendorPromise = Promise.all([
      loadScriptOnce('/nelson/vendor/gsap.min.js'),
      loadScriptOnce('/nelson/vendor/ScrollTrigger.min.js'),
      loadScriptOnce('/nelson/vendor/SplitText.min.js'),
      loadScriptOnce('/nelson/vendor/lenis.min.js'),
    ])
      .then(() => true)
      .catch(() => false);
  }
  return vendorPromise;
}

export function bootLandingFx(rootEl: HTMLElement, hooks: LandingFxHooks): LandingFxController {
  const docRoot = document.documentElement;
  docRoot.classList.add('kiwa-landing-on');

  let disposed = false;
  const cleanups: Array<() => void> = [];
  const addCleanup = (fn: () => void) => {
    if (disposed) {
      try {
        fn();
      } catch {}
      return;
    }
    cleanups.push(fn);
  };

  const listen = <T extends EventTarget>(
    target: T | null | undefined,
    type: string,
    fn: EventListenerOrEventListenerObject,
    opts?: AddEventListenerOptions | boolean
  ) => {
    if (!target) return;
    target.addEventListener(type, fn, opts);
    addCleanup(() => target.removeEventListener(type, fn, opts));
  };

  const gsap = window.gsap || null;
  const ScrollTrigger = window.ScrollTrigger || null;
  const SplitText = window.SplitText || null;
  const LenisCtor = window.Lenis || null;

  const mq = (q: string) => window.matchMedia(q);
  const reduce = mq('(prefers-reduced-motion: reduce)').matches;
  const finePointer = mq('(hover: hover) and (pointer: fine)').matches;
  const hasGsap = !!gsap;

  if (hasGsap) {
    const plugins = [ScrollTrigger, SplitText].filter(Boolean);
    if (plugins.length) gsap.registerPlugin(...plugins);
    gsap.defaults({ ease: 'power3.out', duration: 0.9 });
    if (reduce) gsap.globalTimeline.timeScale(1000);
  }

  const ST = reduce ? null : ScrollTrigger;
  if (ST && ST.clearScrollMemory) {
    try {
      if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
      ST.clearScrollMemory('manual');
    } catch {}
  }

  /* ---------------- Scoped Event Bus ---------------- */
  const bus = new Map<string, Set<(data: any) => void>>();
  const emitted = new Map<string, any>();

  const on = (name: string, fn: (data: any) => void) => {
    let set = bus.get(name);
    if (!set) {
      set = new Set();
      bus.set(name, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  };
  const emit = (name: string, data?: any) => {
    if (disposed) return;
    emitted.set(name, data);
    const set = bus.get(name);
    if (set) {
      Array.from(set).forEach((fn) => {
        try {
          fn(data);
        } catch {}
      });
    }
  };
  const once = (name: string, fn: (data: any) => void) => {
    if (emitted.has(name)) {
      fn(emitted.get(name));
      return () => {};
    }
    const off = on(name, (d) => {
      off();
      fn(d);
    });
    return off;
  };

  /* ---------------- Lenis Smooth Scroll ---------------- */
  let lenis: any = null;
  if (!reduce && finePointer && hasGsap && LenisCtor) {
    try {
      lenis = new LenisCtor({
        lerp: 0.095,
        wheelMultiplier: 1,
        smoothWheel: true,
        syncTouch: false,
        autoRaf: false,
      });
      if (ST) lenis.on('scroll', ST.update);
      const lenisTick = (t: number) => lenis?.raf(t * 1000);
      gsap.ticker.add(lenisTick);
      gsap.ticker.lagSmoothing(0);
      docRoot.classList.add('fx-smooth');
      addCleanup(() => {
        gsap.ticker.remove(lenisTick);
        try {
          lenis.destroy();
        } catch {}
        lenis = null;
        docRoot.classList.remove('fx-smooth', 'lenis', 'lenis-smooth', 'lenis-stopped');
      });
    } catch {}
  }

  /* ---------------- Scroll & Pointer State ---------------- */
  const scrollState = { y: window.scrollY, velocity: 0, direction: 1, progress: 0 };
  let maxScroll = -1;
  if (!lenis) {
    const stale = () => {
      maxScroll = -1;
    };
    listen(window, 'resize', stale, { passive: true });
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(stale);
      ro.observe(docRoot);
      addCleanup(() => ro.disconnect());
    }
  }
  const readScroll = (e?: any) => {
    const y = e && typeof e.scroll === 'number' ? e.scroll : window.scrollY;
    let max: number;
    if (e && typeof e.limit === 'number') {
      max = Math.max(1, e.limit);
    } else {
      if (maxScroll < 0) maxScroll = Math.max(1, docRoot.scrollHeight - window.innerHeight);
      max = maxScroll;
    }
    scrollState.velocity = e && typeof e.velocity === 'number' ? e.velocity : y - scrollState.y;
    if (y !== scrollState.y) scrollState.direction = y > scrollState.y ? 1 : -1;
    scrollState.y = y;
    scrollState.progress = Math.min(1, Math.max(0, y / max));
    emit('scroll', scrollState);
  };
  if (lenis) {
    lenis.on('scroll', readScroll);
  } else {
    listen(window, 'scroll', () => readScroll(), { passive: true });
  }

  const pointer = { x: window.innerWidth / 2, y: window.innerHeight / 2, nx: 0, ny: 0, active: false };
  listen(
    window,
    'pointermove',
    ((e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      pointer.nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointer.ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      emit('pointer', pointer);
    }) as EventListener,
    { passive: true }
  );
  listen(document, 'pointerleave', () => {
    pointer.active = false;
    emit('pointer', pointer);
  });

  let locks = 0;
  const lock = () => {
    if (locks++ === 0) {
      if (lenis) lenis.stop();
      else docRoot.style.overflow = 'hidden';
      docRoot.classList.add('is-locked');
    }
  };
  const unlock = () => {
    if (locks > 0 && --locks === 0) {
      if (lenis) lenis.start();
      else docRoot.style.overflow = '';
      docRoot.classList.remove('is-locked');
    }
  };
  addCleanup(() => {
    locks = 0;
    docRoot.style.overflow = '';
    docRoot.classList.remove('is-locked');
  });

  const scrollTo = (target: any, opts: { offset?: number; duration?: number; immediate?: boolean } = {}) => {
    const offset = opts.offset ?? -12;
    if (lenis) {
      return lenis.scrollTo(target, {
        offset,
        duration: opts.duration ?? 1.4,
        easing: (t: number) => 1 - Math.pow(1 - t, 4),
        immediate: !!opts.immediate,
      });
    }
    const el = typeof target === 'string' ? rootEl.querySelector(target) : target;
    const y =
      typeof target === 'number'
        ? target
        : el
          ? el.getBoundingClientRect().top + window.scrollY + offset
          : 0;
    window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
  };

  const isDesktop = () => mq('(min-width: 1100px)').matches;
  const unit = () => {
    const f = rootEl.querySelector('.frame') || docRoot;
    return parseFloat(getComputedStyle(f).getPropertyValue('--u')) || 1;
  };

  const readyPromise = Promise.race([
    document.fonts ? document.fonts.ready : Promise.resolve(),
    new Promise((r) => window.setTimeout(r, 2200)),
  ]);

  const whenVisible = (el: Element | null, onChange: (vis: boolean) => void, rootMargin = '120px') => {
    if (!el) return () => {};
    const io = new IntersectionObserver(([en]) => onChange(en.isIntersecting), { rootMargin });
    io.observe(el);
    addCleanup(() => io.disconnect());
    return () => io.disconnect();
  };

  listen(document, 'visibilitychange', () => emit('visibility', !document.hidden));

  const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = rootEl): T | null =>
    r.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = rootEl): T[] =>
    Array.from(r.querySelectorAll<T>(s));

  const initHash = window.location.hash;
  const initHasHashTarget = !!(
    initHash &&
    initHash.length > 1 &&
    initHash !== '#top' &&
    !initHash.startsWith('#/dashboard') &&
    document.getElementById(decodeURIComponent(initHash.slice(1)))
  );
  let introDone = false;
  let introRunning = !reduce && hasGsap && !initHasHashTarget;

  /* ======================================================================
     1. LIVING WEBGL HERO (Eye tracks pointer, breathing clouds, film grain, intro tear)
     ====================================================================== */
  function initHeroGL() {
    const hero = $<HTMLElement>('.hero');
    if (!hero || reduce || hero.querySelector(':scope > .hero-gl')) return;

    const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    const now = () => performance.now();

    const IMG_W = 2853;
    const IMG_H = 1345;
    const EYE = { x: 1424, y: 572, rx: 80, ry: 31 };
    const GAZE = { x: 7, y: 3.2 };
    const PARALLAX = { cloud: [24, 16], paint: [8, 5], zoom: 0.018 };
    const SCROLL = { cloudZoom: 0.06, paintZoom: 0.035, cloudLift: 64, paintLift: 26 };
    const INTRO = { cloudZoom: 0.1, paintZoom: 0.035 };
    const PLATE_RECT = [1016, 318, 794, 747];
    const BREATH = 5.0;
    const GRAIN = 0.032;
    const IDLE_MS = 4000;
    const dprCap = (cw: number, ch: number) =>
      finePointer ? 1.75 : clamp(Math.sqrt(9e5 / Math.max(1, cw * ch)), 1.25, 2);

    const ATTRS: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    };
    let isGL2 = false;
    const makeCanvas = () => {
      const c = document.createElement('canvas');
      c.className = 'hero-gl';
      c.setAttribute('aria-hidden', 'true');
      c.width = 1;
      c.height = 1;
      return c;
    };
    const getGL = (c: HTMLCanvasElement, attrs: WebGLContextAttributes): WebGLRenderingContext | null => {
      let g: any = null;
      try {
        g = c.getContext('webgl2', attrs);
        isGL2 = !!g;
        if (!g) g = c.getContext('webgl', attrs) || c.getContext('experimental-webgl', attrs);
      } catch {
        g = null;
      }
      return g;
    };
    const rendererName = (g: WebGLRenderingContext) => {
      try {
        let r = String(g.getParameter(g.RENDERER) || '');
        if (/^webkit webgl$/i.test(r)) {
          const ext = g.getExtension('WEBGL_debug_renderer_info');
          if (ext) r = String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL) || r);
        }
        return r;
      } catch {
        return '';
      }
    };

    let canvas = makeCanvas();
    let gl = getGL(canvas, ATTRS);
    if (!gl) return;

    const soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName(gl));
    if (soft) {
      try {
        const x = gl.getExtension('WEBGL_lose_context');
        if (x) x.loseContext();
      } catch {}
      canvas = makeCanvas();
      gl = getGL(canvas, { ...ATTRS, preserveDrawingBuffer: true });
      if (!gl) return;
    }

    hero.insertBefore(canvas, hero.firstChild);
    addCleanup(() => {
      try {
        canvas.remove();
      } catch {}
    });

    let lite = soft;

    const VERT = `
attribute vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

    const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uPhoto;
uniform sampler2D uPlate;
uniform vec4  uPlateR;
uniform sampler2D uAux;
uniform vec2  uDev;
uniform vec2  uCss;
uniform vec3  uCover;
uniform vec2  uImg;
uniform vec3  uCloudX;
uniform vec3  uPaintX;
uniform vec2  uGaze;
uniform vec4  uEye;
uniform vec4  uHole;
uniform float uTime;
uniform float uBreath;
uniform vec2  uSeed;
uniform float uGrain;
uniform float uReveal;
uniform float uBias;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 hash33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0; }
float gnoise(vec3 p){
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash33(i), f);
  float b = dot(hash33(i + vec3(1.,0.,0.)), f - vec3(1.,0.,0.));
  float c = dot(hash33(i + vec3(0.,1.,0.)), f - vec3(0.,1.,0.));
  float d = dot(hash33(i + vec3(1.,1.,0.)), f - vec3(1.,1.,0.));
  float e = dot(hash33(i + vec3(0.,0.,1.)), f - vec3(0.,0.,1.));
  float g = dot(hash33(i + vec3(1.,0.,1.)), f - vec3(1.,0.,1.));
  float h = dot(hash33(i + vec3(0.,1.,1.)), f - vec3(0.,1.,1.));
  float k = dot(hash33(i + vec3(1.,1.,1.)), f - vec3(1.,1.,1.));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.,0.)), f.x), mix(hash12(i + vec2(0.,1.)), hash12(i + vec2(1.,1.)), f.x), f.y);
}
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.07 + vec2(17.13, 9.71); a *= 0.5; } return s / 0.9375; }
vec2 breath(vec2 p){
  vec3 q = vec3(p / 560.0, uTime * 0.11);
  vec2 d = vec2(gnoise(q), gnoise(q + vec3(17.3, -9.1, 4.7)));
  q = vec3(p / 250.0, uTime * 0.17) + vec3(-5.2, 3.7, 11.1);
  d += 0.45 * vec2(gnoise(q), gnoise(q + vec3(8.4, 12.9, -6.3)));
  return d;
}
void main(){
  vec2 q = vec2(gl_FragCoord.x, uDev.y - gl_FragCoord.y) * (uCss / uDev);
  vec2 p = (q - uCover.xy) * uCover.z;
  vec2 pP = p * uPaintX.x + uPaintX.yz;
  vec4 aux = texture2D(uAux, pP / uImg);
  float D = aux.g;
  vec2 pC = p * uCloudX.x + uCloudX.yz;
  if (uBreath > 0.0) {
    float edge = smoothstep(0.0, 64.0, min(min(p.x, uImg.x - p.x), min(p.y, uImg.y - p.y)));
    pC += breath(p) * (uBreath * (1.0 - D) * edge);
  }
  pC = mix(pC, pP, D);
  vec2 uvC = pC / uImg;
  vec2 e = (pP - uEye.xy) / uEye.zw;
  float wEye = 1.0 - smoothstep(0.42, 0.97, length(e));
  vec2 uvE = (pP - uGaze * wEye) / uImg;
  vec3 sky = texture2D(uPhoto, uvC, uBias).rgb;
  vec3 art = texture2D(uPhoto, uvE, uBias).rgb;
  float m = aux.r;
  vec3 col;
  if (uReveal >= 1.0) {
    col = mix(sky, art, m);
  } else {
    vec3 plate = texture2D(uPlate, (pC - uPlateR.xy) / uPlateR.zw, uBias).rgb;
    float d = length((pP - uHole.xy) / uHole.zw);
    float jag = vnoise(pP / 9.0);
    float dd = d + 0.32 * (fbm(pP / 68.0) - 0.5) + 0.05 * (jag - 0.5);
    float aa = 0.0045 * uCover.z * uCss.x / uDev.x;
    float thr = mix(-0.22, 1.45, uReveal);
    float open = 1.0 - smoothstep(thr - aa, thr + aa, dd);
    vec3 cloud = mix(sky, plate, aux.b * (1.0 - open));
    col = mix(cloud, art, m * open);
    float fade = 1.0 - smoothstep(0.82, 1.0, uReveal);
    float shade = open * smoothstep(thr - 0.11, thr, dd);
    col *= 1.0 - 0.26 * shade * shade * m * fade;
    float w = 0.012 + 0.02 * jag;
    float rim = (1.0 - open) * (1.0 - smoothstep(thr + w - aa, thr + w + aa, dd));
    float fib = vnoise(pP / 2.2);
    col = mix(col, vec3(0.948, 0.952, 0.962) * (0.92 + 0.08 * fib), rim * aux.b * fade * (0.78 + 0.22 * fib));
  }
  if (uGrain > 0.0) {
    float g = hash12(gl_FragCoord.xy + uSeed) + hash12(gl_FragCoord.xy * 1.37 + uSeed.yx + 47.0) - 1.0;
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col += g * uGrain * (0.3 + 2.8 * l * (1.0 - l));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

    const S = {
      px: 0,
      py: 0,
      pz: 0,
      ax: IMG_W / 2,
      ay: IMG_H / 2,
      gx: 0,
      gy: 0,
      motion: 0,
      sp: 0,
      iz: 0,
      gtx: 0,
      gty: 0,
      reveal: 1,
    };
    let live = false;
    let lost = false;
    let dead = false;
    let visible = true;
    let running = false;
    let dirty = true;
    let introStarted = false;
    let ptrOut = false;
    let prog: WebGLProgram | null = null;
    let blank: WebGLTexture | null = null;
    const U: Record<string, WebGLUniformLocation | null> = {};
    const tex: { photo: WebGLTexture | null; plate: WebGLTexture | null; aux: WebGLTexture | null } = {
      photo: null,
      plate: null,
      aux: null,
    };
    const images: { photo: HTMLImageElement | null; plate: HTMLImageElement | null; mask: HTMLImageElement | null } = {
      photo: null,
      plate: null,
      mask: null,
    };
    let aux: { data: Uint8Array; w: number; h: number; hole: number[] } | null = null;
    const size = { dw: 1, dh: 1, cw: 1, ch: 1, bx: 0.5, by: 0.5 };
    const texSize = { w: IMG_W, h: IMG_H };
    let rect = { left: 0, top: 0, w: 1, h: 1 };
    let lastT = now();
    let lastSeed = -1;
    let lastScroll = -1;
    let lastMove = -1e9;
    const t0 = now();
    const sacc = { next: now() + rand(3500, 5500), away: false };
    let needReveal = false;
    let sawProgress = false;
    let revealTween: any = null;
    let liveAt = 0;
    let slowFor = 0;
    let lastDraw = 0;
    let blanked = false;
    const drawnG = { x: 0, y: 0 };

    const compile = (type: number, src: string) => {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, src);
      gl!.compileShader(s);
      if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS) && !gl!.isContextLost()) {
        throw new Error(gl!.getShaderInfoLog(s) || 'shader compile failed');
      }
      return s;
    };

    const setupGL = () => {
      const g = gl!;
      const vs = compile(g.VERTEX_SHADER, VERT);
      const fs = compile(g.FRAGMENT_SHADER, FRAG);
      prog = g.createProgram()!;
      g.attachShader(prog, vs);
      g.attachShader(prog, fs);
      g.bindAttribLocation(prog, 0, 'aPos');
      g.linkProgram(prog);
      if (!g.getProgramParameter(prog, g.LINK_STATUS) && !g.isContextLost()) {
        throw new Error(g.getProgramInfoLog(prog) || 'link failed');
      }
      g.deleteShader(vs);
      g.deleteShader(fs);
      g.useProgram(prog);
      const buf = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
      g.enableVertexAttribArray(0);
      g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
      [
        'uPhoto',
        'uPlate',
        'uAux',
        'uDev',
        'uCss',
        'uCover',
        'uImg',
        'uCloudX',
        'uPaintX',
        'uGaze',
        'uEye',
        'uHole',
        'uTime',
        'uBreath',
        'uSeed',
        'uGrain',
        'uReveal',
        'uBias',
        'uPlateR',
      ].forEach((n) => {
        U[n] = g.getUniformLocation(prog!, n);
      });
      g.uniform1i(U.uPhoto, 0);
      g.uniform1i(U.uPlate, 1);
      g.uniform1i(U.uAux, 2);
      g.uniform2f(U.uImg, IMG_W, IMG_H);
      g.uniform4f(U.uEye, EYE.x, EYE.y, EYE.rx, EYE.ry);
      g.uniform4f(U.uPlateR, PLATE_RECT[0], PLATE_RECT[1], PLATE_RECT[2], PLATE_RECT[3]);
      g.disable(g.DEPTH_TEST);
      g.disable(g.BLEND);
      g.disable(g.DITHER);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
      tex.photo = null;
      tex.plate = null;
      tex.aux = null;
      blank = g.createTexture();
      g.activeTexture(g.TEXTURE1);
      g.bindTexture(g.TEXTURE_2D, blank);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGB, 1, 1, 0, g.RGB, g.UNSIGNED_BYTE, new Uint8Array([255, 255, 255]));
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    };

    const isPOT = (n: number) => (n & (n - 1)) === 0;
    const nextPOT = (n: number) => {
      let p = 1;
      while (p < n) p <<= 1;
      return p;
    };

    const uploadImage = (unitIdx: number, img: HTMLImageElement | ImageBitmap) => {
      const g = gl!;
      const t = g.createTexture()!;
      g.activeTexture(g.TEXTURE0 + unitIdx);
      g.bindTexture(g.TEXTURE_2D, t);
      let src: any = img;
      const w = (img as HTMLImageElement).naturalWidth || img.width;
      const h = (img as HTMLImageElement).naturalHeight || img.height;
      if (!isGL2 && !(isPOT(w) && isPOT(h))) {
        const max = g.getParameter(g.MAX_TEXTURE_SIZE) || 2048;
        const c = document.createElement('canvas');
        c.width = Math.min(max, nextPOT(w));
        c.height = Math.min(max, nextPOT(h));
        const x = c.getContext('2d')!;
        x.imageSmoothingQuality = 'high';
        x.drawImage(img as CanvasImageSource, 0, 0, c.width, c.height);
        src = c;
      }
      g.texImage2D(g.TEXTURE_2D, 0, g.RGB, g.RGB, g.UNSIGNED_BYTE, src);
      g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      if (unitIdx === 0) {
        texSize.w = src.width || w;
        texSize.h = src.height || h;
      }
      return t;
    };

    const uploadAux = () => {
      const g = gl!;
      const t = g.createTexture()!;
      g.activeTexture(g.TEXTURE2);
      g.bindTexture(g.TEXTURE_2D, t);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, aux!.w, aux!.h, 0, g.RGBA, g.UNSIGNED_BYTE, aux!.data);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.uniform4f(U.uHole, aux!.hole[0], aux!.hole[1], aux!.hole[2], aux!.hole[3]);
      return t;
    };

    const dropPlate = () => {
      if (tex.plate && gl && !gl.isContextLost()) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, blank);
        gl.deleteTexture(tex.plate);
      }
      tex.plate = null;
      images.plate = null;
    };

    const buildAux = (mask: HTMLImageElement) => {
      const w = 713;
      const h = 336;
      const N = w * h;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true })!;
      x.imageSmoothingQuality = 'high';
      x.drawImage(mask, 0, 0, w, h);
      const src = x.getImageData(0, 0, w, h).data;
      const dist = new Float32Array(N);
      const INF = 1e9;
      let sx = 0,
        sy = 0,
        sn = 0;
      for (let i = 0; i < N; i++) {
        const v = src[i * 4];
        if (v > 2) {
          dist[i] = 0;
          sx += i % w;
          sy += (i / w) | 0;
          sn++;
        } else {
          dist[i] = INF;
        }
      }
      for (let y = 0; y < h; y++)
        for (let xx = 0; xx < w; xx++) {
          const i = y * w + xx;
          let d = dist[i];
          if (!d) continue;
          if (xx > 0) d = Math.min(d, dist[i - 1] + 3);
          if (y > 0) {
            d = Math.min(d, dist[i - w] + 3);
            if (xx > 0) d = Math.min(d, dist[i - w - 1] + 4);
            if (xx < w - 1) d = Math.min(d, dist[i - w + 1] + 4);
          }
          dist[i] = d;
        }
      for (let y = h - 1; y >= 0; y--)
        for (let xx = w - 1; xx >= 0; xx--) {
          const i = y * w + xx;
          let d = dist[i];
          if (!d) continue;
          if (xx < w - 1) d = Math.min(d, dist[i + 1] + 3);
          if (y < h - 1) {
            d = Math.min(d, dist[i + w] + 3);
            if (xx < w - 1) d = Math.min(d, dist[i + w + 1] + 4);
            if (xx > 0) d = Math.min(d, dist[i + w - 1] + 4);
          }
          dist[i] = d;
        }
      const R0 = 1.5,
        R = 26;
      const data = new Uint8Array(N * 4);
      let minX = w,
        maxX = 0,
        minY = h,
        maxY = 0;
      for (let i = 0; i < N; i++) {
        const d = dist[i] / 3;
        let k = 1;
        if (d > R0) {
          const t = Math.min(1, (d - R0) / R);
          k = 1 - t * t * t * (t * (t * 6 - 15) + 10);
        }
        data[i * 4] = src[i * 4];
        data[i * 4 + 1] = Math.round(k * 255);
        const cvr = d <= 3 ? 1 : d >= 7 ? 0 : 1 - Math.pow((d - 3) / 4, 2) * (3 - 2 * ((d - 3) / 4));
        data[i * 4 + 2] = Math.round(cvr * 255);
        data[i * 4 + 3] = 255;
        if (src[i * 4] > 2) {
          const pxx = i % w;
          const pyy = (i / w) | 0;
          if (pxx < minX) minX = pxx;
          if (pxx > maxX) maxX = pxx;
          if (pyy < minY) minY = pyy;
          if (pyy > maxY) maxY = pyy;
        }
      }
      const k = IMG_W / w;
      const cx = sn ? (sx / sn + 0.5) * k : IMG_W / 2;
      const cy = sn ? (sy / sn + 0.5) * (IMG_H / h) : IMG_H / 2;
      const ox = (cx + EYE.x) / 2;
      const oy = (cy + EYE.y) / 2;
      const rx = Math.max(ox - minX * k, (maxX + 1) * k - ox, 40);
      const ry = Math.max(oy - minY * (IMG_H / h), (maxY + 1) * (IMG_H / h) - oy, 40);
      aux = { data, w, h, hole: [ox, oy, rx, ry] };
    };

    const parsePos = (v: string, fb: number) => {
      if (!v) return fb;
      const s = v.trim();
      if (s.endsWith('%')) return parseFloat(s) / 100;
      if (s === 'left' || s === 'top') return 0;
      if (s === 'right' || s === 'bottom') return 1;
      if (s === 'center') return 0.5;
      return fb;
    };

    const readBackground = () => {
      const cs = getComputedStyle(hero);
      const pos = (cs.backgroundPosition || '50% 50%').split(',')[0].trim().split(/\s+/);
      size.bx = parsePos(pos[0], 0.5);
      size.by = parsePos(pos[1] || pos[0], 0.5);
    };

    const measureRect = () => {
      let el: HTMLElement | null = hero;
      let top = 0,
        left = 0;
      while (el) {
        top += el.offsetTop;
        left += el.offsetLeft;
        el = el.offsetParent as HTMLElement | null;
      }
      rect = { left, top, w: hero.offsetWidth || 1, h: hero.offsetHeight || 1 };
    };

    const resize = (entry: ResizeObserverEntry | null) => {
      if (dead || disposed) return;
      const dpr = window.devicePixelRatio || 1;
      const cs = getComputedStyle(canvas);
      const cw = parseFloat(cs.width) || (entry ? entry.contentRect.width : canvas.clientWidth);
      const ch = parseFloat(cs.height) || (entry ? entry.contentRect.height : canvas.clientHeight);
      let dw = 0,
        dh = 0;
      const cap = dprCap(cw, ch);
      if (dpr <= cap + 1e-3) {
        const hs = getComputedStyle(hero);
        const m = /^matrix\(([^)]+)\)$/.exec(hs.transform);
        const v = m ? m[1].split(',').map(parseFloat) : null;
        const plain =
          [hs.scale, hs.translate, hs.rotate].every((p) => !p || p === 'none') &&
          (hs.transform === 'none' || (v && v.length === 6 && !v[1] && !v[2] && v[0] > 0 && v[3] > 0));
        if (plain) {
          const r = hero.getBoundingClientRect();
          let x = r.left + window.scrollX,
            y = r.top + window.scrollY,
            w = r.width,
            h = r.height;
          if (v) {
            const o = (hs.transformOrigin || '').split(' ').map(parseFloat);
            const ox = o[0] || 0,
              oy = o[1] || 0;
            x -= ox * (1 - v[0]) + v[4];
            y -= oy * (1 - v[3]) + v[5];
            w /= v[0];
            h /= v[3];
          }
          dw = Math.round((x + w) * dpr) - Math.round(x * dpr);
          dh = Math.round((y + h) * dpr) - Math.round(y * dpr);
        }
      }
      if (!dw || !dh) {
        const k = Math.min(dpr, cap);
        dw = Math.round(cw * k);
        dh = Math.round(ch * k);
      }
      if (!cw || !ch || !dw || !dh) return;
      const bx = size.bx,
        by = size.by;
      readBackground();
      measureRect();
      const realloc = canvas.width !== dw || canvas.height !== dh;
      const changed =
        realloc ||
        cw !== size.cw ||
        ch !== size.ch ||
        dw !== size.dw ||
        dh !== size.dh ||
        bx !== size.bx ||
        by !== size.by;
      size.cw = cw;
      size.ch = ch;
      if (realloc) {
        canvas.width = dw;
        canvas.height = dh;
      }
      size.dw = dw;
      size.dh = dh;
      if (!changed) return;
      dirty = true;
      if (!live) return;
      if (running) {
        if (realloc) draw(now());
      } else if (!blanked) {
        blanked = true;
        canvas.classList.remove('is-live');
      }
    };

    const cover = () => {
      const s = Math.max(size.cw / IMG_W, size.ch / IMG_H);
      const w = IMG_W * s,
        h = IMG_H * s;
      return { s, ox: (size.cw - w) * size.bx, oy: (size.ch - h) * size.by };
    };
    const ident = () => ({ s: 1, x: 0, y: 0 });
    const zoomAbout = (L: { s: number; x: number; y: number }, z: number, ax: number, ay: number) => {
      L.s /= z;
      L.x = ax + (L.x - ax) / z;
      L.y = ay + (L.y - ay) / z;
      return L;
    };
    const shift = (L: { s: number; x: number; y: number }, ox: number, oy: number) => {
      L.x -= ox;
      L.y -= oy;
      return L;
    };
    const scrollDepth = () => (soft ? 0 : clamp(scrollState.y / Math.max(1, rect.top + rect.h), 0, 1));
    const introZoom = () => Math.pow(1 - clamp(S.reveal, 0, 1), 3);

    const update = (t: number, dt: number, sp: number) => {
      const ease = (k: number) => 1 - Math.pow(1 - k, dt * 60);
      const cv = cover();
      const heroTop = rect.top - scrollState.y;
      const ptrOn = finePointer && pointer.active && !ptrOut;

      let tx = 0,
        ty = 0,
        tz = 0,
        ax = S.ax,
        ay = S.ay;
      if (ptrOn && !soft) {
        const lx = pointer.x - rect.left,
          ly = pointer.y - heroTop;
        tx = clamp((lx / rect.w) * 2 - 1, -1, 1);
        ty = clamp((ly / rect.h) * 2 - 1, -1, 1);
        tz = Math.max(Math.abs(tx), Math.abs(ty));
        ax = ((clamp(lx, 0, rect.w) / rect.w) * size.cw - cv.ox) / cv.s;
        ay = ((clamp(ly, 0, rect.h) / rect.h) * size.ch - cv.oy) / cv.s;
      }

      const following = ptrOn && t - lastMove < IDLE_MS;
      const ey = heroTop + (EYE.y * cv.s + cv.oy) * (rect.h / size.ch),
        eyeR = EYE.ry * cv.s * 2;
      let kg = 0;
      if (ey < -eyeR || ey > window.innerHeight + eyeR) {
        kg = 0;
      } else if (following) {
        const ex = rect.left + (EYE.x * cv.s + cv.ox) * (rect.w / size.cw);
        const vx = pointer.x - ex,
          vy = pointer.y - ey,
          R = 170 * (size.cw / 1426);
        const inv = 1 / Math.sqrt(vx * vx + vy * vy + R * R);
        S.gtx = vx * inv;
        S.gty = vy * inv;
        sacc.away = true;
        sacc.next = t + 1200;
        kg = 0.14;
      } else {
        if (t > sacc.next) {
          if (sacc.away || (lite && !soft)) {
            S.gtx = 0;
            S.gty = 0;
            sacc.away = false;
            sacc.next = t + rand(2600, 6000);
          } else {
            const a =
              Math.random() < 0.75
                ? (Math.random() < 0.5 ? 0 : Math.PI) + rand(-0.55, 0.55)
                : rand(0, Math.PI * 2);
            const r = rand(0.35, 0.85);
            S.gtx = Math.cos(a) * r;
            S.gty = Math.sin(a) * r * 0.8;
            sacc.away = true;
            sacc.next = t + rand(700, 1700);
          }
        }
        kg = sacc.away ? 0.2 : 0.045;
      }

      const kp = ease(0.07),
        kgE = kg ? ease(kg) : 0;
      const prevArr = [S.px, S.py, S.pz, S.ax * 1e-3, S.ay * 1e-3, S.motion];
      const ox = S.px,
        oy = S.py,
        oz = S.pz;
      S.px += (tx - S.px) * kp;
      S.py += (ty - S.py) * kp;
      S.pz += (tz - S.pz) * kp;
      if (ptrOn) {
        S.ax += (ax - S.ax) * kp;
        S.ay += (ay - S.ay) * kp;
      }
      S.gx += (S.gtx - S.gx) * kgE;
      S.gy += (S.gty - S.gy) * kgE;

      const iz = introZoom();
      const slide =
        (Math.abs(S.px - ox) * PARALLAX.cloud[0] +
          Math.abs(S.py - oy) * PARALLAX.cloud[1] +
          Math.abs(S.pz - oz) * 20 +
          Math.abs(sp - S.sp) * 110 +
          Math.abs(iz - S.iz) * 70) /
        (dt * 60);
      S.sp = sp;
      S.iz = iz;
      const mt = clamp((slide - 0.08) / 0.5, 0, 1);
      S.motion += (mt - S.motion) * ease(mt > S.motion ? 0.25 : 0.035);
      if (S.motion < 1e-3 && mt === 0) S.motion = 0;

      const snap = (k: 'px' | 'py' | 'pz' | 'gx' | 'gy', v: number) => {
        if (Math.abs(S[k] - v) < 1e-4) S[k] = v;
      };
      snap('px', tx);
      snap('py', ty);
      snap('pz', tz);
      snap('gx', S.gtx);
      snap('gy', S.gty);

      const nextArr = [S.px, S.py, S.pz, S.ax * 1e-3, S.ay * 1e-3, S.motion];
      for (let i = 0; i < nextArr.length; i++) if (Math.abs(nextArr[i] - prevArr[i]) > 1e-5) return true;
      const gd =
        Math.max(Math.abs(S.gx - drawnG.x) * GAZE.x, Math.abs(S.gy - drawnG.y) * GAZE.y) *
        cv.s *
        (size.dw / size.cw);
      return gd >= 0.05 || (gd > 0 && S.gx === S.gtx && S.gy === S.gty);
    };

    const draw = (t: number, eyeOnly = false) => {
      if (!prog || lost || !gl || disposed) return;
      const g = gl;
      const cv = cover();
      const cx = (size.cw / 2 - cv.ox) / cv.s;
      const cy = (size.ch / 2 - cv.oy) / cv.s;
      const top = -cv.oy / cv.s;
      const sp = scrollDepth();
      const pr = clamp(S.reveal, 0, 1);
      const tl = pr < 0.5 ? Math.sqrt(pr / 2) : 1 - Math.sqrt((1 - pr) / 2);
      const rv = S.reveal >= 1 ? 1 : 1 - Math.pow(1 - clamp((tl - 0.1) / 0.88, 0, 1), 1.4);
      const intro = introZoom();
      const hole = aux ? aux.hole : [cx, cy];

      const C = ident();
      zoomAbout(C, 1 + PARALLAX.zoom * S.pz, S.ax, S.ay);
      shift(C, S.px * PARALLAX.cloud[0], S.py * PARALLAX.cloud[1]);
      zoomAbout(C, 1 + SCROLL.cloudZoom * sp, cx, top);
      shift(C, 0, -SCROLL.cloudLift * sp);
      zoomAbout(C, 1 + INTRO.cloudZoom * intro, cx, cy);

      const Pt = ident();
      shift(Pt, S.px * PARALLAX.paint[0], S.py * PARALLAX.paint[1]);
      zoomAbout(Pt, 1 + SCROLL.paintZoom * sp, cx, top);
      shift(Pt, 0, -SCROLL.paintLift * sp);
      zoomAbout(Pt, 1 + INTRO.paintZoom * intro, hole[0], hole[1]);

      const tgtW = Math.ceil(IMG_W * cv.s * (size.dw / size.cw));
      const tgtH = Math.ceil(IMG_H * cv.s * (size.dh / size.ch));
      let L = 0;
      while (
        L < 12 &&
        Math.floor(texSize.w / Math.pow(2, L + 1)) >= tgtW &&
        Math.floor(texSize.h / Math.pow(2, L + 1)) >= tgtH
      )
        L++;
      const lod0 = Math.log2(Math.max(texSize.w / Math.max(1, IMG_W * cv.s * (size.dw / size.cw)), 1e-3));
      const restBias = Math.min(0, L - lod0 - 0.005);
      const bias = restBias * (1 - S.motion);

      const seed = Math.floor(t / (1000 / 24));
      g.viewport(0, 0, size.dw, size.dh);
      g.uniform1f(U.uBias, bias);
      g.uniform2f(U.uDev, size.dw, size.dh);
      g.uniform2f(U.uCss, size.cw, size.ch);
      g.uniform3f(U.uCover, cv.ox, cv.oy, 1 / cv.s);
      g.uniform3f(U.uCloudX, C.s, C.x, C.y);
      g.uniform3f(U.uPaintX, Pt.s, Pt.x, Pt.y);
      g.uniform2f(U.uGaze, S.gx * GAZE.x, S.gy * GAZE.y);
      const ambient = !lite;
      g.uniform1f(U.uTime, ambient ? (t - t0) / 1000 : 0);
      g.uniform1f(U.uBreath, ambient ? BREATH : 0);
      g.uniform2f(U.uSeed, ((seed * 0.6180339887) % 1) * 517, ((seed * 0.7548776662) % 1) * 331);
      g.uniform1f(U.uGrain, ambient ? GRAIN : 0);
      g.uniform1f(U.uReveal, tex.plate && rv < 1 ? rv : 1);
      drawnG.x = S.gx;
      drawnG.y = S.gy;

      if (eyeOnly) {
        const kx = size.dw / size.cw,
          ky = size.dh / size.ch;
        const dx = (i: number) => (((i - Pt.x) / Pt.s) * cv.s + cv.ox) * kx;
        const dy = (i: number) => (((i - Pt.y) / Pt.s) * cv.s + cv.oy) * ky;
        const x0 = Math.max(0, Math.floor(dx(EYE.x - EYE.rx)) - 2);
        const x1 = Math.min(size.dw, Math.ceil(dx(EYE.x + EYE.rx)) + 2);
        const y0 = Math.max(0, Math.floor(dy(EYE.y - EYE.ry)) - 2);
        const y1 = Math.min(size.dh, Math.ceil(dy(EYE.y + EYE.ry)) + 2);
        if (x1 <= x0 || y1 <= y0) return;
        g.enable(g.SCISSOR_TEST);
        g.scissor(x0, size.dh - y1, x1 - x0, y1 - y0);
        g.drawArrays(g.TRIANGLES, 0, 3);
        g.disable(g.SCISSOR_TEST);
        return;
      }

      g.drawArrays(g.TRIANGLES, 0, 3);
      lastScroll = sp;
      lastSeed = seed;
      dirty = false;
      if (blanked && live) {
        blanked = false;
        canvas.classList.add('is-live');
      }
    };

    const tick = () => {
      if (disposed || dead) return;
      const t = now();
      const dt = clamp((t - lastT) / 1000, 0.001, 0.1);
      lastT = t;
      const sp = scrollDepth();
      const moving = update(t, dt, sp);
      if (soft) {
        if (dirty) draw(t);
        else if (moving) draw(t, true);
        return;
      }
      const seed = Math.floor(t / (1000 / 24));
      const ambient = !lite;
      if (ambient && t - liveAt > 2500 && S.reveal >= 1) {
        slowFor = dt > 1 / 28 ? slowFor + dt : Math.max(0, slowFor - dt * 0.5);
        if (slowFor > 1.5) {
          lite = true;
          dirty = true;
        }
      }
      if (!moving && !dirty && sp === lastScroll && (!ambient || seed === lastSeed)) return;
      if (lite && t - lastDraw < 60) {
        dirty = true;
        return;
      }
      lastDraw = t;
      draw(t);
    };

    const ticker = gsap && gsap.ticker;
    let rafId = 0;
    const rafLoop = () => {
      if (disposed || dead) return;
      rafId = requestAnimationFrame(rafLoop);
      tick();
    };
    const sync = () => {
      const should = !disposed && live && !lost && visible && !document.hidden;
      if (should === running) return;
      running = should;
      if (should) {
        lastT = now();
        if (ticker) ticker.add(tick);
        else rafId = requestAnimationFrame(rafLoop);
      } else {
        if (ticker) ticker.remove(tick);
        else cancelAnimationFrame(rafId);
      }
    };

    addCleanup(() => {
      dead = true;
      live = false;
      running = false;
      if (ticker) ticker.remove(tick);
      if (rafId) cancelAnimationFrame(rafId);
      if (revealTween) revealTween.kill();
    });

    const finishReveal = (animate: boolean) => {
      if (S.reveal >= 1) {
        if (tex.plate) dropPlate();
        return;
      }
      if (revealTween) revealTween.kill();
      if (animate && live && gsap) {
        revealTween = gsap.to(S, {
          reveal: 1,
          duration: 0.9,
          ease: 'power2.out',
          overwrite: true,
          onUpdate: () => {
            dirty = true;
          },
          onComplete: () => {
            revealTween = null;
            dirty = true;
            dropPlate();
          },
        });
      } else {
        S.reveal = 1;
        dirty = true;
        dropPlate();
      }
    };

    const decideIntro = () => {
      once('intro:start', () => {
        introStarted = true;
      });
      needReveal = !soft && introRunning && !introDone;
      if (!needReveal) {
        S.reveal = 1;
        return;
      }
      S.reveal = 0;
      let safety = window.setTimeout(() => finishReveal(true), 9000);
      addCleanup(() => clearTimeout(safety));
      on('intro:hero', (d: any) => {
        clearTimeout(safety);
        safety = window.setTimeout(() => finishReveal(true), 3000);
        const p = clamp(+(d && d.progress) || 0, 0, 1);
        if (!live) {
          if (p > 0) sawProgress = true;
          return;
        }
        if (revealTween || S.reveal >= 1) return;
        S.reveal = p;
        dirty = true;
        if (p >= 1) finishReveal(false);
      });
      once('intro:done', () => {
        clearTimeout(safety);
        finishReveal(true);
      });
    };

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement>((res, rej) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => res(img));
        img.onerror = () => rej(new Error(`image failed: ${src}`));
        img.src = src;
      });

    const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
    const toBitmap = (img: HTMLImageElement) =>
      typeof createImageBitmap === 'function'
        ? createImageBitmap(img, { premultiplyAlpha: 'none' }).catch(() => img)
        : Promise.resolve(img);
    const upload = (unitIdx: number, src: any) => {
      try {
        return uploadImage(unitIdx, src);
      } finally {
        if (src && typeof src.close === 'function') src.close();
      }
    };

    const goLive = () => {
      if (disposed || dead) return;
      if ((sawProgress || introStarted) && S.reveal < 1) finishReveal(false);
      draw(now());
      requestAnimationFrame(() => {
        if (lost || disposed || dead) return;
        live = true;
        liveAt = now();
        const fade = S.reveal >= 1;
        canvas.classList.toggle('is-fading', fade);
        canvas.classList.add('is-live');
        if (fade) window.setTimeout(() => canvas.classList.remove('is-fading'), 800);
        sync();
      });
    };

    const start = async () => {
      setupGL();
      const pPhoto = loadImg('/nelson/assets/hero.jpg');
      const pMask = loadImg('/nelson/assets/hero-mask.png');
      decideIntro();
      const plateURL = needReveal ? '/nelson/assets/hero-gl-plate.jpg' : null;
      const pPlate = plateURL ? loadImg(plateURL).catch(() => null) : Promise.resolve(null);

      images.mask = await pMask;
      if (disposed || dead) return;
      images.photo = await pPhoto;
      if (disposed || dead) return;

      const photo = await toBitmap(images.photo);
      await nextFrame();
      if (lost || disposed || dead) {
        if ((photo as any).close) (photo as any).close();
        return;
      }
      tex.photo = upload(0, photo);
      await nextFrame();
      if (lost || disposed || dead) return;
      buildAux(images.mask);
      tex.aux = uploadAux();

      images.plate = await pPlate;
      if (images.plate && S.reveal < 1 && !sawProgress) {
        const plate = await toBitmap(images.plate);
        await nextFrame();
        if (lost || disposed || dead) {
          if ((plate as any).close) (plate as any).close();
          return;
        }
        tex.plate = upload(1, plate);
      } else {
        images.plate = null;
        if (S.reveal < 1) finishReveal(false);
      }

      resize(null);
      goLive();
    };

    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver((entries) => {
        for (const e of entries) resize(e);
      });
      try {
        ro.observe(canvas, { box: 'device-pixel-content-box' } as any);
      } catch {
        ro.observe(canvas);
      }
      addCleanup(() => ro.disconnect());
    }
    whenVisible(hero, (v) => {
      visible = v;
      sync();
    });
    addCleanup(on('visibility', () => sync()));
    if (finePointer) {
      addCleanup(
        on('pointer', () => {
          lastMove = now();
          ptrOut = false;
        })
      );
      listen(
        document,
        'mouseout',
        ((e: MouseEvent) => {
          if (!e.relatedTarget) ptrOut = true;
        }) as EventListener,
        { passive: true }
      );
    }

    let rz = 0;
    const resizeSoon = () => {
      cancelAnimationFrame(rz);
      rz = requestAnimationFrame(() => resize(null));
    };
    listen(window, 'resize', resizeSoon, { passive: true });
    addCleanup(
      once('intro:done', () => {
        resizeSoon();
        const t1 = window.setTimeout(resizeSoon, 120);
        const t2 = window.setTimeout(resizeSoon, 1200);
        addCleanup(() => {
          clearTimeout(t1);
          clearTimeout(t2);
        });
      })
    );
    if (ST) {
      const remeasure = () => {
        if (!dead && !disposed) measureRect();
      };
      ST.addEventListener('refresh', remeasure);
      addCleanup(() => ST.removeEventListener('refresh', remeasure));
    }

    listen(canvas, 'webglcontextlost', ((e: Event) => {
      e.preventDefault();
      lost = true;
      live = false;
      blanked = false;
      sync();
      canvas.classList.remove('is-live', 'is-fading');
    }) as EventListener);

    start().catch(() => {
      dead = true;
      live = false;
      sync();
      try {
        canvas.remove();
      } catch {}
    });
  }

  /* ======================================================================
     2. INTRO PRELOADER + CLOUD TEAR ENTRANCE
     ====================================================================== */
  function initIntro() {
    const hero = $<HTMLElement>('.hero');
    const brand = $<HTMLElement>('.brand');
    const navRight = $<HTMLElement>('.nav-right');
    const h1 = $<HTMLElement>('.intro h1');
    const proof = $<HTMLElement>('.proof');
    const logos = $<HTMLElement>('.logos');
    const feat = $<HTMLElement>('#features');
    const page = $<HTMLElement>('.page');

    const emitDoneAll = (reason: string) => {
      if (introDone) return;
      introDone = true;
      introRunning = false;
      emit('intro:start', {});
      emit('intro:hero', { progress: 1 });
      emit('intro:done', { reason });
      docRoot.classList.add('is-ready');
      docRoot.classList.remove('is-loading', 'fx-intro-run');
    };

    if (reduce || !hasGsap) {
      docRoot.classList.add('fx-intro-mounted');
      emitDoneAll('instant');
      return;
    }

    const hash = window.location.hash;
    const hashTarget =
      hash && hash.length > 1 && hash !== '#top' && !hash.startsWith('#/dashboard')
        ? document.getElementById(decodeURIComponent(hash.slice(1)))
        : null;

    if (!hashTarget) {
      window.scrollTo(0, 0);
      if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
    }

    const KEY = 'kiwa:intro-seen';
    let seen = false;
    try {
      seen = sessionStorage.getItem(KEY) === '1';
      sessionStorage.setItem(KEY, '1');
    } catch {}

    let overlay: HTMLDivElement | null = null;
    let split: any = null;
    let exitTl: any = null;
    let loaderTl: any = null;
    let loaderTick: (() => void) | null = null;
    let finished = false;
    let prepared = false;
    let featOn = false;
    let heroP = -1;
    let started = false;
    let watchdog = 0;

    const kids = proof ? Array.from(proof.children) : [];
    const rules = kids.filter((k) => k.classList.contains('rule'));
    const parts = kids.filter((k) => !k.classList.contains('rule'));

    const insetCSS = (t: number, r: number, b: number, l: number) => `inset(${t}% ${r}% ${b}% ${l}%)`;
    let heroInset: [number, number] = [10, 8];
    let heroR = 18;
    const heroClip = (k: number) => {
      if (!hero) return;
      const [v, h] = heroInset;
      hero.style.clipPath =
        k <= 0
          ? insetCSS(0, 0, 0, 0)
          : `inset(${v * k}% ${h * k}% ${v * k}% ${h * k}% round ${(heroR * k).toFixed(2)}px)`;
    };

    const emitStart = (fromZero: boolean) => {
      if (started) return;
      started = true;
      emit('intro:start', {});
      if (fromZero && heroP < 0) emitHero(0);
    };
    const emitHero = (p: number) => {
      if (p === heroP) return;
      heroP = p;
      emit('intro:hero', { progress: p });
    };

    const restore = () => {
      try {
        if (split) split.revert();
      } catch {}
      split = null;
      if (!prepared) return;
      const clr = (els: any, props: string) => {
        if (els) gsap.set(els, { clearProps: props });
      };
      clr(hero, 'clipPath,transform');
      clr([brand, navRight].filter(Boolean), 'opacity,transform,clipPath');
      clr(proof, 'transform');
      if (parts.length) clr(parts, 'opacity');
      if (rules.length) clr(rules, 'opacity,transform,transformOrigin');
      clr(h1, 'opacity,transform');
      clr(logos, 'opacity');
      if (featOn && feat) {
        clr(feat, 'opacity');
        featOn = false;
      }
    };

    const finish = (reason: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      if (page) {
        (page as any).inert = false;
        page.removeAttribute('aria-busy');
      }
      if (loaderTick) gsap.ticker.remove(loaderTick);
      loaderTl?.kill();
      exitTl?.kill();
      restore();
      overlay?.remove();
      overlay = null;
      docRoot.classList.add('fx-intro-mounted');
      docRoot.classList.remove('fx-intro-run');
      unlock();
      emitDoneAll(reason);
    };

    addCleanup(() => finish('unmount'));

    const mount = (withContent: boolean, locking: boolean) => {
      overlay = document.createElement('div');
      overlay.className = 'fx-intro';
      overlay.setAttribute('aria-hidden', 'true');
      if (withContent) {
        overlay.innerHTML =
          '<div class="fx-intro__brand"><span class="fx-intro__mask"><span class="fx-intro__word">' +
          '<svg class="fx-intro__mark" viewBox="0 0 16 18"><path d="M2.3 18V9.2C2.3 5.2 5.4 2.2 9.4 2.2H16" fill="none" stroke="currentColor" stroke-width="4.3"/></svg><span>KiwaStudio</span></span></span></div>' +
          '<div class="fx-intro__count"><span class="fx-intro__mask"><span class="fx-intro__num">0</span></span></div>' +
          '<div class="fx-intro__line"><span class="fx-intro__fill"></span></div>';
      }
      document.body.prepend(overlay);
      docRoot.classList.add('fx-intro-mounted', 'fx-intro-run');
      if (page) page.setAttribute('aria-busy', 'true');
      if (locking && page) (page as any).inert = true;
    };

    const prepare = (short: boolean) => {
      prepared = true;
      heroInset = short ? [3.5, 3] : [10, 8];
      heroR = (isDesktop() ? 18 : 12) * unit();
      if (hero) {
        heroClip(1);
        gsap.set(hero, { scale: short ? 1.025 : 1.04 });
      }
      [brand, navRight].filter(Boolean).forEach((el) => {
        gsap.set(el, { y: -16 });
        el!.style.clipPath = insetCSS(0, 0, 100, 0);
      });
      if (proof) gsap.set(proof, { y: 14 });
      if (parts.length) gsap.set(parts, { opacity: 0 });
      rules.forEach((r, i) => gsap.set(r, { scaleX: 0, opacity: 0, transformOrigin: i === 0 ? '100% 50%' : '0% 50%' }));
      if (h1) gsap.set(h1, { opacity: 0 });
      if (logos) gsap.set(logos, { opacity: 0 });
    };

    const splitH1 = () => {
      if (split || !h1) return;
      if (SplitText) {
        try {
          const label = (h1.innerText || h1.textContent || '').replace(/\s+/g, ' ').trim();
          split = new SplitText(h1, { type: 'lines', mask: 'lines', linesClass: 'fx-intro-line', aria: 'auto' });
          if (label) h1.setAttribute('aria-label', label);
          gsap.set(split.lines, { yPercent: 108 });
          gsap.set(h1, { clearProps: 'opacity' });
          return;
        } catch {
          split = null;
        }
      }
      gsap.set(h1, { opacity: 0, y: 26 });
    };

    const entrance = (c: any) => {
      const t = gsap.timeline();
      if (hero) {
        const hc = { k: 1 };
        t.to(hc, { k: 0, duration: c.hero, ease: 'expo.inOut', onUpdate: () => heroClip(hc.k) }, 0).to(
          hero,
          { scale: 1, duration: c.hero, ease: 'expo.inOut' },
          0
        );
      }
      const pr = { p: 0 };
      t.to(
        pr,
        {
          p: 1,
          duration: c.tear,
          ease: 'power1.inOut',
          onUpdate: () => emitHero(pr.p),
          onComplete: () => emitHero(1),
        },
        c.tearAt
      );
      if (split) t.to(split.lines, { yPercent: 0, duration: c.text, ease: 'expo.out', stagger: c.stagger }, c.h1At);
      else if (h1) t.to(h1, { opacity: 1, y: 0, duration: c.text, ease: 'expo.out' }, c.h1At);
      if (proof) t.to(proof, { y: 0, duration: c.text, ease: 'expo.out' }, c.proofAt);
      if (parts.length) t.to(parts, { opacity: 1, duration: c.text * 0.7, ease: 'power2.out', stagger: 0.07 }, c.proofAt + 0.04);
      if (rules.length) t.to(rules, { scaleX: 1, opacity: 1, duration: c.text * 1.1, ease: 'expo.out' }, c.proofAt + 0.14);

      let menuOpen = false;
      const offMenu = on('app:menu', (d: any) => {
        if (d && d.open) menuOpen = true;
      });
      const unroll = (el: HTMLElement, at: number) => {
        const o = { k: 1 };
        t.to(el, { y: 0, duration: c.nav, ease: 'expo.out' }, at).to(
          o,
          {
            k: 0,
            duration: c.nav * 0.75,
            ease: 'expo.out',
            onUpdate: () => {
              el.style.clipPath = menuOpen ? '' : insetCSS(0, 0, +(o.k * 100).toFixed(3), 0);
            },
            onComplete: () => {
              gsap.set(el, { clearProps: 'clipPath' });
              if (el === navRight) offMenu();
            },
          },
          at
        );
      };
      if (brand) unroll(brand, c.navAt);
      if (navRight) unroll(navRight, c.navAt + 0.08);
      else offMenu();

      if (logos) t.to(logos, { opacity: 1, duration: c.logos, ease: 'power2.out' }, c.logosAt);
      if (feat && !featOn && feat.getBoundingClientRect().top < window.innerHeight) {
        featOn = true;
        t.fromTo(feat, { opacity: 0 }, { opacity: 1, duration: c.logos, ease: 'power2.out', immediateRender: true }, c.logosAt + 0.12);
      }
      return t;
    };

    const FULL = { hero: 1.4, tearAt: 0.15, tear: 1.75, proofAt: 0.55, h1At: 0.6, text: 1.2, stagger: 0.1, navAt: 0.95, nav: 1.0, logosAt: 0.9, logos: 0.9 };
    const SHORT = { hero: 0.95, tearAt: 0, tear: 0.95, proofAt: 0.2, h1At: 0.22, text: 0.95, stagger: 0.07, navAt: 0.45, nav: 0.8, logosAt: 0.35, logos: 0.7 };

    const wipeUp = (el: HTMLElement, vars: any) => {
      const o = { k: 0 };
      el.style.clipPath = insetCSS(0, 0, 0, 0);
      return gsap.to(o, {
        ...vars,
        k: 1,
        onUpdate: () => {
          el.style.clipPath = insetCSS(0, 0, +(o.k * 100).toFixed(3), 0);
        },
      });
    };

    const decodeImg = (src: string) =>
      new Promise<void>((res) => {
        const img = new Image();
        img.decoding = 'async';
        img.onerror = () => res();
        img.src = src;
        if (img.decode) img.decode().then(() => res(), () => res());
        else img.onload = () => res();
      });

    const armWatchdog = () => {
      clearTimeout(watchdog);
      watchdog = window.setTimeout(() => finish('watchdog'), 6500);
    };
    armWatchdog();

    const runIntro = async () => {
      if (hashTarget) {
        mount(false, false);
        await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 1200))]);
        if (finished || disposed) return;
        const y = Math.max(0, Math.round(hashTarget.getBoundingClientRect().top + window.scrollY - 100));
        window.scrollTo(0, y);
        if (lenis) lenis.scrollTo(y, { immediate: true, force: true });
        emitDoneAll('hash');
        if (overlay) overlay.style.pointerEvents = 'none';
        exitTl = gsap.to(overlay, { opacity: 0, duration: 0.6, ease: 'power2.out', onComplete: () => finish('hash') });
        return;
      }

      if (seen) {
        lock();
        mount(false, true);
        prepare(true);
        await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 1200))]);
        if (finished || disposed) return;
        splitH1();
        window.scrollTo(0, 0);
        if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
        emitStart(true);
        exitTl = gsap
          .timeline({ onComplete: () => finish('short') })
          .add(wipeUp(overlay!, { duration: 0.8, ease: 'expo.inOut' }), 0)
          .add(() => {
            if (overlay) overlay.style.pointerEvents = 'none';
          }, 0.4)
          .add(entrance(SHORT), 0)
          .add(() => {
            if (page) (page as any).inert = false;
            unlock();
          }, 0.8);
        return;
      }

      lock();
      mount(true, true);
      prepare(false);

      const word = $('.fx-intro__word', overlay!)!;
      const num = $('.fx-intro__num', overlay!)!;
      const mark = $('.fx-intro__mark', overlay!)!;
      const fill = $('.fx-intro__fill', overlay!)!;
      gsap.set([word, num], { yPercent: 110 });
      gsap.set(mark, { strokeDashoffset: 27 });

      const tasks = [
        readyPromise,
        decodeImg('/nelson/assets/hero.jpg'),
        decodeImg('/nelson/assets/statue.jpg'),
        decodeImg('/nelson/assets/hero-mask.png'),
        decodeImg('/nelson/assets/hero-gl-plate.jpg'),
      ];
      let doneTasks = 0;
      tasks.forEach((p) => p.then(() => doneTasks++, () => doneTasks++));

      await readyPromise;
      if (finished || disposed) return;

      const setFill = gsap.quickSetter(fill, 'scaleX');
      const T0 = performance.now();
      let L0 = -1,
        last = 0,
        smooth = 0,
        shown = 0,
        lbl = -1;

      loaderTick = () => {
        if (finished || disposed) return;
        const nNow = performance.now();
        if (L0 < 0) {
          L0 = last = nNow;
          loaderTl = gsap
            .timeline()
            .to(word, { yPercent: 0, duration: 1.0, ease: 'expo.out' }, 0)
            .to(mark, { strokeDashoffset: 0, duration: 1.05, ease: 'power3.inOut' }, 0.05)
            .to(num, { yPercent: 0, duration: 1.0, ease: 'expo.out' }, 0.1);
        }
        const dt = Math.min(0.1, (nNow - last) / 1000);
        last = nNow;
        const real = (nNow - T0) / 1000 >= 3.5 ? 1 : doneTasks / tasks.length;
        smooth += (real - smooth) * (1 - Math.pow(0.8, dt * 60));
        if (real >= 1 && smooth > 0.985) smooth = 1;
        const x = Math.min(1, (nNow - L0) / 1000 / 1.15);
        const cap = x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
        shown = Math.max(shown, Math.min(smooth, cap, shown + Math.min(dt, 0.05) * 1.6));
        const pct = Math.round(shown * 100);
        if (pct !== lbl) {
          lbl = pct;
          num.textContent = String(pct);
        }
        setFill(shown);

        if (shown >= 1) {
          gsap.ticker.remove(loaderTick!);
          loaderTick = null;
          gsap.delayedCall(0.1, async () => {
            if (finished || disposed) return;
            splitH1();
            window.scrollTo(0, 0);
            if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
            emitStart(true);
            exitTl = gsap
              .timeline({ onComplete: () => finish('complete') })
              .to([word, num], { yPercent: -110, duration: 0.55, ease: 'power3.in', stagger: 0.05 }, 0)
              .to(fill, { scaleX: 0, transformOrigin: '100% 50%', duration: 0.7, ease: 'power3.inOut' }, 0)
              .add(wipeUp(overlay!, { duration: 1.1, ease: 'expo.inOut' }), 0.1)
              .add(() => {
                if (overlay) overlay.style.pointerEvents = 'none';
              }, 0.7)
              .add(entrance(FULL), 0.1)
              .add(() => {
                if (page) (page as any).inert = false;
                unlock();
              }, 1.5);
          });
        }
      };
      gsap.ticker.add(loaderTick);
    };

    runIntro().catch(() => finish('error'));
  }

  /* ======================================================================
     3. PERSISTENT SMART NAV + MENU STAGGER + SECTION SPY
     ====================================================================== */
  function initNav() {
    const nav = $<HTMLElement>('.nav');
    const hero = $<HTMLElement>('.hero');
    const brand = $<HTMLElement>('.brand');
    const menu = $<HTMLElement>('#menu');
    const menuBtn = $<HTMLElement>('.menu-btn');
    if (!nav || !hero) return;

    nav.classList.add('fx-nav');
    const links = menu ? $$<HTMLAnchorElement>('a', menu) : [];

    // Progress line inside .brand
    if (brand && !brand.querySelector('.fx-nav-progress')) {
      const line = document.createElement('span');
      line.className = 'fx-nav-progress';
      line.setAttribute('aria-hidden', 'true');
      brand.appendChild(line);
      addCleanup(() => line.remove());
      const setProg = gsap ? gsap.quickSetter(line, 'scaleX') : (v: number) => (line.style.transform = `scaleX(${v})`);
      addCleanup(on('scroll', (s) => setProg(s.progress)));
    }

    // Menu link stagger on open (driven via React menuOpen state -> notifyMenu)
    let menuTween: any = null;
    addCleanup(
      on('app:menu', (d: any) => {
        if (menuTween) {
          menuTween.kill();
          menuTween = null;
          if (gsap) gsap.set(links, { clearProps: 'opacity,transform' });
        }
        if (!(d && d.open) || !gsap || reduce || !links.length) return;
        menuTween = gsap.fromTo(
          links,
          { y: 14, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.5,
            ease: 'power3.out',
            stagger: 0.04,
            delay: 0.02,
            clearProps: 'opacity,transform',
            onComplete: () => {
              menuTween = null;
            },
          }
        );
      })
    );

    // Active section indicator inside menu
    const SECTIONS = ['features', 'growth', 'process', 'results', 'footer'];
    const secs = SECTIONS.map((id) => ({
      id,
      el: document.getElementById(id),
      a: links.find((l) => l.getAttribute('href') === `#${id}`),
    })).filter((s) => s.el && s.a);

    if (secs.length && 'IntersectionObserver' in window) {
      let current: string | null = null;
      const passed = secs.map(() => false);
      const pick = () => {
        let id: string | null = null;
        for (let i = secs.length; i--; ) {
          if (passed[i]) {
            id = secs[i].id;
            break;
          }
        }
        if (id === current) return;
        current = id;
        secs.forEach((s) => {
          const isCur = s.id === id;
          s.a!.classList.toggle('is-current', isCur);
          if (isCur) s.a!.setAttribute('aria-current', 'location');
          else s.a!.removeAttribute('aria-current');
        });
      };
      const io = new IntersectionObserver(
        (entries) => {
          const rb = entries[0] && entries[0].rootBounds;
          const lineY = rb ? rb.bottom : window.innerHeight * 0.55;
          secs.forEach((s, i) => {
            passed[i] = s.el!.getBoundingClientRect().top < lineY;
          });
          pick();
        },
        { rootMargin: '0px 0px -45% 0px', threshold: 0 }
      );
      const tracked = secs.map((s) => s.el!);
      tracked
        .concat($$('.hero, main > *').filter((el) => !tracked.some((t) => t === el || t.contains(el) || el.contains(t))))
        .forEach((el) => io.observe(el));
      addCleanup(() => io.disconnect());
    }

    // Smooth anchors via Lenis
    let inputAt = -Infinity;
    const markInput = () => {
      inputAt = performance.now();
    };
    ['wheel', 'touchmove', 'keydown'].forEach((t) => listen(window, t, markInput, { passive: true }));

    listen(rootEl, 'click', ((e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
      if (!a) return;
      const href = a.getAttribute('href');
      if (!href || href.length < 2) return;
      const id = decodeURIComponent(href.slice(1));
      const target = document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      inputAt = -Infinity;
      const top = id === 'top';
      scrollTo(top ? 0 : target, { offset: top ? 0 : -100 });
    }) as EventListener);

    // Fixed smart floating header after intro
    addCleanup(
      once('intro:done', () => {
        if (!gsap || disposed) return;
        const THRESHOLD = 140;
        let mode: 'abs' | 'fixed' = 'abs';
        let shown = true;
        let geo = { left: 0, width: 0, h: 1, top: 0 };
        let tween: any = null;
        let reach = 0;
        let pad = 12;
        let lastY = window.scrollY;
        let turnY = lastY;
        let dir = 0;

        const menuOpen = () => !!(menu && menu.classList.contains('open'));
        const fix = () => {
          const s = nav.style;
          s.position = 'fixed';
          s.top = `${geo.top}px`;
          s.left = `${geo.left}px`;
          s.width = `${geo.width}px`;
          s.right = 'auto';
          s.zIndex = '60';
          nav.classList.add('is-fixed');
        };
        const unfix = () => {
          ['position', 'top', 'left', 'width', 'right', 'z-index'].forEach((p) => nav.style.removeProperty(p));
          nav.classList.remove('is-fixed', 'is-frost');
        };
        const measure = () => {
          const wasFixed = mode === 'fixed';
          if (wasFixed) unfix();
          const sy = window.scrollY;
          const hr = hero.getBoundingClientRect(),
            nr = nav.getBoundingClientRect();
          const insetTop = parseFloat(getComputedStyle(nav).top) || 0;
          geo = { left: nr.left, width: nr.width, h: nr.height || 1, top: hr.top + sy + insetTop };
          reach = brand && menu ? brand.offsetTop + menu.offsetTop + menu.offsetHeight : geo.h;
          pad = 12 + 36 * (unit() || 1);
          if (wasFixed) fix();
        };
        const hiddenPct = () =>
          -Math.max(140, ((geo.top + (menuOpen() ? Math.max(reach, geo.h) : geo.h) + pad) / geo.h) * 100);
        const animate = (pct: number, dur: number, ease: string, done?: () => void) => {
          if (tween) tween.kill();
          tween = gsap.to(nav, {
            yPercent: pct,
            duration: dur,
            ease,
            overwrite: true,
            onComplete: () => {
              tween = null;
              done?.();
            },
          });
        };
        const show = () => {
          turnY = scrollState.y;
          if (shown) return;
          shown = true;
          animate(0, 0.7, 'power3.out', () => {
            if (mode === 'abs' && shown) gsap.set(nav, { clearProps: 'transform' });
          });
        };
        const hide = () => {
          if (!shown || nav.querySelector(':focus-visible')) return;
          turnY = scrollState.y;
          shown = false;
          animate(hiddenPct(), 0.5, 'power3.in');
        };

        const onScroll = () => {
          const y = scrollState.y;
          if (mode === 'abs') {
            if (y > THRESHOLD && !(menuOpen() && geo.top + reach + pad > y)) {
              if (tween) {
                tween.kill();
                tween = null;
              }
              mode = 'fixed';
              fix();
              gsap.set(nav, { yPercent: hiddenPct() });
              shown = false;
              turnY = y;
            }
          } else if (y < 1) {
            mode = 'abs';
            unfix();
            if (shown) {
              if (!tween) gsap.set(nav, { clearProps: 'transform' });
            } else show();
          }
          if (mode === 'fixed') {
            const d = y - lastY;
            if (d) {
              const nd = d > 0 ? 1 : -1;
              if (nd !== dir) {
                dir = nd;
                turnY = lastY;
              }
            }
            if (y < THRESHOLD) {
              if (!shown) show();
            } else if (dir > 0 && shown && y - turnY > 10) {
              if (performance.now() - inputAt < 1500) hide();
              else turnY = y;
            } else if (dir < 0 && !shown && turnY - y > 10) {
              show();
            }
            nav.classList.toggle('is-frost', mode === 'fixed' && y > THRESHOLD);
          }
          lastY = y;
        };

        measure();
        const offScroll = on('scroll', onScroll);
        listen(window, 'resize', measure, { passive: true });
        addCleanup(() => {
          offScroll();
          if (tween) tween.kill();
          unfix();
          gsap.set(nav, { clearProps: 'transform' });
        });
      })
    );
  }

  /* ======================================================================
     4. CUSTOM BLEND CURSOR + MAGNETS + LABEL ROLL + 3D CARD TILT
     ====================================================================== */
  function initCursor() {
    if (!hasGsap || !finePointer || reduce) return;

    const INTERACTIVE =
      'a[href], button:not(:disabled), [role="button"], [role="tab"], input[type="submit"], input[type="button"], summary, [data-cursor="hover"]';
    const TEXTUAL =
      'input:not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea';
    const ROLL_SEL = '.contact, .start, .export, .f-form button';
    const MAGNETS = [
      { sel: '.contact', s: 0.3, cap: 10, capY: 7, inner: 0.15, innerCap: 5 },
      { sel: '.start', s: 0.3, cap: 10, capY: 7, inner: 0.15, innerCap: 5 },
      { sel: '.export', s: 0.28, cap: 9, capY: 6, inner: 0.15, innerCap: 4 },
      { sel: '.f-form button', s: 0.22, cap: 5, capY: 3, inner: 0.14, innerCap: 3 },
      { sel: '.menu-btn', s: 0.16, cap: 2.5, capY: 2, inner: 0.12, innerCap: 3, lines: true },
    ];
    const TILTS = [
      { sel: '.media', max: 4 },
      { sel: '.panel-wrap', max: 3 },
    ];

    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    const soft = (v: number, cap: number) => (cap > 0 ? cap * Math.tanh(v / cap) : 0);
    const r2 = (v: number) => Math.round(v * 100) / 100;

    const cur = document.createElement('div');
    cur.className = 'fx-cursor';
    cur.setAttribute('aria-hidden', 'true');
    cur.innerHTML = '<div class="fx-cursor__ring"><i></i></div><div class="fx-cursor__dot"><i></i></div>';
    document.body.appendChild(cur);

    const ring = cur.firstChild as HTMLElement;
    const dot = cur.lastChild as HTMLElement;
    const ringI = ring.firstChild as HTMLElement;
    const dotI = dot.firstChild as HTMLElement;
    gsap.set([ring, dot], { x: -999, y: -999, force3D: true });
    const ringX = gsap.quickTo(ring, 'x', { duration: 0.45, ease: 'power3.out' });
    const ringY = gsap.quickTo(ring, 'y', { duration: 0.45, ease: 'power3.out' });
    const dotX = gsap.quickSetter(dot, 'x', 'px');
    const dotY = gsap.quickSetter(dot, 'y', 'px');

    const st = { shown: false, inside: false, hover: false, text: false, down: false };
    let px = -999,
      py = -999,
      vw = docRoot.clientWidth,
      k = 1;
    let rollOn: Element | null = null;
    const mqCursor = mq('(min-width: 1024px)');
    const mqTilt = mq('(min-width: 1100px)');
    const mqForced = mq('(forced-colors: active)');
    const gate = { cursor: false, tilt: false };

    const rolls = new Map<Element, { p: { v: number }; tw: any }>();
    $$(ROLL_SEL).forEach((btn) => {
      if (btn.querySelector('.fx-roll')) {
        rolls.set(btn, { p: { v: 0 }, tw: null });
      }
    });

    const rollBtn = (btn: Element, open: boolean) => {
      const state = rolls.get(btn);
      const h = btn.querySelector<HTMLElement>('.fx-roll');
      if (!state || !h) return;
      state.tw?.kill();
      state.tw = gsap.to(state.p, {
        v: open ? 1 : 0,
        duration: 0.5,
        ease: 'power3.out',
        onUpdate: () => {
          if (state.p.v > 0) h.style.setProperty('--fx-roll', state.p.v.toFixed(4));
          else h.style.removeProperty('--fx-roll');
        },
        onComplete: () => {
          if (state.p.v <= 0) h.style.removeProperty('--fx-roll');
          state.tw = null;
        },
      });
    };

    const dirty = new Set<any>();
    const flush = () => {
      if (!dirty.size) return;
      dirty.forEach((it) => it.write());
      dirty.clear();
    };
    gsap.ticker.add(flush);

    const makeSprings = (it: any, keys: string[], cfg: { dur: number; ease: string }) => {
      const mark = () => dirty.add(it);
      it.p = {};
      it.q = {};
      keys.forEach((key) => {
        it.p[key] = 0;
        it.q[key] = gsap.quickTo(it.p, key, { duration: cfg.dur, ease: cfg.ease, onUpdate: mark, onComplete: mark });
      });
      it.to = (vals: Record<string, number>) => keys.forEach((key) => it.q[key](vals[key] || 0));
    };

    const magnets: any[] = [];
    MAGNETS.forEach((cfg) => {
      $$(cfg.sel).forEach((el) => {
        const it: any = { el, cfg, vis: true, on: false, rect: null, readAt: -1 };
        makeSprings(it, ['x', 'y', 'ix', 'iy'], { dur: 0.6, ease: 'power3.out' });
        it.inner = () => {
          if (cfg.lines) return Array.from(el.children).filter((n) => n.tagName === 'SPAN') as HTMLElement[];
          const h = el.querySelector<HTMLElement>('.fx-roll');
          return h ? [h] : [];
        };
        it.write = () => {
          const { x, y, ix, iy } = it.p;
          el.style.translate = x || y ? `${r2(x)}px ${r2(y)}px` : '';
          const t = ix || iy ? `${r2(ix)}px ${r2(iy)}px` : '';
          it.inner().forEach((n: HTMLElement) => {
            n.style.translate = t;
          });
        };
        it.read = () => {
          const r = el.getBoundingClientRect();
          it.rect = { l: r.left - it.p.x, t: r.top - it.p.y, w: r.width, h: r.height };
          it.readAt = performance.now();
        };
        it.reset = () => {
          Object.values(it.q).forEach((q: any) => q.tween.kill());
          Object.keys(it.p).forEach((k2) => (it.p[k2] = 0));
          it.on = false;
          it.write();
        };
        magnets.push(it);
      });
    });

    const tilts: any[] = [];
    TILTS.forEach((cfg) => {
      $$(cfg.sel).forEach((el) => {
        const it: any = { el, cfg, vis: true, on: false, rect: null, readAt: -1 };
        makeSprings(it, ['rx', 'ry'], { dur: 0.8, ease: 'power3.out' });
        it.write = () => {
          const { rx, ry } = it.p;
          el.style.transform =
            rx || ry ? `perspective(${Math.round(1200 * k)}px) rotateX(${r2(rx)}deg) rotateY(${r2(ry)}deg)` : '';
        };
        it.read = () => {
          const r = el.getBoundingClientRect();
          it.rect = { l: r.left, t: r.top, w: el.offsetWidth, h: el.offsetHeight };
          it.readAt = performance.now();
        };
        it.reset = () => {
          Object.values(it.q).forEach((q: any) => q.tween.kill());
          Object.keys(it.p).forEach((k2) => (it.p[k2] = 0));
          it.on = false;
          it.write();
        };
        tilts.push(it);
      });
    });

    const paint = (fast: boolean) => {
      const d = fast ? 0.28 : 0.5;
      const press = st.down ? 0.85 : 1;
      gsap.to(ringI, {
        scale: (st.text ? 0.4 : st.hover ? 1.6 : 1) * press,
        opacity: st.text ? 0 : 1,
        backgroundColor: st.hover && !st.text ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0)',
        borderColor: st.hover && !st.text ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,1)',
        duration: d,
        ease: 'power3.out',
        overwrite: 'auto',
      });
      gsap.to(dotI, {
        scale: st.hover || st.text ? 0 : 1,
        opacity: st.hover || st.text ? 0 : 1,
        duration: st.hover || st.text ? 0.25 : 0.4,
        ease: 'power3.out',
        overwrite: 'auto',
      });
    };

    const showCursor = () => {
      if (st.shown || !gate.cursor) return;
      st.shown = true;
      gsap.set(ring, { x: px, y: py });
      ringX(px, px);
      ringY(py, py);
      dotX(px);
      dotY(py);
      cur.classList.add('is-on');
      gsap.to(cur, { opacity: 1, duration: 0.3, ease: 'power2.out', overwrite: true });
      docRoot.classList.add('has-cursor');
    };
    const hideCursor = () => {
      if (!st.shown) return;
      st.shown = false;
      docRoot.classList.remove('has-cursor');
      gsap.to(cur, {
        opacity: 0,
        duration: 0.25,
        ease: 'power2.out',
        overwrite: true,
        onComplete: () => {
          if (!st.shown) cur.classList.remove('is-on');
        },
      });
    };

    const setTarget = (t: EventTarget | null) => {
      const el = t && ((t as Node).nodeType === 1 ? (t as Element) : (t as Node).parentElement);
      const isText = !!(el && el.closest && el.closest(TEXTUAL));
      const isHover = !isText && !!(el && el.closest && el.closest(INTERACTIVE));
      if (isText !== st.text || isHover !== st.hover) {
        st.text = isText;
        st.hover = isHover;
        paint(false);
      }
      let nextRoll: Element | null = null;
      if (gate.cursor && introDone && el && el.closest) {
        const b = el.closest(ROLL_SEL);
        if (b && rolls.has(b)) nextRoll = b;
      }
      if (nextRoll !== rollOn) {
        if (rollOn) rollBtn(rollOn, false);
        rollOn = nextRoll;
        if (nextRoll) rollBtn(nextRoll, true);
      }
    };

    const release = (it: any) => {
      if (!it.on) return;
      it.on = false;
      it.to({});
    };
    const evaluate = (fresh: boolean) => {
      if (!st.inside) return;
      let best: any = null,
        bestD = Infinity;
      const pad = 20 * k;
      const tNow = performance.now();
      for (const it of magnets) {
        if (!it.vis || !gate.cursor || !introDone) continue;
        if (fresh || !it.rect || tNow - it.readAt > 280) it.read();
        const r = it.rect;
        if (!r.w || !r.h) continue;
        const dx = Math.max(r.l - px, 0, px - (r.l + r.w)),
          dy = Math.max(r.t - py, 0, py - (r.t + r.h));
        const d = Math.hypot(dx, dy);
        if (d <= pad && d < bestD) {
          bestD = d;
          best = it;
        }
      }
      for (const it of magnets) if (it !== best) release(it);
      if (best) {
        const r = best.rect,
          c = best.cfg;
        const ox = px - (r.l + r.w / 2),
          oy = py - (r.t + r.h / 2);
        best.on = true;
        best.to({
          x: soft(ox * c.s, c.cap * k),
          y: soft(oy * c.s, c.capY * k),
          ix: soft(ox * c.inner, c.innerCap * k),
          iy: soft(oy * c.inner, c.innerCap * k * 0.7),
        });
      }

      for (const it of tilts) {
        if (!it.vis || !gate.tilt) {
          release(it);
          continue;
        }
        if (fresh || !it.rect || tNow - it.readAt > 280) it.read();
        const r = it.rect;
        if (!r.w || !r.h || px < r.l || px > r.l + r.w || py < r.t || py > r.t + r.h) {
          release(it);
          continue;
        }
        const nx = clamp((px - (r.l + r.w / 2)) / (r.w / 2), -1, 1);
        const ny = clamp((py - (r.t + r.h / 2)) / (r.h / 2), -1, 1);
        it.on = true;
        it.to({ rx: it.cfg.max * ny, ry: -it.cfg.max * nx });
      }
    };

    const syncGates = () => {
      vw = docRoot.clientWidth;
      k = Math.min(1, Math.max(0.5, unit() || 1));
      gate.cursor = mqCursor.matches && !mqForced.matches;
      gate.tilt = mqTilt.matches && introDone;
      if (!gate.cursor) {
        st.inside = false;
        hideCursor();
        magnets.forEach(release);
      }
      if (!gate.tilt) tilts.forEach(release);
      magnets.concat(tilts).forEach((it) => (it.readAt = -1));
    };

    listen(
      window,
      'pointermove',
      ((e: PointerEvent) => {
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        px = e.clientX;
        py = e.clientY;
        if (!gate.cursor) return;
        if (px >= vw) {
          st.inside = false;
          hideCursor();
          magnets.forEach(release);
          tilts.forEach(release);
          return;
        }
        const first = !st.inside;
        st.inside = true;
        if (st.down && !(e.buttons & 1)) {
          st.down = false;
          paint(true);
        }
        evaluate(false);
        if (first || !st.shown) {
          setTarget(e.target);
          showCursor();
        }
        dotX(px);
        dotY(py);
        ringX(px);
        ringY(py);
      }) as EventListener,
      { passive: true }
    );
    listen(document, 'pointerover', ((e: PointerEvent) => {
      if (st.inside) setTarget(e.target);
    }) as EventListener, { passive: true });
    listen(window, 'pointerdown', (() => {
      st.down = true;
      paint(true);
    }) as EventListener, { passive: true });
    listen(window, 'pointerup', (() => {
      if (st.down) {
        st.down = false;
        paint(true);
      }
    }) as EventListener, { passive: true });
    listen(docRoot, 'mouseleave', () => {
      st.inside = false;
      hideCursor();
      magnets.forEach(release);
      tilts.forEach(release);
      setTarget(null);
    });
    listen(window, 'resize', syncGates, { passive: true });
    addCleanup(on('scroll', () => magnets.concat(tilts).forEach((it) => (it.readAt = -1))));
    addCleanup(once('intro:done', syncGates));
    syncGates();

    addCleanup(() => {
      gsap.ticker.remove(flush);
      docRoot.classList.remove('has-cursor');
      cur.remove();
      magnets.concat(tilts).forEach((it) => it.reset());
      rolls.forEach((s, btn) => {
        s.tw?.kill();
        btn.querySelector<HTMLElement>('.fx-roll')?.style.removeProperty('--fx-roll');
      });
    });
  }

  /* ======================================================================
     5. SCROLL-BOOSTED LIVING MARQUEE + TRACKED CELL HOVER
     ====================================================================== */
  function initMarquee() {
    if (reduce || !hasGsap) return;
    const logos = $<HTMLElement>('.logos');
    const track = logos && $<HTMLElement>('.logo-track', logos);
    if (!logos || !track) return;

    const cells = Array.from(track.children) as HTMLElement[];
    const n = Math.floor(cells.length / 2);
    if (n < 1) return;

    const SET_SECONDS = 38;
    const BOOST_MAX = 5;
    const BOOST_SCALE = 1100;
    const MOVING = 24;
    let started = false,
      near = false,
      ticking = false,
      period = 0,
      x = 0,
      factor = 0,
      vel = 0,
      lastY = scrollState.y,
      written: number | null = null,
      base0 = 0,
      hx: number | null = null,
      hoverCell = -1;
    const hover = { m: 1 };

    const write = () => {
      const v = Math.round(x * 100) / 100;
      if (v === written) return;
      written = v;
      track.style.transform = `translate3d(${v}px, 0, 0)`;
    };
    const setCell = (i: number) => {
      if (i === hoverCell) return;
      if (hoverCell >= 0 && cells[hoverCell]) cells[hoverCell].classList.remove('fx-hover');
      hoverCell = i;
      if (i >= 0 && cells[i]) cells[i].classList.add('fx-hover');
    };
    const trackHover = () => {
      if (hx === null || !(period > 0)) {
        setCell(-1);
        return;
      }
      const i = Math.floor((hx - base0 - (written || 0)) / (period / n));
      setCell(i >= 0 && i < cells.length ? i : -1);
    };
    const wrap = () => {
      if (!(period > 0)) return;
      x %= period;
      if (x > 0) x -= period;
    };
    const measure = () => {
      const w0 = written || 0;
      const a = cells[0].getBoundingClientRect(),
        b = cells[n].getBoundingClientRect();
      const p = b.left - a.left;
      if (!(p > 1)) return;
      base0 = a.left - w0;
      if (period > 0 && p !== period) x *= p / period;
      period = p;
      wrap();
      write();
      trackHover();
    };

    const tick = (_time: number, deltaMs: number) => {
      if (disposed) return;
      const dt = Math.min(Math.max((deltaMs || 16.7) / 1000, 0.001), 0.1);
      const y = scrollState.y;
      const raw = Math.abs(y - lastY) > 600 ? 0 : (y - lastY) / dt;
      lastY = y;
      vel += (raw - vel) * (1 - Math.exp(-dt / 0.06));
      const speed = Math.abs(vel);
      const scrolling = speed > MOVING;
      let target = started ? 1 : 0;
      if (started && scrolling) target = Math.sign(vel) * (1 + BOOST_MAX * (1 - Math.exp(-speed / BOOST_SCALE)));
      factor += (target - factor) * (1 - Math.exp(-dt / (scrolling ? 0.2 : 0.8)));
      if (!(period > 0)) return;
      x -= (period / SET_SECONDS) * factor * hover.m * dt;
      wrap();
      write();
      if (hx !== null) trackHover();
    };

    const sync = () => {
      const run = !disposed && near && !document.hidden;
      if (run === ticking) return;
      ticking = run;
      if (run) {
        lastY = scrollState.y;
        vel = 0;
        gsap.ticker.add(tick);
      } else {
        gsap.ticker.remove(tick);
      }
    };

    logos.classList.add('fx-marquee');
    x = 0;
    write();
    measure();
    whenVisible(logos, (v) => {
      near = v;
      sync();
    }, '80px');
    addCleanup(on('visibility', sync));
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(track);
      addCleanup(() => ro.disconnect());
    }
    if (finePointer) {
      listen(logos, 'pointerenter', ((e: PointerEvent) => {
        hx = e.clientX;
        trackHover();
        gsap.to(hover, { m: 0.25, duration: 0.9, ease: 'power2.out', overwrite: true });
      }) as EventListener);
      listen(logos, 'pointermove', ((e: PointerEvent) => {
        hx = e.clientX;
        trackHover();
      }) as EventListener, { passive: true });
      listen(logos, 'pointerleave', () => {
        hx = null;
        setCell(-1);
        gsap.to(hover, { m: 1, duration: 1.2, ease: 'power2.inOut', overwrite: true });
      });
    }
    addCleanup(once('intro:done', () => (started = true)));
    addCleanup(() => {
      gsap.ticker.remove(tick);
      gsap.killTweensOf(hover);
      setCell(-1);
      track.style.transform = '';
      logos.classList.remove('fx-marquee');
    });
  }

  /* ======================================================================
     6. SCROLL REVEALS, SPLIT-TEXT, TIMELINE, COUNTERS & STATEMENT SCRUB
     ====================================================================== */
  function initReveals() {
    if (reduce || !hasGsap || !ST) return;

    const EXPO = 'expo.out';
    const below = (el: Element | null) => !!el && el.getBoundingClientRect().top >= window.innerHeight;
    const ctx = gsap.context(() => {
      const splitLines = (el: HTMLElement, mask: boolean) => {
        if (!SplitText || !el.textContent?.trim()) return null;
        try {
          const label = mask ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '';
          const s = SplitText.create(el, {
            type: 'lines',
            linesClass: 'rv-line',
            mask: mask ? 'lines' : false,
            aria: mask ? 'auto' : 'none',
          });
          if (!s.lines.length) {
            s.revert();
            return null;
          }
          if (label) el.setAttribute('aria-label', label);
          (s.masks || []).forEach((m: HTMLElement) => {
            m.style.overflow = 'visible';
            m.style.clipPath = 'inset(-.3em -.3em -.3em -.3em)';
          });
          return s;
        } catch {
          return null;
        }
      };

      const playText = (parts: Array<{ el: HTMLElement | null; kind: string; at?: number }>, quick = false, onDone?: () => void) => {
        const splits: any[] = [],
          clear: Array<[HTMLElement, string]> = [];
        let done = false;
        const finishNow = () => {
          if (done || disposed) return;
          done = true;
          splits.forEach(([s, el, lbl]) => {
            try {
              s.revert();
            } catch {}
            if (lbl === null) el.removeAttribute('aria-label');
            else el.setAttribute('aria-label', lbl);
          });
          clear.forEach(([el, props]) => gsap.set(el, { clearProps: props }));
          onDone?.();
        };
        const tl = gsap.timeline({ onComplete: finishNow });
        parts.forEach(({ el, kind, at = 0 }) => {
          if (!el) return;
          if (kind === 'head' || kind === 'body') {
            const lbl = el.getAttribute('aria-label');
            const s = splitLines(el, kind === 'head');
            gsap.set(el, { opacity: 1 });
            if (s) {
              splits.push([s, el, lbl]);
              clear.push([el, 'opacity']);
              if (kind === 'head') {
                const fs = parseFloat(getComputedStyle(el).fontSize) || 16;
                tl.fromTo(
                  s.lines,
                  { y: (_i: number, line: HTMLElement) => line.offsetHeight + fs * 0.62 },
                  { y: 0, duration: quick ? 0.75 : 1.25, ease: EXPO, stagger: quick ? 0.06 : 0.09 },
                  at
                );
              } else {
                tl.fromTo(
                  s.lines,
                  { y: quick ? 10 : 14, opacity: 0 },
                  { y: 0, opacity: 1, duration: quick ? 0.7 : 1.15, ease: 'power3.out', stagger: quick ? 0.04 : 0.07 },
                  at
                );
              }
              return;
            }
          }
          clear.push([el, 'opacity,transform']);
          tl.fromTo(el, { y: kind === 'fade' ? 0 : 12, opacity: 0 }, { y: 0, opacity: 1, duration: 1.1, ease: EXPO }, at);
        });
        return { tl, finish: () => { tl.kill(); finishNow(); } };
      };

      const textOnEnter = (
        trigger: HTMLElement | null,
        parts: any[],
        start = 'top 85%',
        onRun?: (r: any) => void
      ) => {
        if (!trigger || !below(trigger)) return null;
        parts.forEach(({ el }) => el && gsap.set(el, { opacity: 0 }));
        let run = false;
        return ST.create({
          trigger,
          start,
          once: true,
          onEnter: () => {
            if (run || disposed) return;
            run = true;
            const handle = playText(parts, false, () => onRun?.(null));
            onRun?.(handle);
          },
        });
      };

      const clipReveal = (sec: HTMLElement | null, end = 'top 55%') => {
        if (!sec || !below(sec)) return;
        let iv = 0,
          ih = 0,
          rr = 0,
          done = false;
        const measure = () => {
          const desk = isDesktop();
          iv = Math.min(sec.offsetHeight, window.innerHeight) * (desk ? 0.07 : 0.045);
          ih = sec.offsetWidth * (desk ? 0.05 : 0.035);
          rr = (desk ? 18 : 12) * unit();
        };
        const render = (k: number) => {
          sec.style.clipPath =
            k <= 0.0005 ? '' : `inset(${(iv * k).toFixed(2)}px ${(ih * k).toFixed(2)}px round ${(rr * k).toFixed(2)}px)`;
        };
        measure();
        render(1);
        const o = { p: 0 };
        const finish = (st: any) => {
          if (done) return;
          done = true;
          render(0);
          if (st) gsap.delayedCall(0, () => st.kill(false));
        };
        gsap.to(o, {
          p: 1,
          ease: 'power1.out',
          scrollTrigger: {
            trigger: sec,
            start: 'top bottom',
            end,
            scrub: 0.8,
            onRefresh: (self: any) => {
              if (!done && self.progress >= 1 && o.p >= 0.999) finish(self);
              else if (!done) {
                measure();
                render(1 - o.p);
              }
            },
          },
          onUpdate: () => {
            if (!done) render(1 - o.p);
          },
          onComplete: function (this: any) {
            finish(this.scrollTrigger);
          },
        });
      };

      const makeCounter = (el: HTMLElement, align: 'left' | 'right') => {
        const full = el.textContent?.trim() || '';
        const m = full.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/);
        if (!m) return null;
        const pre = m[1],
          suf = m[3],
          comma = m[2].includes(','),
          to = parseFloat(m[2].replace(/,/g, ''));
        const fmt = (v: number) => pre + (comma ? Math.round(v).toLocaleString('en-US') : String(Math.round(v))) + suf;
        let tw: any = null;
        return {
          arm() {
            el.style.minWidth = '';
            el.textContent = full;
            el.style.minWidth = `${el.getBoundingClientRect().width.toFixed(2)}px`;
            el.style.textAlign = align;
            el.textContent = fmt(0);
          },
          release(restore: boolean) {
            tw?.kill();
            tw = null;
            if (restore) el.textContent = full;
            el.style.minWidth = '';
            el.style.textAlign = '';
          },
          play(delay = 0, dur = 1.8) {
            const o = { v: 0 };
            tw = gsap.to(o, {
              v: to,
              duration: dur,
              delay,
              ease: 'power3.out',
              onUpdate: () => {
                el.textContent = fmt(o.v);
              },
              onComplete: () => {
                tw = null;
                el.textContent = full;
                el.style.minWidth = '';
                el.style.textAlign = '';
              },
            });
          },
        };
      };

      // Features
      const featH2 = $<HTMLElement>('.tab-copy h2');
      const featP = $<HTMLElement>('.tab-copy p');
      const lis = $$<HTMLElement>('.feat-list li');
      let tabRun: any = null;
      let enterST: any = textOnEnter(
        featH2,
        [{ el: featH2, kind: 'head' }, { el: featP, kind: 'body', at: 0.3 }],
        'top 85%',
        (r) => {
          tabRun = r;
        }
      );

      const pendingLis = lis.filter(below);
      if (pendingLis.length) {
        gsap.set(pendingLis, { opacity: 0, y: 12 });
        ST.batch(pendingLis, {
          start: 'top 92%',
          once: true,
          interval: 0.08,
          onEnter: (batch: HTMLElement[]) =>
            gsap.to(batch, {
              opacity: 1,
              y: 0,
              duration: 1.1,
              ease: EXPO,
              stagger: 0.08,
              overwrite: true,
              clearProps: 'opacity,transform',
            }),
        });
      }

      on('app:tab:beforeSwap', () => {
        enterST?.kill();
        enterST = null;
        tabRun?.finish();
        tabRun = null;
      });
      on('app:tab:afterSwap', () => {
        tabRun?.finish();
        const curH2 = $<HTMLElement>('.tab-copy h2');
        const curP = $<HTMLElement>('.tab-copy p');
        const curLis = $$<HTMLElement>('.feat-list li');
        tabRun = playText([{ el: curH2, kind: 'head' }, { el: curP, kind: 'body', at: 0.1 }], true, () => {
          tabRun = null;
        });
        gsap.fromTo(
          curLis,
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out', stagger: 0.05, delay: 0.04, clearProps: 'opacity,transform' }
        );
      });

      // Media + chart entrance
      const media = $<HTMLElement>('.media');
      if (media && below(media)) {
        const chart = $<HTMLElement>('.chart', media);
        const bars = $$<HTMLElement>('.bar', media);
        const days = $$<HTMLElement>('.day', media);
        const pill = $<HTMLElement>('.pill', media);
        const guide = $<HTMLElement>('.guide', media);
        media.classList.add('rv-bg');
        gsap.set(media, { clipPath: 'inset(100% 0% 0% 0%)', '--rv-bs': 1.16 });
        if (chart) gsap.set(chart, { opacity: 0, y: 18 });
        gsap.set(bars, { scaleY: 0, transformOrigin: '50% 100%' });
        gsap.set(days, { opacity: 0, y: 6 });
        if (pill) {
          pill.classList.add('rv-pop');
          gsap.set(pill, { opacity: 0, '--rv-ps': 0.9 });
        }
        if (guide) gsap.set(guide, { scaleX: 0, transformOrigin: '0% 50%' });

        ST.create({
          trigger: media,
          start: 'top 68%',
          once: true,
          onEnter: () => {
            const tl = gsap.timeline({
              onComplete: () => {
                media.classList.remove('rv-bg');
                media.style.removeProperty('--rv-bs');
                gsap.set(media, { clearProps: 'clipPath' });
                if (chart) gsap.set(chart, { clearProps: 'opacity,transform' });
                gsap.set(bars, { clearProps: 'transform,transformOrigin' });
                gsap.set(days, { clearProps: 'opacity,transform' });
                if (pill) {
                  pill.classList.remove('rv-pop');
                  pill.style.removeProperty('--rv-ps');
                  gsap.set(pill, { clearProps: 'opacity' });
                }
                if (guide) gsap.set(guide, { clearProps: 'transform,transformOrigin' });
              },
            });
            tl.to(media, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.35, ease: 'expo.inOut' }, 0).to(
              media,
              { '--rv-bs': 1, duration: 2.1, ease: EXPO },
              0.2
            );
            if (chart) tl.to(chart, { opacity: 1, y: 0, duration: 1.1, ease: EXPO }, 0.65);
            tl.to(bars, { scaleY: 1, duration: 1.2, ease: EXPO, stagger: 0.06 }, 0.95).to(
              days,
              { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out', stagger: 0.04 },
              1.05
            );
            if (guide) tl.to(guide, { scaleX: 1, duration: 1.1, ease: 'expo.inOut' }, 1.2);
            if (pill) tl.to(pill, { opacity: 1, '--rv-ps': 1, duration: 0.8, ease: EXPO }, 1.5);
          },
        });
      }

      // Growth + Collage cards + Timeline
      const growth = $<HTMLElement>('.growth');
      if (growth) {
        clipReveal(growth);
        const gh = $('h2', growth);
        textOnEnter(gh, [{ el: gh, kind: 'head' }]);
        const lede = $('.lede', growth);
        const startBtn = $('.start', growth);
        textOnEnter(lede, [{ el: lede, kind: 'body' }, { el: startBtn, kind: 'fade', at: 0.35 }], 'top 90%');

        const wrap = $('.panel-wrap', growth);
        if (wrap) {
          const cards = $$('.card', wrap);
          const amp: Record<string, number> = { 'c-leads': 9, 'c-rev': 6 };
          const drift = cards
            .map((c) => {
              const k = Object.keys(amp).find((n) => c.classList.contains(n));
              if (!k) return null;
              const base = k === 'c-leads' ? 89 : 100;
              return { el: c, set: gsap.quickSetter(c, 'yPercent'), pct: (amp[k] / base) * 100 };
            })
            .filter(Boolean) as Array<{ el: HTMLElement; set: any; pct: number }>;

          const applyDrift = (self: any) => {
            const u = self.isActive ? 2 * self.progress - 1 : 0;
            drift.forEach((d) => d.set(-u * d.pct));
          };
          ST.create({ trigger: wrap, start: 'top bottom', end: 'bottom top', onUpdate: applyDrift, onToggle: applyDrift });

          if (below(wrap)) {
            const cols = $$('.col', wrap);
            const months = $$('.month', wrap);
            gsap.set(cards, { opacity: 0, y: 36 });
            gsap.set(cols, { scaleY: 0, transformOrigin: '50% 100%' });
            gsap.set(months, { opacity: 0, y: 6 });
            ST.create({
              trigger: wrap,
              start: 'top 75%',
              once: true,
              onEnter: () => {
                gsap
                  .timeline({
                    onComplete: () => {
                      gsap.set(cards, { clearProps: 'opacity' });
                      gsap.set(cols, { clearProps: 'transform,transformOrigin' });
                      gsap.set(months, { clearProps: 'opacity,transform' });
                    },
                  })
                  .to(cards, { opacity: 1, y: 0, duration: 1.1, ease: EXPO, stagger: 0.12 }, 0)
                  .to(cols, { scaleY: 1, duration: 1.2, ease: EXPO, stagger: 0.07 }, 0.5)
                  .to(months, { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out', stagger: 0.05 }, 0.6);
              },
            });
          }
        }

        const line = $('.tl-line', growth);
        const items = $$('.tl-item', growth);
        if (line && below(line)) {
          const box = line.offsetParent || line.parentElement;
          gsap.set(line, { scaleY: 0, transformOrigin: '50% 0%' });
          gsap.to(line, {
            scaleY: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: box,
              scrub: 0.8,
              start: () => `top+=${line.offsetTop} 85%`,
              end: () => `top+=${line.offsetTop + line.offsetHeight} 85%`,
            },
          });
        }
        items.filter(below).forEach((it) => {
          it.classList.add('rv-off');
          ST.create({
            trigger: it,
            start: 'center 80%',
            once: true,
            onEnter: () => {
              it.classList.add('rv-tr');
              it.classList.remove('rv-off');
              window.setTimeout(() => it.classList.remove('rv-tr'), 1500);
            },
          });
        });
      }

      // Process
      const process = $<HTMLElement>('.process');
      if (process) {
        clipReveal(process);
        const eyebrow = $('.eyebrow', process),
          ph = $('h2', process),
          aside = $('.aside', process);
        textOnEnter(eyebrow, [{ el: eyebrow, kind: 'rise' }, { el: ph, kind: 'head', at: 0.1 }, { el: aside, kind: 'body', at: 0.35 }]);
        const steps = $$('.step', process).filter(below);
        if (steps.length) {
          steps.forEach((s) => {
            const ico = $('.ico', s);
            if (ico) gsap.set(ico, { opacity: 0, scale: 0.7, transition: 'none' });
            gsap.set($$('h3, p', s), { opacity: 0, y: 16 });
          });
          ST.batch(steps, {
            start: 'top 88%',
            once: true,
            interval: 0.1,
            onEnter: (batch: HTMLElement[]) =>
              batch.forEach((s, i) => {
                const ico = $('.ico', s),
                  txt = $$('h3, p', s);
                gsap
                  .timeline({
                    delay: i * 0.14,
                    onComplete: () => {
                      if (ico) gsap.set(ico, { clearProps: 'opacity,transform,transition' });
                      gsap.set(txt, { clearProps: 'opacity,transform' });
                    },
                  })
                  .to(ico, { opacity: 1, scale: 1, duration: 1.1, ease: EXPO }, 0)
                  .to(txt, { opacity: 1, y: 0, duration: 1.1, ease: EXPO, stagger: 0.08 }, 0.12);
              }),
          });
        }
      }

      // Statement word scrub
      const stmtP = $<HTMLElement>('.statement p');
      if (stmtP && SplitText) {
        const GREY = [212, 212, 212];
        const STEP = 0.32;
        const rgb = (c: string) => (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
        let split: any = null,
          words: HTMLElement[] = [],
          finals: number[][] = [],
          last: number[] = [];

        const ensure = () => {
          if (split) return true;
          try {
            split = SplitText.create(stmtP, { type: 'words', tag: 'span', wordsClass: 'rv-w', aria: 'none' });
            words = split.words;
            finals = words.map((w) => rgb(getComputedStyle(w).color));
            last = words.map(() => -1);
            return true;
          } catch {
            return false;
          }
        };
        const render = (P: number) => {
          if (P >= 0.9995) {
            if (split) {
              split.revert();
              split = null;
              words = [];
            }
            return;
          }
          if (!ensure()) return;
          const x = Math.max(0, P) * ((words.length - 1) * STEP + 1);
          words.forEach((w, i) => {
            const t = Math.round(Math.min(1, Math.max(0, x - i * STEP)) * 200) / 200;
            if (t === last[i]) return;
            last[i] = t;
            if (t >= 1) {
              w.style.color = '';
              return;
            }
            const f = finals[i];
            w.style.color = `rgb(${GREY.map((g, k) => Math.round(g + (f[k] - g) * t)).join(',')})`;
          });
        };
        const sm = { p: 0 };
        const follow = gsap.quickTo(sm, 'p', { duration: 0.5, ease: 'power3', onUpdate: () => render(sm.p) });
        const jump = (self: any) => {
          follow(self.progress, self.progress);
          sm.p = self.progress;
          render(sm.p);
        };
        const st = ST.create({
          trigger: stmtP,
          start: 'top 85%',
          end: 'top 38%',
          onUpdate: (self: any) => follow(self.progress),
          onRefresh: jump,
        });
        jump(st);
      }

      // Stats
      const stats = $<HTMLElement>('.stats');
      if (stats) {
        const draw = (el: HTMLElement, cls: string, start: string) => {
          el.classList.add(cls);
          ST.create({ trigger: el, start, once: true, onEnter: () => el.classList.remove(cls) });
        };
        if (below(stats)) draw(stats, 'rv-rule-off', 'top 92%');
        const rows = $$('.stat', stats);
        rows.forEach((row, i) => {
          if (i < rows.length - 1 && row.getBoundingClientRect().bottom >= window.innerHeight) {
            draw(row, 'rv-rule-off', 'bottom 94%');
          }
        });
        const bq = $('blockquote', stats);
        if (bq && below(bq)) draw(bq, 'rv-bar-off', 'top 88%');

        $$('.num', stats).forEach((n) => {
          if (!below(n)) return;
          const c = makeCounter(n, 'right');
          if (!c) return;
          c.arm();
          addCleanup(() => c.release(true));
          ST.create({
            trigger: n,
            start: 'top 90%',
            once: true,
            onEnter: () => c.play(0.05),
          });
        });
      }

      // Footer
      const foot = $<HTMLElement>('.footer');
      if (foot) {
        clipReveal(foot, 'clamp(top 55%)');
        foot.classList.add('rv-bg');
        const put = (y: number, s: number) => {
          foot.style.setProperty('--rv-by', `${y.toFixed(3)}%`);
          foot.style.setProperty('--rv-bs', s.toFixed(4));
        };
        ST.create({
          trigger: foot,
          start: 'top bottom',
          end: 'clamp(bottom bottom)',
          onUpdate: (self: any) => {
            if (!self.isActive) {
              put(0, 1);
              return;
            }
            const t = 1 - self.progress;
            put(-0.8 * t * t, 1 + 0.035 * t * t);
          },
        });
        const form = $('.f-form', foot);
        const els = ['.f-brand', '.f-desc', '.f-news', '.f-form', '.f-col', '.f-social', '.f-bottom']
          .flatMap((s) => $$(s, foot))
          .filter(below);
        if (els.length) {
          els.forEach((el) => gsap.set(el, el === form ? { opacity: 0 } : { opacity: 0, y: 28 }));
          ST.batch(els, {
            start: 'clamp(top 94%)',
            once: true,
            interval: 0.1,
            onEnter: (batch: HTMLElement[]) =>
              batch.forEach((el, i) =>
                gsap.to(
                  el,
                  el === form
                    ? { opacity: 1, duration: 1.2, delay: i * 0.07, ease: 'power2.out', clearProps: 'opacity' }
                    : { opacity: 1, y: 0, duration: 1.3, delay: i * 0.07, ease: EXPO, clearProps: 'opacity,transform' }
                )
              ),
          });
        }
      }
    }, rootEl);

    docRoot.classList.add('fx-reveals');
    addCleanup(() => {
      ctx.revert();
      docRoot.classList.remove('fx-reveals');
    });
  }

  /* ======================================================================
     7. LIVE MICRO-INTERACTIONS (Tabs Tour, Chart FLIP, Leads Tick, Form Shake, Polish)
     ====================================================================== */
  function initLive() {
    const bezier = (x1: number, y1: number, x2: number, y2: number) => {
      const f = (t: number, a: number, b: number) => ((1 - 3 * b + 3 * a) * t * t + (3 * b - 6 * a) * t + 3 * a) * t;
      return (x: number) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let lo = 0,
          hi = 1,
          t = x;
        for (let i = 0; i < 10; i++) {
          t = (lo + hi) / 2;
          if (f(t, x1, x2) < x) lo = t;
          else hi = t;
        }
        return f(t, y1, y2);
      };
    };
    const GLIDE = bezier(0.6, 0.05, 0.2, 1);

    // 7A: Feature tabs auto-advance with progress bar
    (() => {
      if (reduce || !finePointer || !hasGsap) return;
      const sec = $('#features'),
        tabsEl = sec && $('.tabs', sec),
        pill = tabsEl && $('.tab-pill', tabsEl);
      if (!sec || !tabsEl || !pill) return;
      const count = $$('.tab', tabsEl).length;
      if (count < 2) return;

      const line = document.createElement('span');
      line.className = 'fx-live-progress';
      line.setAttribute('aria-hidden', 'true');
      pill.appendChild(line);
      gsap.set(line, { scaleX: 0, opacity: 1, force3D: false });

      const mqDesk = mq('(min-width: 1100px)');
      const st = { stopped: false, intro: false, view: false, hover: false, focus: false };
      let run: any = null,
        steps = 0;
      const live = () => !st.stopped && st.intro && st.view && !document.hidden && mqDesk.matches;
      const update = () => {
        if (run) run.paused(!(live() && !st.hover && !st.focus));
      };
      const stop = () => {
        if (st.stopped) return;
        st.stopped = true;
        run?.kill();
        run = null;
        gsap.killTweensOf(line);
        gsap.to(line, { opacity: 0, duration: 0.4, ease: 'power2.out', onComplete: () => line.remove() });
      };
      const cycle = () => {
        if (st.stopped || disposed) return;
        run?.kill();
        gsap.killTweensOf(line);
        gsap.set(line, { scaleX: 0, opacity: 1, force3D: false });
        run = gsap.to(line, {
          scaleX: 1,
          duration: 7,
          ease: 'none',
          force3D: false,
          paused: true,
          onComplete: () => {
            run = null;
            if (st.stopped || disposed) return;
            hooks.selectTab((hooks.getTabIndex() + 1) % count);
            if (++steps >= count) {
              stop();
              return;
            }
            gsap.to(line, { opacity: 0, duration: 0.5, ease: 'power2.out', onComplete: cycle });
          },
        });
        update();
      };

      listen(tabsEl, 'click', stop);
      listen(tabsEl, 'keydown', stop);
      listen(sec, 'pointerdown', stop, { passive: true });
      listen(sec, 'pointerenter', ((e: PointerEvent) => {
        if (!e.pointerType || e.pointerType === 'mouse') {
          st.hover = true;
          update();
        }
      }) as EventListener);
      listen(sec, 'pointerleave', ((e: PointerEvent) => {
        if (!e.pointerType || e.pointerType === 'mouse') {
          st.hover = false;
          update();
        }
      }) as EventListener);
      listen(sec, 'focusin', () => {
        st.focus = true;
        update();
      });
      listen(sec, 'focusout', ((e: FocusEvent) => {
        if (!sec.contains(e.relatedTarget as Node)) {
          st.focus = false;
          update();
        }
      }) as EventListener);

      const io = new IntersectionObserver(
        (entries) => {
          const en = entries[entries.length - 1];
          st.view = en.isIntersecting && en.intersectionRatio >= 0.35;
          update();
        },
        { threshold: [0, 0.35, 0.6, 1] }
      );
      io.observe(sec);
      addCleanup(() => io.disconnect());
      addCleanup(on('visibility', update));
      addCleanup(
        once('intro:done', () => {
          st.intro = true;
          cycle();
        })
      );
      addCleanup(() => {
        run?.kill();
        line.remove();
      });
    })();

    // 7B: Chart bar hover columns + pill glide
    (() => {
      const chart = $('.chart');
      const bars = chart ? $$<HTMLElement>('.bar', chart) : [];
      const pill = chart && $<HTMLElement>('.pill', chart);
      if (!chart || !bars.length || !pill) return;

      const off = { x: 0, y: 0 };
      let glide: any = null;
      const applyPill = () => {
        const x = Math.abs(off.x) > 0.01 ? off.x : 0,
          y = Math.abs(off.y) > 0.01 ? off.y : 0;
        pill.style.translate = x || y ? `${x.toFixed(2)}px ${y.toFixed(2)}px` : '';
      };
      const pillLeft = () => parseFloat(getComputedStyle(pill).left) || 0;
      const restOffset = (tabIdx: number, hi: number) => {
        const data = hooks.getTabConfig(tabIdx);
        const u = parseFloat(getComputedStyle(pill).getPropertyValue('--u')) || 1;
        const w = pill.offsetWidth / u,
          h = pill.offsetHeight / u;
        const X = hooks.barX,
          W = hooks.barW;
        if (!(hi >= 0 && hi < X.length) || X[hi] - 13 - w >= 6) return { x: 0, y: 0 };
        const barTop = 137 - (data.bars[hi] || 0);
        const top = Math.min(barTop, 86) - 8 - h;
        const left = Math.min(Math.max(6, X[hi] + W / 2 - w / 2), 326 - 6 - w);
        return { x: (left - pillLeft() / u) * u, y: (top - 79) * u };
      };
      const place = (from: number, tabIdx: number, hi: number) => {
        requestAnimationFrame(() => {
          if (disposed) return;
          const r = restOffset(tabIdx, hi);
          const sx = from + off.x - pillLeft(),
            sy = off.y;
          glide?.kill();
          glide = null;
          if (reduce || !hasGsap || (Math.abs(sx - r.x) < 0.5 && Math.abs(sy - r.y) < 0.5)) {
            off.x = r.x;
            off.y = r.y;
            applyPill();
            return;
          }
          off.x = sx;
          off.y = sy;
          applyPill();
          glide = gsap.to(off, {
            x: r.x,
            y: r.y,
            duration: 0.6,
            ease: GLIDE,
            onUpdate: applyPill,
            onComplete: () => {
              glide = null;
            },
          });
        });
      };

      if (finePointer) {
        chart.classList.add('fx-live-chart');
        let hover = -1,
          restoreT = 0;
        const setHover = (i: number) => {
          clearTimeout(restoreT);
          if (i === hover) return;
          hover = i;
          const tIdx = hooks.getTabIndex();
          const t = hooks.getTabConfig(tIdx);
          const hi = i < 0 ? t.hi : i;
          const from = pillLeft();
          hooks.drawChart(tIdx, hi);
          place(from, tIdx, hi);
        };
        bars.forEach((b, i) => {
          b.setAttribute('data-cursor', 'hover');
          listen(b, 'pointerenter', ((e: PointerEvent) => {
            if (!e.pointerType || e.pointerType === 'mouse') setHover(i);
          }) as EventListener);
        });
        listen(chart, 'pointerleave', () => {
          clearTimeout(restoreT);
          restoreT = window.setTimeout(() => setHover(-1), 90);
        });
        addCleanup(() => clearTimeout(restoreT));
      }
      addCleanup(
        on('app:tab:afterSwap', () => {
          const idx = hooks.getTabIndex();
          place(pillLeft(), idx, hooks.getTabConfig(idx).hi);
        })
      );
      addCleanup(() => {
        glide?.kill();
        pill.style.translate = '';
        chart.classList.remove('fx-live-chart');
      });
    })();

    // 7C: Live staged clips ticker (+1,540 -> +1,542...)
    (() => {
      if (reduce || !hasGsap) return;
      const card = $('.c-leads'),
        em = card && $('em', card);
      if (!card || !em) return;
      const m = /^(\D*)([\d,]+)(.*)$/.exec(em.textContent || '');
      if (!m) return;
      const pre = m[1],
        post = m[3];
      let val = parseInt(m[2].replace(/,/g, ''), 10);
      em.classList.add('fx-live-num');
      let vis = false,
        timer = 0,
        busy = false;

      const schedule = () => {
        clearTimeout(timer);
        if (vis && !document.hidden && !busy && !disposed) {
          timer = window.setTimeout(bump, 6000 + Math.random() * 5000);
        }
      };
      const bump = () => {
        if (!vis || document.hidden || disposed) return;
        busy = true;
        val += 1 + Math.floor(Math.random() * 3);
        const d = Math.max(3, 6 * Math.min(1, unit() || 1));
        gsap
          .timeline({
            onComplete: () => {
              gsap.set(em, { clearProps: 'transform,opacity' });
              em.style.removeProperty('--fx-flash');
              busy = false;
              schedule();
            },
          })
          .to(em, { y: -d, opacity: 0, duration: 0.26, ease: 'power2.in' })
          .add(() => {
            em.textContent = pre + val.toLocaleString('en-US') + post;
          })
          .fromTo(em, { y: d }, { y: 0, opacity: 1, duration: 0.7, ease: 'expo.out', immediateRender: false })
          .fromTo(em, { '--fx-flash': 0 }, { '--fx-flash': 1, duration: 0.25, ease: 'power1.out', immediateRender: false }, '<')
          .to(em, { '--fx-flash': 0, duration: 1.5, ease: 'power2.inOut' });
      };
      whenVisible(card, (v) => {
        vis = v;
        schedule();
      }, '0px');
      addCleanup(on('visibility', schedule));
      addCleanup(() => {
        clearTimeout(timer);
        em.classList.remove('fx-live-num');
      });
    })();

    // 7D: Newsletter checkmark draw + shake on error
    (() => {
      const form = $('.f-form');
      if (!form) return;
      const btn = $('button', form);
      const arrow = btn && $('svg', btn);
      if (arrow && !arrow.querySelector('.fx-live-ico')) {
        arrow.setAttribute('viewBox', '0 0 24 24');
        const NS = 'http://www.w3.org/2000/svg';
        const svgEl = (tag: string, attrs: Record<string, string>) => {
          const el = document.createElementNS(NS, tag);
          for (const k in attrs) el.setAttribute(k, attrs[k]);
          return el;
        };
        const ico = svgEl('g', { class: 'fx-live-ico', 'aria-hidden': 'true' });
        const tick = svgEl('path', {
          class: 'fx-live-tick',
          d: 'M5 12.5 L10 17.5 L19 7',
          pathLength: '1',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.4',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        });
        ico.appendChild(tick);
        arrow.appendChild(ico);
        addCleanup(() => ico.remove());
      }

      let okTimer = 0;
      addCleanup(
        on('app:subscribe', (d: any) => {
          if (!(d && d.ok)) return;
          clearTimeout(okTimer);
          form.classList.add('fx-live-ok');
          okTimer = window.setTimeout(() => form.classList.remove('fx-live-ok'), 2600);
        })
      );

      let shakeTween: any = null;
      addCleanup(
        on('app:subscribe-error', () => {
          if (reduce || !hasGsap) return;
          const k = Math.min(1, Math.max(0.6, unit() || 1));
          const p = { x: 0 };
          shakeTween?.kill();
          shakeTween = gsap.to(p, {
            keyframes: { x: [0, -8, 7, -5, 3, 0], easeEach: 'sine.inOut' },
            duration: 0.45,
            ease: 'none',
            onUpdate: () => {
              form.style.translate = `${(p.x * k).toFixed(2)}px 0px`;
            },
            onComplete: () => (form.style.translate = ''),
            onInterrupt: () => (form.style.translate = ''),
          });
        })
      );
      addCleanup(() => {
        clearTimeout(okTimer);
        form.classList.remove('fx-live-ok');
        shakeTween?.kill();
        form.style.translate = '';
      });
    })();

    // 7E: Social twin arrows, eyebrow radar ping, properties flag
    if (finePointer && !reduce) {
      let cloned = 0;
      $$('.f-social a svg').forEach((svg) => {
        if (svg.querySelector('.fx-live-twin')) return;
        const use = svg.querySelector('use');
        if (!use) return;
        const twin = use.cloneNode(false) as SVGUseElement;
        twin.setAttribute('class', 'fx-live-twin');
        svg.appendChild(twin);
        addCleanup(() => twin.remove());
        cloned++;
      });
      if (cloned) docRoot.classList.add('fx-live-social');
    }

    const hasProps = !!(window.CSS && typeof CSS.registerProperty === 'function');
    if (hasProps) docRoot.classList.add('fx-live-props');
    const eyebrow = $('.process .eyebrow');
    if (eyebrow && !reduce && hasProps) {
      whenVisible(eyebrow, (v) => eyebrow.classList.toggle('fx-live-run', v), '0px');
    }

    docRoot.classList.add('fx-live');
    addCleanup(() => {
      docRoot.classList.remove('fx-live', 'fx-live-social', 'fx-live-props');
    });
  }

  /* ======================================================================
     8. POINTER-REACTIVE NIGHT CLOUDS + DECODE SWEEP ASCII CANVAS
     ====================================================================== */
  function initAscii() {
    const sec = $<HTMLElement>('.process');
    if (!sec || sec.querySelector(':scope > canvas.fx-ascii')) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.className = 'fx-ascii';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('role', 'presentation');
    sec.insertBefore(canvas, sec.firstChild);

    const pointerOn = finePointer && !reduce;
    const CW = 8,
      CH = 14,
      FONT_PX = 11;
    const GLYPHS = " .·,'`:-~=+*#%@/\\|<>^";
    const gi = (ch: string) => GLYPHS.indexOf(ch);
    const LEVELS = ['', ".·.,'", '·:.-', ':-~:', '-=~+', '=+*~', '+*=#', '*#+%', '#%*@'].map((s) =>
      Array.from(s).map(gi)
    );
    const NLEV = LEVELS.length - 1;
    const G_DOT = gi('·'),
      G_PLUS = gi('+'),
      G_STAR = gi('*');
    const SCRAMBLE = Array.from(':-~=+*#%/\\|<>^').map(gi);
    const TINTS = [
      [255, 255, 255],
      [190, 216, 245],
      [120, 180, 250],
      [40, 148, 249],
      [69, 160, 249],
      [98, 172, 250],
      [120, 184, 251],
      [140, 196, 251],
    ];
    const A_SCALE = 80,
      A_MIN = 0.112,
      A_MAX = 0.29,
      CALM_MIN = 0.12,
      CALM_PAD = 14,
      CALM_FEATHER = 70;
    const POINTER_R = 150,
      DECODE_DUR = 1.4,
      DECODE_BAND = 220,
      DECODE_JIT = 70;

    const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const smooth = (a: number, b: number, v: number) => {
      const t = clamp01((v - a) / (b - a));
      return t * t * (3 - 2 * t);
    };
    const hash = (n: number) => {
      n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
      n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const hash2 = (a: number, b: number) => hash(Math.imul(a, 0x27d4eb2d) ^ Math.imul(b + 0x165667b1, 0x9e3779b1));

    const makeNoise = (seed: number) => {
      const p = new Uint8Array(256);
      for (let i = 0; i < 256; i++) p[i] = i;
      for (let i = 255; i > 0; i--) {
        const j = Math.floor(hash2(seed, i) * (i + 1));
        const t = p[i];
        p[i] = p[j];
        p[j] = t;
      }
      const perm = new Uint8Array(512),
        pm = new Uint8Array(512);
      for (let i = 0; i < 512; i++) {
        perm[i] = p[i & 255];
        pm[i] = (perm[i] % 12) * 3;
      }
      const G = new Float32Array([
        1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1,
        0, -1, -1,
      ]);
      const F3 = 1 / 3,
        G3 = 1 / 6;
      return (x: number, y: number, z: number) => {
        const s = (x + y + z) * F3;
        const i = Math.floor(x + s),
          j = Math.floor(y + s),
          k = Math.floor(z + s);
        const t = (i + j + k) * G3;
        const x0 = x - i + t,
          y0 = y - j + t,
          z0 = z - k + t;
        let i1 = 0,
          j1 = 0,
          k1 = 0,
          i2 = 0,
          j2 = 0,
          k2 = 0;
        if (x0 >= y0) {
          if (y0 >= z0) {
            i1 = 1;
            i2 = 1;
            j2 = 1;
          } else if (x0 >= z0) {
            i1 = 1;
            i2 = 1;
            k2 = 1;
          } else {
            k1 = 1;
            i2 = 1;
            k2 = 1;
          }
        } else if (y0 < z0) {
          k1 = 1;
          j2 = 1;
          k2 = 1;
        } else if (x0 < z0) {
          j1 = 1;
          j2 = 1;
          k2 = 1;
        } else {
          j1 = 1;
          i2 = 1;
          j2 = 1;
        }
        const x1 = x0 - i1 + G3,
          y1 = y0 - j1 + G3,
          z1 = z0 - k1 + G3;
        const x2 = x0 - i2 + 2 * G3,
          y2 = y0 - j2 + 2 * G3,
          z2 = z0 - k2 + 2 * G3;
        const x3 = x0 - 1 + 3 * G3,
          y3 = y0 - 1 + 3 * G3,
          z3 = z0 - 1 + 3 * G3;
        const ii = i & 255,
          jj = j & 255,
          kk = k & 255;
        let n = 0;
        let q = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
        if (q > 0) {
          const g = pm[ii + perm[jj + perm[kk]]];
          q *= q;
          n += q * q * (G[g] * x0 + G[g + 1] * y0 + G[g + 2] * z0);
        }
        q = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
        if (q > 0) {
          const g = pm[ii + i1 + perm[jj + j1 + perm[kk + k1]]];
          q *= q;
          n += q * q * (G[g] * x1 + G[g + 1] * y1 + G[g + 2] * z1);
        }
        q = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
        if (q > 0) {
          const g = pm[ii + i2 + perm[jj + j2 + perm[kk + k2]]];
          q *= q;
          n += q * q * (G[g] * x2 + G[g + 1] * y2 + G[g + 2] * z2);
        }
        q = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
        if (q > 0) {
          const g = pm[ii + 1 + perm[jj + 1 + perm[kk + 1]]];
          q *= q;
          n += q * q * (G[g] * x3 + G[g + 1] * y3 + G[g + 2] * z3);
        }
        return 32 * n;
      };
    };

    const noise = makeNoise(1931);
    let W = 0,
      H = 0,
      dpr = 1,
      cols = 0,
      rows = 0,
      n = 0,
      sw = 0,
      sh = 0,
      oxd = 0,
      oyd = 0;
    let cx = new Float32Array(0),
      cy = new Float32Array(0),
      calm = new Float32Array(0),
      star = new Float32Array(0),
      jit = new Float32Array(0),
      dith = new Float32Array(0),
      vari = new Float32Array(0),
      V = new Float32Array(0),
      E = new Float32Array(0),
      prev = new Uint16Array(0);
    let atlas: HTMLCanvasElement | null = null,
      atlasKey = '';
    let secLeft = 0,
      secDocTop = 0,
      visible = false,
      raf = 0,
      last = 0,
      time = 41.7,
      frameNo = 0,
      curAlpha = -1,
      ready = false,
      needFull = true;
    let decodeAt = reduce ? Infinity : -1,
      decodeDone = reduce;
    let spx = 0,
      spy = 0,
      hasPtr = false,
      pAmt = 0,
      eLive = false;
    let blocks: number[][] = [];

    const buildAtlas = () => {
      const key = `${sw}x${sh}@${dpr}`;
      if (atlas && atlasKey === key) return;
      atlas = atlas || document.createElement('canvas');
      atlas.width = sw * GLYPHS.length;
      atlas.height = sh * TINTS.length;
      const a = atlas.getContext('2d')!;
      a.clearRect(0, 0, atlas.width, atlas.height);
      a.font = `400 ${FONT_PX * dpr}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
      a.textAlign = 'center';
      a.textBaseline = 'middle';
      for (let t = 0; t < TINTS.length; t++) {
        a.fillStyle = `rgb(${TINTS[t][0]},${TINTS[t][1]},${TINTS[t][2]})`;
        for (let g = 1; g < GLYPHS.length; g++) a.fillText(GLYPHS[g], g * sw + sw / 2, t * sh + sh / 2 + 0.5 * dpr);
      }
      atlasKey = key;
    };

    const measureCalm = () => {
      const r = sec.getBoundingClientRect();
      secLeft = r.left;
      secDocTop = r.top + window.scrollY;
      blocks = Array.from(sec.querySelectorAll('.eyebrow, h2, .aside, .step'))
        .map((el) => {
          const b = el.getBoundingClientRect();
          return [b.left - r.left - CALM_PAD, b.top - r.top - CALM_PAD, b.right - r.left + CALM_PAD, b.bottom - r.top + CALM_PAD];
        })
        .filter((b) => b[2] > b[0] && b[3] > b[1]);
      for (let i = 0; i < n; i++) {
        const x = cx[i],
          y = cy[i];
        let m = 1;
        for (let k = 0; k < blocks.length; k++) {
          const b = blocks[k];
          const dx = x < b[0] ? b[0] - x : x > b[2] ? x - b[2] : 0;
          const dy = y < b[1] ? b[1] - y : y > b[3] ? y - b[3] : 0;
          const v = CALM_MIN + (1 - CALM_MIN) * smooth(0, CALM_FEATHER, Math.hypot(dx, dy));
          if (v < m) m = v;
        }
        const ex = Math.min(x, W - x),
          ey = Math.min(y, H - y);
        m *= 0.55 + 0.45 * smooth(0, 56, Math.min(ex, ey));
        calm[i] = m;
      }
      needFull = true;
    };

    const rebuild = (w: number, h: number) => {
      W = w;
      H = h;
      dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      sw = Math.round(CW * dpr);
      sh = Math.round(CH * dpr);
      const bw = Math.max(1, Math.round(W * dpr)),
        bh = Math.max(1, Math.round(H * dpr));
      canvas.width = bw;
      canvas.height = bh;
      curAlpha = -1;
      cols = Math.max(0, Math.floor(bw / sw));
      rows = Math.max(0, Math.floor(bh / sh));
      oxd = Math.floor((bw - cols * sw) / 2);
      oyd = Math.floor((bh - rows * sh) / 2);
      n = cols * rows;
      cx = new Float32Array(n);
      cy = new Float32Array(n);
      calm = new Float32Array(n);
      star = new Float32Array(n);
      jit = new Float32Array(n);
      dith = new Float32Array(n);
      vari = new Float32Array(n);
      V = new Float32Array(n);
      E = new Float32Array(n);
      prev = new Uint16Array(n);
      eLive = false;
      for (let r = 0, i = 0; r < rows; r++) {
        const rowJ = noise(r * 0.11, 4.7, 9.1) * DECODE_JIT;
        for (let c = 0; c < cols; c++, i++) {
          cx[i] = (oxd + c * sw + sw / 2) / dpr;
          cy[i] = (oyd + r * sh + sh / 2) / dpr;
          if (hash2(c + 7, r + 131) < 0.013) {
            const k = hash2(r * 31 + 5, c * 17 + 3);
            star[i] = (k < 0.68 ? 1 : k < 0.9 ? 2 : 3) + hash2(c, r * 7 + 11) * 0.999;
          }
          jit[i] = rowJ + (hash2(c * 3 + 1, r * 5 + 2) - 0.5) * 36;
          dith[i] = (hash2(c, r) - 0.5) * 0.07;
          vari[i] = hash2(r * 13 + 7, c * 29 + 1);
        }
      }
      buildAtlas();
      measureCalm();
      ready = n > 0;
    };

    const field = (i: number, t: number) => {
      const x = cx[i] * (1 / 340),
        y = cy[i] * (1 / 300),
        z = t * 0.011;
      const w = noise(x * 0.45 + 7.1, y * 0.45 - 3.3, z * 0.6);
      const X = x + w * 0.9 + t * 0.0065,
        Y = y + w * 0.5;
      const n2 = noise(X * 2.1 + 11.7, Y * 2.1 - 5.1, z * 1.15),
        n3 = noise(X * 4.4 - 3.4, Y * 4.4 + 9.2, z * 1.3);
      const f = noise(X, Y, z) * 0.62 + (Math.abs(n2) * 2 - 0.7) * 0.24 + (Math.abs(n3) * 2 - 0.7) * 0.12;
      return smooth(-0.12, 0.6, f) * (0.8 + 0.2 * w);
    };

    const shimmer = (i: number, slot: number, dens: number) => {
      const h = hash2(i + 13, slot);
      if (h < 0.18) return SCRAMBLE[(hash2(i + 29, slot) * SCRAMBLE.length) | 0];
      const lvl = Math.max(1, Math.min(NLEV, 1 + (((dens + (hash2(i + 5, slot) - 0.5) * 0.45) * NLEV) | 0)));
      const lv = LEVELS[lvl];
      return lv[((h * 977) % 1 * lv.length) | 0];
    };

    const renderFrame = (dt: number, full: boolean) => {
      if (!ready || !atlas) return;
      const t = time;
      frameNo++;
      if (full) needFull = true;

      let decoding = false,
        front = 0;
      if (!decodeDone) {
        if (decodeAt < 0) {
          if (needFull) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            prev.fill(0);
            needFull = false;
          }
          return;
        }
        const p = clamp01((t - decodeAt) / DECODE_DUR);
        const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        front = -DECODE_JIT + (W + DECODE_BAND + DECODE_JIT * 2) * e;
        decoding = p < 1;
        if (!decoding) decodeDone = true;
      }

      if (pointerOn) {
        const lx = pointer.x - secLeft,
          ly = pointer.y - (secDocTop - scrollState.y);
        const inside = pointer.active && lx >= -40 && ly >= -40 && lx <= W + 40 && ly <= H + 40;
        if (inside) {
          if (!hasPtr) {
            spx = lx;
            spy = ly;
            hasPtr = true;
          }
          const k = 1 - Math.pow(0.0008, dt);
          spx += (lx - spx) * k;
          spy += (ly - spy) * k;
        } else {
          hasPtr = false;
        }
        pAmt += ((inside ? 1 : 0) - pAmt) * (1 - Math.pow(inside ? 0.02 : 0.004, dt));
        if (pAmt < 0.002) pAmt = 0;
        if (eLive) {
          const decay = Math.pow(0.06, dt);
          let any = false;
          for (let i = 0; i < n; i++) {
            const e = E[i];
            if (e) {
              const d = e * decay;
              E[i] = d < 0.004 ? 0 : d;
              any = true;
            }
          }
          eLive = any;
        }
        if (pAmt > 0 && hasPtr && decodeDone) {
          const R = POINTER_R,
            R2 = R * R;
          const c0 = Math.max(0, Math.floor(((spx - R) * dpr - oxd) / sw)),
            c1 = Math.min(cols - 1, Math.ceil(((spx + R) * dpr - oxd) / sw));
          const r0 = Math.max(0, Math.floor(((spy - R) * dpr - oyd) / sh)),
            r1 = Math.min(rows - 1, Math.ceil(((spy + R) * dpr - oyd) / sh));
          for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
              const i = r * cols + c,
                dx = cx[i] - spx,
                dy = cy[i] - spy,
                d2 = dx * dx + dy * dy;
              if (d2 >= R2) continue;
              const s = 1 - Math.sqrt(d2) / R;
              const f = s * s * (3 - 2 * s) * pAmt;
              if (f > E[i]) {
                E[i] = f;
                eLive = true;
              }
            }
          }
        }
      }

      if (needFull) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        prev.fill(0);
        needFull = false;
        full = true;
      }

      const parity = full ? -1 : frameNo & 1;
      for (let r = 0, i = 0; r < rows; r++) {
        const refresh = parity < 0 || (r & 1) === parity;
        const y = oyd + r * sh;
        for (let c = 0; c < cols; c++, i++) {
          if (refresh) V[i] = field(i, t);
          const cm = calm[i];
          const rim = r > 1 ? clamp01((V[i] - V[i - 2 * cols]) * 2.2) : 0;
          const v = (V[i] + rim * 0.07) * cm + dith[i];
          const vg = v <= 0.1 ? 0 : Math.pow((v - 0.1) / 0.9, 1.25);
          let g = 0;
          if (v > 0.1) {
            const lv = LEVELS[Math.min(NLEV, 1 + Math.floor(vg * NLEV))];
            g = lv[(vari[i] * lv.length) | 0];
          }
          let a = g ? (A_MIN + (A_MAX - A_MIN) * Math.pow(Math.min(1, vg * 1.05 + rim * 0.4), 0.85)) * (0.5 + 0.5 * cm) : 0;
          let tint = 0;
          const quiet = 0.25 + 0.75 * cm;

          const st = star[i];
          if (st && V[i] < 0.42) {
            const kind = st | 0,
              ph = st - kind;
            const sky = 1 - V[i] / 0.42;
            const tw = Math.pow(0.5 + 0.5 * Math.sin(t * (0.6 + ph * 1.3) + ph * 40), 6);
            const sa = (0.24 + 0.3 * tw + (kind === 3 ? 0.06 : 0)) * sky * (0.35 + 0.65 * cm);
            if (sa > a) {
              a = sa;
              g = kind === 1 ? G_DOT : kind === 2 ? (tw > 0.55 ? G_STAR : G_PLUS) : tw > 0.4 ? G_STAR : G_PLUS;
            }
          }

          if (decoding) {
            const d = front - cx[i] - jit[i];
            if (d < 0) {
              g = 0;
              a = 0;
            } else if (d < DECODE_BAND) {
              const k = d / DECODE_BAND;
              const slot = Math.floor(t * 18 + jit[i] * 0.37);
              if (hash2(i, slot) < (1 - k) * 0.95 && hash2(i * 7 + 3, 17) < 0.86 - 0.3 * k) {
                g = shimmer(i, slot, 0.15 + 0.42 * (1 - k) + V[i] * 0.35);
                a = Math.max(a * k, (0.12 + 0.34 * (1 - k) * (1 - k)) * quiet);
              }
            }
          }

          const e = E[i];
          if (e) {
            const slot = Math.floor(t * 10 + hash2(i, 3) * 10);
            const ee = Math.pow(e, 0.85);
            if (hash2(i, slot) < ee * 0.9) {
              g = shimmer(i, slot, 0.15 + e * 0.75);
              a = Math.max(a, (0.1 + 0.62 * ee) * quiet);
            } else if (g) {
              a = a + (0.6 - a) * ee * 0.7 * quiet;
            }
            tint = Math.min(7, Math.round(ee * 7.4));
          }

          let L = g ? Math.round(a * A_SCALE) : 0;
          if (L < 2) {
            L = 0;
            g = 0;
          } else if (L > 63) {
            L = 63;
          }
          const key = g ? g | (tint << 6) | (L << 9) : 0;
          if (key === prev[i]) continue;
          prev[i] = key;
          const x = oxd + c * sw;
          ctx.clearRect(x, y, sw, sh);
          if (g) {
            const al = L / A_SCALE;
            if (al !== curAlpha) {
              ctx.globalAlpha = al;
              curAlpha = al;
            }
            ctx.drawImage(atlas, g * sw, tint * sh, sw, sh, x, y, sw, sh);
          }
        }
      }
    };

    const FRAME_MS = 1000 / (finePointer ? 30 : 24);
    const shouldRun = () => !disposed && !reduce && ready && visible && !document.hidden && decodeAt >= 0;
    const tick = (nowT: number) => {
      raf = 0;
      if (!shouldRun()) return;
      raf = requestAnimationFrame(tick);
      const el = nowT - last;
      if (el < FRAME_MS - 2) return;
      last = nowT;
      const dt = Math.min(el, 100) / 1000;
      time += dt;
      renderFrame(dt, false);
    };
    const updateLoop = () => {
      if (shouldRun()) {
        if (!raf) {
          last = performance.now() - FRAME_MS;
          raf = requestAnimationFrame(tick);
        }
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    if (!reduce) {
      let armed = false;
      const arm = () => {
        if (armed || disposed) return;
        armed = true;
        const io = new IntersectionObserver(
          (entries) => {
            if (!entries.some((en) => en.isIntersecting)) return;
            io.disconnect();
            if (decodeAt < 0) {
              measureCalm();
              decodeAt = time;
              updateLoop();
            }
          },
          { rootMargin: '0px 0px -28% 0px', threshold: 0 }
        );
        io.observe(sec);
        addCleanup(() => io.disconnect());
      };
      addCleanup(once('intro:done', arm));
      const fallbackT = window.setTimeout(arm, 7000);
      addCleanup(() => clearTimeout(fallbackT));
    }

    const ro = new ResizeObserver(() => {
      if (disposed) return;
      rebuild(sec.clientWidth, sec.clientHeight);
      renderFrame(0, true);
      updateLoop();
    });
    ro.observe(sec);
    whenVisible(sec, (v) => {
      visible = v;
      if (v && pointerOn) measureCalm();
      updateLoop();
    }, '160px');
    addCleanup(on('visibility', updateLoop));

    rebuild(sec.clientWidth, sec.clientHeight);
    renderFrame(0, true);
    updateLoop();
    docRoot.classList.add('fx-ascii');

    addCleanup(() => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.remove();
      docRoot.classList.remove('fx-ascii');
    });
  }

  /* ======================================================================
     BOOT ALL MODULES & RETURN HANDLE
     ====================================================================== */
  initHeroGL();
  initNav();
  initMarquee();
  initCursor();
  initLive();
  initReveals();
  initAscii();
  initIntro();

  const cleanup = () => {
    disposed = true;
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
    bus.clear();
    emitted.clear();
    docRoot.classList.remove(
      'kiwa-landing-on',
      'is-ready',
      'is-loading',
      'fx-intro-mounted',
      'fx-intro-run',
      'is-locked',
      'has-cursor',
      'fx-reveals',
      'fx-live',
      'fx-live-social',
      'fx-live-props',
      'fx-ascii',
      'fx-smooth',
      'lenis',
      'lenis-smooth',
      'lenis-stopped'
    );
  };

  return {
    cleanup,
    beforeTabSwap: () => emit('app:tab:beforeSwap', {}),
    afterTabSwap: () => emit('app:tab:afterSwap', {}),
    notifyMenu: (open: boolean) => emit('app:menu', { open }),
    notifySubscribeError: () => emit('app:subscribe-error', {}),
    notifySubscribeOk: () => emit('app:subscribe', { ok: true }),
  };
}
