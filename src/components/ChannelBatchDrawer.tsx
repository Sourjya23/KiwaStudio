import React, { useEffect, useState } from 'react';
import { FolderSearch, ListChecks, Play, RotateCcw, CheckCircle2, Clock } from 'lucide-react';
import type { Platform } from '../types';
import { discoverRealMomentsForStream, formatStreamTime } from '../lib/streamMoments';

interface ChannelVod {
  id: string;
  title: string;
  url: string;
  durationSec: number;
  uploadDate?: string;
  channelName?: string;
}

interface BatchQueueItem extends ChannelVod {
  platform: Platform;
  status: 'pending' | 'scanning' | 'done' | 'error';
  foundCount?: number;
}

interface ChannelBatchDrawerProps {
  onSelectVodUrl: (url: string, channelName?: string) => void;
  onNotify: (msg: string) => void;
}

const QUEUE_KEY = 'kiwa_batch_queue_v1';

export const ChannelBatchDrawer: React.FC<ChannelBatchDrawerProps> = ({
  onSelectVodUrl,
  onNotify,
}) => {
  const [open, setOpen] = useState(false);
  const [channelUrl, setChannelUrl] = useState('');
  const [loadingVods, setLoadingVods] = useState(false);
  const [vods, setVods] = useState<ChannelVod[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchQueue, setBatchQueue] = useState<BatchQueueItem[]>(() => {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      return raw ? (JSON.parse(raw) as BatchQueueItem[]) : [];
    } catch {
      return [];
    }
  });
  const [runningBatch, setRunningBatch] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(batchQueue));
    } catch {}
  }, [batchQueue]);

  const detectPlatform = (u: string): Platform => {
    if (/twitch\.tv/i.test(u)) return 'twitch';
    if (/kick\.com/i.test(u)) return 'kick';
    return 'youtube';
  };

  const handleBrowseChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelUrl.trim()) return;
    setLoadingVods(true);
    try {
      const resp = await fetch('/api/opus/channel-vods', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelUrl: channelUrl.trim(), limit: 12 }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        vods?: ChannelVod[];
        channelName?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.vods) {
        onNotify(json.error || 'Could not fetch channel VOD list.');
        return;
      }
      setVods(json.vods);
      setSelectedIds(new Set(json.vods.slice(0, 3).map((v) => v.id)));
      onNotify(`Loaded ${json.vods.length} VODs from ${json.channelName || 'channel'}.`);
    } finally {
      setLoadingVods(false);
    }
  };

  const handleEnqueueSelected = () => {
    const chosen = vods.filter((v) => selectedIds.has(v.id));
    if (chosen.length === 0) return;
    const plat = detectPlatform(channelUrl);
    setBatchQueue((prev) => {
      const existingUrls = new Set(prev.map((x) => x.url));
      const added: BatchQueueItem[] = chosen
        .filter((v) => !existingUrls.has(v.url))
        .map((v) => ({ ...v, platform: plat, status: 'pending' }));
      return [...prev, ...added];
    });
    onNotify(`Added ${chosen.length} VOD(s) to Overnight Batch Queue.`);
  };

  const handleRunBatchQueue = async () => {
    if (runningBatch) return;
    setRunningBatch(true);
    let wakeLock: { release?: () => Promise<void> } | null = null;
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        wakeLock = await (navigator as unknown as { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock
          .request('screen')
          .catch(() => null);
      }

      const items = batchQueue.filter((item) => item.status === 'pending' || item.status === 'error');
      for (const item of items) {
        setBatchQueue((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, status: 'scanning' } : x))
        );
        try {
          const res = await discoverRealMomentsForStream({
            url: item.url,
            platform: item.platform,
            streamerName: item.channelName || 'Channel VOD',
            maxClips: 8,
            knownDurationSec: item.durationSec || 3600,
          });
          setBatchQueue((prev) =>
            prev.map((x) =>
              x.id === item.id ? { ...x, status: 'done', foundCount: res.moments.length } : x
            )
          );
        } catch {
          setBatchQueue((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, status: 'error' } : x))
          );
        }
      }
      onNotify('Overnight Batch Discovery Queue finished!');
    } finally {
      await wakeLock?.release?.().catch(() => {});
      setRunningBatch(false);
    }
  };

  return (
    <section className="kiwa-card bg-white p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FolderSearch className="w-4 h-4" />
          <span className="font-display text-sm">Channel VOD Browser &amp; Overnight Batch Queue</span>
          {batchQueue.length > 0 && (
            <span className="px-2 py-0.5 text-[10.5px] font-mono-tabular font-black bg-[var(--yellow)] border border-[var(--ink)]">
              {batchQueue.filter((b) => b.status === 'done').length}/{batchQueue.length} Done
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="kiwa-btn kiwa-btn-white px-3 py-1 text-xs font-extrabold"
        >
          {open ? 'Hide Browser' : 'Browse Channel VODs'}
        </button>
      </div>

      {open && (
        <div className="space-y-3 pt-2 border-t-2 border-[var(--ink)]">
          <form onSubmit={handleBrowseChannel} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={channelUrl}
              onChange={(e) => setChannelUrl(e.target.value)}
              placeholder="https://www.youtube.com/@handle or https://twitch.tv/channel"
              className="flex-1 min-w-[220px] border-2 border-[var(--ink)] bg-[var(--input)] px-3 py-1.5 text-xs font-semibold"
            />
            <button
              type="submit"
              disabled={loadingVods}
              className="kiwa-btn kiwa-btn-yellow px-3.5 py-1.5 text-xs font-black"
            >
              {loadingVods ? 'Loading VODs…' : 'Fetch Channel VODs'}
            </button>
          </form>

          {vods.length > 0 && (
            <div className="space-y-2">
              <div className="max-h-44 overflow-y-auto border-2 border-[var(--ink)] divide-y divide-[var(--ink)]/20">
                {vods.map((v) => (
                  <div
                    key={v.id}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs bg-[var(--paper)] hover:bg-white"
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(v.id)}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(v.id);
                            else next.delete(v.id);
                            return next;
                          });
                        }}
                        className="accent-[#0f0f14]"
                      />
                      <span className="font-bold truncate">{v.title}</span>
                    </label>
                    <span className="font-mono-tabular text-[10.5px] text-[var(--muted)] shrink-0">
                      {v.durationSec > 0 ? formatStreamTime(v.durationSec) : 'VOD'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectVodUrl(v.url, v.channelName)}
                      className="px-2 py-0.5 text-[10.5px] font-bold border border-[var(--ink)] bg-white hover:bg-[var(--yellow)] cursor-pointer shrink-0"
                    >
                      Load
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={handleEnqueueSelected}
                className="kiwa-btn kiwa-btn-green px-3 py-1.5 text-xs font-black"
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span>Queue Selected ({selectedIds.size}) for Batch Discovery</span>
              </button>
            </div>
          )}

          {batchQueue.length > 0 && (
            <div className="border-2 border-[var(--ink)] bg-[var(--paper)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-[11px] font-black uppercase">
                  Checkpointed Batch Queue ({batchQueue.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRunBatchQueue}
                    disabled={runningBatch}
                    className="kiwa-btn kiwa-btn-yellow px-2.5 py-1 text-[11px] font-black"
                  >
                    <Play className="w-3 h-3" />
                    <span>{runningBatch ? 'Scanning Queue…' : 'Run / Resume Batch'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchQueue([])}
                    className="kiwa-btn kiwa-btn-white px-2 py-1 text-[11px] font-bold"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                </div>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto text-[11px] font-mono-tabular">
                {batchQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 bg-white border border-[var(--ink)]"
                  >
                    <span className="truncate font-bold flex-1">{item.title}</span>
                    {item.status === 'done' ? (
                      <button
                        type="button"
                        onClick={() => onSelectVodUrl(item.url, item.channelName)}
                        className="inline-flex items-center gap-1 text-[#2b8a3e] font-black underline cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{item.foundCount ?? 0} hits · Load</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[var(--muted)] font-bold">
                        <Clock className="w-3 h-3" />
                        <span>{item.status.toUpperCase()}</span>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
