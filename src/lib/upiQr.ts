/**
 * Pure TypeScript ISO/IEC 18004 Byte-Mode QR Code Encoder (Level M ECC, Versions 1..10)
 * Produces an exact, camera-scannable SVG QR matrix for `upi://pay?...` URIs with zero dependencies.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    EXP[i + 255] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

interface VersionSpec {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: Array<{ count: number; dataCw: number }>;
  align: number[];
}

// Level-M specs (sufficient for short-to-long UPI payment URIs up to ~210 UTF-8 bytes)
const VERSIONS_M: VersionSpec[] = [
  { version: 1, dataCodewords: 16, ecPerBlock: 10, blocks: [{ count: 1, dataCw: 16 }], align: [] },
  { version: 2, dataCodewords: 28, ecPerBlock: 16, blocks: [{ count: 1, dataCw: 28 }], align: [6, 18] },
  { version: 3, dataCodewords: 44, ecPerBlock: 26, blocks: [{ count: 1, dataCw: 44 }], align: [6, 22] },
  { version: 4, dataCodewords: 64, ecPerBlock: 18, blocks: [{ count: 2, dataCw: 32 }], align: [6, 26] },
  { version: 5, dataCodewords: 86, ecPerBlock: 24, blocks: [{ count: 2, dataCw: 43 }], align: [6, 30] },
  { version: 6, dataCodewords: 108, ecPerBlock: 16, blocks: [{ count: 4, dataCw: 27 }], align: [6, 34] },
  { version: 7, dataCodewords: 124, ecPerBlock: 18, blocks: [{ count: 4, dataCw: 31 }], align: [6, 22, 38] },
  { version: 8, dataCodewords: 154, ecPerBlock: 22, blocks: [{ count: 2, dataCw: 38 }, { count: 2, dataCw: 39 }], align: [6, 24, 42] },
  { version: 9, dataCodewords: 182, ecPerBlock: 22, blocks: [{ count: 3, dataCw: 36 }, { count: 2, dataCw: 37 }], align: [6, 26, 46] },
  { version: 10, dataCodewords: 216, ecPerBlock: 26, blocks: [{ count: 4, dataCw: 43 }, { count: 1, dataCw: 44 }], align: [6, 28, 50] },
];

// Format info (ECC M = 00 -> MSB bits 00, mask 0..7) BCH(15,5) precomputed with XOR mask 0x5412
const FORMAT_BITS_M = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b,
  0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

// Version info BCH(18,6) for versions >= 7
const VERSION_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

export interface QrMatrix {
  size: number;
  modules: boolean[][];
  version: number;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSIONS_M.find((v) => {
    const countBits = v.version >= 10 ? 16 : 8;
    const overheadBits = 4 + countBits;
    return Math.ceil((overheadBits + bytes.length * 8) / 8) <= v.dataCodewords;
  });
  if (!spec) {
    throw new Error(`UPI payload too long (${bytes.length} bytes) for QR Version 10-M.`);
  }

  // 1. Encode byte-mode bit stream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataCodewords * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx++;
  }

  const rawData = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < spec.dataCodewords; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b];
    rawData[i] = val;
  }

  // 2. Split blocks + RS error correction + interleave
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const grp of spec.blocks) {
    for (let c = 0; c < grp.count; c++) {
      const slice = rawData.slice(offset, offset + grp.dataCw);
      offset += grp.dataCw;
      dataBlocks.push(slice);
      eccBlocks.push(rsComputeEcc(slice, spec.ecPerBlock));
    }
  }

  const finalCodewords: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of eccBlocks) {
      finalCodewords.push(blk[i]);
    }
  }

  const streamBits: number[] = [];
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b--) streamBits.push((cw >> b) & 1);
  }

  // 3. Function patterns layout
  const size = spec.version * 4 + 17;
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const base: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    isFunc[r][c] = true;
    base[r][c] = dark;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        const dark = dist === 0 || dist === 1 || dist === 3;
        setFunc(r, c, dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 ? dark : false);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserve format & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    if (i < 8) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }
  }
  setFunc(size - 8, 8, true); // Dark module

  // Reserve version blocks if v >= 7
  const verBits = VERSION_BITS[spec.version];
  if (verBits !== undefined) {
    for (let i = 0; i < 18; i++) {
      const bit = ((verBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // 4. Fill data bits zigzag right-to-left
  const grid = base.map((row) => [...row]);
  let bitPtr = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const r = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunc[r][c]) {
          grid[r][c] = bitPtr < streamBits.length ? streamBits[bitPtr++] === 1 : false;
        }
      }
    }
    upward = !upward;
  }

  // 5. Evaluate all 8 masks & pick lowest penalty
  const applyMaskAndFormat = (mask: number): boolean[][] => {
    const out = grid.map((row) => [...row]);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isFunc[r][c]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = (r + c) % 2 === 0; break;
          case 1: invert = r % 2 === 0; break;
          case 2: invert = c % 3 === 0; break;
          case 3: invert = (r + c) % 3 === 0; break;
          case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
          case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
          case 6: invert = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
          case 7: invert = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        }
        if (invert) out[r][c] = !out[r][c];
      }
    }
    const fmt = FORMAT_BITS_M[mask];
    for (let i = 0; i <= 5; i++) {
      const b = ((fmt >> i) & 1) === 1;
      out[8][i] = b;
      out[size - 1 - i][8] = b;
    }
    out[8][7] = ((fmt >> 6) & 1) === 1;
    out[size - 7][8] = ((fmt >> 6) & 1) === 1;
    out[8][8] = ((fmt >> 7) & 1) === 1;
    out[8][size - 8] = ((fmt >> 7) & 1) === 1;
    out[7][8] = ((fmt >> 8) & 1) === 1;
    out[8][size - 7] = ((fmt >> 8) & 1) === 1;
    for (let i = 9; i < 15; i++) {
      const b = ((fmt >> i) & 1) === 1;
      out[14 - i][8] = b;
      out[8][size - 15 + i] = b;
    }
    return out;
  };

  let bestGrid = applyMaskAndFormat(0);
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const cand = applyMaskAndFormat(m);
    let score = 0;
    // Penalty 1: horizontal & vertical runs >= 5
    for (let r = 0; r < size; r++) {
      let run = 1;
      let runV = 1;
      for (let c = 1; c < size; c++) {
        if (cand[r][c] === cand[r][c - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
        if (cand[c][r] === cand[c - 1][r]) runV++;
        else { if (runV >= 5) score += runV - 2; runV = 1; }
      }
      if (run >= 5) score += run - 2;
      if (runV >= 5) score += runV - 2;
    }
    // Penalty 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const cur = cand[r][c];
        if (cand[r][c + 1] === cur && cand[r + 1][c] === cur && cand[r + 1][c + 1] === cur) score += 3;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      bestGrid = cand;
    }
  }

  return { size, modules: bestGrid, version: spec.version };
}

export function renderQrSvgDataUrl(text: string): string {
  const { size, modules } = encodeQrMatrix(text);
  const quiet = 3;
  const total = size + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" fill="#111111"/>`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/>${rects.join('')}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
