import React, { useEffect, useRef } from 'react';

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Hero Edge-Wave Ordered-Dither Halftone Canvas
 * Renders subtle #FF4F18 ember streaks along the left/right hero flanks using a 4x4 Bayer matrix,
 * reacting smoothly to mouse movement across the hero container.
 */
export const HeroHalftoneCanvas: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
  fullPage?: boolean;
}> = ({ containerRef, fullPage = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const pointer = { x: -1e4, y: -1e4, tx: -1e4, ty: -1e4, active: false };

    const resize = () => {
      if (fullPage) {
        width = Math.max(1, window.innerWidth);
        height = Math.max(1, window.innerHeight);
      } else {
        const rect = container.getBoundingClientRect();
        width = Math.max(1, Math.floor(rect.width));
        height = Math.max(1, Math.floor(rect.height));
      }
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };

    const onMove = (e: PointerEvent) => {
      if (fullPage) {
        pointer.tx = e.clientX;
        pointer.ty = e.clientY;
      } else {
        const rect = container.getBoundingClientRect();
        pointer.tx = e.clientX - rect.left;
        pointer.ty = e.clientY - rect.top;
      }
      pointer.active = true;
    };

    const onLeave = () => {
      pointer.tx = -1e4;
      pointer.ty = -1e4;
      pointer.active = false;
    };

    resize();
    window.addEventListener('resize', resize);
    const moveTarget: Window | HTMLElement = fullPage ? window : container;
    moveTarget.addEventListener('pointermove', onMove as EventListener);
    moveTarget.addEventListener('pointerleave', onLeave as EventListener);

    const draw = (now: number) => {
      const tSec = reducedMotion ? 0 : now * 0.001;
      pointer.x += (pointer.tx - pointer.x) * 0.14;
      pointer.y += (pointer.ty - pointer.y) * 0.14;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cell = 4;
      const dot = 3;
      const cols = Math.ceil(width / cell);
      const rows = Math.ceil(height / cell);
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      const hoverRadius = Math.max(130, Math.min(210, width * 0.15));

      ctx.fillStyle = '#ff4f18';

      for (let col = 0; col < cols; col++) {
        const px = col * cell;
        const normX = px / Math.max(1, width);
        // Stronger on left & right outer 36%, subtle fade in center behind H1/URL dock
        const edgeFactor = Math.max(0, 1 - Math.abs(normX - 0.5) * 2.08);
        const flank = 1 - Math.pow(edgeFactor, 1.35);
        const colSeed = 0.3 + 0.7 * fract(Math.sin(col * 12.9898) * 43758.5453);
        const waveY =
          Math.sin(col * 0.14 + tSec * 0.65) * 0.16 +
          Math.cos(col * 0.07 - tSec * 0.4) * 0.1;

        for (let row = 0; row < rows; row++) {
          const py = row * cell;
          const normY = py / Math.max(1, height);
          const verticalEnv = Math.max(0, 1 - Math.abs(normY - (0.48 + waveY)) * 1.45);
          let density = flank * verticalEnv * colSeed * 0.72;

          let hoverBoost = 0;
          if (pointer.x > -5000) {
            const dist = Math.hypot(px - pointer.x, py - pointer.y);
            if (dist < hoverRadius) {
              const k = 1 - dist / hoverRadius;
              hoverBoost = k * k * 0.92;
              density = Math.max(density, hoverBoost * (0.45 + 0.55 * colSeed));
            }
          }

          if (density <= 0.04) continue;
          const threshold = (BAYER_4X4[(row & 3) * 4 + (col & 3)] + 0.5) / 16;
          if (density > threshold) {
            const baseAlpha = isLight ? 0.22 : 0.3;
            ctx.globalAlpha = Math.min(0.95, baseAlpha + hoverBoost * 0.65);
            ctx.fillRect(px, py, dot, dot);
          }
        }
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      moveTarget.removeEventListener('pointermove', onMove as EventListener);
      moveTarget.removeEventListener('pointerleave', onLeave as EventListener);
    };
  }, [containerRef, fullPage]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        fullPage
          ? 'pointer-events-none fixed inset-0 z-0 size-full'
          : 'pointer-events-none absolute inset-0 size-full'
      }
    />
  );
};

interface FooterDot {
  x: number;
  y: number;
  f: number;
}

/**
 * Interactive Footer DotField Serif Wordmark
 * Samples rendered Instrument Serif text into a dot matrix. Dots rest softly at 0.3 alpha,
 * then glow #FF4F18, scale up 2.4x, and repel smoothly away from the user's cursor.
 */
