import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  GitBranch,
  LayoutGrid,
  Loader2,
  MessageSquareText,
  Pencil,
  Play,
  Rows,
  Scissors,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type { ClipDurationBucket, ClipRecord, ClipVerdict, ModelVersion, Platform } from '../types';
import { PlatformSvgIcon } from './KiwaIcons';
import { loadClipBlob } from '../lib/storage';
import { consumeExportQuotaClient } from '../lib/quotaClient';
import { createPortal } from 'react-dom';
import { InfoTip } from './InfoTip';
import { HookCheckModalButton, SyncedClipPlayer } from './OpusSmartTools';

type SortMode = 'virality' | 'uncertain' | 'clusters' | 'newest';
type CardLayoutMode = 'horizontal' | 'grid';

const isEmbedUrl = (url?: string | null): boolean =>
  Boolean(
    url &&
      (url.includes('youtube.com/embed') ||
        url.includes('youtube-nocookie.com/embed') ||
        url.includes('/embed/'))
  );

interface ReviewQueueViewProps {
  clips: ClipRecord[];
  platformFilter: Platform | 'all';
  signalTagFilter: string | 'all';
  queuePreset: 'all' | 'uncertain' | 'good' | 'expiring' | 'bookmarked';
  verdictFilter?: 'all' | ClipVerdict;
  durationFilter?: ClipDurationBucket;
  searchQuery?: string;
  championModel?: ModelVersion;
  onRateClip: (clipId: string, verdict: ClipVerdict) => void;
  onToggleBookmark: (clipId: string) => void;
  onUpdateMetrics?: (clipId: string, views: number, likes: number, shares: number) => void;
  onUpdateClip?: (clipId: string, patch: Partial<ClipRecord>) => void;
  onDeleteClip: (clipId: string) => void;
  trashedCount?: number;
  onRestoreLastTrash?: () => void;
  onOpenStudio: (clipId: string) => void;
  onOpenPricing?: () => void;
  onTrainBaseline?: () => void;
  onResetFilters: () => void;
  onNotify: (msg: string) => void;
}

