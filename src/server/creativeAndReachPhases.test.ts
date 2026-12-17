import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectTextLanguage,
  romanizeCuesIfRequested,
  transliterateBengaliToBanglish,
  transliterateDevanagariToHinglish,
} from '../lib/multiLangCaptions';
import { buildDailyReachPlaybook, classifyNicheFromTranscript } from './dailyReachStrategist';
import { prepareContextHookAndCaptions } from './autoHookCaptioner';
import { synthesizeNarrativePostCaption } from './narrativeCaptionWriter';
import {
  getStructuredDbStats,
  loadStructuredWorkspaceState,
  syncWorkspaceToStructuredDb,
} from './structuredDb';
import { FFMPEG, execFileAsync } from './mediaTools';
import { autoExtractStreamKeywords } from './momentFusion';
import { buildVideoGradeFilter, getDimensionsForAspect, renderFormattedClip } from './opusEngine';

test('Phase 1: Multi-language script detection & Devanagari/Bengali transliteration', () => {
  assert.equal(detectTextLanguage('भाई ये क्या हो गया'), 'hi');
  assert.equal(detectTextLanguage('ভাই এটা কী হলো আজকে'), 'bn');
  assert.equal(detectTextLanguage('வணக்கம் நண்பா'), 'ta');
  assert.equal(detectTextLanguage('Wait no way!'), 'en');

  const hinglish = transliterateDevanagariToHinglish('नमस्ते भाई');
  assert.ok(!/[\u0900-\u097F]/.test(hinglish), `Expected pure Latin output, got "${hinglish}"`);
  assert.ok(hinglish.toLowerCase().includes('namast'), `Expected phonetic Hinglish, got "${hinglish}"`);

  const banglish = transliterateBengaliToBanglish('কেমন আছো');
  assert.ok(!/[\u0980-\u09FF]/.test(banglish), `Expected pure Latin output, got "${banglish}"`);
  assert.ok(banglish.toLowerCase().includes('kemon'), `Expected phonetic Banglish, got "${banglish}"`);

  const cues = romanizeCuesIfRequested(
    [
      {
        id: 'c1',
        startSec: 0,
        endSec: 2,
        text: 'भाई कमाल कर दिया',
        words: [{ text: 'भाई', startSec: 0.1, endSec: 0.6 }],
      },
    ],
    'romanized'
  );
  assert.ok(!/[\u0900-\u097F]/.test(cues[0].text));
  assert.ok(!/[\u0900-\u097F]/.test(cues[0].words![0].text));
});

test('Phase 2: New Frame dimensions & FFmpeg color-grade filter presets', () => {
  assert.deepEqual(getDimensionsForAspect('4:5'), { width: 1080, height: 1350 });
  assert.deepEqual(getDimensionsForAspect('3:4'), { width: 1080, height: 1440 });
  assert.deepEqual(getDimensionsForAspect('9:16-pip'), { width: 1080, height: 1920 });
  assert.deepEqual(getDimensionsForAspect('9:16-podcast-3'), { width: 1080, height: 1920 });
  assert.deepEqual(getDimensionsForAspect('9:16-blur-card'), { width: 1080, height: 1920 });

  const warm = buildVideoGradeFilter({ preset: 'warm-film', brightness: 1.02, contrast: 1.1, saturate: 1.1, vignette: 0.2, playbackSpeed: 1 });
  const teal = buildVideoGradeFilter({ preset: 'teal-orange', brightness: 1, contrast: 1.2, saturate: 1.2, vignette: 0.2, playbackSpeed: 1 });
  assert.ok(warm.includes('colorbalance='), 'Expected warm-film colorbalance expression');
  assert.ok(teal.includes('colorbalance=') && warm !== teal, 'Expected distinct teal-orange LUT curve');
});

