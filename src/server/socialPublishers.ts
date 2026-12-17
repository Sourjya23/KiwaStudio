/**
 * Multi-Platform 1-Click Publishers: YouTube Shorts & Facebook Reels
 * - Reuses `renderFormattedClip` (9:16 1080x1920, -14 LUFS / -2.0 dBTP) & `generatePlatformPostBundle`
 * - Persists linked account credentials locally in `getWorkDir('secrets')`
 * - Supports safe `dryRun` preflight verification & live YouTube Data API v3 / Meta Page Graph API upload
 */

import fs from 'node:fs';
import path from 'node:path';
import type { AspectMode, CaptionStyle, ReframeLayoutMode, VideoFilterConfig, WordCue } from '../types';
import { generatePlatformPostBundle } from './hookCopyDrafter';
import { getWorkDir } from './mediaTools';
import { generateAutoCover } from './opusCoverGenerator';
import { renderFormattedClip } from './opusEngine';
import { resolveCoverLocalPath } from './instagramPublisher';

export interface YouTubeAccountConfig {
  connected: boolean;
  channelId?: string;
  channelTitle?: string;
  accessToken?: string;
  connectedAt?: string;
}

export interface FacebookAccountConfig {
  connected: boolean;
  pageId?: string;
  pageName?: string;
  accessToken?: string;
  connectedAt?: string;
}

export interface SocialPublishResult {
  ok: boolean;
  platform: 'youtube' | 'facebook';
  dryRun: boolean;
  renderedVideoUrl?: string;
  coverUrl?: string;
  title: string;
  caption: string;
  hashtags: string[];
  remoteMediaId?: string;
  permalink?: string;
  statusMessage: string;
  error?: string;
}

function ytConfigPath(): string {
  return path.join(getWorkDir('secrets'), 'youtube_account.json');
}

function fbConfigPath(): string {
  return path.join(getWorkDir('secrets'), 'facebook_account.json');
}

export function getYouTubeConnectionStatus(): Omit<YouTubeAccountConfig, 'accessToken'> & { hasToken: boolean } {
  const fp = ytConfigPath();
  if (!fs.existsSync(fp)) return { connected: false, hasToken: false };
  try {
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as YouTubeAccountConfig;
    return {
      connected: Boolean(raw.connected && raw.accessToken),
      channelId: raw.channelId,
      channelTitle: raw.channelTitle,
      connectedAt: raw.connectedAt,
      hasToken: Boolean(raw.accessToken),
    };
  } catch {
    return { connected: false, hasToken: false };
  }
}

export async function connectYouTubeAccount(params: {
  accessToken: string;
  channelTitle?: string;
}): Promise<{ ok: boolean; connected: boolean; channelId?: string; channelTitle?: string; error?: string }> {
  const token = params.accessToken.trim();
  if (!token) return { ok: false, connected: false, error: 'Missing YouTube OAuth Access Token.' };

  let channelId = '';
  let channelTitle = params.channelTitle?.trim() || 'YouTube Channel';

  try {
    const resp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await resp.json().catch(() => ({}))) as {
      items?: Array<{ id?: string; snippet?: { title?: string } }>;
      error?: { message?: string };
    };
    if (!resp.ok || !json.items?.length) {
      return {
        ok: false,
        connected: false,
        error: json.error?.message || 'Could not verify YouTube channel from OAuth token.',
      };
    }
    channelId = json.items[0].id || '';
    channelTitle = json.items[0].snippet?.title || channelTitle;
  } catch (err) {
    return { ok: false, connected: false, error: err instanceof Error ? err.message : 'Network error verifying YouTube token.' };
  }

  const record: YouTubeAccountConfig = {
    connected: true,
    channelId,
    channelTitle,
    accessToken: token,
    connectedAt: new Date().toISOString(),
  };
  fs.writeFileSync(ytConfigPath(), JSON.stringify(record, null, 2), 'utf8');
  return { ok: true, connected: true, channelId, channelTitle };
}

export function disconnectYouTubeAccount(): { ok: boolean } {
  const fp = ytConfigPath();
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  return { ok: true };
}

