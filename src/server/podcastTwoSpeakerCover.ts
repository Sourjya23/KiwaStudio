/**
 * Two-Speaker Podcast Cover Generator (DOAC / Hormozi Studio Style)
 *
 * Automatically activates when a podcast/interview clipping stream is detected
 * (via metadata keywords OR visual multi-speaker detection across frames):
 *  1) Scans candidate frames across the clip using Apple Vision
 *     (`VNDetectFaceRectanglesRequest` + `VNDetectFaceCaptureQualityRequest`)
 *     to locate both speakers (wide 2-shot OR shot/reverse-shot cuts) and
 *     picks each speaker's sharpest, steadiest, highest-resolution pose.
 *  2) Segments each speaker cleanly using Apple Vision
 *     (`VNGeneratePersonSegmentationRequest` .accurate) + CoreImage $4,000 DSLR
 *     prime-lens sharpening into transparent RGBA cutouts.
 *  3) Tries Gemini Nano Banana (`gemini-2.5-flash-image`) with both speaker
 *     reference cuts first; if unavailable/rate-limited, composites a crisp
 *     local Pillow DOAC-style dark studio thumbnail with bold stacked white
 *     typography + vibrant `#E5192B` red highlight box in 16:9 or 9:16.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PYTHON3, getWorkDir } from './mediaTools';

const execFileAsync = promisify(execFile);

export interface DetectedFaceInfo {
  /** Normalized 0..1 bounding box (origin top-left). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Face capture quality 0..1 (higher = sharper, well-lit, front/3-4 steady). */
  quality: number;
  /** Yaw in radians (negative = facing left, positive = facing right). */
  yaw: number;
  /** Mean RGB of upper-torso region below the face for cross-cut speaker clustering. */
  torsoRgb: [number, number, number];
}

export interface FrameVisionAnalysis {
  framePath: string;
  timestampSec: number;
  sharpnessScore: number;
  faces: DetectedFaceInfo[];
}

export interface TwoSpeakerCutResult {
  detectedTwoSpeakers: boolean;
  isPodcastContext: boolean;
  speaker1FramePath?: string;
  speaker1CropBox?: [number, number, number, number]; // normalized [x, y, w, h]
  speaker1FaceCenter?: [number, number]; // normalized [cx, cy]
  speaker1TimestampSec?: number;
  speaker2FramePath?: string;
  speaker2CropBox?: [number, number, number, number]; // normalized [x, y, w, h]
  speaker2FaceCenter?: [number, number]; // normalized [cx, cy]
  speaker2TimestampSec?: number;
  reason: string;
}

const PODCAST_KEYWORDS_RE =
  /\b(podcast|interview|episode|ep\.?\s*\d+|guest|host|diary\s+of\s+a\s+ceo|doac|aspire|joe\s+rogan|jre|huberman|lex\s+fridman|modern\s+wisdom|talk\s+show|conversation|sit\s*down|q\s*&\s*a)\b/i;

export function hasPodcastStreamSignals(params: {
  streamerName?: string;
  headline?: string;
  hookSummary?: string;
  captions?: Array<{ text: string }>;
  style?: string;
}): boolean {
  if (params.style === 'clean-podcast') return true;
  const sampleText = [
    params.streamerName || '',
    params.headline || '',
    params.hookSummary || '',
    ...(params.captions || []).slice(0, 12).map((c) => c.text),
  ].join(' ');
  return PODCAST_KEYWORDS_RE.test(sampleText);
}

