import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Captions, CheckCircle2, RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import type { ClipRecord, WordCue } from '../types';
import {
  computeAudioCaptionSyncMetrics,
  shiftCuesByOffset,
  type AudioSyncSample,
} from '../lib/opusCaptions';

interface CaptionSyncVisualizerProps {
  clip: ClipRecord;
  currentTime: number;
  onSeek: (tSec: number) => void;
  onUpdateCaptions: (nextCues: WordCue[]) => void;
  onNotify: (msg: string) => void;
}

export const CaptionSyncVisualizer: React.FC<CaptionSyncVisualizerProps> = ({
  clip,
  currentTime,
  onSeek,
  onUpdateCaptions,
  onNotify,
}) => {
  const [rmsTimeline, setRmsTimeline] = useState<AudioSyncSample[]>([]);
  const [firstSpeechSec, setFirstSpeechSec] = useState<number | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [ytUrlInput, setYtUrlInput] = useState('');
  const [showYtInput, setShowYtInput] = useState(false);
  const [appliedOffsetSec, setAppliedOffsetSec] = useState(0);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const durationSec = Math.max(1, clip.durationSec || 20);

  useEffect(() => {
    let cancelled = false;
    setAppliedOffsetSec(0);
    if (!clip.videoUrl) {
      setRmsTimeline([]);
      setFirstSpeechSec(null);
      return;
    }

    setIsLoadingProfile(true);
    fetch('/api/opus/audio-sync-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoUrl: clip.videoUrl,
        durationSec: clip.durationSec,
      }),
    })
      .then((r) => r.json())
      .then((json: {
        ok?: boolean;
        rmsTimeline?: AudioSyncSample[];
        firstSpeechSec?: number | null;
      }) => {
        if (cancelled || !json.ok) return;
        setRmsTimeline(Array.isArray(json.rmsTimeline) ? json.rmsTimeline : []);
        setFirstSpeechSec(
          typeof json.firstSpeechSec === 'number' ? json.firstSpeechSec : null
        );
      })
      .catch(() => {
        if (!cancelled) setRmsTimeline([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingProfile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [clip.id, clip.videoUrl, clip.durationSec]);

  const metrics = useMemo(
    () => computeAudioCaptionSyncMetrics(clip.captions, rmsTimeline, durationSec),
    [clip.captions, rmsTimeline, durationSec]
  );

  const activeCue = useMemo(
    () =>
      clip.captions.find(
        (c) => currentTime >= c.startSec && currentTime <= c.endSec
      ) ?? null,
    [clip.captions, currentTime]
  );

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(Number((frac * durationSec).toFixed(2)));
  };

  const handleNudge = (deltaSec: number) => {
    if (!clip.captions.length) {
      onNotify('No captions on this clip yet — run Re-Transcribe Audio or Pull YT Captions first.');
      return;
    }
    const next = shiftCuesByOffset(clip.captions, deltaSec, durationSec);
    setAppliedOffsetSec((prev) => Number((prev + deltaSec).toFixed(2)));
    onUpdateCaptions(next);
  };

  const handleAutoAlign = () => {
    const shift = metrics.suggestedOffsetSec;
    if (Math.abs(shift) < 0.05) {
      onNotify('Captions are already aligned with the first detected speech onset.');
      return;
    }
    handleNudge(shift);
    onNotify(`Shifted captions by ${shift > 0 ? `+${shift}` : shift}s to match detected speech onset.`);
  };

  const handleResync = async (mode: 'whisper' | 'youtube') => {
    if (!clip.videoUrl) {
      onNotify('Clip has no local MP4 yet — cut/render the clip first to sync with audio.');
      return;
    }
    if (mode === 'youtube' && !ytUrlInput.trim()) {
      setShowYtInput(true);
      onNotify('Paste the YouTube stream/VOD URL to pull its captions.');
      return;
    }
    setIsSyncing(true);
    try {
      const resp = await fetch('/api/opus/sync-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          videoUrl: clip.videoUrl,
          durationSec: clip.durationSec,
          youtubeUrl: ytUrlInput.trim() || undefined,
          language: clip.captionStyle.language || 'auto',
          scriptMode: clip.captionStyle.scriptMode || 'native',
          cues: clip.captions,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        cues?: WordCue[];
        rmsTimeline?: AudioSyncSample[];
        firstSpeechSec?: number | null;
        source?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        onNotify(json.error || 'Caption sync failed.');
        return;
      }
      if (Array.isArray(json.rmsTimeline)) setRmsTimeline(json.rmsTimeline);
      if (typeof json.firstSpeechSec === 'number') setFirstSpeechSec(json.firstSpeechSec);
      if (Array.isArray(json.cues) && json.cues.length > 0) {
        setAppliedOffsetSec(0);
        onUpdateCaptions(json.cues);
        onNotify(`Synced ${json.cues.length} caption cues via ${json.source || mode}!`);
      } else {
        onNotify('No speech/captions returned for that source.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const playheadPct = Math.max(0, Math.min(100, (currentTime / durationSec) * 100));
  const syncBadgeClass =
    rmsTimeline.length === 0
      ? 'bg-[var(--paper)] text-[var(--ink-soft)]'
      : metrics.syncScorePct >= 75
        ? 'bg-[#d3f9d8] text-[#2b8a3e]'
        : metrics.syncScorePct >= 45
          ? 'bg-[#fff3bf] text-[#e67700]'
          : 'bg-[#ffe3e3] text-[#c92a2a]';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={isSyncing}
          onClick={() => handleResync('whisper')}
          className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs font-bold"
          title="Re-transcribe clip audio so captions match every spoken word"
        >
          <Wand2 className="w-3.5 h-3.5" />
          <span>{isSyncing ? 'Syncing…' : 'Re-Transcribe Audio'}</span>
        </button>
        <button
          type="button"
          disabled={isSyncing}
          onClick={() => (showYtInput ? handleResync('youtube') : setShowYtInput(true))}
          className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs font-bold"
          title="Pull YouTube stream captions and align to audio"
        >
          <Captions className="w-3.5 h-3.5" />
          <span>Pull YT Captions</span>
        </button>
        {rmsTimeline.length > 0 && Math.abs(metrics.suggestedOffsetSec) >= 0.15 && (
          <button
            type="button"
            onClick={handleAutoAlign}
            className="kiwa-btn kiwa-btn-green px-3 py-1.5 text-xs font-bold"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Auto-Align ({metrics.suggestedOffsetSec > 0 ? `+${metrics.suggestedOffsetSec}` : metrics.suggestedOffsetSec}s)</span>
          </button>
        )}
      </div>

      {showYtInput && (
        <div className="flex flex-wrap items-center gap-2 bg-[var(--surface-2)] p-2 rounded-lg border border-[var(--line)]">
          <input
            type="url"
            value={ytUrlInput}
            onChange={(e) => setYtUrlInput(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=... (stream/VOD URL)"
            aria-label="YouTube URL for captions"
            className="flex-1 min-w-[220px] border border-[var(--line)] bg-[var(--input)] text-[var(--ink)] px-2.5 py-1 text-xs rounded"
          />
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => handleResync('youtube')}
            className="kiwa-btn kiwa-btn-yellow px-3 py-1 text-xs font-bold"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Fetch &amp; Align</span>
          </button>
        </div>
      )}
    </div>
  );
};