export function getFacebookConnectionStatus(): Omit<FacebookAccountConfig, 'accessToken'> & { hasToken: boolean } {
  const fp = fbConfigPath();
  if (!fs.existsSync(fp)) return { connected: false, hasToken: false };
  try {
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as FacebookAccountConfig;
    return {
      connected: Boolean(raw.connected && raw.accessToken && raw.pageId),
      pageId: raw.pageId,
      pageName: raw.pageName,
      connectedAt: raw.connectedAt,
      hasToken: Boolean(raw.accessToken),
    };
  } catch {
    return { connected: false, hasToken: false };
  }
}

export async function connectFacebookAccount(params: {
  accessToken: string;
  pageId?: string;
}): Promise<{ ok: boolean; connected: boolean; pageId?: string; pageName?: string; error?: string }> {
  const token = params.accessToken.trim();
  if (!token) return { ok: false, connected: false, error: 'Missing Facebook Page / User Access Token.' };

  let pageId = params.pageId?.trim() || '';
  let pageToken = token;
  let pageName = 'Facebook Page';

  try {
    if (!pageId) {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token&access_token=${encodeURIComponent(token)}`
      );
      const json = (await resp.json().catch(() => ({}))) as {
        data?: Array<{ id?: string; name?: string; access_token?: string }>;
        error?: { message?: string };
      };
      if (!resp.ok || json.error) {
        return { ok: false, connected: false, error: json.error?.message || 'Could not inspect Facebook Pages.' };
      }
      const first = json.data?.[0];
      if (!first?.id) {
        return { ok: false, connected: false, error: 'No managed Facebook Page found on this token (grant pages_show_list & pages_manage_posts).' };
      }
      pageId = first.id;
      pageName = first.name || pageName;
      if (first.access_token) pageToken = first.access_token;
    } else {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=id,name&access_token=${encodeURIComponent(token)}`
      );
      const json = (await resp.json().catch(() => ({}))) as { name?: string; error?: { message?: string } };
      if (!resp.ok || json.error) {
        return { ok: false, connected: false, error: json.error?.message || 'Failed to verify Facebook Page ID.' };
      }
      pageName = json.name || pageName;
    }
  } catch (err) {
    return { ok: false, connected: false, error: err instanceof Error ? err.message : 'Network error connecting Facebook Page.' };
  }

  const record: FacebookAccountConfig = {
    connected: true,
    pageId,
    pageName,
    accessToken: pageToken,
    connectedAt: new Date().toISOString(),
  };
  fs.writeFileSync(fbConfigPath(), JSON.stringify(record, null, 2), 'utf8');
  return { ok: true, connected: true, pageId, pageName };
}

export function disconnectFacebookAccount(): { ok: boolean } {
  const fp = fbConfigPath();
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  return { ok: true };
}

async function prepareVerticalAssetBundle(params: {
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
  creditAttribution?: string;
}) {
  const renderRes = await renderFormattedClip({
    inputPath: params.sourceVideoPath,
    slug: `${params.clipId}_social`,
    aspectMode: params.aspectMode || '9:16',
    reframeMode: params.reframeMode || 'auto',
    captionStyle: params.captionStyle || {
      x: 50,
      y: 74,
      width: 84,
      fontFamily: 'Anton',
      fontSize: 32,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.65,
      karaokeMode: 'word-pop',
      showCreditWatermark: false,
    },
    videoFilter: params.videoFilter || {
      preset: 'broadcast',
      brightness: 1,
      contrast: 1.03,
      saturate: 1.04,
      vignette: 0.04,
      playbackSpeed: 1,
    },
    cues: params.captions || [],
    burnCaptions: true,
  });

  if (!renderRes.ok || !renderRes.outputPath) {
    return { ok: false as const, error: renderRes.error || 'Failed to render formatted MP4.' };
  }

  let coverUrl: string | undefined;
  if (params.existingCoverPath && fs.existsSync(params.existingCoverPath)) {
    coverUrl = `/generated-clips/${path.basename(params.existingCoverPath)}`;
  } else {
    const coverRes = await generateAutoCover({
      slug: params.clipId,
      sourceVideoPath: renderRes.outputPath,
      captions: params.captions,
      streamerName: params.streamerName,
      style: 'bold-impact',
      aspect: '9:16-4k',
    });
    if (coverRes.ok && coverRes.coverUrl) coverUrl = coverRes.coverUrl;
  }

  const copyBundle = generatePlatformPostBundle({
    title: params.title,
    captions: params.captions,
    streamerName: params.streamerName,
    creditAttribution: params.creditAttribution,
  });

  return {
    ok: true as const,
    outputPath: renderRes.outputPath,
    publicUrl: renderRes.publicUrl,
    coverUrl,
    copyBundle,
  };
}

