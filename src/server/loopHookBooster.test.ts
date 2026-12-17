import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG } from './mediaTools';
import {
  applyLoopEndAndHookBoost,
  planLoopEndAndHookTrim,
  remapCuesAfterTrim,
} from './loopHookBooster';

const execFileAsync = promisify(execFile);

test('planLoopEndAndHookTrim flags dead lead/tail & weak greetings vs. punchy open-loop clip', () => {
  const weakDiag = planLoopEndAndHookTrim({
    durationSec: 12,
    silences: [
      { startSec: 0, endSec: 0.95, durationSec: 0.95 },
      { startSec: 10.9, endSec: 12.0, durationSec: 1.1 },
    ],
    cues: [
      { id: 'c1', startSec: 1.0, endSec: 2.8, text: 'Hey guys welcome back to another video!' },
      { id: 'c2', startSec: 3.0, endSec: 10.8, text: 'Let me show you this quick trick.' },
    ],
  });
  assert.ok(weakDiag.trimmedLeadSec >= 0.8, `Expected dead lead trimmed, got ${weakDiag.trimmedLeadSec}`);
  assert.ok(weakDiag.trimmedTailSec >= 0.9, `Expected trailing gap trimmed, got ${weakDiag.trimmedTailSec}`);
  assert.ok(weakDiag.hook2sScore < 65, `Expected low 2s score for greeting+silence, got ${weakDiag.hook2sScore}`);
  assert.ok(weakDiag.issues.some((i) => i.includes('Slow audio onset')));

  const strongDiag = planLoopEndAndHookTrim({
    durationSec: 12,
    silences: [],
    cues: [
      { id: 'c1', startSec: 0.05, endSec: 2.0, text: 'Why do 90% of founders fail here?' },
      { id: 'c2', startSec: 9.5, endSec: 11.9, text: 'And that is why you should watch.' },
    ],
  });
  assert.ok(strongDiag.hook2sScore >= 85, `Expected high 2s hook score, got ${strongDiag.hook2sScore}`);
  assert.ok(strongDiag.loopSeamScore >= 88, `Expected high loop seam score, got ${strongDiag.loopSeamScore}`);
});

test('remapCuesAfterTrim shifts body cues cleanly while preserving anchored hook_ banner', () => {
  const cues = [
    { id: 'hook_banner', startSec: 0, endSec: 3.2, text: 'STOP DOING THIS', highlight: true },
    {
      id: 'c1',
      startSec: 1.0,
      endSec: 2.5,
      text: 'Watch closely',
      words: [
        { text: 'Watch', startSec: 1.0, endSec: 1.5 },
        { text: 'closely', startSec: 1.6, endSec: 2.4 },
      ],
    },
    { id: 'c2', startSec: 11.2, endSec: 12.0, text: 'Trailing breath' },
  ];
  const remapped = remapCuesAfterTrim(cues, 0.9, 10.9);
  assert.equal(remapped.length, 2);
  assert.equal(remapped[0].id, 'hook_banner');
  assert.equal(remapped[0].startSec, 0);
  assert.ok(Math.abs(remapped[1].startSec - 0.1) < 0.02);
  assert.ok(remapped[1].words && Math.abs(remapped[1].words[0].startSec - 0.1) < 0.02);
});

test('Real FFmpeg Loop-End & 2s Hook Boost trims dead intro/tail and masters seamless MP4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-loopboost-'));
  const srcMp4 = path.join(tmpDir, 'synthetic_loop_src.mp4');
  let boostedPath: string | undefined;

  try {
    // Build 6.0s synthetic video with 1.0s silence -> 4.0s 440Hz tone -> 1.0s silence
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
        'testsrc=duration=6:size=640x360:rate=30',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=44100:cl=stereo:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=44100:cl=stereo:d=1',
        '-filter_complex',
        '[1:a][2:a][3:a]concat=n=3:v=0:a=1[aout]',
        '-map',
        '0:v',
        '-map',
        '[aout]',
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

    const res = await applyLoopEndAndHookBoost({
      inputPath: srcMp4,
      slug: 'phase3_loop_test',
      cues: [{ id: 'c1', startSec: 1.05, endSec: 4.9, text: 'Why 90% miss this key lesson' }],
    });

    boostedPath = res.outputPath;
    assert.equal(res.ok, true, res.error || 'Expected Loop-End & 2s Hook Boost to succeed');
    assert.ok(res.diagnostic.trimmedLeadSec >= 0.8, `Expected dead lead trimmed, got ${res.diagnostic.trimmedLeadSec}`);
    assert.ok(res.diagnostic.trimmedTailSec >= 0.7, `Expected dead tail trimmed, got ${res.diagnostic.trimmedTailSec}`);
    assert.ok(res.durationSec < 4.7, `Expected trimmed MP4 shorter than 4.7s (was 6.0s), got ${res.durationSec}s`);
    assert.ok(res.cues[0].startSec < 0.2, `Expected cue shifted toward t=0, got ${res.cues[0].startSec}s`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (boostedPath && fs.existsSync(boostedPath)) {
      fs.unlinkSync(boostedPath);
    }
  }
});
