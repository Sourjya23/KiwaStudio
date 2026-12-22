export type Platform = 'youtube' | 'twitch' | 'kick' | 'facebook';

export type FunnelTier = 'cold' | 'warm' | 'hot' | 'verifying';

export type WorkspaceView = 'monitor' | 'queue' | 'studio' | 'posts' | 'plan' | 'ops' | 'guide';

export type StudioSection = 'frame' | 'subtitles' | 'style' | 'fixes' | 'publish';

export type UiMode = 'easy' | 'pro';

export type SignalCategoryKey =
  | 'chat'
  | 'audio'
  | 'speech'
  | 'facecam'
  | 'gameplay'
  | 'platform'
  | 'crossStreamer'
  | 'context';

export type AspectMode =
  | '9:16-split'
  | '9:16'
  | '9:16-pip'
  | '9:16-podcast-3'
  | '9:16-blur-card'
  | '4:5'
  | '3:4'
  | '1:1'
  | '16:9';

export type ReframeLayoutMode =
  | 'auto'
  | 'facecam-split'
  | 'dual-speakers'
  | 'quad-panel'
  | 'pip-corner'
  | 'triple-speaker'
  | 'track-speaker'
  | 'active-speaker';

export interface NormalizedCropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShotFocusSegment {
  startSec: number;
  endSec: number;
  centerX: number; // 0..1 normalized horizontal focus
  centerY: number;
}

export interface ReframePlan {
  recommendedLayout: Exclude<ReframeLayoutMode, 'auto'>;
  dualCrops?: [NormalizedCropBox, NormalizedCropBox];
  quadCrops?: [NormalizedCropBox, NormalizedCropBox, NormalizedCropBox, NormalizedCropBox];
  shotFocus?: ShotFocusSegment[];
  panTrajectory?: Array<{ tSec: number; centerX: number }>;
  hasBurnedSubtitles: boolean;
  cropBottomRatio: number; // 0 or 0.12..0.22
}

export interface ColdOpenHookConfig {
  enabled: boolean;
  startSec: number;
  durationSec: number; // 1.2..3.0s
  label?: string;
}

export type SfxPresetId =
  | 'vine-boom'
  | 'whoosh'
  | 'pop-ding'
  | 'record-scratch'
  | 'glitch-blip'
  | 'riser-hit';

export interface SfxMarker {
  id: string;
  sfxId: SfxPresetId;
  label: string;
  atSec: number;
  volume?: number; // 0.2..1.5
}

export type FilterPreset =
  | 'original'
  | 'broadcast'
  | 'vivid'
  | 'neon'
  | 'cinematic'
  | 'noir'
  | 'warm-film'
  | 'podcast-clean'
  | 'high-contrast-dark'
  | 'teal-orange'
  | (string & {});

export type CaptionLanguage = 'auto' | 'en' | 'hi' | 'bn' | 'ta' | 'te' | 'es' | 'ar' | 'ja';
export type CaptionScriptMode = 'native' | 'romanized';
export type KaraokeStyleMode =
  | 'word-pop'
  | 'highlight-bar'
  | 'clean-line'
  | 'hormozi-bounce'
  | 'typewriter-mono'
  | 'glass-pill'
  | 'dual-color-neon';

export type ClipVerdict = 'unreviewed' | 'good' | 'bad';

export type ClipDurationBucket = 'all' | 'under30' | '30to60' | '60to120';

export type PermissionStatus = 'public_rnd' | 'consented' | 'restricted';

export interface FacecamRoi {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  w: number; // 0..1 normalized
  h: number; // 0..1 normalized
}

export interface Streamer {
  tenant_id: string;
  id: string;
  name: string;
  handle: string;
  platform: Platform;
  streamUrl: string;
  embedUrl: string | null;
  category: string;
  avgViewers: number;
  currentViewers: number;
  tier: FunnelTier;
  resolutionLabel: string;
  coverUrl: string;
  coverAccent: string;
  facecamRoi: FacecamRoi;
  momentPromptKeywords: string[];
  ewmaChatBaseline: number;
  ewmaAudioBaselineDb: number;
  permissionStatus: PermissionStatus;
  lastClipAt: number | null;
  isLive: boolean;
}

