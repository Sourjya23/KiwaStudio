/**
 * Dynamic Per-Shot Speaker Tracking, Multi-Speaker Layout Detection,
 * Burned-Subtitle Guard, and Cold-Open Hook Finder
 * (MIT-inspired: OpenShorts `split_layout.py`, `panel_layout.py`, `active_speaker.py`,
 * `reframe_v2.py`, `burned_subtitles.py`, and `guleriaakshit/clipper` `hotspot.py`).
 *
 * Uses pure Node Buffer math over compact 160x90 rgb24 FFmpeg frames so it runs
 * deterministically at ~50–90ms per clip with zero native Python/OpenCV fragility.
 */

import type {
  ColdOpenHookConfig,
  FacecamRoi,
  NormalizedCropBox,
  ReframeLayoutMode,
  ReframePlan,
  ShotFocusSegment,
} from '../types';
import { FFMPEG, runRawBinary } from './mediaTools';
import { analyzeAudioSignals, detectScenes, probeMedia, type SceneSegment } from './opusPerception';
import { detectFacesCnn, detectSceneTextBandsCnn } from './visionCnn';

const W = 160;
const H = 90;
const FRAME_BYTES = W * H * 3;

export interface SampledRgbAnalysis {
  durationSec: number;
  sampleFps: number;
  plan: ReframePlan;
  facecamRoi: FacecamRoi;
  coldOpenHook: ColdOpenHookConfig;
}

function isSkinRgb(r: number, g: number, b: number): boolean {
  return (
    r > 95 &&
    g > 40 &&
    b > 20 &&
    Math.max(r, g, b) - Math.min(r, g, b) > 15 &&
    Math.abs(r - g) > 15 &&
    r > g &&
    r > b
  );
}

/**
 * Pure deterministic multi-frame RGB analyzer (unit-testable without FFmpeg).
 * Computes horizontal speaker columns, corner facecam confidence, mouth/head motion,
 * smoothed pan trajectory, and burned-in bottom subtitle probability.
 */