export async function publishToYouTubeShorts(params: {
  clipId: string;
  sourceVideoPath: string;
  existingCoverPath?: string;
  title?: string;
  customTitle?: string;
  customDescription?: string;
  streamerName?: string;
  captions?: WordCue[];
  captionStyle?: CaptionStyle;
  aspectMode?: AspectMode;
  reframeMode?: ReframeLayoutMode;
  videoFilter?: VideoFilterConfig;
  creditAttribution?: string;
  dryRun?: boolean;
}): Promise<SocialPublishResult> {
  if (!fs.existsSync(params.sourceVideoPath)) {
    return {
      ok: false,
      platform: 'youtube',
      dryRun: Boolean(params.dryRun),
      title: '',
      caption: '',
      hashtags: [],
      statusMessage: 'Source MP4 not found locally.',
      error: 'Source MP4 not found locally.',
    };
  }

  const prepared = await prepareVerticalAssetBundle(params);
  if (!prepared.ok) {
    return {
      ok: false,
      platform: 'youtube',
      dryRun: Boolean(params.dryRun),
      title: '',
      caption: '',
      hashtags: [],
      statusMessage: prepared.error,
      error: prepared.error,
    };
  }

  const finalTitle = (params.customTitle?.trim() || prepared.copyBundle.youtubeShorts.title).slice(0, 100);
  const finalDesc = params.customDescription?.trim() || prepared.copyBundle.youtubeShorts.description;
  const hashtags = prepared.copyBundle.youtubeShorts.hashtags;

  if (params.dryRun) {
    return {
      ok: true,
      platform: 'youtube',
      dryRun: true,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: `Preflight ready: 1080x1920 YouTube Short "${finalTitle}" verified locally.`,
    };
  }

  const cfgPath = ytConfigPath();
  if (!fs.existsSync(cfgPath)) {
    return {
      ok: false,
      platform: 'youtube',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: 'YouTube channel not connected yet.',
      error: 'Link your YouTube OAuth token first.',
    };
  }

  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as YouTubeAccountConfig;
  if (!cfg.accessToken) {
    return {
      ok: false,
      platform: 'youtube',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: 'Saved YouTube token missing.',
      error: 'Re-link your YouTube OAuth token.',
    };
  }

  try {
    const fileBytes = fs.readFileSync(prepared.outputPath);
    const initResp = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(fileBytes.length),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify({
          snippet: {
            title: finalTitle,
            description: finalDesc,
            tags: hashtags.map((h) => h.replace(/^#/, '')),
            categoryId: '24',
          },
          status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
        }),
      }
    );
    const uploadUrl = initResp.headers.get('location');
    if (!initResp.ok || !uploadUrl) {
      const errJson = (await initResp.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(errJson.error?.message || `YouTube upload init failed (${initResp.status})`);
    }

    const putResp = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(fileBytes.length),
      },
      body: fileBytes,
    });
    const videoJson = (await putResp.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!putResp.ok || !videoJson.id) {
      throw new Error(videoJson.error?.message || `YouTube video binary PUT failed (${putResp.status})`);
    }

    const coverLocal = resolveCoverLocalPath(prepared.coverUrl);
    if (coverLocal && fs.existsSync(coverLocal)) {
      const thumbBytes = fs.readFileSync(coverLocal);
      await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoJson.id)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'image/jpeg' },
        body: thumbBytes,
      }).catch(() => {});
    }

    return {
      ok: true,
      platform: 'youtube',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      remoteMediaId: videoJson.id,
      permalink: `https://youtube.com/shorts/${videoJson.id}`,
      statusMessage: `Published Short to YouTube (${cfg.channelTitle || 'Channel'})!`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'YouTube upload failed';
    return {
      ok: false,
      platform: 'youtube',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: msg,
      error: msg,
    };
  }
}

