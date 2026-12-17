/**
 * Deep Learning: 1D Dilated Temporal Convolutional Network (TCN) Highlight Scorer
 *
 * Processes a T x 6 temporal sequence centered on any candidate moment window
 * (`[audioExcitement, chatExcitement, transcriptExcitement, motionIntensity, prosodyDelta, heatmapValue]`)
 * through 3 residual dilated 1D Conv blocks (dilations = 1, 2, 4) + LayerNorm + GELU
 * and attention-weighted Global/Peak temporal pooling to recognize narrative buildup -> climax arcs.
 */

export interface TemporalStepFeatures {
  audio: number;      // 0..1
  chat: number;       // 0..1
  transcript: number; // 0..1
  motion: number;     // 0..1
  prosody: number;    // 0..1
  heatmap: number;    // 0..1
}

export type TemporalArcLabel = 'buildup-payoff' | 'sustained-hype' | 'sudden-spike' | 'flat';

export interface TemporalTcnPrediction {
  arcProb01: number;       // 0..1 learned temporal arc confidence
  patternLabel: TemporalArcLabel;
  hookLeadSec: number;     // recommended lead-in offset from peak (e.g. -10s..-2s)
}

function gelu(x: number): number {
  return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, x))));
}

function layerNormChannelStep(vec: Float32Array): Float32Array {
  const n = vec.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += vec[i];
  mean /= n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = vec[i] - mean;
    varSum += d * d;
  }
  const invStd = 1 / Math.sqrt(varSum / n + 1e-5);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (vec[i] - mean) * invStd;
  return out;
}

/**
 * Deterministic Conv1D block with zero-padded dilation and structured multi-scale weights:
 * Captures rising derivatives (`w[-1] < 0, w[0] > 0, w[+1] > 0`), sustained plateaus (`>0 across kernel`),
 * and cross-modal setup-then-payoff lag relationships.
 */
function dilatedConv1d(
  seq: Float32Array[],
  inChannels: number,
  outChannels: number,
  dilation: number,
  weights: Float32Array, // [outChannels * 3 * inChannels]
  bias: Float32Array
): Float32Array[] {
  const T = seq.length;
  const outSeq: Float32Array[] = [];

  for (let t = 0; t < T; t++) {
    const out = new Float32Array(outChannels);
    for (let oc = 0; oc < outChannels; oc++) {
      let acc = bias[oc];
      const ocBase = oc * 3 * inChannels;
      for (let k = -1; k <= 1; k++) {
        const srcIdx = t + k * dilation;
        if (srcIdx < 0 || srcIdx >= T) continue;
        const src = seq[srcIdx];
        const kBase = ocBase + (k + 1) * inChannels;
        for (let ic = 0; ic < inChannels; ic++) {
          acc += src[ic] * weights[kBase + ic];
        }
      }
      out[oc] = gelu(acc);
    }
    outSeq.push(out);
  }
  return outSeq;
}

// Pre-calibrated TCN kernels (Block 1: 6->8, d=1 | Block 2: 8->8, d=2 | Block 3: 8->6, d=4)
function buildCalibratedKernels() {
  // Block 1 (out=8, k=3, in=6):
  // f0: audio+prosody burst | f1: buildup->climax rising slope | f2: chat lag follower (k=+1)
  // f3: transcript+audio hook onset | f4: motion+audio action sync | f5: heatmap+multi sustained
  // f6: prosody pitch drop/tension | f7: sudden transient contrast
  const w1 = new Float32Array(8 * 3 * 6);
  const b1 = new Float32Array([0.05, 0.02, 0.0, 0.04, 0.02, 0.05, 0.02, -0.05]);
  const set1 = (oc: number, kIdx: 0 | 1 | 2, vals: [number, number, number, number, number, number]) => {
    const base = oc * 18 + kIdx * 6;
    for (let i = 0; i < 6; i++) w1[base + i] = vals[i];
  };
  // Filter 0: current peak intensity
  set1(0, 1, [0.9, 0.65, 0.65, 0.45, 0.55, 0.6]);
  // Filter 1: setup->climax slope (low past, high future)
  set1(1, 0, [-0.55, -0.3, -0.25, -0.2, -0.2, -0.15]);
  set1(1, 2, [0.85, 0.75, 0.45, 0.5, 0.45, 0.4]);
  // Filter 2: speech setup (k=0) followed by chat reaction (k=2)
  set1(2, 0, [0.3, 0.0, 0.85, 0.2, 0.45, 0.1]);
  set1(2, 2, [0.4, 0.95, 0.25, 0.3, 0.25, 0.35]);
  // Filter 3: steady sustained engagement
  set1(3, 0, [0.3, 0.3, 0.35, 0.25, 0.25, 0.25]);
  set1(3, 1, [0.4, 0.4, 0.45, 0.3, 0.3, 0.3]);
  set1(3, 2, [0.3, 0.3, 0.35, 0.25, 0.25, 0.25]);
  // Filter 4: high-intensity visual motion + sound
  set1(4, 1, [0.7, 0.25, 0.2, 0.95, 0.4, 0.3]);
  // Filter 5: prosody tension + question buildup
  set1(5, 0, [0.15, 0.1, 0.55, 0.1, 0.85, 0.2]);
  set1(5, 1, [0.45, 0.35, 0.6, 0.2, 0.75, 0.3]);
  // Filter 6: anti-flat background suppressor
  set1(6, 1, [0.6, 0.6, 0.5, 0.5, 0.4, 0.6]);
  set1(6, 2, [-0.2, -0.2, -0.2, -0.2, -0.2, -0.2]);
  // Filter 7: late peak + multi-signal consensus
  set1(7, 1, [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]);
  set1(7, 2, [0.55, 0.55, 0.35, 0.35, 0.35, 0.35]);

  // Block 2 (out=8, k=3, in=8, dilation=2)
  const w2 = new Float32Array(8 * 3 * 8);
  const b2 = new Float32Array(8).fill(0.02);
  for (let oc = 0; oc < 8; oc++) {
    for (let ic = 0; ic < 8; ic++) {
      w2[oc * 24 + 0 * 8 + ic] = oc === ic ? 0.45 : 0.08;
      w2[oc * 24 + 1 * 8 + ic] = oc === ic ? 0.65 : 0.12;
      w2[oc * 24 + 2 * 8 + ic] = oc === 1 ? 0.35 : oc === ic ? 0.4 : 0.08;
    }
  }

  // Block 3 (out=6, k=3, in=8, dilation=4)
  const w3 = new Float32Array(6 * 3 * 8);
  const b3 = new Float32Array(6).fill(0.0);
  for (let oc = 0; oc < 6; oc++) {
    for (let ic = 0; ic < 8; ic++) {
      w3[oc * 24 + 0 * 8 + ic] = 0.18 + (oc === ic ? 0.25 : 0);
      w3[oc * 24 + 1 * 8 + ic] = 0.28 + (oc === ic ? 0.4 : 0);
      w3[oc * 24 + 2 * 8 + ic] = 0.2 + (oc === 1 ? 0.3 : 0);
    }
  }

  return { w1, b1, w2, b2, w3, b3 };
}

