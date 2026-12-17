/**
 * Phase 5: Auto-Cover / High-CTR Thumbnail Generator
 * - Samples candidate frames across the clip (or uses a user-selected timestamp)
 * - Scores frames for exposure + contrast/sharpness (rejecting black/fade frames)
 * - Composites bold high-CTR headline + badge pill + gradient scrim in 9:16 or 16:9
 * - Saves cover & candidate frames directly into `getPublicClipsDir()` for flat `/generated-clips/*` serving
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG, PYTHON3, getMediaCapabilities, getPublicClipsDir } from './mediaTools';
import { probeMedia } from './opusPerception';
import { sanitizeOsFilename } from './opusWorkflows';

const execFileAsync = promisify(execFile);

export type CoverStylePreset = 'bold-impact' | 'clean-podcast' | 'neon-gaming' | 'minimal-frame';
export type CoverAspect = '9:16' | '16:9' | '9:16-4k' | '16:9-4k';

export interface CoverCandidate {
  timestampSec: number;
  score: number;
  frameUrl?: string;
}

export interface GenerateCoverResult {
  ok: boolean;
  coverUrl?: string;
  coverPath?: string;
  width: number;
  height: number;
  chosenTimestampSec: number;
  headlineUsed: string;
  style: CoverStylePreset;
  candidates: CoverCandidate[];
  error?: string;
}

const COVER_DIMENSIONS: Record<CoverAspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1280, height: 720 },
  '9:16-4k': { width: 2160, height: 3840 },
  '16:9-4k': { width: 3840, height: 2160 },
};

const HOOK_WORDS = /\b(why|how|secret|truth|never|always|billion|million|money|rich|poor|mistake|insane|crazy|real|stop|wait|biggest|rule|trap|broken|changed)\b|[?!]/i;

/**
 * Sanitizes text to clean English-only ASCII words (no non-English scripts or transcript noise).
 */