export function analyzeRgbGridFrames(
  frames: Uint8Array[],
  sampleFps: number,
  durationSec: number,
  scenes?: SceneSegment[]
): { plan: ReframePlan; facecamRoi: FacecamRoi } {
  const count = frames.length;
  if (count === 0) {
    return {
      plan: {
        recommendedLayout: 'track-speaker',
        hasBurnedSubtitles: false,
        cropBottomRatio: 0,
      },
      facecamRoi: { x: 0.03, y: 0.62, w: 0.28, h: 0.32 },
    };
  }

  const cols = 10; // 10 horizontal bands (each 16px = 10% width)
  const colWidth = W / cols;
  const colSkinSeries: number[][] = Array.from({ length: count }, () => new Array(cols).fill(0));
  const colMotionSeries: number[][] = Array.from({ length: count }, () => new Array(cols).fill(0));

  const corners: Array<{ id: string; box: NormalizedCropBox; scoreSum: number }> = [
    { id: 'bl', box: { x: 0.02, y: 0.6, w: 0.28, h: 0.35 }, scoreSum: 0 },
    { id: 'br', box: { x: 0.7, y: 0.6, w: 0.28, h: 0.35 }, scoreSum: 0 },
    { id: 'tl', box: { x: 0.02, y: 0.04, w: 0.28, h: 0.35 }, scoreSum: 0 },
    { id: 'tr', box: { x: 0.7, y: 0.04, w: 0.28, h: 0.35 }, scoreSum: 0 },
  ];

  let bottomBrightSum = 0;
  let bottomChangeSum = 0;

  for (let f = 0; f < count; f++) {
    const cur = frames[f];
    const prev = f > 0 ? frames[f - 1] : null;
    let brightPixels = 0;
    let bottomDiff = 0;

    for (let y = 0; y < H; y++) {
      const inUpperBody = y >= 10 && y <= 68;
      const inBottomSubBand = y >= Math.floor(H * 0.76);
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 3;
        const r = cur[idx];
        const g = cur[idx + 1];
        const b = cur[idx + 2];

        if (inUpperBody && isSkinRgb(r, g, b)) {
          const c = Math.min(cols - 1, Math.floor(x / colWidth));
          colSkinSeries[f][c] += 1;
        }

        if (prev && inUpperBody) {
          const d =
            (Math.abs(r - prev[idx]) +
              Math.abs(g - prev[idx + 1]) +
              Math.abs(b - prev[idx + 2])) /
            3;
          if (d > 18) {
            const c = Math.min(cols - 1, Math.floor(x / colWidth));
            colMotionSeries[f][c] += 1;
          }
        }

        if (inBottomSubBand) {
          // Burned captions typically have crisp near-white / bright-yellow high-luma pixels
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (luma > 218) brightPixels += 1;
          if (prev) {
            const pLuma = 0.299 * prev[idx] + 0.587 * prev[idx + 1] + 0.114 * prev[idx + 2];
            if (Math.abs(luma - pLuma) > 45) bottomDiff += 1;
          }
        }
      }
    }

    const bottomArea = W * Math.max(1, H - Math.floor(H * 0.76));
    bottomBrightSum += brightPixels / bottomArea;
    if (prev) bottomChangeSum += bottomDiff / bottomArea;

    // Corner facecam density check
    for (const cor of corners) {
      const x0 = Math.floor(cor.box.x * W);
      const y0 = Math.floor(cor.box.y * H);
      const x1 = Math.min(W, Math.floor((cor.box.x + cor.box.w) * W));
      const y1 = Math.min(H, Math.floor((cor.box.y + cor.box.h) * H));
      let skin = 0;
      let total = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * W + xx) * 3;
          total += 1;
          if (isSkinRgb(cur[p], cur[p + 1], cur[p + 2])) skin += 1;
        }
      }
      cor.scoreSum += skin / Math.max(1, total);
    }

    // Spatial YCbCr + Eye/Brow Contrast CNN face boost (stabilizes neon/low-light speakers)
    if (f % 2 === 0) {
      const cnnFaces = detectFacesCnn(cur, W, H);
      for (const box of cnnFaces) {
        const cxNorm = box.x + box.w * 0.5;
        const c = Math.min(cols - 1, Math.max(0, Math.floor(cxNorm * cols)));
        colSkinSeries[f][c] += box.confidence * 22;
      }
    }
  }

  // Average corner facecam score & interior face presence
  const textBandsCnn = detectSceneTextBandsCnn(frames.slice(0, Math.min(6, count)), W, H);
  const bestCorner = [...corners].sort((a, b) => b.scoreSum - a.scoreSum)[0];
  const cornerDensity = bestCorner.scoreSum / count;

  // Co-existence of separated speakers across left vs right vs quad columns
  const avgColSkin = Array.from({ length: cols }, (_, c) =>
    colSkinSeries.reduce((acc, row) => acc + row[c], 0) / count
  );
  const maxColSkin = Math.max(...avgColSkin, 1);
  const peakCols: number[] = [];
  for (let c = 0; c < cols; c++) {
    const val = avgColSkin[c];
    const left = c > 0 ? avgColSkin[c - 1] : 0;
    const right = c + 1 < cols ? avgColSkin[c + 1] : 0;
    if (val >= Math.max(12, maxColSkin * 0.35) && val >= left && val >= right) {
      if (peakCols.length === 0 || c - peakCols[peakCols.length - 1] >= 2) {
        peakCols.push(c);
      }
    }
  }

  let dualCoexistFrames = 0;
  let alternatingFrames = 0;
  for (let f = 0; f < count; f++) {
    const leftSkin = colSkinSeries[f].slice(0, 4).reduce((a, b) => a + b, 0);
    const rightSkin = colSkinSeries[f].slice(6, 10).reduce((a, b) => a + b, 0);
    if (leftSkin >= 18 && rightSkin >= 18) dualCoexistFrames += 1;
    const leftMot = colMotionSeries[f].slice(0, 4).reduce((a, b) => a + b, 0);
    const rightMot = colMotionSeries[f].slice(6, 10).reduce((a, b) => a + b, 0);
    if (Math.abs(leftMot - rightMot) > 15 && Math.max(leftMot, rightMot) > 20) {
      alternatingFrames += 1;
    }
  }
  const dualShare = dualCoexistFrames / count;
  const altShare = alternatingFrames / count;

  // Build smoothed pan trajectory for track-speaker mode
  const rawTrack: Array<{ tSec: number; centerX: number }> = [];
  for (let f = 0; f < count; f++) {
    let sumW = 0;
    let weightedX = 0;
    for (let c = 0; c < cols; c++) {
      const w = colSkinSeries[f][c] + colMotionSeries[f][c] * 0.4;
      sumW += w;
      weightedX += w * ((c + 0.5) / cols);
    }
    const cx = sumW > 8 ? weightedX / sumW : 0.5;
    rawTrack.push({
      tSec: Number((f / Math.max(0.5, sampleFps)).toFixed(2)),
      centerX: Math.min(0.8, Math.max(0.2, cx)),
    });
  }

  // Critically-damped spring camera smoothing (Unity SmoothDamp, ported from SupoClip) + deadzone
  const deadzone = 0.025;
  const smoothTimeSec = 0.42;
  const maxSpeed = 0.85;
  let curX = rawTrack[0]?.centerX ?? 0.5;
  let vel = 0;
  const smoothedTrack = rawTrack.map((pt, i) => {
    if (i === 0) return { tSec: pt.tSec, centerX: Number(curX.toFixed(3)) };
    const dt = Math.max(0.05, pt.tSec - rawTrack[i - 1].tSec);
    const target = Math.abs(pt.centerX - curX) <= deadzone ? curX : pt.centerX;
    const omega = 2 / smoothTimeSec;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    let change = curX - target;
    const maxChange = maxSpeed * smoothTimeSec;
    change = Math.max(-maxChange, Math.min(maxChange, change));
    const clampedTarget = curX - change;
    const temp = (vel + omega * change) * dt;
    vel = (vel - omega * temp) * exp;
    let nextX = clampedTarget + (change + temp) * exp;
    if ((target - curX > 0) === (nextX > target)) {
      nextX = target;
      vel = (nextX - target) / dt;
    }
    curX = Math.min(0.82, Math.max(0.18, nextX));
    return { tSec: pt.tSec, centerX: Number(curX.toFixed(3)) };
  });

  // Simplify redundant keyframes inside +/-0.015 band so FFmpeg filter expressions stay fast & concise
  const panTrajectory = smoothedTrack.filter((pt, idx) => {
    if (idx === 0 || idx === smoothedTrack.length - 1) return true;
    return Math.abs(pt.centerX - smoothedTrack[idx - 1].centerX) >= 0.012 || idx % 3 === 0;
  });

  // Per-scene focus segments
  const sceneList: SceneSegment[] =
    scenes && scenes.length > 0
      ? scenes
      : [{ idx: 0, startMs: 0, endMs: Math.round(durationSec * 1000) }];
  const shotFocus: ShotFocusSegment[] = sceneList.map((sc) => {
    const s0 = sc.startMs / 1000;
    const s1 = sc.endMs / 1000;
    const pts = panTrajectory.filter((p) => p.tSec >= s0 && p.tSec <= s1);
    const meanX = pts.length ? pts.reduce((a, b) => a + b.centerX, 0) / pts.length : 0.5;
    return {
      startSec: Number(s0.toFixed(2)),
      endSec: Number(s1.toFixed(2)),
      centerX: Number(meanX.toFixed(3)),
      centerY: 0.45,
    };
  });

  // Burned-in bottom subtitle heuristic: persistent bright text + changing caption swaps OR CNN Sobel text stroke band
  const avgBottomBright = bottomBrightSum / count;
  const avgBottomChange = count > 1 ? bottomChangeSum / (count - 1) : 0;
  const hasBurnedSubtitles = (avgBottomBright >= 0.035 && avgBottomChange >= 0.012) || textBandsCnn.hasBottomText;
  const cropBottomRatio = hasBurnedSubtitles ? 0.16 : 0;

  let recommendedLayout: Exclude<ReframeLayoutMode, 'auto'> = 'track-speaker';
  if (peakCols.length >= 3) {
    recommendedLayout = 'quad-panel';
  } else if (dualShare >= 0.4 && altShare >= 0.35 && shotFocus.length >= 2) {
    recommendedLayout = 'active-speaker';
  } else if (dualShare >= 0.42) {
    recommendedLayout = 'dual-speakers';
  } else if (cornerDensity >= 0.09) {
    recommendedLayout = 'facecam-split';
  }

  const dualCrops: [NormalizedCropBox, NormalizedCropBox] = [
    { x: 0.0, y: 0.04, w: 0.5, h: 0.88 },
    { x: 0.5, y: 0.04, w: 0.5, h: 0.88 },
  ];
  const quadCrops: [NormalizedCropBox, NormalizedCropBox, NormalizedCropBox, NormalizedCropBox] = [
    { x: 0.0, y: 0.0, w: 0.5, h: 0.5 },
    { x: 0.5, y: 0.0, w: 0.5, h: 0.5 },
    { x: 0.0, y: 0.5, w: 0.5, h: 0.5 },
    { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
  ];

  return {
    plan: {
      recommendedLayout,
      dualCrops,
      quadCrops,
      shotFocus,
      panTrajectory,
      hasBurnedSubtitles,
      cropBottomRatio,
    },
    facecamRoi: bestCorner.box,
  };
}

