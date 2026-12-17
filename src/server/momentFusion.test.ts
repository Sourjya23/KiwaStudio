import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePcmStream } from './audioPrescan';
import { analyzeChatMessages, type ChatReplayMessage } from './chatReplay';
import { runHighRecallMomentFusion, snapBoundariesToWords } from './momentFusion';

test('7-hour stream recall: discovers moments at 0:15, 3:42, and 6:51 without early cutoff', () => {
  const sevenHours = 7 * 3600; // 25,200s
  const segments = [
    {
      startSec: 900,
      endSec: 922,
      text: 'Wait no way! Did you actually see what just happened?! Why did he do that?',
      words: [
        { text: 'Wait', startMs: 900200, endMs: 900600 },
        { text: 'no', startMs: 900700, endMs: 901000 },
        { text: 'way!', startMs: 901100, endMs: 901800 },
      ],
    },
    {
      startSec: 13330,
      endSec: 13355,
      text: 'The secret truth is nobody talks about this mistake! Are you serious right now?',
    },
    {
      startSec: 24690,
      endSec: 24718,
      text: 'Oh my god clutch of the century! How did we survive with 1 HP?!',
    },
  ];

  const res = runHighRecallMomentFusion({
    sourceKey: 'https://twitch.tv/videos/999999',
    durationSec: sevenHours,
    targetDurationSec: 32,
    maxClips: 6,
    segments,
  });

  assert.ok(res.moments.length >= 3, `Expected >=3 moments, got ${res.moments.length}`);
  const starts = res.moments.map((m) => m.startSec);
  assert.ok(starts.some((s) => Math.abs(s - 900) < 30), 'Missed 0:15:00 moment');
  assert.ok(starts.some((s) => Math.abs(s - 13330) < 30), 'Missed 3:42:10 moment');
  assert.ok(starts.some((s) => Math.abs(s - 24690) < 30), 'Missed 6:51:30 moment');
});

test('Chat replay: -10s lag compensation & reaction categorization', () => {
  const msgs: ChatReplayMessage[] = [];
  // Baseline chatter 1 msg every 10s for 10 mins
  for (let t = 0; t < 600; t += 10) {
    msgs.push({ tSec: t, user: `u${t}`, text: 'hello stream' });
  }
  // Viewer reaction burst at t=310..318 (causal event was at t=300..308)
  for (let i = 0; i < 30; i++) {
    msgs.push({ tSec: 310 + (i % 8), user: `fan${i}`, text: 'KEKW OMEGALUL LMAO 😂' });
  }

  const chat = analyzeChatMessages(msgs, 600, 'twitch-gql');
  assert.equal(chat.available, true);
  const bin300 = chat.bins.find((b) => b.startSec === 300);
  assert.ok(bin300, 'Expected bin at 300s');
  assert.equal(bin300.isSpike, true, 'Lag-compensated bin at 300s should be flagged as spike');
  assert.equal(bin300.dominantReaction, 'laugh');
});

test('Audio pre-scan: 10-min rolling median ignores isolated mic bump', () => {
  // 2 hours = 1440 bins = 14,400 sub-windows (0.5s each)
  const subWinDb = new Array<number>(14_400).fill(-26);
  const silenceFlags = new Array<boolean>(28_800).fill(false);

  // Huge mic bump at t=50s (subWin 100..102)
  subWinDb[100] = -1.0;
  subWinDb[101] = -1.5;

  // Real scream/hype moment at t=4000s (subWin 8000..8010)
  for (let i = 8000; i < 8010; i++) subWinDb[i] = -14.0;

  const audio = analyzePcmStream(subWinDb, silenceFlags, 7200);
  assert.equal(audio.available, true);
  const bin4000 = audio.bins.find((b) => b.startSec === 4000);
  assert.ok(bin4000, 'Expected audio bin at 4000s');
  assert.equal(bin4000.isPeak, true, 'Rolling median must still detect +12dB peak at 4000s');
});

test('Word boundary snapping & cross-signal corroboration boost', () => {
  const segments = [
    {
      startSec: 99,
      endSec: 104,
      text: 'Wait look at this',
      words: [
        { text: 'Wait', startMs: 99400, endMs: 99800 },
        { text: 'look', startMs: 99900, endMs: 100300 },
        { text: 'at', startMs: 100400, endMs: 100600 },
        { text: 'this', startMs: 100700, endMs: 101200 },
      ],
    },
    {
      startSec: 120,
      endSec: 125,
      text: 'that was insane!',
      words: [
        { text: 'that', startMs: 120100, endMs: 120400 },
        { text: 'was', startMs: 120500, endMs: 120800 },
        { text: 'insane!', startMs: 120900, endMs: 121600 },
      ],
    },
  ];

  const snapped = snapBoundariesToWords(100.1, 121.1, segments, 15, 45, 300);
  assert.ok(snapped.startSec <= 99.9, `Expected start snapped cleanly before 'look', got ${snapped.startSec}`);
  assert.ok(snapped.endSec >= 121.6, `Expected end snapped cleanly after 'insane!', got ${snapped.endSec}`);
});