test('Phase 2 & 3 Real FFmpeg + Pillow Render: 9:16-blur-card + warm-film + hormozi-bounce', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-p23-'));
  const srcMp4 = path.join(tmpDir, 'src_wide.mp4');
  let outPath: string | undefined;
  try {
    await execFileAsync(
      FFMPEG,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=2.5',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=2.5',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        srcMp4,
      ],
      { timeout: 20_000 }
    );

    const res = await renderFormattedClip({
      inputPath: srcMp4,
      slug: 'phase23_blur_hormozi',
      aspectMode: '9:16-blur-card',
      videoFilter: {
        preset: 'warm-film',
        brightness: 1.02,
        contrast: 1.12,
        saturate: 1.1,
        vignette: 0.15,
        playbackSpeed: 1.0,
      },
      captionStyle: {
        x: 50,
        y: 74,
        width: 80,
        fontFamily: 'Archivo Black',
        fontSize: 34,
        textColor: '#ffffff',
        highlightColor: '#f8db52',
        strokeColor: '#0f0f14',
        bgOpacity: 0,
        karaokeMode: 'hormozi-bounce',
        showCreditWatermark: false,
      },
      cues: [
        {
          id: 'c1',
          startSec: 0.2,
          endSec: 2.1,
          text: 'Stop making this mistake!',
          words: [
            { text: 'Stop', startSec: 0.2, endSec: 0.6 },
            { text: 'making', startSec: 0.6, endSec: 1.1 },
            { text: 'this', startSec: 1.1, endSec: 1.5 },
            { text: 'mistake!', startSec: 1.5, endSec: 2.1 },
          ],
        },
      ],
      burnCaptions: true,
    });

    outPath = res.outputPath;
    assert.equal(res.ok, true, `Expected render ok=true, got error: ${res.error}`);
    assert.equal(res.width, 1080);
    assert.equal(res.height, 1920);
    assert.ok((res.fileSizeBytes || 0) > 15_000, 'Expected valid MP4 output size');
  } finally {
    if (outPath && fs.existsSync(outPath)) {
      try { fs.unlinkSync(outPath); } catch {}
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4: Daily Reach Strategist classifies niche & builds actionable upload playbook', async () => {
  assert.equal(
    classifyNicheFromTranscript('Insane Valorant clutch', 'We won the final rank match on 1 hp').niche,
    'gaming'
  );
  assert.equal(
    classifyNicheFromTranscript('Local AI model test', 'Running our new LLM coding agent locally on GPU').niche,
    'ai-tech'
  );

  const pb = await buildDailyReachPlaybook({
    clipId: 'clip_ai_1',
    clipTitle: 'How our local AI automation runs 10x faster',
    transcriptText: 'Most developers overpay for cloud APIs when a local LLM model and coding workflow solves it fast.',
    streamerName: 'KiwaDev',
    regionId: 'ist',
    enableLiveFetch: false,
  });

  assert.equal(pb.detectedNiche, 'ai-tech');
  assert.equal(pb.recommendedCaptionStyle, 'typewriter-mono');
  assert.equal(pb.recommendedAspect, '9:16-blur-card');
  assert.ok(pb.recommendedHashtags.some((h) => h.includes('ai')));
  assert.ok(pb.bestUploadWindow.includes('IST'));
  assert.ok(pb.uploadPlaybookSteps.length >= 4);
  assert.ok(pb.targetExportSpec.includes('1080×1920'));
});

test('Pre-Edit Context Auto-Hook & Captioner: synthesizes story title & style cleanly without intrusive video banner', async () => {
  const out = await prepareContextHookAndCaptions({
    clipId: 'clip_pre_1',
    title: 'Clip 4',
    viralScore99: 89,
    durationSec: 28,
    captions: [
      { id: 's1', startSec: 0.4, endSec: 2.2, text: 'Stop wasting money on expensive cloud GPUs!' },
      { id: 's2', startSec: 2.3, endSec: 4.5, text: 'This local AI model runs 10x faster right on your laptop.' },
    ],
  });

  assert.equal(out.recommendedKaraokeMode, 'typewriter-mono');
  assert.ok(out.hookBannerText.length >= 10, `Expected non-empty context hook, got ${out.hookBannerText}`);
  assert.ok(out.suggestedTitle.length >= 10, `Expected story title synthesized, got ${out.suggestedTitle}`);
  assert.equal(out.captions.length, 2, 'Expected clean spoken cues without intrusive popup banner cue');
  assert.ok(out.narrativePostCaption?.headlineCaption, 'Expected narrative post caption attached');
});