/**
 * Slides a 2.0s window across audio RMS timeline inside [25%..dur-2.5s] to pick the punchiest
 * cold-open hook segment (guleriaakshit/clipper `hotspot.py` pattern).
 */
export function pickColdOpenHookFromRms(
  rmsTimeline: Array<{ sec: number; rmsDb: number }>,
  durationSec: number
): ColdOpenHookConfig {
  if (durationSec < 12 || rmsTimeline.length < 6) {
    return {
      enabled: false,
      startSec: 0,
      durationSec: 2.0,
    };
  }
  const winStartMin = Math.max(2.0, durationSec * 0.25);
  const winEndMax = Math.max(winStartMin + 2.0, durationSec - 2.2);
  const candidates = rmsTimeline.filter((p) => p.sec >= winStartMin && p.sec <= winEndMax);
  if (candidates.length === 0) {
    return { enabled: true, startSec: Number((durationSec * 0.65).toFixed(2)), durationSec: 2.0 };
  }

  let bestSec = candidates[0].sec;
  let bestMean = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const win = candidates.slice(i, i + 4); // ~2.0s (4 * 0.5s)
    const mean = win.reduce((acc, x) => acc + x.rmsDb, 0) / win.length;
    if (mean > bestMean) {
      bestMean = mean;
      bestSec = candidates[i].sec;
    }
  }

  return {
    enabled: bestMean > -24,
    startSec: Number(Math.max(0, Math.min(durationSec - 2.2, bestSec)).toFixed(2)),
    durationSec: 2.0,
    label: 'WAIT FOR THIS',
  };
}