export interface SignalVector {
  // 1. Chat features (5s / 15s / 60s & 5-20s lag aware)
  chat: {
    msgsPerSecZScore: number; // -2 to +6
    chatAcceleration: number; // 0..1
    uniqueChatters: number;
    emoteDensity: number; // 0..1
    spamRatio: number; // 0..1
    clipItHits: number;
    capsRatio: number; // 0..1
    sentimentScore: number; // 0..1
    botFilterRatio: number; // 0..1 (higher = cleaner)
    lagOffsetSec: number; // 5..20s
  };
  // 2. Streamer audio features
  audio: {
    rmsDbSpike: number; // dB delta above EWMA baseline
    peakAmplitude: number; // 0..1
    pitchF0Shift: number; // 0..1
    speechRate: number; // 0..1
    silenceToBurst: number; // 0..1
    screamLaughterProb: number; // 0..1
    energyVariance: number; // 0..1
  };
  // 3. Speech / transcript features
  speech: {
    excitementKeywordHits: number;
    profanityExclamationCount: number;
    transcriptEmotionScore: number; // 0..1
    recentUtterance: string;
  };
  // 4. Facecam / visual features
  facecam: {
    expressionSurpriseShock: number; // 0..1
    suddenHeadBodyMotion: number; // 0..1
    facePositionShift: number; // 0..1
  };
  // 5. Gameplay (screen) features
  gameplay: {
    frameDiffRate: number; // 0..1
    opticalFlowIntensity: number; // 0..1
    explosionCrashChaseProb: number; // 0..1
    wantedLevelDelta: number; // 0..5 stars
    deathMissionFailProb: number; // 0..1
    gameSfxEventProb: number; // 0..1
  };
  // 6. Platform features
  platform: {
    viewerDeltaPct: number; // -10..+100
    subDonationBurst: number; // 0..1
    raidEvent: number; // 0..1
    platformClipRate: number; // 0..1
    hypeTrainActive: number; // 0..1
  };
  // 7. Cross-streamer features
  crossStreamer: {
    concurrentSpikingStreamers: number;
    crossPlatformOverlap: number; // 0..1
    sameTimestampEventMatch: number; // 0..1
    topicFrequency: number; // 0..1
  };
  // 8. Context normalization
  context: {
    streamerSizeNorm: number; // 0..1
    timeSinceLastClipSec: number;
    categoryWeight: number; // 0..1
    window5sScore: number; // 0..1
    window15sScore: number; // 0..1
    window60sScore: number; // 0..1
  };
}

export interface FeatureGroupScores {
  chat: number;
  audio: number;
  speech: number;
  facecam: number;
  gameplay: number;
  platform: number;
  crossStreamer: number;
  context: number;
}

export interface PillarScores {
  hook: number; // 0..99
  hype: number; // 0..99
  action: number; // 0..99
  trend: number; // 0..99
}

export interface TriggerReason {
  category: SignalCategoryKey;
  label: string;
  contribution: number; // 0..1
  valueText: string;
}

export interface WordCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words?: Array<{ text: string; startSec: number; endSec: number }>;
  isFiller?: boolean;
  muted?: boolean;
  highlight?: boolean;
}

export interface CaptionStyle {
  x: number; // 0..100 %
  y: number; // 0..100 %
  width: number; // 25..95 %
  fontFamily: 'Archivo Black' | 'Anton' | 'DM Sans' | 'JetBrains Mono' | (string & {});
  fontSize: number; // 18..54 px
  textColor: string;
  highlightColor: string;
  strokeColor: string;
  bgOpacity: number; // 0..0.9
  karaokeMode: KaraokeStyleMode;
  showCreditWatermark: boolean;
  syncOffsetSec?: number; // +/- seconds offset to micro-sync captions with audio
  textSpeed?: number; // 0.5x..2.5x speed multiplier to match streamer speech pace
  language?: CaptionLanguage;
  scriptMode?: CaptionScriptMode;
}

