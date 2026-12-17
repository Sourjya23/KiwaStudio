import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePcmStream, estimateVoicePitchHz } from './audioPrescan';
import {
  computeHybridTextEmbedding,
  cosineSimilarityDense,
  indexStreamTranscriptForRag,
  indexWinnerHookForRag,
  retrieveEpisodicContext,
} from './episodicRag';
import {
  applyMMRDiversity,
  detectChangePointsCUSUM,
  runHighRecallMomentFusion,
  type FusionCandidate,
} from './momentFusion';
import { runTemporalTcnHighlightScorer, type TemporalStepFeatures } from './temporalTcn';
import { detectFacesCnn, detectSceneTextBandsCnn } from './visionCnn';

test('Audio Prosody: estimateVoicePitchHz extracts ~150 Hz synthetic F0 & boosts prosody excitement', () => {
  const sr = 16000;
  const f0 = 150;
  const samples = new Float32Array(sr * 1);
  for (let i = 0; i < samples.length; i++) {
    const t = i / sr;
    samples[i] = Math.min(0.95, 0.45 * Math.sin(2 * Math.PI * f0 * t) + 0.15 * Math.sin(2 * Math.PI * (f0 * 2) * t));
  }

  const detectedHz = estimateVoicePitchHz(samples.subarray(0, 4096));
  assert.ok(detectedHz > 140 && detectedHz < 160, `Expected ~150 Hz, got ${detectedHz}`);

  // 20s stream = 40 sub-windows (0.5s each): 30 windows calm 110 Hz, last 10 windows intense 260 Hz
  const subWinRmsDb = Array.from({ length: 40 }, (_, i) => (i >= 30 ? -12 : -26));
  const quarterSilent = Array.from({ length: 80 }, () => false);
  const subWinPitchHz = Array.from({ length: 40 }, (_, i) => (i >= 30 ? 260 : 110));

  const prescan = analyzePcmStream(subWinRmsDb, quarterSilent, 20, subWinPitchHz);
  assert.equal(prescan.available, true);
  assert.equal(prescan.bins.length, 4);
  const surgeBin = prescan.bins[3];
  assert.ok((surgeBin.pitchHz ?? 0) > 220, `Expected elevated F0 in surge bin, got ${surgeBin.pitchHz}`);
  assert.ok((surgeBin.pitchExcitement ?? 0) > 0.3, `Expected pitch excitement boost, got ${surgeBin.pitchExcitement}`);
});

test('CUSUM & MMR: detects step regime shifts and promotes distinct topics over clones', () => {
  const stepSeries = [0.1, 0.12, 0.09, 0.11, 0.1, 0.85, 0.88, 0.9, 0.87, 0.89];
  const cps = detectChangePointsCUSUM(stepSeries, 1.4, 0.25);
  assert.ok(cps.length >= 1, 'Expected at least one CUSUM change point');
  assert.ok(cps.some((idx) => idx >= 5 && idx <= 8), `Expected step shift index near 5..8, got ${cps}`);

  const makeCand = (id: string, score: number, text: string): FusionCandidate => ({
    id,
    startSec: 0,
    endSec: 30,
    peakSec: 15,
    durationSec: 30,
    text,
    segments: [],
    subscores: { transcript: 0.7 },
    corroboratingSignals: ['transcript'],
    viralScore99: score,
    audioEnergy: 0.6,
    motionDelta: 0.5,
    chatVelocity: 0.4,
    transcriptExcitement: 0.7,
    tier: 'top',
    reasonTags: ['Test'],
  });

  const c1 = makeCand('a', 92, 'valorant clutch ace final round insane flick shot');
  const c2 = makeCand('b', 90, 'valorant clutch ace final round insane flick shot repeat');
  const c3 = makeCand('c', 89, 'cooking secret ramen broth recipe midnight kitchen experiment');

  const reranked = applyMMRDiversity([c1, c2, c3], 0.65);
  assert.equal(reranked[0].id, 'a');
  assert.equal(reranked[1].id, 'c', 'Expected distinct ramen clip promoted ahead of near-duplicate clone');
});

test('1D-TCN Deep Learning Scorer: classifies buildup-payoff higher than flat baseline noise', () => {
  const buildupSeq: TemporalStepFeatures[] = Array.from({ length: 13 }, (_, i) => {
    const progress = i / 12;
    return {
      audio: Number(Math.min(1, 0.12 + progress * 0.82).toFixed(2)),
      chat: Number(Math.min(1, 0.08 + Math.max(0, progress - 0.15) * 0.88).toFixed(2)),
      transcript: i >= 8 ? 0.78 : 0.25,
      motion: Number((0.15 + progress * 0.65).toFixed(2)),
      prosody: i >= 9 ? 0.82 : 0.2,
      heatmap: Number((0.2 + progress * 0.7).toFixed(2)),
    };
  });

  const flatSeq: TemporalStepFeatures[] = Array.from({ length: 13 }, () => ({
    audio: 0.12,
    chat: 0.08,
    transcript: 0.1,
    motion: 0.1,
    prosody: 0.05,
    heatmap: 0.1,
  }));

  const buildupPred = runTemporalTcnHighlightScorer(buildupSeq);
  const flatPred = runTemporalTcnHighlightScorer(flatSeq);

  assert.ok(
    buildupPred.arcProb01 > flatPred.arcProb01 + 0.15,
    `Expected buildup (${buildupPred.arcProb01}) >> flat (${flatPred.arcProb01})`
  );
  assert.equal(buildupPred.patternLabel, 'buildup-payoff');
  assert.equal(flatPred.patternLabel, 'flat');
});