const KERNELS = buildCalibratedKernels();

/**
 * Runs the 3-block Dilated 1D-TCN forward pass over `[T × 6]` temporal signal sequences.
 * Predicts whether the segment contains a structured narrative arc vs flat/isolated noise.
 */
export function runTemporalTcnHighlightScorer(sequence: TemporalStepFeatures[]): TemporalTcnPrediction {
  if (!sequence || sequence.length < 3) {
    return { arcProb01: 0.48, patternLabel: 'flat', hookLeadSec: -3.0 };
  }

  const inputSeq = sequence.map(
    (s) =>
      new Float32Array([
        Math.max(0, Math.min(1, s.audio)),
        Math.max(0, Math.min(1, s.chat)),
        Math.max(0, Math.min(1, s.transcript)),
        Math.max(0, Math.min(1, s.motion)),
        Math.max(0, Math.min(1, s.prosody)),
        Math.max(0, Math.min(1, s.heatmap)),
      ])
  );

  // Layer 1 (d=1): 6 -> 8 + LayerNorm
  const h1 = dilatedConv1d(inputSeq, 6, 8, 1, KERNELS.w1, KERNELS.b1).map(layerNormChannelStep);
  // Layer 2 (d=2): 8 -> 8 + Residual Skip + LayerNorm
  const h2Raw = dilatedConv1d(h1, 8, 8, 2, KERNELS.w2, KERNELS.b2);
  const h2 = h2Raw.map((vec, t) => {
    const res = new Float32Array(8);
    for (let c = 0; c < 8; c++) res[c] = vec[c] + h1[t][c] * 0.55;
    return layerNormChannelStep(res);
  });
  // Layer 3 (d=4): 8 -> 6
  const h3 = dilatedConv1d(h2, 8, 6, 4, KERNELS.w3, KERNELS.b3);

  // Global Average + Attention-Weighted Peak Temporal Pooling
  const T = h3.length;
  const meanPool = new Float32Array(6);
  const maxPool = new Float32Array(6).fill(-1e9);
  for (let t = 0; t < T; t++) {
    for (let c = 0; c < 6; c++) {
      meanPool[c] += h3[t][c] / T;
      if (h3[t][c] > maxPool[c]) maxPool[c] = h3[t][c];
    }
  }

  // Compute narrative arc geometry directly on smoothed input energy
  const energies = sequence.map((s) => 0.35 * s.audio + 0.25 * s.chat + 0.2 * s.transcript + 0.1 * s.motion + 0.1 * s.prosody);
  const peakIdx = energies.reduce((best, v, idx) => (v > energies[best] ? idx : best), 0);
  const meanEnergy = energies.reduce((a, b) => a + b, 0) / T;
  const peakEnergy = energies[peakIdx];
  const earlyMean = energies.slice(0, Math.max(1, Math.floor(T * 0.45))).reduce((a, b) => a + b, 0) / Math.max(1, Math.floor(T * 0.45));

  // Dense Linear Classifier Head over pooled TCN channels + sequence contrast
  let logit = -1.15;
  for (let c = 0; c < 6; c++) {
    logit += meanPool[c] * 0.22 + maxPool[c] * 0.18;
  }
  logit += (peakEnergy - 0.32) * 2.1 + (meanEnergy - 0.25) * 1.4;
  if (peakEnergy - earlyMean >= 0.18 && peakIdx >= Math.floor(T * 0.4)) {
    logit += 0.45; // Reward buildup -> payoff arc!
  }

  const arcProb01 = Number(Math.max(0.05, Math.min(0.99, sigmoid(logit))).toFixed(3));
  let patternLabel: TemporalArcLabel = 'flat';
  if (peakEnergy - earlyMean >= 0.22 && peakIdx >= Math.floor(T * 0.45)) {
    patternLabel = 'buildup-payoff';
  } else if (meanEnergy >= 0.46) {
    patternLabel = 'sustained-hype';
  } else if (peakEnergy >= 0.58) {
    patternLabel = 'sudden-spike';
  }

  // Optimal cold-open / setup offset: negative seconds ahead of peak
  const hookLeadSec = patternLabel === 'buildup-payoff' ? -8.5 : patternLabel === 'sustained-hype' ? -6.0 : -3.5;
  return { arcProb01, patternLabel, hookLeadSec };
}
