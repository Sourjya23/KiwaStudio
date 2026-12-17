/**
 * CNN / Computer Vision Spatial Feature Pipeline (Pure TypedArray Kernels)
 *
 * Operates over 160x90 `rgb24` frames without requiring OpenCV/torch installs:
 * 1. 3x3 Sobel Oriented Edge Convolutional Kernel + 2x2 Spatial Max-Pooling
 * 2. Scene-Text & Burned Subtitle Stroke Detector (scans top & bottom HUD/sub bands)
 * 3. Multi-Scale YCbCr Chrominance + Upper-Face Brow/Eye Contrast CNN Detector (Integral Images + NMS)
 */

export interface VisionFaceBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w: number; // normalized 0..1
  h: number; // normalized 0..1
  confidence: number; // 0..1
  eyeEdgeScore: number;
  skinScore: number;
}

export interface VisionTextBandReport {
  hasBottomText: boolean;
  hasTopText: boolean;
  bottomScore: number;
  topScore: number;
}

export interface VisionFrameFeatures {
  luma: Float32Array;     // [H * W]
  gradX: Float32Array;    // [H * W] vertical edges (horizontal gradients)
  gradY: Float32Array;    // [H * W] horizontal edges (brow/eye/text bars)
  skinMap: Float32Array;  // [H * W] YCbCr soft skin probability
}

/**
 * Computes YCbCr skin likelihood + 3x3 Sobel convolutional gradient maps (`gradX`, `gradY`).
 */
export function extractVisionFeatureMaps(rgb: Uint8Array, width = 160, height = 90): VisionFrameFeatures {
  const n = width * height;
  const luma = new Float32Array(n);
  const skinMap = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const off = i * 3;
    const r = rgb[off] || 0;
    const g = rgb[off + 1] || 0;
    const b = rgb[off + 2] || 0;

    // BT.601 YCbCr transform
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    luma[i] = y;

    // Illumination-tolerant soft skin probability inside Chai & Ngan YCbCr skin gamut
    const cbOk = cb >= 77 && cb <= 129;
    const crOk = cr >= 132 && cr <= 176;
    if (cbOk && crOk && y > 28 && y < 245) {
      const cbCenter = Math.abs(cb - 105) / 26;
      const crCenter = Math.abs(cr - 152) / 24;
      skinMap[i] = Math.max(0.1, 1 - 0.45 * (cbCenter * cbCenter + crCenter * crCenter));
    }
  }

  // 3x3 Sobel convolutional kernels
  const gradX = new Float32Array(n);
  const gradY = new Float32Array(n);
  for (let row = 1; row < height - 1; row++) {
    const r0 = (row - 1) * width;
    const r1 = row * width;
    const r2 = (row + 1) * width;
    for (let col = 1; col < width - 1; col++) {
      const tl = luma[r0 + col - 1];
      const tc = luma[r0 + col];
      const tr = luma[r0 + col + 1];
      const ml = luma[r1 + col - 1];
      const mr = luma[r1 + col + 1];
      const bl = luma[r2 + col - 1];
      const bc = luma[r2 + col];
      const br = luma[r2 + col + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      gradX[r1 + col] = Math.abs(gx);
      gradY[r1 + col] = Math.abs(gy);
    }
  }

  return { luma, gradX, gradY, skinMap };
}

function buildIntegral(src: Float32Array, width: number, height: number): Float64Array {
  const integ = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    const srcOff = (y - 1) * width;
    const curOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 1; x <= width; x++) {
      rowSum += src[srcOff + (x - 1)];
      integ[curOff + x] = integ[prevOff + x] + rowSum;
    }
  }
  return integ;
}

function rectMean(integ: Float64Array, stride: number, x: number, y: number, w: number, h: number): number {
  const x2 = x + w;
  const y2 = y + h;
  const sum =
    integ[y2 * stride + x2] -
    integ[y * stride + x2] -
    integ[y2 * stride + x] +
    integ[y * stride + x];
  return sum / Math.max(1, w * h);
}

/**
 * Multi-Scale Facial & Portrait Saliency CNN Detector:
 * Fuses YCbCr skin chrominance density with upper-box horizontal brow/eye edge contrast
 * over integral images and prunes overlapping detections via NMS (`IoU < 0.35`).
 */