export interface VideoFilterConfig {
  preset: FilterPreset;
  brightness: number; // 0.6..1.5
  contrast: number; // 0.6..1.6
  saturate: number; // 0..2
  vignette: number; // 0..0.8
  playbackSpeed: number; // 0.75..1.5
}

export interface BrandTemplate {
  tenant_id: string;
  id: string;
  name: string;
  aspectMode: AspectMode;
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  accentColor: string;
}

export interface PostPublishMetrics {
  views: number;
  likes: number;
  shares: number;
}

export interface ClipRecord {
  tenant_id: string;
  id: string;
  streamerId: string;
  streamerName: string;
  platform: Platform;
  eventId: string | null;
  title: string;
  createdAt: number;
  expiresAt: number | null; // 48h TTL if unapproved
  durationSec: number; // capped at 120s
  width: number;
  height: number;
  fps?: number;
  mimeType?: string;
  videoUrl?: string;
  thumbnailUrl: string;
  hasRealVideoBlob: boolean;
  viralityProb: number; // 0..1
  viralityScore99: number; // 0..99
  uncertaintyScore: number; // 0..1 (1 = most uncertain near 0.50)
  pillarScores: PillarScores;
  groupScores: FeatureGroupScores;
  topTriggerReasons: TriggerReason[];
  featureVector: SignalVector;
  brandTemplateId: string;
  aspectMode: AspectMode;
  fitMode?: 'contain' | 'cover'; // 'contain' fits full video with blurred backdrop (no cropping/distortion); 'cover' fills frame
  facecamRoi: FacecamRoi;
  reframeMode?: ReframeLayoutMode;
  reframePlan?: ReframePlan;
  coldOpenHook?: ColdOpenHookConfig;
  avoidBurnedSubtitles?: boolean;
  sfxMarkers?: SfxMarker[];
  autoPolishApplied?: boolean;
  captions: WordCue[];
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  trimStart: number;
  trimEnd: number;
  label: ClipVerdict;
  isBookmarked: boolean;
  postPublishMetrics: PostPublishMetrics;
  permissionStatus: PermissionStatus;
  creditAttribution: string;
}

export interface EventCluster {
  tenant_id: string;
  id: string;
  topicLabel: string;
  windowStartTs: number;
  windowEndTs: number;
  streamerIds: string[];
  representativeClipId: string;
  alternateClipIds: string[];
  eventViralScore99: number;
}

export interface ScheduledPost {
  tenant_id: string;
  id: string;
  clipId: string;
  clipTitle: string;
  streamerName: string;
  platformSource: Platform;
  thumbnailUrl: string;
  targets: ('yt_shorts' | 'ig_reels' | 'x_twitter')[];
  captionCopy: string;
  creditLine: string;
  scheduledFor: string;
  status: 'staged' | 'exported' | 'posted';
  metrics: PostPublishMetrics;
}

export interface ModelWeights {
  bias: number;
  chat: number;
  audio: number;
  speech: number;
  facecam: number;
  gameplay: number;
  platform: number;
  crossStreamer: number;
  context: number;
}

export interface ModelVersion {
  tenant_id: string;
  version: string;
  family: 'stage1_rules' | 'logistic_baseline' | 'lightgbm_onnx' | 'embedding_head';
  trainedAt: number;
  labelCount: number;
  prAuc: number;
  precisionAtK: number;
  operatorApprovalRate: number;
  isChampion: boolean;
  notes: string;
}

export interface Phase0WorkPackage {
  id: string;
  code: string;
  title: string;
  status: 'pending' | 'in_progress' | 'verified' | 'blocked';
  verificationTag: 'VERIFIED' | 'UNVERIFIED';
  question: string;
  measuredOutput: string;
  evidenceNotes: string;
  sourceDate: string;
}

export interface DetectorConfig {
  triggerThreshold99: number; // default 76
  autoClipEnabled: boolean;
  maxClipDurationSec: number; // 15..120
  cooldownSec: number;
  dailyTopKBudget: number;
  workerWsUrl: string;
  momentPrompt: string;
  defaultTemplateId: string;
  targetLengthBucket: 'under30' | '30to60' | '60to120';
}
