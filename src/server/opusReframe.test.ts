import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG } from './mediaTools';
import { renderFormattedClip } from './opusEngine';
import {
  analyzeReframeAndHook,
  analyzeRgbGridFrames,
  buildColdOpenHookCues,
  buildDynamicCenterXExpr,
  pickColdOpenHookFromRms,
  pickSafeHookCardYPct,
  shiftWordCuesForColdOpen,
} from './opusReframe';
import { cleanAndParseLlmJson, sanitizeHookTitle, snapStartSecByTextAnchor } from './semanticJudge';
import { generateAssAndFfmpegBundle, generatePremiereXmlTimeline } from '../lib/mlEngine';
import type { ClipRecord } from '../types';

const execFileAsync = promisify(execFile);

function makeRgbFrame(paintFn: (x: number, y: number) => [number, number, number]): Uint8Array {
  const buf = new Uint8Array(160 * 90 * 3);
  for (let y = 0; y < 90; y++) {
    for (let x = 0; x < 160; x++) {
      const [r, g, b] = paintFn(x, y);
      const idx = (y * 160 + x) * 3;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
    }
  }
  return buf;
}

test('Dual-speaker layout detection: 2 horizontally separated speakers -> dual-speakers', () => {
  const frames = Array.from({ length: 6 }, () =>
    makeRgbFrame((x, y) => {
      const leftFace = x >= 22 && x <= 44 && y >= 22 && y <= 50;
      const rightFace = x >= 115 && x <= 138 && y >= 22 && y <= 50;
      return leftFace || rightFace ? [210, 150, 120] : [20, 22, 30];
    })
  );

  const res = analyzeRgbGridFrames(frames, 2, 3);
  assert.equal(res.plan.recommendedLayout, 'dual-speakers');
  assert.equal(res.plan.dualCrops?.length, 2);
});

test('Burned-in bottom subtitle guard detects white shifting text band in bottom 24%', () => {
  const frames = [0, 1, 2, 3].map((f) =>
    makeRgbFrame((x, y) => {
      const inBand = y >= 72 && y <= 84;
      const textOn = f % 2 === 0 ? x >= 35 && x <= 125 : x >= 50 && x <= 110;
      if (inBand && textOn && y % 2 === 0) return [245, 245, 245];
      return [25, 28, 35];
    })
  );

  const res = analyzeRgbGridFrames(frames, 2, 2);
  assert.equal(res.plan.hasBurnedSubtitles, true);
  assert.equal(res.plan.cropBottomRatio, 0.16);
});

test('Cold-open hook peak picker & caption timestamp shift', () => {
  const rms = Array.from({ length: 30 }, (_, i) => ({
    sec: i * 0.5,
    rmsDb: i >= 20 && i <= 23 ? -8.5 : -28.0, // Peak at t=10.0s..11.5s
  }));
  const hook = pickColdOpenHookFromRms(rms, 15.0);
  assert.equal(hook.enabled, true);
  assert.ok(hook.startSec >= 8.5 && hook.startSec <= 11.0, `Expected hook near 10s, got ${hook.startSec}`);

  const shifted = shiftWordCuesForColdOpen(
    [{ id: 'c1', startSec: 1.0, endSec: 2.5, text: 'Wait what' }],
    hook.durationSec
  );
  assert.equal(shifted[0].startSec, 3.0);
  assert.equal(shifted[0].endSec, 4.5);
});

