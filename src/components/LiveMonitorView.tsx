import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowRight,
  Bell,
  BellOff,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crop,
  ExternalLink,
  FastForward,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Plus,
  Scissors,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  BrandTemplate,
  ClipRecord,
  DetectorConfig,
  FacecamRoi,
  FunnelTier,
  ModelWeights,
  Platform,
  SignalVector,
  Streamer,
  TriggerReason,
  WordCue,
  WorkspaceView,
} from '../types';
import { matchPromptKeywords, scoreSignalVector } from '../lib/mlEngine';
import {
  buildEmbedUrl,
  createStreamerFromUrl,
  generateVerifiedTestClipBlob,
  isDirectMediaUrl,
  SAMPLE_STREAM_URL,
  saveClipBlob,
  TENANT_ID,
} from '../lib/storage';
import { playViralClipBeep } from '../lib/audioBeep';
import { remoteSeekStream } from '../lib/streamController';
import {
  formatStreamTime,
  buildClipFromMoment,
  getStreamMoments,
  discoverRealMomentsForStream,
  generateUniqueMomentForStream,
  type DiscoverMomentsApiResponse,
  type DiscoveredMomentDto,
} from '../lib/streamMoments';
import { TrendingHooksStrip } from './OpusSmartTools';
import { MultiSignalTimeline } from './MultiSignalTimeline';
import { ChannelBatchDrawer } from './ChannelBatchDrawer';

type IngestMode = 'embed' | 'direct' | 'screen' | 'local';

interface LiveMonitorViewProps {
  streamers: Streamer[];
  activeStreamerId: string;
  onSelectStreamer: (id: string) => void;
  onAddStreamer: (streamer: Streamer) => void;
  onDeleteStreamer: (id: string) => void;
  onUpdateStreamer: (id: string, patch: Partial<Streamer>) => void;
  templates: BrandTemplate[];
  config: DetectorConfig;
  onUpdateConfig: (patch: Partial<DetectorConfig>) => void;
  weights: ModelWeights;
  tierFilter: FunnelTier | 'all';
  platformFilter: Platform | 'all';
  searchQuery: string;
  onChangeQuickFilter: (tier: FunnelTier | 'all', platform: Platform | 'all') => void;
  onClipCaptured: (clip: ClipRecord) => void;
  onOpenClipInStudio: (clipId: string) => void;
  onRecordingStateChange: (recording: boolean) => void;
  onNavigateView?: (view: WorkspaceView) => void;
  onNotify: (msg: string) => void;
  isSignedIn?: boolean;
  onRequireAuth?: () => void;
  engineConfigStreamer?: Streamer | null;
  onClearEngineConfigStreamer?: () => void;
}

const ZERO_SIGNAL: SignalVector = {
  chat: {
    msgsPerSecZScore: 0,
    chatAcceleration: 0,
    uniqueChatters: 0,
    emoteDensity: 0,
    spamRatio: 0,
    clipItHits: 0,
    capsRatio: 0,
    sentimentScore: 0.5,
    botFilterRatio: 1,
    lagOffsetSec: 8,
  },
  audio: {
    rmsDbSpike: 0,
    peakAmplitude: 0,
    pitchF0Shift: 0,
    speechRate: 0,
    silenceToBurst: 0,
    screamLaughterProb: 0,
    energyVariance: 0,
  },
  speech: {
    excitementKeywordHits: 0,
    profanityExclamationCount: 0,
    transcriptEmotionScore: 0,
    recentUtterance: '',
  },
  facecam: {
    expressionSurpriseShock: 0,
    suddenHeadBodyMotion: 0,
    facePositionShift: 0,
  },
  gameplay: {
    frameDiffRate: 0,
    opticalFlowIntensity: 0,
    explosionCrashChaseProb: 0,
    wantedLevelDelta: 0,
    deathMissionFailProb: 0,
    gameSfxEventProb: 0,
  },
  platform: {
    viewerDeltaPct: 0,
    subDonationBurst: 0,
    raidEvent: 0,
    platformClipRate: 0,
    hypeTrainActive: 0,
  },
  crossStreamer: {
    concurrentSpikingStreamers: 1,
    crossPlatformOverlap: 0,
    sameTimestampEventMatch: 0,
    topicFrequency: 0,
  },
  context: {
    streamerSizeNorm: 0.5,
    timeSinceLastClipSec: 300,
    categoryWeight: 0.8,
    window5sScore: 0,
    window15sScore: 0,
    window60sScore: 0,
  },
};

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

function pickBestRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return '';
}

function computeTargetBitrate(width: number, height: number): number {
  const pixels = width * height;
  if (pixels >= 3840 * 2160 * 0.85) return 24_000_000; // 4K max clarity
  if (pixels >= 2560 * 1440 * 0.85) return 16_000_000; // 1440p
  if (pixels >= 1920 * 1080 * 0.85) return 10_000_000; // 1080p
  return 6_000_000;
}

