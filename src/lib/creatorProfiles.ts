/**
 * Per-Streamer "Creator Profiles" (autoClip `creator_pack` + BrandTemplate memory):
 * Stores each channel/streamer's exact facecam coordinates, split layout, caption style,
 * video filter, max clip duration, and custom censor word list in localStorage so returning
 * creators or repeat channels require zero manual re-cropping.
 */

import type { AspectMode, CaptionStyle, FacecamRoi, Platform, ReframeLayoutMode, VideoFilterConfig } from '../types';

export interface CreatorProfile {
  key: string; // normalized channel handle or slug
  streamerName: string;
  platform: Platform;
  facecamRoi: FacecamRoi;
  aspectMode: AspectMode;
  reframeMode: ReframeLayoutMode;
  captionStyle: CaptionStyle;
  videoFilter: VideoFilterConfig;
  filenameTemplate: string;
  updatedAt: number;
}

const STORAGE_KEY = 'kiwa_creator_profiles_v1';

export function normalizeCreatorKey(streamerNameOrUrl: string): string {
  const s = streamerNameOrUrl.trim().toLowerCase();
  const handleMatch = s.match(/(?:youtube\.com\/@|twitch\.tv\/|kick\.com\/)([a-z0-9_.-]+)/i);
  if (handleMatch?.[1]) return handleMatch[1].replace(/^@/, '');
  return s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'default_creator';
}

export function loadCreatorProfiles(): CreatorProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCreatorProfile(profile: Omit<CreatorProfile, 'key' | 'updatedAt'> & { keyHint?: string }): CreatorProfile[] {
  const key = normalizeCreatorKey(profile.keyHint || profile.streamerName);
  const nextItem: CreatorProfile = {
    key,
    streamerName: profile.streamerName,
    platform: profile.platform,
    facecamRoi: profile.facecamRoi,
    aspectMode: profile.aspectMode,
    reframeMode: profile.reframeMode,
    captionStyle: profile.captionStyle,
    videoFilter: profile.videoFilter,
    filenameTemplate: profile.filenameTemplate || '{channel}_{date}_{title}_{score}',
    updatedAt: Date.now(),
  };
  const list = loadCreatorProfiles().filter((p) => p.key !== key);
  const next = [nextItem, ...list].slice(0, 40);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function findCreatorProfile(nameOrUrl: string): CreatorProfile | null {
  const key = normalizeCreatorKey(nameOrUrl);
  return loadCreatorProfiles().find((p) => p.key === key) ?? null;
}