test('Real FFmpeg render: dual-speakers + cold-open hook + burned-sub guard -> valid 1080x1920 MP4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-phase2-test-'));
  const srcMp4 = path.join(tmpDir, 'synthetic_src.mp4');
  let renderedPath: string | undefined;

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
        'testsrc=duration=12:size=1280x720:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=12',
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

    const analysis = await analyzeReframeAndHook(srcMp4);
    assert.ok(analysis.durationSec >= 11.5);
    assert.ok(buildDynamicCenterXExpr(analysis.plan.shotFocus).length > 0);

    const out = await renderFormattedClip({
      inputPath: srcMp4,
      slug: 'phase2_verify',
      aspectMode: '9:16-split',
      reframeMode: 'dual-speakers',
      reframePlan: {
        ...analysis.plan,
        hasBurnedSubtitles: true,
        cropBottomRatio: 0.14,
      },
      avoidBurnedSubtitles: true,
      coldOpenHook: {
        enabled: true,
        startSec: 7.0,
        durationSec: 2.0,
        label: 'WATCH THIS',
      },
      captionStyle: {
        x: 50,
        y: 50,
        width: 84,
        fontFamily: 'Anton',
        fontSize: 32,
        textColor: '#ffffff',
        highlightColor: '#f8db52',
        strokeColor: '#0f0f14',
        bgOpacity: 0.65,
        karaokeMode: 'word-pop',
        showCreditWatermark: false,
      },
      videoFilter: {
        preset: 'broadcast',
        brightness: 1.0,
        contrast: 1.05,
        saturate: 1.05,
        vignette: 0.05,
        playbackSpeed: 1,
      },
      cues: [{ id: 'w1', startSec: 1.0, endSec: 3.0, text: 'Unbelievable finish right here' }],
      burnCaptions: true,
    });

    renderedPath = out.outputPath;
    assert.equal(out.ok, true, out.error || 'Expected renderFormattedClip to succeed');
    assert.equal(out.width, 1080);
    assert.equal(out.height, 1920);
    // 12s body + 2s cold-open hook = ~14s
    assert.ok(out.durationSec >= 13.5, `Expected ~14s with cold-open hook, got ${out.durationSec}s`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (renderedPath && fs.existsSync(renderedPath)) {
      fs.unlinkSync(renderedPath);
    }
  }
});

test('buildColdOpenHookCues rebases teaser cues to [0..hookDur] cleanly', () => {
  const cues = [
    { id: 'c1', startSec: 1.0, endSec: 2.5, text: 'Intro line' },
    {
      id: 'c2',
      startSec: 7.2,
      endSec: 9.0,
      text: 'This is the viral payoff',
      words: [
        { text: 'This', startSec: 7.2, endSec: 7.5 },
        { text: 'is', startSec: 7.5, endSec: 7.7 },
        { text: 'viral', startSec: 7.8, endSec: 8.8 },
      ],
    },
  ];
  const hookCues = buildColdOpenHookCues(cues, 7.0, 2.2);
  assert.equal(hookCues.length, 1);
  assert.ok(hookCues[0].startSec >= 0 && hookCues[0].startSec <= 0.3);
  assert.ok(hookCues[0].endSec <= 2.2);
  assert.equal(hookCues[0].words?.length, 3);
  const bodyCues = shiftWordCuesForColdOpen(cues, 2.2);
  assert.equal(bodyCues[0].startSec, 3.2);
});

test('pickSafeHookCardYPct avoids upper forehead boxes and split-seam caption band', () => {
  // Upper-frame face at y=0.08..0.38 should push Hook Card clear below face & above captions
  const ySingle = pickSafeHookCardYPct({ isSplitLayout: false, faceY: 0.08, faceH: 0.30 });
  assert.ok(ySingle >= 42 && ySingle <= 63, `Expected Hook Card placed safely below upper face (42..63), got ${ySingle}`);
  // Corner/bottom facecam leaves top banner clear at ~14
  const yCorner = pickSafeHookCardYPct({ isSplitLayout: true, faceY: 0.65, faceH: 0.25 });
  assert.ok(yCorner <= 22, `Expected top Hook Card near ~14 when facecam is bottom-corner, got ${yCorner}`);
});

test('SupoClip + ViralCutter LLM salvage, numeric symbol hook sanitizer, and text-anchor snap', () => {
  const withThink = `<think>reasoning about clips...</think>\n\`\`\`json\n{"results":[{"id":"c1","keep":true,"hookScore":22}]}\n\`\`\``;
  const parsedClean = cleanAndParseLlmJson(withThink);
  assert.ok(parsedClean && Array.isArray(parsedClean.results));
  assert.equal((parsedClean.results[0] as { id: string }).id, 'c1');

  const truncated = `{"results":[{"id":"c1","keep":true,"hookScore":23},{"id":"c2","keep":false`;
  const salvaged = cleanAndParseLlmJson(truncated);
  assert.ok(salvaged && Array.isArray(salvaged.results));
  assert.equal(salvaged.results.length, 1);
  assert.equal((salvaged.results[0] as { id: string }).id, 'c1');

  assert.equal(
    sanitizeHookTitle('Lost 98 in 5 seconds', 'I literally lost 98% of my stack right there!'),
    'Lost 98% in 5 seconds'
  );
  assert.equal(
    sanitizeHookTitle('Made 50000 live', 'Wait he just donated ₹50000 live!'),
    'Made ₹50000 live'
  );

  const snapped = snapStartSecByTextAnchor(
    [
      { startSec: 12.0, endSec: 13.5, text: 'Wait wait wait check the bomb' },
      { startSec: 15.2, endSec: 17.0, text: 'He aced the whole lobby' },
    ],
    'He aced the whole',
    11.8
  );
  assert.equal(snapped, 15.2);
});

