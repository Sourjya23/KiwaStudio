import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySupoLookLead,
  closeMicroGaps,
  computeAudioCaptionSyncMetrics,
  shiftCuesByOffset,
  stripFalseStartPrefix,
} from '../lib/opusCaptions';
import type { WordCue } from '../types';

const sampleCues: WordCue[] = [
  {
    id: 'c1',
    text: 'WAIT WHAT HAPPENED',
    startSec: 0.2,
    endSec: 1.8,
    words: [
      { text: 'WAIT', startSec: 0.2, endSec: 0.7 },
      { text: 'WHAT', startSec: 0.7, endSec: 1.2 },
      { text: 'HAPPENED', startSec: 1.2, endSec: 1.8 },
    ],
  },
  {
    id: 'c2',
    text: 'THAT WAS INSANE',
    startSec: 2.2,
    endSec: 3.6,
    words: [
      { text: 'THAT', startSec: 2.2, endSec: 2.6 },
      { text: 'WAS', startSec: 2.6, endSec: 3.0 },
      { text: 'INSANE', startSec: 3.0, endSec: 3.6 },
    ],
  },
];

test('computeAudioCaptionSyncMetrics detects drift and shiftCuesByOffset re-aligns cues to speech', () => {
  // Speech actually starts at 2.4s..5.8s, while cues were drifted early at 0.2s..3.6s
  // Uses opusPerception's `{ sec, rmsDb }` shape
  const rmsTimeline = [
    { sec: 0.3, rmsDb: -54 },
    { sec: 0.8, rmsDb: -52 },
    { sec: 1.5, rmsDb: -49 },
    { sec: 2.4, rmsDb: -18 },
    { sec: 3.2, rmsDb: -16 },
    { sec: 4.5, rmsDb: -19 },
    { sec: 5.5, rmsDb: -21 },
  ];

  const drifted = computeAudioCaptionSyncMetrics(sampleCues, rmsTimeline, 8);
  assert.equal(drifted.firstSpeechSec, 2.4);
  assert.equal(drifted.firstCueSec, 0.2);
  assert.equal(drifted.suggestedOffsetSec, 2.2);
  assert.equal(drifted.syncScorePct, 50);

  const alignedCues = shiftCuesByOffset(sampleCues, drifted.suggestedOffsetSec, 8);
  assert.equal(alignedCues[0].startSec, 2.4);
  assert.equal(alignedCues[1].endSec, 5.8);

  const aligned = computeAudioCaptionSyncMetrics(alignedCues, rmsTimeline, 8);
  assert.equal(aligned.syncScorePct, 100);
  assert.equal(aligned.alignedCueCount, 2);
});

test('SupoClip + ViralCutter caption hygiene: micro-gap closing, -1/30s ASR lead, false-start strip', () => {
  const gapped: WordCue[] = [
    {
      id: 'g1',
      text: 'FIRST LINE',
      startSec: 0.5,
      endSec: 1.4,
      words: [{ text: 'FIRST', startSec: 0.5, endSec: 0.9 }, { text: 'LINE', startSec: 0.95, endSec: 1.4 }],
    },
    {
      id: 'g2',
      text: 'SECOND LINE',
      startSec: 1.56, // 160ms gap (< 220ms) should bridge cleanly
      endSec: 2.4,
      words: [{ text: 'SECOND', startSec: 1.56, endSec: 1.9 }, { text: 'LINE', startSec: 1.95, endSec: 2.4 }],
    },
    {
      id: 'g3',
      text: 'THIRD LINE',
      startSec: 2.9, // 500ms gap (>= 220ms) should remain open
      endSec: 3.8,
    },
  ];

  const bridged = closeMicroGaps(gapped);
  assert.equal(bridged[0].endSec, 1.56);
  assert.equal(bridged[1].endSec, 2.4);

  const led = applySupoLookLead(bridged);
  assert.ok(led[0].startSec < gapped[0].startSec);
  assert.equal(led[0].startSec, Number((0.5 - 0.033).toFixed(3)));
  assert.equal(led[0].words?.[0].startSec, Number((0.5 - 0.033).toFixed(3)));

  assert.equal(
    stripFalseStartPrefix('um, so like, THIS CLUTCH SAVED EVERYTHING'),
    'THIS CLUTCH SAVED EVERYTHING'
  );
  assert.equal(stripFalseStartPrefix('NO FILLER HERE'), 'NO FILLER HERE');
});
