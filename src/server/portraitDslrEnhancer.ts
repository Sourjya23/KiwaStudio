/**
 * Portrait DSLR & Overall 4K Image Enhancer
 *
 * Uses macOS Apple Neural Engine (`Vision.VNGeneratePersonSegmentationRequest` .accurate)
 * + GPU `CoreImage` filters to:
 *  1) Cleanly upscale sub-4K frames via Lanczos without jagged ringing
 *  2) Segment the speaker with a clean inward-feathered edge matte (zero halo glow)
 *  3) Apply natural $4,000 DSLR prime-lens crispness (single-pass luminance sharpen +
 *     subtle micro-contrast, natural photographic skin tones — never oversaturated HDR)
 *  4) Apply smooth optical f/1.4 portrait bokeh blur to the background layer only
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PYTHON3, getMediaCapabilities, getWorkDir } from './mediaTools';

const execFileAsync = promisify(execFile);

export interface DslrPortraitOptions {
  /** Overall 4K sharpen & DSLR enhance strength 0..100 (default 75). */
  enhanceStrength?: number;
  /** Background bokeh blur radius override in pixels (auto-scaled from enhanceStrength if omitted). */
  blurRadius?: number;
  /** Foreground DSLR lens sharpening amount 0..1.0. */
  sharpness?: number;
  /** Foreground studio contrast multiplier (photographic 1.00..1.08). */
  contrast?: number;
  /** Foreground natural color multiplier (1.00..1.08). */
  saturation?: number;
}

export interface DslrPortraitResult {
  ok: boolean;
  outputPath: string;
  method: 'apple-vision-dslr' | 'pillow-portrait' | 'passthrough';
  maskConfidenceOk: boolean;
  enhanceStrength: number;
  durationMs: number;
  error?: string;
}

