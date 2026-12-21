import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_VLM_MAX_SIZE, fingerprintSourceFile } from './opusPerception';

test('fingerprintSourceFile caches unchanged files lazily and detects modifications', () => {
  const tmpFile = path.join(os.tmpdir(), `kiwa_fp_${Date.now().toString(36)}.txt`);
  fs.writeFileSync(tmpFile, 'hello kiwa');
  try {
    const first = fingerprintSourceFile(tmpFile);
    assert.ok(first);
    assert.equal(first.changed, false);
    assert.equal(first.sha256.length, 64);

    const second = fingerprintSourceFile(tmpFile, first);
    assert.ok(second);
    assert.equal(second.changed, false);
    assert.equal(second.sha256, first.sha256);

    fs.writeFileSync(tmpFile, 'hello kiwa updated!');
    const third = fingerprintSourceFile(tmpFile, first);
    assert.ok(third);
    assert.equal(third.changed, true);
    assert.notEqual(third.sha256, first.sha256);
    assert.equal(DEFAULT_VLM_MAX_SIZE, 960);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
});
