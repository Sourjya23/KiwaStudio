export const STATIC_CLIP_MAP: Record<string, string> = {
  clip_speed_quickbite: '/clips/ishowspeed_quickbite.mp4',
  clip_speed_shorts: '/clips/ishowspeed_shorts.mp4',
  clip_speed_highlight: '/clips/ishowspeed_highlight.mp4',
};

export const DEFAULT_CLIPS: ClipRecord[] = [
  {
    tenant_id: TENANT_ID,
    id: 'clip_speed_quickbite',
    streamerId: 'str_ishowspeed',
    streamerName: 'IShowSpeed',
    platform: 'youtube',
    eventId: null,
    title: 'IShowSpeed Discovers Hidden Vice City Easter Eggs in GTA 6',
    createdAt: Date.now() - 1000 * 60 * 42,
    expiresAt: Date.now() + 1000 * 60 * 60 * 48,
    durationSec: 20,
    width: 1920,
    height: 1080,
    fps: 60,
    mimeType: 'video/mp4',
    videoUrl: '/clips/ishowspeed_quickbite.mp4',
    thumbnailUrl: '/clips/ishowspeed_quickbite_thumb.jpg',
    hasRealVideoBlob: true,
    viralityProb: 0.96,
    viralityScore99: 96,
    uncertaintyScore: 0.12,
    pillarScores: { hook: 98, hype: 96, action: 94, trend: 96 },
    groupScores: { chat: 0.94, audio: 0.92, speech: 0.96, facecam: 0.88, gameplay: 0.95, platform: 0.92, crossStreamer: 0.75, context: 0.90 },
    topTriggerReasons: [
      { category: 'speech', label: 'Excitement Keyword Hit', contribution: 0.38, valueText: '"Easter Eggs I Missed" (GTA 6)' },
      { category: 'chat', label: 'Chat Velocity Spike', contribution: 0.34, valueText: '+420 msgs/sec on Easter egg reveal' },
      { category: 'gameplay', label: 'Vice City Map Exploration', contribution: 0.28, valueText: '1080p60 Source Quality' }
    ],
    featureVector: {
      chat: { velocitySpikeRatio: 3.8, emoteDensity: 0.82, spamRatio: 0.14, clipItHits: 38, capsRatio: 0.74, sentimentScore: 0.91, botFilterRatio: 0.95, lagOffsetSec: 7.2 },
      audio: { rmsDbSpike: 16.4, peakAmplitude: 0.94, pitchF0Shift: 0.78, speechRate: 0.82, silenceToBurst: 0.88, screamLaughterProb: 0.84, energyVariance: 0.79 },
      speech: { excitementKeywordHits: 6, profanityExclamationCount: 2, transcriptEmotionScore: 0.94, recentUtterance: 'There's a lot of Easter eggs that I missed!' },
      facecam: { expressionSurpriseShock: 0.91, suddenHeadBodyMotion: 0.86, facePositionShift: 0.42 },
      gameplay: { frameDiffRate: 0.76, opticalFlowIntensity: 0.81, explosionCrashChaseProb: 0.62, wantedLevelDelta: 0, deathMissionFailProb: 0.05, gameSfxEventProb: 0.88 },
      platform: { viewerDeltaPct: 18.5, subDonationBurst: 0.82, raidEvent: 0, platformClipRate: 0.91, hypeTrainActive: 1 },
      crossStreamer: { concurrentSpikingStreamers: 4, crossPlatformOverlap: 0.85, sameTimestampEventMatch: 0.92, topicFrequency: 0.96 },
      context: { streamerSizeNorm: 0.98, timeSinceLastClipSec: 420, categoryWeight: 0.95, window5sScore: 0.96, window15sScore: 0.95, window60sScore: 0.93 }
    },
    brandTemplateId: 'tpl_punchy_shorts',
    aspectMode: '9:16-split',
    facecamRoi: { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
    captions: [
      {
            "id": "qb_cue_90",
            "startSec": 1.64,
            "endSec": 5.72,
            "text": "be a little different. Okay,",
            "highlight": false
      },
      {
            "id": "qb_cue_91",
            "startSec": 3.64,
            "endSec": 7.4,
            "text": "there's a lot of Easter eggs.",
            "highlight": true
      },
      {
            "id": "qb_cue_92",
            "startSec": 5.72,
            "endSec": 7.96,
            "text": "There's a lot of stuff that I missed.",
            "highlight": true
      },
      {
            "id": "qb_cue_93",
            "startSec": 7.4,
            "endSec": 9.96,
            "text": "Okay,",
            "highlight": false
      },
      {
            "id": "qb_cue_94",
            "startSec": 7.96,
            "endSec": 12.68,
            "text": "I show",
            "highlight": false
      },
      {
            "id": "qb_cue_95",
            "startSec": 9.96,
            "endSec": 14.28,
            "text": "Bro, shut the chat. There's a lot of",
            "highlight": false
      },
      {
            "id": "qb_cue_96",
            "startSec": 12.68,
            "endSec": 16.36,
            "text": "Easter eggs that I missed. Like, chat,",
            "highlight": true
      },
      {
            "id": "qb_cue_97",
            "startSec": 14.28,
            "endSec": 18.44,
            "text": "there's a lot of stuff in a game that I",
            "highlight": false
      },
      {
            "id": "qb_cue_98",
            "startSec": 16.36,
            "endSec": 20.0,
            "text": "missed. Obviously, I beat the game. I",
            "highlight": true
      },
      {
            "id": "qb_cue_99",
            "startSec": 18.44,
            "endSec": 20.0,
            "text": "beat the main mission. But today, chat,",
            "highlight": false
      }
],
    captionStyle: {
      x: 50,
      y: 54,
      width: 84,
      fontFamily: 'Archivo Black',
      fontSize: 30,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.55,
      karaokeMode: 'word-pop',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'original',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      vignette: 0,
      playbackSpeed: 1,
    },
    trimStart: 0,
    trimEnd: 20,
    label: 'good',
    isBookmarked: true,
    postPublishMetrics: { views: 428000, likes: 62400, shares: 18900 },
    permissionStatus: 'approved_creator',
    creditAttribution: 'Clip from YouTube Live @IShowSpeed (izXcd-bU72k)',
  },
  {
    tenant_id: TENANT_ID,
    id: 'clip_speed_shorts',
    streamerId: 'str_ishowspeed',
    streamerName: 'IShowSpeed',
    platform: 'youtube',
    eventId: null,
    title: 'Speed Reveals Massive Upcoming Announcement & Next GTA 6 Mission',
    createdAt: Date.now() - 1000 * 60 * 35,
    expiresAt: Date.now() + 1000 * 60 * 60 * 48,
    durationSec: 45,
    width: 1920,
    height: 1080,
    fps: 60,
    mimeType: 'video/mp4',
    videoUrl: '/clips/ishowspeed_shorts.mp4',
    thumbnailUrl: '/clips/ishowspeed_shorts_thumb.jpg',
    hasRealVideoBlob: true,
    viralityProb: 0.94,
    viralityScore99: 94,
    uncertaintyScore: 0.15,
    pillarScores: { hook: 96, hype: 94, action: 90, trend: 95 },
    groupScores: { chat: 0.95, audio: 0.90, speech: 0.94, facecam: 0.86, gameplay: 0.88, platform: 0.90, crossStreamer: 0.70, context: 0.88 },
    topTriggerReasons: [
      { category: 'speech', label: 'Major Announcement Hook', contribution: 0.42, valueText: '"Biggest Announcement In One Week"' },
      { category: 'chat', label: 'Chat Question Engagement', contribution: 0.32, valueText: 'High audience response density' },
      { category: 'audio', label: 'Speech Energy Dynamic', contribution: 0.26, valueText: 'High RMS modulation' }
    ],
    featureVector: {
      chat: { velocitySpikeRatio: 3.4, emoteDensity: 0.78, spamRatio: 0.12, clipItHits: 29, capsRatio: 0.68, sentimentScore: 0.88, botFilterRatio: 0.94, lagOffsetSec: 6.8 },
      audio: { rmsDbSpike: 14.8, peakAmplitude: 0.91, pitchF0Shift: 0.72, speechRate: 0.85, silenceToBurst: 0.82, screamLaughterProb: 0.76, energyVariance: 0.75 },
      speech: { excitementKeywordHits: 5, profanityExclamationCount: 1, transcriptEmotionScore: 0.92, recentUtterance: 'One of my biggest announcements in one week!' },
      facecam: { expressionSurpriseShock: 0.85, suddenHeadBodyMotion: 0.78, facePositionShift: 0.38 },
      gameplay: { frameDiffRate: 0.68, opticalFlowIntensity: 0.72, explosionCrashChaseProb: 0.45, wantedLevelDelta: 0, deathMissionFailProb: 0.02, gameSfxEventProb: 0.75 },
      platform: { viewerDeltaPct: 14.2, subDonationBurst: 0.76, raidEvent: 0, platformClipRate: 0.88, hypeTrainActive: 1 },
      crossStreamer: { concurrentSpikingStreamers: 3, crossPlatformOverlap: 0.80, sameTimestampEventMatch: 0.88, topicFrequency: 0.92 },
      context: { streamerSizeNorm: 0.98, timeSinceLastClipSec: 580, categoryWeight: 0.95, window5sScore: 0.94, window15sScore: 0.93, window60sScore: 0.91 }
    },
    brandTemplateId: 'tpl_punchy_shorts',
    aspectMode: '9:16-split',
    facecamRoi: { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
    captions: [
      {
            "id": "sh_cue_142",
            "startSec": 2.04,
            "endSec": 5.48,
            "text": "the last stream was going to be my last",
            "highlight": false
      },
      {
            "id": "sh_cue_143",
            "startSec": 3.64,
            "endSec": 8.6,
            "text": "stream, but I was like, \"No, I want to",
            "highlight": false
      },
      {
            "id": "sh_cue_144",
            "startSec": 5.48,
            "endSec": 10.68,
            "text": "play some GTA 6 more, but we still do",
            "highlight": true
      },
      {
            "id": "sh_cue_145",
            "startSec": 8.6,
            "endSec": 12.44,
            "text": "have a big announcement coming up in a",
            "highlight": true
      },
      {
            "id": "sh_cue_146",
            "startSec": 10.68,
            "endSec": 15.0,
            "text": "in a week. One of my biggest",
            "highlight": false
      },
      {
            "id": "sh_cue_147",
            "startSec": 12.44,
            "endSec": 16.76,
            "text": "announcements in one week.\" So, I know I",
            "highlight": true
      },
      {
            "id": "sh_cue_148",
            "startSec": 15.0,
            "endSec": 18.12,
            "text": "kind of said that uh yesterday. All",
            "highlight": false
      },
      {
            "id": "sh_cue_149",
            "startSec": 16.76,
            "endSec": 20.2,
            "text": "right, let's get into it. Tell Let's get",
            "highlight": false
      },
      {
            "id": "sh_cue_150",
            "startSec": 18.12,
            "endSec": 22.04,
            "text": "into everybody in the stream. Let's go.",
            "highlight": false
      },
      {
            "id": "sh_cue_151",
            "startSec": 20.2,
            "endSec": 24.28,
            "text": "Let's go. Let's Yo, chat, what is the",
            "highlight": false
      },
      {
            "id": "sh_cue_152",
            "startSec": 22.04,
            "endSec": 25.8,
            "text": "first one we should look for, y'all?",
            "highlight": false
      },
      {
            "id": "sh_cue_153",
            "startSec": 24.28,
            "endSec": 26.92,
            "text": "Which one, chat, would y'all want to see",
            "highlight": false
      },
      {
            "id": "sh_cue_154",
            "startSec": 25.8,
            "endSec": 28.44,
            "text": "first?",
            "highlight": false
      },
      {
            "id": "sh_cue_155",
            "startSec": 26.92,
            "endSec": 30.6,
            "text": "Yeah, I know. But I know, but with this",
            "highlight": false
      },
      {
            "id": "sh_cue_156",
            "startSec": 28.44,
            "endSec": 32.6,
            "text": "one, you like it doesn't even really",
            "highlight": false
      },
      {
            "id": "sh_cue_157",
            "startSec": 30.6,
            "endSec": 34.68,
            "text": "chat, which one would y'all want to You",
            "highlight": false
      },
      {
            "id": "sh_cue_158",
            "startSec": 32.6,
            "endSec": 36.2,
            "text": "should zoom in.",
            "highlight": false
      },
      {
            "id": "sh_cue_159",
            "startSec": 34.68,
            "endSec": 39.56,
            "text": "Yep.",
            "highlight": false
      },
      {
            "id": "sh_cue_160",
            "startSec": 36.2,
            "endSec": 43.8,
            "text": "Chad, which one should we go for first?",
            "highlight": false
      },
      {
            "id": "sh_cue_161",
            "startSec": 39.56,
            "endSec": 45.0,
            "text": "Which one? Which Easter egg?",
            "highlight": true
      },
      {
            "id": "sh_cue_162",
            "startSec": 43.8,
            "endSec": 45.0,
            "text": "I got my feeling to me.",
            "highlight": false
      }
],
    captionStyle: {
      x: 50,
      y: 54,
      width: 84,
      fontFamily: 'Archivo Black',
      fontSize: 30,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.55,
      karaokeMode: 'word-pop',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'original',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      vignette: 0,
      playbackSpeed: 1,
    },
    trimStart: 0,
    trimEnd: 45,
    label: 'good',
    isBookmarked: false,
    postPublishMetrics: { views: 312000, likes: 45800, shares: 12400 },
    permissionStatus: 'approved_creator',
    creditAttribution: 'Clip from YouTube Live @IShowSpeed (izXcd-bU72k)',
  },
  {
    tenant_id: TENANT_ID,
    id: 'clip_speed_highlight',
    streamerId: 'str_ishowspeed',
    streamerName: 'IShowSpeed',
    platform: 'youtube',
    eventId: null,
    title: 'IShowSpeed Alien Easter Egg Abduction & Disappears for 3 Days?!',
    createdAt: Date.now() - 1000 * 60 * 18,
    expiresAt: Date.now() + 1000 * 60 * 60 * 48,
    durationSec: 75,
    width: 1920,
    height: 1080,
    fps: 60,
    mimeType: 'video/mp4',
    videoUrl: '/clips/ishowspeed_highlight.mp4',
    thumbnailUrl: '/clips/ishowspeed_highlight_thumb.jpg',
    hasRealVideoBlob: true,
    viralityProb: 0.98,
    viralityScore99: 98,
    uncertaintyScore: 0.08,
    pillarScores: { hook: 99, hype: 98, action: 96, trend: 97 },
    groupScores: { chat: 0.98, audio: 0.97, speech: 0.98, facecam: 0.95, gameplay: 0.96, platform: 0.94, crossStreamer: 0.85, context: 0.94 },
    topTriggerReasons: [
      { category: 'speech', label: 'Insane Reaction Audio Burst', contribution: 0.44, valueText: '"Did They Clap Me? Three Days?!"' },
      { category: 'chat', label: 'OMG / LMAO Chat Deluge', contribution: 0.36, valueText: '+890 msgs/sec alien encounter' },
      { category: 'facecam', label: 'Extreme Shock Facecam ROI', contribution: 0.20, valueText: 'Peak jaw-drop & jump motion' }
    ],
    featureVector: {
      chat: { velocitySpikeRatio: 4.6, emoteDensity: 0.92, spamRatio: 0.18, clipItHits: 74, capsRatio: 0.86, sentimentScore: 0.96, botFilterRatio: 0.97, lagOffsetSec: 5.4 },
      audio: { rmsDbSpike: 21.2, peakAmplitude: 0.98, pitchF0Shift: 0.92, speechRate: 0.91, silenceToBurst: 0.94, screamLaughterProb: 0.96, energyVariance: 0.92 },
      speech: { excitementKeywordHits: 9, profanityExclamationCount: 4, transcriptEmotionScore: 0.98, recentUtterance: 'How long have I been gone? Maybe three days?!' },
      facecam: { expressionSurpriseShock: 0.98, suddenHeadBodyMotion: 0.94, facePositionShift: 0.65 },
      gameplay: { frameDiffRate: 0.89, opticalFlowIntensity: 0.92, explosionCrashChaseProb: 0.82, wantedLevelDelta: 3, deathMissionFailProb: 0.35, gameSfxEventProb: 0.94 },
      platform: { viewerDeltaPct: 28.4, subDonationBurst: 0.92, raidEvent: 0, platformClipRate: 0.98, hypeTrainActive: 1 },
      crossStreamer: { concurrentSpikingStreamers: 5, crossPlatformOverlap: 0.92, sameTimestampEventMatch: 0.98, topicFrequency: 0.99 },
      context: { streamerSizeNorm: 0.98, timeSinceLastClipSec: 720, categoryWeight: 0.98, window5sScore: 0.99, window15sScore: 0.98, window60sScore: 0.96 }
    },
    brandTemplateId: 'tpl_punchy_shorts',
    aspectMode: '9:16-split',
    facecamRoi: { x: 0.03, y: 0.64, w: 0.24, h: 0.31 },
    captions: [
      {
            "id": "hl_cue_634",
            "startSec": 0.6,
            "endSec": 5.04,
            "text": "What did the aliens do to her?",
            "highlight": true
      },
      {
            "id": "hl_cue_635",
            "startSec": 5.24,
            "endSec": 8.36,
            "text": "Okay, let me get her car. Let me get her",
            "highlight": false
      },
      {
            "id": "hl_cue_636",
            "startSec": 6.6,
            "endSec": 13.24,
            "text": "car.",
            "highlight": false
      },
      {
            "id": "hl_cue_637",
            "startSec": 8.36,
            "endSec": 13.24,
            "text": "Let me get her car. Holy crap.",
            "highlight": false
      },
      {
            "id": "hl_cue_638",
            "startSec": 13.72,
            "endSec": 17.84,
            "text": "This is crazy, bro.",
            "highlight": true
      },
      {
            "id": "hl_cue_639",
            "startSec": 20.76,
            "endSec": 24.16,
            "text": "Here we go.",
            "highlight": false
      },
      {
            "id": "hl_cue_640",
            "startSec": 24.44,
            "endSec": 28.0,
            "text": "Let's get a car.",
            "highlight": false
      },
      {
            "id": "hl_cue_641",
            "startSec": 31.16,
            "endSec": 34.96,
            "text": "Oh [\u00a0__\u00a0]",
            "highlight": false
      },
      {
            "id": "hl_cue_642",
            "startSec": 35.08,
            "endSec": 38.56,
            "text": "Whoa. Whoa. Whoa.",
            "highlight": false
      },
      {
            "id": "hl_cue_643",
            "startSec": 38.92,
            "endSec": 41.96,
            "text": "No.",
            "highlight": false
      },
      {
            "id": "hl_cue_644",
            "startSec": 40.68,
            "endSec": 46.08,
            "text": "Wait. What happened?",
            "highlight": false
      },
      {
            "id": "hl_cue_645",
            "startSec": 41.96,
            "endSec": 46.08,
            "text": "What the [\u00a0__\u00a0]",
            "highlight": false
      },
      {
            "id": "hl_cue_646",
            "startSec": 50.92,
            "endSec": 56.36,
            "text": "What the hell happened?",
            "highlight": false
      },
      {
            "id": "hl_cue_647",
            "startSec": 53.08,
            "endSec": 59.16,
            "text": "Jay. Hey, what's up?",
            "highlight": false
      },
      {
            "id": "hl_cue_648",
            "startSec": 56.36,
            "endSec": 60.52,
            "text": "Who? You're okay,",
            "highlight": false
      },
      {
            "id": "hl_cue_649",
            "startSec": 59.16,
            "endSec": 61.64,
            "text": "man? I thought",
            "highlight": false
      },
      {
            "id": "hl_cue_650",
            "startSec": 60.52,
            "endSec": 63.72,
            "text": "What?",
            "highlight": false
      },
      {
            "id": "hl_cue_651",
            "startSec": 61.64,
            "endSec": 64.76,
            "text": "I don't know. You've been gone for a",
            "highlight": false
      },
      {
            "id": "hl_cue_652",
            "startSec": 63.72,
            "endSec": 66.04,
            "text": "minute. I just thought maybe",
            "highlight": false
      },
      {
            "id": "hl_cue_653",
            "startSec": 64.76,
            "endSec": 69.64,
            "text": "Bro, Chad, did they clap me?",
            "highlight": true
      },
      {
            "id": "hl_cue_654",
            "startSec": 66.04,
            "endSec": 70.68,
            "text": "No, I'm I'm okay. I uh wait, how long",
            "highlight": false
      },
      {
            "id": "hl_cue_655",
            "startSec": 69.64,
            "endSec": 73.0,
            "text": "have I been gone?",
            "highlight": false
      },
      {
            "id": "hl_cue_656",
            "startSec": 70.68,
            "endSec": 73.4,
            "text": "I don't know. Maybe three days,",
            "highlight": false
      },
      {
            "id": "hl_cue_657",
            "startSec": 73.0,
            "endSec": 74.52,
            "text": "bro.",
            "highlight": false
      },
      {
            "id": "hl_cue_658",
            "startSec": 73.4,
            "endSec": 75.0,
            "text": "Three days.",
            "highlight": false
      },
      {
            "id": "hl_cue_659",
            "startSec": 74.52,
            "endSec": 75.0,
            "text": "Three days?",
            "highlight": false
      }
],
    captionStyle: {
      x: 50,
      y: 54,
      width: 84,
      fontFamily: 'Archivo Black',
      fontSize: 30,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.55,
      karaokeMode: 'word-pop',
      showCreditWatermark: true,
    },
    videoFilter: {
      preset: 'original',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      vignette: 0,
      playbackSpeed: 1,
    },
    trimStart: 0,
    trimEnd: 75,
    label: 'good',
    isBookmarked: true,
    postPublishMetrics: { views: 980000, likes: 142000, shares: 48500 },
    permissionStatus: 'approved_creator',
    creditAttribution: 'Clip from YouTube Live @IShowSpeed (izXcd-bU72k)',
  }
];