test('Episodic Stream RAG + Winner Memory: retrieves earlier callback outside candidate window', () => {
  const e1 = computeHybridTextEmbedding('hidden gold vault password dragon cave');
  const e2 = computeHybridTextEmbedding('hidden gold vault password dragon cave');
  const e3 = computeHybridTextEmbedding('quarterly spreadsheet accounting tax form');
  assert.ok(cosineSimilarityDense(e1, e2) > 0.99);
  assert.ok(cosineSimilarityDense(e1, e3) < 0.25);

  const src = `test-rag-stream-${Date.now()}`;
  const segments = [
    { startSec: 100, endSec: 120, text: 'Remember we hid the golden vault key inside the waterfall dragon cave.' },
    { startSec: 900, endSec: 925, text: 'Let us walk through the menu settings and adjust brightness.' },
    { startSec: 3600, endSec: 3630, text: 'No way! We actually unlocked the waterfall dragon cave golden vault right now!' },
  ];
  const indexed = indexStreamTranscriptForRag(src, segments);
  assert.ok(indexed.indexedCount >= 2);

  indexWinnerHookForRag(
    `win_${Date.now()}`,
    'Why 99% Miss This Hidden Vault',
    'Never ignore the waterfall cave clue in act one!',
    94
  );

  const ctx = retrieveEpisodicContext(
    src,
    'unlocked the waterfall dragon cave golden vault right now',
    3590,
    3640,
    2
  );
  assert.ok(ctx.callbacks.length >= 1, 'Expected callback retrieval from t=100s');
  assert.ok(ctx.callbacks[0].startSec < 200, `Expected earlier setup chunk, got t=${ctx.callbacks[0].startSec}`);
  assert.ok(ctx.winnerExemplars.length >= 1, 'Expected winner hook exemplar retrieval');
});

test('CNN / Computer Vision: detects skin+brow face boxes vs flat red wall & detects bottom text stripes', () => {
  const w = 160;
  const h = 90;

  // Frame A: Flat bright red wall (should yield 0 faces, 0 text bands)
  const redWall = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    redWall[i * 3] = 220;
    redWall[i * 3 + 1] = 30;
    redWall[i * 3 + 2] = 30;
  }
  assert.equal(detectFacesCnn(redWall, w, h).length, 0, 'Flat red wall should not trigger face detection');

  // Frame B: Portrait box (x=64..92, y=24..56) with YCbCr skin + dark upper eye/brow stripes
  const faceImg = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    faceImg[i * 3] = 25;
    faceImg[i * 3 + 1] = 35;
    faceImg[i * 3 + 2] = 55;
  }
  for (let y = 24; y < 56; y++) {
    for (let x = 64; x < 92; x++) {
      const idx = (y * w + x) * 3;
      const isEyeBand = (y === 31 || y === 32) && ((x >= 69 && x <= 74) || (x >= 82 && x <= 87));
      if (isEyeBand) {
        faceImg[idx] = 35;
        faceImg[idx + 1] = 25;
        faceImg[idx + 2] = 22;
      } else {
        faceImg[idx] = 220;
        faceImg[idx + 1] = 165;
        faceImg[idx + 2] = 135;
      }
    }
  }
  const boxes = detectFacesCnn(faceImg, w, h);
  assert.ok(boxes.length >= 1, 'Expected at least 1 CNN face box');
  assert.ok(boxes[0].x > 0.3 && boxes[0].x < 0.55, `Expected face near center x, got ${boxes[0].x}`);

  // Frame C: Crisp bright caption letters along bottom margin (y=72..82) vs uniform dark sky
  const textFrame = new Uint8Array(w * h * 3);
  for (let y = 72; y <= 80; y++) {
    for (let x = 24; x <= 136; x++) {
      const isStroke = x % 4 < 2;
      const idx = (y * w + x) * 3;
      const v = isStroke ? 245 : 15;
      textFrame[idx] = v;
      textFrame[idx + 1] = v;
      textFrame[idx + 2] = v;
    }
  }
  const skyReport = detectSceneTextBandsCnn([redWall], w, h);
  const textReport = detectSceneTextBandsCnn([textFrame], w, h);
  assert.equal(skyReport.hasBottomText, false);
  assert.equal(textReport.hasBottomText, true, `Expected bottom text detected, score=${textReport.bottomScore}`);
});

test('End-to-End Moment Fusion populates TCN narrative arc metadata cleanly', () => {
  const res = runHighRecallMomentFusion({
    sourceKey: 'https://youtube.com/watch?v=mltest123',
    durationSec: 180,
    targetDurationSec: 30,
    maxClips: 4,
    segments: [
      { startSec: 20, endSec: 32, text: 'Wait hold on, why is the server room making that noise?' },
      { startSec: 33, endSec: 52, text: 'Oh my god! Everything just blew up! No way did we survive that!' },
    ],
  });
  assert.ok(res.moments.length >= 1);
  assert.equal(typeof res.moments[0].tcnArcProb, 'number');
  assert.ok(['buildup-payoff', 'sustained-hype', 'sudden-spike', 'flat'].includes(res.moments[0].tcnPattern || ''));
});
