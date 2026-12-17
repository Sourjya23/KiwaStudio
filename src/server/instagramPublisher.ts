/**
 * Instagram Reels 1-Click Publisher & Reach-Optimized Caption/Hashtag Generator
 * - Generates English-only hook captions + engagement CTA + niche/reach hashtags from clip transcript
 * - Persists linked Instagram Business/Creator credentials locally in `getWorkDir('secrets')`
 * - Supports Resumable Graph API upload (`rupload.facebook.com`) for local edited MP4s,
 *   custom 4K cover attachment (via public `cover_url` or `thumb_offset`), and Preflight Dry-Run
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getPublicClipsDir, getWorkDir } from './mediaTools';

const execFileAsync = promisify(execFile);
import { generateAutoCover } from './opusCoverGenerator';
import { draftHookCardOptions, generatePlatformPostBundle } from './hookCopyDrafter';
export { draftHookCardOptions, generatePlatformPostBundle, type HookCardDraft, type PlatformPostBundle } from './hookCopyDrafter';
import { renderFormattedClip } from './opusEngine';
import type { AspectMode, CaptionStyle, ReframeLayoutMode, VideoFilterConfig, WordCue } from '../types';

export interface InstagramAccountConfig {
  connected: boolean;
  igUserId?: string;
  username?: string;
  accessToken?: string;
  publicBaseUrl?: string;
  connectedAt?: number;
}

export interface InstagramPostCopy {
  caption: string;
  hashtags: string[];
  hookLine: string;
}

export interface InstagramPublishResult {
  ok: boolean;
  dryRun?: boolean;
  mediaId?: string;
  permalink?: string;
  containerId?: string;
  renderedVideoUrl?: string;
  coverUrl?: string;
  postCaption: string;
  hashtags: string[];
  statusMessage: string;
  error?: string;
}

function getInstagramConfigPath(): string {
  return path.join(getWorkDir('secrets'), 'instagram_account.json');
}

export function getInstagramConnectionStatus(): Omit<InstagramAccountConfig, 'accessToken'> & {
  hasToken: boolean;
} {
  const cfgPath = getInstagramConfigPath();
  if (!fs.existsSync(cfgPath)) {
    return { connected: false, hasToken: false };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as InstagramAccountConfig;
    return {
      connected: Boolean(raw.connected && raw.accessToken && raw.igUserId),
      igUserId: raw.igUserId,
      username: raw.username,
      publicBaseUrl: raw.publicBaseUrl,
      connectedAt: raw.connectedAt,
      hasToken: Boolean(raw.accessToken),
    };
  } catch {
    return { connected: false, hasToken: false };
  }
}

function readFullInstagramConfig(): InstagramAccountConfig {
  const cfgPath = getInstagramConfigPath();
  if (!fs.existsSync(cfgPath)) return { connected: false };
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as InstagramAccountConfig;
  } catch {
    return { connected: false };
  }
}

export function disconnectInstagramAccount(): { ok: boolean } {
  const cfgPath = getInstagramConfigPath();
  if (fs.existsSync(cfgPath)) {
    fs.unlinkSync(cfgPath);
  }
  return { ok: true };
}

/**
 * Validates and saves an Instagram Business/Creator Graph API token (+ resolves IG User ID if needed).
 */