test('Twitch viewerClips boost + timelineSeries + reviewMoments preservation', () => {
  const segments = Array.from({ length: 12 }, (_, idx) => {
    const startSec = idx * 120 + 10;
    return {
      startSec,
      endSec: startSec + 25,
      text: idx === 5
        ? 'No way did that actually hit? Clip that right now omg!'
        : 'Normal commentary while setting up the next round.',
    };
  });

  const res = runHighRecallMomentFusion({
    sourceKey: 'https://twitch.tv/videos/123456',
    durationSec: 1800,
    targetDurationSec: 30,
    maxClips: 3,
    segments,
    viewerClips: [
      { startSec: 612, endSec: 638, views: 5400, title: 'Insane flick' },
    ],
  });

  assert.equal(res.moments.length, 3);
  assert.ok(res.signalsUsed.includes('viewer-clip'), 'viewer-clip signal should be tracked');
  assert.ok(res.timelineSeries.length >= 12, 'timelineSeries must be populated for UI chart');
  assert.ok(res.reviewMoments.length >= 1, 'reviewMoments should preserve borderline candidates');
  assert.ok(Math.abs(res.moments[0].startSec - 610) < 35, 'Top moment should lock near viewer clip + reaction');
});

test('STANDS ALONE pronoun guard pulls prior context & populates hookSentence/whyViral', () => {
  const segments = [
    { startSec: 12, endSec: 18, text: 'Why most solo founders burn out before hitting $10k MRR:' },
    { startSec: 19, endSec: 26, text: 'They spend six months building features nobody asked for!' },
    { startSec: 27, endSec: 36, text: 'Instead, talk to 20 customers first and ship in 7 days.' },
    { startSec: 80, endSec: 95, text: 'Unrelated filler talk about lunch.' },
  ];

  const res = runHighRecallMomentFusion({
    sourceKey: 'https://youtube.com/watch?v=standsalone1',
    durationSec: 120,
    targetDurationSec: 24,
    maxClips: 2,
    segments,
    heatmap: [{ start_time: 19, end_time: 34, value: 0.96 }],
  });

  const top = res.moments[0];
  assert.ok(top, 'Expected at least 1 moment');
  assert.ok(top.startSec <= 12.5, `Expected startSec pulled back to establishing context (<=12.5), got ${top.startSec}`);
  assert.ok(top.hookSentence && top.hookSentence.length >= 10, 'Expected concrete hookSentence');
  assert.ok(top.whyViral && top.whyViral.includes(top.hookSentence.slice(0, 20)), 'Expected whyViral to cite hookSentence');
});

test('Uncapped 97+/99 promotion: keeps all 14 elite moments even when maxClips is 8', () => {
  const segments = Array.from({ length: 14 }, (_, idx) => {
    const startSec = idx * 90 + 5;
    return {
      startSec,
      endSec: startSec + 25,
      text: `Wait how did 90% of people miss secret step #${idx + 1}? Insane clutch truth right here!`,
    };
  });
  const heatmap = segments.map((s) => ({
    start_time: s.startSec,
    end_time: s.endSec,
    value: 0.99,
  }));
  const chatBins = segments.map((s, idx) => ({
    binIndex: idx,
    startSec: s.startSec,
    count: 120,
    smoothed: 110,
    multiple: 16,
    zScore: 8,
    reactionShare: 0.72,
    uniqueRatio: 0.85,
    excitement: 0.99,
    isSpike: true,
    dominantReaction: 'hype' as const,
  }));

  const res = runHighRecallMomentFusion({
    sourceKey: 'https://youtube.com/watch?v=elite14',
    durationSec: 1400,
    targetDurationSec: 25,
    maxClips: 8,
    segments,
    heatmap,
    chat: {
      available: true,
      source: 'youtube-live-chat',
      messageCount: 1680,
      uniqueUsers: 450,
      bins: chatBins,
      warnings: [],
    },
  });

  const eliteCount = res.moments.filter((m) => m.viralScore99 >= 97).length;
  assert.ok(eliteCount >= 14, `Expected ALL >=97/99 clips promoted beyond maxClips=8, got ${eliteCount}`);
});
