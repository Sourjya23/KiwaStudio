import React, { useEffect, useRef, useState } from 'react';

interface InfoTipProps {
  title: string;
  whatItDoes: string;
  useCase?: string;
  align?: 'left' | 'right' | 'center';
  placement?: 'top' | 'bottom';
  compact?: boolean;
}

/**
 * Compact circular "i" badge that shows simple, everyday English help on hover or click
 * explaining what a Clip Studio tool does to the video clip and when to use it.
 */
export const InfoTip: React.FC<InfoTipProps> = ({
  title,
  whatItDoes,
  useCase,
  align = 'center',
  placement = 'top',
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  const posClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center shrink-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Info about ${title}`}
        aria-expanded={open}
        className={`w-4 h-4 rounded-full border border-[var(--ink)] font-mono-tabular text-[9.5px] font-black leading-none inline-flex items-center justify-center cursor-pointer transition-colors ${
          open ? 'bg-[var(--yellow)] text-[var(--ink)]' : 'bg-white text-[var(--ink)] hover:bg-[var(--yellow)]'
        }`}
      >
        i
      </button>

      {open && (
        <div
          role="tooltip"
          className={`absolute ${placement === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'} z-50 ${
            compact ? 'w-44' : 'w-60'
          } p-2.5 bg-[var(--paper)] border-2 border-[var(--ink)] shadow-[3px_3px_0_#0f0f14] text-left font-sans pointer-events-auto ${posClass}`}
        >
          <div className="font-mono-tabular text-[10px] font-black uppercase text-[var(--ink)] mb-1">
            {title}
          </div>
          <p className="text-[11px] font-semibold text-[var(--ink)] leading-snug">
            {whatItDoes}
          </p>
          {useCase && (
            <p className="mt-1 pt-1 border-t border-[var(--ink)]/20 text-[10.5px] text-[var(--ink-soft)] leading-snug">
              <strong>Use when:</strong> {useCase}
            </p>
          )}
        </div>
      )}
    </span>
  );
};