const SWIFT_VISION_ANALYZE_SOURCE = `
import Foundation
import Vision
import CoreImage
import AppKit

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: kiwa_vision_analyze <image_path>\\n", stderr)
    exit(2)
}

let inPath = CommandLine.arguments[1]
guard let nsImg = NSImage(contentsOfFile: inPath),
      let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    print("{\\"sharpness\\":0,\\"faces\\":[]}")
    exit(0)
}

let ciImg = CIImage(cgImage: cgImg)
let width = CGFloat(cgImg.width)
let height = CGFloat(cgImg.height)

// Compute quick luminance edge sharpness via CIAreaAverage of laplacian/edges
let ctx = CIContext(options: [.useSoftwareRenderer: false])
var sharpness: Double = 50.0
if let edges = CIFilter(name: "CIEdges", parameters: [kCIInputImageKey: ciImg, kCIInputIntensityKey: 2.0])?.outputImage,
   let avg = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: edges, kCIInputExtentKey: CIVector(cgRect: ciImg.extent)])?.outputImage {
    var pixel = [UInt8](repeating: 0, count: 4)
    ctx.render(avg, toBitmap: &pixel, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
    sharpness = Double(pixel[0]) * 0.299 + Double(pixel[1]) * 0.587 + Double(pixel[2]) * 0.114
}

// Detect faces + capture quality
let rectReq = VNDetectFaceRectanglesRequest()
let qualReq = VNDetectFaceCaptureQualityRequest()
let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
try? handler.perform([rectReq, qualReq])

let qualObs = (qualReq.results as? [VNFaceObservation]) ?? []
let rectObs = (rectReq.results as? [VNFaceObservation]) ?? []
let faces = !qualObs.isEmpty ? qualObs : rectObs

var outFaces: [[String: Any]] = []
for f in faces {
    let bb = f.boundingBox
    // Vision origin is bottom-left; convert to top-left normalized
    let nx = Double(bb.origin.x)
    let ny = Double(1.0 - bb.origin.y - bb.size.height)
    let nw = Double(bb.size.width)
    let nh = Double(bb.size.height)
    if nw < 0.04 || nh < 0.05 { continue }

    let q = Double(f.faceCaptureQuality ?? 0.55)
    let yaw = Double(truncating: f.yaw ?? 0.0)

    // Sample torso color directly below face in CIImage (bottom-left coords)
    let torsoRect = CGRect(
        x: max(0, (bb.origin.x - bb.size.width * 0.25) * width),
        y: max(0, (bb.origin.y - bb.size.height * 0.95) * height),
        width: min(width, bb.size.width * 1.5 * width),
        height: max(8, bb.size.height * 0.75 * height)
    ).intersection(ciImg.extent)

    var tr = 128, tg = 128, tb = 128
    if !torsoRect.isNull, torsoRect.width > 2, torsoRect.height > 2,
       let tAvg = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ciImg, kCIInputExtentKey: CIVector(cgRect: torsoRect)])?.outputImage {
        var px = [UInt8](repeating: 0, count: 4)
        ctx.render(tAvg, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
        tr = Int(px[0]); tg = Int(px[1]); tb = Int(px[2])
    }

    outFaces.append([
        "x": nx, "y": ny, "w": nw, "h": nh,
        "quality": q, "yaw": yaw,
        "torsoRgb": [tr, tg, tb]
    ])
}

let payload: [String: Any] = ["sharpness": sharpness, "faces": outFaces]
if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
   let str = String(data: data, encoding: .utf8) {
    print(str)
} else {
    print("{\\"sharpness\\":0,\\"faces\\":[]}")
}
`;

const SWIFT_CUTOUT_SOURCE = `
import Foundation
import Vision
import CoreImage
import AppKit

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: kiwa_person_cutout <input> <output_rgba.png> [sharpness] [targetLongEdge]\\n", stderr)
    exit(2)
}

let inPath = CommandLine.arguments[1]
let outPath = CommandLine.arguments[2]
let sharpness = CommandLine.arguments.count > 3 ? (Double(CommandLine.arguments[3]) ?? 0.42) : 0.42
let targetLongEdge = CommandLine.arguments.count > 4 ? (Double(CommandLine.arguments[4]) ?? 1800.0) : 1800.0

guard let nsImg = NSImage(contentsOfFile: inPath),
      let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    exit(1)
}

var baseImg = CIImage(cgImage: cgImg)
let origLong = max(baseImg.extent.width, baseImg.extent.height)
if origLong > 0 && abs(origLong - targetLongEdge) > 60 {
    let scale = targetLongEdge / origLong
    if let lanczos = CIFilter(name: "CILanczosScaleTransform") {
        lanczos.setValue(baseImg, forKey: kCIInputImageKey)
        lanczos.setValue(scale, forKey: kCIInputScaleKey)
        lanczos.setValue(1.0, forKey: kCIInputAspectRatioKey)
        if let up = lanczos.outputImage {
            baseImg = up.cropped(to: CGRect(x: 0, y: 0, width: round(baseImg.extent.width * scale), height: round(baseImg.extent.height * scale)))
        }
    }
}

let ctx = CIContext(options: [.useSoftwareRenderer: false])
guard let scaledCg = ctx.createCGImage(baseImg, from: baseImg.extent) else { exit(1) }

let segReq = VNGeneratePersonSegmentationRequest()
segReq.qualityLevel = .accurate
segReq.outputPixelFormat = kCVPixelFormatType_OneComponent8
let handler = VNImageRequestHandler(cgImage: scaledCg, options: [:])
try handler.perform([segReq])

guard let obs = segReq.results?.first as? VNPixelBufferObservation else { exit(1) }
var maskImg = CIImage(cvPixelBuffer: obs.pixelBuffer)
let mx = baseImg.extent.width / max(1, maskImg.extent.width)
let my = baseImg.extent.height / max(1, maskImg.extent.height)
maskImg = maskImg.transformed(by: CGAffineTransform(scaleX: mx, y: my)).cropped(to: baseImg.extent)

// Subtle inward feather to eliminate bright room halo
let eroded = maskImg.applyingFilter("CIMorphologyMinimum", parameters: [kCIInputRadiusKey: 1.5])
    .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 1.6])
    .cropped(to: baseImg.extent)

// DSLR prime-lens crispness + subtle editorial contrast
var fg = baseImg
if let color = CIFilter(name: "CIColorControls") {
    color.setValue(fg, forKey: kCIInputImageKey)
    color.setValue(1.04, forKey: kCIInputContrastKey)
    color.setValue(1.03, forKey: kCIInputSaturationKey)
    color.setValue(0.01, forKey: kCIInputBrightnessKey)
    if let out = color.outputImage { fg = out }
}
if let sharp = CIFilter(name: "CISharpenLuminance") {
    sharp.setValue(fg, forKey: kCIInputImageKey)
    sharp.setValue(sharpness, forKey: kCIInputSharpnessKey)
    sharp.setValue(1.25, forKey: "inputRadius")
    if let out = sharp.outputImage { fg = out }
}

// Composite fg over transparent background using eroded person matte
let clearBg = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: 0)).cropped(to: baseImg.extent)
let blend = CIFilter(name: "CIBlendWithMask", parameters: [
    kCIInputImageKey: fg,
    kCIInputBackgroundImageKey: clearBg,
    kCIInputMaskImageKey: eroded
])
guard let outImg = blend?.outputImage?.cropped(to: baseImg.extent),
      let outCg = ctx.createCGImage(outImg, from: baseImg.extent) else { exit(1) }

let rep = NSBitmapImageRep(cgImage: outCg)
guard let pngData = rep.representation(using: .png, properties: [:]) else { exit(1) }
try pngData.write(to: URL(fileURLWithPath: outPath))
`;