export const ReviewQueueView: React.FC<ReviewQueueViewProps> = ({
  clips,
  platformFilter,
  signalTagFilter,
  queuePreset,
  verdictFilter = 'all',
  durationFilter = 'all',
  searchQuery = '',
  onRateClip,
  onToggleBookmark,
  onUpdateClip,
  onDeleteClip,
  trashedCount = 0,
  onRestoreLastTrash,
  onOpenStudio,
  onOpenPricing,
  onResetFilters,
  onNotify,
}) => {
  const [sortMode, setSortMode] = useState<SortMode>(
    queuePreset === 'uncertain' ? 'uncertain' : 'virality'
  );
  const [cardLayout, setCardLayout] = useState<CardLayoutMode>('grid');
  const [activeClusterEventId, setActiveClusterEventId] = useState<string | null>(null);

  // Watch video on click in Review section state (Inline & Theater Modal)
  const [activePlayingClipId, setActivePlayingClipId] = useState<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [watchModalClipId, setWatchModalClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [loadedBlobUrls, setLoadedBlobUrls] = useState<Record<string, string>>({});
  const [batchCoverProgress, setBatchCoverProgress] = useState<string | null>(null);
  const [batchHookProgress, setBatchHookProgress] = useState<string | null>(null);
  const [narrativeByClip, setNarrativeByClip] = useState<
    Record<
      string,
      {
        headlineCaption: string;
        socialCaption: string;
        toneLabel: string;
        hashtags: string[];
      }
    >
  >({});
  const [narrativeLoadingId, setNarrativeLoadingId] = useState<string | null>(null);
  const [editingNarrativeId, setEditingNarrativeId] = useState<string | null>(null);
  const [narrativeDraft, setNarrativeDraft] = useState<{
    headlineCaption: string;
    socialCaption: string;
    hashtagsText: string;
  }>({ headlineCaption: '', socialCaption: '', hashtagsText: '' });
  const [showInlineSubEditor, setShowInlineSubEditor] = useState(false);
  const autoEnrichedIdsRef = useRef<Set<string>>(new Set());

  const runNarrativeCaption = async (c: ClipRecord) => {
    setNarrativeLoadingId(c.id);
    try {
      const resp = await fetch('/api/opus/narrative-caption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: c.title,
          streamerName: c.streamerName,
          videoUrl: c.videoUrl,
          captions: c.captions,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: {
          headlineCaption: string;
          socialCaption: string;
          toneLabel: string;
          hashtags: string[];
        };
      };
      if (resp.ok && json.ok && json.result) {
        setNarrativeByClip((prev) => ({ ...prev, [c.id]: json.result! }));
        onNotify(`Story Caption ready (${json.result.toneLabel})`);
      }
    } catch {
      onNotify('Could not generate story post caption right now.');
    } finally {
      setNarrativeLoadingId(null);
    }
  };

  const [coverLoadingId, setCoverLoadingId] = useState<string | null>(null);
  const runQuickShortsCover = async (c: ClipRecord) => {
    setCoverLoadingId(c.id);
    try {
      const preferredHeadline = narrativeByClip[c.id]?.headlineCaption || c.title;
      const resp = await fetch('/api/opus/generate-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clipId: c.id,
          videoUrl: c.videoUrl,
          headline: preferredHeadline,
          captions: c.captions,
          streamerName: c.streamerName,
          style: 'bold-impact',
          aspect: '9:16',
          durationSec: c.durationSec,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        coverUrl?: string;
        error?: string;
      };
      if (resp.ok && json.ok && json.coverUrl) {
        onUpdateClip?.(c.id, { thumbnailUrl: `${json.coverUrl}?t=${Date.now()}` });
        onNotify('Shorts Cover ready! Close this popup to check it on the clip card.');
      } else {
        onNotify(json.error || 'Could not generate Shorts Cover right now.');
      }
    } catch {
      onNotify('Could not generate Shorts Cover right now.');
    } finally {
      setCoverLoadingId(null);
    }
  };

  const isClipHookAndCaptioned = (c: ClipRecord): boolean => {
    const caps = c.captions || [];
    const spokenCount = caps.filter(
      (w) =>
        !String(w.id || '').startsWith('hook_') &&
        !/^\[.*\]$/.test(w.text.trim()) &&
        w.text.trim().length > 0
    ).length;
    return spokenCount >= 2;
  };

  const pendingHookClips = useMemo(
    () => clips.filter((c) => !isClipHookAndCaptioned(c)),
    [clips]
  );

  const enrichClipsBatch = async (targets: ClipRecord[], silent = false) => {
    if (!onUpdateClip || targets.length === 0 || batchHookProgress !== null) return;
    let done = 0;
    for (let i = 0; i < targets.length; i++) {
      const c = targets[i];
      autoEnrichedIdsRef.current.add(c.id);
      setBatchHookProgress(`${i + 1}/${targets.length}`);
      try {
        const resp = await fetch('/api/opus/auto-hook-captions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clipId: c.id,
            title: c.title,
            videoUrl: c.videoUrl,
            durationSec: c.durationSec,
            captions: c.captions,
            hookSummary: c.topTriggerReasons?.[0]?.label,
            viralScore99: c.viralityScore99,
            language: c.captionStyle?.language || 'auto',
            scriptMode: c.captionStyle?.scriptMode || 'native',
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          captions?: ClipRecord['captions'];
          suggestedTitle?: string;
          captionStylePatch?: Partial<ClipRecord['captionStyle']>;
        };
        if (resp.ok && json.ok && Array.isArray(json.captions) && json.captions.length > 0) {
          onUpdateClip(c.id, {
            captions: json.captions,
            ...(json.suggestedTitle && c.title.includes('Moment') ? { title: json.suggestedTitle } : {}),
            ...(json.captionStylePatch
              ? { captionStyle: { ...c.captionStyle, ...json.captionStylePatch } }
              : {}),
          });
          done += 1;
        }
      } catch {
        // Skip failed item cleanly and continue remaining queue clips
      }
    }
    setBatchHookProgress(null);
    if (!silent && done > 0) {
      onNotify(`Generated context-aware trendy Hooks + Captions for ${done}/${targets.length} clips before editing!`);
    }
  };

  useEffect(() => {
    if (!onUpdateClip || batchHookProgress !== null) return;
    const unenriched = clips.filter(
      (c) => !autoEnrichedIdsRef.current.has(c.id) && !isClipHookAndCaptioned(c)
    );
    if (unenriched.length === 0) return;
    void enrichClipsBatch(unenriched, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips.length, Boolean(onUpdateClip)]);

  const handleBatchGenerateCovers = async () => {
    if (!onUpdateClip || batchCoverProgress !== null) return;
    const targets = clips.filter((c) => !c.thumbnailUrl || !c.thumbnailUrl.includes('_cover.jpg'));
    const list = targets.length > 0 ? targets : clips;
    if (list.length === 0) return;

    let done = 0;
    for (const c of list) {
      setBatchCoverProgress(`${done + 1}/${list.length}`);
      try {
        const resp = await fetch('/api/opus/generate-cover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clipId: c.id,
            videoUrl: c.videoUrl,
            captions: c.captions,
            hookSummary: c.topTriggerReasons?.[0]?.label,
            badgeText: `${c.viralityScore99} VIRAL`,
            streamerName: c.streamerName,
            style: 'bold-impact',
            aspect: '9:16-4k',
            durationSec: c.durationSec,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; coverUrl?: string };
        if (resp.ok && json.ok && json.coverUrl) {
          onUpdateClip(c.id, { thumbnailUrl: json.coverUrl });
          done += 1;
        }
      } catch {
        // Continue remaining clips
      }
    }
    setBatchCoverProgress(null);
    onNotify(`Generated ${done}/${list.length} dedicated 4K English cover thumbnails!`);
  };
  const watchModalClip = useMemo(
    () => (watchModalClipId ? clips.find((c) => c.id === watchModalClipId) ?? null : null),
    [clips, watchModalClipId]
  );

  useEffect(() => {
    if (!watchModalClipId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWatchModalClipId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [watchModalClipId]);

  useEffect(() => {
    return () => {
      Object.values(loadedBlobUrls).forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
    };
  }, [loadedBlobUrls]);

  const handlePlayClip = async (clip: ClipRecord, openModal = false) => {
    let videoSrc = clip.videoUrl;
    const isStaleBlobUrl = typeof videoSrc === 'string' && videoSrc.startsWith('blob:') && !loadedBlobUrls[clip.id];
    if (!videoSrc || isStaleBlobUrl) {
      if (!loadedBlobUrls[clip.id]) {
        const blob = await loadClipBlob(clip.id);
        if (blob) {
          videoSrc = URL.createObjectURL(blob);
          setLoadedBlobUrls((prev) => ({ ...prev, [clip.id]: videoSrc! }));
        }
      } else {
        videoSrc = loadedBlobUrls[clip.id];
      }
    }
    if (openModal) {
      setWatchModalClipId(clip.id);
    } else {
      setActivePlayingClipId((prev) => (prev === clip.id ? null : clip.id));
    }
  };

  useEffect(() => {
    if (!watchModalClip) return;
    const cid = watchModalClip.id;
    if (!loadedBlobUrls[cid]) {
      loadClipBlob(cid).then((blob) => {
        if (blob) {
          const u = URL.createObjectURL(blob);
          setLoadedBlobUrls((prev) => ({ ...prev, [cid]: u }));
        }
      });
    }
  }, [watchModalClip, loadedBlobUrls]);

  const labeledStats = useMemo(() => {
    const good = clips.filter((c) => c.label === 'good').length;
    const bad = clips.filter((c) => c.label === 'bad').length;
    const unreviewed = clips.filter((c) => c.label === 'unreviewed').length;
    const totalLabeled = good + bad;
    const approvalRate = totalLabeled > 0 ? Math.round((good / totalLabeled) * 100) : 0;
    return { good, bad, unreviewed, totalLabeled, approvalRate };
  }, [clips]);

  const filteredClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = clips.filter((c) => {
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (verdictFilter !== 'all' && c.label !== verdictFilter) return false;
      if (queuePreset === 'good' && c.label !== 'good') return false;
      if (queuePreset === 'bookmarked' && !c.isBookmarked) return false;
      if (queuePreset === 'expiring' && !c.expiresAt) return false;
      if (queuePreset === 'uncertain' && c.uncertaintyScore < 0.45) return false;
      if (
        signalTagFilter !== 'all' &&
        !c.topTriggerReasons.some((r) => r.category === signalTagFilter)
      ) {
        return false;
      }
      if (q && !`${c.title} ${c.streamerName} ${c.platform}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const effectiveSort: SortMode = queuePreset === 'uncertain' ? 'uncertain' : sortMode;
    return [...list].sort((a, b) => {
      if (effectiveSort === 'uncertain') return b.uncertaintyScore - a.uncertaintyScore;
      if (effectiveSort === 'clusters') {
        const ac = a.eventId ? 1 : 0;
        const bc = b.eventId ? 1 : 0;
        if (bc !== ac) return bc - ac;
        return b.viralityScore99 - a.viralityScore99;
      }
      if (effectiveSort === 'newest') return b.createdAt - a.createdAt;
      return b.viralityScore99 - a.viralityScore99;
    });
  }, [clips, platformFilter, verdictFilter, queuePreset, signalTagFilter, searchQuery, sortMode]);

  // Phase 4: Keyboard-First Triage (J/K or ↑/↓ select, Space play, A Good, B Bad, E Studio, X Trash)
  useEffect(() => {
    if (watchModalClipId || filteredClips.length === 0) return;
    const onTriageKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const clampedIdx = Math.max(0, Math.min(filteredClips.length - 1, focusedIndex));
      const focusedClip = filteredClips[clampedIdx];
      if (!focusedClip) return;

      const k = e.key.toLowerCase();
      if (k === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex((idx) => Math.min(filteredClips.length - 1, idx + 1));
      } else if (k === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex((idx) => Math.max(0, idx - 1));
      } else if (e.key === ' ') {
        e.preventDefault();
        setActivePlayingClipId((cur) => (cur === focusedClip.id ? null : focusedClip.id));
      } else if (k === 'a') {
        e.preventDefault();
        onRateClip(focusedClip.id, 'good');
      } else if (k === 'b') {
        e.preventDefault();
        onRateClip(focusedClip.id, 'bad');
      } else if (k === 'e') {
        e.preventDefault();
        onOpenStudio(focusedClip.id);
      } else if (k === 'x') {
        e.preventDefault();
        onDeleteClip(focusedClip.id);
      }
    };
    window.addEventListener('keydown', onTriageKey);
    return () => window.removeEventListener('keydown', onTriageKey);
  }, [watchModalClipId, filteredClips, focusedIndex, onRateClip, onOpenStudio, onDeleteClip]);

  // Direct fast device export from Review Queue (Flow Step 9 + Free 1-Export Gate)
  const handleDirectDownload = async (clip: ClipRecord) => {
    const safeName = clip.streamerName.replace(/[^a-z0-9_-]/gi, '_');
    const spokenCues = (clip.captions || []).filter(
      (c) => !c.muted && !String(c.id || '').startsWith('hook_') && c.text.trim().length > 0
    );

    // If this is a local server clip with captions, burn the exact orange-highlighted captions into the exported MP4
    if (
      spokenCues.length > 0 &&
      clip.videoUrl &&
      (clip.videoUrl.startsWith('/clips/') || clip.videoUrl.startsWith('/generated-clips/'))
    ) {
      onNotify(`Rendering "${clip.title}" with burned orange captions…`);
      try {
        const resp = await fetch('/api/opus/render', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clipId: clip.id,
            filePath: clip.videoUrl,
            aspectMode: clip.aspectMode || '16:9',
            burnCaptions: true,
            cues: spokenCues,
            captionStyle: {
              ...clip.captionStyle,
              highlightColor: clip.captionStyle?.highlightColor || '#ff4f18',
            },
            videoFilter: clip.videoFilter,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          publicUrl?: string;
          authRequired?: boolean;
          quotaExceeded?: boolean;
          error?: string;
        };
        if (resp.ok && json.ok && json.publicUrl) {
          const a = document.createElement('a');
          a.href = json.publicUrl;
          a.download = `${safeName}_${clip.width}x${clip.height}_captioned.mp4`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          onNotify(`Exported "${clip.title}" with burned captions to your device!`);
          return;
        }
        if (resp.status === 401 || resp.status === 402 || json.authRequired || json.quotaExceeded) {
          onNotify(json.error || 'Export limit reached or sign-in required.');
          onOpenPricing?.();
          return;
        }
      } catch {
        // Fallback to direct download below if render fails
      }
    }

    const quota = await consumeExportQuotaClient();
    if (!quota.allowed) {
      onNotify(quota.reason || 'Free 1-export limit reached. Top up credits with UPI QR.');
      onOpenPricing?.();
      return;
    }
    let blob = await loadClipBlob(clip.id);
    if (!blob && clip.videoUrl && !clip.videoUrl.startsWith('blob:')) {
      try {
        const res = await fetch(clip.videoUrl);
        if (res.ok) blob = await res.blob();
      } catch {
        // fallback
      }
    }
    if (blob) {
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}_${clip.width}x${clip.height}_${clip.durationSec}s.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify(
        `Saved "${clip.title}" at source max resolution (${clip.width}×${clip.height} @ ${clip.fps || 60}fps) directly to device.`
      );
      return;
    }
    if (clip.videoUrl) {
      const a = document.createElement('a');
      a.href = clip.videoUrl;
      a.download = `${safeName}_${clip.width}x${clip.height}_${clip.durationSec}s.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotify(
        `Saved "${clip.title}" at source max resolution (${clip.width}×${clip.height} @ ${clip.fps || 60}fps) directly to device.`
      );
      return;
    }
    onOpenStudio(clip.id);
  };

  const formatTimestamp = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const getDurationBadge = (durationSec: number) => {
    const rounded = Math.max(1, Math.round(durationSec));
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    const shortTier = mins > 0 ? `${mins}m ${secs < 10 ? '0' : ''}${secs}s` : `${rounded}s`;
    return {
      label: shortTier,
      tierLabel: shortTier,
      shortTier,
      bg: 'bg-[var(--paper)]',
    };
  };

  const clusterPeers = useMemo(() => {
    if (!activeClusterEventId) return [];
    return clips.filter((c) => c.eventId === activeClusterEventId);
  }, [clips, activeClusterEventId]);

  const renderClipCard = (clip: ClipRecord, forceLayout?: CardLayoutMode) => {
    const durBadge = getDurationBadge(clip.durationSec);
    const effectiveLayout = forceLayout || cardLayout;

    // Render 1: WIDE HORIZONTAL CARD (Thumbnail Left, Clean Content & Spaced Buttons Right)
    if (effectiveLayout === 'horizontal') {
      return (
        <article
          key={clip.id}
          className="kiwa-card kiwa-card-interactive flex flex-col md:flex-row overflow-hidden bg-white"
        >
          {/* Thumbnail / Inline Video Player on Left */}
          <div className="relative w-full md:w-[360px] lg:w-[420px] shrink-0 aspect-video md:h-[236px] border-b-3 md:border-b-0 md:border-r-3 border-[var(--ink)] bg-[#0f0f14] overflow-hidden group">
            {activePlayingClipId === clip.id ? (
              <div className="relative w-full h-full min-h-[220px] bg-black">
                {isEmbedUrl(clip.videoUrl) ? (
                  <iframe
                    src={clip.videoUrl}
                    allow="autoplay; encrypted-media; fullscreen"
                    allowFullScreen
                    className="w-full h-full border-0"
                    title={clip.title}
                  />
                ) : (
                  <SyncedClipPlayer
                    videoUrl={clip.videoUrl || loadedBlobUrls[clip.id] || ''}
                    captions={clip.captions}
                    captionStyle={clip.captionStyle}
                    compact
                  />
                )}
              </div>
            ) : (
              <div
                className="relative w-full h-full min-h-[220px] cursor-pointer group"
                onClick={() => handlePlayClip(clip)}
                title="Click to play video right here in Review section"
              >
                {clip.thumbnailUrl ? (
                  <img
                    src={clip.thumbnailUrl}
                    alt={clip.title}
                    referrerPolicy="no-referrer"
                    className={`w-full h-full transition-transform duration-300 group-hover:scale-103 ${
                      clip.thumbnailUrl.includes('_cover.jpg') ? 'object-contain' : 'object-cover'
                    }`}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center font-mono-tabular text-xs font-bold text-white/75">
                    {clip.width}×{clip.height} · {clip.fps || 60}fps
                  </div>
                )}

                {/* LaunchVideo Clean Pill Play Button */}
                <div className="absolute inset-0 bg-black/30 group-hover:bg-black/15 flex items-center justify-center transition-all">
                  <div className="w-12 h-12 rounded-full bg-[#ff4f18] shadow-[0_10px_24px_-6px_rgba(255,79,24,0.85)] flex items-center justify-center group-hover:scale-110 transition-all">
                    <Play className="w-5 h-5 fill-[#141517] text-[#141517] ml-0.5" />
                  </div>
                </div>

                {/* Bookmark / Pin button */}
                <button
                  type="button"
                  aria-pressed={clip.isBookmarked}
                  aria-label={clip.isBookmarked ? 'Unpin clip' : 'Pin clip'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBookmark(clip.id);
                  }}
                  className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-full border border-white/20 flex items-center justify-center cursor-pointer transition-all z-10 ${
                    clip.isBookmarked
                      ? 'bg-[#ff4f18] text-[#141517]'
                      : 'bg-[#141517]/80 text-white hover:bg-[#ff4f18] hover:text-[#141517]'
                  }`}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${clip.isBookmarked ? 'fill-current' : ''}`} />
                </button>

                {/* Clean, standard timestamp badge in bottom-right (no clutter over video) */}
                <span className="absolute bottom-2.5 right-2.5 bg-black/85 text-white font-mono-tabular text-xs font-bold px-2 py-0.5 border border-white/20 shadow-[1px_1px_0_#000]">
                  {formatTimestamp(clip.durationSec)}
                </span>
              </div>
            )}
          </div>

          {/* Clean Content & Spaced Controls on Right */}
          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3 min-w-0">
            <div className="space-y-2.5">
              {/* Clean Tag Header */}
              <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-xs">
                <span className="inline-flex items-center gap-1 font-extrabold uppercase bg-[var(--yellow)] px-2 py-0.5 border border-[var(--ink)] text-[10.5px]">
                  <PlatformSvgIcon platform={clip.platform} className="w-3.5 h-3.5 shrink-0" />
                  <span>{clip.platform}</span>
                </span>
                <span className="font-extrabold text-[var(--ink)]">{clip.streamerName}</span>
                <span className="text-[var(--muted)]">·</span>
                <span className="font-bold text-[var(--muted)]">{durBadge.shortTier}</span>
              </div>

              {/* Bold Video Title */}
              <h3 className="font-arcade font-black text-[16px] sm:text-[18px] leading-snug line-clamp-2">
                {clip.title}
              </h3>
            </div>

            {/* Action Buttons: Spacious, Decent Gaps, Completely Legible */}
            <div className="pt-3.5 border-t-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-3">
              {/* Verdict Rating */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onRateClip(clip.id, clip.label === 'good' ? 'unreviewed' : 'good')}
                  className={`kiwa-btn px-3.5 py-2 text-xs ${
                    clip.label === 'good' ? 'kiwa-btn-green' : 'kiwa-btn-white'
                  }`}
                  title="Mark Viral Good"
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>Good</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRateClip(clip.id, clip.label === 'bad' ? 'unreviewed' : 'bad')}
                  className={`kiwa-btn px-3.5 py-2 text-xs ${
                    clip.label === 'bad' ? 'kiwa-btn-red' : 'kiwa-btn-white'
                  }`}
                  title="Mark Not Viral Bad"
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span>Bad</span>
                </button>
              </div>

              {/* Primary Actions with Decent Spacing */}
              <div className="flex flex-wrap items-center gap-2.5">
                <HookCheckModalButton clip={clip} onNotify={onNotify} />
                <button
                  type="button"
                  onClick={() => handlePlayClip(clip, true)}
                  className="kiwa-btn kiwa-btn-white px-3.5 py-2 text-xs font-bold"
                  title="Watch full clip right here in Review section"
                >
                  <Play className="w-3.5 h-3.5 fill-[var(--ink)]" />
                  <span>Watch</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenStudio(clip.id)}
                  className="kiwa-btn kiwa-btn-yellow px-4 py-2 text-xs font-extrabold"
                  title="Edit reframing, trim & subtitles in Clip Studio"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Edit Clip</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDirectDownload(clip)}
                  className="kiwa-btn kiwa-btn-white px-3.5 py-2 text-xs font-bold"
                  title="Export onto device at source max resolution"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export ({clip.height}p)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteClip(clip.id)}
                  aria-label="Delete clip"
                  className="kiwa-btn kiwa-btn-red w-9 h-9 !p-0 shrink-0"
                  title="Delete clip"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </article>
      );
    }

    // Render 2: GRID / RAILS CARD (Thumbnail Top, Clean Spaced Elements, 2 Clean Button Rows)
    return (
      <article
        key={clip.id}
        className="kiwa-card kiwa-card-interactive flex flex-col overflow-hidden bg-white"
      >
        {/* Cover Thumbnail with Score Stamp, Pin Button & On-Click Video Player */}
        <div className="relative aspect-video border-b-[3px] border-[var(--ink)] bg-[#0f0f14] overflow-hidden group">
          {activePlayingClipId === clip.id ? (
            <div className="relative w-full h-full bg-black">
              {isEmbedUrl(clip.videoUrl) ? (
                <iframe
                  src={clip.videoUrl}
                  allow="autoplay; encrypted-media; fullscreen"
                  allowFullScreen
                  className="w-full h-full border-0"
                  title={clip.title}
                />
              ) : (
                <SyncedClipPlayer
                  videoUrl={clip.videoUrl || loadedBlobUrls[clip.id] || ''}
                  captions={clip.captions}
                  captionStyle={clip.captionStyle}
                  compact
                />
              )}
            </div>
          ) : (
            <div
              className="relative w-full h-full cursor-pointer group"
              onClick={() => handlePlayClip(clip)}
              title="Click to play video right here in Review section"
            >
              {clip.thumbnailUrl ? (
                <img
                  src={clip.thumbnailUrl}
                  alt={clip.title}
                  referrerPolicy="no-referrer"
                  className={`w-full h-full transition-transform duration-300 group-hover:scale-103 ${
                    clip.thumbnailUrl.includes('_cover.jpg') ? 'object-contain' : 'object-cover'
                  }`}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center font-mono-tabular text-xs font-bold text-white/75">
                  {clip.width}×{clip.height} · {clip.fps || 60}fps
                </div>
              )}

              {/* LaunchVideo Clean Pill Play Button */}
              <div className="absolute inset-0 bg-black/30 group-hover:bg-black/15 flex items-center justify-center transition-all">
                <div className="w-11 h-11 rounded-full bg-[#ff4f18] shadow-[0_10px_24px_-6px_rgba(255,79,24,0.85)] flex items-center justify-center group-hover:scale-110 transition-all">
                  <Play className="w-5 h-5 fill-[#141517] text-[#141517] ml-0.5" />
                </div>
              </div>

              {/* Bookmark / Pin button */}
              <button
                type="button"
                aria-pressed={clip.isBookmarked}
                aria-label={clip.isBookmarked ? 'Unpin clip' : 'Pin clip'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBookmark(clip.id);
                }}
                className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-full border border-white/20 flex items-center justify-center cursor-pointer transition-all z-10 ${
                  clip.isBookmarked
                    ? 'bg-[#ff4f18] text-[#141517]'
                    : 'bg-[#141517]/80 text-white hover:bg-[#ff4f18] hover:text-[#141517]'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${clip.isBookmarked ? 'fill-current' : ''}`} />
              </button>

              {/* Clean, standard timestamp pill in bottom-right */}
              <span className="absolute bottom-2.5 right-2.5 bg-black/80 text-white font-mono-tabular text-xs font-medium px-2.5 py-0.5 rounded-full border border-white/15">
                {formatTimestamp(clip.durationSec)}
              </span>
            </div>
          )}
        </div>

        {/* Card Body with Clean Elements & Two Spacious Button Rows */}
        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            {/* Header tags */}
            <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[11px] font-medium text-[var(--muted)]">
              <span className="uppercase rounded-full bg-[#ff4f18]/15 border border-[#ff4f18]/35 text-[#ff4f18] font-semibold px-2 py-0.5">
                {clip.platform}
              </span>
              <span>·</span>
              <span className="font-extrabold text-[var(--ink)]">{clip.streamerName}</span>
              <span>·</span>
              <span>{durBadge.shortTier}</span>
            </div>

            <h3 className="font-arcade font-black text-[15px] sm:text-[16px] leading-snug line-clamp-2">
              {clip.title}
            </h3>
          </div>

          {/* Action Buttons: 2 Clean, Spacious Rows (No squeezed or cut-off labels!) */}
          <div className="pt-3 border-t-2 border-[var(--ink)] space-y-2.5">
            {/* Row 1: Good, Bad, Hook Check, and Watch with wrap guard */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onRateClip(clip.id, clip.label === 'good' ? 'unreviewed' : 'good')}
                  className={`kiwa-btn px-2.5 py-1.5 text-[11.5px] ${
                    clip.label === 'good' ? 'kiwa-btn-green' : 'kiwa-btn-white'
                  }`}
                  title="Mark Viral Good"
                >
                  <ThumbsUp className="w-3 h-3" />
                  <span>Good</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRateClip(clip.id, clip.label === 'bad' ? 'unreviewed' : 'bad')}
                  className={`kiwa-btn px-2.5 py-1.5 text-[11.5px] ${
                    clip.label === 'bad' ? 'kiwa-btn-red' : 'kiwa-btn-white'
                  }`}
                  title="Mark Not Viral Bad"
                >
                  <ThumbsDown className="w-3 h-3" />
                  <span>Bad</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <HookCheckModalButton clip={clip} onNotify={onNotify} compact />
                <button
                  type="button"
                  onClick={() => handlePlayClip(clip, true)}
                  className="kiwa-btn kiwa-btn-white px-2.5 py-1.5 text-[11.5px] font-bold"
                  title="Watch full clip right here in Review section"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Watch</span>
                </button>
              </div>
            </div>

            {/* Row 2: Edit Clip, Export, and Delete with comfortable space */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenStudio(clip.id)}
                className="kiwa-btn kiwa-btn-yellow flex-1 py-2 text-xs font-extrabold"
                title="Edit reframing, trim & subtitles in Clip Studio"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Edit Clip</span>
              </button>
              <button
                type="button"
                onClick={() => handleDirectDownload(clip)}
                className="kiwa-btn kiwa-btn-white px-3 py-2 text-xs font-bold"
                title="Export onto device at source max resolution"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteClip(clip.id)}
                aria-label="Delete clip"
                className="kiwa-btn kiwa-btn-white w-9 h-9 !p-0 hover:!bg-[var(--red)] shrink-0"
                title="Delete clip"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5 max-w-[1320px]">
      {/* Jellykit Section Divider Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-[200px]">
          <span className="font-mono-tabular text-xs font-black tracking-[0.09em] uppercase">
            {filteredClips.length} CLIPS IN QUEUE
          </span>
          <span className="flex-1 h-[1px] bg-[var(--line-soft)] hidden sm:block" />
          {(platformFilter !== 'all' ||
            signalTagFilter !== 'all' ||
            queuePreset !== 'all' ||
            verdictFilter !== 'all') && (
            <button
              type="button"
              onClick={onResetFilters}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[11px]"
            >
              Reset Filter
            </button>
          )}
          <InfoTip
            title="Keyboard Shortcuts"
            whatItDoes="J/K switch clips, Space play, A Keep, B Reject, E open Clip Studio, X Trash."
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onUpdateClip && clips.length > 0 && (
            <button
              type="button"
              onClick={() => enrichClipsBatch(pendingHookClips.length > 0 ? pendingHookClips : clips, false)}
              disabled={batchHookProgress !== null}
              className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs"
              title="Transcribe audio + stamp context-aware trendy Hook Banners before opening Clip Studio"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {batchHookProgress
                  ? `Updating ${batchHookProgress}…`
                  : pendingHookClips.length > 0
                    ? `Add Opening Titles (${pendingHookClips.length})`
                    : `Update Titles & Captions (${clips.length})`}
              </span>
            </button>
          )}
          {onUpdateClip && clips.length > 0 && (
            <button
              type="button"
              onClick={handleBatchGenerateCovers}
              disabled={batchCoverProgress !== null}
              className="kiwa-btn kiwa-btn-green px-3 py-1.5 text-xs"
            >
              {batchCoverProgress ? `Covers ${batchCoverProgress}…` : `Make Covers (${clips.length})`}
            </button>
          )}
          {trashedCount > 0 && onRestoreLastTrash && (
            <button
              type="button"
              onClick={onRestoreLastTrash}
              className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs"
            >
              Undo Delete ({trashedCount})
            </button>
          )}
          {(
            [
              { id: 'virality', label: 'Best First' },
              { id: 'newest', label: 'Newest First' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSortMode(s.id)}
              className={`kiwa-quick-filter ${sortMode === s.id ? 'kiwa-quick-filter-active' : ''}`}
            >
              {s.label}
            </button>
          ))}
          <div className="flex items-center gap-0.5 bg-[var(--surface)] border-2 border-[var(--ink)] rounded-[6px] p-0.5 shadow-[2px_2px_0_var(--shadow-color)]">
            <button
              type="button"
              onClick={() => setCardLayout('grid')}
              className={`px-2 py-1 rounded-[4px] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer ${
                cardLayout === 'grid' ? 'bg-[var(--yellow)] text-[#111]' : ''
              }`}
              title="Grid view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCardLayout('horizontal')}
              className={`px-2 py-1 rounded-[4px] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer ${
                cardLayout === 'horizontal' ? 'bg-[var(--yellow)] text-[#111]' : ''
              }`}
              title="List view"
            >
              <Rows className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Alternate Angles Cluster Drawer */}
      {activeClusterEventId && clusterPeers.length > 0 && (
        <div className="kiwa-panel bg-[var(--yellow)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <GitBranch className="w-4 h-4" />
              <h2 className="font-display text-base">
                Cross-Streamer Event Cluster ({clusterPeers.length} synced angles)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveClusterEventId(null)}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {clusterPeers.map((peer) => (
              <div
                key={peer.id}
                className="border-2 border-[var(--ink)] bg-white p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="font-arcade font-extrabold text-sm truncate">{peer.title}</p>
                  <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    {peer.streamerName} · {peer.platform.toUpperCase()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenStudio(peer.id)}
                  className="kiwa-btn kiwa-btn-ink px-3 py-1.5 text-[11px]"
                >
                  Open Studio
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unified Clip Cards (No rigid 30/60/120s buckets) */}
      {filteredClips.length === 0 ? (
        <div className="kiwa-panel bg-white p-8 text-center space-y-3">
          <p className="font-display text-lg">
            {clips.length === 0 ? 'No Clips Yet' : 'No Clips Match Filter'}
          </p>
          {clips.length > 0 && (
            <button type="button" onClick={onResetFilters} className="kiwa-btn kiwa-btn-yellow px-4 py-2 text-xs">
              Show All Clips
            </button>
          )}
        </div>
      ) : cardLayout === 'horizontal' ? (
        <div className="space-y-4">
          {filteredClips.map((clip) => renderClipCard(clip, 'horizontal'))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredClips.map((clip) => renderClipCard(clip, 'grid'))}
        </div>
      )}

      {filteredClips.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 px-3 py-2 border border-[var(--line-mid)] rounded-lg bg-[var(--paper)]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (selectedClipIds.length === filteredClips.length) {
                  setSelectedClipIds([]);
                } else {
                  setSelectedClipIds(filteredClips.map((c) => c.id));
                }
              }}
              className="kiwa-btn px-3 py-1 text-xs cursor-pointer"
            >
              {selectedClipIds.length === filteredClips.length ? 'Deselect All' : `Select All (${filteredClips.length})`}
            </button>
            {selectedClipIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  selectedClipIds.forEach((id) => onDeleteClip(id));
                  setSelectedClipIds([]);
                  onNotify(`Deleted ${selectedClipIds.length} clip(s).`);
                }}
                className="kiwa-btn px-3 py-1 text-xs bg-[var(--red)] text-white cursor-pointer"
              >
                Delete Selected ({selectedClipIds.length})
              </button>
            )}
          </div>
          <span className="text-[11px] text-[var(--muted)] font-mono-tabular">
            {selectedClipIds.length > 0 ? `${selectedClipIds.length} selected` : `${filteredClips.length} clips`}
          </span>
        </div>
      )}

      {/* Quick Watch Theater Modal (Watch video on click in Review section) */}
      {watchModalClip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="kiwa-shell fixed inset-0 bg-[var(--paper)]/80 z-[100] flex items-center justify-center p-4 backdrop-blur-lg"
            onClick={() => {
              setShowInlineSubEditor(false);
              setEditingNarrativeId(null);
              setWatchModalClipId(null);
            }}
          >
            <div
              className="border border-[var(--line)] rounded-2xl bg-[var(--surface)] text-[var(--ink)] max-w-4xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Clean High-Contrast Modal Header matching Caption Style */}
              <div className="px-4 py-3 bg-[var(--surface-2)] border-b border-[var(--line)] flex items-center justify-between gap-3">
                <h3 className="font-sans font-extrabold text-[15px] tracking-tight text-[var(--ink)] truncate">
                  {watchModalClip.title}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowInlineSubEditor(false);
                    setEditingNarrativeId(null);
                    setWatchModalClipId(null);
                  }}
                  className="kiwa-btn kiwa-btn-white px-3 py-1 text-xs font-bold shrink-0"
                >
                  ✕ Close
                </button>
              </div>

              {/* Video Player */}
              <div
                className="relative bg-[var(--surface-2)] w-full flex items-center justify-center overflow-hidden shrink-0"
                style={{
                  aspectRatio: `${watchModalClip.width || 16} / ${watchModalClip.height || 9}`,
                  maxHeight: '54vh',
                }}
              >
                {isEmbedUrl(loadedBlobUrls[watchModalClip.id] || watchModalClip.videoUrl) ? (
                  <iframe
                    src={watchModalClip.videoUrl}
                    allow="autoplay; encrypted-media; fullscreen"
                    className="w-full h-full border-0"
                    title={watchModalClip.title}
                  />
                ) : (
                  <SyncedClipPlayer
                    videoUrl={loadedBlobUrls[watchModalClip.id] || watchModalClip.videoUrl || ''}
                    captions={watchModalClip.captions}
                    captionStyle={watchModalClip.captionStyle}
                    bgClassName="bg-[var(--surface-2)]"
                    objectFit="cover"
                  />
                )}
              </div>

              {/* Synthesized Story Post Caption Bar (with direct inline editing after generation) */}
              {narrativeByClip[watchModalClip.id] && (
                <div className="px-4 py-3 bg-[var(--paper-2)] border-t border-[var(--line)] space-y-2.5">
                  {editingNarrativeId === watchModalClip.id ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[#ff4f18]">
                          Edit Generated Caption
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNarrativeId(null)}
                            className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-xs font-bold"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const prev = narrativeByClip[watchModalClip.id];
                              const nextTags = narrativeDraft.hashtagsText
                                .split(/\s+/)
                                .map((t) => t.trim())
                                .filter(Boolean)
                                .map((t) => (t.startsWith('#') ? t : `#${t}`));
                              setNarrativeByClip((m) => ({
                                ...m,
                                [watchModalClip.id]: {
                                  ...prev,
                                  headlineCaption: narrativeDraft.headlineCaption.trim() || prev.headlineCaption,
                                  socialCaption:
                                    narrativeDraft.socialCaption.trim() ||
                                    `${narrativeDraft.headlineCaption.trim()} ${nextTags.join(' ')}`.trim(),
                                  hashtags: nextTags.length ? nextTags : prev.hashtags,
                                },
                              }));
                              setEditingNarrativeId(null);
                              onNotify('Saved your caption edits!');
                            }}
                            className="kiwa-btn kiwa-btn-green px-3 py-1 text-xs font-bold"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Save</span>
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={narrativeDraft.headlineCaption}
                        onChange={(e) =>
                          setNarrativeDraft((d) => ({ ...d, headlineCaption: e.target.value }))
                        }
                        placeholder="Headline caption..."
                        className="w-full border border-[var(--line-mid)] rounded-lg bg-[var(--input)] px-3 py-1.5 text-sm font-bold text-[var(--ink)]"
                      />
                      <input
                        type="text"
                        value={narrativeDraft.hashtagsText}
                        onChange={(e) =>
                          setNarrativeDraft((d) => ({ ...d, hashtagsText: e.target.value }))
                        }
                        placeholder="#Hashtag1 #Hashtag2"
                        className="w-full border border-[var(--line-mid)] rounded-lg bg-[var(--input)] px-3 py-1 text-xs text-[var(--muted)]"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#ff4f18]">
                          {narrativeByClip[watchModalClip.id].toneLabel}
                        </div>
                        <p className="font-sans font-extrabold text-[15px] text-[var(--ink)] leading-snug">
                          {narrativeByClip[watchModalClip.id].headlineCaption}
                        </p>
                        <p className="text-xs text-[var(--muted)] truncate">
                          {narrativeByClip[watchModalClip.id].hashtags.join(' ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const nr = narrativeByClip[watchModalClip.id];
                            setNarrativeDraft({
                              headlineCaption: nr.headlineCaption,
                              socialCaption: nr.socialCaption,
                              hashtagsText: nr.hashtags.join(' '),
                            });
                            setEditingNarrativeId(watchModalClip.id);
                          }}
                          className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs font-bold"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nr = narrativeByClip[watchModalClip.id];
                            navigator.clipboard?.writeText(nr.socialCaption).catch(() => {});
                            onNotify('Copied story caption & hashtags!');
                          }}
                          className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs font-bold"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </button>
                        {onUpdateClip && (
                          <button
                            type="button"
                            onClick={() => {
                              const nr = narrativeByClip[watchModalClip.id];
                              onUpdateClip(watchModalClip.id, { title: nr.headlineCaption });
                              onNotify('Updated clip title to synthesized story caption!');
                            }}
                            className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs font-bold"
                          >
                            Use Title
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Direct Inline Spoken Captions Editor (right after clip/caption generation) */}
              {showInlineSubEditor && onUpdateClip && (
                <div className="px-4 py-3 bg-[var(--paper-2)] border-t border-[var(--line)] space-y-2 max-h-44 overflow-y-auto kiwa-scroll">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[#ff4f18]">
                      Edit Spoken Video Captions ({watchModalClip.captions.length} lines)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInlineSubEditor(false)}
                      className="text-xs font-bold text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                  {watchModalClip.captions.length === 0 ? (
                    <p className="text-xs text-[var(--muted)]">No spoken caption lines yet.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {watchModalClip.captions.map((cue, idx) => (
                        <div key={cue.id || idx} className="flex items-center gap-1.5">
                          <span className="font-mono-tabular text-[10px] text-[var(--muted)] w-9 shrink-0">
                            {formatTimestamp(cue.startSec)}
                          </span>
                          <input
                            type="text"
                            value={cue.text}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              const nextCues = watchModalClip.captions.map((item, i) =>
                                i === idx ? { ...item, text: nextText, words: undefined } : item
                              );
                              onUpdateClip(watchModalClip.id, { captions: nextCues });
                            }}
                            className="flex-1 min-w-0 border border-[var(--line-mid)] rounded-md bg-[var(--input)] px-2 py-1 text-xs font-medium text-[var(--ink)]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Unified Modal Footer Actions */}
              <div className="px-4 py-3 bg-[var(--surface-2)] border-t border-[var(--line)] flex flex-wrap items-center justify-end gap-2 font-sans text-xs">
                {onUpdateClip && (
                  <button
                    type="button"
                    onClick={() => setShowInlineSubEditor((v) => !v)}
                    className={`kiwa-btn px-3 py-1.5 font-bold text-xs ${
                      showInlineSubEditor ? 'kiwa-btn-yellow' : 'kiwa-btn-white'
                    }`}
                    title="Edit generated spoken caption words right here"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{showInlineSubEditor ? 'Hide Caption Editor' : 'Edit Captions'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => runNarrativeCaption(watchModalClip)}
                  disabled={narrativeLoadingId === watchModalClip.id}
                  className="kiwa-btn kiwa-btn-white px-3 py-1.5 font-bold text-xs"
                  title="Listen to the whole clip transcript & tone to write a viral story post caption"
                >
                  {narrativeLoadingId === watchModalClip.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MessageSquareText className="w-3.5 h-3.5 text-[#ff4f18]" />
                  )}
                  <span>
                    {narrativeLoadingId === watchModalClip.id ? 'Listening…' : 'Story Caption'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => runQuickShortsCover(watchModalClip)}
                  disabled={coverLoadingId === watchModalClip.id}
                  className="kiwa-btn kiwa-btn-white px-3 py-1.5 font-bold text-xs"
                  title="Generate a 9:16 AutoClip-style Shorts Cover for this clip"
                >
                  {coverLoadingId === watchModalClip.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#ffd54c]" />
                  )}
                  <span>
                    {coverLoadingId === watchModalClip.id ? 'Creating…' : 'Shorts Cover'}
                  </span>
                </button>
                <HookCheckModalButton clip={watchModalClip} onNotify={onNotify} />
                <button
                  type="button"
                  onClick={() => {
                    const id = watchModalClip.id;
                    setWatchModalClipId(null);
                    onOpenStudio(id);
                  }}
                  className="kiwa-btn kiwa-btn-yellow px-3.5 py-1.5 font-bold text-xs"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Open in Clip Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDirectDownload(watchModalClip)}
                  className="kiwa-btn kiwa-btn-green px-3.5 py-1.5 font-bold text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export to Device</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