export async function connectInstagramAccount(params: {
  accessToken: string;
  igUserId?: string;
  username?: string;
  publicBaseUrl?: string;
}): Promise<Omit<InstagramAccountConfig, 'accessToken'> & { ok: boolean; error?: string }> {
  const token = (params.accessToken || '').trim();
  if (!token) {
    return { ok: false, connected: false, error: 'Instagram Access Token is required.' };
  }

  let igUserId = (params.igUserId || '').trim();
  let username = (params.username || '').trim();
  let diagnosticHint = '';

  // Attempt live Meta Graph API verification / IG Business Account auto-discovery
  try {
    if (!igUserId) {
      const pagesResp = await fetch(
        `https://graph.facebook.com/v21.0/me/accounts?fields=name,instagram_business_account{id,username}&access_token=${encodeURIComponent(token)}`
      );
      const pagesJson = (await pagesResp.json().catch(() => ({}))) as {
        data?: Array<{ name?: string; instagram_business_account?: { id?: string; username?: string } }>;
        error?: { message?: string };
      };
      if (pagesResp.ok) {
        const found = pagesJson.data?.find((p) => p.instagram_business_account?.id);
        if (found?.instagram_business_account?.id) {
          igUserId = found.instagram_business_account.id;
          username = username || found.instagram_business_account.username || '';
        } else if (Array.isArray(pagesJson.data)) {
          diagnosticHint =
            pagesJson.data.length === 0
              ? 'Token returned 0 Facebook Pages (grant pages_show_list & link your IG Creator/Business account to a Facebook Page).'
              : `Found ${pagesJson.data.length} Facebook Page(s), none linked to an Instagram Professional (Creator/Business) account.`;
        }
      } else if (pagesJson.error?.message) {
        diagnosticHint = pagesJson.error.message;
      }
    }

    // Fallback for "Instagram API with Instagram Login" tokens (`graph.instagram.com/me`)
    if (!igUserId) {
      for (const fields of ['user_id,id,username', 'id,username']) {
        const igMeResp = await fetch(
          `https://graph.instagram.com/v21.0/me?fields=${fields}&access_token=${encodeURIComponent(token)}`
        );
        if (igMeResp.ok) {
          const igMe = (await igMeResp.json().catch(() => ({}))) as {
            user_id?: string;
            id?: string;
            username?: string;
          };
          if (igMe.user_id || igMe.id) {
            igUserId = igMe.user_id || igMe.id || '';
            username = username || igMe.username || '';
            break;
          }
        }
      }
    }

    if (igUserId && !username) {
      const igResp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}?fields=username&access_token=${encodeURIComponent(token)}`
      );
      if (igResp.ok) {
        const igJson = (await igResp.json()) as { username?: string };
        if (igJson.username) username = igJson.username;
      }
    }
  } catch (err) {
    diagnosticHint = err instanceof Error ? err.message : diagnosticHint;
  }

  if (!igUserId) {
    return {
      ok: false,
      connected: false,
      error: diagnosticHint
        ? `Could not auto-detect IG Account: ${diagnosticHint}`
        : 'Could not auto-detect Instagram Business Account ID from token. Enter your IG User ID alongside a valid Instagram Graph API token.',
    };
  }

  const record: InstagramAccountConfig = {
    connected: true,
    igUserId,
    username: username || `ig_${igUserId.slice(-6)}`,
    accessToken: token,
    publicBaseUrl: params.publicBaseUrl?.trim().replace(/\/+$/, '') || undefined,
    connectedAt: Date.now(),
  };
  fs.writeFileSync(getInstagramConfigPath(), JSON.stringify(record, null, 2), 'utf8');

  return {
    ok: true,
    connected: true,
    igUserId: record.igUserId,
    username: record.username,
    publicBaseUrl: record.publicBaseUrl,
    connectedAt: record.connectedAt,
  };
}

/**
 * Generates an English-only high-reach Instagram Reels caption + targeted hashtags from clip speech.
 */
export function generateInstagramPostCopy(params: {
  title?: string;
  captions?: WordCue[];
  streamerName?: string;
  hookSummary?: string;
  creditAttribution?: string;
}): InstagramPostCopy {
  const bundle = generatePlatformPostBundle(params);
  return {
    caption: bundle.instagram.caption,
    hashtags: bundle.instagram.hashtags,
    hookLine: bundle.instagram.hookLine,
  };
}

/**
 * 1-Click Instagram Reels Publisher:
 *  1) Ensures edited MP4 (aspect/subtitles/polish) & 4K English cover exist
 *  2) Builds English reach caption + hashtags
 *  3) In `dryRun` returns the verified publish bundle; otherwise uploads via Meta Resumable Upload & publishes
 */
export async function publishReelToInstagram(params: {
  clipId: string;
  sourceVideoPath: string;
  existingCoverPath?: string;
  title?: string;
  streamerName?: string;
  captions?: WordCue[];
  captionStyle?: CaptionStyle;
  aspectMode?: AspectMode;
  reframeMode?: ReframeLayoutMode;
  videoFilter?: VideoFilterConfig;
  customCaption?: string;
  customHashtags?: string[];
  creditAttribution?: string;
  coverTimestampSec?: number;
  dryRun?: boolean;
}): Promise<InstagramPublishResult> {
  const generatedCopy = generateInstagramPostCopy({
    title: params.title,
    captions: params.captions,
    streamerName: params.streamerName,
    creditAttribution: params.creditAttribution,
  });

  const hashtags = params.customHashtags?.length ? params.customHashtags : generatedCopy.hashtags;
  const postCaption =
    params.customCaption && params.customCaption.trim().length > 0
      ? params.customCaption.trim()
      : generatedCopy.caption;

  if (!params.sourceVideoPath || !fs.existsSync(params.sourceVideoPath)) {
    return {
      ok: false,
      postCaption,
      hashtags,
      statusMessage: 'Source MP4 not found locally.',
      error: 'Cut or render the clip MP4 locally before publishing to Instagram.',
    };
  }

  // 1) Ensure properly edited Reel MP4 (aspect + burned captions + filters)
  let finalVideoPath = params.sourceVideoPath;
  let renderedVideoUrl = `/clips/${path.basename(params.sourceVideoPath)}`;
  const shouldRenderEdited = Boolean(params.captionStyle && params.aspectMode && params.videoFilter);
  if (shouldRenderEdited) {
    const renderRes = await renderFormattedClip({
      inputPath: params.sourceVideoPath,
      slug: `${params.clipId}_ig_reel`,
      aspectMode: params.aspectMode || '9:16-split',
      reframeMode: params.reframeMode || 'auto',
      cues: params.captions || [],
      captionStyle: params.captionStyle!,
      videoFilter: params.videoFilter!,
      burnCaptions: (params.captions || []).length > 0,
    });
    if (renderRes.ok && renderRes.outputPath && fs.existsSync(renderRes.outputPath)) {
      finalVideoPath = renderRes.outputPath;
      renderedVideoUrl = renderRes.publicUrl || `/generated-clips/${path.basename(finalVideoPath)}`;
    }
  }

  // 2) Ensure 4K English cover thumbnail exists
  let coverPath = params.existingCoverPath;
  let coverUrl = coverPath && fs.existsSync(coverPath)
    ? `/generated-clips/${path.basename(coverPath)}`
    : undefined;
  let chosenTimestampSec = params.coverTimestampSec ?? 1.5;

  if (!coverPath || !fs.existsSync(coverPath)) {
    const coverRes = await generateAutoCover({
      slug: params.clipId,
      sourceVideoPath: params.sourceVideoPath,
      captions: params.captions,
      badgeText: 'REEL',
      streamerName: params.streamerName,
      style: 'bold-impact',
      aspect: '9:16-4k',
      timestampSec: params.coverTimestampSec,
    });
    if (coverRes.ok && coverRes.coverPath) {
      coverPath = coverRes.coverPath;
      coverUrl = coverRes.coverUrl;
      chosenTimestampSec = coverRes.chosenTimestampSec;
    }
  }

  const cfg = readFullInstagramConfig();
  if (params.dryRun || !cfg.connected || !cfg.accessToken || !cfg.igUserId) {
    return {
      ok: true,
      dryRun: true,
      renderedVideoUrl,
      coverUrl,
      postCaption,
      hashtags,
      statusMessage: cfg.connected
        ? 'Preflight verified: Edited Reel MP4, 4K Cover & Reach Caption ready for 1-click publish.'
        : 'Preflight verified (dry run): Link your Instagram Business Token to publish live in 1 click.',
    };
  }

  // 3) Live Meta Instagram Graph API Resumable Reel Upload + Publish
  try {
    const token = cfg.accessToken;
    const igUserId = cfg.igUserId;
    const fileBytes = fs.readFileSync(finalVideoPath);
    const thumbOffsetMs = Math.max(0, Math.round(chosenTimestampSec * 1000));

    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: postCaption,
      share_to_feed: 'true',
      thumb_offset: String(thumbOffsetMs),
      access_token: token,
    });
    if (cfg.publicBaseUrl && coverUrl) {
      containerParams.set('cover_url', `${cfg.publicBaseUrl}${coverUrl}`);
    }

    const createRes = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: containerParams.toString(),
      }
    );
    const createJson = (await createRes.json()) as {
      id?: string;
      uri?: string;
      error?: { message?: string };
    };
    if (!createRes.ok || !createJson.id) {
      return {
        ok: false,
        renderedVideoUrl,
        coverUrl,
        postCaption,
        hashtags,
        statusMessage: 'Instagram container creation failed.',
        error: createJson.error?.message || 'Failed to create Instagram Reel container.',
      };
    }

    let containerId = createJson.id;
    const uploadUri =
      createJson.uri || `https://rupload.facebook.com/ig-api-upload/v21.0/${containerId}`;

    const fileSize = fs.statSync(finalVideoPath).size;
    const { stdout: uploadOut } = await execFileAsync(
      'curl',
      [
        '-sS',
        '-X',
        'POST',
        uploadUri,
        '-H',
        `Authorization: OAuth ${token}`,
        '-H',
        'offset: 0',
        '-H',
        `file_size: ${fileSize}`,
        '--data-binary',
        `@${finalVideoPath}`,
      ],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }
    );
    const uploadJson = (() => {
      try {
        return JSON.parse(uploadOut) as { success?: boolean; debug_info?: { message?: string } };
      } catch {
        return {};
      }
    })();
    if (uploadJson.debug_info || uploadJson.success === false) {
      // Fallback: upload edited MP4 + 4K cover to temporary public HTTPS and publish via `video_url` + `cover_url`
      const [pubVideoUrl, pubCoverUrl] = await Promise.all([
        uploadToTempPublicHttps(finalVideoPath),
        coverPath && fs.existsSync(coverPath) ? uploadToTempPublicHttps(coverPath) : Promise.resolve(null),
      ]);
      if (!pubVideoUrl) {
        return {
          ok: false,
          containerId,
          renderedVideoUrl,
          coverUrl,
          postCaption,
          hashtags,
          statusMessage: 'Instagram video binary upload failed.',
          error: uploadOut || 'Upload failed',
        };
      }
      const urlParams = new URLSearchParams({
        media_type: 'REELS',
        video_url: pubVideoUrl,
        caption: postCaption,
        share_to_feed: 'true',
        thumb_offset: String(thumbOffsetMs),
        access_token: token,
      });
      if (pubCoverUrl) urlParams.set('cover_url', pubCoverUrl);

      const urlCreateRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: urlParams.toString(),
        }
      );
      const urlCreateJson = (await urlCreateRes.json()) as { id?: string; error?: { message?: string } };
      if (!urlCreateRes.ok || !urlCreateJson.id) {
        return {
          ok: false,
          containerId,
          renderedVideoUrl,
          coverUrl,
          postCaption,
          hashtags,
          statusMessage: 'Instagram video_url container creation failed.',
          error: urlCreateJson.error?.message || uploadOut || 'Upload failed',
        };
      }
      containerId = urlCreateJson.id;
    }

    // Poll container readiness (up to ~60s)
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const statusRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`
      );
      const statusJson = (await statusRes.json().catch(() => ({}))) as {
        status_code?: string;
        status?: string;
      };
      if (statusJson.status_code === 'FINISHED') break;
      if (statusJson.status_code === 'ERROR' || statusJson.status_code === 'EXPIRED') {
        return {
          ok: false,
          containerId,
          renderedVideoUrl,
          coverUrl,
          postCaption,
          hashtags,
          statusMessage: 'Instagram rejected media container.',
          error: statusJson.status || statusJson.status_code,
        };
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    const pubRes = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ creation_id: containerId, access_token: token }).toString(),
      }
    );
    const pubJson = (await pubRes.json()) as { id?: string; error?: { message?: string } };
    if (!pubRes.ok || !pubJson.id) {
      return {
        ok: false,
        containerId,
        renderedVideoUrl,
        coverUrl,
        postCaption,
        hashtags,
        statusMessage: 'Instagram publish step failed.',
        error: pubJson.error?.message || 'Failed to publish Reel container.',
      };
    }

    let permalink: string | undefined;
    try {
      const linkRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pubJson.id)}?fields=permalink&access_token=${encodeURIComponent(token)}`
      );
      if (linkRes.ok) {
        const linkJson = (await linkRes.json()) as { permalink?: string };
        permalink = linkJson.permalink;
      }
    } catch {
      // Optional permalink lookup
    }

    return {
      ok: true,
      dryRun: false,
      mediaId: pubJson.id,
      containerId,
      permalink,
      renderedVideoUrl,
      coverUrl,
      postCaption,
      hashtags,
      statusMessage: `Published Reel to Instagram (@${cfg.username || igUserId})!`,
    };
  } catch (err) {
    return {
      ok: false,
      renderedVideoUrl,
      coverUrl,
      postCaption,
      hashtags,
      statusMessage: 'Instagram publish request error.',
      error: err instanceof Error ? err.message : 'Instagram publish failed.',
    };
  }
}

