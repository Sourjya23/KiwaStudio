import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchTemplatesV2,
  resolveCaptionOwner,
} from './captionTemplates';

describe('captionTemplates (Phase 2)', () => {
  it('picks podcast_dark first for two-speaker podcast clips', () => {
    const res = matchTemplatesV2({
      aspect: '9:16',
      format: 'podcast_duo',
      energy: 'moderate',
      language: 'en',
      platform: 'shorts',
      hasFace: true,
      hasSubtitles: true,
    });
    assert.equal(res[0].template.id, 'podcast_dark');
  });

  it('picks replay_pulse first for punchy gaming/sports clips without facecam', () => {
    const res = matchTemplatesV2({
      aspect: '9:16',
      format: 'gaming',
      energy: 'punchy',
      language: 'en',
      platform: 'tiktok',
      hasFace: false,
      hasSubtitles: true,
    });
    assert.equal(res[0].template.id, 'replay_pulse');
  });

  it('picks highlight_note first for talking-head clips with heavy subtitles', () => {
    const res = matchTemplatesV2({
      aspect: '9:16',
      format: 'talking_head',
      energy: 'moderate',
      language: 'hi',
      platform: 'reels',
      hasFace: true,
      hasSubtitles: true,
    });
    assert.equal(res[0].template.id, 'highlight_note');
  });

  it('enforces single caption owner to prevent double-burning', () => {
    assert.equal(resolveCaptionOwner({ hasSubtitles: false }), 'none');
    assert.equal(resolveCaptionOwner({ hasSubtitles: true, useHtmlOverlay: false }), 'ffmpeg_burn');
    assert.equal(resolveCaptionOwner({ hasSubtitles: true, useHtmlOverlay: true }), 'html_template');
  });
});
