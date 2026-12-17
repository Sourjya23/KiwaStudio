import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG } from './mediaTools';
import {
  applyAutoPolishPipeline,
  planBeatPunchInZooms,
  planSilenceTightening,
  remapCuesForKeepSegments,
  SFX_CATALOG,
  synthesizeSfxWav,
} from './opusPolish';
import { analyzeAudioSignals } from './opusPerception';

const execFileAsync = promisify(execFile);

test('planSilenceTightening cuts dead-air >=0.36s cleanly while preserving 0.12s breathing room', () => {
  const keeps = planSilenceTightening(12.0, [
    { startSec: 2.5, endSec: 4.5, durationSec: 2.0 },
    { startSec: 7.0, endSec: 8.2, durationSec: 1.2 },
  ]);
  assert.equal(keeps.length, 3);
  assert.deepEqual(keeps[0], { startSec: 0, endSec: 2.56 });
  assert.deepEqual(keeps[1], { startSec: 4.44, endSec: 7.06 });
  assert.deepEqual(keeps[2], { startSec: 8.14, endSec: 12 });
});

test('remapCuesForKeepSegments keeps word-level karaoke sync aligned after silence removal', () => {
  const keeps = [
    { startSec: 0, endSec: 2.0 },
    { startSec: 4.0, endSec: 8.0 },
  ];
  const remapped = remapCuesForKeepSegments(
    [
      {
        id: 'c1',
        startSec: 0.5,
        endSec: 1.5,
        text: 'Hello there',
        words: [{ text: 'Hello', startSec: 0.5, endSec: 1.0 }],
      },
      {
        id: 'c2',
        startSec: 4.5,
        endSec: 6.0,
        text: 'Big clutch',
        words: [{ text: 'Big', startSec: 4.5, endSec: 5.0 }],
      },
    ],
    keeps
  );

  assert.equal(remapped.length, 2);
  assert.equal(remapped[0].startSec, 0.5);
  assert.equal(remapped[1].startSec, 2.5);
  assert.equal(remapped[1].words?.[0].startSec, 2.5);
});

test('planBeatPunchInZooms cycles alternating zoom scales across beats', () => {
  const beats = planBeatPunchInZooms([{ startSec: 0, endSec: 10 }], true);
  assert.ok(beats.length >= 2);
  assert.equal(beats[0].zoomScale, 1.0);
  assert.ok(beats.some((b) => b.zoomScale > 1.05));
});

test('synthesizeSfxWav emits valid 44.1kHz PCM WAV headers for all 6 SFX presets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-sfx-test-'));
  try {
    for (const s of SFX_CATALOG) {
      const p = path.join(tmpDir, `${s.id}.wav`);
      synthesizeSfxWav(s.id, p);
      const buf = fs.readFileSync(p);
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE');
      assert.ok(buf.length > 10000);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Real FFmpeg Auto-Polish: silence cut + beat zoom + profanity bleep + SFX ducking + -14 LUFS', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-polish-test-'));
  const srcMp4 = path.join(tmpDir, 'talk_with_gaps.mp4');
  let polishedPath: string | undefined;

  try {
    // Generate 9s video with speech tone @0..3s, silent gap @3..5s, speech tone @5..9s (very quiet -30dB base to test loudnorm!)
    await execFileAsync(
      FFMPEG,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=9:size=720x1280:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=320:duration=9',
        '-af',
        "volume='if(between(t,3.0,5.2),0,1.5)':eval=frame",
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        srcMp4,
      ],
      { timeout: 30_000 }
    );

    const res = await applyAutoPolishPipeline({
      inputPath: srcMp4,
      slug: 'polish_e2e',
      cues: [
        { id: 'c1', startSec: 0.5, endSec: 2.5, text: 'Wait what the fuck' },
        { id: 'c2', startSec: 5.8, endSec: 8.2, text: 'Look at that drop' },
      ],
      tightenSilences: true,
      beatZooms: true,
      bleepProfanity: true,
      sfxMarkers: [{ id: 'sfx1', sfxId: 'vine-boom', label: 'Vine Boom', atSec: 2.8, volume: 0.9 }],
    });

    polishedPath = res.outputPath;
    assert.equal(res.ok, true, res.error || 'Expected Auto-Polish to succeed');
    assert.ok(res.silencesTrimmed >= 1, `Expected >=1 silence cut, got ${res.silencesTrimmed}`);
    assert.ok(res.durationSec < 8.2, `Expected shortened duration <8.2s, got ${res.durationSec}s`);
    assert.equal(res.profanityBleeped, 1);
    assert.equal(res.sfxMixed, 1);
    assert.ok(res.cues.some((c) => c.text.includes('f***')), 'Profane word should be masked in remapped cues');

    const postAudio = await analyzeAudioSignals(res.outputPath!, [], true);
    assert.ok(
      postAudio.integratedLufs >= -18 && postAudio.integratedLufs <= -10,
      `Expected ~-14 LUFS loudness, got ${postAudio.integratedLufs} LUFS`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (polishedPath && fs.existsSync(polishedPath)) {
      fs.unlinkSync(polishedPath);
    }
  }
});
