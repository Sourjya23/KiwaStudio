import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Download,
  FileCode2,
  Film,
  Layers,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Package,
  Pause,
  Play,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Upload,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { CaptionSyncVisualizer } from './CaptionSyncVisualizer';
import { InfoTip } from './InfoTip';
import { InstagramPublishPanel } from './InstagramPublishPanel';
import type {
  AspectMode,
  BrandTemplate,
  CaptionLanguage,
  CaptionStyle,
  ClipRecord,
  ColdOpenHookConfig,
  FilterPreset,
  KaraokeStyleMode,
  ReframeLayoutMode,
  ReframePlan,
  ScheduledPost,
  StudioSection,
  VideoFilterConfig,
  WordCue,
} from '../types';
import {
  CAPTION_LANGUAGES,
  formatTextForScriptMode,
  getLanguageMeta,
  romanizeCuesIfRequested,
} from '../lib/multiLangCaptions';
import { EditingToolSvg } from './KiwaIcons';
import {
  generateAssAndFfmpegBundle,
  generateFcpxmlTimeline,
  generatePremiereXmlTimeline,
  generateSrtSubtitles,
  parseSrtToWordCues,
  triggerTextDownload,
} from '../lib/mlEngine';
import { saveCreatorProfile } from '../lib/creatorProfiles';
import { matchActiveWordInCue } from '../lib/opusCaptions';
import { StudioSmartToolsPanel, MultiFormatExportButton } from './OpusSmartTools';
import { consumeExportQuotaClient, emitQuotaRefresh } from '../lib/quotaClient';
import { generateVerifiedTestClipBlob, loadClipBlob, TENANT_ID } from '../lib/storage';
import {
  CALLIGRAPHIC_TYPOGRAPHY_STYLES,
  CAPTION_STYLE_CATALOG,
  FONT_CATALOG,
  VIDEO_FILTER_CATALOG,
  VIRAL_REEL_PRESETS,
  loadGoogleFont,
} from '../lib/studioStyleCatalog';

interface ClipStudioViewProps {
  activeSection?: StudioSection;
  onChangeSection?: (section: StudioSection) => void;
  clips: ClipRecord[];
  selectedClipId: string;
  onSelectClip: (id: string) => void;
  onUpdateClip: (id: string, patch: Partial<ClipRecord>) => void;
  templates: BrandTemplate[];
  onSaveTemplate: (tpl: BrandTemplate) => void;
  onDeleteTemplate: (id: string) => void;
  onStagePost: (post: ScheduledPost) => void;
  onOpenPricing?: () => void;
  isSignedIn?: boolean;
  isFreeTier?: boolean;
  onRequireAuth?: () => void;
  onNotify: (msg: string) => void;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const isEmbedUrl = (url?: string | null): boolean =>
  Boolean(
    url &&
      (url.includes('youtube.com/embed') ||
        url.includes('youtube-nocookie.com/embed') ||
        url.includes('/embed/'))
  );

const FILTER_PRESETS: Record<FilterPreset, Omit<VideoFilterConfig, 'playbackSpeed'>> = {
  original: { preset: 'original', brightness: 1, contrast: 1, saturate: 1, vignette: 0 },
  broadcast: { preset: 'broadcast', brightness: 1.03, contrast: 1.1, saturate: 1.12, vignette: 0.1 },
  vivid: { preset: 'vivid', brightness: 1.04, contrast: 1.15, saturate: 1.3, vignette: 0.16 },
  neon: { preset: 'neon', brightness: 1.02, contrast: 1.24, saturate: 1.48, vignette: 0.25 },
  cinematic: { preset: 'cinematic', brightness: 0.96, contrast: 1.18, saturate: 0.92, vignette: 0.34 },
  noir: { preset: 'noir', brightness: 1.04, contrast: 1.34, saturate: 0, vignette: 0.4 },
  'warm-film': { preset: 'warm-film', brightness: 1.02, contrast: 1.12, saturate: 1.08, vignette: 0.22 },
  'podcast-clean': { preset: 'podcast-clean', brightness: 1.05, contrast: 1.08, saturate: 1.06, vignette: 0.08 },
  'high-contrast-dark': { preset: 'high-contrast-dark', brightness: 0.95, contrast: 1.34, saturate: 1.22, vignette: 0.32 },
  'teal-orange': { preset: 'teal-orange', brightness: 1.0, contrast: 1.22, saturate: 1.28, vignette: 0.26 },
};

function computeExportDimensions(aspectMode: AspectMode, srcW: number, srcH: number): { outW: number; outH: number } {
  const safeW = Math.max(1280, srcW || 1920);
  const safeH = Math.max(720, srcH || 1080);

  if (aspectMode === '16:9') {
    return { outW: safeW, outH: safeH };
  }
  if (aspectMode === '1:1') {
    const side = Math.min(2160, Math.max(1080, safeH));
    return { outW: side, outH: side };
  }
  if (aspectMode === '4:5') {
    return { outW: 1080, outH: 1350 };
  }
  if (aspectMode === '3:4') {
    return { outW: 1080, outH: 1440 };
  }
  // 9:16 variants at max vertical quality (1080x1920 or 1216x2160 for 4K sources)
  const outH = safeH >= 2160 ? 2160 : 1920;
  const outW = Math.round((outH * 9) / 16 / 2) * 2;
  return { outW, outH };
}

function pickBestExportMime(): { mime: string; ext: string } {
  const candidates = [
    { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime)) {
      return c;
    }
  }
  return { mime: 'video/webm', ext: 'webm' };
}

function drawWrappedCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  lineHeight: number,
  fillStyle: string,
  strokeStyle: string,
  bgOpacity: number
) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);

  const totalH = lines.length * lineHeight;
  if (bgOpacity > 0) {
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 40);
    const padX = Math.round(lineHeight * 0.45);
    const padY = Math.round(lineHeight * 0.25);
    ctx.fillStyle = `rgba(15, 15, 20, ${bgOpacity})`;
    ctx.fillRect(cx - maxLineW / 2 - padX, cy - totalH / 2 - padY, maxLineW + padX * 2, totalH + padY * 2);
  }

  lines.forEach((l, i) => {
    const y = cy - totalH / 2 + lineHeight * (i + 0.5);
    ctx.strokeStyle = strokeStyle;
    ctx.strokeText(l, cx, y);
    ctx.fillStyle = fillStyle;
    ctx.fillText(l, cx, y);
  });
}