async function uploadToTempPublicHttps(filePath: string): Promise<string | null> {
  // 1) Litterbox (Catbox 1h ephemeral CDN — direct raw MP4/JPG with Accept-Ranges, zero interstitial)
  try {
    const { stdout } = await execFileAsync(
      'curl',
      [
        '-sS',
        '-F',
        'reqtype=fileupload',
        '-F',
        'time=1h',
        '-F',
        `fileToUpload=@${filePath}`,
        'https://litterbox.catbox.moe/resources/internals/api.php',
      ],
      { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const url = stdout.trim();
    if (/^https:\/\/litter\.catbox\.moe\//i.test(url)) {
      return url;
    }
  } catch {
    // Fall through to secondary temporary host
  }

  // 2) Fallback: 0x0.st direct binary URL
  try {
    const { stdout } = await execFileAsync(
      'curl',
      ['-sS', '-A', 'KiwaStudio/1.0', '-F', `file=@${filePath}`, 'https://0x0.st'],
      { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const url = stdout.trim();
    if (/^https:\/\/0x0\.st\//i.test(url)) {
      return url;
    }
  } catch {
    // Fall through
  }

  // 3) Fallback: tmpfiles.org
  try {
    const { stdout } = await execFileAsync(
      'curl',
      ['-sS', '-F', `file=@${filePath}`, 'https://tmpfiles.org/api/v1/upload'],
      { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const json = JSON.parse(stdout) as { status?: string; data?: { url?: string } };
    const rawUrl = json?.data?.url;
    if (json?.status === 'success' && rawUrl) {
      return rawUrl.replace('https://tmpfiles.org/', 'https://tmpfiles.org/dl/');
    }
  } catch {
    // Ignore fallback upload failure
  }
  return null;
}

export function resolveCoverLocalPath(coverUrl?: string): string | undefined {
  if (!coverUrl) return undefined;
  const clean = coverUrl.split('?')[0];
  const candidate = path.join(getPublicClipsDir(), path.basename(clean));
  return fs.existsSync(candidate) ? candidate : undefined;
}