/**
 * Full server-side clip analyzer for Phase 2 Smart Reframing & Cold-Open Hooks.
 */
export async function analyzeReframeAndHook(videoPath: string): Promise<SampledRgbAnalysis> {
  const probe = await probeMedia(videoPath);
  const durationSec = Math.max(2, probe.durationSec || 15);
  const scenes = await detectScenes(videoPath, { meta: probe }).catch(() => null);
  const audio = await analyzeAudioSignals(videoPath, scenes?.scenes ?? [], probe.hasAudio).catch(
    () => null
  );

  const sampleFps = durationSec > 60 ? 1 : 2;
  let frames: Uint8Array[] = [];
  try {
    const { stdout } = await runRawBinary(
      FFMPEG,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-vf',
        `fps=${sampleFps},scale=${W}:${H}`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      40_000
    );
    const total = Math.floor(stdout.length / FRAME_BYTES);
    for (let i = 0; i < total; i++) {
      frames.push(new Uint8Array(stdout.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES)));
    }
  } catch {
    frames = [];
  }

  const { plan, facecamRoi } = analyzeRgbGridFrames(
    frames,
    sampleFps,
    durationSec,
    scenes?.scenes
  );
  const coldOpenHook = pickColdOpenHookFromRms(audio?.rmsTimeline ?? [], durationSec);

  return {
    durationSec,
    sampleFps,
    plan,
    facecamRoi,
    coldOpenHook,
  };
}

/**
 * Builds an FFmpeg `if(lt(t, ...), cx, ...)` expression for per-shot horizontal crop tracking.
 */
export function buildDynamicCenterXExpr(shots: ShotFocusSegment[] | undefined): string {
  if (!shots || shots.length === 0) return '0.5';
  const usable = shots.slice(0, 12);
  if (usable.length === 1) return Math.min(0.85, Math.max(0.15, usable[0].centerX)).toFixed(3);
  let expr = Math.min(0.85, Math.max(0.15, usable[usable.length - 1].centerX)).toFixed(3);
  for (let i = usable.length - 2; i >= 0; i--) {
    const cx = Math.min(0.85, Math.max(0.15, usable[i].centerX)).toFixed(3);
    const endT = usable[i].endSec.toFixed(2);
    expr = `if(lt(t,${endT}),${cx},${expr})`;
  }
  return expr;
}