test('Normalized SQLite Persistence: relational tables + FK cascade round-trip clips & captions', () => {
  const sampleClipId = `clip_sql_${Date.now()}`;
  const res = syncWorkspaceToStructuredDb({
    streamers: [],
    templates: [],
    posts: [],
    clips: [
      {
        tenant_id: 'tenant_test',
        id: sampleClipId,
        streamerId: 'str_sql_1',
        streamerName: 'SqlTester',
        platform: 'youtube',
        eventId: null,
        title: 'Normalized SQL Clip',
        createdAt: Date.now(),
        expiresAt: null,
        durationSec: 25,
        width: 1080,
        height: 1920,
        fps: 60,
        thumbnailUrl: '',
        hasRealVideoBlob: false,
        viralityProb: 0.91,
        viralityScore99: 91,
        uncertaintyScore: 0.1,
        pillarScores: { hook: 90, hype: 88, action: 85, trend: 92 },
        groupScores: {
          chat: 0.8, audio: 0.9, speech: 0.85, facecam: 0.7,
          gameplay: 0.6, platform: 0.5, crossStreamer: 0.4, context: 0.8,
        },
        topTriggerReasons: [],
        featureVector: {} as never,
        brandTemplateId: 'tpl_punchy_shorts',
        aspectMode: '9:16-split',
        facecamRoi: { x: 0.03, y: 0.62, w: 0.25, h: 0.32 },
        captions: [
          { id: 'hook_auto_1', startSec: 0, endSec: 2.5, text: 'WAIT FOR THIS', highlight: true },
          { id: 'cue_1', startSec: 0.5, endSec: 3.0, text: 'Normalized SQL works cleanly!', highlight: false },
        ],
        captionStyle: {
          x: 50, y: 54, width: 84, fontFamily: 'Archivo Black', fontSize: 30,
          textColor: '#ffffff', highlightColor: '#f8db52', strokeColor: '#0f0f14',
          bgOpacity: 0.6, karaokeMode: 'hormozi-bounce', showCreditWatermark: false,
        },
        videoFilter: { preset: 'warm-film', brightness: 1, contrast: 1.1, saturate: 1.1, vignette: 0.2, playbackSpeed: 1 },
        trimStart: 0,
        trimEnd: 25,
        label: 'good',
        isBookmarked: true,
        postPublishMetrics: { views: 0, likes: 0, shares: 0 },
        permissionStatus: 'public_rnd',
        creditAttribution: 'Source: SqlTester',
      },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.counts.clips, 1);
  assert.equal(res.counts.captions, 2);

  const loaded = loadStructuredWorkspaceState();
  assert.equal(loaded.clips[0].id, sampleClipId);
  assert.equal(loaded.clips[0].captions.length, 2);
  assert.equal(loaded.clips[0].captions[0].id, 'hook_auto_1');
  const stats = getStructuredDbStats();
  assert.equal(stats.engine, 'sqlite_relational');
});

test('Issue 4 Narrative Post-Caption Writer: synthesizes full-clip NBA buzzer-beater story caption', async () => {
  const res = await synthesizeNarrativePostCaption({
    clipTitle: 'NBA Finals Highlight',
    streamerName: 'StreamerX',
    enableLlm: false,
    captions: [
      { id: 'c1', startSec: 0.2, endSec: 3.1, text: 'Final 4th quarter of the NBA finals right here, everyone is standing!' },
      { id: 'c2', startSec: 3.2, endSec: 6.4, text: 'Player named G takes the final buzzer beater shot for UTAH as the crowd erupts!' },
      { id: 'c3', startSec: 6.5, endSec: 9.8, text: 'Oh my god it goes in! They actually won it all to become champions!' },
    ],
  });

  assert.equal(res.headlineCaption, 'G hits the Dagger to win it all for UTAH');
  assert.equal(res.tone, 'euphoric-climax');
  assert.ok(res.hashtags.includes('#UTAH'));
  assert.ok(res.socialCaption.includes('G hits the Dagger to win it all for UTAH'));
});

test('Auto-Extract Keywords: extracts salient transcript topic keywords when manual keywords omitted', () => {
  const kw = autoExtractStreamKeywords([
    { startSec: 0, endSec: 4, text: 'Welcome back to the Valorant championship finals!' },
    { startSec: 5, endSec: 9, text: 'TenZ locks Jett on Ascent for the championship!' },
    { startSec: 10, endSec: 14, text: 'No way! That Valorant clutch on Ascent just won the championship!' },
    { startSec: 15, endSec: 19, text: 'Wait look at that Valorant replay again!' },
  ], 5);

  assert.ok(kw.includes('valorant'));
  assert.ok(kw.includes('championship'));
  assert.ok(kw.includes('ascent'));
});
