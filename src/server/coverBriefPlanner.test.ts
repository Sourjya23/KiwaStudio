import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCoverRecipe,
  isFaceFlippedByNoseOffset,
  pickSceneAdaptivePalette,
  planCoverBrief,
  splitHeadlineLines,
} from './coverBriefPlanner';

describe('coverBriefPlanner (Phase 3)', () => {
  it('classifies multi-word English headlines as bold_statement and questions as tech_question', () => {
    assert.equal(classifyCoverRecipe('I LOVE COMPETITION'), 'bold_statement');
    assert.equal(classifyCoverRecipe('Is AI replacing editors?'), 'tech_question');
  });

  it('splits headlines verbatim into 2 balanced lines', () => {
    assert.deepEqual(splitHeadlineLines('I LOVE COMPETITION'), ['I LOVE', 'COMPETITION']);
  });

  it('adapts accent color to warm vs cool backgrounds', () => {
    assert.equal(pickSceneAdaptivePalette('bold_statement', { r: 10, g: 10, b: 40 }).accentColor, '#FFD694');
    assert.equal(pickSceneAdaptivePalette('bold_statement', { r: 40, g: 20, b: 10 }).accentColor, '#FFD54C');
    assert.equal(pickSceneAdaptivePalette('tech_question', { r: 60, g: 20, b: 20 }).accentColor, '#A7F0E0');
  });

  it('clamps portrait cover headline safely below the speaker chin', () => {
    const brief = planCoverBrief({
      headline: 'I LOVE COMPETITION',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      faceBox: { x: 240, y: 300, w: 600, h: 900 }, // chin at y=1200
    });
    assert.equal(brief.textZone, 'bottom');
    assert.equal(brief.safeBox.chinClearancePx, Math.round(1920 * 0.91 - 1200));
    assert.ok(brief.safeBox.maxHeight <= brief.safeBox.chinClearancePx!);
  });

  it('vetoes flipped faces using nose-offset sign reversal', () => {
    assert.equal(isFaceFlippedByNoseOffset(-0.25, 0.30), true);
    assert.equal(isFaceFlippedByNoseOffset(0.10, 0.22), false);
  });
});