test('SmoothDamp pan trajectory dampens jitter & keyframe count stays compact', () => {
  const frames: Uint8Array[] = [];
  for (let i = 0; i < 12; i++) {
    const speakerLeft = i >= 6;
    const jitterX = (i % 2 === 0 ? 1 : -1) * 2;
    const cx = (speakerLeft ? 34 : 122) + jitterX;
    frames.push(
      makeRgbFrame((x, y) => {
        if (Math.abs(x - cx) < 12 && y > 20 && y < 64) return i % 2 === 0 ? [240, 210, 180] : [220, 190, 160];
        return [18, 22, 30];
      })
    );
  }
  const res = analyzeRgbGridFrames(frames, 1.0, 2);
  const traj = res.plan.panTrajectory ?? [];
  assert.ok(traj.length >= 2, `Expected >=2 panTrajectory keyframes, got ${traj.length}`);
  assert.ok(traj.length <= 12, 'Keyframe decimation should keep trajectory compact');
  // Trajectory should transition smoothly from right (>0.6) toward left (<0.45)
  const firstCx = traj[0].centerX;
  const lastCx = traj[traj.length - 1].centerX;
  assert.ok(firstCx > 0.6 && lastCx < 0.45, `Expected transition right->left, got ${firstCx} -> ${lastCx}`);
});

test('Premiere Pro XML (<xmeml version="4">) and SupoClip/ViralCutter ASS split-seam tags', () => {
  const mockClip = {
    tenant_id: 't1',
    id: 'clip_nle_test',
    streamerId: 's1',
    streamerName: 'ScoutOP',
    platform: 'youtube',
    eventId: null,
    title: 'Insane 1v4 Clutch <Miramar>',
    createdAt: 1,
    expiresAt: null,
    durationSec: 45,
    width: 1920,
    height: 1080,
    thumbnailUrl: '',
    hasRealVideoBlob: false,
    viralityProb: 0.9,
    viralityScore99: 90,
    uncertaintyScore: 0.1,
    pillarScores: { hook: 90, hype: 88, action: 92, trend: 84 },
    groupScores: { chat: 80, audio: 90, speech: 85, facecam: 70, gameplay: 92, platform: 75, crossStreamer: 60, context: 80 },
    topTriggerReasons: [],
    featureVector: {} as ClipRecord['featureVector'],
    brandTemplateId: 'default',
    aspectMode: '9:16-split',
    facecamRoi: { x: 0.03, y: 0.62, w: 0.28, h: 0.32 },
    captions: [{ id: 'c1', startSec: 1.0, endSec: 2.5, text: 'WAIT WHAT?!', highlight: true }],
    captionStyle: {
      x: 50,
      y: 78,
      width: 85,
      fontFamily: 'Anton',
      fontSize: 30,
      textColor: '#ffffff',
      highlightColor: '#ffef42',
      strokeColor: '#000000',
      bgOpacity: 0.4,
      karaokeMode: 'word-pop',
      showCreditWatermark: false,
    },
    videoFilter: { preset: 'vivid', brightness: 1, contrast: 1, saturate: 1, vignette: 0, playbackSpeed: 1 },
    trimStart: 5,
    trimEnd: 25,
    label: 'unreviewed',
    isBookmarked: false,
    postPublishMetrics: { views: 0, likes: 0, shares: 0 },
    permissionStatus: 'public_rnd',
    creditAttribution: '@ScoutOP',
  } as ClipRecord;

  const premiereXml = generatePremiereXmlTimeline(mockClip);
  assert.ok(premiereXml.includes('<xmeml version="4">'));
  assert.ok(premiereXml.includes('<width>1080</width>'));
  assert.ok(premiereXml.includes('<height>1920</height>'));
  assert.ok(premiereXml.includes('<duration>1200</duration>')); // 20s * 60fps

  const assBundle = generateAssAndFfmpegBundle(mockClip, false);
  assert.ok(assBundle.includes('{\\an5\\pos(540,960)}'));
  assert.ok(assBundle.includes('{\\fscx92\\t(0,140,\\fscx100)}'));
});