let visionBinPromise: Promise<string | null> | null = null;
let cutoutBinPromise: Promise<string | null> | null = null;

async function ensureSwiftTool(name: string, source: string): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  const binDir = getWorkDir('bin');
  const binPath = path.join(binDir, name);
  const srcPath = path.join(binDir, `${name}.swift`);
  try {
    const existingSrc = fs.existsSync(srcPath) ? fs.readFileSync(srcPath, 'utf8') : '';
    if (fs.existsSync(binPath) && existingSrc === source) return binPath;
    fs.writeFileSync(srcPath, source, 'utf8');
    await execFileAsync('swiftc', ['-O', srcPath, '-o', binPath], { timeout: 60_000 });
    return fs.existsSync(binPath) ? binPath : null;
  } catch {
    return null;
  }
}

function getVisionAnalyzeBin(): Promise<string | null> {
  if (!visionBinPromise) visionBinPromise = ensureSwiftTool('kiwa_vision_analyze', SWIFT_VISION_ANALYZE_SOURCE);
  return visionBinPromise;
}

function getPersonCutoutBin(): Promise<string | null> {
  if (!cutoutBinPromise) cutoutBinPromise = ensureSwiftTool('kiwa_person_cutout', SWIFT_CUTOUT_SOURCE);
  return cutoutBinPromise;
}

export async function analyzeFrameVision(
  framePath: string,
  timestampSec: number
): Promise<FrameVisionAnalysis> {
  const bin = await getVisionAnalyzeBin();
  if (!bin || !fs.existsSync(framePath)) {
    return { framePath, timestampSec, sharpnessScore: 50, faces: [] };
  }
  try {
    const { stdout } = await execFileAsync(bin, [framePath], { timeout: 10_000 });
    const parsed = JSON.parse(stdout.trim()) as {
      sharpness?: number;
      faces?: DetectedFaceInfo[];
    };
    return {
      framePath,
      timestampSec,
      sharpnessScore: Number(parsed.sharpness ?? 50),
      faces: Array.isArray(parsed.faces) ? parsed.faces : [],
    };
  } catch {
    return { framePath, timestampSec, sharpnessScore: 50, faces: [] };
  }
}

function rgbDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function scoreSingleFace(f: DetectedFaceInfo, frameSharpness: number): number {
  const areaBonus = Math.min(25, f.w * f.h * 220);
  const qualityBonus = f.quality * 45;
  const sharpBonus = Math.min(30, frameSharpness * 1.4);
  // Prefer clear 3/4 or frontal poses rather than extreme profile
  const yawPenalty = Math.max(0, (Math.abs(f.yaw) - 0.55) * 28);
  return areaBonus + qualityBonus + sharpBonus - yawPenalty;
}

/**
 * Given analyzed candidate frames from a clip, detects whether two distinct speakers
 * appear (either side-by-side in one wide frame or across alternating camera cuts)
 * and picks each speaker's sharpest, steadiest, highest-res pose/image cut.
 */
