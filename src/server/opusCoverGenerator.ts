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
import { planCoverBrief } from './coverBriefPlanner';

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

export function hasIndicOrBanglaScript(raw: string): boolean {
  return /[\u0980-\u09FF\u0900-\u097F]/.test(raw || '');
}

/**
 * Sanitizes cover headline text — preserves English ASCII AND Bangla/Devanagari Unicode scripts
 * so Bangla podcast covers render cleanly instead of being stripped.
 */
export function sanitizeEnglishCoverText(raw: string, fallback = 'VIRAL HIGHLIGHT'): string {
  const cleaned = (raw || '')
    .replace(/>>+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (hasIndicOrBanglaScript(cleaned)) {
    const unicodeClean = cleaned
      .replace(/[^\u0980-\u09FF\u0900-\u097FA-Za-z0-9\s'.,:!?|–—-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (unicodeClean.length >= 2) return unicodeClean;
  }
  const asciiAlpha = cleaned
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/[^A-Za-z0-9\s'.,:!?-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
          : words
              .slice(0, 5)
              .join(' ')
              .replace(/^(of|and|but|so|or|to|that|which|in|for|with|at|on|from|as|by|the|a|an)\s+/i, '')
              .replace(/\b(the|a|an|to|and|or|of|in|for|with|we|they|is|are|exactly|really|just|very)$/i, '')
              .replace(/[,:;]+$/, '')
              .trim();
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
# Slide / flat-card rejection (AutoClip _camera_frame: >55% midtones in 25..225)
sm = im.resize((48, 32))
hist = sm.histogram()
midtones = sum(hist[25:226]) / float(48 * 32)
slide_penalty = 0.0 if midtones > 0.55 else -45.0
# Penalize near-black or blown-out frames; reward contrast & crisp detail
luma_penalty = 0.0 if 28.0 <= mean_luma <= 228.0 else -60.0
score = std_luma * 1.1 + edge_mean * 1.6 + luma_penalty + slide_penalty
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

async function sampleBottomBgRgb(framePath: string): Promise<{ r: number; g: number; b: number }> {
  const pyRgb = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB').resize((24, 16), Image.Resampling.BOX)
zone = im.crop((0, 10, 24, 16)).resize((1, 1), Image.Resampling.BOX)
r, g, b = zone.getpixel((0, 0))
print(f"{r},{g},{b}")
`;
  try {
    const { stdout } = await execFileAsync(PYTHON3, ['-c', pyRgb, framePath], { timeout: 6_000 });
    const [r, g, b] = stdout.trim().split(',').map((n) => Number(n) || 0);
    return { r, g, b };
  } catch {
    return { r: 24, g: 22, b: 22 };
  }
}

function getEnvValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0 && trimmed.slice(0, eq).trim() === key) {
          const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          if (val) return val;
        }
      }
    }
  } catch {
    // non-fatal
  }
  return undefined;
}

/**
 * Generates an AutoClip-grade poster cover via Gemini Nano Banana (`gemini-2.5-flash-image`)
 * using the extracted sharp video frame as the reference image.
 * Strictly enforces: keep speaker's exact face/pose/orientation, no extra hands, flat print-ink headline.
 */
async function tryGenerateCoverWithGeminiNanoBanana(params: {
  framePath: string;
  outPath: string;
  headline: string;
  lines: string[];
  aspect: '9:16' | '16:9';
  primaryColor: string;
  accentColor: string;
}): Promise<boolean> {
  const apiKey = getEnvValue('GEMINI_API_KEY');
  if (!apiKey || !params.framePath || !fs.existsSync(params.framePath)) return false;

  const model = getEnvValue('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image';
  const imgB64 = fs.readFileSync(params.framePath).toString('base64');
  const line1 = params.lines[0] || params.headline;
  const line2 = params.lines.slice(1).join(' ');

  const prompt =
    params.aspect === '9:16'
      ? `Create a 9:16 vertical podcast Shorts poster cover from this EXACT reference photo.
CRITICAL FIDELITY RULES:
- Keep the exact same person, face, expression, hair, clothing, microphone, and head orientation from the photo. DO NOT flip horizontally, DO NOT alter the face, DO NOT invent extra hands or objects.
- Frame the speaker cleanly in the lower 62% of the 9:16 canvas with a smooth dark moody studio background fading smoothly behind the top 38%.
- Remove any corner logos or watermarks cleanly.
TYPOGRAPHY (FLAT PRINT INK, NO GLOW, NO DROP SHADOW, NO STROKE, NO BADGE PILLS):
- Top-centered monumental condensed bold uppercase headline above the speaker's head:
  Line 1 (crisp off-white ${params.primaryColor}): "${line1}"
  ${line2 ? `Line 2 (solid ${params.accentColor}): "${line2}"` : ''}
- Clean editorial magazine poster aesthetic (like Andrew Garfield / AutoClip podcast covers).`
      : `Create a 16:9 horizontal YouTube thumbnail from this EXACT reference photo.
CRITICAL FIDELITY RULES:
- Keep the exact same person, face, expression, hair, clothing, microphone, and head orientation on the LEFT half. DO NOT flip horizontally, DO NOT alter the face, DO NOT invent extra hands or objects.
- Smoothly darken the RIGHT half for clean readable headline space.
TYPOGRAPHY (FLAT PRINT INK, NO GLOW, NO DROP SHADOW, NO BADGE PILLS):
- Left-aligned bold headline on the RIGHT half:
  Line 1 (crisp white #FFFFFF): "${line1}"
  ${line2 ? `Line 2 (dark text #0A0E16 inside a solid electric-blue #3B82F6 rectangular highlight bar): "${line2}"` : ''}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35_000);
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: 'image/jpeg', data: imgB64 } },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['IMAGE', 'TEXT'],
            imageConfig: { aspectRatio: params.aspect },
          },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
        };
      }>;
    };
    const imgPart = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!imgPart?.inlineData?.data) return false;
    fs.writeFileSync(params.outPath, Buffer.from(imgPart.inlineData.data, 'base64'));
    return fs.existsSync(params.outPath) && fs.statSync(params.outPath).size > 2000;
  } catch {
    return false;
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
    const sanitizedHl = sanitizeEnglishCoverText(rawHeadline, 'VIRAL HIGHLIGHT').slice(0, 64);
    const isBanglaOrIndic = hasIndicOrBanglaScript(sanitizedHl);
    const headline = isBanglaOrIndic ? sanitizedHl : sanitizedHl.toUpperCase();
    const badgeText = sanitizeEnglishCoverText(params.badgeText || '', '')
      .slice(0, 28)
      .toUpperCase();
    const streamerName = sanitizeEnglishCoverText(params.streamerName || '', '').slice(0, 32);

    // AutoClip-style CoverBrief planning (recipe + verbatim 2-line split + scene-adaptive 2-tone palette)
    const avgBgRgb = chosenFramePath ? await sampleBottomBgRgb(chosenFramePath) : undefined;
    const brief = planCoverBrief({
      headline,
      aspect: aspect.startsWith('16:9') ? '16:9' : '9:16',
      width,
      height,
      avgBgRgb,
    });
    const hexToRgba = (hex: string, a = 255): [number, number, number, number] => {
      const h = hex.replace('#', '');
      return [parseInt(h.slice(0, 2), 16) || 255, parseInt(h.slice(2, 4), 16) || 255, parseInt(h.slice(4, 6), 16) || 255, a];
    };
    const primaryRgba = hexToRgba(brief.primaryColor);
    const accentRgba = hexToRgba(brief.accentColor);
    const linesJson = JSON.stringify(brief.lines.length ? brief.lines : [headline]);

    // 1) Try Gemini Pro Nano Banana (gemini-2.5-flash-image) with reference frame first!
    const usedGemini =
      chosenFramePath && style !== 'minimal-frame'
        ? await tryGenerateCoverWithGeminiNanoBanana({
            framePath: chosenFramePath,
            outPath: coverOutPath,
            headline,
            lines: brief.lines.length ? brief.lines : [headline],
            aspect: aspect.startsWith('16:9') ? '16:9' : '9:16',
            primaryColor: brief.primaryColor,
            accentColor: brief.accentColor,
          })
        : false;

    if (usedGemini) {
      return {
        ok: true,
        coverUrl: `/generated-clips/${path.basename(coverOutPath)}`,
        coverPath: coverOutPath,
        width,
        height,
        chosenTimestampSec,
        headlineUsed: headline,
        style,
        candidates,
      };
    }

    // 2) Fallback: instant local full-bleed Pillow cover renderer
    if (caps.hasPillow) {
      const pyCompose = `
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter

frame_path, out_path = sys.argv[1], sys.argv[2]
w, h = int(sys.argv[3]), int(sys.argv[4])
style, headline, badge, streamer = sys.argv[5], sys.argv[6], sys.argv[7], sys.argv[8]
brief_lines = json.loads(sys.argv[9])
primary_rgba = tuple(json.loads(sys.argv[10]))
accent_rgba = tuple(json.loads(sys.argv[11]))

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
            # No faces detected: FULL-BLEED 9:16 portrait crop (no yellow box, no empty bottom half!)
            new_w = min(sw, int(sh * target_ratio))
            left = max(0, (sw - new_w) // 2)
            cropped = src.crop((left, 0, left + new_w, sh)).resize((w, h), Image.Resampling.LANCZOS)
            # Push speaker slightly down so the top headline sits cleanly above their head
            img = Image.new('RGB', (w, h), (12, 11, 14))
            shift_y = int(h * 0.16)
            top_bg = cropped.filter(ImageFilter.GaussianBlur(radius=max(16, int(w * 0.02))))
            img.paste(top_bg, (0, 0))
            img.paste(cropped.crop((0, 0, w, h - shift_y)), (0, shift_y))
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

# Smooth editorial scrim: TOP scrim for 9:16 portrait poster (AutoClip Samples 1 & 2),
# RIGHT-side scrim for 16:9 landscape thumbnail (AutoClip Sample 3)
if w < h:
    top_scrim_h = int(h * 0.44)
    for row in range(top_scrim_h):
        t = 1.0 - (row / max(1, top_scrim_h))
        alpha = int(235 * (t ** 1.25))
        od.line([(0, row), (w, row)], fill=(12, 11, 14, alpha))
    # Subtle bottom edge vignette
    bot_scrim_h = int(h * 0.14)
    for row in range(bot_scrim_h):
        t = row / max(1, bot_scrim_h)
        alpha = int(95 * (t ** 1.5))
        od.line([(0, h - bot_scrim_h + row), (w, h - bot_scrim_h + row)], fill=(12, 11, 14, alpha))
else:
    right_scrim_w = int(w * 0.56)
    for col in range(right_scrim_w):
        t = col / max(1, right_scrim_w)
        alpha = int(235 * (t ** 1.15))
        x = w - right_scrim_w + col
        od.line([(x, 0), (x, h)], fill=(10, 13, 20, alpha))

def pick_font(size, sample_text=""):
    has_bangla = any('\u0980' <= ch <= '\u09FF' for ch in (sample_text or ""))
    has_deva = any('\u0900' <= ch <= '\u097F' for ch in (sample_text or ""))
    if has_bangla:
        candidates = [
            '/System/Library/Fonts/KohinoorBangla.ttc',
            '/System/Library/Fonts/Supplemental/Bangla Sangam MN.ttc',
            '/System/Library/Fonts/Supplemental/Bangla MN.ttc',
        ]
    elif has_deva:
        candidates = [
            '/System/Library/Fonts/Kohinoor.ttc',
            '/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc',
        ]
    else:
        candidates = [
            '/System/Library/Fonts/Supplemental/Impact.ttf',
            '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
            '/System/Library/Fonts/Helvetica.ttc',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        ]
    for fp in candidates:
        if os.path.exists(fp):
            try:
                idx = 1 if fp.endswith('KohinoorBangla.ttc') or fp.endswith('Kohinoor.ttc') else 0
                return ImageFont.truetype(fp, size, index=idx)
            except Exception:
                try:
                    return ImageFont.truetype(fp, size)
                except Exception:
                    pass
    return ImageFont.load_default()

accent_map = {
    'bold-impact': (accent_rgba, (15, 17, 23, 255), accent_rgba),
    'clean-podcast': ((245, 245, 240, 255), (20, 20, 20, 255), accent_rgba),
    'neon-gaming': ((0, 245, 160, 255), (10, 16, 20, 255), (0, 245, 160, 255)),
    'minimal-frame': ((255, 255, 255, 235), (17, 17, 17, 255), (255, 255, 255, 255)),
}
badge_bg, badge_fg, _ = accent_map.get(style, accent_map['bold-impact'])

pad_x = int(w * 0.07)
max_text_w = int(w * 0.86)
badge_font = pick_font(max(26, int(w * 0.032)), badge)
sub_font = pick_font(max(24, int(w * 0.026)), streamer)

if badge and style != 'bold-impact':
    tb = od.textbbox((0, 0), badge, font=badge_font)
    bw = (tb[2] - tb[0]) + int(w * 0.044)
    bh = (tb[3] - tb[1]) + int(w * 0.024)
    bx, by = pad_x, int(h * 0.055)
    od.rounded_rectangle([bx, by, bx + bw, by + bh], radius=max(8, int(w * 0.01)), fill=badge_bg)
    od.text((bx + int(w * 0.022), by + int(w * 0.009)), badge, font=badge_font, fill=badge_fg)

if style != 'minimal-frame':
    lines = [ln.strip() for ln in brief_lines if ln.strip()][:3] or [headline]
    joined_sample = " ".join(lines)
    if w < h:
        # 9:16 Portrait Poster (Samples 1 & 2): TOP-centered monumental 2-tone condensed headline
        start_sz = int(w * 0.145)
        min_sz = int(w * 0.055)
        hl_font = pick_font(start_sz, joined_sample)
        for sz in range(start_sz, min_sz - 1, -4):
            f_try = pick_font(sz, joined_sample)
            widest = max((od.textbbox((0, 0), ln, font=f_try)[2] - od.textbbox((0, 0), ln, font=f_try)[0]) for ln in lines)
            if widest <= max_text_w:
                hl_font = f_try
                break

        line_metrics = []
        for ln in lines:
            bb = od.textbbox((0, 0), ln, font=hl_font)
            line_metrics.append((ln, bb[2] - bb[0], bb[3] - bb[1], bb[1]))
        gap = int(hl_font.size * 0.10)
        cur_y = int(h * 0.06)
        for idx, (ln, lw, lh, top_off) in enumerate(line_metrics):
            color = primary_rgba if (idx == 0 and len(line_metrics) >= 2) else accent_rgba
            lx = (w - lw) // 2
            od.text((lx, cur_y - top_off), ln, font=hl_font, fill=color)
            cur_y += lh + gap
    else:
        # 16:9 Landscape Thumbnail (Sample 3): RIGHT-side headline + electric-blue pill highlight on line 2
        box_x = int(w * 0.48)
        box_w = int(w * 0.46)
        start_sz = int(h * 0.13)
        min_sz = int(h * 0.055)
        hl_font = pick_font(start_sz, joined_sample)
        for sz in range(start_sz, min_sz - 1, -4):
            f_try = pick_font(sz, joined_sample)
            widest = max((od.textbbox((0, 0), ln, font=f_try)[2] - od.textbbox((0, 0), ln, font=f_try)[0]) for ln in lines)
            if widest <= box_w:
                hl_font = f_try
                break

        line_metrics = []
        for ln in lines:
            bb = od.textbbox((0, 0), ln, font=hl_font)
            line_metrics.append((ln, bb[2] - bb[0], bb[3] - bb[1], bb[1]))
        gap = int(hl_font.size * 0.22)
        total_h = sum(m[2] for m in line_metrics) + gap * max(0, len(line_metrics) - 1)
        cur_y = (h - total_h) // 2
        for idx, (ln, lw, lh, top_off) in enumerate(line_metrics):
            if idx == 1:
                px_pad = max(12, int(w * 0.014))
                py_pad = max(8, int(h * 0.014))
                od.rectangle(
                    [box_x - px_pad, cur_y - py_pad, box_x + lw + px_pad, cur_y + lh + py_pad],
                    fill=(59, 130, 246, 255),
                )
                od.text((box_x, cur_y - top_off), ln, font=hl_font, fill=(10, 14, 22, 255))
            else:
                od.text((box_x, cur_y - top_off), ln, font=hl_font, fill=(255, 255, 255, 255))
            cur_y += lh + gap
elif streamer:
    od.text((pad_x, h - int(h * 0.08)), streamer, font=sub_font, fill=(255, 255, 255, 230))

out = Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB')
out.save(out_path, format='JPEG', quality=94, subsampling=0)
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
          linesJson,
          JSON.stringify(primaryRgba),
          JSON.stringify(accentRgba),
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