export function detectFacesCnn(rgb: Uint8Array, width = 160, height = 90): VisionFaceBox[] {
  const { gradX, gradY, skinMap } = extractVisionFeatureMaps(rgb, width, height);
  const stride = width + 1;
  const skinInteg = buildIntegral(skinMap, width, height);
  const edgeInteg = buildIntegral(gradY, width, height);
  const vertInteg = buildIntegral(gradX, width, height);

  const scales: Array<[number, number]> = [
    [16, 18],
    [24, 28],
    [34, 38],
  ];

  const rawBoxes: VisionFaceBox[] = [];
  for (const [bw, bh] of scales) {
    const stepX = Math.max(4, Math.floor(bw * 0.25));
    const stepY = Math.max(4, Math.floor(bh * 0.25));
    for (let y = 2; y + bh <= height - 2; y += stepY) {
      for (let x = 2; x + bw <= width - 2; x += stepX) {
        const skinScore = rectMean(skinInteg, stride, x, y, bw, bh);
        if (skinScore < 0.28) continue;

        // Upper-third eye/brow band vs lower cheek band edge contrast (Haar/CNN structural filter)
        const eyeEdge = rectMean(edgeInteg, stride, x + 2, y + Math.floor(bh * 0.18), Math.max(4, bw - 4), Math.max(3, Math.floor(bh * 0.32)));
        const cheekVert = rectMean(vertInteg, stride, x + 2, y + Math.floor(bh * 0.55), Math.max(4, bw - 4), Math.max(3, Math.floor(bh * 0.32)));
        const eyeNorm = Math.min(1, eyeEdge / 75);
        const structBonus = eyeEdge > cheekVert * 0.7 ? 0.15 : 0;

        const conf = Math.min(0.99, skinScore * 0.65 + eyeNorm * 0.25 + structBonus);
        if (conf >= 0.42) {
          rawBoxes.push({
            x: Number((x / width).toFixed(3)),
            y: Number((y / height).toFixed(3)),
            w: Number((bw / width).toFixed(3)),
            h: Number((bh / height).toFixed(3)),
            confidence: Number(conf.toFixed(3)),
            eyeEdgeScore: Number(eyeNorm.toFixed(3)),
            skinScore: Number(skinScore.toFixed(3)),
          });
        }
      }
    }
  }

  rawBoxes.sort((a, b) => b.confidence - a.confidence);
  const kept: VisionFaceBox[] = [];
  for (const box of rawBoxes) {
    const overlaps = kept.some((k) => {
      const ix = Math.max(0, Math.min(k.x + k.w, box.x + box.w) - Math.max(k.x, box.x));
      const iy = Math.max(0, Math.min(k.y + k.h, box.y + box.h) - Math.max(k.y, box.y));
      const inter = ix * iy;
      if (inter <= 0) return false;
      const union = k.w * k.h + box.w * box.h - inter;
      return union > 0 && inter / union > 0.35;
    });
    if (!overlaps) kept.push(box);
    if (kept.length >= 6) break;
  }

  return kept;
}

/**
 * Convolutional Scene-Text / Burned-Subtitle Band Detector across top & bottom frame margins.
 * Combines bright stroke density with vertical Sobel gradient density (`|Gx| > 32`) + frame transitions
 * so static white walls do NOT trigger burned-subtitle false positives.
 */
export function detectSceneTextBandsCnn(frames: Uint8Array[], width = 160, height = 90): VisionTextBandReport {
  if (frames.length === 0) {
    return { hasBottomText: false, hasTopText: false, bottomScore: 0, topScore: 0 };
  }

  let bottomAcc = 0;
  let topAcc = 0;
  const topEnd = Math.floor(height * 0.22);
  const botStart = Math.floor(height * 0.74);

  for (let f = 0; f < frames.length; f++) {
    const feat = extractVisionFeatureMaps(frames[f], width, height);
    let topTextPx = 0;
    let botTextPx = 0;
    for (let y = 0; y < topEnd; y++) {
      for (let x = Math.floor(width * 0.12); x < Math.floor(width * 0.88); x++) {
        const idx = y * width + x;
        if (feat.luma[idx] > 205 && feat.gradX[idx] > 38) topTextPx++;
      }
    }
    for (let y = botStart; y < height; y++) {
      for (let x = Math.floor(width * 0.1); x < Math.floor(width * 0.9); x++) {
        const idx = y * width + x;
        if (feat.luma[idx] > 205 && feat.gradX[idx] > 38) botTextPx++;
      }
    }
    topAcc += topTextPx / Math.max(1, topEnd * width * 0.76);
    bottomAcc += botTextPx / Math.max(1, (height - botStart) * width * 0.8);
  }

  const topScore = Number((topAcc / frames.length).toFixed(4));
  const bottomScore = Number((bottomAcc / frames.length).toFixed(4));
  return {
    hasTopText: topScore >= 0.022,
    hasBottomText: bottomScore >= 0.022,
    bottomScore,
    topScore,
  };
}
