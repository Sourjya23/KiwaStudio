import test from 'node:test';
import assert from 'node:assert/strict';
import { detectVoiceBandValleysFromPcm, snapRangeToVoiceValleys } from './voiceValleys';

test('detectVoiceBandValleysFromPcm detects natural silence valleys between speech bursts', () => {
  const sr = 16_000;
  const totalSec = 8;
  const samples = new Float32Array(sr * totalSec);

  // Speech burst 1: 0.0s .. 2.5s
  for (let i = 0; i < Math.floor(2.5 * sr); i++) {
    samples[i] = 0.22 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  // Silence valley: 2.5s .. 3.1s (0.6s)
  // Speech burst 2: 3.1s .. 6.0s
  for (let i = Math.floor(3.1 * sr); i < Math.floor(6.0 * sr); i++) {
    samples[i] = 0.25 * Math.sin((2 * Math.PI * 190 * i) / sr);
  }
  // Silence valley: 6.0s .. 6.8s (0.8s)
  // Speech burst 3: 6.8s .. 8.0s
  for (let i = Math.floor(6.8 * sr); i < samples.length; i++) {
    samples[i] = 0.2 * Math.sin((2 * Math.PI * 210 * i) / sr);
  }

  const valleys = detectVoiceBandValleysFromPcm(samples);
  assert.ok(valleys.length >= 2, `Expected at least 2 valleys, got ${valleys.length}`);
  assert.ok(valleys[0].startSec >= 2.4 && valleys[0].endSec <= 3.2);
  assert.ok(valleys[1].startSec >= 5.9 && valleys[1].endSec <= 6.9);

  const snapped = snapRangeToVoiceValleys(3.0, 6.1, valleys, totalSec);
  assert.equal(snapped.headSnapped, true);
  assert.equal(snapped.tailSnapped, true);
  assert.ok(snapped.startSec >= 2.9 && snapped.startSec <= 3.1);
  assert.ok(snapped.endSec >= 6.0 && snapped.endSec <= 6.3);
});
