import React from 'react';
import type { Platform } from '../types';

/**
 * Kiwa Studio Isometric Cube Brand Mark (#FF4F18 Radiant Orange + #F4F5F7 / White)
 */
export const KiwaLogoMark: React.FC<{ className?: string; contained?: boolean }> = ({
  className = 'w-7 h-7 shrink-0',
  contained = true,
}) => (
  <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
    {contained && <rect width="64" height="64" rx="16" fill="#ff4f18" />}
    <g transform={contained ? 'translate(10 8) scale(1.38)' : 'translate(4 2) scale(1.75)'}>
      <path
        d="M16 2.5 L28 9.2 L28 22.8 L16 29.5 L4 22.8 L4 9.2 Z"
        fill="none"
        stroke={contained ? '#ffffff' : 'currentColor'}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M11 7.6 L16 4.8 L21.5 7.9 C23 8.8 23 10.6 21.5 11.5 L16 14.6 L12.2 12.4"
        fill="none"
        stroke={contained ? '#ffffff' : '#ff4f18'}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 19.6 L7.5 13.5 C7.5 11.8 9.1 11.2 10.6 12.1 L14.5 14.3 L14.5 23.8"
        fill="none"
        stroke={contained ? '#ffffff' : '#ff4f18'}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M24.5 12.6 L19.8 15.3 C18.3 16.2 18.3 18.4 19.8 19.3 L24.5 22"
        fill="none"
        stroke={contained ? '#ffffff' : 'currentColor'}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  </svg>
);

export const PlatformSvgIcon: React.FC<{
  platform: Platform | 'instagram' | 'youtube-shorts';
  className?: string;
}> = ({ platform, className = 'w-4 h-4 shrink-0' }) => {
  switch (platform) {
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="2" y="5" width="20" height="14" rx="4" fill="#ff2d2d" stroke="#0f0f14" strokeWidth="1.6" />
          <polygon points="10,9 16,12 10,15" fill="#ffffff" />
        </svg>
      );
    case 'youtube-shorts':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            d="M16.5 3.5c-1.2-.7-2.7-.5-3.8.3L6.2 8.2c-1.4 1-1.9 2.9-1 4.4.4.7 1 1.2 1.7 1.5l-1.2.8c-1.5 1-2 3-1 4.5 1 1.5 3 2 4.5 1l6.5-4.4c1.4-1 1.9-2.9 1-4.4-.4-.7-1-1.2-1.7-1.5l1.2-.8c1.5-1 2-3 1-4.5-.3-.5-.7-.9-1.2-1.2Z"
            fill="#ff2d2d"
            stroke="#0f0f14"
            strokeWidth="1.5"
          />
          <polygon points="10,9.5 15,12 10,14.5" fill="#ffffff" />
        </svg>
      );
    case 'twitch':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            d="M4 3h16v11l-4 4h-4l-3 3v-3H4V3Z"
            fill="#9146ff"
            stroke="#0f0f14"
            strokeWidth="1.6"
          />
          <rect x="10" y="7" width="2" height="5" fill="#ffffff" />
          <rect x="15" y="7" width="2" height="5" fill="#ffffff" />
        </svg>
      );
    case 'kick':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" fill="#53fc18" stroke="#0f0f14" strokeWidth="1.6" />
          <path d="M8 6h3v5l4-5h3.5l-4.5 6 4.5 6H15l-4-5v5H8V6Z" fill="#0f0f14" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#1877f2" stroke="#0f0f14" strokeWidth="1.6" />
          <path
            d="M13.5 19v-6.2h2.1l.3-2.4h-2.4V8.9c0-.7.2-1.2 1.2-1.2h1.3V5.5c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.1-3.2 3.3v1.7H8.8v2.4h2.1V19h2.6Z"
            fill="#ffffff"
          />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" fill="#f6a5d2" stroke="#0f0f14" strokeWidth="1.6" />
          <circle cx="12" cy="12" r="4" fill="none" stroke="#0f0f14" strokeWidth="1.8" />
          <circle cx="17.2" cy="6.8" r="1.2" fill="#0f0f14" />
        </svg>
      );
  }
};

export type EditingToolIconKind =
  | 'split'
  | 'focus'
  | 'fit'
  | 'reframe'
  | 'text'
  | 'sync'
  | 'pause'
  | 'voice'
  | 'beep'
  | 'music'
  | 'cover'
  | 'post';