export function selectBestTwoSpeakerCuts(
  analyses: FrameVisionAnalysis[],
  isPodcastContext: boolean
): TwoSpeakerCutResult {
  // 1) Check for alternating single-speaker cuts (shot/reverse-shot podcast)
  const singleSpeakerFrames: Array<{
    analysis: FrameVisionAnalysis;
    face: DetectedFaceInfo;
    score: number;
  }> = [];

  // 2) Also track wide 2-speaker frames
  let bestWideFrame: {
    analysis: FrameVisionAnalysis;
    leftFace: DetectedFaceInfo;
    rightFace: DetectedFaceInfo;
    score: number;
  } | null = null;

  for (const a of analyses) {
    if (a.faces.length >= 2) {
      const sorted = [...a.faces].sort((x, y) => x.x - y.x);
      const left = sorted[0];
      const right = sorted[sorted.length - 1];
      const leftCx = left.x + left.w / 2;
      const rightCx = right.x + right.w / 2;
      if (rightCx - leftCx > 0.22) {
        const s = (scoreSingleFace(left, a.sharpnessScore) + scoreSingleFace(right, a.sharpnessScore)) / 2;
        if (!bestWideFrame || s > bestWideFrame.score) {
          bestWideFrame = { analysis: a, leftFace: left, rightFace: right, score: s };
        }
      }
    }
    if (a.faces.length === 1) {
      const face = a.faces[0];
      singleSpeakerFrames.push({
        analysis: a,
        face,
        score: scoreSingleFace(face, a.sharpnessScore),
      });
    }
  }

  // Try clustering single-speaker cuts into Speaker A vs Speaker B by torso color + yaw/position
  if (singleSpeakerFrames.length >= 2) {
    // Seed with the two most distinct frames (max torso RGB distance + yaw contrast)
    let seedA = singleSpeakerFrames[0];
    let seedB = singleSpeakerFrames[0];
    let maxDist = -1;

    for (let i = 0; i < singleSpeakerFrames.length; i++) {
      for (let j = i + 1; j < singleSpeakerFrames.length; j++) {
        const f1 = singleSpeakerFrames[i];
        const f2 = singleSpeakerFrames[j];
        const colorD = rgbDist(f1.face.torsoRgb, f2.face.torsoRgb);
        const yawOpposite = f1.face.yaw * f2.face.yaw < -0.02 ? 32 : 0;
        const posDiff = Math.abs((f1.face.x + f1.face.w / 2) - (f2.face.x + f2.face.w / 2)) * 45;
        const totalD = colorD + yawOpposite + posDiff;
        if (totalD > maxDist) {
          maxDist = totalD;
          seedA = f1;
          seedB = f2;
        }
      }
    }

    // Require genuine visual separation between the two speakers
    const distinctThreshold = isPodcastContext ? 32 : 48;
    if (maxDist >= distinctThreshold) {
      const clusterA: typeof singleSpeakerFrames = [];
      const clusterB: typeof singleSpeakerFrames = [];
      for (const item of singleSpeakerFrames) {
        const dA = rgbDist(item.face.torsoRgb, seedA.face.torsoRgb);
        const dB = rgbDist(item.face.torsoRgb, seedB.face.torsoRgb);
        if (dA <= dB) clusterA.push(item);
        else clusterB.push(item);
      }
      clusterA.sort((x, y) => y.score - x.score);
      clusterB.sort((x, y) => y.score - x.score);

      if (clusterA.length > 0 && clusterB.length > 0) {
        let leftPick = clusterA[0];
        let rightPick = clusterB[0];
        // Place speaker looking right (positive yaw) on left, or left-positioned speaker on left
        if (leftPick.face.yaw < -0.05 && rightPick.face.yaw > 0.05) {
          [leftPick, rightPick] = [rightPick, leftPick];
        } else if (leftPick.face.x > rightPick.face.x + 0.08) {
          [leftPick, rightPick] = [rightPick, leftPick];
        }

        return {
          detectedTwoSpeakers: true,
          isPodcastContext,
          speaker1FramePath: leftPick.analysis.framePath,
          speaker1FaceCenter: [
            leftPick.face.x + leftPick.face.w / 2,
            leftPick.face.y + leftPick.face.h / 2,
          ],
          speaker1TimestampSec: leftPick.analysis.timestampSec,
          speaker2FramePath: rightPick.analysis.framePath,
          speaker2FaceCenter: [
            rightPick.face.x + rightPick.face.w / 2,
            rightPick.face.y + rightPick.face.h / 2,
          ],
          speaker2TimestampSec: rightPick.analysis.timestampSec,
          reason: `Matched 2 distinct speakers across cuts (dist=${maxDist.toFixed(1)}, scores ${leftPick.score.toFixed(1)} & ${rightPick.score.toFixed(1)})`,
        };
      }
    }
  }

  // Fallback to wide 2-speaker frame (crop left half & right half around each face)
  if (bestWideFrame) {
    const { analysis, leftFace, rightFace } = bestWideFrame;
    const midX = (leftFace.x + leftFace.w / 2 + rightFace.x + rightFace.w / 2) / 2;
    const s1CropW = Math.min(0.62, midX + 0.04);
    const s2CropX = Math.max(0.38, midX - 0.04);
    const s2CropW = 1 - s2CropX;
    return {
      detectedTwoSpeakers: true,
      isPodcastContext,
      speaker1FramePath: analysis.framePath,
      speaker1CropBox: [0, 0, s1CropW, 1],
      speaker1FaceCenter: [
        (leftFace.x + leftFace.w / 2) / Math.max(0.1, s1CropW),
        leftFace.y + leftFace.h / 2,
      ],
      speaker1TimestampSec: analysis.timestampSec,
      speaker2FramePath: analysis.framePath,
      speaker2CropBox: [s2CropX, 0, s2CropW, 1],
      speaker2FaceCenter: [
        (rightFace.x + rightFace.w / 2 - s2CropX) / Math.max(0.1, s2CropW),
        rightFace.y + rightFace.h / 2,
      ],
      speaker2TimestampSec: analysis.timestampSec,
      reason: `Matched 2 side-by-side speakers in wide frame @ ${analysis.timestampSec}s`,
    };
  }

  return {
    detectedTwoSpeakers: false,
    isPodcastContext,
    reason: 'Single speaker or insufficient face separation across candidate frames',
  };
}