/**
 * Shifts subtitle cues cleanly by `+offsetSec` when a cold-open hook teaser is prepended at t=0.
 */
export function shiftWordCuesForColdOpen<T extends { startSec: number; endSec: number; words?: Array<{ startSec: number; endSec: number }> }>(
  cues: T[],
  offsetSec: number
): T[] {
  if (offsetSec <= 0) return cues;
  return cues.map((c) => ({
    ...c,
    startSec: Number((c.startSec + offsetSec).toFixed(3)),
    endSec: Number((c.endSec + offsetSec).toFixed(3)),
    ...(Array.isArray(c.words)
      ? {
          words: c.words.map((w) => ({
            ...w,
            startSec: Number((w.startSec + offsetSec).toFixed(3)),
            endSec: Number((w.endSec + offsetSec).toFixed(3)),
          })),
        }
      : {}),
  }));
}

/**
 * Extracts and rebases cues from [hookStartSec, hookStartSec + hookDur] into [0, hookDur]
 * so a cold-open teaser has synced captions instead of a blank caption gap.
 */
export function buildColdOpenHookCues<T extends { startSec: number; endSec: number; words?: Array<{ startSec: number; endSec: number }> }>(
  cues: T[],
  hookStartSec: number,
  hookDur: number
): T[] {
  if (hookDur <= 0) return [];
  const hookEndSec = hookStartSec + hookDur;
  return cues
    .filter((c) => c.endSec > hookStartSec + 0.05 && c.startSec < hookEndSec - 0.05)
    .map((c) => {
      const s = Math.max(0, c.startSec - hookStartSec);
      const e = Math.min(hookDur, Math.max(s + 0.12, c.endSec - hookStartSec));
      return {
        ...c,
        startSec: Number(s.toFixed(3)),
        endSec: Number(e.toFixed(3)),
        ...(Array.isArray(c.words)
          ? {
              words: c.words
                .filter((w) => w.endSec > hookStartSec && w.startSec < hookEndSec)
                .map((w) => ({
                  ...w,
                  startSec: Number(Math.max(0, w.startSec - hookStartSec).toFixed(3)),
                  endSec: Number(Math.min(hookDur, Math.max(0.08, w.endSec - hookStartSec)).toFixed(3)),
                })),
            }
          : {}),
      };
    });
}

/**
 * Picks a face-safe vertical percent (`yPct` 10..66) for the top Hook Card overlay
 * modeled on `openshorts/hook_placement.py` so the banner never covers eyes/forehead
 * or collides with split-seam / lower-third caption bands.
 */
export function pickSafeHookCardYPct(params: {
  isSplitLayout?: boolean;
  faceY?: number;
  faceH?: number;
}): number {
  const captionMin = params.isSplitLayout ? 41 : 65;
  const captionMax = params.isSplitLayout ? 59 : 88;
  const cardHalf = 6;

  // On centered/upper single-speaker or tracked shots, face center is ~0.16..0.52 unless ROI specifies corner
  const hasCornerFace =
    typeof params.faceY === 'number' && typeof params.faceH === 'number' && params.faceY >= 0 && params.faceH > 0.05;
  const headMinPct = hasCornerFace ? Math.max(0, (params.faceY! - 0.12 * params.faceH!) * 100) : 20;
  const headMaxPct = hasCornerFace ? Math.min(100, (params.faceY! + params.faceH! * 1.1) * 100) : 52;

  let bestY = 14;
  let bestCost = Infinity;
  for (let y = 11; y <= 63; y += 2) {
    const bandTop = y - cardHalf;
    const bandBot = y + cardHalf;
    const capOverlap = Math.max(0, Math.min(bandBot, captionMax) - Math.max(bandTop, captionMin));
    const headOverlap = Math.max(0, Math.min(bandBot, headMaxPct) - Math.max(bandTop, headMinPct));
    const moveCost = Math.abs(y - 14) * 0.02;
    const cost = capOverlap * 1.5 + headOverlap * 0.8 + moveCost;
    if (cost < bestCost) {
      bestCost = cost;
      bestY = y;
    }
  }
  return bestY;
}
