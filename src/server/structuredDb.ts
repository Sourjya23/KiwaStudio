/**
 * Pure Normalized Relational SQLite Persistence (`~/Library/Application Support/KiwaStudio/kiwastudio.sqlite`)
 * Stores all core workspace entities in typed SQL tables with Foreign Keys:
 * - streamers
 * - brand_templates
 * - clips -> clip_captions (1:N cascade)
 * - scheduled_posts
 * - studio_config
 */

import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BrandTemplate,
  ClipRecord,
  DetectorConfig,
  ModelVersion,
  ModelWeights,
  Phase0WorkPackage,
  ScheduledPost,
  Streamer,
  WordCue,
} from '../types';
import { getWorkDir } from './mediaTools';

let structDb: DatabaseSync | null = null;

function getStructuredDb(): DatabaseSync {
  if (structDb) return structDb;
  const dbPath = path.join(getWorkDir('db'), 'kiwastudio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS streamers (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      handle TEXT NOT NULL,
      platform TEXT NOT NULL,
      stream_url TEXT NOT NULL,
      embed_url TEXT,
      category TEXT NOT NULL,
      avg_viewers INTEGER NOT NULL DEFAULT 0,
      current_viewers INTEGER NOT NULL DEFAULT 0,
      tier TEXT NOT NULL,
      resolution_label TEXT NOT NULL,
      cover_url TEXT NOT NULL,
      cover_accent TEXT NOT NULL,
      facecam_roi_json TEXT NOT NULL,
      prompt_keywords_json TEXT NOT NULL,
      ewma_chat_baseline REAL NOT NULL DEFAULT 0,
      ewma_audio_baseline_db REAL NOT NULL DEFAULT -22,
      permission_status TEXT NOT NULL DEFAULT 'public_rnd',
      last_clip_at INTEGER,
      is_live INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brand_templates (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      aspect_mode TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      caption_style_json TEXT NOT NULL,
      video_filter_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clips (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      streamer_id TEXT NOT NULL,
      event_id TEXT,
      streamer_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      duration_sec REAL NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      fps INTEGER DEFAULT 60,
      mime_type TEXT,
      video_url TEXT,
      thumbnail_url TEXT NOT NULL,
      has_real_video_blob INTEGER NOT NULL DEFAULT 0,
      virality_prob REAL NOT NULL,
      virality_score_99 INTEGER NOT NULL,
      uncertainty_score REAL NOT NULL,
      brand_template_id TEXT NOT NULL,
      aspect_mode TEXT NOT NULL,
      fit_mode TEXT DEFAULT 'contain',
      reframe_mode TEXT,
      facecam_roi_json TEXT NOT NULL,
      reframe_plan_json TEXT,
      cold_open_hook_json TEXT,
      avoid_burned_subtitles INTEGER DEFAULT 0,
      sfx_markers_json TEXT,
      auto_polish_applied INTEGER DEFAULT 0,
      caption_style_json TEXT NOT NULL,
      video_filter_json TEXT NOT NULL,
      pillar_scores_json TEXT NOT NULL,
      group_scores_json TEXT NOT NULL,
      trigger_reasons_json TEXT NOT NULL,
      feature_vector_json TEXT NOT NULL,
      trim_start REAL NOT NULL DEFAULT 0,
      trim_end REAL NOT NULL DEFAULT 30,
      label TEXT NOT NULL DEFAULT 'unreviewed',
      is_bookmarked INTEGER NOT NULL DEFAULT 0,
      views_count INTEGER NOT NULL DEFAULT 0,
      likes_count INTEGER NOT NULL DEFAULT 0,
      shares_count INTEGER NOT NULL DEFAULT 0,
      permission_status TEXT NOT NULL DEFAULT 'public_rnd',
      credit_attribution TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clips_streamer ON clips(streamer_id);
    CREATE INDEX IF NOT EXISTS idx_clips_score ON clips(virality_score_99 DESC);

    CREATE TABLE IF NOT EXISTS clip_captions (
      id TEXT NOT NULL,
      clip_id TEXT NOT NULL,
      seq_idx INTEGER NOT NULL,
      start_sec REAL NOT NULL,
      end_sec REAL NOT NULL,
      text TEXT NOT NULL,
      words_json TEXT,
      is_filler INTEGER NOT NULL DEFAULT 0,
      muted INTEGER NOT NULL DEFAULT 0,
      highlight INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (clip_id, seq_idx),
      FOREIGN KEY (clip_id) REFERENCES clips(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scheduled_posts (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      clip_id TEXT NOT NULL,
      clip_title TEXT NOT NULL,
      streamer_name TEXT NOT NULL,
      platform_source TEXT NOT NULL,
      thumbnail_url TEXT NOT NULL,
      targets_json TEXT NOT NULL,
      caption_copy TEXT NOT NULL,
      credit_line TEXT NOT NULL,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'staged',
      views_count INTEGER NOT NULL DEFAULT 0,
      likes_count INTEGER NOT NULL DEFAULT 0,
      shares_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS studio_config (
      key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe owner_id migrations for multi-user isolation + creator legacy clip transfer
  const ownerAlters = [
    `ALTER TABLE streamers ADD COLUMN owner_id TEXT`,
    `ALTER TABLE brand_templates ADD COLUMN owner_id TEXT`,
    `ALTER TABLE clips ADD COLUMN owner_id TEXT`,
    `ALTER TABLE scheduled_posts ADD COLUMN owner_id TEXT`,
    `ALTER TABLE studio_config ADD COLUMN owner_id TEXT`,
  ];
  for (const sql of ownerAlters) {
    try {
      db.exec(sql);
    } catch {}
  }

  structDb = db;
  return db;
}

/**
 * Transfers all pre-auth / legacy clips, streamers, posts, and templates cleanly to the Creator account.
 */
export function transferLegacyWorkspaceToCreator(creatorAccountId: string): void {
  if (!creatorAccountId) return;
  const db = getStructuredDb();
  for (const table of ['streamers', 'brand_templates', 'clips', 'scheduled_posts']) {
    try {
      db.prepare(`UPDATE ${table} SET owner_id = ? WHERE owner_id IS NULL OR owner_id = ''`).run(creatorAccountId);
    } catch {}
  }
  try {
    db.prepare(`UPDATE studio_config SET owner_id = ? WHERE owner_id IS NULL OR owner_id = ''`).run(creatorAccountId);
  } catch {}
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface StructuredWorkspaceSnapshot {
  streamers: Streamer[];
  clips: ClipRecord[];
  templates: BrandTemplate[];
  posts: ScheduledPost[];
  config?: DetectorConfig;
  weights?: ModelWeights;
  models?: ModelVersion[];
  workPackages?: Phase0WorkPackage[];
}

export function loadStructuredWorkspaceState(ownerAccountId?: string): StructuredWorkspaceSnapshot {
  const db = getStructuredDb();
  const hasExplicitOwner = ownerAccountId !== undefined;
  const resolvedOwner = ownerAccountId || 'default_owner';

  if (hasExplicitOwner && !ownerAccountId) {
    return { streamers: [], clips: [], templates: [], posts: [] };
  }

  const whereClause = hasExplicitOwner ? 'WHERE owner_id = ?' : '';
  const bindArgs = hasExplicitOwner ? [resolvedOwner] : [];

  const streamerRows = db
    .prepare(`SELECT * FROM streamers ${whereClause} ORDER BY updated_at DESC`)
    .all(...bindArgs) as Array<Record<string, unknown>>;
  const streamers: Streamer[] = streamerRows.map((r) => ({
    tenant_id: String(r.tenant_id),
    id: String(r.id),
    name: String(r.name),
    handle: String(r.handle),
    platform: String(r.platform) as Streamer['platform'],
    streamUrl: String(r.stream_url),
    embedUrl: r.embed_url ? String(r.embed_url) : null,
    category: String(r.category),
    avgViewers: Number(r.avg_viewers || 0),
    currentViewers: Number(r.current_viewers || 0),
    tier: String(r.tier) as Streamer['tier'],
    resolutionLabel: String(r.resolution_label),
    coverUrl: String(r.cover_url),
    coverAccent: String(r.cover_accent),
    facecamRoi: safeParseJson(r.facecam_roi_json, { x: 0.03, y: 0.62, w: 0.25, h: 0.32 }),
    momentPromptKeywords: safeParseJson<string[]>(r.prompt_keywords_json, []),
    ewmaChatBaseline: Number(r.ewma_chat_baseline || 0),
    ewmaAudioBaselineDb: Number(r.ewma_audio_baseline_db || -22),
    permissionStatus: String(r.permission_status) as Streamer['permissionStatus'],
    lastClipAt: typeof r.last_clip_at === 'number' ? r.last_clip_at : null,
    isLive: Number(r.is_live) === 1,
  }));

  const templateRows = db
    .prepare(`SELECT * FROM brand_templates ${whereClause}`)
    .all(...bindArgs) as Array<Record<string, unknown>>;
  const templates: BrandTemplate[] = templateRows.map((r) => ({
    tenant_id: String(r.tenant_id),
    id: String(r.id),
    name: String(r.name),
    aspectMode: String(r.aspect_mode) as BrandTemplate['aspectMode'],
    accentColor: String(r.accent_color),
    captionStyle: safeParseJson(r.caption_style_json, {} as BrandTemplate['captionStyle']),
    videoFilter: safeParseJson(r.video_filter_json, {} as BrandTemplate['videoFilter']),
  }));

  const captionRows = db
    .prepare('SELECT * FROM clip_captions ORDER BY clip_id, seq_idx ASC')
    .all() as Array<Record<string, unknown>>;
  const captionsByClip = new Map<string, WordCue[]>();
  for (const cr of captionRows) {
    const cid = String(cr.clip_id);
    const list = captionsByClip.get(cid) || [];
    list.push({
      id: String(cr.id),
      startSec: Number(cr.start_sec),
      endSec: Number(cr.end_sec),
      text: String(cr.text),
      ...(cr.words_json ? { words: safeParseJson(cr.words_json, undefined) } : {}),
      isFiller: Number(cr.is_filler) === 1,
      muted: Number(cr.muted) === 1,
      highlight: Number(cr.highlight) === 1,
    });
    captionsByClip.set(cid, list);
  }

  const clipRows = db
    .prepare(`SELECT * FROM clips ${whereClause} ORDER BY created_at DESC`)
    .all(...bindArgs) as Array<Record<string, unknown>>;
  const clips: ClipRecord[] = clipRows.map((r) => ({
    tenant_id: String(r.tenant_id),
    id: String(r.id),
    streamerId: String(r.streamer_id),
    streamerName: String(r.streamer_name),
    platform: String(r.platform) as ClipRecord['platform'],
    eventId: r.event_id ? String(r.event_id) : null,
    title: String(r.title),
    createdAt: Number(r.created_at),
    expiresAt: typeof r.expires_at === 'number' ? r.expires_at : null,
    durationSec: Number(r.duration_sec),
    width: Number(r.width),
    height: Number(r.height),
    fps: typeof r.fps === 'number' ? r.fps : 60,
    ...(r.mime_type ? { mimeType: String(r.mime_type) } : {}),
    ...(r.video_url ? { videoUrl: String(r.video_url) } : {}),
    thumbnailUrl: String(r.thumbnail_url || ''),
    hasRealVideoBlob: Number(r.has_real_video_blob) === 1,
    viralityProb: Number(r.virality_prob),
    viralityScore99: Number(r.virality_score_99),
    uncertaintyScore: Number(r.uncertainty_score),
    pillarScores: safeParseJson(r.pillar_scores_json, { hook: 70, hype: 70, action: 70, trend: 70 }),
    groupScores: safeParseJson(r.group_scores_json, {
      chat: 0.5, audio: 0.5, speech: 0.5, facecam: 0.5,
      gameplay: 0.5, platform: 0.5, crossStreamer: 0.5, context: 0.5,
    }),
    topTriggerReasons: safeParseJson(r.trigger_reasons_json, []),
    featureVector: safeParseJson(r.feature_vector_json, {} as ClipRecord['featureVector']),
    brandTemplateId: String(r.brand_template_id),
    aspectMode: String(r.aspect_mode) as ClipRecord['aspectMode'],
    fitMode: (r.fit_mode ? String(r.fit_mode) : 'contain') as ClipRecord['fitMode'],
    ...(r.reframe_mode ? { reframeMode: String(r.reframe_mode) as ClipRecord['reframeMode'] } : {}),
    facecamRoi: safeParseJson(r.facecam_roi_json, { x: 0.03, y: 0.62, w: 0.25, h: 0.32 }),
    ...(r.reframe_plan_json ? { reframePlan: safeParseJson(r.reframe_plan_json, undefined) } : {}),
    ...(r.cold_open_hook_json ? { coldOpenHook: safeParseJson(r.cold_open_hook_json, undefined) } : {}),
    avoidBurnedSubtitles: Number(r.avoid_burned_subtitles) === 1,
    ...(r.sfx_markers_json ? { sfxMarkers: safeParseJson(r.sfx_markers_json, undefined) } : {}),
    autoPolishApplied: Number(r.auto_polish_applied) === 1,
    captions: (captionsByClip.get(String(r.id)) || []).filter((c) => !String(c.id || '').startsWith('hook_')),
    captionStyle: safeParseJson(r.caption_style_json, {} as ClipRecord['captionStyle']),
    videoFilter: safeParseJson(r.video_filter_json, {} as ClipRecord['videoFilter']),
    trimStart: Number(r.trim_start || 0),
    trimEnd: Number(r.trim_end || r.duration_sec),
    label: String(r.label || 'unreviewed') as ClipRecord['label'],
    isBookmarked: Number(r.is_bookmarked) === 1,
    postPublishMetrics: {
      views: Number(r.views_count || 0),
      likes: Number(r.likes_count || 0),
      shares: Number(r.shares_count || 0),
    },
    permissionStatus: String(r.permission_status || 'public_rnd') as ClipRecord['permissionStatus'],
    creditAttribution: String(r.credit_attribution || ''),
  }));

  const postRows = db
    .prepare(`SELECT * FROM scheduled_posts ${whereClause} ORDER BY updated_at DESC`)
    .all(...bindArgs) as Array<Record<string, unknown>>;
  const posts: ScheduledPost[] = postRows.map((r) => ({
    tenant_id: String(r.tenant_id),
    id: String(r.id),
    clipId: String(r.clip_id),
    clipTitle: String(r.clip_title),
    streamerName: String(r.streamer_name),
    platformSource: String(r.platform_source) as ScheduledPost['platformSource'],
    thumbnailUrl: String(r.thumbnail_url || ''),
    targets: safeParseJson(r.targets_json, ['yt_shorts']),
    captionCopy: String(r.caption_copy),
    creditLine: String(r.credit_line),
    scheduledFor: String(r.scheduled_for),
    status: String(r.status) as ScheduledPost['status'],
    metrics: {
      views: Number(r.views_count || 0),
      likes: Number(r.likes_count || 0),
      shares: Number(r.shares_count || 0),
    },
  }));

  const cfgRows = db
    .prepare(
      hasExplicitOwner
        ? 'SELECT key, payload_json FROM studio_config WHERE owner_id = ?'
        : 'SELECT key, payload_json FROM studio_config'
    )
    .all(...bindArgs) as Array<{ key: string; payload_json: string }>;
  const cfgMap = new Map(cfgRows.map((c) => [c.key, c.payload_json]));

  return {
    streamers,
    clips,
    templates,
    posts,
    config: cfgMap.has(`${resolvedOwner}:config`)
      ? safeParseJson(cfgMap.get(`${resolvedOwner}:config`), undefined)
      : cfgMap.has('config')
        ? safeParseJson(cfgMap.get('config'), undefined)
        : undefined,
    weights: cfgMap.has(`${resolvedOwner}:weights`)
      ? safeParseJson(cfgMap.get(`${resolvedOwner}:weights`), undefined)
      : cfgMap.has('weights')
        ? safeParseJson(cfgMap.get('weights'), undefined)
        : undefined,
    models: cfgMap.has(`${resolvedOwner}:models`)
      ? safeParseJson(cfgMap.get(`${resolvedOwner}:models`), undefined)
      : cfgMap.has('models')
        ? safeParseJson(cfgMap.get('models'), undefined)
        : undefined,
    workPackages: cfgMap.has(`${resolvedOwner}:workPackages`)
      ? safeParseJson(cfgMap.get(`${resolvedOwner}:workPackages`), undefined)
      : cfgMap.has('workPackages')
        ? safeParseJson(cfgMap.get('workPackages'), undefined)
        : undefined,
  };
}

export function syncWorkspaceToStructuredDb(
  payload: Partial<StructuredWorkspaceSnapshot>,
  ownerAccountId = 'default_owner'
): {
  ok: boolean;
  counts: { streamers: number; clips: number; captions: number; templates: number; posts: number };
} {
  const db = getStructuredDb();
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (Array.isArray(payload.streamers)) {
      db.prepare('DELETE FROM streamers WHERE owner_id = ? OR owner_id IS NULL').run(ownerAccountId);
      const insStreamer = db.prepare(`
        INSERT OR REPLACE INTO streamers (
          id, tenant_id, name, handle, platform, stream_url, embed_url, category,
          avg_viewers, current_viewers, tier, resolution_label, cover_url, cover_accent,
          facecam_roi_json, prompt_keywords_json, ewma_chat_baseline, ewma_audio_baseline_db,
          permission_status, last_clip_at, is_live, updated_at, owner_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of payload.streamers) {
        insStreamer.run(
          s.id, s.tenant_id || 'tenant_local_rnd', s.name, s.handle, s.platform,
          s.streamUrl, s.embedUrl, s.category, s.avgViewers || 0, s.currentViewers || 0,
          s.tier, s.resolutionLabel, s.coverUrl || '', s.coverAccent || '#f8db52',
          JSON.stringify(s.facecamRoi || {}), JSON.stringify(s.momentPromptKeywords || []),
          s.ewmaChatBaseline || 0, s.ewmaAudioBaselineDb || -22,
          s.permissionStatus || 'public_rnd', s.lastClipAt ?? null, s.isLive ? 1 : 0, now, ownerAccountId
        );
      }
    }

    if (Array.isArray(payload.templates)) {
      db.prepare('DELETE FROM brand_templates WHERE owner_id = ? OR owner_id IS NULL').run(ownerAccountId);
      const insTpl = db.prepare(`
        INSERT OR REPLACE INTO brand_templates (id, tenant_id, name, aspect_mode, accent_color, caption_style_json, video_filter_json, updated_at, owner_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of payload.templates) {
        insTpl.run(
          t.id, t.tenant_id || 'tenant_local_rnd', t.name, t.aspectMode,
          t.accentColor || '#f8db52', JSON.stringify(t.captionStyle || {}),
          JSON.stringify(t.videoFilter || {}), now, ownerAccountId
        );
      }
    }

    if (Array.isArray(payload.clips)) {
      db.prepare('DELETE FROM clip_captions WHERE clip_id IN (SELECT id FROM clips WHERE owner_id = ? OR owner_id IS NULL)').run(ownerAccountId);
      db.prepare('DELETE FROM clips WHERE owner_id = ? OR owner_id IS NULL').run(ownerAccountId);
      const insClip = db.prepare(`
        INSERT OR REPLACE INTO clips (
          id, tenant_id, streamer_id, event_id, streamer_name, platform, title,
          created_at, expires_at, duration_sec, width, height, fps, mime_type,
          video_url, thumbnail_url, has_real_video_blob, virality_prob, virality_score_99,
          uncertainty_score, brand_template_id, aspect_mode, fit_mode, reframe_mode,
          facecam_roi_json, reframe_plan_json, cold_open_hook_json, avoid_burned_subtitles,
          sfx_markers_json, auto_polish_applied, caption_style_json, video_filter_json,
          pillar_scores_json, group_scores_json, trigger_reasons_json, feature_vector_json,
          trim_start, trim_end, label, is_bookmarked, views_count, likes_count, shares_count,
          permission_status, credit_attribution, updated_at, owner_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insCap = db.prepare(`
        INSERT INTO clip_captions (id, clip_id, seq_idx, start_sec, end_sec, text, words_json, is_filler, muted, highlight)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const c of payload.clips) {
        insClip.run(
          c.id, c.tenant_id || 'tenant_local_rnd', c.streamerId || '', c.eventId ?? null,
          c.streamerName || '', c.platform, c.title || 'Clip', c.createdAt || Date.now(),
          c.expiresAt ?? null, c.durationSec || 20, c.width || 1080, c.height || 1920,
          c.fps ?? 60, c.mimeType ?? null, c.videoUrl ?? null, c.thumbnailUrl || '',
          c.hasRealVideoBlob ? 1 : 0, c.viralityProb || 0.7, c.viralityScore99 || 70,
          c.uncertaintyScore || 0.2, c.brandTemplateId || 'tpl_punchy_shorts',
          c.aspectMode || '9:16-split', c.fitMode || 'contain', c.reframeMode ?? null,
          JSON.stringify(c.facecamRoi || {}),
          c.reframePlan ? JSON.stringify(c.reframePlan) : null,
          c.coldOpenHook ? JSON.stringify(c.coldOpenHook) : null,
          c.avoidBurnedSubtitles ? 1 : 0,
          c.sfxMarkers ? JSON.stringify(c.sfxMarkers) : null,
          c.autoPolishApplied ? 1 : 0,
          JSON.stringify(c.captionStyle || {}),
          JSON.stringify(c.videoFilter || {}),
          JSON.stringify(c.pillarScores || {}),
          JSON.stringify(c.groupScores || {}),
          JSON.stringify(c.topTriggerReasons || []),
          JSON.stringify(c.featureVector || {}),
          c.trimStart || 0, c.trimEnd || c.durationSec || 20,
          c.label || 'unreviewed', c.isBookmarked ? 1 : 0,
          c.postPublishMetrics?.views || 0, c.postPublishMetrics?.likes || 0,
          c.postPublishMetrics?.shares || 0,
          c.permissionStatus || 'public_rnd', c.creditAttribution || '', now, ownerAccountId
        );
        (c.captions || []).forEach((w, seqIdx) => {
          insCap.run(
            w.id || `c_${seqIdx}`, c.id, seqIdx, Number(w.startSec || 0),
            Number(w.endSec || 0), String(w.text || ''),
            w.words ? JSON.stringify(w.words) : null,
            w.isFiller ? 1 : 0, w.muted ? 1 : 0, w.highlight ? 1 : 0
          );
        });
      }
    }

    if (Array.isArray(payload.posts)) {
      db.prepare('DELETE FROM scheduled_posts WHERE owner_id = ? OR owner_id IS NULL').run(ownerAccountId);
      const insPost = db.prepare(`
        INSERT OR REPLACE INTO scheduled_posts (
          id, tenant_id, clip_id, clip_title, streamer_name, platform_source, thumbnail_url,
          targets_json, caption_copy, credit_line, scheduled_for, status,
          views_count, likes_count, shares_count, updated_at, owner_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of payload.posts) {
        insPost.run(
          p.id, p.tenant_id || 'tenant_local_rnd', p.clipId, p.clipTitle, p.streamerName,
          p.platformSource, p.thumbnailUrl || '', JSON.stringify(p.targets || ['yt_shorts']),
          p.captionCopy || '', p.creditLine || '', p.scheduledFor, p.status || 'staged',
          p.metrics?.views || 0, p.metrics?.likes || 0, p.metrics?.shares || 0, now, ownerAccountId
        );
      }
    }

    const upsertCfg = db.prepare(`
      INSERT INTO studio_config (key, payload_json, updated_at, owner_id) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at, owner_id = excluded.owner_id
    `);
    if (payload.config) upsertCfg.run(`${ownerAccountId}:config`, JSON.stringify(payload.config), now, ownerAccountId);
    if (payload.weights) upsertCfg.run(`${ownerAccountId}:weights`, JSON.stringify(payload.weights), now, ownerAccountId);
    if (payload.models) upsertCfg.run(`${ownerAccountId}:models`, JSON.stringify(payload.models), now, ownerAccountId);
    if (payload.workPackages) upsertCfg.run(`${ownerAccountId}:workPackages`, JSON.stringify(payload.workPackages), now, ownerAccountId);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { ok: true, counts: getStructuredDbStats(ownerAccountId).counts };
}

export function getStructuredDbStats(ownerAccountId?: string): {
  dbPath: string;
  engine: 'sqlite_relational';
  counts: { streamers: number; clips: number; captions: number; templates: number; posts: number };
} {
  const db = getStructuredDb();
  const countOf = (table: string) =>
    ownerAccountId
      ? Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_id = ?`).get(ownerAccountId) as { n?: number })?.n || 0)
      : Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n?: number })?.n || 0);
  const countCaptions = () =>
    ownerAccountId
      ? Number((db.prepare('SELECT COUNT(*) AS n FROM clip_captions WHERE clip_id IN (SELECT id FROM clips WHERE owner_id = ?)').get(ownerAccountId) as { n?: number })?.n || 0)
      : Number((db.prepare('SELECT COUNT(*) AS n FROM clip_captions').get() as { n?: number })?.n || 0);
  return {
    dbPath: path.join(getWorkDir('db'), 'kiwastudio.sqlite'),
    engine: 'sqlite_relational',
    counts: {
      streamers: countOf('streamers'),
      clips: countOf('clips'),
      captions: countCaptions(),
      templates: countOf('brand_templates'),
      posts: countOf('scheduled_posts'),
    },
  };
}