const SWIFT_DSLR_SOURCE = `
import Foundation
import Vision
import CoreImage
import AppKit

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: kiwa_dslr_portrait <input> <output> [blurRadius] [sharpness] [contrast] [saturation] [overallSharp] [targetLongEdge]\\n", stderr)
    exit(2)
}

let inPath = CommandLine.arguments[1]
let outPath = CommandLine.arguments[2]
let blurRadius = CommandLine.arguments.count > 3 ? (Double(CommandLine.arguments[3]) ?? 14.0) : 14.0
let sharpness = CommandLine.arguments.count > 4 ? (Double(CommandLine.arguments[4]) ?? 0.36) : 0.36
let fgContrast = CommandLine.arguments.count > 5 ? (Double(CommandLine.arguments[5]) ?? 1.03) : 1.03
let fgSaturation = CommandLine.arguments.count > 6 ? (Double(CommandLine.arguments[6]) ?? 1.03) : 1.03
let overallSharp = CommandLine.arguments.count > 7 ? (Double(CommandLine.arguments[7]) ?? 0.25) : 0.25
let targetLongEdge = CommandLine.arguments.count > 8 ? (Double(CommandLine.arguments[8]) ?? 2160.0) : 2160.0

let inUrl = URL(fileURLWithPath: inPath)
guard let rawInput = CIImage(contentsOf: inUrl) else {
    fputs("Failed to load input image\\n", stderr)
    exit(3)
}

// 0. Gentle noise-safe Lanczos resize toward crisp portrait/4K resolution
let origMax = max(rawInput.extent.width, rawInput.extent.height)
var ciInput = rawInput
if targetLongEdge > origMax * 1.05 && origMax > 100.0 {
    let upScale = min(2.0, targetLongEdge / origMax)
    ciInput = rawInput.applyingFilter("CILanczosScaleTransform", parameters: [
        kCIInputScaleKey: upScale,
        kCIInputAspectRatioKey: 1.0
    ])
}

let extent = ciInput.extent
let ciContext = CIContext(options: [.useSoftwareRenderer: false, .highQualityDownsample: true])

// 1. Detect person segmentation matte using Apple Neural Engine (.accurate)
var maskImage: CIImage? = nil
let req = VNGeneratePersonSegmentationRequest()
req.qualityLevel = .accurate
req.outputPixelFormat = kCVPixelFormatType_OneComponent8

let handler = VNImageRequestHandler(ciImage: ciInput, options: [:])
do {
    try handler.perform([req])
    if let obs = req.results?.first as? VNPixelBufferObservation {
        let rawMask = CIImage(cvPixelBuffer: obs.pixelBuffer)
        let sx = extent.width / max(1.0, rawMask.extent.width)
        let sy = extent.height / max(1.0, rawMask.extent.height)
        let scaledMask = rawMask
            .applyingFilter("CILanczosScaleTransform", parameters: [
                kCIInputScaleKey: sy,
                kCIInputAspectRatioKey: sx / max(0.0001, sy)
            ])
            .cropped(to: extent)
        // Erode edge slightly inward before subtle 1.4px feather so fur/hair have ZERO bright halos
        let eroded = scaledMask
            .clampedToExtent()
            .applyingFilter("CIMorphologyMinimum", parameters: [kCIInputRadiusKey: 1.2])
        maskImage = eroded
            .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 1.5])
            .cropped(to: extent)
    }
} catch {
    maskImage = nil
}

// 2. Single-pass optical DSLR look (natural skin tones, fine luminance micro-detail, zero HDR halos)
var fg = ciInput
fg = fg.applyingFilter("CIHighlightShadowAdjust", parameters: [
    "inputHighlightAmount": 0.96,
    "inputShadowAmount": 0.06
])
fg = fg.applyingFilter("CIColorControls", parameters: [
    kCIInputContrastKey: fgContrast,
    kCIInputSaturationKey: fgSaturation,
    kCIInputBrightnessKey: 0.0
])
fg = fg.applyingFilter("CIVibrance", parameters: [
    "inputAmount": 0.05
])
if sharpness > 0.04 {
    fg = fg.applyingFilter("CISharpenLuminance", parameters: [
        kCIInputSharpnessKey: min(0.65, sharpness),
        kCIInputRadiusKey: 1.1
    ])
    fg = fg.applyingFilter("CIUnsharpMask", parameters: [
        kCIInputRadiusKey: 0.85,
        kCIInputIntensityKey: min(0.38, sharpness * 0.55)
    ])
}

let finalImg: CIImage
if let mask = maskImage, blurRadius >= 2.0 {
    // 3. Background layer: creamy natural f/1.8 lens bokeh without muddy dark corners
    var bg = ciInput
        .clampedToExtent()
        .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: blurRadius])
        .cropped(to: extent)

    bg = bg.applyingFilter("CIColorControls", parameters: [
        kCIInputContrastKey: 0.99,
        kCIInputSaturationKey: 0.94,
        kCIInputBrightnessKey: -0.025
    ])
    if overallSharp > 0.05 {
        // Gentle edge texture retention so 4K slider sharpens architectural bokeh highlights naturally
        bg = bg.applyingFilter("CIUnsharpMask", parameters: [
            kCIInputRadiusKey: 1.0,
            kCIInputIntensityKey: min(0.18, overallSharp * 0.25)
        ])
    }

    finalImg = fg.applyingFilter("CIBlendWithMask", parameters: [
        kCIInputBackgroundImageKey: bg,
        kCIInputMaskImageKey: mask
    ]).cropped(to: extent)
    print("OK:apple-vision-dslr")
} else {
    var whole = fg
    if overallSharp > 0.04 && sharpness <= 0.04 {
        whole = whole.applyingFilter("CISharpenLuminance", parameters: [
            kCIInputSharpnessKey: min(0.60, overallSharp),
            kCIInputRadiusKey: 1.1
        ])
    }
    finalImg = whole.cropped(to: extent)
    print(maskImage != nil ? "OK:apple-vision-dslr" : "OK:apple-vision-no-person")
}

guard let cgOut = ciContext.createCGImage(finalImg, from: extent) else {
    fputs("Failed to render CGImage\\n", stderr)
    exit(4)
}
let rep = NSBitmapImageRep(cgImage: cgOut)
guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.95]) else {
    fputs("Failed to encode JPEG\\n", stderr)
    exit(5)
}
try jpegData.write(to: URL(fileURLWithPath: outPath))
`;

let compiledBinaryPromise: Promise<string | null> | null = null;

async function getCompiledDslrBinary(): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  if (compiledBinaryPromise) return compiledBinaryPromise;

  compiledBinaryPromise = (async () => {
    try {
      const toolsDir = getWorkDir('tools');
      const srcPath = path.join(toolsDir, 'kiwa_dslr_portrait.swift');
      const binPath = path.join(toolsDir, 'kiwa_dslr_portrait_v4');

      if (fs.existsSync(binPath)) return binPath;

      fs.writeFileSync(srcPath, SWIFT_DSLR_SOURCE, 'utf8');
      const swiftCache = path.join(os.tmpdir(), 'kiwa-swift-cache');
      const clangCache = path.join(os.tmpdir(), 'kiwa-clang-cache');
      fs.mkdirSync(swiftCache, { recursive: true });
      fs.mkdirSync(clangCache, { recursive: true });

      await execFileAsync(
        'swiftc',
        ['-O', '-module-cache-path', swiftCache, srcPath, '-o', binPath],
        {
          timeout: 60_000,
          env: {
            ...process.env,
            CLANG_MODULE_CACHE_PATH: clangCache,
          },
        }
      );
      return fs.existsSync(binPath) ? binPath : null;
    } catch {
      return null;
    }
  })();

  return compiledBinaryPromise;
}

/**
 * Natural 4K portrait optical enhancement: subtle single-pass luminance sharpening,
 * natural photographic tone (no HDR distortion), and clean f/1.8 bokeh background separation.
 */