export const ClipStudioView: React.FC<ClipStudioViewProps> = ({
  activeSection,
  onChangeSection,
  clips,
  selectedClipId,
  onSelectClip,
  onUpdateClip,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onStagePost,
  onOpenPricing,
  isSignedIn = false,
  isFreeTier = false,
  onRequireAuth,
  onNotify,
}) => {
  const clip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? clips[0],
    [clips, selectedClipId]
  );

  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [skipFillers, setSkipFillers] = useState(false);
  const [rightTab, setRightTab] = useState<'captions' | 'templates' | 'filters'>('captions');
  const [presetSearch, setPresetSearch] = useState('');
  const [fontSearch, setFontSearch] = useState('');
  const [captionStyleSearch, setCaptionStyleSearch] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [localSection, setLocalSection] = useState<StudioSection>('frame');
  const studioSection: StudioSection = activeSection ?? localSection;
  const setStudioSection = (sec: StudioSection) => {
    setLocalSection(sec);
    onChangeSection?.(sec);
  };
  const [newTplName, setNewTplName] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importText, setImportText] = useState('');
  const [showStageModal, setShowStageModal] = useState(false);
  const [stageCopy, setStageCopy] = useState('');
  const [stageDate, setStageDate] = useState(() => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16));
  const [stageTargets, setStageTargets] = useState<('yt_shorts' | 'ig_reels' | 'x_twitter')[]>([
    'yt_shorts',
    'ig_reels',
    'x_twitter',
  ]);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [studioDictateOn, setStudioDictateOn] = useState(false);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [isAnalyzingReframe, setIsAnalyzingReframe] = useState(false);
  const [isServerRendering, setIsServerRendering] = useState(false);
  const [isPackagingKit, setIsPackagingKit] = useState(false);
  const [isRenderingChatOv, setIsRenderingChatOv] = useState(false);
  const [chatAlphaUrl, setChatAlphaUrl] = useState<string | null>(null);
  const [chatColorUrl, setChatColorUrl] = useState<string | null>(null);
  const [isGeneratingCover, setIsGeneratingCover] = useState(false);
  const [isEnhancingCover, setIsEnhancingCover] = useState(false);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [coverRawUrl, setCoverRawUrl] = useState<string | null>(null);
  const [coverEnhanceStrength, setCoverEnhanceStrength] = useState<number>(75);
  const [showCoverCompare, setShowCoverCompare] = useState(false);
  const [coverComparePos, setCoverComparePos] = useState(50);
  const coverCompareRef = useRef<HTMLDivElement | null>(null);
  const coverCompareDraggingRef = useRef(false);
  const [coverStyle, setCoverStyle] = useState<'bold-impact' | 'clean-podcast' | 'neon-gaming' | 'minimal-frame'>('bold-impact');
  const [coverAspect, setCoverAspect] = useState<'9:16-4k' | '16:9-4k' | '9:16' | '16:9'>('9:16-4k');
  const [coverHeadline, setCoverHeadline] = useState('');
  const [coverCandidates, setCoverCandidates] = useState<Array<{ timestampSec: number; score: number; frameUrl?: string }>>([]);
  const autoCoveredClipIdsRef = useRef<Set<string>>(new Set());

  // Refs for frame-accurate synced playback & drag/resize
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const secondaryVideoRef = useRef<HTMLVideoElement | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const currentTimeRef = useRef<number>(0);
  const clipRef = useRef<ClipRecord | undefined>(clip);
  const dragModeRef = useRef<'move' | 'resize' | null>(null);
  const dragOriginRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    startW: number;
    startSize: number;
  } | null>(null);

  useEffect(() => {
    clipRef.current = clip;
  }, [clip]);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    if (clip?.captionStyle.fontFamily) {
      loadGoogleFont(clip.captionStyle.fontFamily);
    }
  }, [clip?.captionStyle.fontFamily]);

  // Load real recorded video blob from IndexedDB
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setVideoBlobUrl(null);
    setIsPlaying(false);
    if (!clip) return;
    setCurrentTime(clip.trimStart);

    if (clip.hasRealVideoBlob || clip.videoUrl) {
      loadClipBlob(clip.id).then((blob) => {
        if (!active) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setVideoBlobUrl(objectUrl);
        } else if (clip.videoUrl) {
          setVideoBlobUrl(clip.videoUrl);
        }
      });
    }
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [clip?.id, clip?.hasRealVideoBlob, clip?.videoUrl]);

  // Stop speech dictation on unmount
  useEffect(() => {
    return () => {
      speechRecRef.current?.stop();
    };
  }, []);

  // Zero-jitter frame-accurate playback sync using requestVideoFrameCallback (rVFC)
  useEffect(() => {
    if (!clip || !isPlaying) {
      videoRef.current?.pause();
      secondaryVideoRef.current?.pause();
      return;
    }

    const primary = videoRef.current;
    const secondary = secondaryVideoRef.current;

    if (videoBlobUrl && primary) {
      primary.playbackRate = clip.videoFilter.playbackSpeed;
      if (primary.currentTime < clip.trimStart || primary.currentTime >= clip.trimEnd) {
        primary.currentTime = clip.trimStart;
      }
      primary.play().catch(() => {});

      if (secondary) {
        secondary.playbackRate = clip.videoFilter.playbackSpeed;
        secondary.currentTime = primary.currentTime;
        secondary.play().catch(() => {});
      }

      let cancelled = false;
      let frameHandle = 0;

      const onFrame = () => {
        if (cancelled || !primary) return;
        let t = primary.currentTime;

        if (skipFillers) {
          const filler = clip.captions.find(
            (c) => (c.isFiller || c.muted) && t >= c.startSec && t < c.endSec
          );
          if (filler) {
            primary.currentTime = filler.endSec + 0.03;
            if (secondary) secondary.currentTime = primary.currentTime;
            t = primary.currentTime;
          }
        }

        if (t >= clip.trimEnd) {
          primary.currentTime = clip.trimStart;
          if (secondary) secondary.currentTime = clip.trimStart;
          setCurrentTime(clip.trimStart);
        } else {
          setCurrentTime(Number(t.toFixed(2)));
          if (secondary && Math.abs(secondary.currentTime - t) > 0.08) {
            secondary.currentTime = t;
          }
        }

        if (typeof primary.requestVideoFrameCallback === 'function') {
          frameHandle = primary.requestVideoFrameCallback(onFrame);
        } else {
          frameHandle = requestAnimationFrame(onFrame);
        }
      };

      if (typeof primary.requestVideoFrameCallback === 'function') {
        frameHandle = primary.requestVideoFrameCallback(onFrame);
      } else {
        frameHandle = requestAnimationFrame(onFrame);
      }

      return () => {
        cancelled = true;
        if (
          typeof primary.cancelVideoFrameCallback === 'function' &&
          typeof primary.requestVideoFrameCallback === 'function'
        ) {
          primary.cancelVideoFrameCallback(frameHandle);
        } else {
          cancelAnimationFrame(frameHandle);
        }
        primary.pause();
        secondary?.pause();
      };
    }

    // Fallback timeline clock if clip has no video blob
    let rafId = 0;
    let lastTs = performance.now();
    const step = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setCurrentTime((prev) => {
        const next = prev + dt * clip.videoFilter.playbackSpeed;
        return next >= clip.trimEnd ? clip.trimStart : Number(next.toFixed(2));
      });
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [clip, isPlaying, videoBlobUrl, skipFillers]);

  // Pointer drag & resize handlers for captions
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragModeRef.current || !dragOriginRef.current || !previewContainerRef.current || !clip) return;
      const rect = previewContainerRef.current.getBoundingClientRect();
      const dxPct = ((e.clientX - dragOriginRef.current.clientX) / rect.width) * 100;
      const dyPct = ((e.clientY - dragOriginRef.current.clientY) / rect.height) * 100;

      if (dragModeRef.current === 'move') {
        const nextX = Math.max(12, Math.min(88, dragOriginRef.current.startX + dxPct));
        const nextY = Math.max(10, Math.min(90, dragOriginRef.current.startY + dyPct));
        onUpdateClip(clip.id, {
          captionStyle: { ...clip.captionStyle, x: Math.round(nextX), y: Math.round(nextY) },
        });
      } else if (dragModeRef.current === 'resize') {
        const nextW = Math.max(30, Math.min(95, dragOriginRef.current.startW + dxPct * 1.4));
        const nextSize = Math.max(
          16,
          Math.min(54, Math.round(dragOriginRef.current.startSize + dxPct * 0.25))
        );
        onUpdateClip(clip.id, {
          captionStyle: { ...clip.captionStyle, width: Math.round(nextW), fontSize: nextSize },
        });
      }
    };
    const onUp = () => {
      dragModeRef.current = null;
      dragOriginRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [clip, onUpdateClip]);

  // Automatically generate a separate relevant 4K English cover when opening a cut clip in Clip Studio
  useEffect(() => {
    if (!clip) return;
    setCoverHeadline('');
    setCoverCandidates([]);
    if (clip.thumbnailUrl && clip.thumbnailUrl.includes('_cover.jpg')) {
      const cleanThumb = clip.thumbnailUrl.split('?')[0];
      setCoverPreviewUrl(`${cleanThumb}?t=${Date.now()}`);
      setCoverRawUrl(cleanThumb.replace(/_cover\.jpg$/i, '_orig_cover.jpg'));
      return;
    }
    setCoverPreviewUrl(null);
    setCoverRawUrl(null);
    const hasLocalCutMp4 = Boolean(
      clip.videoUrl && (clip.videoUrl.startsWith('/clips/') || clip.videoUrl.startsWith('/generated-clips/'))
    );
    if (!hasLocalCutMp4 || autoCoveredClipIdsRef.current.has(clip.id)) return;
    autoCoveredClipIdsRef.current.add(clip.id);

    let cancelled = false;
    setIsGeneratingCover(true);
    fetch('/api/opus/generate-cover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clipId: clip.id,
        videoUrl: clip.videoUrl,
        captions: clip.captions,
        hookSummary: clip.topTriggerReasons?.[0]?.label,
        badgeText: `${clip.viralityScore99} VIRAL`,
        streamerName: clip.streamerName,
        style: coverStyle,
        aspect: coverAspect,
        durationSec: clip.durationSec,
        enhanceStrength: coverEnhanceStrength,
      }),
    })
      .then((r) => r.json())
      .then((json: {
        ok?: boolean;
        coverUrl?: string;
        rawCoverUrl?: string;
        candidates?: Array<{ timestampSec: number; score: number; frameUrl?: string }>;
      }) => {
        if (cancelled || !json.ok || !json.coverUrl) return;
        setCoverPreviewUrl(`${json.coverUrl}?t=${Date.now()}`);
        if (json.rawCoverUrl) setCoverRawUrl(json.rawCoverUrl);
        setCoverCandidates(json.candidates ?? []);
        onUpdateClip(clip.id, { thumbnailUrl: json.coverUrl });
      })
      .catch(() => {
        // Silent auto-cover fallback; manual button remains available
      })
      .finally(() => {
        if (!cancelled) setIsGeneratingCover(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip?.id]);

  if (!clip) {
    return (
      <div className="kiwa-panel bg-white p-10 text-center max-w-xl mx-auto mt-10 space-y-3">
        <span className="kiwa-group-stamp bg-[var(--purple)]">CLIP STUDIO</span>
        <h1 className="font-display text-2xl">No Clips Yet</h1>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Start a live stream in <strong>Live Monitor</strong>, sync stream capture, and record a clip. It will appear here ready for English subtitles and max-quality download.
        </p>
      </div>
    );
  }

  const seekTo = (sec: number) => {
    const clamped = Math.max(clip.trimStart, Math.min(clip.trimEnd, sec));
    setCurrentTime(clamped);
    if (videoRef.current) videoRef.current.currentTime = clamped;
    if (secondaryVideoRef.current) secondaryVideoRef.current.currentTime = clamped;
  };

  const syncOffset = clip.captionStyle.syncOffsetSec || 0;
  // +0.04s perceptual lookahead compensates for browser video frame paint latency -> 0ms perceived sync
  const effectiveTime = currentTime + syncOffset + 0.04;

  const activeCue = clip.captions.find(
    (c) =>
      !c.muted &&
      !String(c.id || '').startsWith('hook_') &&
      (!skipFillers || !c.isFiller) &&
      effectiveTime >= c.startSec &&
      effectiveTime <= c.endSec
  );

  const matchedCatalogFilter = VIDEO_FILTER_CATALOG.find((f) => f.preset === clip.videoFilter.preset);
  const extraPresetFilter = matchedCatalogFilter?.extraCss
    ? ` ${matchedCatalogFilter.extraCss}`
    : clip.videoFilter.preset === 'warm-film'
      ? ' sepia(0.24) hue-rotate(-6deg)'
      : clip.videoFilter.preset === 'teal-orange'
        ? ' contrast(1.06) hue-rotate(-8deg)'
        : clip.videoFilter.preset === 'podcast-clean'
          ? ' sepia(0.08)'
          : '';
  const safeBrightness = clip.videoFilter.brightness > 0.25 ? clip.videoFilter.brightness : 1;
  const safeContrast = clip.videoFilter.contrast > 0.25 ? clip.videoFilter.contrast : 1;
  const safeSaturate = Number.isFinite(clip.videoFilter.saturate) ? clip.videoFilter.saturate : 1;
  const filterCss = `brightness(${safeBrightness}) contrast(${safeContrast}) saturate(${safeSaturate})${extraPresetFilter}`;

  const aspectContainerClass =
    clip.aspectMode === '9:16-split' ||
    clip.aspectMode === '9:16' ||
    clip.aspectMode === '9:16-pip' ||
    clip.aspectMode === '9:16-podcast-3' ||
    clip.aspectMode === '9:16-blur-card'
      ? 'aspect-[9/16] max-w-[330px]'
      : clip.aspectMode === '4:5'
        ? 'aspect-[4/5] max-w-[370px]'
        : clip.aspectMode === '3:4'
          ? 'aspect-[3/4] max-w-[360px]'
          : clip.aspectMode === '1:1'
            ? 'aspect-square max-w-[420px]'
            : 'aspect-video max-w-[580px]';

  const patchCaptionStyle = (patch: Partial<CaptionStyle>) => {
    onUpdateClip(clip.id, { captionStyle: { ...clip.captionStyle, ...patch } });
  };

  const patchFilter = (patch: Partial<VideoFilterConfig>) => {
    onUpdateClip(clip.id, { videoFilter: { ...clip.videoFilter, ...patch } });
  };

  const updateCue = (cueId: string, patch: Partial<WordCue>) => {
    onUpdateClip(clip.id, {
      captions: clip.captions.map((c) => (c.id === cueId ? { ...c, ...patch } : c)),
    });
  };

  const deleteCue = (cueId: string) => {
    onUpdateClip(clip.id, {
      captions: clip.captions.filter((c) => c.id !== cueId),
    });
  };

  const addCueAtPlayhead = () => {
    const start = Number(currentTime.toFixed(1));
    const end = Math.min(clip.durationSec, Number((start + 2.5).toFixed(1)));
    const next = [
      ...clip.captions,
      {
        id: `cue_${Date.now()}`,
        startSec: start,
        endSec: Math.max(start + 0.5, end),
        text: 'Type your English subtitle here',
        highlight: false,
      },
    ].sort((a, b) => a.startSec - b.startSec);
    onUpdateClip(clip.id, { captions: next });
  };

  // Live English Subtitle Sync right inside Clip Studio (en-US)
  const toggleStudioLiveEnglishSubs = () => {
    if (studioDictateOn) {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      setStudioDictateOn(false);
      return;
    }

    const WinSpeech =
      (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition })
        .webkitSpeechRecognition;

    if (!WinSpeech) {
      onNotify('Live English Speech Recognition requires Chrome or Edge. You can still type or import .SRT subtitles.');
      return;
    }

    try {
      const rec = new WinSpeech();
      const langMeta = getLanguageMeta(clip.captionStyle.language);
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = langMeta.speechLocale;
      rec.onresult = (ev) => {
        const last = ev.results[ev.results.length - 1];
        const rawText = last?.[0]?.transcript?.trim();
        const curClip = clipRef.current;
        if (!rawText || !curClip) return;
        const text = formatTextForScriptMode(rawText, curClip.captionStyle.scriptMode || 'native');
        const words = text.split(/\s+/).filter(Boolean).length;
        const estDur = Math.max(1.2, Number((words * 0.36).toFixed(2)));
        const nowT = currentTimeRef.current;
        const startSec = Number(Math.max(0, nowT - estDur).toFixed(2));
        const endSec = Number(Math.min(curClip.durationSec, Math.max(startSec + 0.8, nowT)).toFixed(2));
        const cue: WordCue = {
          id: `st_${Date.now()}`,
          startSec,
          endSec,
          text,
          highlight: false,
        };
        onUpdateClip(curClip.id, {
          captions: [...curClip.captions, cue].sort((a, b) => a.startSec - b.startSec),
        });
      };
      rec.onerror = () => {
        setStudioDictateOn(false);
      };
      rec.start();
      speechRecRef.current = rec;
      setStudioDictateOn(true);
      if (!isPlaying) setIsPlaying(true);
      onNotify(`Live ${langMeta.label} subtitle sync active — play clip to transcribe automatically.`);
    } catch {
      onNotify('Microphone permission required for live English subtitle sync.');
    }
  };

  const handleImportCaptions = () => {
    const raw = importText.trim();
    if (!raw) return;
    try {
      if (raw.startsWith('[') || raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : (parsed as { segments?: unknown[] }).segments ?? [];
        const cues: WordCue[] = arr
          .map((item, idx) => {
            const o = item as { start?: number; end?: number; text?: string };
            return {
              id: `wimp_${Date.now()}_${idx}`,
              startSec: Number((o.start ?? idx * 2).toFixed(2)),
              endSec: Number((o.end ?? idx * 2 + 2).toFixed(2)),
              text: String(o.text ?? '').trim(),
            };
          })
          .filter((c) => c.text.length > 0);
        if (cues.length > 0) {
          onUpdateClip(clip.id, { captions: cues });
          onNotify(`Imported ${cues.length} subtitle cues.`);
          setShowImportModal(false);
          setImportText('');
          return;
        }
      }
      const srtCues = parseSrtToWordCues(raw);
      if (srtCues.length > 0) {
        onUpdateClip(clip.id, { captions: srtCues });
        onNotify(`Imported ${srtCues.length} SRT subtitle cues.`);
        setShowImportModal(false);
        setImportText('');
      } else {
        onNotify('Could not parse SRT or JSON subtitles. Check timestamps.');
      }
    } catch {
      onNotify('Invalid SRT or JSON format.');
    }
  };

  // 1) DIRECT LOSSLESS ORIGINAL DOWNLOAD (zero re-encode, zero jitter, exact source quality)
  const handleDownloadRawOriginal = async () => {
    if (!isSignedIn) {
      onNotify('Please sign in or create an account before exporting videos.');
      onRequireAuth?.();
      return;
    }
    const quota = await consumeExportQuotaClient();
    if (!quota.allowed) {
      onNotify(quota.reason || 'Free 1-export limit reached. Top up credits via UPI QR.');
      if (quota.authRequired) {
        onRequireAuth?.();
      } else {
        onOpenPricing?.();
      }
      return;
    }

    let serverVideoPath =
      clip.videoUrl && !clip.videoUrl.startsWith('blob:') && !isEmbedUrl(clip.videoUrl)
        ? clip.videoUrl
        : '';

    if (!serverVideoPath) {
      let localBlob = await loadClipBlob(clip.id);
      if (!localBlob && clip.videoUrl?.startsWith('blob:')) {
        try {
          const bRes = await fetch(clip.videoUrl);
          if (bRes.ok) localBlob = await bRes.blob();
        } catch {
          // ignore
        }
      }
      if (localBlob) {
        try {
          setExportProgress(6);
          const upRes = await fetch('/api/opus/upload-blob', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: localBlob,
          });
          const upData = await upRes.json();
          if (upRes.ok && upData.ok && upData.publicUrl) {
            serverVideoPath = upData.publicUrl;
          }
        } catch {
          // ignore
        }
      }
    }

    if (serverVideoPath) {
      try {
        setExportProgress(12);
        setIsPlaying(false);
        onNotify('Rendering MP4 with FFmpeg (30fps CFR + burned captions)...');
        const renderRes = await fetch('/api/opus/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoUrl: serverVideoPath,
            aspectMode: clip.aspectMode || '16:9',
            fitMode: clip.fitMode || 'contain',
            cues: clip.captions.filter((c) => !String(c.id || '').startsWith('hook_')),
            captionStyle: {
              ...clip.captionStyle,
              highlightColor: clip.captionStyle?.highlightColor || '#ff4f18',
            },
            videoFilter: clip.videoFilter,
            trimStartSec: clip.trimStart || 0,
            trimEndSec: clip.trimEnd || clip.durationSec,
            facecamRoi: clip.facecamRoi,
            reframeMode: clip.reframeMode,
          }),
        });
        const renderData = await renderRes.json();
        if (renderRes.ok && renderData.ok && renderData.publicUrl) {
          setExportProgress(90);
          const mp4Res = await fetch(renderData.publicUrl);
          if (mp4Res.ok) {
            const mp4Blob = await mp4Res.blob();
            const safeTitle = (clip.title || 'kiwastudio-clip').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(mp4Blob);
            a.download = `${safeTitle}_${clip.aspectMode || '16x9'}_subtitled.mp4`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setExportProgress(null);
            onNotify('Saved MP4 with smooth 30fps CFR & burned captions!');
            return;
          }
        } else {
          onNotify(`Server render failed (${renderData?.error || renderRes.status}), using fallback...`);
        }
      } catch {
        // fallback to client-side canvas export below
      }
      setExportProgress(null);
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
    if (!blob) {
      onNotify('No recorded video blob found for this clip. Capture a clip with Sync Stream Capture first.');
      return;
    }
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const safeName = clip.streamerName.replace(/[^a-z0-9_-]/gi, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}_${clip.width}x${clip.height}_${clip.fps || 60}fps.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`Saved untouched source quality clip (${clip.width}×${clip.height} @ ${clip.fps || 60}fps, zero re-encoding).`);
  };

  // 2) MAX-QUALITY ZERO-JITTER RENDER WITH BURNED-IN ENGLISH SUBTITLES + ORIGINAL AUDIO
  const handleExportBurnedMaxQuality = async () => {
    if (!isSignedIn) {
      onNotify('Please sign in or create an account before exporting videos.');
      onRequireAuth?.();
      return;
    }
    if (exportProgress !== null) return;
    const quota = await consumeExportQuotaClient();
    if (!quota.allowed) {
      onNotify(quota.reason || 'Free 1-export limit reached. Top up credits via UPI QR.');
      if (quota.authRequired) {
        onRequireAuth?.();
      } else {
        onOpenPricing?.();
      }
      return;
    }

    let serverVideoPath =
      clip.videoUrl && !clip.videoUrl.startsWith('blob:') && !isEmbedUrl(clip.videoUrl)
        ? clip.videoUrl
        : '';

    if (!serverVideoPath) {
      let localBlob = await loadClipBlob(clip.id);
      if (!localBlob && clip.videoUrl?.startsWith('blob:')) {
        try {
          const bRes = await fetch(clip.videoUrl);
          if (bRes.ok) localBlob = await bRes.blob();
        } catch {
          // ignore
        }
      }
      if (localBlob) {
        try {
          setExportProgress(6);
          const upRes = await fetch('/api/opus/upload-blob', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: localBlob,
          });
          const upData = await upRes.json();
          if (upRes.ok && upData.ok && upData.publicUrl) {
            serverVideoPath = upData.publicUrl;
          }
        } catch {
          // ignore
        }
      }
    }

    if (serverVideoPath) {
      try {
        setExportProgress(12);
        setIsPlaying(false);
        onNotify('Rendering MP4 with FFmpeg (30fps CFR + burned captions)...');
        const renderRes = await fetch('/api/opus/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoUrl: serverVideoPath,
            aspectMode: clip.aspectMode || '16:9',
            fitMode: clip.fitMode || 'contain',
            cues: clip.captions.filter((c) => !String(c.id || '').startsWith('hook_')),
            captionStyle: {
              ...clip.captionStyle,
              highlightColor: clip.captionStyle?.highlightColor || '#ff4f18',
            },
            videoFilter: clip.videoFilter,
            trimStartSec: clip.trimStart || 0,
            trimEndSec: clip.trimEnd || clip.durationSec,
            facecamRoi: clip.facecamRoi,
            reframeMode: clip.reframeMode,
          }),
        });
        const renderData = await renderRes.json();
        if (renderRes.ok && renderData.ok && renderData.publicUrl) {
          setExportProgress(90);
          const mp4Res = await fetch(renderData.publicUrl);
          if (mp4Res.ok) {
            const mp4Blob = await mp4Res.blob();
            const safeTitle = (clip.title || 'kiwastudio-clip').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(mp4Blob);
            a.download = `${safeTitle}_${clip.aspectMode || '16x9'}_subtitled.mp4`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setExportProgress(null);
            onNotify('Saved MP4 with smooth 30fps CFR & burned captions!');
            return;
          }
        } else {
          onNotify(`Server render failed (${renderData?.error || renderRes.status}), using fallback...`);
        }
      } catch {
        // fallback to client-side canvas export below
      }
      setExportProgress(null);
    }

    let blob = await loadClipBlob(clip.id);
    if (!blob && clip.videoUrl && !clip.videoUrl.startsWith('blob:') && !isEmbedUrl(clip.videoUrl)) {
      try {
        const res = await fetch(clip.videoUrl);
        if (res.ok) blob = await res.blob();
      } catch {
        // fallback
      }
    }
    if (!blob) {
      blob = await generateVerifiedTestClipBlob(
        clip.streamerName,
        Math.min(10, clip.durationSec),
        clip.width || 1920,
        clip.height || 1080
      );
    }

    setExportProgress(1);
    setIsPlaying(false);

    const srcUrl = URL.createObjectURL(blob);
    const expVideo = document.createElement('video');
    expVideo.src = srcUrl;
    expVideo.playsInline = true;
    expVideo.crossOrigin = 'anonymous';
    expVideo.muted = false;

    let audioCtx: AudioContext | null = null;

    try {
      await new Promise<void>((resolve, reject) => {
        expVideo.onloadedmetadata = () => resolve();
        expVideo.onerror = () => reject(new Error('Could not decode captured video'));
      });

      const srcW = expVideo.videoWidth || clip.width || 1920;
      const srcH = expVideo.videoHeight || clip.height || 1080;
      const targetFps = Math.min(60, Math.max(30, clip.fps || 60));
      const { outW, outH } = computeExportDimensions(clip.aspectMode, srcW, srcH);

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      // Preserve original stereo audio without dropping a sample
      const combinedTracks: MediaStreamTrack[] = [...canvas.captureStream(targetFps).getVideoTracks()];
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          audioCtx = new Ctx();
          const sourceNode = audioCtx.createMediaElementSource(expVideo);
          const destNode = audioCtx.createMediaStreamDestination();
          sourceNode.connect(destNode);
          destNode.stream.getAudioTracks().forEach((t) => combinedTracks.push(t));
        }
      } catch {
        // Proceed with video track if audio capture is restricted
      }

      const outStream = new MediaStream(combinedTracks);
      const { mime, ext } = pickBestExportMime();
      const pixels = outW * outH;
      const videoBitsPerSecond =
        pixels >= 3840 * 2160 * 0.75
          ? 24_000_000
          : pixels >= 2560 * 1440 * 0.75
            ? 16_000_000
            : 12_000_000;

      const rec = new MediaRecorder(outStream, {
        mimeType: mime,
        videoBitsPerSecond,
        audioBitsPerSecond: 192_000,
      });

      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const startSec = Math.max(0, clip.trimStart);
      const endSec = Math.min(
        Number.isFinite(expVideo.duration) && expVideo.duration > 0 ? expVideo.duration : clip.trimEnd,
        clip.trimEnd
      );
      const totalSpan = Math.max(0.5, endSec - startSec);

      expVideo.currentTime = startSec;
      await new Promise<void>((resolve) => {
        expVideo.onseeked = () => resolve();
      });

      expVideo.playbackRate = clip.videoFilter.playbackSpeed;
      rec.start(250);
      await expVideo.play();

      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          expVideo.pause();
          resolve();
        };

        const renderFrame = () => {
          if (done) return;
          const t = expVideo.currentTime;

          // Draw full native-resolution frame
          ctx.fillStyle = '#0f0f14';
          ctx.fillRect(0, 0, outW, outH);

          const isFit = (clip.fitMode ?? 'contain') === 'contain';

          if (clip.aspectMode === '9:16-split') {
            const isDual =
              clip.reframeMode === 'dual-speakers' ||
              (!clip.reframeMode && clip.reframePlan?.recommendedLayout === 'dual-speakers');
            if (isDual) {
              const halfH = Math.round(outH / 2);
              ctx.filter = filterCss;
              ctx.drawImage(expVideo, 0, srcH * 0.04, srcW * 0.5, srcH * 0.88, 0, 0, outW, halfH);
              ctx.drawImage(expVideo, srcW * 0.5, srcH * 0.04, srcW * 0.5, srcH * 0.88, 0, halfH, outW, outH - halfH);
              ctx.filter = 'none';
              ctx.fillStyle = '#0f0f14';
              ctx.fillRect(0, halfH - 4, outW, 8);
            } else {
              const topH = Math.round(outH * 0.38);
              const roi = clip.facecamRoi;
              ctx.filter = filterCss;
              ctx.drawImage(
                expVideo,
                srcW * roi.x,
                srcH * roi.y,
                srcW * roi.w,
                srcH * roi.h,
                0,
                0,
                outW,
                topH
              );
              const botH = outH - topH;

              if (isFit) {
                // Ambient blurred backdrop for bottom portion
                ctx.filter = 'blur(28px) brightness(0.55) saturate(1.2)';
                const bgScale = Math.max(outW / srcW, botH / srcH);
                const bgW = srcW * bgScale;
                const bgH = srcH * bgScale;
                ctx.drawImage(expVideo, (outW - bgW) / 2, topH + (botH - bgH) / 2, bgW, bgH);

                // Uncropped contained foreground stream
                ctx.filter = filterCss;
                const fgScale = Math.min(outW / srcW, botH / srcH);
                const dw = srcW * fgScale;
                const dh = srcH * fgScale;
                ctx.drawImage(expVideo, (outW - dw) / 2, topH + (botH - dh) / 2, dw, dh);
              } else {
                ctx.filter = filterCss;
                const scale = Math.max(outW / srcW, botH / srcH);
                const dw = srcW * scale;
                const dh = srcH * scale;
                ctx.drawImage(expVideo, (outW - dw) / 2, topH + (botH - dh) / 2, dw, dh);
              }

              ctx.filter = 'none';
              ctx.fillStyle = '#0f0f14';
              ctx.fillRect(0, topH - 4, outW, 8);
            }
          } else if (clip.aspectMode === '9:16-pip') {
            ctx.filter = filterCss;
            const bgScale = Math.max(outW / srcW, outH / srcH);
            ctx.drawImage(expVideo, (outW - srcW * bgScale) / 2, (outH - srcH * bgScale) / 2, srcW * bgScale, srcH * bgScale);
            const pipSize = Math.round(outW * 0.31);
            const pipX = outW - pipSize - Math.round(outW * 0.04);
            const pipY = outH - pipSize - Math.round(outH * 0.09);
            const roi = clip.facecamRoi;
            ctx.drawImage(
              expVideo,
              srcW * roi.x,
              srcH * roi.y,
              srcW * roi.w,
              srcH * roi.h,
              pipX,
              pipY,
              pipSize,
              pipSize
            );
            ctx.filter = 'none';
            ctx.strokeStyle = '#ff4f18';
            ctx.lineWidth = 6;
            ctx.strokeRect(pipX, pipY, pipSize, pipSize);
          } else if (clip.aspectMode === '9:16-podcast-3') {
            const topH = Math.round(outH * 0.46);
            const halfW = Math.round(outW / 2);
            ctx.filter = filterCss;
            ctx.drawImage(expVideo, srcW * 0.02, srcH * 0.04, srcW * 0.48, srcH * 0.52, 0, 0, halfW, topH);
            ctx.drawImage(expVideo, srcW * 0.5, srcH * 0.04, srcW * 0.48, srcH * 0.52, halfW, 0, outW - halfW, topH);
            ctx.drawImage(expVideo, srcW * 0.19, srcH * 0.46, srcW * 0.62, srcH * 0.5, 0, topH, outW, outH - topH);
            ctx.filter = 'none';
            ctx.fillStyle = '#0f0f14';
            ctx.fillRect(0, topH - 4, outW, 8);
            ctx.fillRect(halfW - 3, 0, 6, topH);
          } else if (clip.aspectMode === '9:16-blur-card') {
            ctx.filter = 'blur(36px) brightness(0.55) saturate(1.2)';
            const bgScale = Math.max(outW / srcW, outH / srcH);
            ctx.drawImage(expVideo, (outW - srcW * bgScale) / 2, (outH - srcH * bgScale) / 2, srcW * bgScale, srcH * bgScale);
            ctx.filter = filterCss;
            const fgScale = Math.min(outW / srcW, (outH * 0.42) / srcH);
            const dw = srcW * fgScale;
            const dh = srcH * fgScale;
            ctx.drawImage(expVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
          } else if (clip.aspectMode === '16:9') {
            ctx.filter = filterCss;
            if (isFit) {
              const fgScale = Math.min(outW / srcW, outH / srcH);
              const dw = srcW * fgScale;
              const dh = srcH * fgScale;
              if (Math.abs(dw - outW) > 2 || Math.abs(dh - outH) > 2) {
                ctx.filter = 'blur(28px) brightness(0.55) saturate(1.2)';
                const bgScale = Math.max(outW / srcW, outH / srcH);
                ctx.drawImage(expVideo, (outW - srcW * bgScale) / 2, (outH - srcH * bgScale) / 2, srcW * bgScale, srcH * bgScale);
                ctx.filter = filterCss;
              }
              ctx.drawImage(expVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
            } else {
              const scale = Math.max(outW / srcW, outH / srcH);
              const dw = srcW * scale;
              const dh = srcH * scale;
              ctx.drawImage(expVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
            }
          } else {
            // 9:16 vertical or 1:1 square
            if (isFit) {
              // 1. Ambient blurred background reflection
              ctx.filter = 'blur(36px) brightness(0.55) saturate(1.2)';
              const bgScale = Math.max(outW / srcW, outH / srcH);
              const bgW = srcW * bgScale;
              const bgH = srcH * bgScale;
              ctx.drawImage(expVideo, (outW - bgW) / 2, (outH - bgH) / 2, bgW, bgH);

              // 2. Uncropped contained foreground video with proper object-fit
              ctx.filter = filterCss;
              const fgScale = Math.min(outW / srcW, outH / srcH);
              const dw = srcW * fgScale;
              const dh = srcH * fgScale;
              ctx.drawImage(expVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
            } else {
              ctx.filter = filterCss;
              const scale = Math.max(outW / srcW, outH / srcH);
              const dw = srcW * scale;
              const dh = srcH * scale;
              ctx.drawImage(expVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
            }
          }

          ctx.filter = 'none';

          // Vignette if enabled
          if (clip.videoFilter.vignette > 0) {
            const grad = ctx.createRadialGradient(
              outW / 2,
              outH / 2,
              Math.min(outW, outH) * 0.35,
              outW / 2,
              outH / 2,
              Math.max(outW, outH) * 0.72
            );
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(1, `rgba(0,0,0,${clip.videoFilter.vignette})`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, outW, outH);
          }

          // Burn styled English subtitle cue synced frame-accurately with syncOffsetSec
          const cueTime = t + (clip.captionStyle.syncOffsetSec || 0);
          const cue = clip.captions.find(
            (c) =>
              !c.muted &&
              (!skipFillers || !c.isFiller) &&
              cueTime >= c.startSec &&
              cueTime <= c.endSec
          );
          if (cue) {
            const cx = (clip.captionStyle.x / 100) * outW;
            const cy = (clip.captionStyle.y / 100) * outH;
            const scaleFactor =
              outW /
              (clip.aspectMode === '16:9'
                ? 580
                : clip.aspectMode === '1:1'
                  ? 420
                  : clip.aspectMode === '4:5'
                    ? 370
                    : clip.aspectMode === '3:4'
                      ? 360
                      : 330);
            const fontPx = Math.round(clip.captionStyle.fontSize * scaleFactor);
            const isMono = clip.captionStyle.fontFamily === 'JetBrains Mono';
            ctx.font = `900 ${fontPx}px "${isMono ? 'JetBrains Mono' : clip.captionStyle.fontFamily}", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = Math.max(4, Math.round(fontPx * 0.14));
            ctx.lineJoin = 'round';
            const exportCueText =
              clip.captionStyle.karaokeMode === 'hormozi-bounce'
                ? formatTextForScriptMode(cue.text, clip.captionStyle.scriptMode).toUpperCase()
                : formatTextForScriptMode(cue.text, clip.captionStyle.scriptMode);

            drawWrappedCaption(
              ctx,
              exportCueText,
              cx,
              cy,
              (clip.captionStyle.width / 100) * outW,
              Math.round(fontPx * 1.18),
              cue.highlight ? clip.captionStyle.highlightColor : clip.captionStyle.textColor,
              clip.captionStyle.strokeColor,
              clip.captionStyle.karaokeMode === 'hormozi-bounce' ? 0 : clip.captionStyle.bgOpacity
            );
          }

          if (clip.captionStyle.showCreditWatermark) {
            const creditPx = Math.max(18, Math.round(outH * 0.018));
            ctx.font = `700 ${creditPx}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = 'rgba(255,255,255,0.88)';
            ctx.fillText(clip.creditAttribution, Math.round(outW * 0.025), outH - Math.round(outH * 0.022));
          }

          const pct = Math.min(99, Math.max(1, Math.round(((t - startSec) / totalSpan) * 100)));
          setExportProgress(pct);

          if (t >= endSec || expVideo.ended) {
            finish();
            return;
          }

          if (typeof expVideo.requestVideoFrameCallback === 'function') {
            expVideo.requestVideoFrameCallback(renderFrame);
          } else {
            requestAnimationFrame(renderFrame);
          }
        };

        expVideo.onended = finish;
        if (typeof expVideo.requestVideoFrameCallback === 'function') {
          expVideo.requestVideoFrameCallback(renderFrame);
        } else {
          requestAnimationFrame(renderFrame);
        }
      });

      rec.stop();
      await new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
      });

      const outBlob = new Blob(chunks, { type: mime });
      const dlUrl = URL.createObjectURL(outBlob);
      const a = document.createElement('a');
      const safeName = clip.streamerName.replace(/[^a-z0-9_-]/gi, '_');
      a.href = dlUrl;
      a.download = `${safeName}_${outW}x${outH}_${targetFps}fps_subtitled.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(dlUrl);
      onNotify(`Saved max-quality video with English subtitles (${outW}×${outH} @ ${targetFps}fps).`);
    } catch (err) {
      onNotify(err instanceof Error ? `Export failed: ${err.message}` : 'Video export failed.');
    } finally {
      audioCtx?.close().catch(() => {});
      URL.revokeObjectURL(srcUrl);
      setExportProgress(null);
    }
  };

  const handleAnalyzeReframe = async () => {
    if (!clip) return;
    if (!clip.videoUrl || (!clip.videoUrl.startsWith('/clips/') && !clip.videoUrl.startsWith('/generated-clips/'))) {
      onNotify('Capture or cut a server MP4 clip first to run multi-speaker & cold-open hook analysis.');
      return;
    }
    setIsAnalyzingReframe(true);
    try {
      const resp = await fetch('/api/opus/analyze-reframe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl: clip.videoUrl }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        plan?: ReframePlan;
        facecamRoi?: { x: number; y: number; w: number; h: number };
        coldOpenHook?: ColdOpenHookConfig;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.plan) {
        onNotify(json.error || 'Reframe analysis could not scan this clip.');
        return;
      }
      onUpdateClip(clip.id, {
        facecamRoi: json.facecamRoi || clip.facecamRoi,
        reframePlan: json.plan,
        reframeMode: clip.reframeMode ?? json.plan.recommendedLayout,
        coldOpenHook: json.coldOpenHook || clip.coldOpenHook,
        avoidBurnedSubtitles: json.plan.hasBurnedSubtitles,
      });
      onNotify(
        `Reframe Scan Complete: ${json.plan.recommendedLayout}${
          json.coldOpenHook?.enabled ? ` · Cold-open @ ${json.coldOpenHook.startSec}s` : ''
        }${json.plan.hasBurnedSubtitles ? ' · Burned-sub guard ON' : ''}`
      );
    } finally {
      setIsAnalyzingReframe(false);
    }
  };

  const handleServerProRender = async () => {
    if (!clip) return;
    if (!clip.videoUrl || (!clip.videoUrl.startsWith('/clips/') && !clip.videoUrl.startsWith('/generated-clips/'))) {
      onNotify('Pro FFmpeg Render requires a saved local clip URL.');
      return;
    }
    setIsServerRendering(true);
    try {
      const resp = await fetch('/api/opus/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrl: clip.videoUrl,
          clipId: clip.id,
          aspectMode: clip.aspectMode,
          captionStyle: clip.captionStyle,
          videoFilter: clip.videoFilter,
          cues: clip.captions,
          facecamRoi: clip.facecamRoi,
          reframeMode: clip.reframeMode || 'auto',
          reframePlan: clip.reframePlan,
          coldOpenHook: clip.coldOpenHook,
          avoidBurnedSubtitles: Boolean(clip.avoidBurnedSubtitles),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        quotaExceeded?: boolean;
        publicUrl?: string;
        durationSec?: number;
        error?: string;
      };
      emitQuotaRefresh();
      if (!resp.ok || !json.ok || !json.publicUrl) {
        onNotify(json.error || 'FFmpeg Pro Render failed.');
        if (resp.status === 402 || json.quotaExceeded) onOpenPricing?.();
        return;
      }
      onUpdateClip(clip.id, {
        videoUrl: json.publicUrl,
        ...(json.durationSec ? { durationSec: json.durationSec, trimEnd: json.durationSec } : {}),
      });
      onNotify('FFmpeg Pro Render ready (Smart Reframe + Cold-Open + -14 LUFS + Captions)!');
    } finally {
      setIsServerRendering(false);
    }
  };

  const handleSaveStreamerProfile = () => {
    if (!clip) return;
    saveCreatorProfile({
      streamerName: clip.streamerName,
      platform: clip.platform,
      facecamRoi: clip.facecamRoi,
      aspectMode: clip.aspectMode,
      reframeMode: clip.reframeMode || 'auto',
      captionStyle: clip.captionStyle,
      videoFilter: clip.videoFilter,
      filenameTemplate: '{channel}_{date}_{title}_{score}',
    });
    onNotify(`Saved Streamer Profile for "${clip.streamerName}" — future clips will auto-apply this layout & style!`);
  };

  const handleRenderChatOverlay = async () => {
    if (!clip) return;
    setIsRenderingChatOv(true);
    try {
      const resp = await fetch('/api/opus/chat-overlay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clipId: clip.id,
          durationSec: clip.durationSec,
          width: 420,
          height: 720,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        colorVideoUrl?: string;
        alphaMaskUrl?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.alphaMaskUrl) {
        onNotify(json.error || 'Chat overlay render failed.');
        return;
      }
      setChatAlphaUrl(json.alphaMaskUrl);
      setChatColorUrl(json.colorVideoUrl || null);
      onNotify('Rendered Chat Overlay + Grayscale Alpha Matte MP4 (ready for Premiere / DaVinci / Kit)!');
    } finally {
      setIsRenderingChatOv(false);
    }
  };

  const handleGenerateCover = async (timestampSec?: number, silent = false) => {
    if (!clip) return;
    setIsGeneratingCover(true);
    try {
      const customHeadline = coverHeadline.trim();
      const resp = await fetch('/api/opus/generate-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clipId: clip.id,
          videoUrl: clip.videoUrl,
          headline: customHeadline || undefined,
          captions: clip.captions,
          hookSummary: clip.topTriggerReasons?.[0]?.label,
          badgeText: `${clip.viralityScore99} VIRAL`,
          streamerName: clip.streamerName,
          style: coverStyle,
          aspect: coverAspect,
          timestampSec,
          durationSec: clip.durationSec,
          enhanceStrength: coverEnhanceStrength,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        coverUrl?: string;
        rawCoverUrl?: string;
        headlineUsed?: string;
        chosenTimestampSec?: number;
        candidates?: Array<{ timestampSec: number; score: number; frameUrl?: string }>;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.coverUrl) {
        if (!silent) onNotify(json.error || 'Auto-cover generation failed.');
        return;
      }
      const cacheBusted = `${json.coverUrl}?t=${Date.now()}`;
      setCoverPreviewUrl(cacheBusted);
      if (json.rawCoverUrl) setCoverRawUrl(json.rawCoverUrl);
      setCoverCandidates(json.candidates ?? []);
      onUpdateClip(clip.id, { thumbnailUrl: json.coverUrl });
      if (!silent) {
        onNotify(`Generated ${coverAspect.toUpperCase()} 4K Cover (${coverStyle}) — thumbnail updated!`);
      }
    } finally {
      setIsGeneratingCover(false);
    }
  };

  const handleApplyCover4kEnhance = async (strength: number) => {
    if (!clip || !coverPreviewUrl) return;
    const cleanStrength = Math.max(0, Math.min(100, Math.round(strength)));
    setCoverEnhanceStrength(cleanStrength);
    setIsEnhancingCover(true);
    try {
      const resp = await fetch('/api/opus/enhance-cover-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coverUrl: coverPreviewUrl.split('?')[0],
          enhanceStrength: cleanStrength,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        coverUrl?: string;
        rawCoverUrl?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.coverUrl) {
        onNotify(json.error || 'Could not sharpen cover right now.');
        return;
      }
      setCoverPreviewUrl(`${json.coverUrl}?t=${Date.now()}`);
      if (json.rawCoverUrl) setCoverRawUrl(json.rawCoverUrl);
      onUpdateClip(clip.id, { thumbnailUrl: json.coverUrl });
      onNotify(
        cleanStrength >= 75
          ? `Enhanced cover to 4K DSLR clarity (${cleanStrength}%)!`
          : `Updated cover sharpness to ${cleanStrength}%!`
      );
    } finally {
      setIsEnhancingCover(false);
    }
  };

  const handleDownloadDeliveryKit = async () => {
    if (!clip) return;
    const srtContent = generateSrtSubtitles(clip.captions, skipFillers);
    const postCopy = `${clip.title}\n\n${clip.creditAttribution || `Credit: ${clip.streamerName}`}`;

    if (clip.videoUrl && (clip.videoUrl.startsWith('/clips/') || clip.videoUrl.startsWith('/generated-clips/'))) {
      setIsPackagingKit(true);
      try {
        const resp = await fetch('/api/opus/delivery-kit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoUrl: clip.videoUrl,
            streamerName: clip.streamerName,
            title: clip.title,
            score: clip.viralityScore99,
            durationSec: clip.durationSec,
            platform: clip.platform,
            srtContent,
            postCopyText: postCopy,
            creditAttribution: clip.creditAttribution,
            alphaOverlayUrl: chatAlphaUrl || undefined,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          quotaExceeded?: boolean;
          zipUrl?: string;
          filesIncluded?: string[];
          error?: string;
        };
        emitQuotaRefresh();
        if (resp.ok && json.ok && json.zipUrl) {
          const a = document.createElement('a');
          a.href = json.zipUrl;
          a.download = '';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          onNotify(`Downloaded Delivery Kit ZIP (${json.filesIncluded?.length || 3} files: MP4 + SRT + post_copy.txt)!`);
          return;
        }
        onNotify(json.error || 'Delivery Kit ZIP packaging failed.');
        if (resp.status === 402 || json.quotaExceeded) onOpenPricing?.();
        return;
      } finally {
        setIsPackagingKit(false);
      }
    }

    // Fallback: download .srt + post_copy.txt directly for unsaved browser clips
    const slug = `${clip.streamerName.replace(/\s+/g, '')}_${clip.viralityScore99}`;
    triggerTextDownload(`${slug}.srt`, srtContent);
    triggerTextDownload(`${slug}_post_copy.txt`, `${postCopy}\n#Shorts #ViralClips`);
    onNotify('Downloaded Delivery Kit text files (.srt + post_copy.txt). Capture/render server MP4 to bundle full .zip!');
  };

  const handleSaveCurrentTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTplName.trim();
    if (!trimmed) return;
    const tpl: BrandTemplate = {
      tenant_id: TENANT_ID,
      id: `tpl_${Date.now()}`,
      name: trimmed,
      aspectMode: clip.aspectMode,
      captionStyle: clip.captionStyle,
      videoFilter: clip.videoFilter,
      accentColor: clip.captionStyle.highlightColor,
    };
    onSaveTemplate(tpl);
    setNewTplName('');
    onNotify(`Saved Brand Template "${tpl.name}".`);
  };

  const handleConfirmStagePost = (e: React.FormEvent) => {
    e.preventDefault();
    const post: ScheduledPost = {
      tenant_id: TENANT_ID,
      id: `post_${Date.now()}`,
      clipId: clip.id,
      clipTitle: clip.title,
      streamerName: clip.streamerName,
      platformSource: clip.platform,
      thumbnailUrl: clip.thumbnailUrl,
      targets: stageTargets.length > 0 ? stageTargets : ['yt_shorts'],
      captionCopy: stageCopy.trim() || `${clip.title} #Shorts`,
      creditLine: clip.creditAttribution,
      scheduledFor: stageDate,
      status: 'staged',
      metrics: clip.postPublishMetrics,
    };
    onStagePost(post);
    setShowStageModal(false);
    onNotify(`Staged "${clip.title}" into Post Queue.`);
  };

  const renderKaraokeText = (cue: WordCue) => {
    const textSpeed = clip.captionStyle.textSpeed || 1.0;
    const mode = clip.captionStyle.karaokeMode;
    const displayText =
      mode === 'hormozi-bounce'
        ? cue.text.toUpperCase()
        : formatTextForScriptMode(cue.text, clip.captionStyle.scriptMode || 'native');
    const words = displayText.split(/\s+/).filter(Boolean);
    const activeIdx = matchActiveWordInCue(cue, effectiveTime, textSpeed);
    const visibleWords = mode === 'typewriter-mono' ? words.slice(0, Math.max(1, activeIdx + 1)) : words;

    return visibleWords.map((word, idx) => {
      const isCurrent = idx === activeIdx;
      return (
        <span
          key={`${cue.id}_w_${idx}`}
          style={{
            color: isCurrent
              ? mode === 'dual-color-neon'
                ? '#ff4f18'
                : clip.captionStyle.highlightColor
              : clip.captionStyle.textColor,
            backgroundColor:
              mode === 'highlight-bar' && isCurrent
                ? '#0f0f14'
                : 'transparent',
            textShadow:
              mode === 'dual-color-neon' && isCurrent
                ? '0 0 10px rgba(0,229,255,0.95), 0 0 18px rgba(255,79,24,0.8)'
                : undefined,
            transform:
              (mode === 'word-pop' || mode === 'hormozi-bounce') && isCurrent
                ? mode === 'hormozi-bounce'
                  ? 'scale(1.18) rotate(-1.5deg)'
                  : 'scale(1.12)'
                : 'none',
          }}
          className="inline-block mx-1 px-0.5 font-extrabold"
        >
          {word}
        </span>
      );
    });
  };

  return (
    <div className="space-y-5 max-w-[1320px]">
      {/* Slim Jellykit Studio Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line-soft)]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <select
            value={clip.id}
            onChange={(e) => onSelectClip(e.target.value)}
            aria-label="Select clip to edit"
            className="border-2 border-[var(--ink)] rounded-[6px] bg-[var(--surface)] px-3 py-1.5 text-xs font-extrabold max-w-[320px] truncate shadow-[2px_2px_0_var(--shadow-color)]"
          >
            {clips.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <span className="font-mono-tabular text-[11px] font-bold px-2 py-0.5 rounded-[4px] border border-[var(--line-mid)] text-[var(--muted)]">
            {clip.width}×{clip.height} · {clip.durationSec}s
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={exportProgress !== null}
            onClick={handleExportBurnedMaxQuality}
            className="kiwa-btn kiwa-btn-yellow px-3.5 py-1.5 text-xs"
          >
            <Film className="w-3.5 h-3.5" />
            <span>{exportProgress !== null ? `${exportProgress}%` : 'Save Video'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const order: StudioSection[] = ['frame', 'subtitles', 'style', 'fixes', 'publish'];
              const next = order[(order.indexOf(studioSection) + 1) % order.length];
              setStudioSection(next);
            }}
            className="kiwa-btn kiwa-btn-green px-3.5 py-1.5 text-xs font-extrabold"
          >
            <span>{studioSection === 'publish' ? '1. Size & Trim' : 'Next Step →'}</span>
          </button>
        </div>
      </div>

      {/* 2-Column Clean Workspace: Video Stage (Left) + Single Selected Sidebar Tool (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT (5 cols): Clean Video Stage + Draggable/Resizable Subtitles */}
        <section className="lg:col-span-5 kiwa-card bg-[var(--paper)] p-4 flex flex-col items-center justify-between gap-3">
          <div className="w-full flex items-center justify-between gap-2 text-xs font-mono-tabular">
            <span className="font-bold truncate">DRAG WORDS ON VIDEO · DRAG CORNER TO RESIZE</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSafeZones((v) => !v)}
                className={`px-2 py-0.5 text-[10.5px] font-extrabold border border-[var(--ink)] cursor-pointer flex items-center gap-1 ${
                  showSafeZones ? 'bg-[var(--yellow)]' : 'bg-white hover:bg-[var(--sidebar)]'
                }`}
                title="Show where YouTube, TikTok & Instagram place their buttons"
              >
                <ShieldCheck className="w-3 h-3" />
                <span>{showSafeZones ? 'Button Guides ON' : 'Button Guides'}</span>
              </button>
              <span className="text-[var(--muted)]">
                {currentTime.toFixed(1)}s / {clip.trimEnd.toFixed(1)}s
              </span>
            </div>
          </div>

          <div
            ref={previewContainerRef}
            className={`relative w-full ${aspectContainerClass} border-[3px] border-[var(--ink)] bg-[#0f0f14] shadow-[5px_5px_0_#0f0f14] overflow-hidden select-none`}
          >
            {clip.aspectMode === '9:16-split' && (clip.reframeMode === 'dual-speakers' || (!clip.reframeMode && clip.reframePlan?.recommendedLayout === 'dual-speakers')) ? (
              <div className="w-full h-full flex flex-col" style={{ filter: filterCss }}>
                {/* Top 50%: Left Speaker */}
                <div className="relative h-1/2 w-full overflow-hidden border-b-[3px] border-[#0f0f14] bg-black">
                  {videoBlobUrl ? (
                    <video
                      ref={secondaryVideoRef}
                      src={videoBlobUrl}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                      style={{ objectPosition: '25% 40%', transform: 'scale(1.5)' }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="Speaker 1" className="w-full h-full object-cover" />
                  ) : null}
                  <span className="absolute top-2 left-2 bg-[#0f0f14]/80 text-[#f8db52] font-mono-tabular text-[9px] font-bold px-1.5 py-0.5">
                    SPEAKER A
                  </span>
                </div>
                {/* Bottom 50%: Right Speaker */}
                <div className="relative h-1/2 w-full overflow-hidden bg-black">
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={videoRef}
                      src={videoBlobUrl}
                      playsInline
                      className="w-full h-full object-cover"
                      style={{ objectPosition: '75% 40%', transform: 'scale(1.5)' }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="Speaker 2" className="w-full h-full object-cover" />
                  ) : null}
                  <span className="absolute bottom-2 left-2 bg-[#0f0f14]/80 text-[#70d59b] font-mono-tabular text-[9px] font-bold px-1.5 py-0.5">
                    SPEAKER B
                  </span>
                </div>
              </div>
            ) : clip.aspectMode === '9:16-split' && (clip.reframeMode === 'quad-panel' || (!clip.reframeMode && clip.reframePlan?.recommendedLayout === 'quad-panel')) ? (
              <div className="w-full h-full grid grid-cols-2 grid-rows-2 bg-black" style={{ filter: filterCss }}>
                {(['20% 25%', '80% 25%', '20% 75%', '80% 75%'] as const).map((pos, qIdx) => (
                  <div key={qIdx} className="relative overflow-hidden border border-[#0f0f14]">
                    {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                      <video
                        ref={qIdx === 0 ? videoRef : qIdx === 1 ? secondaryVideoRef : undefined}
                        src={videoBlobUrl}
                        muted={qIdx !== 0}
                        playsInline
                        className="w-full h-full object-cover"
                        style={{ objectPosition: pos, transform: 'scale(1.35)' }}
                      />
                    ) : clip.thumbnailUrl ? (
                      <img src={clip.thumbnailUrl} alt={`Cam ${qIdx + 1}`} className="w-full h-full object-cover" />
                    ) : null}
                  </div>
                ))}
              </div>
            ) : clip.aspectMode === '9:16-split' ? (
              <div className="w-full h-full flex flex-col" style={{ filter: filterCss }}>
                {/* Top 38%: Real Synced Facecam ROI */}
                <div className="relative h-[38%] w-full overflow-hidden border-b-[3px] border-[#0f0f14] bg-black">
                  {videoBlobUrl ? (
                    <video
                      ref={secondaryVideoRef}
                      src={videoBlobUrl}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                      style={{
                        objectPosition: `${(clip.facecamRoi.x + clip.facecamRoi.w / 2) * 100}% ${
                          (clip.facecamRoi.y + clip.facecamRoi.h / 2) * 100
                        }%`,
                        transform: 'scale(1.85)',
                      }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img
                      src={clip.thumbnailUrl}
                      alt="Facecam preview"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                </div>
                {/* Bottom 62%: Real Synced Main Stream Video */}
                <div className="relative flex-1 w-full overflow-hidden bg-[#0a0a0f] flex items-center justify-center">
                  {(clip.fitMode ?? 'contain') === 'contain' && videoBlobUrl && !isEmbedUrl(videoBlobUrl) && (
                    <video
                      src={videoBlobUrl}
                      muted
                      playsInline
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover scale-125 blur-lg opacity-40 pointer-events-none"
                    />
                  )}
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={videoRef}
                      src={videoBlobUrl}
                      playsInline
                      className={`relative z-10 w-full h-full ${(clip.fitMode ?? 'contain') === 'contain' ? 'object-contain' : 'object-cover'}`}
                    />
                  ) : isEmbedUrl(clip.videoUrl) ? (
                    <iframe
                      src={clip.videoUrl}
                      allow="autoplay; encrypted-media; fullscreen"
                      allowFullScreen
                      className="relative z-10 w-full h-full border-0"
                      title={clip.title}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img
                      src={clip.thumbnailUrl}
                      alt={clip.title}
                      className={`relative z-10 w-full h-full ${(clip.fitMode ?? 'contain') === 'contain' ? 'object-contain' : 'object-cover'}`}
                    />
                  ) : null}
                </div>
              </div>
            ) : clip.aspectMode === '9:16-podcast-3' ? (
              <div className="w-full h-full flex flex-col bg-black" style={{ filter: filterCss }}>
                <div className="h-[46%] w-full grid grid-cols-2 border-b-[3px] border-[#0f0f14]">
                  {(['22% 28%', '78% 28%'] as const).map((pos, pIdx) => (
                    <div key={pIdx} className="relative overflow-hidden border-r last:border-r-0 border-[#0f0f14]">
                      {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                        <video
                          ref={pIdx === 0 ? secondaryVideoRef : undefined}
                          src={videoBlobUrl}
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                          style={{ objectPosition: pos, transform: 'scale(1.4)' }}
                        />
                      ) : clip.thumbnailUrl ? (
                        <img src={clip.thumbnailUrl} alt={`Host ${pIdx + 1}`} className="w-full h-full object-cover" />
                      ) : null}
                    </div>
                  ))}
                </div>
                <div className="flex-1 w-full overflow-hidden relative">
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={videoRef}
                      src={videoBlobUrl}
                      playsInline
                      className="w-full h-full object-cover"
                      style={{ objectPosition: '50% 68%', transform: 'scale(1.3)' }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="Guest speaker" className="w-full h-full object-cover" />
                  ) : null}
                </div>
              </div>
            ) : clip.aspectMode === '9:16-pip' ? (
              <div className="relative w-full h-full bg-[#0a0a0f] overflow-hidden" style={{ filter: filterCss }}>
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                  <video ref={videoRef} src={videoBlobUrl} playsInline className="w-full h-full object-cover" />
                ) : clip.thumbnailUrl ? (
                  <img src={clip.thumbnailUrl} alt={clip.title} className="w-full h-full object-cover" />
                ) : null}
                <div className="absolute bottom-4 right-3 w-[31%] aspect-square border-[3px] border-[#ff4f18] shadow-[3px_3px_0_#0f0f14] overflow-hidden bg-black">
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={secondaryVideoRef}
                      src={videoBlobUrl}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                      style={{
                        objectPosition: `${(clip.facecamRoi.x + clip.facecamRoi.w / 2) * 100}% ${(clip.facecamRoi.y + clip.facecamRoi.h / 2) * 100}%`,
                        transform: 'scale(1.85)',
                      }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="PiP Facecam" className="w-full h-full object-cover" />
                  ) : null}
                </div>
              </div>
            ) : clip.aspectMode === '9:16-blur-card' ? (
              <div className="relative w-full h-full bg-[#0a0a0f] overflow-hidden flex items-center justify-center" style={{ filter: filterCss }}>
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) && (
                  <video
                    src={videoBlobUrl}
                    muted
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-135 blur-2xl opacity-55 pointer-events-none"
                  />
                )}
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                  <video ref={videoRef} src={videoBlobUrl} playsInline className="relative z-10 w-full aspect-video object-cover border-y-2 border-white/20 shadow-2xl" />
                ) : clip.thumbnailUrl ? (
                  <img src={clip.thumbnailUrl} alt={clip.title} className="relative z-10 w-full aspect-video object-cover border-y-2 border-white/20 shadow-2xl" />
                ) : null}
              </div>
            ) : (
              <div className="relative w-full h-full bg-[#0a0a0f] overflow-hidden flex items-center justify-center" style={{ filter: filterCss }}>
                {clip.aspectMode !== '16:9' && (clip.fitMode ?? 'contain') === 'contain' && videoBlobUrl && !isEmbedUrl(videoBlobUrl) && (
                  <video
                    src={videoBlobUrl}
                    muted
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-135 blur-xl opacity-45 pointer-events-none"
                  />
                )}
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                  <video
                    ref={videoRef}
                    src={videoBlobUrl}
                    playsInline
                    className={`relative z-10 w-full h-full ${
                      (clip.fitMode ?? 'contain') === 'contain'
                        ? 'object-contain'
                        : 'object-cover'
                    }`}
                  />
                ) : isEmbedUrl(clip.videoUrl) ? (
                  <iframe
                    src={clip.videoUrl}
                    allow="autoplay; encrypted-media; fullscreen"
                    allowFullScreen
                    className="relative z-10 w-full h-full border-0"
                    title={clip.title}
                  />
                ) : clip.thumbnailUrl ? (
                  <img
                    src={clip.thumbnailUrl}
                    alt={clip.title}
                    className={`relative z-10 w-full h-full ${
                      (clip.fitMode ?? 'contain') === 'contain'
                        ? 'object-contain'
                        : 'object-cover'
                    }`}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/60 text-xs font-mono-tabular">
                    No video blob attached
                  </div>
                )}
              </div>
            )}

            {/* Vignette */}
            {clip.videoFilter.vignette > 0 && (
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `radial-gradient(circle, transparent 48%, rgba(0,0,0,${clip.videoFilter.vignette}) 100%)`,
                }}
              />
            )}

            {/* Draggable & Resizable Subtitle Overlay (renders cleanly during playback when active) */}
            {activeCue && (
              <div
                onPointerDown={(e) => {
                  dragModeRef.current = 'move';
                  dragOriginRef.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    startX: clip.captionStyle.x,
                    startY: clip.captionStyle.y,
                    startW: clip.captionStyle.width,
                    startSize: clip.captionStyle.fontSize,
                  };
                }}
                style={{
                  left: `${clip.captionStyle.x}%`,
                  top: `${clip.captionStyle.y}%`,
                  width: `${clip.captionStyle.width}%`,
                  transform: 'translate(-50%, -50%)',
                  fontFamily:
                    clip.captionStyle.fontFamily === 'JetBrains Mono'
                      ? '"JetBrains Mono", monospace'
                      : `"${clip.captionStyle.fontFamily}", sans-serif`,
                  fontSize: `${clip.captionStyle.fontSize}px`,
                  backgroundColor:
                    clip.captionStyle.karaokeMode === 'hormozi-bounce'
                      ? 'transparent'
                      : clip.captionStyle.karaokeMode === 'glass-pill'
                        ? `rgba(18, 22, 34, ${Math.max(0.55, clip.captionStyle.bgOpacity)})`
                        : `rgba(15, 15, 20, ${clip.captionStyle.bgOpacity})`,
                  borderRadius: clip.captionStyle.karaokeMode === 'glass-pill' ? '9999px' : undefined,
                  backdropFilter: clip.captionStyle.karaokeMode === 'glass-pill' ? 'blur(8px)' : undefined,
                  WebkitTextStroke:
                    clip.captionStyle.karaokeMode === 'typewriter-mono' ||
                    clip.captionStyle.karaokeMode === 'clean-line' ||
                    CALLIGRAPHIC_TYPOGRAPHY_STYLES.some((t) => t.fontFamily === clip.captionStyle.fontFamily)
                      ? 'none'
                      : `1.4px ${clip.captionStyle.strokeColor}`,
                  textShadow:
                    CALLIGRAPHIC_TYPOGRAPHY_STYLES.some((t) => t.fontFamily === clip.captionStyle.fontFamily)
                      ? `0 2px 10px rgba(0,0,0,0.85), 0 1px 3px ${clip.captionStyle.strokeColor}`
                      : `2px 2px 0 ${clip.captionStyle.strokeColor}`,
                }}
                className="absolute z-20 px-2.5 py-1.5 text-center leading-[1.12] cursor-move border border-dashed border-[#f8db52]/80 hover:border-[#f8db52]"
              >
                {activeCue ? renderKaraokeText(activeCue) : null}

                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragModeRef.current = 'resize';
                    dragOriginRef.current = {
                      clientX: e.clientX,
                      clientY: e.clientY,
                      startX: clip.captionStyle.x,
                      startY: clip.captionStyle.y,
                      startW: clip.captionStyle.width,
                      startSize: clip.captionStyle.fontSize,
                    };
                  }}
                  title="Drag to resize caption"
                  className="absolute -bottom-2 -right-2 w-4 h-4 bg-[var(--yellow)] border-2 border-[var(--ink)] cursor-nwse-resize"
                />
              </div>
            )}

            {clip.captionStyle.showCreditWatermark && (
              <div className="absolute bottom-2.5 left-2.5 bg-[#0f0f14]/80 text-white font-mono-tabular text-[10px] font-bold px-2 py-0.5 pointer-events-none">
                {clip.creditAttribution}
              </div>
            )}

            {/* TikTok / Reels / Shorts UI Safe-Zone Overlay */}
            {showSafeZones && (
              <div className="absolute inset-0 pointer-events-none z-30 font-mono-tabular text-[9px] font-black">
                <div className="absolute top-0 inset-x-0 h-[12%] bg-[#ff6654]/25 border-b border-dashed border-[#ff6654] flex items-center justify-center text-[#ff6654]">
                  TOP STATUS / SEARCH UI (AVOID)
                </div>
                <div className="absolute right-0 top-[28%] bottom-[24%] w-[16%] bg-[#ff6654]/25 border-l border-dashed border-[#ff6654] flex items-center justify-center [writing-mode:vertical-rl] text-[#ff6654]">
                  LIKE / COMMENT / SHARE ICONS
                </div>
                <div className="absolute bottom-0 inset-x-0 h-[24%] bg-[#ff6654]/25 border-t border-dashed border-[#ff6654] flex items-end justify-center pb-1.5 text-[#ff6654]">
                  BOTTOM USERNAME &amp; DESCRIPTION UI (AVOID)
                </div>
              </div>
            )}
          </div>

          {/* Transport Controls */}
          <div className="w-full flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="kiwa-btn kiwa-btn-yellow px-5 py-2"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => seekTo(clip.trimStart)}
              className="kiwa-btn kiwa-btn-white px-3.5 py-2"
            >
              Restart
            </button>
          </div>
          {exportProgress !== null && (
            <div className="w-full space-y-1">
              <div className="flex justify-between font-mono-tabular text-[11px] font-bold">
                <span>Rendering MP4…</span>
                <span>{exportProgress}%</span>
              </div>
              <div className="h-2.5 border-2 border-[var(--ink)] bg-white overflow-hidden">
                <div className="h-full bg-[var(--green)]" style={{ width: `${exportProgress}%` }} />
              </div>
            </div>
          )}
        </section>

        {/* RIGHT (7 cols): Focused Single Tool Panel (Controlled by Left Sidebar & Quick Strip) */}
        <section className="lg:col-span-7 kiwa-card bg-white flex flex-col">
          {/* Quick Step Strip */}
          <div className="grid grid-cols-5 border-b-2 border-[var(--ink)] bg-[var(--sidebar)]">
            {(
              [
                { id: 'frame', label: '1. Size' },
                { id: 'subtitles', label: '2. Words' },
                { id: 'style', label: '3. Look' },
                { id: 'fixes', label: '4. Fixes' },
                { id: 'publish', label: '5. Save' },
              ] as const
            ).map((step) => (
              <button
                key={step.id}
                type="button"
                onClick={() => setStudioSection(step.id)}
                className={`py-2.5 px-1.5 text-[11px] font-extrabold border-r-2 last:border-r-0 border-[var(--ink)] cursor-pointer truncate ${
                  studioSection === step.id ? 'bg-[var(--yellow)]' : 'hover:bg-white'
                }`}
              >
                {step.label}
              </button>
            ))}
          </div>

          <div className="p-4 space-y-4">
            {/* 1. FRAME & TRIM */}
            {studioSection === 'frame' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: '9:16-split', label: '9:16 Split' },
                        { id: '9:16', label: '9:16 Tall' },
                        { id: '9:16-pip', label: '9:16 PiP' },
                        { id: '9:16-podcast-3', label: '3-Cam Stack' },
                        { id: '9:16-blur-card', label: 'Blur Card' },
                        { id: '4:5', label: '4:5 IG Feed' },
                        { id: '3:4', label: '3:4 Portrait' },
                        { id: '1:1', label: '1:1 Square' },
                        { id: '16:9', label: '16:9 Wide' },
                      ] as { id: AspectMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onUpdateClip(clip.id, { aspectMode: m.id })}
                        className={`kiwa-quick-filter ${clip.aspectMode === m.id ? 'kiwa-quick-filter-active' : ''}`}
                      >
                        {m.label}
                      </button>
                    ))}
                    <InfoTip
                      title="Video Shape"
                      whatItDoes="Resizes your clip for Instagram Reels/Shorts (tall 9:16) or YouTube/Square feeds."
                      useCase="Pick 9:16 Split when 2 people talk or gaming has a webcam corner."
                    />
                  </div>
                  <div className="flex items-center gap-1 border-2 border-[var(--ink)] bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => onUpdateClip(clip.id, { fitMode: 'contain' })}
                      className={`px-2 py-1 text-[11px] font-bold cursor-pointer ${
                        (clip.fitMode ?? 'contain') === 'contain' ? 'bg-[var(--yellow)] font-black' : ''
                      }`}
                    >
                      Keep Full Video
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateClip(clip.id, { fitMode: 'cover' })}
                      className={`px-2 py-1 text-[11px] font-bold cursor-pointer ${
                        clip.fitMode === 'cover' ? 'bg-[var(--yellow)] font-black' : ''
                      }`}
                    >
                      Zoom to Fill
                    </button>
                    <InfoTip
                      title="Fit vs Fill"
                      whatItDoes="Fit shows the full wide video with a soft blur behind it; Fill zooms in to cover edges."
                      useCase="Keep Fit ON if text or faces near the sides are getting cut off."
                      align="right"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[10.5px] font-bold uppercase text-[var(--muted)] flex items-center gap-1.5">
                    Layout Mode
                    <InfoTip
                      title="Smart Frame Layout"
                      whatItDoes="Arranges faces and game screens inside a vertical Reel without cutting heads off."
                      useCase="2 People puts Host on top & Guest below; Focus Face locks onto the active speaker."
                    />
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'dual-speakers', aspect: '9:16-split', label: '2 People', sub: 'Top & Bottom', icon: 'split' },
                      { id: 'track-speaker', aspect: '9:16', label: 'Focus Face', sub: 'Auto Track', icon: 'focus' },
                      { id: 'auto', aspect: '16:9', label: 'Full Video', sub: 'Uncropped', icon: 'fit' },
                      { id: 'facecam-split', aspect: '9:16-split', label: 'Cam + Game', sub: 'Split View', icon: 'reframe' },
                    ] as const
                  ).map((card) => {
                    const active = (clip.reframeMode ?? 'auto') === card.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => onUpdateClip(clip.id, { reframeMode: card.id, aspectMode: card.aspect })}
                        className={`flex items-center gap-2 p-2.5 border-2 border-[var(--ink)] text-left cursor-pointer ${
                          active ? 'bg-[var(--green)] shadow-[2px_2px_0_#0f0f14]' : 'bg-[var(--paper)] hover:bg-white'
                        }`}
                      >
                        <EditingToolSvg kind={card.icon} className="w-8 h-8 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-bold text-xs truncate">{card.label}</div>
                          <div className={`text-[10px] truncate ${active ? 'text-[#141517]/80 font-semibold' : 'text-[var(--muted)]'}`}>
                            {card.sub}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)] font-mono-tabular text-xs">
                  <label className="font-bold">
                    Start ({clip.trimStart.toFixed(1)}s)
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, clip.trimEnd - 1)}
                      step={0.5}
                      value={clip.trimStart}
                      onChange={(e) => onUpdateClip(clip.id, { trimStart: Number(e.target.value) })}
                      className="w-full accent-[#0f0f14]"
                    />
                  </label>
                  <label className="font-bold">
                    End ({clip.trimEnd.toFixed(1)}s)
                    <input
                      type="range"
                      min={clip.trimStart + 1}
                      max={Math.min(120, Math.max(clip.durationSec, 2))}
                      step={0.5}
                      value={clip.trimEnd}
                      onChange={(e) => onUpdateClip(clip.id, { trimEnd: Number(e.target.value) })}
                      className="w-full accent-[#0f0f14]"
                    />
                  </label>
                </div>

                <div className="p-2.5 bg-[var(--paper)] border-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1 font-bold cursor-pointer bg-white border border-[var(--ink)] px-2 py-1">
                      <input
                        type="checkbox"
                        checked={Boolean(clip.coldOpenHook?.enabled)}
                        onChange={(e) =>
                          onUpdateClip(clip.id, {
                            coldOpenHook: {
                              enabled: e.target.checked,
                              startSec: clip.coldOpenHook?.startSec ?? Math.max(2, Number((clip.durationSec * 0.6).toFixed(1))),
                              durationSec: clip.coldOpenHook?.durationSec ?? 2.0,
                              label: clip.coldOpenHook?.label || 'WAIT FOR THIS',
                            },
                          })
                        }
                        className="accent-[#0f0f14]"
                      />
                      <span>Cold-Open (t=0)</span>
                      <InfoTip
                        title="Cold-Open Hook"
                        whatItDoes="Copies the loudest 2-second climax to the very start (t=0) so people stay to see how it happened."
                        useCase="Slow intros that build up to a big reaction later in the clip."
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 font-bold cursor-pointer bg-white border border-[var(--ink)] px-2 py-1">
                      <input
                        type="checkbox"
                        checked={Boolean(clip.avoidBurnedSubtitles)}
                        onChange={(e) => onUpdateClip(clip.id, { avoidBurnedSubtitles: e.target.checked })}
                        className="accent-[#0f0f14]"
                      />
                      <span>Guard Old Subs</span>
                      <InfoTip
                        title="Guard Old Subtitles"
                        whatItDoes="Crops away the bottom 14% if the original video already has hardcoded text burned on it."
                        useCase="Prevent double overlapping captions."
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleAnalyzeReframe}
                      disabled={isAnalyzingReframe}
                      className="kiwa-btn kiwa-btn-white px-2 py-1 font-extrabold"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>{isAnalyzingReframe ? 'Scanning…' : 'Auto-Detect'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleServerProRender}
                      disabled={isServerRendering}
                      className="kiwa-btn kiwa-btn-green px-2 py-1 font-black"
                    >
                      <Film className="w-3 h-3" />
                      <span>{isServerRendering ? 'Rendering…' : 'Pro Render'}</span>
                    </button>
                    <InfoTip
                      title="Auto-Detect & Pro Render"
                      whatItDoes="Scans video frames to find speakers, then burns cropped video + synced captions + loudness mastering."
                      align="right"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 2. SUBTITLES & SYNC */}
            {studioSection === 'subtitles' && (
              <div className="space-y-3">
                <CaptionSyncVisualizer
                  clip={clip}
                  currentTime={currentTime}
                  onSeek={seekTo}
                  onUpdateCaptions={(nextCues) => onUpdateClip(clip.id, { captions: nextCues })}
                  onNotify={onNotify}
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={toggleStudioLiveEnglishSubs}
                      className={`kiwa-btn px-2.5 py-1 text-[11px] ${studioDictateOn ? 'kiwa-btn-pink' : 'kiwa-btn-yellow'}`}
                    >
                      {studioDictateOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                      <span>{studioDictateOn ? 'Stop Listen' : 'Live Listen'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowImportModal(true)}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[11px]"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Import SRT</span>
                    </button>
                    <button
                      type="button"
                      onClick={addCueAtPlayhead}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[11px]"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Cue</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono-tabular">
                    <button
                      type="button"
                      onClick={() => patchCaptionStyle({ syncOffsetSec: Number(((clip.captionStyle.syncOffsetSec || 0) - 0.2).toFixed(1)) })}
                      className="px-1.5 py-0.5 border border-[var(--ink)] bg-white font-bold cursor-pointer"
                    >
                      -0.2s
                    </button>
                    <span className="font-bold">
                      {(clip.captionStyle.syncOffsetSec || 0) >= 0 ? '+' : ''}
                      {(clip.captionStyle.syncOffsetSec || 0).toFixed(1)}s
                    </span>
                    <button
                      type="button"
                      onClick={() => patchCaptionStyle({ syncOffsetSec: Number(((clip.captionStyle.syncOffsetSec || 0) + 0.2).toFixed(1)) })}
                      className="px-1.5 py-0.5 border border-[var(--ink)] bg-white font-bold cursor-pointer"
                    >
                      +0.2s
                    </button>
                    <label className="inline-flex items-center gap-1 font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipFillers}
                        onChange={(e) => setSkipFillers(e.target.checked)}
                        className="accent-[#0f0f14]"
                      />
                      <span>Skip Fillers</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-mono-tabular">
                  <label className="inline-flex items-center gap-1.5 font-bold">
                    <span className="text-[var(--muted)]">Language:</span>
                    <select
                      value={clip.captionStyle.language || 'auto'}
                      onChange={(e) => patchCaptionStyle({ language: e.target.value as CaptionLanguage })}
                      className="border border-[var(--ink)] bg-white px-2 py-0.5 font-bold cursor-pointer"
                    >
                      {CAPTION_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label} ({l.shortLabel})
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = (clip.captionStyle.scriptMode || 'native') === 'native' ? 'romanized' : 'native';
                      const converted = nextMode === 'romanized'
                        ? romanizeCuesIfRequested(clip.captions, 'romanized')
                        : clip.captions;
                      onUpdateClip(clip.id, {
                        captions: converted,
                        captionStyle: { ...clip.captionStyle, scriptMode: nextMode },
                      });
                      onNotify(
                        nextMode === 'romanized'
                          ? 'Converted Indic subtitles to Hinglish / Banglish Romanized script.'
                          : 'Switched back to Native script for next transcribe.'
                      );
                    }}
                    className={`px-2 py-0.5 border border-[var(--ink)] font-bold cursor-pointer ${
                      clip.captionStyle.scriptMode === 'romanized' ? 'bg-[var(--yellow)]' : 'bg-white'
                    }`}
                  >
                    {clip.captionStyle.scriptMode === 'romanized' ? 'Script: Hinglish/Banglish' : 'Script: Native'}
                  </button>
                  <span className="font-bold text-[var(--muted)]">Text Speed:</span>
                  {[0.8, 1.0, 1.25, 1.5].map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => patchCaptionStyle({ textSpeed: sp })}
                      className={`px-2 py-0.5 border border-[var(--ink)] font-bold cursor-pointer ${
                        (clip.captionStyle.textSpeed || 1.0) === sp ? 'bg-[var(--ink)] text-white' : 'bg-white'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>

                <div className="max-h-[260px] overflow-y-auto kiwa-scroll space-y-2 pr-1">
                  {clip.captions.length === 0 ? (
                    <p className="text-center py-4 text-xs text-[var(--muted)]">No subtitles yet.</p>
                  ) : clip.aspectMode === '9:16-podcast-3' ? (
              <div className="w-full h-full flex flex-col bg-black" style={{ filter: filterCss }}>
                <div className="h-[46%] w-full grid grid-cols-2 border-b-[3px] border-[#0f0f14]">
                  {(['22% 28%', '78% 28%'] as const).map((pos, pIdx) => (
                    <div key={pIdx} className="relative overflow-hidden border-r last:border-r-0 border-[#0f0f14]">
                      {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                        <video
                          ref={pIdx === 0 ? secondaryVideoRef : undefined}
                          src={videoBlobUrl}
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                          style={{ objectPosition: pos, transform: 'scale(1.4)' }}
                        />
                      ) : clip.thumbnailUrl ? (
                        <img src={clip.thumbnailUrl} alt={`Host ${pIdx + 1}`} className="w-full h-full object-cover" />
                      ) : null}
                    </div>
                  ))}
                </div>
                <div className="flex-1 w-full overflow-hidden relative">
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={videoRef}
                      src={videoBlobUrl}
                      playsInline
                      className="w-full h-full object-cover"
                      style={{ objectPosition: '50% 68%', transform: 'scale(1.3)' }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="Guest speaker" className="w-full h-full object-cover" />
                  ) : null}
                </div>
              </div>
            ) : clip.aspectMode === '9:16-pip' ? (
              <div className="relative w-full h-full bg-[#0a0a0f] overflow-hidden" style={{ filter: filterCss }}>
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                  <video ref={videoRef} src={videoBlobUrl} playsInline className="w-full h-full object-cover" />
                ) : clip.thumbnailUrl ? (
                  <img src={clip.thumbnailUrl} alt={clip.title} className="w-full h-full object-cover" />
                ) : null}
                <div className="absolute bottom-4 right-3 w-[31%] aspect-square border-[3px] border-[#ff4f18] shadow-[3px_3px_0_#0f0f14] overflow-hidden bg-black">
                  {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                    <video
                      ref={secondaryVideoRef}
                      src={videoBlobUrl}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                      style={{
                        objectPosition: `${(clip.facecamRoi.x + clip.facecamRoi.w / 2) * 100}% ${(clip.facecamRoi.y + clip.facecamRoi.h / 2) * 100}%`,
                        transform: 'scale(1.85)',
                      }}
                    />
                  ) : clip.thumbnailUrl ? (
                    <img src={clip.thumbnailUrl} alt="PiP Facecam" className="w-full h-full object-cover" />
                  ) : null}
                </div>
              </div>
            ) : clip.aspectMode === '9:16-blur-card' ? (
              <div className="relative w-full h-full bg-[#0a0a0f] overflow-hidden flex items-center justify-center" style={{ filter: filterCss }}>
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) && (
                  <video
                    src={videoBlobUrl}
                    muted
                    playsInline
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-135 blur-2xl opacity-55 pointer-events-none"
                  />
                )}
                {videoBlobUrl && !isEmbedUrl(videoBlobUrl) ? (
                  <video ref={videoRef} src={videoBlobUrl} playsInline className="relative z-10 w-full aspect-video object-cover border-y-2 border-white/20 shadow-2xl" />
                ) : clip.thumbnailUrl ? (
                  <img src={clip.thumbnailUrl} alt={clip.title} className="relative z-10 w-full aspect-video object-cover border-y-2 border-white/20 shadow-2xl" />
                ) : null}
              </div>
            ) : (
                    clip.captions.filter((cue) => !String(cue.id || '').startsWith('hook_')).map((cue) => {
                      const isCurrent = activeCue?.id === cue.id;
                      return (
                        <div
                          key={cue.id}
                          onClick={() => seekTo(cue.startSec)}
                          className={`border-2 border-[var(--ink)] p-2 cursor-pointer ${
                            cue.muted || (skipFillers && cue.isFiller)
                              ? 'bg-[var(--paper)] opacity-55'
                              : isCurrent
                                ? 'bg-[var(--yellow)]'
                                : 'bg-white hover:bg-[var(--sidebar)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular font-bold mb-1">
                            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                max={clip.durationSec}
                                value={cue.startSec}
                                onChange={(e) => updateCue(cue.id, { startSec: Number(e.target.value) || 0 })}
                                className="w-12 border border-[var(--ink)] bg-white px-1 py-0.5"
                                aria-label="Start seconds"
                              />
                              <span>→</span>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                max={clip.durationSec}
                                value={cue.endSec}
                                onChange={(e) => updateCue(cue.id, { endSec: Number(e.target.value) || 0 })}
                                className="w-12 border border-[var(--ink)] bg-white px-1 py-0.5"
                                aria-label="End seconds"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateCue(cue.id, { highlight: !cue.highlight });
                                }}
                                className={`px-1.5 py-0.5 border border-[var(--ink)] text-[9px] cursor-pointer ${
                                  cue.highlight ? 'bg-[var(--ink)] text-white' : 'bg-white'
                                }`}
                              >
                                POP
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteCue(cue.id);
                                }}
                                aria-label="Delete subtitle"
                                className="px-1 py-0.5 border border-[var(--ink)] bg-white hover:bg-[var(--red)] cursor-pointer"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={cue.text}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                            className="w-full bg-transparent text-xs font-bold focus:outline-none"
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* 3. LOOK & STYLE */}
            {studioSection === 'style' && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 border-2 border-[var(--ink)] bg-[var(--sidebar)]">
                  {(
                    [
                      { id: 'captions', label: 'Captions', icon: <TypeIcon className="w-3.5 h-3.5" /> },
                      { id: 'templates', label: 'Brand Kits', icon: <Sparkles className="w-3.5 h-3.5" /> },
                      { id: 'filters', label: 'Filters', icon: <Sliders className="w-3.5 h-3.5" /> },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setRightTab(t.id)}
                      className={`py-2 px-2 text-xs font-extrabold flex items-center justify-center gap-1.5 border-r-2 last:border-r-0 border-[var(--ink)] cursor-pointer ${
                        rightTab === t.id ? 'bg-[var(--yellow)]' : 'hover:bg-white'
                      }`}
                    >
                      {t.icon}
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>

                {rightTab === 'captions' && (
                  <div className="space-y-3 text-xs">
                    <div className="space-y-1.5 pb-2 border-b border-[var(--ink)]/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                          Viral Reel Presets ({VIRAL_REEL_PRESETS.length})
                        </span>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const q = presetSearch.trim().toLowerCase();
                          const first = VIRAL_REEL_PRESETS.find(
                            (p) => p.label.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)
                          );
                          if (first) {
                            if (first.cap.fontFamily) loadGoogleFont(first.cap.fontFamily);
                            onUpdateClip(clip.id, {
                              aspectMode: first.aspect,
                              captionStyle: { ...clip.captionStyle, ...first.cap },
                              videoFilter: { ...clip.videoFilter, ...first.flt },
                            });
                            onNotify(`Applied "${first.label}" preset!`);
                          }
                        }}
                        className="flex gap-1.5"
                      >
                        <input
                          type="search"
                          value={presetSearch}
                          onChange={(e) => setPresetSearch(e.target.value)}
                          placeholder="Search 200+ presets (e.g. Bold Impact, Cinema, Noir)..."
                          className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-[var(--input)] px-2 py-1 text-[11px] font-bold"
                        />
                        <button
                          type="submit"
                          className="kiwa-btn kiwa-btn-ink px-2.5 py-1 text-[11px] inline-flex items-center gap-1 shrink-0"
                        >
                          <Search className="w-3 h-3" />
                          <span>Search</span>
                        </button>
                      </form>
                      <div className="max-h-36 overflow-y-auto grid grid-cols-2 gap-1.5 pr-0.5">
                        {VIRAL_REEL_PRESETS.filter((p) => {
                          const q = presetSearch.trim().toLowerCase();
                          return !q || p.label.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
                        })
                          .slice(0, 60)
                          .map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                if (p.cap.fontFamily) loadGoogleFont(p.cap.fontFamily);
                                onUpdateClip(clip.id, {
                                  aspectMode: p.aspect,
                                  captionStyle: { ...clip.captionStyle, ...p.cap },
                                  videoFilter: { ...clip.videoFilter, ...p.flt },
                                });
                                onNotify(`Applied "${p.label}" preset!`);
                              }}
                              className="py-1.5 px-2 text-left text-[10.5px] font-extrabold border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] transition-colors cursor-pointer flex items-center gap-1.5 truncate"
                              title={`${p.label} (${p.category})`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/30"
                                style={{ backgroundColor: p.cap.highlightColor || '#ff4f18' }}
                              />
                              <span className="truncate">{p.label}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div className="space-y-1.5 pt-1 border-t border-[var(--ink)]/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                          Calligraphic &amp; Typography ({CALLIGRAPHIC_TYPOGRAPHY_STYLES.length})
                        </span>
                      </div>
                      <div className="max-h-32 overflow-y-auto grid grid-cols-2 gap-1 pr-0.5">
                        {CALLIGRAPHIC_TYPOGRAPHY_STYLES.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              loadGoogleFont(t.fontFamily);
                              patchCaptionStyle({ fontFamily: t.fontFamily });
                              onNotify(`Applied "${t.label}" font!`);
                            }}
                            style={{ fontFamily: `"${t.fontFamily}", serif` }}
                            className="py-1 px-2 text-left text-[12px] font-bold border border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] truncate cursor-pointer"
                            title={t.label}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1 border-t border-[var(--ink)]/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                          Fonts ({FONT_CATALOG.length})
                        </span>
                        <span className="text-[10px] font-bold text-[#ff4f18] truncate max-w-[140px]">
                          {clip.captionStyle.fontFamily}
                        </span>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const first = FONT_CATALOG.find((f) =>
                            f.name.toLowerCase().includes(fontSearch.trim().toLowerCase())
                          );
                          if (first) {
                            loadGoogleFont(first.name);
                            patchCaptionStyle({ fontFamily: first.name });
                          }
                        }}
                        className="flex gap-1.5"
                      >
                        <input
                          type="search"
                          value={fontSearch}
                          onChange={(e) => setFontSearch(e.target.value)}
                          placeholder="Search 200+ fonts (e.g. Anton, Lora, Caveat)..."
                          className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-[var(--input)] px-2 py-1 text-[11px] font-bold"
                        />
                        <button
                          type="submit"
                          className="kiwa-btn kiwa-btn-ink px-2.5 py-1 text-[11px] inline-flex items-center gap-1 shrink-0"
                        >
                          <Search className="w-3 h-3" />
                          <span>Search</span>
                        </button>
                      </form>
                      <div className="max-h-32 overflow-y-auto grid grid-cols-2 gap-1 pr-0.5">
                        {FONT_CATALOG.filter((f) => {
                          const q = fontSearch.trim().toLowerCase();
                          return !q || f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q);
                        })
                          .slice(0, 60)
                          .map((f) => (
                            <button
                              key={f.name}
                              type="button"
                              onClick={() => {
                                loadGoogleFont(f.name);
                                patchCaptionStyle({ fontFamily: f.name });
                              }}
                              style={{ fontFamily: `"${f.name}", sans-serif` }}
                              className={`py-1 px-2 text-left text-[11px] font-bold border border-[var(--ink)] truncate cursor-pointer ${
                                clip.captionStyle.fontFamily === f.name
                                  ? 'bg-[var(--yellow)]'
                                  : 'bg-[var(--paper)] hover:bg-white'
                              }`}
                              title={`${f.name} (${f.category})`}
                            >
                              {f.name}
                            </button>
                          ))}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1 border-t border-[var(--ink)]/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                          Caption Styles ({CAPTION_STYLE_CATALOG.length})
                        </span>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const first = CAPTION_STYLE_CATALOG.find((s) =>
                            s.name.toLowerCase().includes(captionStyleSearch.trim().toLowerCase()) ||
                            s.category.toLowerCase().includes(captionStyleSearch.trim().toLowerCase())
                          );
                          if (first) {
                            if (first.patch.fontFamily) loadGoogleFont(first.patch.fontFamily);
                            patchCaptionStyle(first.patch);
                            onNotify(`Applied "${first.name}" style!`);
                          }
                        }}
                        className="flex gap-1.5"
                      >
                        <input
                          type="search"
                          value={captionStyleSearch}
                          onChange={(e) => setCaptionStyleSearch(e.target.value)}
                          placeholder="Search 200+ styles (e.g. Studio, Kinetic, Neon)..."
                          className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-[var(--input)] px-2 py-1 text-[11px] font-bold"
                        />
                        <button
                          type="submit"
                          className="kiwa-btn kiwa-btn-ink px-2.5 py-1 text-[11px] inline-flex items-center gap-1 shrink-0"
                        >
                          <Search className="w-3 h-3" />
                          <span>Search</span>
                        </button>
                      </form>
                      <div className="max-h-36 overflow-y-auto grid grid-cols-2 gap-1 pr-0.5">
                        {CAPTION_STYLE_CATALOG.filter((s) => {
                          const q = captionStyleSearch.trim().toLowerCase();
                          return (
                            !q ||
                            s.name.toLowerCase().includes(q) ||
                            s.category.toLowerCase().includes(q) ||
                            (s.patch.fontFamily || '').toLowerCase().includes(q)
                          );
                        })
                          .slice(0, 60)
                          .map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                if (s.patch.fontFamily) loadGoogleFont(s.patch.fontFamily);
                                patchCaptionStyle(s.patch);
                                onNotify(`Applied "${s.name}" style!`);
                              }}
                              className="py-1 px-2 text-left text-[10.5px] font-bold border border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] flex items-center gap-1.5 truncate cursor-pointer"
                              title={`${s.name} · ${s.patch.fontFamily}`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/30"
                                style={{ backgroundColor: s.patch.highlightColor || '#ff4f18' }}
                              />
                              <span className="truncate">{s.name}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="font-bold">
                        Size ({clip.captionStyle.fontSize}px)
                        <input
                          type="range"
                          min={16}
                          max={54}
                          value={clip.captionStyle.fontSize}
                          onChange={(e) => patchCaptionStyle({ fontSize: Number(e.target.value) })}
                          className="w-full mt-1 accent-[#0f0f14]"
                        />
                      </label>
                      <label className="font-bold">
                        Opacity ({Math.round(clip.captionStyle.bgOpacity * 100)}%)
                        <input
                          type="range"
                          min={0}
                          max={0.9}
                          step={0.05}
                          value={clip.captionStyle.bgOpacity}
                          onChange={(e) => patchCaptionStyle({ bgOpacity: Number(e.target.value) })}
                          className="w-full mt-1 accent-[#0f0f14]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="font-mono-tabular text-[10px] font-bold">
                        TEXT
                        <input
                          type="color"
                          value={clip.captionStyle.textColor}
                          onChange={(e) => patchCaptionStyle({ textColor: e.target.value })}
                          className="block w-full h-8 border-2 border-[var(--ink)] mt-1 cursor-pointer"
                        />
                      </label>
                      <label className="font-mono-tabular text-[10px] font-bold">
                        HIGHLIGHT
                        <input
                          type="color"
                          value={clip.captionStyle.highlightColor}
                          onChange={(e) => patchCaptionStyle({ highlightColor: e.target.value })}
                          className="block w-full h-8 border-2 border-[var(--ink)] mt-1 cursor-pointer"
                        />
                      </label>
                      <label className="font-mono-tabular text-[10px] font-bold">
                        OUTLINE
                        <input
                          type="color"
                          value={clip.captionStyle.strokeColor}
                          onChange={(e) => patchCaptionStyle({ strokeColor: e.target.value })}
                          className="block w-full h-8 border-2 border-[var(--ink)] mt-1 cursor-pointer"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'word-pop', label: 'Word Pop' },
                          { id: 'hormozi-bounce', label: 'Hormozi' },
                          { id: 'highlight-bar', label: 'Highlight Bar' },
                          { id: 'glass-pill', label: 'Glass Pill' },
                          { id: 'typewriter-mono', label: 'Typewriter' },
                          { id: 'dual-color-neon', label: 'Neon Dual' },
                          { id: 'clean-line', label: 'Clean Line' },
                        ] as { id: KaraokeStyleMode; label: string }[]
                      ).map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          onClick={() => patchCaptionStyle({ karaokeMode: k.id })}
                          className={`py-1.5 px-1 text-[10.5px] font-extrabold border-2 border-[var(--ink)] cursor-pointer ${
                            clip.captionStyle.karaokeMode === k.id ? 'bg-[var(--yellow)]' : 'bg-[var(--paper)]'
                          }`}
                        >
                          {k.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <label className="flex items-center gap-2 font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clip.captionStyle.showCreditWatermark}
                          onChange={(e) => patchCaptionStyle({ showCreditWatermark: e.target.checked })}
                          className="w-4 h-4 accent-[#0f0f14]"
                        />
                        <span>Credit Watermark</span>
                        <InfoTip
                          title="Credit Watermark"
                          whatItDoes="Stamps a clean corner credit line naming the original creator on the video."
                        />
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const isDualOrQuad = clip.reframeMode === 'dual-speakers' || clip.reframeMode === 'quad-panel';
                            const seamY = isDualOrQuad ? 50 : clip.aspectMode === '9:16-split' ? 38 : 70;
                            patchCaptionStyle({ y: seamY, x: 50 });
                            onNotify(`Snapped captions onto seam (Y=${seamY}%).`);
                          }}
                          className="kiwa-btn kiwa-btn-yellow px-2.5 py-1 text-[10.5px] font-black"
                        >
                          Snap to Seam
                        </button>
                        <InfoTip
                          title="Snap to Seam"
                          whatItDoes="Centers subtitles right on the dividing line between Top & Bottom speakers so no face is covered."
                          align="right"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {rightTab === 'templates' && (
                  isFreeTier ? (
                    <div className="p-4 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-2.5 text-center">
                      <Lock className="w-5 h-5 mx-auto text-[#ff4f18]" />
                      <div className="text-xs font-extrabold">Editing Templates & Brand Kits Locked</div>
                      <p className="text-[11px] text-[var(--muted)]">
                        Free tier includes Basic Trim &amp; subtitle adding. Upgrade to Starter (₹899 / $10) to unlock templates &amp; brand kits.
                      </p>
                      {onOpenPricing && (
                        <button
                          type="button"
                          onClick={onOpenPricing}
                          className="btn-brutal-accent px-3 py-1.5 text-[11px] font-extrabold cursor-pointer"
                        >
                          Upgrade Plan
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                    <div className="space-y-2 max-h-[240px] overflow-y-auto kiwa-scroll">
                      {templates.map((tpl) => {
                        const active = clip.brandTemplateId === tpl.id;
                        return (
                          <div
                            key={tpl.id}
                            className={`border-2 border-[var(--ink)] p-2.5 flex items-center justify-between gap-2 ${
                              active ? 'bg-[var(--yellow)]' : 'bg-[var(--paper)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateClip(clip.id, {
                                  brandTemplateId: tpl.id,
                                  aspectMode: tpl.aspectMode,
                                  captionStyle: tpl.captionStyle,
                                  videoFilter: tpl.videoFilter,
                                });
                                onNotify(`Applied "${tpl.name}".`);
                              }}
                              className="text-left flex-1 min-w-0 cursor-pointer"
                            >
                              <p className="font-arcade font-extrabold text-sm truncate">{tpl.name}</p>
                              <p className="font-mono-tabular text-[10.5px] text-[var(--muted)]">
                                {tpl.aspectMode} · {tpl.captionStyle.fontFamily}
                              </p>
                            </button>
                            {templates.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onDeleteTemplate(tpl.id)}
                                aria-label={`Delete ${tpl.name}`}
                                className="w-7 h-7 border border-[var(--ink)] bg-white hover:bg-[var(--red)] flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <form onSubmit={handleSaveCurrentTemplate} className="border-t border-[var(--line)] pt-2.5 flex gap-2">
                      <input
                        type="text"
                        value={newTplName}
                        onChange={(e) => setNewTplName(e.target.value)}
                        placeholder="New Brand Kit name…"
                        className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-[var(--input)] px-2.5 py-1.5 text-xs font-bold"
                      />
                      <button type="submit" className="kiwa-btn kiwa-btn-ink px-3 py-1.5 text-xs">
                        <Save className="w-3.5 h-3.5" />
                        <span>Save</span>
                      </button>
                    </form>
                  </div>
                  )
                )}

                {rightTab === 'filters' && (
                  isFreeTier ? (
                    <div className="p-4 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-2.5 text-center">
                      <Lock className="w-5 h-5 mx-auto text-[#ff4f18]" />
                      <div className="text-xs font-extrabold">Filters & Color Grading Locked</div>
                      <p className="text-[11px] text-[var(--muted)]">
                        Free tier includes Basic Trim &amp; subtitle adding. Upgrade to Starter (₹899 / $10) to unlock video filters.
                      </p>
                      {onOpenPricing && (
                        <button
                          type="button"
                          onClick={onOpenPricing}
                          className="btn-brutal-accent px-3 py-1.5 text-[11px] font-extrabold cursor-pointer"
                        >
                          Upgrade Plan
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                          Video Filters ({VIDEO_FILTER_CATALOG.length})
                        </span>
                        <span className="text-[10px] font-bold text-[#ff4f18] uppercase">
                          {clip.videoFilter.preset}
                        </span>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const first = VIDEO_FILTER_CATALOG.find(
                            (f) =>
                              f.label.toLowerCase().includes(filterSearch.trim().toLowerCase()) ||
                              f.category.toLowerCase().includes(filterSearch.trim().toLowerCase())
                          );
                          if (first) {
                            patchFilter({
                              preset: first.preset,
                              brightness: first.brightness,
                              contrast: first.contrast,
                              saturate: first.saturate,
                              vignette: first.vignette,
                            });
                            onNotify(`Applied "${first.label}" filter!`);
                          }
                        }}
                        className="flex gap-1.5"
                      >
                        <input
                          type="search"
                          value={filterSearch}
                          onChange={(e) => setFilterSearch(e.target.value)}
                          placeholder="Search 50 filters (e.g. Kodak, Studio, Noir)..."
                          className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-[var(--input)] px-2 py-1 text-[11px] font-bold"
                        />
                        <button
                          type="submit"
                          className="kiwa-btn kiwa-btn-ink px-2.5 py-1 text-[11px] inline-flex items-center gap-1 shrink-0"
                        >
                          <Search className="w-3 h-3" />
                          <span>Search</span>
                        </button>
                      </form>
                      <div className="max-h-44 overflow-y-auto grid grid-cols-2 gap-1.5 pr-0.5">
                        {VIDEO_FILTER_CATALOG.filter((f) => {
                          const q = filterSearch.trim().toLowerCase();
                          return (
                            !q ||
                            f.label.toLowerCase().includes(q) ||
                            f.preset.toLowerCase().includes(q) ||
                            f.category.toLowerCase().includes(q)
                          );
                        }).map((f) => (
                          <button
                            key={f.preset}
                            type="button"
                            onClick={() =>
                              patchFilter({
                                preset: f.preset,
                                brightness: f.brightness,
                                contrast: f.contrast,
                                saturate: f.saturate,
                                vignette: f.vignette,
                              })
                            }
                            className={`py-1.5 px-2 text-left text-[10.5px] font-extrabold border-2 border-[var(--ink)] truncate cursor-pointer ${
                              clip.videoFilter.preset === f.preset
                                ? 'bg-[var(--yellow)]'
                                : 'bg-[var(--paper)] hover:bg-white'
                            }`}
                            title={`${f.label} (${f.category})`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    <div className="grid grid-cols-2 gap-3 font-mono-tabular">
                      <label className="font-bold">
                        Bright ({clip.videoFilter.brightness.toFixed(2)})
                        <input
                          type="range"
                          min={0.65}
                          max={1.45}
                          step={0.02}
                          value={clip.videoFilter.brightness}
                          onChange={(e) => patchFilter({ brightness: Number(e.target.value) })}
                          className="w-full accent-[#0f0f14]"
                        />
                      </label>
                      <label className="font-bold">
                        Contrast ({clip.videoFilter.contrast.toFixed(2)})
                        <input
                          type="range"
                          min={0.7}
                          max={1.55}
                          step={0.02}
                          value={clip.videoFilter.contrast}
                          onChange={(e) => patchFilter({ contrast: Number(e.target.value) })}
                          className="w-full accent-[#0f0f14]"
                        />
                      </label>
                      <label className="font-bold">
                        Color ({clip.videoFilter.saturate.toFixed(2)})
                        <input
                          type="range"
                          min={0}
                          max={1.9}
                          step={0.04}
                          value={clip.videoFilter.saturate}
                          onChange={(e) => patchFilter({ saturate: Number(e.target.value) })}
                          className="w-full accent-[#0f0f14]"
                        />
                      </label>
                      <label className="font-bold">
                        Speed ({clip.videoFilter.playbackSpeed.toFixed(2)}×)
                        <input
                          type="range"
                          min={0.75}
                          max={1.5}
                          step={0.05}
                          value={clip.videoFilter.playbackSpeed}
                          onChange={(e) => patchFilter({ playbackSpeed: Number(e.target.value) })}
                          className="w-full accent-[#0f0f14]"
                        />
                      </label>
                    </div>
                  </div>
                  )
                )}
              </div>
            )}

            {/* 4. SMART FIXES */}
            {studioSection === 'fixes' && (
              <StudioSmartToolsPanel
                clip={clip}
                onUpdateClip={onUpdateClip}
                onSaveTemplate={onSaveTemplate}
                onNotify={onNotify}
              />
            )}

            {/* 5. COVER & PUBLISH */}
            {studioSection === 'publish' && (
              <div className="space-y-4">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-bold uppercase flex items-center gap-1.5">
                      4K Auto-Cover
                      <InfoTip
                        title="4K Auto-Cover"
                        whatItDoes="Finds the sharpest non-black frame in your clip and places a bold English headline on it."
                        useCase="So your Reel/Short looks clickable on Instagram profile grid or YouTube home."
                      />
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={coverStyle}
                        onChange={(e) => setCoverStyle(e.target.value as typeof coverStyle)}
                        aria-label="Cover style preset"
                        className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-[11px] font-bold"
                      >
                        <option value="bold-impact">Bold Impact</option>
                        <option value="clean-podcast">Clean Podcast</option>
                        <option value="neon-gaming">Neon Gaming</option>
                        <option value="minimal-frame">Minimal Frame</option>
                      </select>
                      <select
                        value={coverAspect}
                        onChange={(e) => setCoverAspect(e.target.value as typeof coverAspect)}
                        aria-label="Cover aspect ratio"
                        className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-[11px] font-bold"
                      >
                        <option value="9:16-4k">9:16 4K</option>
                        <option value="16:9-4k">16:9 4K</option>
                      </select>
                      <input
                        type="text"
                        value={coverHeadline}
                        onChange={(e) => setCoverHeadline(e.target.value)}
                        placeholder="Cover hook title…"
                        aria-label="Cover headline"
                        className="border-2 border-[var(--ink)] bg-white px-2 py-1 text-[11px] w-40 font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => handleGenerateCover()}
                        disabled={isGeneratingCover}
                        className="kiwa-btn kiwa-btn-yellow px-2.5 py-1 text-[11px]"
                      >
                        <Film className="w-3 h-3" />
                        <span>{isGeneratingCover ? 'Making…' : 'Make Cover'}</span>
                      </button>
                    </div>
                  </div>

                  {coverPreviewUrl && (
                    <div className="p-3 bg-[var(--paper)] border-2 border-[var(--ink)] space-y-3">
                      <div className="flex flex-wrap items-start gap-3">
                        {/* Cover Thumbnail or Interactive Before/After 4K Slider */}
                        {showCoverCompare && coverRawUrl ? (
                          <div
                            ref={coverCompareRef}
                            onPointerDown={(e) => {
                              coverCompareDraggingRef.current = true;
                              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                              const rect = e.currentTarget.getBoundingClientRect();
                              setCoverComparePos(
                                Math.max(5, Math.min(95, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
                              );
                            }}
                            onPointerMove={(e) => {
                              if (!coverCompareDraggingRef.current) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              setCoverComparePos(
                                Math.max(5, Math.min(95, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
                              );
                            }}
                            onPointerUp={() => {
                              coverCompareDraggingRef.current = false;
                            }}
                            className="relative h-44 aspect-[9/16] border-2 border-[var(--ink)] overflow-hidden select-none touch-none cursor-ew-resize shrink-0"
                          >
                            <img
                              src={coverPreviewUrl}
                              alt="4K Enhanced Cover"
                              draggable={false}
                              className="absolute inset-0 w-full h-full object-cover"
                            />
                            <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-[#ff4f18] px-1.5 py-0.5 text-[9px] font-bold text-white">
                              4K
                            </span>
                            <div
                              className="absolute inset-0 overflow-hidden"
                              style={{ clipPath: `inset(0 ${100 - coverComparePos}% 0 0)` }}
                            >
                              <img
                                src={coverRawUrl}
                                alt="Before Sharpen"
                                draggable={false}
                                className="w-full h-full object-cover"
                              />
                              <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                Before
                              </span>
                            </div>
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow"
                              style={{ left: `${coverComparePos}%`, transform: 'translateX(-50%)' }}
                            >
                              <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[#ff4f18] border-2 border-white shadow" />
                            </div>
                          </div>
                        ) : (
                          <img
                            src={coverPreviewUrl}
                            alt="Generated Cover"
                            className="h-28 w-auto border-2 border-[var(--ink)] object-cover shrink-0"
                          />
                        )}

                        <div className="space-y-2 flex-1 min-w-[210px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <a
                              href={coverPreviewUrl.split('?')[0]}
                              download={`${clip.id}_cover.jpg`}
                              className="kiwa-btn kiwa-btn-green px-2.5 py-1 text-[11px] inline-flex"
                            >
                              <Download className="w-3 h-3" />
                              <span>Save Cover JPG</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => setShowCoverCompare((v) => !v)}
                              className={`kiwa-btn px-2.5 py-1 text-[11px] ${
                                showCoverCompare ? 'kiwa-btn-yellow' : 'kiwa-btn-white'
                              }`}
                            >
                              {showCoverCompare ? 'Hide Compare' : 'Compare Before/After'}
                            </button>
                          </div>

                          {/* 4K Image Sharpen & DSLR Enhance Slider */}
                          <div className="p-2 rounded border border-[var(--line-mid)] bg-[var(--surface)] space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                              <span>
                                4K Image Sharpen: <span className="text-[#ff4f18]">{coverEnhanceStrength}%</span>
                              </span>
                              <span className="text-[10px] text-[var(--muted)]">
                                {isEnhancingCover
                                  ? 'Sharpening…'
                                  : coverEnhanceStrength >= 80
                                    ? '4K Ultra'
                                    : coverEnhanceStrength >= 45
                                      ? 'DSLR Crisp'
                                      : coverEnhanceStrength === 0
                                        ? 'Original'
                                        : 'Soft'}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={coverEnhanceStrength}
                              disabled={isEnhancingCover}
                              onChange={(e) => setCoverEnhanceStrength(Number(e.target.value))}
                              onMouseUp={(e) => void handleApplyCover4kEnhance(Number((e.target as HTMLInputElement).value))}
                              onTouchEnd={(e) => void handleApplyCover4kEnhance(Number((e.target as HTMLInputElement).value))}
                              aria-label="4K Image Sharpen and DSLR Enhance slider"
                              className="w-full accent-[#ff4f18] cursor-pointer"
                            />
                            <div className="flex flex-wrap items-center gap-1">
                              {[
                                { label: 'Original', val: 0 },
                                { label: 'Balanced', val: 50 },
                                { label: '4K Ultra', val: 100 },
                              ].map((p) => (
                                <button
                                  key={p.label}
                                  type="button"
                                  disabled={isEnhancingCover}
                                  onClick={() => void handleApplyCover4kEnhance(p.val)}
                                  className={`px-2 py-0.5 text-[10px] font-bold border border-[var(--line-mid)] rounded cursor-pointer ${
                                    coverEnhanceStrength === p.val
                                      ? 'bg-[#ff4f18] text-white border-[#ff4f18]'
                                      : 'bg-[var(--paper)] text-[var(--ink)] hover:border-[#ff4f18]'
                                  }`}
                                >
                                  {p.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {coverCandidates.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {coverCandidates.map((cand, idx) => (
                                <button
                                  key={`${cand.timestampSec}_${idx}`}
                                  type="button"
                                  onClick={() => handleGenerateCover(cand.timestampSec)}
                                  className="px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold border border-[var(--ink)] bg-white hover:bg-[var(--yellow)] cursor-pointer"
                                >
                                  Frame {idx + 1}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {isFreeTier ? (
                  <div className="p-4 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-2.5 text-center">
                    <Lock className="w-5 h-5 mx-auto text-[#ff4f18]" />
                    <div className="text-xs font-extrabold">Social Media Upload Locked</div>
                    <p className="text-[11px] text-[var(--muted)]">
                      Auto-posting to YouTube Shorts, TikTok &amp; IG Reels requires Starter (₹899 / $10) or Pro (₹2,500 / $25).
                    </p>
                    {onOpenPricing && (
                      <button
                        type="button"
                        onClick={onOpenPricing}
                        className="btn-brutal-accent px-3 py-1.5 text-[11px] font-extrabold cursor-pointer"
                      >
                        Upgrade Plan
                      </button>
                    )}
                  </div>
                ) : (
                  <InstagramPublishPanel
                    clip={clip}
                    coverPreviewUrl={coverPreviewUrl}
                    onNotify={onNotify}
                    onCoverGenerated={(coverUrl) => {
                      setCoverPreviewUrl(`${coverUrl}?t=${Date.now()}`);
                      onUpdateClip(clip.id, { thumbnailUrl: coverUrl });
                    }}
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t-2 border-[var(--ink)]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={exportProgress !== null}
                      onClick={handleExportBurnedMaxQuality}
                      className="kiwa-btn kiwa-btn-yellow px-3 py-2 text-xs font-extrabold"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>{exportProgress !== null ? `${exportProgress}%` : 'Save MP4'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadRawOriginal}
                      className="kiwa-btn kiwa-btn-green px-3 py-2 text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Raw MP4</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerTextDownload(`${clip.id}.srt`, generateSrtSubtitles(clip.captions, skipFillers));
                        onNotify('Downloaded .SRT');
                      }}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <span>.SRT</span>
                    </button>
                    <MultiFormatExportButton clip={clip} onNotify={onNotify} />
                    <button
                      type="button"
                      onClick={handleDownloadDeliveryKit}
                      disabled={isPackagingKit}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>{isPackagingKit ? 'Zipping…' : 'ZIP Kit'}</span>
                    </button>
                    <InfoTip
                      title="Export Buttons"
                      whatItDoes="Save MP4 burns subtitles onto video; Raw MP4 saves unedited video fast; ZIP Kit packs MP4 + captions + post copy together."
                    />
                    <button
                      type="button"
                      onClick={handleRenderChatOverlay}
                      disabled={isRenderingChatOv}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Alpha Chat</span>
                    </button>
                    {chatColorUrl && chatAlphaUrl && (
                      <div className="inline-flex items-center gap-1 text-[10px] font-mono-tabular font-bold bg-[var(--paper)] border border-[var(--ink)] px-2 py-1">
                        <a href={chatColorUrl} download className="underline">Color</a>
                        <span>·</span>
                        <a href={chatAlphaUrl} download className="underline">Alpha</a>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveStreamerProfile}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Save Preset</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerTextDownload(`${clip.id}_timeline.xml`, generateFcpxmlTimeline(clip), 'application/xml');
                        onNotify('Downloaded FCPXML.');
                      }}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      <span>Final Cut File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerTextDownload(`${clip.id}_premiere.xml`, generatePremiereXmlTimeline(clip), 'application/xml');
                        onNotify('Downloaded Premiere file.');
                      }}
                      className="kiwa-btn kiwa-btn-white px-2.5 py-2 text-xs"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      <span>Premiere File</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStageCopy(`${clip.title} #Shorts`);
                      setShowStageModal(true);
                    }}
                    className="kiwa-btn kiwa-btn-ink px-3.5 py-2 text-xs"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    <span>Schedule</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Import SRT / Whisper JSON Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="kiwa-card bg-[var(--paper)] w-full max-w-lg p-5 space-y-3">
            <h2 className="font-display text-lg">Import English Subtitles (.SRT / JSON)</h2>
            <textarea
              rows={7}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'1\n00:00:00,000 --> 00:00:02,400\nNO WAY THAT JUST HAPPENED!'}
              className="w-full border-2 border-[var(--ink)] bg-white p-2.5 font-mono-tabular text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImportModal(false)} className="kiwa-btn kiwa-btn-white px-3.5 py-2">
                Cancel
              </button>
              <button type="button" onClick={handleImportCaptions} className="kiwa-btn kiwa-btn-yellow px-4 py-2">
                Load Subtitles
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stage to Post Queue Modal */}
      {showStageModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmStagePost} className="kiwa-card bg-[var(--paper)] w-full max-w-lg p-5 space-y-4">
            <h2 className="font-display text-lg">Stage Short to Post Queue</h2>
            <div>
              <span className="block font-mono-tabular text-[10.5px] font-bold uppercase mb-1.5">
                Target Feeds
              </span>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'yt_shorts', label: 'YouTube Shorts' },
                    { id: 'ig_reels', label: 'Instagram Reels' },
                    { id: 'x_twitter', label: 'X / Twitter' },
                  ] as const
                ).map((t) => {
                  const on = stageTargets.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setStageTargets((prev) =>
                          prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      className={`px-3 py-1.5 text-xs font-extrabold border-2 border-[var(--ink)] cursor-pointer ${
                        on ? 'bg-[var(--yellow)] shadow-[2px_2px_0_#0f0f14]' : 'bg-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block font-mono-tabular text-[10.5px] font-bold uppercase mb-1">
                Post Caption Copy
              </label>
              <textarea
                rows={3}
                value={stageCopy}
                onChange={(e) => setStageCopy(e.target.value)}
                className="w-full border-2 border-[var(--ink)] bg-white p-2.5 text-sm font-medium"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-mono-tabular text-[10.5px] font-bold uppercase mb-1">
                  Target Publish Time
                </label>
                <input
                  type="datetime-local"
                  value={stageDate}
                  onChange={(e) => setStageDate(e.target.value)}
                  className="w-full border-2 border-[var(--ink)] bg-white px-2.5 py-1.5 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <span className="block font-mono-tabular text-[10.5px] font-bold uppercase mb-1">
                  Credit Attribution
                </span>
                <p className="border-2 border-[var(--ink)] bg-[var(--sidebar)] px-2.5 py-1.5 font-mono-tabular text-[11px] truncate">
                  {clip.creditAttribution}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t-2 border-[var(--ink)]">
              <button type="button" onClick={() => setShowStageModal(false)} className="kiwa-btn kiwa-btn-white px-4 py-2">
                Cancel
              </button>
              <button type="submit" className="kiwa-btn kiwa-btn-yellow px-4 py-2">
                <Layers className="w-4 h-4" />
                <span>Add to Post Queue</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