export const FooterDotWordmarkCanvas: React.FC<{
  text?: string;
  footerRef: React.RefObject<HTMLElement | null>;
}> = ({ text = 'Kiwa Studio', footerRef }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const pointerTarget = footerRef.current || wrap;
    if (!wrap || !canvas || !pointerTarget) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let dots: FooterDot[] = [];
    let gap = 6;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let pointerX = -1e4;
    let pointerY = -1e4;
    let rafId = 0;
    let cancelled = false;

    const rebuildDots = async () => {
      if (document.fonts?.ready) {
        await document.fonts.ready;
      }
      if (cancelled) return;

      const rect = wrap.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);

      gap = Math.max(5, Math.round(width / 230));
      const off = document.createElement('canvas');
      off.width = width;
      off.height = height;
      const octx = off.getContext('2d');
      if (!octx) return;

      const computedStyle = getComputedStyle(wrap);
      const serifFamily =
        computedStyle.getPropertyValue('--lv-serif').trim() ||
        '"Instrument Serif", Georgia, serif';

      const lines = width < 640 ? text.split(' ') : [text];
      octx.font = `400 100px ${serifFamily}`;
      const maxWidthFit = Math.min(
        ...lines.map((l) => (100 * (width * 0.94)) / Math.max(1, octx.measureText(l).width))
      );
      const fontSize = Math.max(36, Math.min(maxWidthFit, (height * 0.92) / lines.length));

      octx.fillStyle = '#000000';
      octx.font = `400 ${fontSize}px ${serifFamily}`;
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';

      const lineHeight = fontSize * 0.94;
      const startY = height / 2 - ((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, idx) => {
        octx.fillText(line, width / 2, startY + idx * lineHeight);
      });

      const img = octx.getImageData(0, 0, width, height).data;
      const nextDots: FooterDot[] = [];
      for (let y = Math.floor(gap / 2); y < height; y += gap) {
        for (let x = Math.floor(gap / 2); x < width; x += gap) {
          const alpha = img[(y * width + x) * 4 + 3];
          if (alpha > 128) {
            nextDots.push({ x, y, f: 0 });
          }
        }
      }
      dots = nextDots;
      scheduleRender();
    };

    const renderFrame = () => {
      rafId = 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const radius = Math.max(70, Math.min(width, 1400) / 9);
      const baseR = gap * 0.32;
      const restingColor = getComputedStyle(wrap).color || '#f4f5f7';
      let needsMoreFrames = false;

      // Pass 1: Resting dots batched cleanly
      ctx.fillStyle = restingColor;
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const dist = pointerX > -5000 ? Math.hypot(d.x - pointerX, d.y - pointerY) : Infinity;
        const target = dist < radius ? Math.max(0, 1 - dist / radius) : 0;
        if (reducedMotion) {
          d.f = target;
        } else {
          d.f += (target - d.f) * 0.16;
          if (Math.abs(target - d.f) > 0.005) needsMoreFrames = true;
        }
        if (d.f < 0.02) {
          ctx.moveTo(d.x + baseR, d.y);
          ctx.arc(d.x, d.y, baseR, 0, Math.PI * 2);
        }
      }
      ctx.fill();

      // Pass 2: Cursor-activated Radiant Orange bloom + radial repulsion dots
      ctx.fillStyle = '#ff4f18';
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const t = d.f;
        if (t < 0.02) continue;

        const dx = d.x - pointerX;
        const dy = d.y - pointerY;
        const dist = Math.max(0.001, Math.hypot(dx, dy));
        const push = t * gap * 0.9;
        const rx = d.x + (dx / dist) * push;
        const ry = d.y + (dy / dist) * push;
        const rr = baseR * (1 + t * 1.4);

        ctx.globalAlpha = Math.min(1, 0.3 + t * 0.7);
        ctx.beginPath();
        ctx.arc(rx, ry, rr, 0, Math.PI * 2);
        ctx.fill();
      }

      if (needsMoreFrames) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const scheduleRender = () => {
      if (!rafId) rafId = requestAnimationFrame(renderFrame);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = wrap.getBoundingClientRect();
      pointerX = e.clientX - rect.left;
      pointerY = e.clientY - rect.top;
      scheduleRender();
    };

    const onPointerLeave = () => {
      pointerX = -1e4;
      pointerY = -1e4;
      scheduleRender();
    };

    const ro = new ResizeObserver(() => rebuildDots());
    ro.observe(wrap);
    pointerTarget.addEventListener('pointermove', onPointerMove);
    pointerTarget.addEventListener('pointerleave', onPointerLeave);
    const onThemeObserver = new MutationObserver(() => scheduleRender());
    onThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    rebuildDots();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      onThemeObserver.disconnect();
      pointerTarget.removeEventListener('pointermove', onPointerMove);
      pointerTarget.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [text, footerRef]);

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="relative w-full h-[38vw] sm:h-[clamp(7rem,21vw,18rem)] text-[var(--lv-fg)]"
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full pointer-events-none" />
    </div>
  );
};
