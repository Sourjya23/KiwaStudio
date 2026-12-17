import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG, getPublicClipsDir } from './mediaTools';
import {
  disconnectInstagramAccount,
  draftHookCardOptions,
  generateInstagramPostCopy,
  generatePlatformPostBundle,
  getInstagramConnectionStatus,
  publishReelToInstagram,
} from './instagramPublisher';

const execFileAsync = promisify(execFile);

test('generateInstagramPostCopy produces English hook caption + reach hashtags', () => {
  const copy = generateInstagramPostCopy({
    title: 'Money Trap Podcast Clip',
    streamerName: 'Raj Shamani',
    captions: [
      {
        id: 'c1',
        text: 'Why more money never makes you rich in business.',
        startSec: 0.5,
        endSec: 3.8,
      },
    ],
    creditAttribution: 'Credit: Raj Shamani',
  });

  assert.ok(copy.caption.includes('Why more money never makes you rich'), 'Hook should appear in caption');
  assert.ok(copy.caption.includes('Credit: Raj Shamani'), 'Credit line should be preserved');
  assert.ok(copy.hashtags.includes('#business'), 'Topic hashtag should be selected');
  assert.ok(copy.hashtags.includes('#reels'), 'Core reach hashtag should be included');
  assert.ok(/^[\x00-\x7F\u{1F447}\u{1F525}\u2026\n\s]+$/u.test(copy.caption), 'Caption should stay English');
});

test('publishReelToInstagram preflight dryRun prepares cover + reach copy on real MP4', async () => {
  disconnectInstagramAccount();
  assert.equal(getInstagramConnectionStatus().connected, false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-ig-test-'));
  const srcMp4 = path.join(tmpDir, 'ig_src.mp4');
  const createdPublic: string[] = [];

  try {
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
        'testsrc2=size=640x360:rate=15:duration=2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        srcMp4,
      ],
      { timeout: 15_000 }
    );

    const res = await publishReelToInstagram({
      clipId: 'ig_preflight_test',
      sourceVideoPath: srcMp4,
      title: 'Startup Mindset',
      streamerName: 'CreatorOne',
      captions: [
        { id: 'c1', text: 'Never stop building your first product.', startSec: 0.2, endSec: 1.8 },
      ],
      dryRun: true,
    });

    assert.equal(res.ok, true, res.error || 'Dry run publish should succeed');
    assert.equal(res.dryRun, true);
    assert.ok(res.coverUrl && res.coverUrl.endsWith('_cover.jpg'));
    const coverOnDisk = path.join(getPublicClipsDir(), path.basename(res.coverUrl!));
    assert.ok(fs.existsSync(coverOnDisk));
    createdPublic.push(coverOnDisk);
    for (let i = 0; i < 3; i += 1) {
      const cand = path.join(getPublicClipsDir(), `ig_preflight_test_cand_${i}.jpg`);
      if (fs.existsSync(cand)) createdPublic.push(cand);
    }
    assert.ok(res.hashtags.length >= 5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of createdPublic) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});

test('generateInstagramPostCopy preserves acronyms, picks strongest quote, and uses topic CTA', () => {
  const copy = generateInstagramPostCopy({
    title: 'AI Engineering Reality',
    streamerName: 'TechEngineer',
    captions: [
      { id: '1', startSec: 0, endSec: 2, text: 'Welcome back everyone.' },
      { id: '2', startSec: 2, endSec: 5, text: 'Why do 90% of AI models fail in production?' },
    ],
  });
  assert.ok(copy.hookLine.includes('AI'), `Expected acronym AI preserved in hookLine: ${copy.hookLine}`);
  assert.ok(copy.caption.includes('AI models fail'), 'Expected strongest question quote selected');
  assert.ok(copy.caption.includes('Game-changer or overhyped?'), 'Expected AI/tech tailored CTA');
  assert.ok(copy.hashtags.length >= 8 && copy.hashtags.length <= 12, `Expected 8-12 hashtags, got ${copy.hashtags.length}`);
});

test('draftHookCardOptions + generatePlatformPostBundle strips dangling openers and caps YT title <= 100', () => {
  const bundle = generatePlatformPostBundle({
    title: 'Long, long time because of afraid to visit that',
    streamerName: 'SteveJobsArchive',
    captions: [
      { id: '1', startSec: 0, endSec: 4, text: 'Long, long time because of afraid to visit that.' },
      { id: '2', startSec: 4, endSec: 9, text: 'Everything around you was made up by people no smarter than you!' },
    ],
  });
  assert.ok(bundle.hookOptions.length >= 2, 'Expected multiple clickable Hook Card drafts');
  const quoteCard = bundle.hookOptions.find((h) => h.style === 'quote');
  assert.ok(quoteCard && !quoteCard.text.startsWith('LONG, LONG'), `Expected filler stripped, got: ${quoteCard?.text}`);
  assert.ok(bundle.youtubeShorts.title.length <= 100, `Expected YT title <= 100, got ${bundle.youtubeShorts.title.length}`);
  assert.ok(bundle.youtubeShorts.title.includes('#Shorts'), 'Expected #Shorts tag in YT title');
  assert.ok(bundle.facebookReels.title.length >= 4 && bundle.facebookReels.description.length > 20);
  const directOptions = draftHookCardOptions({ title: 'Test', captions: [{ id: '1', startSec: 0, endSec: 2, text: 'Stop waiting for permission to build.' }] });
  assert.ok(directOptions.length >= 2);
});
