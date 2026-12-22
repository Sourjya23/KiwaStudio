/**
 * Anti-Removal KiwaStudio Free-Tier Watermark
 *
 * Design goals:
 * 1) Brand-new sleek KiwaStudio emblem + wordmark (orange-red `#FF4F18` spark icon
 *    + crisp semi-transparent `KiwaStudio` typography with subtle dark etched outline).
 * 2) Resistant to crop tools & AI static-box watermark removers:
 *    - Primary badge drifts continuously along a smooth Lissajous path across
 *      the safe frame area (`x(t)`, `y(t)`), defeating static `delogo` / temporal
 *      median filters and corner-cropping.
 *    - Secondary subtle ~11% opacity diagonal `KIWASTUDIO` micro-weave across
 *      the frame defeats single-region AI inpainting.
 * 3) Automatically enabled for `free` tier users (`getPlanState().tier === 'free' && !isCreator`),
 *    and automatically omitted for paid / unlimited / creator accounts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PYTHON3, getMediaCapabilities, getWorkDir } from './mediaTools';
import { getPlanState } from './localDb';

const execFileAsync = promisify(execFile);

export function shouldApplyFreeWatermark(explicitOverride?: boolean): boolean {
  if (typeof explicitOverride === 'boolean') return explicitOverride;
  try {
    const plan = getPlanState();
    return plan.tier === 'free' && !plan.isCreator;
  } catch {
    return false;
  }
}

export async function ensureKiwaWatermarkAssets(
  width: number,
  height: number
): Promise<{ badgePath: string; weavePath: string } | null> {
  const caps = await getMediaCapabilities();
  if (!caps.hasPillow) return null;

  const wmDir = getWorkDir('watermark');
  fs.mkdirSync(wmDir, { recursive: true });
  const badgePath = path.join(wmDir, `kiwa_wm_badge_v1_${width}.png`);
  const weavePath = path.join(wmDir, `kiwa_wm_weave_v1_${width}x${height}.png`);

  if (
    fs.existsSync(badgePath) &&
    fs.statSync(badgePath).size > 512 &&
    fs.existsSync(weavePath) &&
    fs.statSync(weavePath).size > 512
  ) {
    return { badgePath, weavePath };
  }

  const pyGen = `
import os, sys
from PIL import Image, ImageDraw, ImageFont

badge_out, weave_out = sys.argv[1], sys.argv[2]
W, H = int(sys.argv[3]), int(sys.argv[4])

def load_font(sz):
    for p in [
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
        '/System/Library/Fonts/Supplemental/Impact.ttf',
        '/System/Library/Fonts/Helvetica.ttc',
    ]:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()

# 1) Primary sleek moving badge (KiwaStudio spark icon + wordmark, ~44% opacity)
bw = max(240, int(min(W, H) * 0.34))
bh = max(64, int(bw * 0.27))
badge = Image.new('RGBA', (bw, bh), (0, 0, 0, 0))
bd = ImageDraw.Draw(badge)

# Frosted pill backing (subtle dark outline so readable on bright & dark scenes)
pill_r = bh // 2
bd.rounded_rectangle([2, 2, bw - 3, bh - 3], radius=pill_r, fill=(14, 16, 22, 92), outline=(255, 255, 255, 78), width=2)

# Geometric orange-red #FF4F18 play-spark emblem on left
pad = max(8, int(bh * 0.16))
ico_d = bh - pad * 2
bd.ellipse([pad, pad, pad + ico_d, pad + ico_d], fill=(255, 79, 24, 165))
# White inner play triangle
tri_x0 = pad + int(ico_d * 0.38)
tri_x1 = pad + int(ico_d * 0.72)
tri_cy = bh // 2
tri_dy = int(ico_d * 0.24)
bd.polygon([(tri_x0, tri_cy - tri_dy), (tri_x0, tri_cy + tri_dy), (tri_x1, tri_cy)], fill=(255, 255, 255, 210))

# Brand wordmark "KiwaStudio"
font_sz = max(18, int(bh * 0.44))
font = load_font(font_sz)
tx = pad + ico_d + max(8, int(bh * 0.16))
tb = bd.textbbox((0, 0), 'KiwaStudio', font=font)
th = tb[3] - tb[1]
ty = (bh - th) // 2 - tb[1] - 1
bd.text((tx + 1, ty + 2), 'KiwaStudio', font=font, fill=(0, 0, 0, 125))
bd.text((tx, ty), 'KiwaStudio', font=font, fill=(255, 255, 255, 168))

badge.save(badge_out)

# 2) Subtle diagonal ghost-weave (~11% opacity) across frame to defeat AI inpainting
weave = Image.new('RGBA', (W, H), (0, 0, 0, 0))
tile_w = max(320, int(W * 0.48))
tile_h = max(120, int(H * 0.16))
tile = Image.new('RGBA', (tile_w, tile_h), (0, 0, 0, 0))
td = ImageDraw.Draw(tile)
wf = load_font(max(18, int(min(W, H) * 0.032)))
td.text((24, tile_h // 3), 'KIWASTUDIO', font=wf, fill=(255, 255, 255, 28))
rot_tile = tile.rotate(24, expand=True, resample=Image.Resampling.BICUBIC)
rw, rh = rot_tile.size
for yy in range(int(H * 0.14), int(H * 0.78), max(220, int(rh * 1.45))):
    for xx in range(int(W * 0.06), int(W * 0.86), max(260, int(rw * 1.15))):
        weave.alpha_composite(rot_tile, (xx, yy))

weave.save(weave_out)
`;

  try {
    await execFileAsync(
      PYTHON3,
      ['-c', pyGen, badgePath, weavePath, String(width), String(height)],
      { timeout: 15_000 }
    );
    if (fs.existsSync(badgePath) && fs.existsSync(weavePath)) {
      return { badgePath, weavePath };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Appends FFmpeg `-i` inputs & overlay filter stages for the anti-removal watermark.
 */
export async function appendAntiRemovalWatermarkFilter(params: {
  inputs: string[];
  nextInputIdx: number;
  lastVideoPad: string;
  filterComplex: string;
  width: number;
  height: number;
}): Promise<{
  nextInputIdx: number;
  lastVideoPad: string;
  filterComplex: string;
  applied: boolean;
}> {
  const assets = await ensureKiwaWatermarkAssets(params.width, params.height);
  if (!assets) {
    return {
      nextInputIdx: params.nextInputIdx,
      lastVideoPad: params.lastVideoPad,
      filterComplex: params.filterComplex,
      applied: false,
    };
  }

  const weaveIdx = params.nextInputIdx;
  const badgeIdx = params.nextInputIdx + 1;
  params.inputs.push('-i', assets.weavePath, '-i', assets.badgePath);

  let fc = params.filterComplex;
  fc += `;${params.lastVideoPad}[${weaveIdx}:v]overlay=0:0[vwm_weave]`;
  // Smooth Lissajous drift across safe middle region (avoids bottom captions & corner crop)
  fc += `;[vwm_weave][${badgeIdx}:v]overlay=x='(W-w)*(0.50+0.34*sin(t*0.52))':y='(H-h)*(0.44+0.26*cos(t*0.37))'[vwm_out]`;

  return {
    nextInputIdx: params.nextInputIdx + 2,
    lastVideoPad: '[vwm_out]',
    filterComplex: fc,
    applied: true,
  };
}
