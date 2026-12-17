import type { ClipRecord, Streamer } from '../types';

export const TENANT_ID = 'tenant_local_rnd';

export const STATIC_CLIP_MAP: Record<string, string> = {};

// Clean initial state: zero hardcoded / fake streamers
export const DEFAULT_STREAMERS: Streamer[] = [];

// Clean initial state: zero fake / mock clips sitting in the review queue
export const DEFAULT_CLIPS: ClipRecord[] = [];