/**
 * Splits a headline into 2–3 DOAC-style stacked lines and picks the key punchline
 * line index to receive the signature vibrant `#E5192B` red highlight block.
 */
function planDoacHeadlineLines(headline: string): { lines: string[]; highlightIndex: number } {
  const words = (headline || 'VIRAL PODCAST MOMENT').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 2) {
    return { lines: words.length === 2 ? [words[0], words[1]] : [words[0] || 'VIRAL'], highlightIndex: words.length === 2 ? 1 : 0 };
  }
  if (words.length <= 4) {
    const mid = Math.ceil(words.length / 2);
    return {
      lines: [words.slice(0, mid).join(' '), words.slice(mid).join(' ')],
      highlightIndex: 1,
    };
  }
  // 3 balanced lines by character width (e.g. "THEY TOLD ME" / "IT WAS" / "IMPOSSIBLE")
  let bestI = 1;
  let bestJ = 2;
  let bestScore = Infinity;
  for (let i = 1; i < words.length - 1; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const len1 = words.slice(0, i).join(' ').length;
      const len2 = words.slice(i, j).join(' ').length;
      const len3 = words.slice(j).join(' ').length;
      const maxL = Math.max(len1, len2, len3);
      const minL = Math.min(len1, len2, len3);
      // Prefer balanced lines and a punchy middle highlight line
      const score = (maxL - minL) + (len2 > len1 && len2 > len3 ? 3 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestI = i;
        bestJ = j;
      }
    }
  }
  const lines = [
    words.slice(0, bestI).join(' '),
    words.slice(bestI, bestJ).join(' '),
    words.slice(bestJ).join(' '),
  ].filter(Boolean);
  return { lines, highlightIndex: lines.length >= 3 ? 1 : lines.length - 1 };
}

