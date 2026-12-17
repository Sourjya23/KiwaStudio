import React, { useState } from 'react';
import { Play, X } from 'lucide-react';
import type { FunnelTier, PermissionStatus, Platform, Streamer } from '../types';
import {
  createStreamerFromUrl,
  detectPlatformFromUrl,
  parseChannelNameFromUrl,
} from '../lib/storage';

interface AddStreamerModalProps {
  initialUrl?: string;
  onClose: () => void;
  onAdd: (streamer: Streamer) => void;
}

export const AddStreamerModal: React.FC<AddStreamerModalProps> = ({
  initialUrl = '',
  onClose,
  onAdd,
}) => {
  const [streamUrl, setStreamUrl] = useState(initialUrl);
  const [platform, setPlatform] = useState<Platform>(
    initialUrl ? detectPlatformFromUrl(initialUrl) : 'youtube'
  );
  const [name, setName] = useState(() =>
    initialUrl ? parseChannelNameFromUrl(initialUrl, detectPlatformFromUrl(initialUrl)) : ''
  );
  const [category, setCategory] = useState('');
  const [tier, setTier] = useState<FunnelTier>('hot');
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>('public_rnd');
  const [error, setError] = useState('');

  const handleUrlChange = (val: string) => {
    setStreamUrl(val);
    setError('');
    if (val.trim().length > 4) {
      const detected = detectPlatformFromUrl(val);
      setPlatform(detected);
      if (!name.trim()) {
        setName(parseChannelNameFromUrl(val, detected));
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = streamUrl.trim();
    if (!cleanUrl) {
      setError('Paste a live stream link from YouTube, Twitch, Kick, or Facebook.');
      return;
    }

    const streamer = createStreamerFromUrl(cleanUrl, {
      platform,
      name: name.trim() || parseChannelNameFromUrl(cleanUrl, platform),
      category: category.trim() || 'Live Stream',
      tier,
      permissionStatus,
    });
    onAdd(streamer);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-streamer-title"
    >
      <div className="kiwa-card w-full max-w-lg bg-[var(--paper)] p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-[var(--ink)]">
          <div>
            <span className="kiwa-group-stamp bg-[var(--yellow)] mb-2">Live Stream Ingest</span>
            <h2 id="add-streamer-title" className="font-display text-xl tracking-[-0.5px]">
              Add Live Stream
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 border-2 border-[var(--ink)] bg-white shadow-[2px_2px_0_#0f0f14] flex items-center justify-center hover:bg-[var(--yellow)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="border-2 border-[var(--ink)] bg-[var(--red)] px-3 py-2 text-xs font-bold">
              {error}
            </div>
          )}

          <div>
            <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
              Live Stream Link (YouTube · Twitch · Kick · Facebook)
            </label>
            <input
              type="text"
              autoFocus
              value={streamUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              placeholder="https://youtube.com/watch?v=... or https://twitch.tv/channel"
              className="w-full border-2 border-[var(--ink)] bg-[var(--input)] px-3 py-2.5 text-sm font-semibold"
            />
          </div>

          <div>
            <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
              Platform
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['youtube', 'twitch', 'kick', 'facebook'] as Platform[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPlatform(p)}
                  className={`py-2 text-xs font-extrabold uppercase border-2 border-[var(--ink)] cursor-pointer ${
                    platform === p
                      ? 'bg-[var(--yellow)] shadow-[2px_2px_0_#0f0f14]'
                      : 'bg-white hover:bg-[var(--paper)]'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
                Channel Name (Optional)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Auto-detected from URL"
                className="w-full border-2 border-[var(--ink)] bg-[var(--input)] px-3 py-2 text-sm font-medium"
              />
            </div>

            <div>
              <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
                Topic / Category (Optional)
              </label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Gaming, Podcast, IRL"
                className="w-full border-2 border-[var(--ink)] bg-[var(--input)] px-3 py-2 text-sm font-medium"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
                Monitoring Tier
              </label>
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value as FunnelTier)}
                className="w-full border-2 border-[var(--ink)] bg-[var(--input)] px-2.5 py-2 text-sm font-bold"
              >
                <option value="hot">Hot · Live Player &amp; Auto-Clip</option>
                <option value="warm">Warm · Audio Monitor</option>
                <option value="cold">Cold · Watchlist</option>
              </select>
            </div>
            <div>
              <label className="block font-mono-tabular text-[11px] font-bold uppercase mb-1">
                Credit / Rights Tag
              </label>
              <select
                value={permissionStatus}
                onChange={(e) => setPermissionStatus(e.target.value as PermissionStatus)}
                className="w-full border-2 border-[var(--ink)] bg-[var(--input)] px-2.5 py-2 text-sm font-bold"
              >
                <option value="public_rnd">Public Stream (Auto Credit)</option>
                <option value="consented">Creator Consented</option>
                <option value="restricted">Private / Internal</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t-2 border-[var(--ink)]">
            <button type="button" onClick={onClose} className="kiwa-btn kiwa-btn-white px-4 py-2.5">
              Cancel
            </button>
            <button type="submit" className="kiwa-btn kiwa-btn-yellow px-5 py-2.5">
              <Play className="w-4 h-4 fill-current" />
              <span>Start Live Stream</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
