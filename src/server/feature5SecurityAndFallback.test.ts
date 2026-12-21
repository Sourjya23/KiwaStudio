import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import { isLoopbackRequest, resolveSafeLocalPath } from './localSecurityGuard';
import { buildFallbackClipsFromTranscript } from './localFallbackSlicer';

function mockReq(headers: Record<string, string>, remoteAddress = '127.0.0.1'): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress } as IncomingMessage['socket'],
  } as IncomingMessage;
}

test('isLoopbackRequest allows localhost and blocks DNS rebinding / proxy / null origin', () => {
  assert.equal(isLoopbackRequest(mockReq({ host: '127.0.0.1:3007', origin: 'http://127.0.0.1:3007' })).ok, true);
  assert.equal(isLoopbackRequest(mockReq({ host: 'evil.com' })).ok, false);
  assert.equal(isLoopbackRequest(mockReq({ host: '127.0.0.1:3007', origin: 'null' })).ok, false);
  assert.equal(isLoopbackRequest(mockReq({ host: '127.0.0.1:3007', 'x-forwarded-for': '8.8.8.8' })).ok, false);
  assert.equal(isLoopbackRequest(mockReq({ host: '127.0.0.1:3007', 'sec-fetch-site': 'cross-site' })).ok, false);
});

test('resolveSafeLocalPath blocks traversal and double-encoded paths', () => {
  const root = os.tmpdir();
  assert.ok(resolveSafeLocalPath(root, 'clip.mp4'));
  assert.equal(resolveSafeLocalPath(root, '../etc/passwd'), null);
  assert.equal(resolveSafeLocalPath(root, '%2e%2e/secret.txt'), null);
});

test('buildFallbackClipsFromTranscript recovers scored clips at speech pauses', () => {
  const segs = [
    { startSec: 0.2, endSec: 8.5, text: 'Wait why do 90% of creators miss this opening hook?' },
    { startSec: 8.7, endSec: 18.0, text: 'Because they leave dead air at the start of the video.' },
    { startSec: 20.0, endSec: 30.5, text: 'Here is how to fix it in 3 seconds flat.' },
    { startSec: 30.8, endSec: 42.0, text: 'Cut on the first breath and watch retention jump!' },
  ];
  const clips = buildFallbackClipsFromTranscript(segs, { targetDurationSec: 18, maxClips: 4, totalDurationSec: 45 });
  assert.ok(clips.length >= 2);
  assert.ok(clips[0].viralScore99 >= 62 && clips[0].viralScore99 <= 88);
});
