import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEntertainmentTopic } from './entertainmentGate';
import { checkTranscriptAlignment } from './opusHookAnalyzer';

test('evaluateEntertainmentTopic greenlights high-shareability surprising insight with proof numbers', () => {
  const res = evaluateEntertainmentTopic({
    hookSentence: 'Stop doing this mistake — 90% of creators lose half their retention in 3 seconds!',
    text: 'Turns out the real reason your Shorts flop is actually the 0.8s dead air before your first word. Send this to someone editing Reels today.',
    audioEnergy: 0.85,
    chatVelocity: 0.82,
    durationSec: 32,
  });
  assert.equal(res.verdict, 'GREENLIGHT');
  assert.equal(res.profile, 'Hit shape');
  assert.ok(res.totalScore >= 70);
});

test('checkTranscriptAlignment flags misaligned captions when audio silences do not match cue gaps', () => {
  const silences = [
    { startSec: 2.0, endSec: 2.6 },
    { startSec: 5.0, endSec: 5.7 },
    { startSec: 9.0, endSec: 9.8 },
  ];
  const misalignedCues = [
    { startSec: 0.1, endSec: 4.9 },
    { startSec: 5.0, endSec: 12.0 },
  ];
  const res = checkTranscriptAlignment(silences, misalignedCues);
  assert.equal(res.misaligned, true);
  assert.equal(res.totalGaps, 3);
  assert.equal(res.matchedGaps, 0);
});