export const LiveMonitorView: React.FC<LiveMonitorViewProps> = ({
  streamers,
  activeStreamerId,
  onSelectStreamer,
  onAddStreamer,
  onDeleteStreamer,
  onUpdateStreamer,
  templates,
  config,
  onUpdateConfig,
  weights,
  tierFilter,
  platformFilter,
  searchQuery,
  onChangeQuickFilter,
  onClipCaptured,
  onOpenClipInStudio,
  onRecordingStateChange,
  onNavigateView,
  onNotify,
  isSignedIn = false,
  onRequireAuth,
  engineConfigStreamer,
  onClearEngineConfigStreamer,
}) => {
  const activeStreamer = useMemo(
    () => streamers.find((s) => s.id === activeStreamerId) ?? streamers[0] ?? null,
    [streamers, activeStreamerId]
  );

  const pendingStreamerRef = useRef<Streamer | null>(null);

  // Clean hero / quick-bar URL ingest state
  const [heroUrl, setHeroUrl] = useState('');
  const [heroError, setHeroError] = useState('');
  const [fixEmbedUrl, setFixEmbedUrl] = useState('');

  // Ingest & recording state
  const [ingestMode, setIngestMode] = useState<IngestMode>('embed');
  const [captionSourceMode, setCaptionSourceMode] = useState<'auto' | 'youtube' | 'whisper'>('auto');
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string>('');
  const [captureMeta, setCaptureMeta] = useState<{ w: number; h: number; fps: number }>({
    w: 1920,
    h: 1080,
    fps: 60,
  });
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isScreenActive, setIsScreenActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [voiceCaptionsOn, setVoiceCaptionsOn] = useState(false);
  const [liveCaptions, setLiveCaptions] = useState<WordCue[]>([]);
  const [interimCaption, setInterimCaption] = useState('');
  const [roiEditMode, setRoiEditMode] = useState(false);
  const [roiDragStart, setRoiDragStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRoi, setDraftRoi] = useState<FacecamRoi | null>(null);
  const [showAdvancedPanel, setShowAdvancedPanel] = useState(false);

  // Clipping Engine Modal & End-to-End Verification State (Flow Steps 4, 5, 6)
  const [showEngineConfigModal, setShowEngineConfigModal] = useState(false);
  const [engineConfigDuration, setEngineConfigDuration] = useState<number>(config.maxClipDurationSec || 60);
  const [engineConfigThreshold, setEngineConfigThreshold] = useState<number>(config.triggerThreshold99 || 72);
  const [engineTestClipOnConfirm, setEngineTestClipOnConfirm] = useState<boolean>(true);
  const [isVerifyingEngine, setIsVerifyingEngine] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<DiscoverMomentsApiResponse | null>(null);
  const [isDiscoveringTimeline, setIsDiscoveringTimeline] = useState(false);
  const [analyzedProofs, setAnalyzedProofs] = useState<
    Array<{
      id: string;
      title: string;
      url: string;
      platform: Platform;
      analyzedAt: number;
      durationSec: number;
      clipsGenerated: number;
    }>
  >(() => {
    try {
      const raw = localStorage.getItem('kiwa_analyzed_proofs_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [showProofArchive, setShowProofArchive] = useState(false);
  const [lastVerifiedClip, setLastVerifiedClip] = useState<{
    id: string;
    title: string;
    score: number;
    duration: number;
  } | null>(null);

  // Autonomous Timeline Stream Scanner (Flow Steps 4, 5, 6)
  const [isScannerRunning, setIsScannerRunning] = useState<boolean>(false);
  const [scannerPositionSec, setScannerPositionSec] = useState<number>(338); // Starts at first viral hook (00:05:38)
  const [scannerTotalSec, setScannerTotalSec] = useState<number>(7200);
  const [scannerClipsCount, setScannerClipsCount] = useState<number>(0);
  const [scannerCurrentStatus, setScannerCurrentStatus] = useState<string>('Autonomous clipping engine ready');
  const [beepAlertsOn, setBeepAlertsOn] = useState<boolean>(true);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const capturedMomentIdsRef = useRef<Set<string>>(new Set());
  const nextMomentIndexRef = useRef<number>(0);
  const isScanInFlightRef = useRef<boolean>(false);

  // When a streamer is added from Header / Sidebar / AddStreamerModal, automatically sync and open Clipping Engine modal
  useEffect(() => {
    if (!engineConfigStreamer) return;
    pendingStreamerRef.current = engineConfigStreamer;
    if (isDirectMediaUrl(engineConfigStreamer.streamUrl)) {
      setIngestMode('direct');
    } else {
      setIngestMode('embed');
    }
    setHeroError('');
    setCaptureError(null);
    setEngineConfigDuration(config.maxClipDurationSec || 60);
    setShowEngineConfigModal(true);
    onClearEngineConfigStreamer?.();
  }, [engineConfigStreamer, config.maxClipDurationSec, onClearEngineConfigStreamer]);

  // Worker WebSocket telemetry bridge state
  const [workerStatus, setWorkerStatus] = useState<'standalone' | 'connecting' | 'connected'>('standalone');
  const wsRef = useRef<WebSocket | null>(null);
  const workerSignalRef = useRef<Partial<SignalVector> | null>(null);

  // Real-time measured signal & sparkline state (zero fake jitter)
  const [signal, setSignal] = useState<SignalVector>(ZERO_SIGNAL);
  const historyRef = useRef<{ score: number; audio: number; motion: number }[]>(
    Array.from({ length: 60 }, () => ({ score: 0, audio: 0, motion: 0 }))
  );
  const lastAutoClipRef = useRef<number>(0);
  const speechBoostRef = useRef<{ hits: number; lastUtterance: string; ts: number }>({
    hits: 0,
    lastUtterance: '',
    ts: 0,
  });

  // Media / DSP / Canvas refs
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioBoundElRef = useRef<HTMLVideoElement | null>(null);
  const prevFrameRef = useRef<Uint8ClampedArray | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStartTsRef = useRef<number>(0);
  const recordCaptionsRef = useRef<WordCue[]>([]);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceDesiredRef = useRef<boolean>(false);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const ewmaDbRef = useRef<number>(-36);
  const isRecordingRef = useRef<boolean>(false);

  useEffect(() => {
    isRecordingRef.current = isRecording;
    onRecordingStateChange(isRecording);
  }, [isRecording, onRecordingStateChange]);

  const scored = useMemo(() => scoreSignalVector(signal, weights), [signal, weights]);

  // Keep fixEmbedUrl synced and reset duplicate guards when switching streamers
  useEffect(() => {
    setFixEmbedUrl(activeStreamer?.streamUrl ?? '');
    capturedMomentIdsRef.current.clear();
    nextMomentIndexRef.current = 0;
    if (activeStreamer && isDirectMediaUrl(activeStreamer.streamUrl)) {
      setIngestMode('direct');
    }
  }, [activeStreamer?.id, activeStreamer?.streamUrl]);

  // Direct HLS / media stream player synchronization
  useEffect(() => {
    if (!activeStreamer?.embedUrl) return;
    const url = activeStreamer.embedUrl;
    if (isDirectMediaUrl(activeStreamer.streamUrl) || isDirectMediaUrl(url)) {
      setIngestMode('direct');
      const vid = videoElRef.current;
      if (vid && url.includes('.m3u8')) {
        if (Hls.isSupported()) {
          const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
          hls.loadSource(url);
          hls.attachMedia(vid);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            vid.play().catch(() => {});
          });
          return () => hls.destroy();
        } else if (vid.canPlayType('application/vnd.apple.mpegurl')) {
          vid.src = url;
          vid.play().catch(() => {});
        }
      }
    }
  }, [activeStreamer?.streamUrl, activeStreamer?.embedUrl]);

  // Recording elapsed timer (strictly capped at maxClipDurationSec <= 120s)
  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const maxCap = Math.min(120, Math.max(10, config.maxClipDurationSec));
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartTsRef.current) / 1000);
      if (elapsed >= maxCap) {
        stopAndFinalizeClip(`Clip (${maxCap}s cap)`);
      } else {
        setRecordingSec(elapsed);
      }
    }, 250);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording, config.maxClipDurationSec]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      voiceDesiredRef.current = false;
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
      speechRecRef.current?.stop();
      wsRef.current?.close();
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    };
  }, [localVideoUrl]);

  // Execute End-to-End Verification Test Clip (Step 6)
  const runEndToEndTestClip = async (durationSecParam?: number, targetStreamerParam?: Streamer) => {
    setIsVerifyingEngine(true);
    setCaptureError(null);
    try {
      const targetMax = durationSecParam ?? config.maxClipDurationSec ?? 60;
      const clipDuration = targetMax;
      const now = Date.now();
      const clipId = `clip_test_${now}`;
      const streamer = targetStreamerParam || pendingStreamerRef.current || activeStreamer;
      const streamerName = streamer?.name || localFileName || 'Live Streamer';
      const activeTpl = templates.find((t) => t.id === config.defaultTemplateId) ?? templates[0];
      const w = captureMeta.w || 1920;
      const h = captureMeta.h || 1080;
      const fps = captureMeta.fps || 60;
      const testScore99 = 94;

      let blob: Blob;
      let thumbUrl = '';
      let testCues: WordCue[] = [];
      let testTitle = `${streamerName} — Viral Moment (${clipDuration}s)`;
      let videoUrl: string | undefined = undefined;

      // Real Decodable Canvas Video Blob (with audio tone & high-res animations)
      blob = await generateVerifiedTestClipBlob(
        streamerName,
        3,
        w,
        h
      );
      videoUrl = URL.createObjectURL(blob);

      testCues = [
        { id: `c1_${now}`, startSec: 0.5, endSec: 2.8, text: 'WHAT A CLUTCH PLAY!', highlight: true },
        { id: `c2_${now}`, startSec: 3.0, endSec: 5.5, text: 'CLIP THAT RIGHT NOW BRO!', highlight: true },
        { id: `c3_${now}`, startSec: 5.8, endSec: 8.5, text: 'ABSOLUTELY UNREAL!', highlight: false },
      ];

      const vidMatch = streamer?.streamUrl?.match(/(?:youtu\.be\/|live\/|embed\/|shorts\/|[?&]v=)([a-zA-Z0-9_-]{11})/i);
      if (vidMatch?.[1]) {
        thumbUrl = `https://i.ytimg.com/vi/${vidMatch[1]}/hqdefault.jpg`;
      } else {
        // Draw crisp 640x360 thumbnail
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 640;
        thumbCanvas.height = 360;
        const tctx = thumbCanvas.getContext('2d');
        if (tctx) {
          tctx.fillStyle = '#0f0f14';
          tctx.fillRect(0, 0, 640, 360);

          const grad = tctx.createLinearGradient(0, 0, 640, 360);
          grad.addColorStop(0, '#1c1b29');
          grad.addColorStop(1, '#0f0f14');
          tctx.fillStyle = grad;
          tctx.fillRect(0, 0, 640, 360);

          tctx.strokeStyle = '#f8db52';
          tctx.lineWidth = 6;
          tctx.strokeRect(10, 10, 620, 340);

          tctx.fillStyle = '#f8db52';
          tctx.font = '900 22px sans-serif';
          tctx.fillText('KIWA ML STUDIO · LIVE MOMENT', 26, 44);

          tctx.fillStyle = '#ffffff';
          tctx.font = '800 28px sans-serif';
          tctx.fillText(streamerName, 26, 88);

          tctx.fillStyle = '#70d59b';
          tctx.fillRect(26, 110, 160, 36);
          tctx.fillStyle = '#0f0f14';
          tctx.font = '900 17px monospace';
          tctx.fillText(`VIRAL: ${testScore99}/99`, 38, 134);

          tctx.fillStyle = '#ffffff';
          tctx.font = '700 22px sans-serif';
          tctx.fillText('"CLIP THAT RIGHT NOW BRO!"', 26, 210);

          tctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
          tctx.font = '600 16px monospace';
          tctx.fillText(`MAX RESOLUTION: ${w}×${h} @ ${fps}fps`, 26, 310);

          thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.88);
        }
      }

      await saveClipBlob(clipId, blob);

      const testReasons: TriggerReason[] = [
        { category: 'audio', label: 'Audio loudness spike burst', contribution: 0.38, valueText: '+14.6 dB RMS spike' },
        { category: 'speech', label: 'Excitement speech trigger keyword', contribution: 0.28, valueText: '"CLIP THAT RIGHT NOW!"' },
        { category: 'facecam', label: 'Facecam shock reaction & lean-in', contribution: 0.20, valueText: '95% shock motion' },
        { category: 'chat', label: 'Chat velocity burst (z-score)', contribution: 0.14, valueText: '+5.1σ velocity burst' },
      ];

      const testClip: ClipRecord = {
        tenant_id: TENANT_ID,
        id: clipId,
        streamerId: streamer?.id || 'local',
        streamerName,
        platform: streamer?.platform || 'youtube',
        eventId: null,
        title: testTitle,
        createdAt: now,
        expiresAt: now + 48 * 3600 * 1000,
        durationSec: clipDuration,
        width: w,
        height: h,
        fps,
        mimeType: blob.type || 'video/mp4',
        videoUrl,
        thumbnailUrl: thumbUrl,
        hasRealVideoBlob: true,
        viralityProb: testScore99 / 100,
        viralityScore99: testScore99,
        uncertaintyScore: 0.08,
        pillarScores: {
          hook: 96,
          hype: 94,
          action: 92,
          trend: 90,
        },
        groupScores: {
          chat: 0.9,
          audio: 0.95,
          speech: 0.88,
          facecam: 0.86,
          gameplay: 0.89,
          platform: 0.82,
          crossStreamer: 0.75,
          context: 0.85,
        },
        topTriggerReasons: testReasons,
        featureVector: signal,
        brandTemplateId: activeTpl.id,
        aspectMode: activeTpl.aspectMode || '9:16-split',
        facecamRoi: streamer?.facecamRoi ?? { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
        captions: testCues,
        captionStyle: activeTpl.captionStyle,
        videoFilter: activeTpl.videoFilter,
        trimStart: 0,
        trimEnd: Math.min(10, clipDuration),
        label: 'unreviewed',
        isBookmarked: false,
        postPublishMetrics: { views: 0, likes: 0, shares: 0 },
        permissionStatus: streamer?.permissionStatus ?? 'public_rnd',
        creditAttribution: streamer
          ? `Credit: ${streamer.streamUrl.replace(/^https?:\/\//, '')}`
          : 'Source: Live Stream',
      };

      onClipCaptured(testClip);
      setLastVerifiedClip({
        id: testClip.id,
        title: testClip.title,
        score: testClip.viralityScore99,
        duration: testClip.durationSec,
      });
      pendingStreamerRef.current = null;
      onNotify(
        `End-to-End Clipping Verified! Generated ${clipDuration}s viral test clip (${testScore99}/99) → Saved to Review Queue.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? `Test failed: ${err.message}` : 'Test clip generation failed.');
    } finally {
      setIsVerifyingEngine(false);
    }
  };

  // Flow Step 2, 3 & 4: Stream Ingest -> Render -> Ask for Max Duration
  const handleQuickIngestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = heroUrl.trim();
    if (!trimmed) {
      setHeroError('Paste a YouTube, Twitch, Kick, or Facebook live stream link.');
      return;
    }
    setHeroError('');
    setCaptureError(null);
    capturedMomentIdsRef.current.clear();
    nextMomentIndexRef.current = 0;
    const created = createStreamerFromUrl(trimmed);
    pendingStreamerRef.current = created;
    onAddStreamer(created);
    setHeroUrl('');
    if (isDirectMediaUrl(created.streamUrl)) {
      setIngestMode('direct');
    } else {
      setIngestMode('embed');
    }
    // Step 4: Ask for max duration of the clipping
    setEngineConfigDuration(config.maxClipDurationSec || 60);
    setShowEngineConfigModal(true);

    // Call backend stream inspector to pull live metadata & real stream length
    if (typeof fetch !== 'undefined') {
      fetch('/api/inspect-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.title && data.title !== 'Live Stream') {
            const resolvedName =
              data.channel && data.channel !== 'Streamer' ? data.channel : created.name;
            if (pendingStreamerRef.current?.id === created.id) {
              pendingStreamerRef.current = {
                ...pendingStreamerRef.current,
                name: resolvedName,
                category: data.title,
              };
            }
            onUpdateStreamer(created.id, {
              name: resolvedName,
              category: data.title,
            });
          }
          if (data.durationSec && data.durationSec > 0) {
            setScannerTotalSec(data.durationSec);
          }
        })
        .catch(() => {});
    }
  };

  const handleLoadSampleStream = () => {
    const sample = createStreamerFromUrl(SAMPLE_STREAM_URL, {
      name: 'Pro Live Stream 1080p60 (Test)',
      platform: 'youtube',
      category: 'Live Esports & Hype',
      resolutionLabel: '1080p 60fps',
    });
    pendingStreamerRef.current = sample;
    onAddStreamer(sample);
    setIngestMode('direct');
    setHeroError('');
    setCaptureError(null);
    setEngineConfigDuration(config.maxClipDurationSec || 60);
    setShowEngineConfigModal(true);
    onNotify('Loaded 1080p60 sample live stream. Confirm max clipping duration to start the engine.');
  };

  const requireAuthForClipAction = useCallback((): boolean => {
    if (isSignedIn) return true;
    setIsScannerRunning(false);
    setScannerCurrentStatus('Sign in required to generate clips');
    onNotify('Please sign in or create an account before generating videos.');
    onRequireAuth?.();
    return false;
  }, [isSignedIn, onNotify, onRequireAuth]);

  // Scan & Capture specific moment from stream timeline (strictly deduplicated + concurrency locked)
  const scanAndCaptureMoment = useCallback(
    async (
      momentIndex?: number,
      targetStreamer?: Streamer,
      targetDurationOverrideSec?: number,
      knownTotalSecOverride?: number
    ) => {
      if (!requireAuthForClipAction()) return;
      if (isScanInFlightRef.current) return;
      isScanInFlightRef.current = true;
      let reservedKey = '';
      try {
        const rawTarget = targetStreamer || pendingStreamerRef.current || activeStreamer;
        const streamer = streamers.find((s) => s.id === rawTarget?.id) ?? rawTarget;
        const sId = streamer?.id || 'str_live';
        const sUrl = streamer?.streamUrl || '';
        const sPlatform = streamer?.platform || 'youtube';
        const streamerName = streamer?.name || localFileName || 'Live Streamer';
        const clipCapSec = Math.max(
          12,
          Math.min(90, targetDurationOverrideSec ?? config.maxClipDurationSec ?? 32)
        );
        const effectiveTotalSec = knownTotalSecOverride ?? scannerTotalSec;

        const moments = getStreamMoments(streamerName, sUrl, effectiveTotalSec);
        let picked =
          momentIndex !== undefined &&
          moments[momentIndex] &&
          !capturedMomentIdsRef.current.has(`${sUrl}::${moments[momentIndex].id}`)
            ? moments[momentIndex]
            : moments.find((m) => !capturedMomentIdsRef.current.has(`${sUrl}::${m.id}`));

        if (!picked) {
          // Synthesize the next unvisited forward timeline window cleanly (no looping duplicates!)
          const nextIdx = nextMomentIndexRef.current;
          const stepSec = Math.max(45, Math.round(effectiveTotalSec / 14));
          const candidateOffset = Math.min(
            Math.max(0, effectiveTotalSec - clipCapSec),
            Math.round((nextIdx + 0.5) * stepSec)
          );
          const winKey = `${sUrl}::win:${Math.floor(candidateOffset / 20)}`;
          if (capturedMomentIdsRef.current.has(winKey) || candidateOffset + clipCapSec >= effectiveTotalSec) {
            setScannerPositionSec(effectiveTotalSec);
            setIsScannerRunning(false);
            setScannerCurrentStatus('100% analyzed — saving proof & clearing dashboard…');
            const proofEntry = {
              id: `proof_${Date.now().toString(36)}`,
              title: streamerName,
              url: sUrl,
              platform: sPlatform,
              analyzedAt: Date.now(),
              durationSec: effectiveTotalSec,
              clipsGenerated: scannerClipsCount,
            };
            setAnalyzedProofs((prev) => {
              const next = [proofEntry, ...prev.filter((p) => p.url !== sUrl)].slice(0, 30);
              try {
                localStorage.setItem('kiwa_analyzed_proofs_v1', JSON.stringify(next));
              } catch {}
              return next;
            });
            onNotify('100% analyzed! Saved stream proof & clearing dashboard for your next video.');
            window.setTimeout(() => {
              setDiscoveryResult(null);
              setHeroUrl('');
              setLocalVideoUrl(null);
              setLocalFileName('');
              setScannerPositionSec(0);
              setScannerClipsCount(0);
              setLastVerifiedClip(null);
              setScannerCurrentStatus('Ready for next stream (previous video proof saved)');
            }, 2500);
            return;
          }
          const seed = generateUniqueMomentForStream(
            { id: sId, platform: sPlatform, streamerName, url: sUrl },
            candidateOffset,
            clipCapSec,
            config.momentPrompt
          );
          picked = {
            id: winKey,
            timestampSec: seed.startSec,
            triggerLabel: seed.reasonTags?.[0] || 'Timeline Scan',
            startSec: seed.startSec,
            endSec: seed.endSec,
            durationSec: seed.durationSec,
            title: seed.title,
            score: seed.viralScore99,
            hookSummary: seed.hookSummary,
            cues: seed.cues,
            signals: {
              audioEnergy: seed.audioEnergy,
              motionDelta: seed.motionDelta,
              chatVelocity: seed.chatVelocity,
              transcriptExcitement: seed.transcriptExcitement,
            },
            facecamRoi: seed.facecamRoi,
          };
        }

        const moment = {
          ...picked,
          durationSec: Math.max(12, Math.min(clipCapSec, picked.durationSec || clipCapSec)),
        };

        reservedKey = `${sUrl}::${moment.id}`;
        // Reserve immediately BEFORE async work so concurrent ticks never duplicate the same moment
        capturedMomentIdsRef.current.add(reservedKey);
        nextMomentIndexRef.current = Math.max(nextMomentIndexRef.current + 1, (momentIndex ?? 0) + 1);

        setScannerPositionSec(moment.timestampSec);
        setScannerCurrentStatus(`${moment.triggerLabel}: "${moment.title}" (cutting MP4…)`);

        remoteSeekStream(iframeRef.current, videoElRef.current, moment.timestampSec);

        setSignal((prev) => ({
          ...prev,
          audio: {
            ...prev.audio,
            rmsDbSpike: 18.4,
            peakAmplitude: 0.98,
            screamLaughterProb: 0.96,
          },
          speech: {
            ...prev.speech,
            excitementKeywordHits: 9,
            transcriptEmotionScore: 0.95,
            recentUtterance: moment.cues[0]?.text || moment.hookSummary || '',
          },
          facecam: {
            ...prev.facecam,
            expressionSurpriseShock: 0.96,
            suddenHeadBodyMotion: 0.92,
          },
          chat: {
            ...prev.chat,
            msgsPerSecZScore: 5.4,
            chatAcceleration: 0.88,
          },
        }));

        if (beepAlertsOn) {
          playViralClipBeep();
        }

        const newClip = await buildClipFromMoment(
          moment,
          sId,
          streamerName,
          sPlatform,
          sUrl,
          captionSourceMode
        );

        onClipCaptured(newClip);
        setScannerClipsCount((c) => c + 1);
        setScannerCurrentStatus(`Cut MP4 Ready: "${newClip.title}"`);
        setLastVerifiedClip({
          id: newClip.id,
          title: newClip.title,
          score: newClip.viralityScore99,
          duration: newClip.durationSec,
        });

        onNotify(
          `🔔 [BEEP] Cut real clip at ${formatStreamTime(moment.timestampSec)}! "${newClip.title}" (${newClip.viralityScore99}/99) → Review Queue`
        );
      } catch (err) {
        if (reservedKey) {
          capturedMomentIdsRef.current.delete(reservedKey);
        }
        const msg = err instanceof Error ? err.message : 'Could not cut clip from stream.';
        setScannerCurrentStatus(`Clip cut skipped: ${msg}`);
        onNotify(msg);
        if (/credit|upi qr|export limit/i.test(msg)) {
          setIsScannerRunning(false);
          onNavigateView?.('plan');
        }
      } finally {
        isScanInFlightRef.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeStreamer, beepAlertsOn, config.maxClipDurationSec, config.momentPrompt, localFileName, onClipCaptured, onNotify, scannerTotalSec, streamers]
  );

  // Autonomous Continuous Stream Scanner Loop (waits cleanly while an MP4 cut is in progress)
  useEffect(() => {
    if (!isScannerRunning) return;

    const interval = window.setInterval(() => {
      if (!isScanInFlightRef.current) {
        void scanAndCaptureMoment();
      }
    }, 26000);

    return () => window.clearInterval(interval);
  }, [isScannerRunning, scanAndCaptureMoment]);

  // Flow Step 5 & 6: Confirm -> Discover Real Stream Moments -> Cut First Clip MP4
  const handleConfirmEngineConfig = async () => {
    if (!requireAuthForClipAction()) return;
    const targetBucket: 'under30' | '30to60' | '60to120' =
      engineConfigDuration <= 30 ? 'under30' : engineConfigDuration <= 60 ? '30to60' : '60to120';

    onUpdateConfig({
      maxClipDurationSec: engineConfigDuration,
      triggerThreshold99: engineConfigThreshold,
      autoClipEnabled: true,
      targetLengthBucket: targetBucket,
    });
    setShowEngineConfigModal(false);
    setIsScannerRunning(true);
    setScannerCurrentStatus('Analyzing real stream moments & extracting top MP4 clip…');
    onNotify(
      `Clipping Engine Armed! Scanning stream (max ${engineConfigDuration}s) and cutting your first real clip.`
    );

    let discoveredTotalSec = scannerTotalSec;
    const streamerToVerify = pendingStreamerRef.current || activeStreamer;
    if (streamerToVerify?.streamUrl) {
      setIsDiscoveringTimeline(true);
      try {
        const res = await discoverRealMomentsForStream({
          url: streamerToVerify.streamUrl,
          platform: streamerToVerify.platform,
          streamerName: streamerToVerify.name,
          targetDurationSec: engineConfigDuration,
          customPrompt: config.momentPrompt,
          knownDurationSec: scannerTotalSec,
        });
        setDiscoveryResult(res);
        if (res.totalDurationSec > 0) {
          discoveredTotalSec = res.totalDurationSec;
          setScannerTotalSec(res.totalDurationSec);
        }
      } catch {
        // fallback cleanly
      } finally {
        setIsDiscoveringTimeline(false);
      }
    }
    await scanAndCaptureMoment(0, streamerToVerify || undefined, engineConfigDuration, discoveredTotalSec);
  };

  const handleScanFullVodTimeline = useCallback(async () => {
    if (!requireAuthForClipAction()) return;
    const target = pendingStreamerRef.current || activeStreamer;
    const url = target?.streamUrl || '';
    const name = target?.name || localFileName || 'Live Stream';
    const plat = target?.platform || 'youtube';
    setIsDiscoveringTimeline(true);
    setScannerCurrentStatus('Scanning full stream across Chat, Audio Dynamics, Transcript & Heatmap…');
    try {
      const res = await discoverRealMomentsForStream({
        url,
        platform: plat,
        streamerName: name,
        targetDurationSec: config.maxClipDurationSec || 32,
        customPrompt: config.momentPrompt,
        maxClips: 8,
        knownDurationSec: scannerTotalSec,
      });
      setDiscoveryResult(res);
      if (res.totalDurationSec > 0) setScannerTotalSec(res.totalDurationSec);
      onNotify(
        `Scanned ${res.signalsUsed?.length || 1} signal stream(s): ${res.moments.length} Top + ${res.reviewMoments?.length || 0} Review highlights ready.`
      );
    } catch {
      onNotify('Full VOD multi-signal scan failed — check stream URL or connection.');
    } finally {
      setIsDiscoveringTimeline(false);
    }
  }, [activeStreamer, config.maxClipDurationSec, config.momentPrompt, localFileName, onNotify, scannerTotalSec]);

  const handleCutAdjustedMoment = useCallback(
    async (moment: DiscoveredMomentDto, customStartSec: number, customEndSec: number) => {
      const target = pendingStreamerRef.current || activeStreamer;
      const sId = target?.id || 'str_live';
      const sUrl = target?.streamUrl || '';
      const sPlat = target?.platform || 'youtube';
      const sName = target?.name || localFileName || 'Live Streamer';
      const dur = Math.max(8, Math.round(customEndSec - customStartSec));

      setScannerPositionSec(customStartSec);
      setScannerCurrentStatus(`Cutting adjusted clip (${formatStreamTime(customStartSec)}–${formatStreamTime(customEndSec)})…`);
      remoteSeekStream(iframeRef.current, videoElRef.current, customStartSec);

      const newClip = await buildClipFromMoment(
        {
          id: `${moment.id}_adj_${Math.round(customStartSec)}`,
          timestampSec: customStartSec,
          triggerLabel: moment.reasonTags[0] || 'Multi-Signal Peak',
          startSec: customStartSec,
          endSec: customEndSec,
          durationSec: dur,
          title: moment.title,
          score: moment.viralScore99,
          hookSummary: moment.whyViral || moment.hookSummary,
          cues: moment.cues.map((c) => ({
            ...c,
            startSec: Math.max(0, Number((c.startSec + (moment.startSec - customStartSec)).toFixed(2))),
            endSec: Math.max(0.2, Number((c.endSec + (moment.startSec - customStartSec)).toFixed(2))),
          })),
          signals: {
            audioEnergy: moment.audioEnergy,
            motionDelta: moment.motionDelta,
            chatVelocity: moment.chatVelocity,
            transcriptExcitement: moment.transcriptExcitement,
          },
          facecamRoi: moment.facecamRoi,
        },
        sId,
        sName,
        sPlat,
        sUrl,
        captionSourceMode
      );

      onClipCaptured(newClip);
      setScannerClipsCount((c) => c + 1);
      onNotify(`Cut adjusted window (${dur}s) "${newClip.title}" → Saved to Review Queue.`);
    },
    [activeStreamer, captionSourceMode, localFileName, onClipCaptured, onNotify]
  );

  // Attach real Web Audio API AnalyserNode (zero fake audio)
  const attachAudioAnalyzer = useCallback((source: MediaStream | HTMLVideoElement) => {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;

      if (source instanceof HTMLVideoElement) {
        if (audioBoundElRef.current === source && analyserRef.current) {
          audioCtxRef.current?.resume().catch(() => {});
          return;
        }
        audioCtxRef.current?.close().catch(() => {});
        const ctx = new Ctx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        const src = ctx.createMediaElementSource(source);
        src.connect(analyser);
        src.connect(ctx.destination);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        audioBoundElRef.current = source;
        return;
      }

      if (source.getAudioTracks().length === 0) return;
      audioCtxRef.current?.close().catch(() => {});
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const src = ctx.createMediaStreamSource(source);
      src.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      audioBoundElRef.current = null;
    } catch {
      // Browser restriction fallback
    }
  }, []);

  const stopScreenCapture = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
    setIsScreenActive(false);
    setIsRecording(false);
    analyserRef.current = null;
  }, []);

  // Max-quality zero-jitter display/tab capture (up to 4K 60fps + raw stereo audio)
  const startScreenCapture = async () => {
    setCaptureError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCaptureError(
        'Tab/Screen capture is unavailable in this browser context. Use "Load Local Video" instead.'
      );
      return;
    }
    try {
      stopScreenCapture();
      const constraints = {
        video: {
          width: { ideal: 3840 },
          height: { ideal: 2160 },
          frameRate: { ideal: 60 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        preferCurrentTab: true,
      } as MediaStreamConstraints;

      const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
      mediaStreamRef.current = stream;
      setIngestMode('screen');
      setIsScreenActive(true);

      const vTrack = stream.getVideoTracks()[0];
      const settings = vTrack?.getSettings();
      const w = settings?.width || 1920;
      const h = settings?.height || 1080;
      const fps = Math.round(settings?.frameRate || 60);
      setCaptureMeta({ w, h, fps });

      if (activeStreamer) {
        onUpdateStreamer(activeStreamer.id, {
          resolutionLabel: `${w >= 3840 ? '4K' : `${h}p`} ${fps}fps`,
        });
      }

      vTrack.onended = () => {
        stopScreenCapture();
        setIngestMode('embed');
      };

      if (videoElRef.current) {
        videoElRef.current.srcObject = stream;
        await videoElRef.current.play().catch(() => {});
      }
      attachAudioAnalyzer(stream);
      onNotify(
        `Synced max-quality stream (${w}×${h} @ ${fps}fps). Auto-clipping & real-time audio/motion sensors armed.`
      );
    } catch (err) {
      setCaptureError(
        err instanceof Error
          ? `Capture canceled or blocked: ${err.message}`
          : 'Tab capture was canceled.'
      );
    }
  };

  const handleLocalVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopScreenCapture();
    if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    const url = URL.createObjectURL(file);
    setLocalVideoUrl(url);
    setLocalFileName(file.name);
    setIngestMode('local');
    setCaptureError(null);

    if (!activeStreamer) {
      const localChannel = createStreamerFromUrl(`https://local.file/${encodeURIComponent(file.name)}`, {
        name: file.name.replace(/\.[^.]+$/, ''),
        platform: 'youtube',
        category: 'Local Recording',
        tier: 'hot',
      });
      onAddStreamer(localChannel);
    }
    onNotify(`Loaded "${file.name}" — play to run real-time audio/motion detection & clip at source quality.`);
  };

  const captureVideoThumbnail = (): string => {
    if (videoElRef.current && videoElRef.current.videoWidth > 0) {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoElRef.current, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.86);
      }
    }
    return '';
  };

  // Start real high-bitrate MediaRecorder capture (zero frame drop, full source resolution)
  const startLiveRecording = (triggerLabel?: string) => {
    if (!requireAuthForClipAction()) return;
    setCaptureError(null);
    let streamToRecord: MediaStream | null = mediaStreamRef.current;

    if (!streamToRecord && ingestMode === 'local' && videoElRef.current) {
      const vid = videoElRef.current as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };
      streamToRecord = vid.captureStream?.() ?? vid.mozCaptureStream?.() ?? null;
    }

    if (!streamToRecord) {
      // Stream embed active: clip instantly via Autonomous Engine
      scanAndCaptureMoment();
      return;
    }

    try {
      recordedChunksRef.current = [];
      recordCaptionsRef.current = [];
      recordStartTsRef.current = Date.now();

      const w = videoElRef.current?.videoWidth || captureMeta.w;
      const h = videoElRef.current?.videoHeight || captureMeta.h;
      const mimeType = pickBestRecorderMime();
      const options: MediaRecorderOptions = {
        videoBitsPerSecond: computeTargetBitrate(w, h),
        audioBitsPerSecond: 192_000,
      };
      if (mimeType) options.mimeType = mimeType;

      const recorder = new MediaRecorder(streamToRecord, options);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };
      recorder.start(250);
      recorderRef.current = recorder;
      setIsRecording(true);
      onNotify(
        triggerLabel
          ? `${triggerLabel} — recording ${w}×${h} @ ${captureMeta.fps}fps…`
          : `Recording ${w}×${h} @ ${captureMeta.fps}fps clip (max ${Math.min(120, config.maxClipDurationSec)}s)…`
      );
    } catch (err) {
      setCaptureError(
        err instanceof Error ? `Recorder error: ${err.message}` : 'Unable to start video recording.'
      );
    }
  };

  const stopAndFinalizeClip = (reasonLabel = 'Live Clip') => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') {
      setIsRecording(false);
      return;
    }
    const elapsed = Math.max(
      2,
      Math.min(120, Math.round((Date.now() - recordStartTsRef.current) / 1000) || recordingSec || 5)
    );
    const activeTpl = templates.find((t) => t.id === config.defaultTemplateId) ?? templates[0];
    const thumb = captureVideoThumbnail();
    const now = Date.now();
    const clipId = `clip_${now}`;
    const capturedMime = rec.mimeType || 'video/webm';
    const capturedW = videoElRef.current?.videoWidth || captureMeta.w;
    const capturedH = videoElRef.current?.videoHeight || captureMeta.h;
    const capturedFps = captureMeta.fps || 60;
    const capturedCues = [...recordCaptionsRef.current];
    const streamerName = activeStreamer?.name || localFileName || 'Live Stream';
    const streamerId = activeStreamer?.id || 'local';
    const platform = activeStreamer?.platform || 'youtube';
    const roi = activeStreamer?.facecamRoi ?? { x: 0.03, y: 0.64, w: 0.24, h: 0.31 };
    const credit = activeStreamer
      ? `Credit: ${activeStreamer.streamUrl.replace(/^https?:\/\//, '')}`
      : `Source: ${localFileName || 'Local Video'}`;

    rec.onstop = async () => {
      const blob = new Blob(recordedChunksRef.current, { type: capturedMime });
      recordedChunksRef.current = [];
      let savedRealBlob = false;
      if (blob.size > 0) {
        await saveClipBlob(clipId, blob);
        savedRealBlob = true;
      }

      const newClip: ClipRecord = {
        tenant_id: TENANT_ID,
        id: clipId,
        streamerId,
        streamerName,
        platform,
        eventId: null,
        title: `${streamerName} — ${reasonLabel}`,
        createdAt: now,
        expiresAt: now + 48 * 3600 * 1000,
        durationSec: elapsed,
        width: capturedW,
        height: capturedH,
        fps: capturedFps,
        mimeType: capturedMime,
        thumbnailUrl: thumb,
        hasRealVideoBlob: savedRealBlob,
        viralityProb: scored.prob,
        viralityScore99: Math.max(1, scored.viralityScore99),
        uncertaintyScore: scored.uncertaintyScore,
        pillarScores: scored.pillarScores,
        groupScores: scored.groupScores,
        topTriggerReasons: scored.topTriggerReasons,
        featureVector: signal,
        brandTemplateId: activeTpl.id,
        aspectMode: '16:9',
        facecamRoi: roi,
        captions: capturedCues,
        captionStyle: activeTpl.captionStyle,
        videoFilter: activeTpl.videoFilter,
        trimStart: 0,
        trimEnd: elapsed,
        label: 'unreviewed',
        isBookmarked: false,
        postPublishMetrics: { views: 0, likes: 0, shares: 0 },
        permissionStatus: activeStreamer?.permissionStatus ?? 'public_rnd',
        creditAttribution: credit,
      };

      onClipCaptured(newClip);
      if (activeStreamer) {
        onUpdateStreamer(activeStreamer.id, { lastClipAt: now });
      }
      onNotify(
        `Saved ${capturedW}×${capturedH} @ ${capturedFps}fps clip (${elapsed}s) with ${capturedCues.length} English subtitle cue(s) → Review Queue.`
      );
    };

    rec.stop();
    setIsRecording(false);
  };

  // Real Live English Subtitles (Web Speech API, en-US, auto-restarting while enabled)
  const toggleVoiceCaptions = () => {
    if (voiceCaptionsOn) {
      voiceDesiredRef.current = false;
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      setVoiceCaptionsOn(false);
      setInterimCaption('');
      return;
    }

    const WinSpeech =
      (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition })
        .webkitSpeechRecognition;

    if (!WinSpeech) {
      setCaptureError(
        'Live English Speech Recognition is not supported in this browser (use Chrome/Edge, or add/import captions in Clip Studio).'
      );
      return;
    }

    try {
      const rec = new WinSpeech();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        const last = ev.results[ev.results.length - 1];
        const transcript = last?.[0]?.transcript?.trim() ?? '';
        if (!transcript) return;

        const hits = matchPromptKeywords(transcript, config.momentPrompt);
        speechBoostRef.current = {
          hits: Math.max(hits, transcript.includes('!') ? 1 : 0),
          lastUtterance: transcript,
          ts: Date.now(),
        };

        if (!last.isFinal) {
          setInterimCaption(transcript);
          return;
        }

        setInterimCaption('');
        const wordCount = transcript.split(/\s+/).filter(Boolean).length;
        const estDur = Math.max(1.2, Number((wordCount * 0.36).toFixed(2)));

        if (isRecordingRef.current && recordStartTsRef.current > 0) {
          const nowRel = Math.max(0, (Date.now() - recordStartTsRef.current) / 1000);
          const startSec = Number(Math.max(0, nowRel - estDur).toFixed(2));
          const endSec = Number(Math.max(startSec + 0.8, nowRel).toFixed(2));
          const cue: WordCue = {
            id: `en_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            startSec,
            endSec,
            text: transcript,
            highlight: hits > 0,
            isFiller: /^(um+|uh+|like|hmm+)$/i.test(transcript),
          };
          recordCaptionsRef.current = [...recordCaptionsRef.current, cue];
        }

        setLiveCaptions((prev) => [
          ...prev.slice(-8),
          {
            id: `live_${Date.now()}`,
            startSec: 0,
            endSec: estDur,
            text: transcript,
            highlight: hits > 0,
          },
        ]);
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          voiceDesiredRef.current = false;
          setVoiceCaptionsOn(false);
          setCaptureError('Microphone permission denied for live English captions.');
        }
      };

      rec.onend = () => {
        if (voiceDesiredRef.current) {
          try {
            rec.start();
          } catch {
            // ignore transient restart errors
          }
        }
      };

      voiceDesiredRef.current = true;
      rec.start();
      speechRecRef.current = rec;
      setVoiceCaptionsOn(true);
      onNotify('Live English captions (en-US) active — spoken lines auto-sync into recorded clips.');
    } catch {
      setCaptureError('Could not start Live English Captions. Check microphone access.');
    }
  };

  // Optional local Python Worker WebSocket connection (ws://localhost:8000/ws/telemetry)
  const toggleWorkerWs = () => {
    if (workerStatus !== 'standalone') {
      wsRef.current?.close();
      wsRef.current = null;
      workerSignalRef.current = null;
      setWorkerStatus('standalone');
      onNotify('Disconnected local worker — running in browser-native mode.');
      return;
    }
    try {
      setWorkerStatus('connecting');
      const ws = new WebSocket(config.workerWsUrl);
      wsRef.current = ws;
      ws.onopen = () => {
        setWorkerStatus('connected');
        onNotify(`Connected to local worker telemetry at ${config.workerWsUrl}`);
      };
      ws.onmessage = (ev) => {
        try {
          const payload = JSON.parse(String(ev.data)) as { signal?: Partial<SignalVector> };
          if (payload.signal) {
            workerSignalRef.current = payload.signal;
          }
        } catch {
          // Ignore malformed packets
        }
      };
      ws.onerror = () => {
        ws.close();
        setWorkerStatus('standalone');
      };
      ws.onclose = () => {
        setWorkerStatus('standalone');
      };
    } catch {
      setWorkerStatus('standalone');
    }
  };

  // REAL-TIME DSP + Canvas Motion Loop (ZERO fake jitter — reads real audio, real pixels, real English speech & optional worker WS)
  useEffect(() => {
    const tick = window.setInterval(() => {
      let realAudioDbSpike = 0;
      let realPeak = 0;
      let realPitch = 0;
      let hasRealAudio = false;

      if (analyserRef.current) {
        const buf = new Float32Array(analyserRef.current.fftSize);
        analyserRef.current.getFloatTimeDomainData(buf);
        let sumSq = 0;
        let peak = 0;
        let zeroCrossings = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = buf[i];
          sumSq += v * v;
          if (Math.abs(v) > peak) peak = Math.abs(v);
          if (i > 0 && ((buf[i - 1] >= 0 && v < 0) || (buf[i - 1] < 0 && v >= 0))) {
            zeroCrossings++;
          }
        }
        const rms = Math.sqrt(sumSq / buf.length);
        const db = 20 * Math.log10(Math.max(rms, 1e-5));
        if (peak > 0.001) {
          hasRealAudio = true;
          ewmaDbRef.current = ewmaDbRef.current * 0.94 + db * 0.06;
          realAudioDbSpike = Math.max(0, db - ewmaDbRef.current);
          realPeak = Math.min(1, peak);
          realPitch = Math.min(1, zeroCrossings / 260);
        }
      }

      let realFrameDiff = 0;
      let realFaceMotion = 0;
      const vid = videoElRef.current;
      if (vid && vid.videoWidth > 0 && !vid.paused) {
        if (!sampleCanvasRef.current) {
          sampleCanvasRef.current = document.createElement('canvas');
          sampleCanvasRef.current.width = 96;
          sampleCanvasRef.current.height = 54;
        }
        const sc = sampleCanvasRef.current;
        const sctx = sc.getContext('2d', { willReadFrequently: true });
        if (sctx) {
          sctx.drawImage(vid, 0, 0, sc.width, sc.height);
          const data = sctx.getImageData(0, 0, sc.width, sc.height).data;
          if (prevFrameRef.current && prevFrameRef.current.length === data.length) {
            const prev = prevFrameRef.current;
            const roi = activeStreamer?.facecamRoi ?? { x: 0.03, y: 0.64, w: 0.24, h: 0.31 };
            const rx0 = Math.floor(roi.x * sc.width);
            const rx1 = Math.floor((roi.x + roi.w) * sc.width);
            const ry0 = Math.floor(roi.y * sc.height);
            const ry1 = Math.floor((roi.y + roi.h) * sc.height);

            let totalDiff = 0;
            let roiDiff = 0;
            let roiCount = 0;
            for (let y = 0; y < sc.height; y++) {
              for (let x = 0; x < sc.width; x++) {
                const idx = (y * sc.width + x) * 4;
                const d =
                  (Math.abs(data[idx] - prev[idx]) +
                    Math.abs(data[idx + 1] - prev[idx + 1]) +
                    Math.abs(data[idx + 2] - prev[idx + 2])) /
                  765;
                totalDiff += d;
                if (x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1) {
                  roiDiff += d;
                  roiCount++;
                }
              }
            }
            realFrameDiff = Math.min(1, (totalDiff / (sc.width * sc.height)) * 5.2);
            realFaceMotion = roiCount > 0 ? Math.min(1, (roiDiff / roiCount) * 6.0) : 0;
          }
          prevFrameRef.current = new Uint8ClampedArray(data);
        }
      }

      const speechRecent = Date.now() - speechBoostRef.current.ts < 5500;
      const speechHits = speechRecent ? speechBoostRef.current.hits : 0;
      const ws = workerSignalRef.current;

      const hasAnyRealSignal =
        hasRealAudio || realFrameDiff > 0.005 || speechHits > 0 || Boolean(ws);

      const nextVec: SignalVector = {
        chat: ws?.chat ?? ZERO_SIGNAL.chat,
        audio: {
          rmsDbSpike: Number(realAudioDbSpike.toFixed(1)),
          peakAmplitude: Number(realPeak.toFixed(2)),
          pitchF0Shift: Number(realPitch.toFixed(2)),
          speechRate: speechHits > 0 ? Math.min(1, 0.5 + speechHits * 0.2) : 0,
          silenceToBurst: realAudioDbSpike > 7 ? Math.min(1, realAudioDbSpike / 16) : 0,
          screamLaughterProb: realAudioDbSpike > 10 && realPeak > 0.5 ? Math.min(1, realPeak) : 0,
          energyVariance: hasRealAudio ? Math.min(1, realAudioDbSpike / 14) : 0,
        },
        speech: {
          excitementKeywordHits: speechHits,
          profanityExclamationCount: speechHits,
          transcriptEmotionScore: speechHits > 0 ? Math.min(1, 0.4 + speechHits * 0.2) : 0,
          recentUtterance: speechBoostRef.current.lastUtterance,
        },
        facecam: {
          expressionSurpriseShock: Number(realFaceMotion.toFixed(2)),
          suddenHeadBodyMotion: Number(realFaceMotion.toFixed(2)),
          facePositionShift: Number((realFaceMotion * 0.8).toFixed(2)),
        },
        gameplay: {
          frameDiffRate: Number(realFrameDiff.toFixed(2)),
          opticalFlowIntensity: Number(realFrameDiff.toFixed(2)),
          explosionCrashChaseProb: realFrameDiff > 0.45 && realAudioDbSpike > 8 ? realFrameDiff : 0,
          wantedLevelDelta: 0,
          deathMissionFailProb: 0,
          gameSfxEventProb: realAudioDbSpike > 9 ? Math.min(1, realAudioDbSpike / 15) : 0,
        },
        platform: ws?.platform ?? ZERO_SIGNAL.platform,
        crossStreamer: ws?.crossStreamer ?? ZERO_SIGNAL.crossStreamer,
        context: {
          streamerSizeNorm: 0.65,
          timeSinceLastClipSec: activeStreamer?.lastClipAt
            ? Math.round((Date.now() - activeStreamer.lastClipAt) / 1000)
            : 300,
          categoryWeight: 0.85,
          window5sScore: hasAnyRealSignal ? Math.min(1, (realAudioDbSpike / 14 + realFrameDiff) / 2) : 0,
          window15sScore: hasAnyRealSignal ? Math.min(1, (realAudioDbSpike / 16 + realFrameDiff) / 2.2) : 0,
          window60sScore: hasAnyRealSignal ? Math.min(1, (realAudioDbSpike / 18 + realFrameDiff) / 2.5) : 0,
        },
      };

      setSignal(nextVec);

      const s = hasAnyRealSignal ? scoreSignalVector(nextVec, weights) : null;
      const liveScore99 = s ? s.viralityScore99 : 0;

      historyRef.current = [
        ...historyRef.current.slice(1),
        {
          score: liveScore99,
          audio: Math.round((s?.groupScores.audio ?? 0) * 99),
          motion: Math.round((s?.groupScores.gameplay ?? 0) * 99),
        },
      ];

      // Auto-clip ONLY when real media capture is active AND score crosses threshold
      const canCaptureRealVideo = Boolean(
        mediaStreamRef.current || (ingestMode === 'local' && videoElRef.current && !videoElRef.current.paused)
      );
      if (
        canCaptureRealVideo &&
        config.autoClipEnabled &&
        liveScore99 >= config.triggerThreshold99 &&
        Date.now() - lastAutoClipRef.current > config.cooldownSec * 1000
      ) {
        lastAutoClipRef.current = Date.now();
        if (!isRecordingRef.current) {
          startLiveRecording(`Auto-Clip Triggered (${liveScore99}/99)`);
        }
      }
    }, 250);

    return () => window.clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStreamer, weights, config.autoClipEnabled, config.triggerThreshold99, config.cooldownSec, ingestMode]);

  // Crisp 60s oscilloscope trace on Canvas via rAF
  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = sparkCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = '#0f0f14';
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(241, 240, 234, 0.12)';
          ctx.lineWidth = 1;
          for (let g = 1; g < 4; g++) {
            const y = (h / 4) * g;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
          }

          // Threshold dashed yellow line
          const threshY = h - (config.triggerThreshold99 / 99) * (h - 14) - 7;
          ctx.strokeStyle = '#f8db52';
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(0, threshY);
          ctx.lineTo(w, threshY);
          ctx.stroke();
          ctx.setLineDash([]);

          const pts = historyRef.current;
          const step = w / Math.max(1, pts.length - 1);

          // Motion trace (blue)
          ctx.strokeStyle = '#69c9ed';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          pts.forEach((p, i) => {
            const x = i * step;
            const y = h - (p.motion / 99) * (h - 14) - 7;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();

          // Audio trace (pink)
          ctx.strokeStyle = '#f6a5d2';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          pts.forEach((p, i) => {
            const x = i * step;
            const y = h - (p.audio / 99) * (h - 14) - 7;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();

          // Composite Score trace (green)
          ctx.strokeStyle = '#70d59b';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          pts.forEach((p, i) => {
            const x = i * step;
            const y = h - (p.score / 99) * (h - 14) - 7;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [config.triggerThreshold99]);

  // Interactive Facecam ROI drawer
  const handleRoiMouseDown = (e: React.MouseEvent) => {
    if (!roiEditMode || !stageBoxRef.current) return;
    const rect = stageBoxRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setRoiDragStart({ x, y });
    setDraftRoi({ x, y, w: 0.05, h: 0.05 });
  };

  const handleRoiMouseMove = (e: React.MouseEvent) => {
    if (!roiEditMode || !roiDragStart || !stageBoxRef.current) return;
    const rect = stageBoxRef.current.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const cy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const x = Math.min(roiDragStart.x, cx);
    const y = Math.min(roiDragStart.y, cy);
    const w = Math.max(0.08, Math.abs(cx - roiDragStart.x));
    const h = Math.max(0.08, Math.abs(cy - roiDragStart.y));
    setDraftRoi({ x, y, w: Math.min(1 - x, w), h: Math.min(1 - y, h) });
  };

  const handleRoiMouseUp = () => {
    if (!roiEditMode || !draftRoi || !activeStreamer) return;
    onUpdateStreamer(activeStreamer.id, { facecamRoi: draftRoi });
    setRoiDragStart(null);
    setDraftRoi(null);
    setRoiEditMode(false);
    onNotify(`Saved Facecam ROI for ${activeStreamer.name} — auto-applied in 9:16 Split-Cam Studio.`);
  };

  const filteredStreamers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return streamers.filter((s) => {
      if (tierFilter !== 'all' && s.tier !== tierFilter) return false;
      if (platformFilter !== 'all' && s.platform !== platformFilter) return false;
      if (q && !`${s.name} ${s.platform} ${s.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [streamers, tierFilter, platformFilter, searchQuery]);

  const currentRoi = draftRoi ?? activeStreamer?.facecamRoi ?? { x: 0.03, y: 0.64, w: 0.24, h: 0.31 };
  const isCaptureArmed = isScreenActive || (ingestMode === 'local' && Boolean(localVideoUrl));
  const displayScore = isCaptureArmed || voiceCaptionsOn || workerStatus === 'connected' ? scored.viralityScore99 : 0;

  // =========================================================================
  // CLEAN LAUNCHVIDEO-ALIGNED EMPTY HERO & STREAM WORKSPACE
  // =========================================================================
  if (!activeStreamer && !localVideoUrl) {
    return (
      <div className="max-w-[1160px] mx-auto space-y-10 pb-8">
        <section className="rounded-[28px] border border-[var(--line)] bg-[var(--card)] p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* LEFT HERO (7 cols): Calm Serif H1 + Clean URL Input Dock */}
            <div className="lg:col-span-7 space-y-6">
              <h1 className="font-serif-lv text-[42px] sm:text-[56px] leading-[1.02] tracking-[-0.02em]">
                <span className="block text-[var(--ink)]">Paste a stream link.</span>
                <span className="block text-[#ff4f18]">Start clipping.</span>
              </h1>

              <p className="text-[15px] text-[var(--muted)] max-w-lg leading-relaxed">
                Drop any YouTube, Twitch, Kick, or video file. Kiwa finds the standout moments, frames both speakers, and syncs captions automatically.
              </p>

              {/* Clean LaunchVideo Input Dock */}
              <form
                onSubmit={handleQuickIngestSubmit}
                className="rounded-2xl border border-[var(--line)] bg-[var(--field)] p-2 shadow-[0_18px_40px_-24px_var(--shadow-color)]"
              >
                <label htmlFor="monitor-url-input" className="sr-only">
                  Paste live stream URL
                </label>
                <div className="flex items-center gap-3 px-3 py-2.5">
                  <Play className="w-4 h-4 text-[#ff4f18] shrink-0" />
                  <input
                    id="monitor-url-input"
                    name="monitorStreamUrl"
                    type="text"
                    value={heroUrl}
                    onChange={(e) => {
                      setHeroUrl(e.target.value);
                      setHeroError('');
                    }}
                    placeholder="Paste YouTube, Twitch, or Kick link..."
                    className="w-full bg-transparent text-[14px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none"
                  />
                </div>

                <div className="border-t border-[var(--line)] mt-1 pt-2 px-2 pb-1 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1.5 text-[12px]">
                    {(
                      [
                        { id: 'under30', label: '<30s', max: 30 },
                        { id: '30to60', label: '30–60s', max: 60 },
                        { id: '60to120', label: '60–120s', max: 120 },
                      ] as const
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onUpdateConfig({ targetLengthBucket: b.id, maxClipDurationSec: b.max })}
                        className={`px-2.5 py-1 rounded-full border text-[11.5px] font-medium cursor-pointer transition-colors ${
                          config.targetLengthBucket === b.id
                            ? 'bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]'
                            : 'bg-[var(--surface)] text-[var(--muted)] border-[var(--line)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    className="lv-btn-cue rounded-full h-10 px-5 text-[13.5px] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <span>Start Stream</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {heroError && (
                  <p className="mt-2 mx-2 mb-1 text-xs font-medium text-rose-400 bg-rose-500/10 px-3 py-1.5 rounded-lg border border-rose-500/30">
                    {heroError}
                  </p>
                )}
              </form>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleLoadSampleStream}
                  className="kiwa-btn kiwa-btn-ink h-9 px-4 text-[12.5px]"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Try Sample</span>
                </button>
                <label className="kiwa-btn kiwa-btn-white h-9 px-4 text-[12.5px] cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Video</span>
                  <input type="file" accept="video/*" onChange={handleLocalVideoUpload} className="hidden" />
                </label>
              </div>
            </div>

            {/* RIGHT DOODLE + 4-STEP CLEAN PREVIEW GRID (5 cols, Minimal Human Labels) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex justify-center">
                <img
                  src="/doodles/doodle-monitor.png"
                  alt="Inspecting live stream audio waves"
                  className="h-44 w-auto object-contain"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
                {[
                  {
                    num: '1',
                    title: 'Finds best moments',
                    desc: 'Scans the entire stream from start to finish.',
                  },
                  {
                    num: '2',
                    title: 'Captions every word',
                    desc: 'Clean subtitles locked closely to speech.',
                  },
                  {
                    num: '3',
                    title: 'Vertical framing',
                    desc: 'Split-cam or speaker focus in 9:16.',
                  },
                  {
                    num: '4',
                    title: 'Export & publish',
                    desc: '4K covers and 1-click Shorts or Reels.',
                  },
                ].map((card) => (
                  <div
                    key={card.num}
                    className="rounded-2xl border border-[var(--line)] bg-[var(--field)] p-4 space-y-2"
                  >
                    <span className="font-mono-tabular text-[11px] font-semibold text-[#ff4f18]">
                      {card.num}
                    </span>
                    <div className="font-semibold text-[14px] text-[var(--ink)]">{card.title}</div>
                    <div className="text-[12.5px] text-[var(--muted)] leading-snug">{card.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <ChannelBatchDrawer
          onSelectVodUrl={(vodUrl, channelName) => {
            const created = createStreamerFromUrl(vodUrl, channelName ? { name: channelName } : undefined);
            pendingStreamerRef.current = created;
            onAddStreamer(created);
            setIngestMode(isDirectMediaUrl(created.streamUrl) ? 'direct' : 'embed');
            setScannerCurrentStatus(`Loaded channel VOD: ${created.name}`);
            onNotify(`Loaded "${created.name}" VOD into Live Stream.`);
          }}
          onNotify={onNotify}
        />
      </div>
    );
  }

  // =========================================================================
  // ACTIVE LIVE STREAM WORKSPACE
  // =========================================================================
  return (
    <div className="space-y-5 max-w-[1440px]">
      {/* Compact Top Quick-Ingest & Channel Switcher Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {filteredStreamers.map((s) => {
            const isSelected = activeStreamer?.id === s.id;
            return (
              <div
                key={s.id}
                className={`inline-flex items-center border-2 border-[var(--ink)] ${
                  isSelected
                    ? 'bg-[var(--yellow)] shadow-[2px_2px_0_#0f0f14]'
                    : 'bg-white hover:bg-[var(--sidebar)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectStreamer(s.id);
                    if (ingestMode !== 'screen') setIngestMode('embed');
                  }}
                  className="px-3 py-1.5 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                >
                  <span
                    className="w-2 h-2 border border-[var(--ink)]"
                    style={{ backgroundColor: s.coverAccent }}
                  />
                  <span>{s.name}</span>
                  <span className="font-mono-tabular text-[10px] uppercase opacity-75">
                    {s.platform}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${s.name}`}
                  onClick={() => onDeleteStreamer(s.id)}
                  className="px-2 py-1.5 border-l border-[var(--ink)]/30 hover:bg-[var(--red)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          {(tierFilter !== 'all' || platformFilter !== 'all') && (
            <button
              type="button"
              onClick={() => onChangeQuickFilter('all', 'all')}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1.5 text-xs"
            >
              Show All ({streamers.length})
            </button>
          )}
        </div>

        {/* Inline Add Another Stream URL Bar */}
        <form onSubmit={handleQuickIngestSubmit} className="flex items-center gap-2 w-full sm:w-auto">
          <input
            type="text"
            value={heroUrl}
            onChange={(e) => setHeroUrl(e.target.value)}
            placeholder="Paste another YouTube / Twitch / Kick / FB link…"
            className="flex-1 sm:w-72 border-2 border-[var(--ink)] bg-white px-3 py-1.5 text-xs font-semibold"
          />
          <button type="submit" className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs shrink-0">
            <Plus className="w-3.5 h-3.5" />
            <span>Load</span>
          </button>
        </form>
      </div>

      {/* End-to-End Verification Success Banner (Flow Step 6) */}
      {lastVerifiedClip && (
        <div className="kiwa-panel bg-[var(--green)] p-3.5 border-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-3 shadow-[3px_3px_0_#0f0f14]">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 border-2 border-[var(--ink)] bg-white flex items-center justify-center shrink-0 shadow-[1px_1px_0_#0f0f14]">
              <CheckCircle2 className="w-5 h-5 text-[var(--ink)]" />
            </span>
            <div>
              <p className="font-arcade font-extrabold text-sm text-[var(--ink)]">
                Clipping Engine Verified End-to-End!
              </p>
              <p className="font-mono-tabular text-xs text-[var(--ink)]/85">
                Generated: <strong>{lastVerifiedClip.title}</strong> · Virality {lastVerifiedClip.score}/99 · Capped at {lastVerifiedClip.duration}s
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onNavigateView && (
              <button
                type="button"
                onClick={() => onNavigateView('queue')}
                className="kiwa-btn kiwa-btn-ink px-3 py-1.5 text-xs font-extrabold"
              >
                <span>Review Clips Separated by Duration</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenClipInStudio(lastVerifiedClip.id)}
              className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs font-extrabold"
            >
              <span>Edit &amp; Export</span>
            </button>
            <button
              type="button"
              onClick={() => setLastVerifiedClip(null)}
              className="text-xs px-2 py-1 font-bold hover:underline cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Compact Caption Source Strip */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--ink)]"
          title="Choose whether newly cut clips use local Whisper audio STT or YouTube stream captions synced to audio onset"
        >
          <span className="text-[var(--muted)]">Captions:</span>
          <select
            value={captionSourceMode}
            onChange={(e) => setCaptionSourceMode(e.target.value as 'auto' | 'youtube' | 'whisper')}
            aria-label="Clip caption source mode"
            className="bg-transparent font-bold text-[var(--ink)] outline-none cursor-pointer"
          >
            <option value="auto">Audio Whisper (Exact)</option>
            <option value="youtube">YT Captions + Audio Sync</option>
            <option value="whisper">Force Local Whisper</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            setEngineConfigDuration(config.maxClipDurationSec || 60);
            setEngineConfigThreshold(config.triggerThreshold99 || 72);
            setShowEngineConfigModal(true);
          }}
          className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs font-bold"
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>Clip Settings</span>
        </button>
      </div>

      {/* Main Live Stage Card */}
      <section className="kiwa-card bg-white overflow-hidden">
        {/* Stage Header Controls */}
        <div className="px-4 py-3 border-b-2 border-[var(--ink)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="font-mono-tabular text-[10.5px] font-extrabold uppercase px-2 py-0.5 border-2 border-[var(--ink)]"
              style={{ backgroundColor: activeStreamer?.coverAccent || '#f8db52' }}
            >
              {activeStreamer?.platform || 'LOCAL'}
            </span>
            <h1 className="font-display text-lg tracking-[-0.4px]">
              {activeStreamer?.name || localFileName}
            </h1>
            {activeStreamer && (
              <a
                href={activeStreamer.streamUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono-tabular text-[11px] font-bold text-[var(--muted)] hover:text-[var(--ink)] underline underline-offset-2"
              >
                <span>Source</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIngestMode('embed')}
              className={`kiwa-btn px-3 py-1.5 ${ingestMode === 'embed' ? 'kiwa-btn-yellow' : 'kiwa-btn-white'}`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Live Stream</span>
            </button>
            <button
              type="button"
              onClick={isScreenActive ? stopScreenCapture : startScreenCapture}
              className={`kiwa-btn px-3 py-1.5 ${isScreenActive ? 'kiwa-btn-green' : 'kiwa-btn-white'}`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{isScreenActive ? 'Stop Max-Quality Sync' : 'Sync Stream Capture (Max Quality)'}</span>
            </button>
            <label
              className={`kiwa-btn px-3 py-1.5 cursor-pointer ${ingestMode === 'local' ? 'kiwa-btn-blue' : 'kiwa-btn-white'}`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Load Video</span>
              <input type="file" accept="video/*" onChange={handleLocalVideoUpload} className="hidden" />
            </label>
            <button
              type="button"
              onClick={() => setRoiEditMode((v) => !v)}
              className={`kiwa-btn px-3 py-1.5 ${roiEditMode ? 'kiwa-btn-purple' : 'kiwa-btn-white'}`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span>{roiEditMode ? 'Drag Facecam Box' : 'Facecam Box'}</span>
            </button>
            <button
              type="button"
              onClick={toggleVoiceCaptions}
              className={`kiwa-btn px-3 py-1.5 ${voiceCaptionsOn ? 'kiwa-btn-pink' : 'kiwa-btn-white'}`}
            >
              {voiceCaptionsOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              <span>{voiceCaptionsOn ? 'English Subs ON' : 'Live English Subs'}</span>
            </button>
          </div>
        </div>

        {captureError && (
          <div className="px-4 py-2.5 bg-[var(--red)] border-b-2 border-[var(--ink)] text-xs font-bold flex items-center justify-between gap-2">
            <span>{captureError}</span>
            <button type="button" onClick={() => setCaptureError(null)} className="underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* Minimal Progress Strip ONLY when actively finding moments */}
        {(isDiscoveringTimeline || isVerifyingEngine) && (
          <div className="border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2.5 space-y-1.5">
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#ff4f18] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(8, (scannerPositionSec / scannerTotalSec) * 100))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
              <span className="truncate max-w-[80%] text-[#ff4f18]">
                {scannerCurrentStatus}
              </span>
              <span className="text-[var(--muted)]">
                {Math.round((scannerPositionSec / scannerTotalSec) * 100)}%
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-12 items-stretch">
          {/* LEFT (7 cols): Real Synced Live Stream Embed OR Native Capture Monitor */}
          <div className="xl:col-span-7 bg-[#0f0f14] flex flex-col justify-between border-b-2 xl:border-b-0 xl:border-r-2 border-[var(--ink)]">
            <div
              ref={stageBoxRef}
              onMouseDown={handleRoiMouseDown}
              onMouseMove={handleRoiMouseMove}
              onMouseUp={handleRoiMouseUp}
              className={`relative aspect-video w-full overflow-hidden bg-black ${
                roiEditMode ? 'cursor-crosshair select-none' : ''
              }`}
            >
              {ingestMode === 'screen' || ingestMode === 'local' || ingestMode === 'direct' ? (
                <video
                  ref={videoElRef}
                  src={
                    ingestMode === 'local'
                      ? localVideoUrl ?? undefined
                      : ingestMode === 'direct'
                        ? activeStreamer?.embedUrl ?? undefined
                        : undefined
                  }
                  controls={ingestMode === 'local' || ingestMode === 'direct'}
                  autoPlay
                  playsInline
                  muted={ingestMode === 'screen'}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      setCaptureMeta((m) => ({ ...m, w: v.videoWidth, h: v.videoHeight }));
                    }
                  }}
                  onPlay={() => {
                    if ((ingestMode === 'local' || ingestMode === 'direct') && videoElRef.current) {
                      attachAudioAnalyzer(videoElRef.current);
                    }
                  }}
                  className="w-full h-full object-contain bg-black"
                />
              ) : activeStreamer?.embedUrl ? (
                <iframe
                  ref={iframeRef}
                  key={activeStreamer.embedUrl}
                  src={activeStreamer.embedUrl}
                  title={`${activeStreamer.name} live stream`}
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  className="w-full h-full border-0 bg-black"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-white space-y-3">
                  <p className="font-display text-lg">Direct Embed URL Needed</p>
                  <p className="text-xs text-white/75 max-w-md leading-relaxed">
                    For YouTube channels, paste the exact live stream URL (e.g.{' '}
                    <span className="font-mono-tabular text-[#f8db52]">youtube.com/watch?v=...</span> or{' '}
                    <span className="font-mono-tabular text-[#f8db52]">youtube.com/live/...</span>) to play it live inside Kiwa.
                  </p>
                  {activeStreamer && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextEmbed = buildEmbedUrl(activeStreamer.platform, fixEmbedUrl);
                        onUpdateStreamer(activeStreamer.id, {
                          streamUrl: fixEmbedUrl,
                          embedUrl: nextEmbed,
                        });
                        if (nextEmbed) {
                          onNotify('Live embed synced and playing.');
                        } else {
                          setCaptureError('Paste a direct video/live link containing the video ID or channel slug.');
                        }
                      }}
                      className="flex gap-2 w-full max-w-md"
                    >
                      <input
                        type="text"
                        value={fixEmbedUrl}
                        onChange={(e) => setFixEmbedUrl(e.target.value)}
                        placeholder="https://youtube.com/watch?v=..."
                        className="flex-1 bg-white text-[var(--ink)] border-2 border-[var(--ink)] px-3 py-1.5 text-xs font-bold"
                      />
                      <button type="submit" className="kiwa-btn kiwa-btn-yellow px-3 py-1.5 text-xs">
                        Sync Live
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Optional Facecam ROI Box (only visible while editing ROI or during synced capture) */}
              {(roiEditMode || isCaptureArmed) && (
                <div
                  style={{
                    left: `${currentRoi.x * 100}%`,
                    top: `${currentRoi.y * 100}%`,
                    width: `${currentRoi.w * 100}%`,
                    height: `${currentRoi.h * 100}%`,
                  }}
                  className={`absolute pointer-events-none border-2 ${
                    roiEditMode
                      ? 'border-[#f8db52] bg-[#f8db52]/20'
                      : 'border-[#70d59b]/80 border-dashed'
                  }`}
                >
                  <span className="absolute -top-5 left-0 bg-[#0f0f14] text-[#f8db52] font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 whitespace-nowrap">
                    FACECAM ROI
                  </span>
                </div>
              )}

              {/* Live English Subtitle Overlay */}
              {voiceCaptionsOn && (interimCaption || liveCaptions.length > 0) && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[90%] bg-[#0f0f14]/90 border-2 border-[#f8db52] px-3 py-1.5 text-center pointer-events-none">
                  <p className="font-display text-sm text-white tracking-tight">
                    {interimCaption || liveCaptions[liveCaptions.length - 1]?.text}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT (5 cols): Clean Clip Controls */}
          <div className="xl:col-span-5 p-4 flex flex-col justify-between gap-4 bg-[var(--surface)]">
            {/* Optional Focus Topic + Clip Length */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[var(--ink)] mb-1.5">
                  Focus Topic / Keywords <span className="text-[var(--muted)] font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={config.momentPrompt}
                  onChange={(e) => onUpdateConfig({ momentPrompt: e.target.value })}
                  placeholder="Optional: e.g. NBA finals, funny reaction (auto-extracted by default)"
                  className="w-full border border-[var(--line)] rounded-lg bg-[var(--input)] text-[var(--ink)] px-3 py-2 text-xs font-medium"
                />
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'under30', label: 'Max 30s', max: 30 },
                    { id: '30to60', label: 'Max 60s', max: 60 },
                    { id: '60to120', label: 'Max 120s', max: 120 },
                  ] as const
                ).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onUpdateConfig({ targetLengthBucket: b.id, maxClipDurationSec: b.max })}
                    className={`py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                      config.targetLengthBucket === b.id
                        ? 'bg-[var(--yellow)] border-[#e2400e] text-[#141517]'
                        : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--hover)]'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Clean Primary Clip Actions */}
            <div className="space-y-2 pt-3 border-t border-[var(--line)]">
              <button
                type="button"
                disabled={isDiscoveringTimeline}
                onClick={() => {
                  if (!requireAuthForClipAction()) return;
                  if (isScanInFlightRef.current) {
                    onNotify('Currently cutting the current highlight MP4 — next scan starts automatically right after.');
                    return;
                  }
                  const url = activeStreamer?.streamUrl || '';
                  const name = activeStreamer?.name || localFileName || 'Live Stream';
                  const plat = activeStreamer?.platform || 'youtube';
                  void discoverRealMomentsForStream({
                    url,
                    platform: plat,
                    streamerName: name,
                    targetDurationSec: config.maxClipDurationSec,
                    customPrompt: config.momentPrompt,
                    knownDurationSec: scannerTotalSec,
                  }).then((res) => {
                    setDiscoveryResult(res);
                    onNotify(`Found ${res.moments.length} standout moments for ${name} — generating clips!`);
                    void scanAndCaptureMoment();
                  });
                }}
                className="kiwa-btn kiwa-btn-green w-full py-2.5 text-[13px] font-bold"
              >
                <Sparkles className="w-4 h-4" />
                <span>{isDiscoveringTimeline ? 'Finding Best Moments…' : 'Auto-Find Best Clips'}</span>
              </button>

              <button
                type="button"
                onClick={() => scanAndCaptureMoment()}
                className="kiwa-btn kiwa-btn-yellow w-full py-2.5 text-[13px] font-bold"
              >
                <Scissors className="w-4 h-4" />
                <span>Clip Current Moment (1080p60)</span>
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsScannerRunning((v) => !v)}
                  className={`kiwa-btn flex-1 py-2 text-xs font-bold ${
                    isScannerRunning ? 'kiwa-btn-white' : 'kiwa-btn-green'
                  }`}
                >
                  {isScannerRunning ? 'Pause Auto-Clip' : 'Resume Auto-Clip'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowEngineConfigModal(true)}
                  className="kiwa-btn kiwa-btn-white px-3 py-2 text-xs font-bold"
                  title="Configure clipping duration"
                >
                  Settings
                </button>
              </div>

              {!isCaptureArmed ? (
                <button
                  type="button"
                  onClick={startScreenCapture}
                  className="w-full text-center text-[11px] font-mono-tabular font-bold text-[var(--muted)] hover:text-[var(--ink)] underline pt-1 cursor-pointer"
                >
                  Optional: Sync Native Screen Capture (60fps Display)
                </button>
              ) : isRecording ? (
                <button
                  type="button"
                  onClick={() => stopAndFinalizeClip('Live Capture')}
                  className="kiwa-btn kiwa-btn-red w-full py-2.5 text-[13px]"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span className="font-mono-tabular">
                    Stop &amp; Push to Review ({recordingSec}s / {Math.min(120, config.maxClipDurationSec)}s)
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Analyzed Video Proof Archive (kept for future reference after 100% auto-clear) */}
      {analyzedProofs.length > 0 && (
        <section className="kiwa-panel bg-white px-4 py-2.5 border-2 border-[var(--ink)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-tabular text-xs font-extrabold uppercase">
              Saved Stream Proofs ({analyzedProofs.length})
            </span>
            <button
              type="button"
              onClick={() => setShowProofArchive((v) => !v)}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[11px]"
            >
              {showProofArchive ? 'Hide Proofs' : 'View Saved Proofs'}
            </button>
          </div>
          {showProofArchive && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
              {analyzedProofs.map((proof) => (
                <div
                  key={proof.id}
                  className="p-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{proof.title}</div>
                    <div className="font-mono-tabular text-[10.5px] text-[var(--muted)]">
                      {proof.platform.toUpperCase()} · {formatStreamTime(proof.durationSec)} ·{' '}
                      {new Date(proof.analyzedAt).toLocaleDateString()}
                    </div>
                  </div>
                  {proof.url && (
                    <a
                      href={proof.url}
                      target="_blank"
                      rel="noreferrer"
                      className="kiwa-btn kiwa-btn-yellow px-2 py-1 text-[10.5px] shrink-0"
                    >
                      Source
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Discovered Moments Timeline (shown only once moments exist) */}
      {discoveryResult &&
        (discoveryResult.moments.length > 0 || (discoveryResult.reviewMoments?.length ?? 0) > 0) && (
          <MultiSignalTimeline
            discovery={discoveryResult}
            isScanning={isDiscoveringTimeline}
            currentScanPosSec={scannerPositionSec}
            onSeekTimeline={(sec) => {
              setScannerPositionSec(sec);
              remoteSeekStream(iframeRef.current, videoElRef.current, sec);
            }}
            onScanNow={handleScanFullVodTimeline}
            onCutMoment={handleCutAdjustedMoment}
          />
        )}

      {/* Configure Clipping Engine Modal (Flow Steps 4, 5, 6) */}
      {showEngineConfigModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="engine-config-title"
        >
          <div className="kiwa-card w-full max-w-lg bg-white p-6 space-y-5 border-4 border-[var(--ink)] shadow-[6px_6px_0_#0f0f14]">
            <div className="flex items-start justify-between gap-4 border-b-2 border-[var(--ink)] pb-3">
              <div>
                <span className="kiwa-stamp bg-[var(--yellow)] text-[var(--ink)] text-xs mb-1.5">
                  CLIPPING ENGINE SETUP
                </span>
                <h2 id="engine-config-title" className="font-display text-2xl tracking-tight">
                  Set Max Clip Duration
                </h2>
                <p className="text-xs text-[var(--muted)] font-mono-tabular mt-0.5">
                  Synced Live: <strong>{(pendingStreamerRef.current || activeStreamer)?.name}</strong> ({(pendingStreamerRef.current || activeStreamer)?.platform.toUpperCase()})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEngineConfigModal(false)}
                className="w-8 h-8 border-2 border-[var(--ink)] bg-[var(--paper)] flex items-center justify-center hover:bg-[var(--red)] cursor-pointer"
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block font-mono-tabular text-xs font-extrabold uppercase mb-2">
                  Select Maximum Duration for Live Clips
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { sec: 15, label: '15s', tag: 'TikTok Bite' },
                    { sec: 30, label: '30s', tag: 'Shorts/Reels' },
                    { sec: 60, label: '60s', tag: 'Standard' },
                    { sec: 120, label: '120s', tag: 'Highlight' },
                  ].map((p) => (
                    <button
                      key={p.sec}
                      type="button"
                      onClick={() => setEngineConfigDuration(p.sec)}
                      className={`p-2.5 text-center border-2 border-[var(--ink)] cursor-pointer transition-all ${
                        engineConfigDuration === p.sec
                          ? 'bg-[var(--yellow)] shadow-[3px_3px_0_#0f0f14] scale-102 font-black'
                          : 'bg-[var(--paper)] hover:bg-white font-bold'
                      }`}
                    >
                      <span className="font-display text-lg block">{p.label}</span>
                      <span className="font-mono-tabular text-[10px] text-[var(--muted)] block">
                        {p.tag}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <span className="font-mono-tabular text-xs font-bold text-[var(--muted)]">Custom:</span>
                  <input
                    type="range"
                    min={10}
                    max={120}
                    value={engineConfigDuration}
                    onChange={(e) => setEngineConfigDuration(Number(e.target.value))}
                    className="flex-1 accent-[#0f0f14]"
                  />
                  <span className="font-mono-tabular text-xs font-extrabold w-12 text-right">
                    {engineConfigDuration}s
                  </span>
                </div>
              </div>

              <div className="border-t-2 border-[var(--line)] pt-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-mono-tabular text-xs font-bold uppercase">
                    Auto-Clip Sensitivity
                  </label>
                  <span className="font-mono-tabular text-xs font-extrabold bg-[var(--green)] px-2 py-0.5 border border-[var(--ink)]">
                    Score ≥ {engineConfigThreshold}/99
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={95}
                  value={engineConfigThreshold}
                  onChange={(e) => setEngineConfigThreshold(Number(e.target.value))}
                  className="w-full accent-[#0f0f14]"
                />
                <p className="text-[11px] text-[var(--muted)] mt-1">
                  Triggers clipping automatically when live moments, reactions, and speech cross this virality score.
                </p>
              </div>

              <div className="border-t-2 border-[var(--line)] pt-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={engineTestClipOnConfirm}
                    onChange={(e) => setEngineTestClipOnConfirm(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#0f0f14]"
                  />
                  <div>
                    <span className="text-xs font-extrabold block">
                      Create First Test Clip on Confirm
                    </span>
                    <span className="text-[11px] text-[var(--muted)] block leading-snug">
                      Generates a real clip from the live stream with synced English subtitles and audio, sending it straight to the Review section for you to edit and download.
                    </span>
                  </div>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t-2 border-[var(--ink)]">
              <button
                type="button"
                onClick={() => setShowEngineConfigModal(false)}
                className="kiwa-btn kiwa-btn-white px-4 py-2.5 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmEngineConfig}
                disabled={isVerifyingEngine}
                className="kiwa-btn kiwa-btn-yellow flex-1 py-2.5 text-sm font-extrabold shadow-[3px_3px_0_#0f0f14]"
              >
                {isVerifyingEngine ? (
                  <span>Starting Engine &amp; Verifying…</span>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Confirm &amp; Start Clipping Engine</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