export async function publishToFacebookReels(params: {
  clipId: string;
  sourceVideoPath: string;
  existingCoverPath?: string;
  title?: string;
  customTitle?: string;
  customDescription?: string;
  streamerName?: string;
  captions?: WordCue[];
  captionStyle?: CaptionStyle;
  aspectMode?: AspectMode;
  reframeMode?: ReframeLayoutMode;
  videoFilter?: VideoFilterConfig;
  creditAttribution?: string;
  dryRun?: boolean;
}): Promise<SocialPublishResult> {
  if (!fs.existsSync(params.sourceVideoPath)) {
    return {
      ok: false,
      platform: 'facebook',
      dryRun: Boolean(params.dryRun),
      title: '',
      caption: '',
      hashtags: [],
      statusMessage: 'Source MP4 not found locally.',
      error: 'Source MP4 not found locally.',
    };
  }

  const prepared = await prepareVerticalAssetBundle(params);
  if (!prepared.ok) {
    return {
      ok: false,
      platform: 'facebook',
      dryRun: Boolean(params.dryRun),
      title: '',
      caption: '',
      hashtags: [],
      statusMessage: prepared.error,
      error: prepared.error,
    };
  }

  const finalTitle = params.customTitle?.trim() || prepared.copyBundle.facebookReels.title;
  const finalDesc = params.customDescription?.trim() || prepared.copyBundle.facebookReels.description;
  const hashtags = prepared.copyBundle.facebookReels.hashtags;

  if (params.dryRun) {
    return {
      ok: true,
      platform: 'facebook',
      dryRun: true,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: `Preflight ready: 1080x1920 Facebook Reel "${finalTitle}" verified locally.`,
    };
  }

  const cfgPath = fbConfigPath();
  if (!fs.existsSync(cfgPath)) {
    return {
      ok: false,
      platform: 'facebook',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: 'Facebook Page not linked yet.',
      error: 'Link your Facebook Page token first.',
    };
  }

  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FacebookAccountConfig;
  if (!cfg.accessToken || !cfg.pageId) {
    return {
      ok: false,
      platform: 'facebook',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: 'Saved Facebook Page credentials incomplete.',
      error: 'Re-link your Facebook Page.',
    };
  }

  try {
    const initResp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.pageId)}/video_reels`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ upload_phase: 'start', access_token: cfg.accessToken }),
      }
    );
    const initJson = (await initResp.json().catch(() => ({}))) as {
      video_id?: string;
      upload_url?: string;
      error?: { message?: string };
    };
    if (!initResp.ok || !initJson.video_id || !initJson.upload_url) {
      throw new Error(initJson.error?.message || 'Facebook Reels start phase failed.');
    }

    const fileBytes = fs.readFileSync(prepared.outputPath);
    const upResp = await fetch(initJson.upload_url, {
      method: 'POST',
      headers: {
        Authorization: `OAuth ${cfg.accessToken}`,
        offset: '0',
        file_size: String(fileBytes.length),
        'Content-Type': 'application/octet-stream',
      },
      body: fileBytes,
    });
    if (!upResp.ok) {
      throw new Error(`Facebook Reel binary upload failed (${upResp.status})`);
    }

    const finishResp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.pageId)}/video_reels`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upload_phase: 'finish',
          video_id: initJson.video_id,
          video_state: 'PUBLISHED',
          description: `${finalTitle}\n\n${finalDesc}`,
          access_token: cfg.accessToken,
        }),
      }
    );
    const finishJson = (await finishResp.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string };
    };
    if (!finishResp.ok || finishJson.error) {
      throw new Error(finishJson.error?.message || 'Facebook Reel finish publish failed.');
    }

    return {
      ok: true,
      platform: 'facebook',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      remoteMediaId: initJson.video_id,
      permalink: `https://www.facebook.com/reel/${initJson.video_id}`,
      statusMessage: `Published Reel to Facebook Page (${cfg.pageName})!`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Facebook Reel upload failed';
    return {
      ok: false,
      platform: 'facebook',
      dryRun: false,
      renderedVideoUrl: prepared.publicUrl,
      coverUrl: prepared.coverUrl,
      title: finalTitle,
      caption: finalDesc,
      hashtags,
      statusMessage: msg,
      error: msg,
    };
  }
}