async function prepareSpeakerCutoutPng(params: {
  framePath: string;
  cropBox?: [number, number, number, number];
  outPngPath: string;
  enhanceStrength: number;
  workDir: string;
  tag: string;
}): Promise<string> {
  let inputForCutout = params.framePath;
  if (params.cropBox) {
    const [nx, ny, nw, nh] = params.cropBox;
    const croppedPath = path.join(params.workDir, `${params.tag}_crop.jpg`);
    const pyCrop = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
x0, y0 = int(float(sys.argv[3]) * w), int(float(sys.argv[4]) * h)
cw, ch = int(float(sys.argv[5]) * w), int(float(sys.argv[6]) * h)
im.crop((max(0, x0), max(0, y0), min(w, x0 + cw), min(h, y0 + ch))).save(sys.argv[2], quality=96)
`;
    await execFileAsync(
      PYTHON3,
      ['-c', pyCrop, params.framePath, croppedPath, String(nx), String(ny), String(nw), String(nh)],
      { timeout: 10_000 }
    );
    if (fs.existsSync(croppedPath)) inputForCutout = croppedPath;
  }

  const cutoutBin = await getPersonCutoutBin();
  const sharpness = (0.24 + (params.enhanceStrength / 100) * 0.34).toFixed(2);
  if (cutoutBin) {
    try {
      await execFileAsync(cutoutBin, [inputForCutout, params.outPngPath, sharpness, '1800'], {
        timeout: 20_000,
      });
      if (fs.existsSync(params.outPngPath) && fs.statSync(params.outPngPath).size > 4096) {
        return params.outPngPath;
      }
    } catch {
      // Fallback below
    }
  }
  return inputForCutout;
}

function getEnvValue(key: string): string | undefined {
  if (process.env[key]?.trim()) return process.env[key]!.trim();
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const m = fs.readFileSync(envPath, 'utf8').match(new RegExp(`^${key}=(.+)$`, 'm'));
      if (m?.[1]) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Primary generator: calls Gemini Nano Banana (`gemini-2.5-flash-image` or `GEMINI_IMAGE_MODEL`)
 * with BOTH speakers' sharpest portrait frames + DOAC two-speaker prompt.
 * Produces seamless studio relighting, mic removal, and cinema-grade 16:9 / 9:16 covers.
 */
async function tryGenerateTwoSpeakerWithNanoBanana(params: {
  speaker1FramePath: string;
  speaker2FramePath: string;
  outPath: string;
  aspect: '16:9' | '9:16';
  lines: string[];
  highlightIndex: number;
}): Promise<boolean> {
  const apiKey = getEnvValue('GEMINI_API_KEY');
  if (!apiKey) return false;
  if (!fs.existsSync(params.speaker1FramePath) || !fs.existsSync(params.speaker2FramePath)) {
    return false;
  }

  const model = getEnvValue('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image';
  const img1 = fs.readFileSync(params.speaker1FramePath).toString('base64');
  const img2 = fs.readFileSync(params.speaker2FramePath).toString('base64');

  const linesSpec = params.lines
    .map((ln, idx) =>
      idx === params.highlightIndex
        ? `Line ${idx + 1} (bold white text inside a vibrant red #E5192B highlight rectangle): "${ln}"`
        : `Line ${idx + 1} (bold white text): "${ln}"`
    )
    .join('\n   ');

  const layoutNote =
    params.aspect === '16:9'
      ? `16:9 widescreen YouTube podcast thumbnail. Speaker 1 close-up portrait on the LEFT facing slightly right, Speaker 2 close-up portrait on the RIGHT facing slightly left, with bold stacked centered typography between them (leaving both faces completely unobstructed).`
      : `9:16 vertical Shorts podcast cover. Both speakers' close-up DSLR portraits side-by-side in the lower 62% facing slightly inward, with bold stacked centered typography in the upper 34% above their heads (leaving both faces completely unobstructed).`;

  const prompt = `Create a high-impact ${params.aspect} podcast thumbnail in the exact visual style of Diary of a CEO (DOAC) and Alex Hormozi two-speaker thumbnails, using these two exact speaker reference photos:
- Speaker 1 (Left): first reference photo
- Speaker 2 (Right): second reference photo

Requirements:
1. ${layoutNote}
2. Completely remove the original bright room backgrounds and any microphones/booms, replacing with a dark, moody, textured charcoal-black podcast studio backdrop with subtle soft rim-lighting behind each speaker so they pop cleanly off the dark background.
3. Close-up editorial DSLR portrait framing of both speakers — crisp facial detail, natural skin texture, high contrast, $4000 cinema lens look. Keep their exact likeness, hair, clothing, and expressions from the input photos.
4. Stacked bold condensed sans-serif typography:
   ${linesSpec}
5. Ultra-sharp, clean, zero extra clutter.`;

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inlineData: { mimeType: 'image/jpeg', data: img1 } },
                { inlineData: { mimeType: 'image/jpeg', data: img2 } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: params.aspect },
          },
        }),
        signal: AbortSignal.timeout(35_000),
      }
    );
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
      }>;
    };
    const part = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) return false;
    fs.writeFileSync(params.outPath, Buffer.from(part.inlineData.data, 'base64'));
    return fs.existsSync(params.outPath) && fs.statSync(params.outPath).size > 4096;
  } catch {
    return false;
  }
}

/**
 * Renders the DOAC / Hormozi two-speaker podcast cover (supports both 16:9 and 9:16).
 * Tries Gemini Nano Banana first for seamless studio relighting & mic removal;
 * falls back to local tight face-centered studio vignette + bold red-highlight typography.
 */
