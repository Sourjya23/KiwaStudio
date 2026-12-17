import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG, PYTHON3, getPublicClipsDir } from './mediaTools';
import { probeMedia } from './opusPerception';
import {
  buildDeliveryKitZip,
  formatTemplateFilename,
  moveFileToOsTrash,
  renderChatOverlayVideo,
  sanitizeOsFilename,
} from './opusWorkflows';

const execFileAsync = promisify(execFile);

test('sanitizeOsFilename & formatTemplateFilename safely sanitize colon/slash/invalid chars', () => {
  const safe = sanitizeOsFilename('Wait 01:23 / "Insane"?*');
  assert.ok(!/[*":<>?|/\\]/.test(safe), `Unsafe chars remained in "${safe}"`);
  assert.ok(safe.includes('01_23'), 'Time colon should become underscore');

  const formatted = formatTemplateFilename('{channel}_{date}_{title}_{score}', {
    channel: 'Kai Cenat',
    date: '2026-11-27',
    title: '02:14 Clutch / Win?',
    score: 94,
  });
  assert.ok(formatted.startsWith('KaiCenat_2026-11-27_'));
  assert.ok(formatted.endsWith('_94'));
});

test('moveFileToOsTrash moves local file recoverably without permanent unlink failure', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-trash-test-'));
  const file = path.join(tmpDir, 'dummy_clip.mp4');
  fs.writeFileSync(file, 'dummy-mp4-bytes');
  let trashedPath: string | undefined;

  try {
    const res = await moveFileToOsTrash(file);
    assert.equal(res.ok, true);
    trashedPath = res.trashedPath;
    assert.equal(fs.existsSync(file), false, 'Original file should be moved');
    assert.ok(trashedPath && fs.existsSync(trashedPath), 'Trashed file should exist in trash');
  } finally {
    if (trashedPath && fs.existsSync(trashedPath)) fs.unlinkSync(trashedPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Real Chat Overlay + Alpha Mask & Delivery Kit ZIP end-to-end verification', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-kit-e2e-'));
  const srcMp4 = path.join(tmpDir, 'clip_src.mp4');
  const createdFiles: string[] = [];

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
        'testsrc=duration=4:size=360x640:rate=15',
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

    const chatOv = await renderChatOverlayVideo({
      slug: 'phase4_chat_test',
      durationSec: 4,
      width: 320,
      height: 480,
      fps: 10,
      messages: [
        { tSec: 0.2, user: 'alex', text: 'NO WAY' },
        { tSec: 1.5, user: 'viewer2', text: 'KEKW CLUTCH' },
      ],
    });

    assert.equal(chatOv.ok, true, chatOv.error || 'Chat overlay should succeed');
    assert.ok(chatOv.colorVideoPath && fs.existsSync(chatOv.colorVideoPath));
    assert.ok(chatOv.alphaMaskPath && fs.existsSync(chatOv.alphaMaskPath));
    createdFiles.push(chatOv.colorVideoPath!, chatOv.alphaMaskPath!);

    const alphaProbe = await probeMedia(chatOv.alphaMaskPath!);
    assert.equal(alphaProbe.width, 320);
    assert.equal(alphaProbe.height, 480);

    const kit = await buildDeliveryKitZip({
      sourceVideoPath: srcMp4,
      formattedBaseName: 'Streamer_2026-11-27_Clutch_95',
      srtContent: '1\n00:00:00,200 --> 00:00:02,500\nNO WAY CLUTCH\n',
      postCopyText: 'Unbelievable finish!',
      creditAttribution: 'Credit: Streamer',
      alphaOverlayPath: chatOv.alphaMaskPath,
    });

    assert.equal(kit.ok, true, kit.error || 'Delivery kit zip should succeed');
    assert.equal(kit.filesIncluded.length, 4);
    const pubZip = path.join(getPublicClipsDir(), path.basename(kit.zipUrl!));
    assert.ok(fs.existsSync(pubZip));
    createdFiles.push(pubZip);

    // Inspect ZIP entries cleanly via Python zipfile
    const { stdout } = await execFileAsync(PYTHON3, [
      '-c',
      'import json, sys, zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))',
      pubZip,
    ]);
    const entries = JSON.parse(stdout.trim()) as string[];
    assert.ok(entries.some((e) => e.endsWith('.mp4') && !e.includes('alpha')));
    assert.ok(entries.some((e) => e.endsWith('.srt')));
    assert.ok(entries.some((e) => e.endsWith('_post_copy.txt')));
    assert.ok(entries.some((e) => e.endsWith('_chat_alpha_mask.mp4')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  }
});