export function sanitizeEnglishCoverText(raw: string, fallback = 'VIRAL HIGHLIGHT'): string {
  const cleaned = (raw || '')
    .replace(/>>+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const asciiAlpha = cleaned.replace(/[^A-Za-z0-9\s'.,:!?-]/g, ' ').replace(/\s+/g, ' ').trim();
  return asciiAlpha.length >= 3 ? asciiAlpha : fallback;
}

/**
 * Picks a punchy, English-only 3–6 word headline & peak timestamp directly from the clip's captions.
 */
export function deriveEnglishHookHeadline(params: {
  captions?: Array<{ text: string; startSec: number; endSec: number }>;
  hookSummary?: string;
  fallbackTitle?: string;
}): { headline: string; hookTimestampSec?: number } {
  const cues = Array.isArray(params.captions) ? params.captions : [];
  let bestPhrase = '';
  let bestScore = -1;
  let bestTs: number | undefined;

  for (let i = 0; i < cues.length; i += 1) {
    const windowText = cues
      .slice(i, i + 2)
      .map((c) => c.text)
      .join(' ');
    const clean = sanitizeEnglishCoverText(windowText, '');
    if (!clean) continue;
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < 2) continue;

    let score = Math.min(6, words.length) * 2;
    if (HOOK_WORDS.test(clean)) score += 12;
    if (i <= 2) score += 3; // Opening hook bias
    if (score > bestScore) {
      bestScore = score;
      const sentenceStop = clean.search(/[.!?]/);
      const bounded =
        sentenceStop >= 10 && sentenceStop <= 42
          ? clean.slice(0, sentenceStop + 1)
          : words.slice(0, 5).join(' ').replace(/\b(the|a|an|to|and|or|of|in|for|with|we|they|is|are)$/i, '').trim();
      bestPhrase = bounded || words.slice(0, 5).join(' ');
      bestTs = Number(((cues[i].startSec + cues[i].endSec) / 2).toFixed(2));
    }
  }

  if (bestPhrase) {
    return { headline: bestPhrase.toUpperCase(), hookTimestampSec: bestTs };
  }

  const fromHook = sanitizeEnglishCoverText(params.hookSummary || '', '');
  if (fromHook && !/moment|clip/i.test(fromHook)) {
    return { headline: fromHook.split(/\s+/).slice(0, 6).join(' ').toUpperCase() };
  }

  const cleanFallback = sanitizeEnglishCoverText(
    (params.fallbackTitle || '').replace(/Moment\s*[·-]\s*[\d:.]+/i, ''),
    'VIRAL HIGHLIGHT'
  );
  return { headline: cleanFallback.split(/\s+/).slice(0, 6).join(' ').toUpperCase() };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

async function extractRawFrame(
  sourceVideoPath: string,
  timestampSec: number,
  outJpgPath: string
): Promise<boolean> {
  try {
    await execFileAsync(
      FFMPEG,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        timestampSec.toFixed(2),
        '-i',
        sourceVideoPath,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outJpgPath,
      ],
      { timeout: 15_000 }
    );
    return fs.existsSync(outJpgPath) && fs.statSync(outJpgPath).size > 500;
  } catch {
    return false;
  }
}

async function scoreFrameWithPillow(framePath: string): Promise<number> {
  const pyScore = `
import sys
from PIL import Image, ImageStat, ImageFilter
im = Image.open(sys.argv[1]).convert('L').resize((160, 90))
stat = ImageStat.Stat(im)
mean_luma = stat.mean[0]
std_luma = stat.stddev[0]
edges = im.filter(ImageFilter.FIND_EDGES)
edge_mean = ImageStat.Stat(edges).mean[0]
# Penalize near-black or blown-out frames; reward contrast & crisp detail
luma_penalty = 0.0 if 28.0 <= mean_luma <= 228.0 else -60.0
score = std_luma * 1.1 + edge_mean * 1.6 + luma_penalty
print(f"{score:.2f}")
`;
  try {
    const { stdout } = await execFileAsync(PYTHON3, ['-c', pyScore, framePath], { timeout: 8_000 });
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export async function generateAutoCover(params: {
  slug: string;
  sourceVideoPath?: string;
  headline?: string;
  captions?: Array<{ text: string; startSec: number; endSec: number }>;
  hookSummary?: string;
  badgeText?: string;
  streamerName?: string;
  style?: CoverStylePreset;
  aspect?: CoverAspect;
  timestampSec?: number;
  durationSec?: number;
}): Promise<GenerateCoverResult> {
  const style: CoverStylePreset = params.style ?? 'bold-impact';
  const aspect: CoverAspect = params.aspect ?? '9:16-4k';
  const { width, height } = COVER_DIMENSIONS[aspect] ?? COVER_DIMENSIONS['9:16-4k'];
  const safeSlug = sanitizeOsFilename(params.slug || `cover_${Date.now().toString(36)}`).replace(
    /\s+/g,
    '_'
  );

  const derived = deriveEnglishHookHeadline({
    captions: params.captions,
    hookSummary: params.hookSummary,
    fallbackTitle: params.headline,
  });
  const useDerivedHeadline =
    !params.headline ||
    !params.headline.trim() ||
    /Moment\s*[·-]\s*[\d:.]+/i.test(params.headline);

  const pubDir = getPublicClipsDir();
  fs.mkdirSync(pubDir, { recursive: true });
  const coverOutPath = path.join(pubDir, `${safeSlug}_cover.jpg`);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-cover-'));

  try {
    const caps = await getMediaCapabilities();
    const hasLocalVideo = Boolean(params.sourceVideoPath && fs.existsSync(params.sourceVideoPath));

    let durationSec = Math.max(1, params.durationSec || 20);
    if (hasLocalVideo && params.sourceVideoPath) {
      try {
        const probe = await probeMedia(params.sourceVideoPath);
        if (probe.durationSec > 0.5) durationSec = probe.durationSec;
      } catch {
        // Keep provided durationSec fallback
      }
    }

    const candidatePoints = [
      ...(derived.hookTimestampSec !== undefined ? [derived.hookTimestampSec] : []),
      durationSec * 0.22,
      durationSec * 0.48,
      durationSec * 0.74,
    ];
    const uniquePoints: number[] = [];
    for (const pt of candidatePoints) {
      const clamped = clamp(pt, 0.1, Math.max(0.2, durationSec - 0.15));
      if (!uniquePoints.some((u) => Math.abs(u - clamped) < 0.8)) {
        uniquePoints.push(clamped);
      }
      if (uniquePoints.length >= 3) break;
    }

    const candidates: CoverCandidate[] = [];
    let chosenFramePath = '';
    let chosenTimestampSec = clamp(
      params.timestampSec ?? derived.hookTimestampSec ?? durationSec * 0.45,
      0.1,
      Math.max(0.2, durationSec - 0.15)
    );

    if (hasLocalVideo && params.sourceVideoPath) {
      let bestScore = -Infinity;
      for (let i = 0; i < uniquePoints.length; i += 1) {
        const t = uniquePoints[i];
        const candFileName = `${safeSlug}_cand_${i}.jpg`;
        const candPublicPath = path.join(pubDir, candFileName);
        const ok = await extractRawFrame(params.sourceVideoPath, t, candPublicPath);
        if (!ok) continue;

        const baseScore = caps.hasPillow ? await scoreFrameWithPillow(candPublicPath) : 50 - i;
        // Slight relevance bonus if frame is near the spoken English hook timestamp
        const hookBonus =
          derived.hookTimestampSec !== undefined && Math.abs(t - derived.hookTimestampSec) < 1.0
            ? 8
            : 0;
        const score = baseScore + hookBonus;
        candidates.push({
          timestampSec: Number(t.toFixed(2)),
          score: Number(score.toFixed(1)),
          frameUrl: `/generated-clips/${candFileName}`,
        });

        if (params.timestampSec === undefined && score > bestScore) {
          bestScore = score;
          chosenFramePath = candPublicPath;
          chosenTimestampSec = Number(t.toFixed(2));
        }
      }

      if (params.timestampSec !== undefined) {
        const customFrame = path.join(workDir, 'custom_frame.jpg');
        if (await extractRawFrame(params.sourceVideoPath, chosenTimestampSec, customFrame)) {
          chosenFramePath = customFrame;
        }
      }

      if (!chosenFramePath && candidates.length > 0) {
        chosenFramePath = path.join(pubDir, path.basename(candidates[0].frameUrl!));
        chosenTimestampSec = candidates[0].timestampSec;
      }
    }

    const rawHeadline = useDerivedHeadline ? derived.headline : params.headline!;
    const headline = sanitizeEnglishCoverText(rawHeadline, 'VIRAL HIGHLIGHT')
      .slice(0, 64)
      .toUpperCase();
    const badgeText = sanitizeEnglishCoverText(params.badgeText || '', '')
      .slice(0, 28)
      .toUpperCase();
    const streamerName = sanitizeEnglishCoverText(params.streamerName || '', '').slice(0, 32);

    if (caps.hasPillow) {
      const pyCompose = `
import os, sys, textwrap
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter

frame_path, out_path = sys.argv[1], sys.argv[2]
w, h = int(sys.argv[3]), int(sys.argv[4])
style, headline, badge, streamer = sys.argv[5], sys.argv[6], sys.argv[7], sys.argv[8]

if frame_path and os.path.exists(frame_path):
    src = Image.open(frame_path).convert('RGB')
    sw, sh = src.size
    target_ratio = w / h
    src_ratio = sw / max(1, sh)

    faces = []
    try:
        import cv2
        cv_img = cv2.imread(frame_path)
        if cv_img is not None:
            gray = cv2.cvtColor(cv_img, cv2.COLOR_BGR2GRAY)
            cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
            detected = cascade.detectMultiScale(gray, scaleFactor=1.12, minNeighbors=5, minSize=(int(sw * 0.05), int(sh * 0.05)))
            for (fx, fy, fw, fh) in detected:
                faces.append((int(fx + fw / 2), int(fy + fh / 2), int(fw), int(fh)))
            faces.sort(key=lambda f: f[0])
    except Exception:
        faces = []

    if w < h and src_ratio > target_ratio * 1.25:
        # Wide 16:9 frame -> 9:16 portrait: never blind-center-crop faces off!
        if len(faces) >= 2 and (faces[-1][0] - faces[0][0]) > sw * 0.22:
            # Dual-speaker podcast stacked cover (top = left speaker, bottom = right speaker)
            half_h = h // 2
            panel_ratio = w / max(1, half_h)
            crop_h = sh
            crop_w = min(sw, int(crop_h * panel_ratio))
            if crop_w < int(sw * 0.42):
                crop_w = min(sw, int(sw * 0.48))
                crop_h = min(sh, int(crop_w / panel_ratio))

            def crop_around(cx, cy):
                x0 = max(0, min(sw - crop_w, int(cx - crop_w // 2)))
                y0 = max(0, min(sh - crop_h, int(cy - crop_h * 0.38)))
                return src.crop((x0, y0, x0 + crop_w, y0 + crop_h)).resize((w, half_h), Image.Resampling.LANCZOS)

            top_panel = crop_around(faces[0][0], faces[0][1])
            bot_panel = crop_around(faces[-1][0], faces[-1][1])
            img = Image.new('RGB', (w, h), (12, 14, 20))
            img.paste(top_panel, (0, 0))
            img.paste(bot_panel, (0, half_h))
            ImageDraw.Draw(img).rectangle([0, half_h - 4, w, half_h + 4], fill=(248, 219, 82))
        elif len(faces) == 1:
            # Single-speaker: center the 9:16 crop on the detected face
            new_w = min(sw, int(sh * target_ratio))
            cx = faces[0][0]
            left = max(0, min(sw - new_w, int(cx - new_w // 2)))
            img = src.crop((left, 0, left + new_w, sh)).resize((w, h), Image.Resampling.LANCZOS)
        else:
            # No faces detected (or OpenCV unavailable): blurred full-bleed backdrop + uncropped 16:9 center card
            bg_w = int(h * src_ratio)
            bg = src.resize((max(w, bg_w), h), Image.Resampling.LANCZOS)
            bg_left = max(0, (bg.width - w) // 2)
            bg = bg.crop((bg_left, 0, bg_left + w, h)).filter(ImageFilter.GaussianBlur(radius=max(18, int(w * 0.025))))
            img = ImageEnhance.Brightness(bg).enhance(0.48)
            card_w = int(w * 0.94)
            card_h = int(card_w / src_ratio)
            card = src.resize((card_w, card_h), Image.Resampling.LANCZOS)
            card_x = (w - card_w) // 2
            card_y = int((h - card_h) * 0.38)
            ImageDraw.Draw(img).rectangle([card_x - 6, card_y - 6, card_x + card_w + 6, card_y + card_h + 6], fill=(248, 219, 82))
            img.paste(card, (card_x, card_y))
    elif src_ratio > target_ratio:
        new_w = int(sh * target_ratio)
        left = max(0, (sw - new_w) // 2)
        img = src.crop((left, 0, left + new_w, sh)).resize((w, h), Image.Resampling.LANCZOS)
    else:
        new_h = int(sw / target_ratio)
        top = max(0, (sh - new_h) // 2)
        img = src.crop((0, top, sw, top + new_h)).resize((w, h), Image.Resampling.LANCZOS)

    img = ImageEnhance.Contrast(img).enhance(1.10)
    img = ImageEnhance.Color(img).enhance(1.14)
else:
    img = Image.new('RGB', (w, h), (18, 22, 34))
    bg_draw = ImageDraw.Draw(img)
    for y in range(h):
        ratio = y / max(1, h - 1)
        r = int(18 + 38 * ratio)
        g = int(24 + 28 * (1 - ratio))
        b = int(46 + 64 * ratio)
        bg_draw.line([(0, y), (w, y)], fill=(r, g, b))

overlay = Image.new('RGBA', (w, h), (0, 0, 0, 0))
od = ImageDraw.Draw(overlay)

# Gradient scrim at bottom (and subtle top scrim for badge)
scrim_h = int(h * 0.48)
for row in range(scrim_h):
    alpha = int(215 * ((row / max(1, scrim_h)) ** 1.45))
    y = h - scrim_h + row
    od.line([(0, y), (w, y)], fill=(8, 10, 16, alpha))

top_scrim = int(h * 0.16)
for row in range(top_scrim):
    alpha = int(140 * (1.0 - row / max(1, top_scrim)))
    od.line([(0, row), (w, row)], fill=(8, 10, 16, alpha))

def pick_font(size):
    for fp in [
        '/System/Library/Fonts/Supplemental/Impact.ttf',
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
        '/System/Library/Fonts/Helvetica.ttc',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    ]:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                pass
    return ImageFont.load_default()

accent_map = {
    'bold-impact': ((255, 214, 10, 255), (15, 17, 23, 255), (255, 255, 255, 255)),
    'clean-podcast': ((245, 245, 240, 255), (20, 20, 20, 255), (255, 220, 110, 255)),
    'neon-gaming': ((0, 245, 160, 255), (10, 16, 20, 255), (0, 245, 160, 255)),
    'minimal-frame': ((255, 255, 255, 235), (17, 17, 17, 255), (255, 255, 255, 255)),
}
badge_bg, badge_fg, hl_accent = accent_map.get(style, accent_map['bold-impact'])

pad_x = int(w * 0.065)
badge_font = pick_font(max(28, int(w * 0.036)))
hl_font = pick_font(max(46, int(w * 0.068 if w < h else w * 0.056)))
sub_font = pick_font(max(24, int(w * 0.028)))

if badge:
    tb = od.textbbox((0, 0), badge, font=badge_font)
    bw = (tb[2] - tb[0]) + int(w * 0.045)
    bh = (tb[3] - tb[1]) + int(w * 0.028)
    bx, by = pad_x, int(h * 0.055)
    od.rounded_rectangle([bx, by, bx + bw, by + bh], radius=max(10, int(w * 0.012)), fill=badge_bg)
    od.text((bx + int(w * 0.022), by + int(w * 0.011)), badge, font=badge_font, fill=badge_fg)

if style != 'minimal-frame':
    wrapped = textwrap.wrap(headline, width=16 if w < h else 24)[:3]
    line_heights = []
    for ln in wrapped:
        bb = od.textbbox((0, 0), ln, font=hl_font)
        line_heights.append((bb[3] - bb[1]) + 14)
    total_hl_h = sum(line_heights)
    cur_y = h - int(h * 0.11) - total_hl_h
    if streamer:
        od.text((pad_x, cur_y - 44), streamer, font=sub_font, fill=(220, 226, 235, 230))
    for idx, ln in enumerate(wrapped):
        color = hl_accent if idx == 0 else (255, 255, 255, 255)
        od.text((pad_x + 4, cur_y + 4), ln, font=hl_font, fill=(0, 0, 0, 225))
        od.text((pad_x, cur_y), ln, font=hl_font, fill=color)
        cur_y += line_heights[idx]
elif streamer:
    od.text((pad_x, h - int(h * 0.08)), streamer, font=sub_font, fill=(255, 255, 255, 230))

out = Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB')
out.save(out_path, format='JPEG', quality=94)
`;
      await execFileAsync(
        PYTHON3,
        [
          '-c',
          pyCompose,
          chosenFramePath,
          coverOutPath,
          String(width),
          String(height),
          style,
          headline,
          badgeText,
          streamerName,
        ],
        { timeout: 20_000 }
      );
    } else {
      // Pure FFmpeg fallback if Pillow is unavailable
      const inputArgs = chosenFramePath
        ? ['-i', chosenFramePath]
        : ['-f', 'lavfi', '-i', `color=c=#141824:s=${width}x${height}`];
      const safeHl = headline.replace(/[':\\]/g, ' ');
      await execFileAsync(
        FFMPEG,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          ...inputArgs,
          '-frames:v',
          '1',
          '-vf',
          `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},drawbox=x=0:y=${Math.round(height * 0.65)}:w=${width}:h=${Math.round(height * 0.35)}:color=black@0.65:t=fill,drawtext=text='${safeHl}':x=(w-text_w)/2:y=h*0.76:fontsize=${Math.round(width * 0.065)}:fontcolor=yellow`,
          coverOutPath,
        ],
        { timeout: 15_000 }
      );
    }

    return {
      ok: fs.existsSync(coverOutPath),
      coverUrl: `/generated-clips/${path.basename(coverOutPath)}`,
      coverPath: coverOutPath,
      width,
      height,
      chosenTimestampSec,
      headlineUsed: headline,
      style,
      candidates,
    };
  } catch (err) {
    return {
      ok: false,
      width,
      height,
      chosenTimestampSec: 0,
      headlineUsed: 'VIRAL HIGHLIGHT',
      style,
      candidates: [],
      error: err instanceof Error ? err.message : 'Cover generation failed.',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