export async function renderPodcastTwoSpeakerCover(params: {
  speaker1FramePath: string;
  speaker1CropBox?: [number, number, number, number];
  speaker1FaceCenter?: [number, number];
  speaker2FramePath: string;
  speaker2CropBox?: [number, number, number, number];
  speaker2FaceCenter?: [number, number];
  outPath: string;
  width: number;
  height: number;
  headline: string;
  badgeText?: string;
  enhanceStrength: number;
  workDir: string;
}): Promise<boolean> {
  const { lines, highlightIndex } = planDoacHeadlineLines(params.headline);
  const aspect: '16:9' | '9:16' = params.width >= params.height ? '16:9' : '9:16';

  // 1) Try Nano Banana with both speaker reference frames first!
  const usedNanoBanana = await tryGenerateTwoSpeakerWithNanoBanana({
    speaker1FramePath: params.speaker1FramePath,
    speaker2FramePath: params.speaker2FramePath,
    outPath: params.outPath,
    aspect,
    lines,
    highlightIndex,
  });
  if (usedNanoBanana) return true;
  // 2) Local fallback (when Nano Banana is unavailable/rate-limited):
  // Tight shoulders-up DSLR close-up framing (crops out low mic booms & avoids binary cutout mic holes)
  // with smooth feathered studio vignette + bold DOAC red-highlight typography.
  const sharp1 = params.speaker1FramePath;
  const sharp2 = params.speaker2FramePath;

  const pyComposite = `
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

s1_path, s2_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
w, h = int(sys.argv[4]), int(sys.argv[5])
lines = json.loads(sys.argv[6])
hi_idx = int(sys.argv[7])
badge = sys.argv[8]
strength = int(sys.argv[9])

# 1. Moody dark charcoal studio backdrop with subtle vignette & acoustic panel glow
canvas = Image.new('RGBA', (w, h), (13, 15, 20, 255))
bg_draw = ImageDraw.Draw(canvas)
# Subtle center studio lift
glow = Image.new('RGBA', (w, h), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([int(w * 0.12), int(h * 0.05), int(w * 0.88), int(h * 0.92)], fill=(34, 40, 52, 165))
# Subtle rim lights behind left and right speaker positions
if w >= h:
    gd.ellipse([int(-w * 0.05), int(h * 0.15), int(w * 0.40), int(h * 0.95)], fill=(52, 62, 78, 120))
    gd.ellipse([int(w * 0.60), int(h * 0.15), int(w * 1.05), int(h * 0.95)], fill=(52, 62, 78, 120))
else:
    gd.ellipse([int(-w * 0.08), int(h * 0.34), int(w * 0.56), int(h * 0.98)], fill=(52, 62, 78, 130))
    gd.ellipse([int(w * 0.44), int(h * 0.34), int(w * 1.08), int(h * 0.98)], fill=(52, 62, 78, 130))
glow = glow.filter(ImageFilter.GaussianBlur(radius=max(36, int(min(w, h) * 0.09))))
canvas = Image.alpha_composite(canvas, glow)

def place_speaker(base, sp_path, target_box, face_center, feather_side='none'):
    if not sp_path or not os.path.exists(sp_path):
        return base
    sp = Image.open(sp_path).convert('RGBA')
    sw, sh = sp.size
    tx, ty, tw, th = target_box
    fx, fy = face_center  # normalized 0..1 in full frame

    # Tight shoulders-up DSLR close-up so low mic booms are cropped out and faces pop
    scale = max(tw / max(1, sw * 0.36), th / max(1, sh * 0.62))
    nw, nh = int(sw * scale), int(sh * scale)
    sp = sp.resize((nw, nh), Image.Resampling.LANCZOS)

    # Center horizontally on the speaker's face center, eyes ~32% from top of panel
    face_px_x = int(fx * nw)
    face_px_y = int(fy * nh)
    x0 = max(0, min(nw - tw, face_px_x - tw // 2))
    y0 = max(0, min(nh - th, face_px_y - int(th * 0.34)))
    cropped = sp.crop((x0, y0, x0 + tw, y0 + th))

    # Subtle editorial contrast + studio grade
    rgb = ImageEnhance.Contrast(cropped.convert('RGB')).enhance(1.10)
    rgb = ImageEnhance.Color(rgb).enhance(1.06)
    cropped = rgb.convert('RGBA')

    # Smooth feathered inner & top edge so both portraits melt seamlessly into the dark studio
    alpha = Image.new('L', (tw, th), 255)
    ramp_w = max(24, int(tw * 0.22))
    if feather_side in ('left', 'right'):
        h_mask = Image.new('L', (tw, 1), 255)
        for px in range(ramp_w):
            v = int(255 * ((px / max(1, ramp_w)) ** 1.4))
            if feather_side == 'left':
                h_mask.putpixel((px, 0), v)
            else:
                h_mask.putpixel((tw - 1 - px, 0), v)
        from PIL import ImageChops
        alpha = ImageChops.multiply(alpha, h_mask.resize((tw, th)))
    cropped.putalpha(alpha)

    layer = Image.new('RGBA', base.size, (0, 0, 0, 0))
    layer.paste(cropped, (tx, ty), cropped)
    return Image.alpha_composite(base, layer)

f1_center = json.loads(sys.argv[10])
f2_center = json.loads(sys.argv[11])

if w >= h:
    # 16:9 DOAC Layout: Speaker 1 on left 48%, Speaker 2 on right 48%, feathered blend in center + bold text
    sp_w = int(w * 0.48)
    sp_h = h
    canvas = place_speaker(canvas, s1_path, (0, 0, sp_w, sp_h), f1_center, feather_side='right')
    canvas = place_speaker(canvas, s2_path, (w - sp_w, 0, sp_w, sp_h), f2_center, feather_side='left')
    # Dark center scrim behind typography so text pops cleanly
    scrim = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(scrim)
    sd.rectangle([int(w * 0.26), int(h * 0.22), int(w * 0.74), int(h * 0.94)], fill=(10, 12, 16, 175))
    scrim = scrim.filter(ImageFilter.GaussianBlur(radius=max(32, int(h * 0.08))))
    canvas = Image.alpha_composite(canvas, scrim)
else:
    # 9:16 Shorts Cover DOAC Layout: Bold stacked hook top 34%, both speakers side-by-side in lower 66%
    sp_w = int(w * 0.54)
    sp_h = int(h * 0.68)
    sp_y = h - sp_h
    canvas = place_speaker(canvas, s1_path, (0, sp_y, sp_w, sp_h), f1_center, feather_side='right')
    canvas = place_speaker(canvas, s2_path, (w - sp_w, sp_y, sp_w, sp_h), f2_center, feather_side='left')
    # Top gradient fade so upper typography sits on ultra-clean dark studio negative space
    grad = Image.new('L', (1, h), 0)
    top_end = int(h * 0.42)
    for y in range(top_end):
        alpha = 235 if y < int(h * 0.26) else int(235 * (1 - (y - int(h * 0.26)) / max(1, top_end - int(h * 0.26))))
        grad.putpixel((0, y), alpha)
    top_overlay = Image.new('RGBA', (w, h), (13, 15, 20, 255))
    top_overlay.putalpha(grad.resize((w, h)))
    canvas = Image.alpha_composite(canvas, top_overlay)

# Load condensed bold font (Impact / Arial Black / Helvetica Neue Condensed Bold)
def load_font(sz):
    for p in [
        '/System/Library/Fonts/Supplemental/Impact.ttf',
        '/System/Library/Fonts/Supplemental/Arial Black.ttf',
        '/System/Library/Fonts/Helvetica.ttc',
    ]:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()

draw = ImageDraw.Draw(canvas)
max_text_w = int(w * (0.34 if w >= h else 0.88))
font_size = int(h * (0.105 if w >= h else 0.072))
font = load_font(font_size)
while font_size > 24:
    font = load_font(font_size)
    widest = max((draw.textbbox((0, 0), ln, font=font)[2] for ln in lines), default=100)
    if widest <= max_text_w:
        break
    font_size -= 4

line_boxes = [draw.textbbox((0, 0), ln, font=font) for ln in lines]
line_heights = [max(10, b[3] - b[1]) for b in line_boxes]
line_gap = max(10, int(font_size * 0.24))
total_h = sum(line_heights) + line_gap * max(0, len(lines) - 1)

cur_y = (h - total_h) // 2 if w >= h else int(h * 0.085)

for idx, ln in enumerate(lines):
    b = line_boxes[idx]
    lw = b[2] - b[0]
    lh = b[3] - b[1]
    lx = (w - lw) // 2 - b[0]
    ly = cur_y - b[1]

    if idx == hi_idx:
        pad_x = max(14, int(font_size * 0.22))
        pad_y = max(8, int(font_size * 0.14))
        rx0 = (w - lw) // 2 - pad_x
        ry0 = cur_y - pad_y
        rx1 = (w + lw) // 2 + pad_x
        ry1 = cur_y + lh + pad_y
        draw.rectangle([rx0, ry0, rx1, ry1], fill=(229, 25, 43, 255))
    else:
        # Subtle crisp drop shadow for legibility
        draw.text((lx + 3, ly + 4), ln, font=font, fill=(0, 0, 0, 180))

    draw.text((lx, ly), ln, font=font, fill=(255, 255, 255, 255))
    cur_y += lh + line_gap

# Optional small DOAC-style top-left badge pill
if badge and w >= h:
    bf = load_font(max(18, int(h * 0.032)))
    bb = draw.textbbox((0, 0), badge, font=bf)
    bw, bh = bb[2] - bb[0], bb[3] - bb[1]
    bx, by = int(w * 0.03), int(h * 0.04)
    draw.rectangle([bx, by, bx + bw + 20, by + bh + 14], fill=(255, 255, 255, 255))
    draw.text((bx + 10 - bb[0], by + 7 - bb[1]), badge, font=bf, fill=(13, 15, 20, 255))

out_rgb = canvas.convert('RGB')
if strength > 0:
    sharp_amt = 1.08 + (strength / 100.0) * 0.22
    out_rgb = ImageEnhance.Sharpness(out_rgb).enhance(sharp_amt)
out_rgb.save(out_path, quality=96, subsampling=0)
`;

  try {
    await execFileAsync(
      PYTHON3,
      [
        '-c',
        pyComposite,
        sharp1,
        sharp2,
        params.outPath,
        String(params.width),
        String(params.height),
        JSON.stringify(lines),
        String(highlightIndex),
        params.badgeText || '',
        String(params.enhanceStrength),
        JSON.stringify(params.speaker1FaceCenter || [0.5, 0.35]),
        JSON.stringify(params.speaker2FaceCenter || [0.5, 0.35]),
      ],
      { timeout: 25_000 }
    );
    return fs.existsSync(params.outPath) && fs.statSync(params.outPath).size > 4096;
  } catch {
    return false;
  }
}
