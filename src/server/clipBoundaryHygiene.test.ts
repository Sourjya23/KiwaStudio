import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyBoundaryHygiene, overlapContainmentRatio } from './clipBoundaryHygiene';
import type { TimedSegment } from '../lib/opusCaptions';

const seg = (startSec: number, endSec: number, text: string): TimedSegment => ({
  startSec,
  endSec,
  text,
});

describe('clipBoundaryHygiene (Phase 1)', () => {
  it('absorbs leading causal cold-open connector when tightly attached', () => {
    const segs = [
      seg(10, 14, 'We lost half our servers overnight.'),
      seg(14.5, 19, "That's why we rebuilt everything in Rust."),
      seg(19.2, 30, 'And latency dropped by ninety percent immediately.'),
    ];
    const res = applyBoundaryHygiene(segs, 14.5, 30, 60);
    assert.equal(res.absorbedColdOpen, true);
    assert.equal(res.startSec, 10);
  });

  it('trims trailing bare dangling stub when >= 58% remains', () => {
    const segs = [
      seg(0, 10, 'Here is the exact rule for building fast products.'),
      seg(10.2, 22, 'Ship every single Friday without excuses.'),
      seg(22.4, 23.5, 'So...'),
    ];
    const res = applyBoundaryHygiene(segs, 0, 23.5, 60);
    assert.equal(res.trimmedTailReason, 'bare_stub');
    assert.equal(res.endSec, 22);
  });

  it('trims trailing unanswered next-topic question', () => {
    const segs = [
      seg(0, 15, 'Consistency beats talent every single year.'),
      seg(15.2, 28, 'That is how we grew to a million users.'),
      seg(28.5, 31, 'What about your next startup idea?'),
      seg(31.2, 34, 'Well, we are still thinking.'),
    ];
    const res = applyBoundaryHygiene(segs, 0, 34, 60);
    assert.equal(res.trimmedTailReason, 'trailing_question');
    assert.equal(res.endSec, 28);
  });

  it('detects containment overlap even when IoU would be low', () => {
    // Short 10s clip fully inside a 40s clip -> IoU = 0.25, containment = 1.0
    assert.equal(overlapContainmentRatio(15, 25, 0, 40), 1);
    assert.equal(overlapContainmentRatio(0, 10, 20, 30), 0);
  });
});
