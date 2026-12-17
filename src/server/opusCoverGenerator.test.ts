import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG, getPublicClipsDir } from './mediaTools';
import { probeMedia } from './opusPerception';
import { generateAutoCover } from './opusCoverGenerator';

const execFileAsync = promisify(execFile);

test('generateAutoCover extracts candidate frames, avoids black frame, and builds 9:16 & 16:9 covers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-cover-test-'));
  const srcMp4 = path.join(tmpDir, 'cover_src.mp4');
  const createdPublicFiles: string[] = [];

  try {
    // 1s pure black fade-in followed by 3s bright testsrc2 so frame scoring prefers non-black frames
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
        'color=c=black:s=640x360:d=1',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=15:duration=3',
        '-filter_complex',
        '[0:v][1:v]concat=n=2:v=1:a=0[v]',
        '-map',
        '[v]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        srcMp4,
      ],
      { timeout: 20_000 }
    );

    const resVertical = await generateAutoCover({
      slug: 'phase5_cover_vert',
      sourceVideoPath: srcMp4,
      headline: 'INSANE 1V4 CLUTCH',
      badgeText: '96 VIRAL',
      streamerName: 'TestStreamer',
      style: 'bold-impact',
      aspect: '9:16',
    });

    assert.equal(resVertical.ok, true, resVertical.error || '9:16 cover should succeed');
    assert.equal(resVertical.candidates.length, 3);
    assert.ok(resVertical.chosenTimestampSec > 1.0, 'Should skip the 0-1s pure black intro');
    assert.ok(resVertical.coverPath && fs.existsSync(resVertical.coverPath));
    createdPublicFiles.push(resVertical.coverPath!);
    for (const c of resVertical.candidates) {
      if (c.frameUrl) {
        createdPublicFiles.push(path.join(getPublicClipsDir(), path.basename(c.frameUrl)));
      }
    }

    const vertProbe = await probeMedia(resVertical.coverPath!);
    assert.equal(vertProbe.width, 1080);
    assert.equal(vertProbe.height, 1920);

    const resLandscape = await generateAutoCover({
      slug: 'phase5_cover_yt',
      sourceVideoPath: srcMp4,
      captions: [
        { text: '>> why more money never makes you rich', startSec: 1.8, endSec: 2.9 },
      ],
      style: 'neon-gaming',
      aspect: '16:9-4k',
      timestampSec: 2.2,
    });
    assert.equal(resLandscape.ok, true, resLandscape.error || '16:9-4k cover should succeed');
    assert.ok(resLandscape.headlineUsed.includes('WHY MORE MONEY'), 'Should derive English hook headline');
    assert.ok(resLandscape.coverPath && fs.existsSync(resLandscape.coverPath));
    createdPublicFiles.push(resLandscape.coverPath!);
    for (const c of resLandscape.candidates) {
      if (c.frameUrl) {
        createdPublicFiles.push(path.join(getPublicClipsDir(), path.basename(c.frameUrl)));
      }
    }

    const ytProbe = await probeMedia(resLandscape.coverPath!);
    assert.equal(ytProbe.width, 3840);
    assert.equal(ytProbe.height, 2160);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of createdPublicFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});