export const EditingToolSvg: React.FC<{
  kind: EditingToolIconKind;
  className?: string;
}> = ({ kind, className = 'w-9 h-9 shrink-0' }) => {
  switch (kind) {
    case 'split':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="8" y="7" width="20" height="10" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.6" />
          <rect x="8" y="19" width="20" height="10" fill="#70d59b" stroke="#0f0f14" strokeWidth="1.6" />
        </svg>
      );
    case 'focus':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <path d="M9 13V9h4M23 9h4v4M27 23v4h-4M13 27H9v-4" fill="none" stroke="#0f0f14" strokeWidth="2" />
          <circle cx="18" cy="16" r="4" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.6" />
          <path d="M12.5 25c1.2-2.6 3.2-3.8 5.5-3.8s4.3 1.2 5.5 3.8" fill="none" stroke="#0f0f14" strokeWidth="1.8" />
        </svg>
      );
    case 'fit':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="6" y="12" width="24" height="12" fill="#69c9ed" stroke="#0f0f14" strokeWidth="1.6" />
        </svg>
      );
    case 'reframe':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="12" y="6" width="12" height="24" rx="1.5" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.8" />
          <text x="18" y="20" textAnchor="middle" fontSize="6.5" fontWeight="bold" fill="#0f0f14">9:16</text>
        </svg>
      );
    case 'text':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <line x1="9" y1="12" x2="27" y2="12" stroke="#0f0f14" strokeWidth="2.5" />
          <rect x="9" y="17" width="12" height="4" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.4" />
          <line x1="9" y1="25" x2="22" y2="25" stroke="#0f0f14" strokeWidth="2" />
        </svg>
      );
    case 'sync':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="8" y="11" width="3" height="8" fill="#70d59b" stroke="#0f0f14" strokeWidth="1" />
          <rect x="13" y="8" width="3" height="11" fill="#70d59b" stroke="#0f0f14" strokeWidth="1" />
          <rect x="18" y="10" width="3" height="9" fill="#70d59b" stroke="#0f0f14" strokeWidth="1" />
          <rect x="23" y="12" width="3" height="7" fill="#70d59b" stroke="#0f0f14" strokeWidth="1" />
          <rect x="8" y="22" width="18" height="5" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.4" />
        </svg>
      );
    case 'pause':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="8" y="13" width="9" height="10" fill="#70d59b" stroke="#0f0f14" strokeWidth="1.5" />
          <rect x="20" y="13" width="8" height="10" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.5" />
          <line x1="18.5" y1="9" x2="18.5" y2="27" stroke="#ff6654" strokeWidth="2" strokeDasharray="2 2" />
        </svg>
      );
    case 'voice':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="14" y="8" width="8" height="13" rx="4" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.8" />
          <path d="M10 18a8 8 0 0 0 16 0M18 26v4" fill="none" stroke="#0f0f14" strokeWidth="2" />
        </svg>
      );
    case 'beep':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="8" y="13" width="20" height="10" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.6" />
          <text x="18" y="20.5" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0f0f14">* * *</text>
        </svg>
      );
    case 'music':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <path d="M14 23V11l11-2v12" fill="none" stroke="#0f0f14" strokeWidth="2.2" />
          <circle cx="12" cy="24" r="3" fill="#b69bfa" stroke="#0f0f14" strokeWidth="1.6" />
          <circle cx="23" cy="22" r="3" fill="#b69bfa" stroke="#0f0f14" strokeWidth="1.6" />
        </svg>
      );
    case 'cover':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <rect x="11" y="6" width="14" height="24" rx="1.5" fill="#69c9ed" stroke="#0f0f14" strokeWidth="1.6" />
          <rect x="13" y="21" width="10" height="5" fill="#f8db52" stroke="#0f0f14" strokeWidth="1.2" />
        </svg>
      );
    case 'post':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="3" y="3" width="30" height="30" rx="3" fill="#fbfaf5" stroke="#0f0f14" strokeWidth="2" />
          <polygon points="9,18 27,9 21,27 17,20 9,18" fill="#f6a5d2" stroke="#0f0f14" strokeWidth="1.8" />
        </svg>
      );
  }
};