export async function enhanceImageDslrPortrait(
  inputPath: string,
  outputPath: string,
  options: DslrPortraitOptions = {}
): Promise<DslrPortraitResult> {
  const startTs = Date.now();
  const enhanceStrength = Math.max(0, Math.min(100, Math.round(options.enhanceStrength ?? 75)));
  const s = enhanceStrength / 100;

  if (!inputPath || !fs.existsSync(inputPath)) {
    return {
      ok: false,
      outputPath,
      method: 'passthrough',
      maskConfidenceOk: false,
      enhanceStrength,
      durationMs: 0,
      error: 'Input frame missing.',
    };
  }

  if (enhanceStrength === 0) {
    fs.copyFileSync(inputPath, outputPath);
    return {
      ok: true,
      outputPath,
      method: 'passthrough',
      maskConfidenceOk: false,
      enhanceStrength: 0,
      durationMs: Date.now() - startTs,
    };
  }

  // Photographic calibrated curves (no baked saturation or black outline halos)
  const blurRadius = options.blurRadius ?? Number((3 + 13 * s).toFixed(1));
  const sharpness = options.sharpness ?? Number((0.10 + 0.38 * s).toFixed(2));
  const overallSharp = Number((0.08 + 0.32 * s).toFixed(2));
  const contrast = options.contrast ?? Number((1.00 + 0.045 * s).toFixed(3));
  const saturation = options.saturation ?? Number((1.00 + 0.045 * s).toFixed(3));
  const targetLongEdge = enhanceStrength >= 70 ? 2160 : 1600;

  // 1) Try native macOS Apple Vision + CoreImage 4K DSLR enhancer
  const bin = await getCompiledDslrBinary();
  if (bin) {
    try {
      const { stdout } = await execFileAsync(
        bin,
        [
          inputPath,
          outputPath,
          blurRadius.toFixed(1),
          sharpness.toFixed(2),
          contrast.toFixed(3),
          saturation.toFixed(3),
          overallSharp.toFixed(2),
          String(targetLongEdge),
        ],
        { timeout: 25_000 }
      );
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 2048) {
        return {
          ok: true,
          outputPath,
          method: 'apple-vision-dslr',
          maskConfidenceOk: stdout.includes('apple-vision-dslr'),
          enhanceStrength,
          durationMs: Date.now() - startTs,
        };
      }
    } catch {
      // Fall through cleanly to Pillow 4K sharpen + portrait enhancement
    }
  }

  // 2) Cross-platform Pillow overall 4K sharpen + natural portrait bokeh fallback
  const caps = await getMediaCapabilities();
  if (caps.hasPillow) {
    const pyPortrait = `
import sys
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

in_path, out_path = sys.argv[1], sys.argv[2]
blur_r = float(sys.argv[3])
strength = float(sys.argv[4]) / 100.0
target_edge = int(sys.argv[5])

im = Image.open(in_path).convert('RGB')
w, h = im.size
long_edge = max(w, h)
if target_edge > long_edge * 1.05 and long_edge > 100:
    scale = min(2.0, target_edge / float(long_edge))
    im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
    w, h = im.size

# Subtle natural sharpening without oversharpen halos
base_sharp = im.filter(ImageFilter.UnsharpMask(radius=1.0, percent=int(25 + 65 * strength), threshold=3))

bg = base_sharp.filter(ImageFilter.GaussianBlur(radius=max(2.0, blur_r * 0.65)))
bg = ImageEnhance.Brightness(bg).enhance(1.0 - 0.04 * strength)

fg = ImageEnhance.Contrast(base_sharp).enhance(1.0 + 0.04 * strength)
fg = ImageEnhance.Color(fg).enhance(1.0 + 0.04 * strength)

mask = Image.new('L', (w, h), 0)
draw = ImageDraw.Draw(mask)
draw.ellipse([int(w * 0.14), int(h * 0.04), int(w * 0.86), int(h * 0.96)], fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(radius=max(18, int(min(w, h) * 0.08))))

out = Image.composite(fg, bg, mask)
out.save(out_path, format='JPEG', quality=95, subsampling=0)
`;
    try {
      await execFileAsync(
        PYTHON3,
        [
          '-c',
          pyPortrait,
          inputPath,
          outputPath,
          String(blurRadius),
          String(enhanceStrength),
          String(targetLongEdge),
        ],
        { timeout: 15_000 }
      );
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 2048) {
        return {
          ok: true,
          outputPath,
          method: 'pillow-portrait',
          maskConfidenceOk: false,
          enhanceStrength,
          durationMs: Date.now() - startTs,
        };
      }
    } catch {
      // Fall through cleanly
    }
  }

  fs.copyFileSync(inputPath, outputPath);
  return {
    ok: true,
    outputPath,
    method: 'passthrough',
    maskConfidenceOk: false,
    enhanceStrength,
    durationMs: Date.now() - startTs,
  };
}
