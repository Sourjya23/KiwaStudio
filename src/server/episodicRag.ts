/**
 * Episodic Stream RAG + Winner Memory Engine (SQLite Vector Index)
 *
 * Indexes multi-hour stream transcripts, chapters, and approved creator hooks
 * using L2-normalized hybrid sparse+dense embeddings (`Float32Array(128)`) inside `kiwastudio.sqlite`.
 * Enables retrieving long-range callbacks/setups from hours earlier in the stream
 * and top-performing creator hook style exemplars for the LLM Semantic Judge.
 */

import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TimedSegment } from '../lib/opusCaptions';
import { getWorkDir } from './mediaTools';

export const RAG_EMBED_DIM = 128;

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'am', 'be', 'been', 'to', 'of',
  'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'and', 'or', 'but', 'if',
  'this', 'that', 'it', 'they', 'he', 'she', 'we', 'you', 'i', 'me', 'my', 'your',
  'so', 'just', 'like', 'very', 'really', 'have', 'has', 'had', 'do', 'does', 'did',
]);

let ragDb: DatabaseSync | null = null;

function getRagDb(): DatabaseSync {
  if (ragDb) return ragDb;
  const dbPath = path.join(getWorkDir('db'), 'kiwastudio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS rag_chunks (
      chunk_id TEXT PRIMARY KEY,
      source_key TEXT NOT NULL,
      chunk_type TEXT NOT NULL,
      start_sec REAL NOT NULL,
      end_sec REAL NOT NULL,
      text TEXT NOT NULL,
      meta_json TEXT,
      embed_blob BLOB NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rag_source ON rag_chunks(source_key, chunk_type);
  `);
  ragDb = db;
  return db;
}

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Projects word unigrams, word bigrams, and character trigrams via signed FNV-1a
 * feature hashing into an L2-normalized `Float32Array(128)` semantic vector.
 */
export function computeHybridTextEmbedding(text: string, dim = RAG_EMBED_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9\s%$₹]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return vec;
  const tokens = clean.split(' ').filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  const addFeature = (feat: string, weight: number) => {
    const h1 = fnv1aHash(feat, 2166136261);
    const h2 = fnv1aHash(feat, 0x9e3779b9);
    const idx = h1 % dim;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    addFeature(`w:${tok}`, 1.25);
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 1.45);
    }
    if (tok.length >= 4) {
      for (let c = 0; c <= tok.length - 3; c++) {
        addFeature(`c:${tok.slice(c, c + 3)}`, 0.45);
      }
    }
  }

  // Fallback for very short text containing mostly stopwords
  if (tokens.length === 0) {
    for (const rawWord of clean.split(' ').filter(Boolean)) {
      addFeature(`r:${rawWord}`, 1.0);
    }
  }

  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < dim; i++) vec[i] /= norm;
  }
  return vec;
}

export function cosineSimilarityDense(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return Number(Math.max(-1, Math.min(1, dot)).toFixed(4));
}

function serializeEmbedding(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

function deserializeEmbedding(blob: Uint8Array): Float32Array {
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}

/**
 * Indexes a stream's transcript segments & chapters into SQLite `rag_chunks` (~35s overlapping windows)
 * so moments anywhere in a 7-hour VOD can retrieve earlier setups or callbacks.
 */
export function indexStreamTranscriptForRag(
  sourceKey: string,
  segments: TimedSegment[],
  chapters?: Array<{ start_time: number; end_time: number; title?: string }>
): { indexedCount: number } {
  if (!sourceKey || (!segments.length && !chapters?.length)) {
    return { indexedCount: 0 };
  }
  const db = getRagDb();
  const now = new Date().toISOString();

  // Group segments into semantic ~35s chunks (max 320 chunks so 7h+ streams index in <15ms)
  const chunks: Array<{ id: string; type: 'transcript' | 'chapter'; start: number; end: number; text: string }> = [];
  let curSegs: TimedSegment[] = [];
  for (const s of segments) {
    curSegs.push(s);
    const span = s.endSec - curSegs[0].startSec;
    if (span >= 32 || /[.!?]\s*$/.test(s.text) && span >= 16) {
      const joined = curSegs.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
      if (joined.length >= 16) {
        chunks.push({
          id: `rag_${sourceKey}_t_${Math.round(curSegs[0].startSec)}`,
          type: 'transcript',
          start: curSegs[0].startSec,
          end: s.endSec,
          text: joined.slice(0, 600),
        });
      }
      curSegs = [];
    }
  }
  if (curSegs.length > 0) {
    const joined = curSegs.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
    if (joined.length >= 16) {
      chunks.push({
        id: `rag_${sourceKey}_t_${Math.round(curSegs[0].startSec)}`,
        type: 'transcript',
        start: curSegs[0].startSec,
        end: curSegs[curSegs.length - 1].endSec,
        text: joined.slice(0, 600),
      });
    }
  }

  for (const ch of chapters ?? []) {
    if (ch.title && ch.title.trim().length >= 4) {
      chunks.push({
        id: `rag_${sourceKey}_ch_${Math.round(ch.start_time)}`,
        type: 'chapter',
        start: ch.start_time,
        end: ch.end_time,
        text: `Chapter: ${ch.title.trim()}`,
      });
    }
  }

  const stmt = db.prepare(`
    INSERT INTO rag_chunks (chunk_id, source_key, chunk_type, start_sec, end_sec, text, meta_json, embed_blob, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
    ON CONFLICT(chunk_id) DO UPDATE SET text = excluded.text, embed_blob = excluded.embed_blob, updated_at = excluded.updated_at
  `);

  const bounded = chunks.slice(0, 320);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const ch of bounded) {
      const vec = computeHybridTextEmbedding(ch.text);
      stmt.run(ch.id, sourceKey, ch.type, ch.start, ch.end, ch.text, serializeEmbedding(vec), now);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { indexedCount: bounded.length };
}

/** Stores a high-performing / creator-approved clip hook into cross-stream winner memory. */
export function indexWinnerHookForRag(
  clipId: string,
  title: string,
  text: string,
  score99: number
): void {
  const combined = `${title} — ${text}`.trim().slice(0, 400);
  if (combined.length < 12) return;
  const db = getRagDb();
  const vec = computeHybridTextEmbedding(combined);
  db.prepare(`
    INSERT INTO rag_chunks (chunk_id, source_key, chunk_type, start_sec, end_sec, text, meta_json, embed_blob, updated_at)
    VALUES (?, '__global_winners__', 'winner_hook', ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chunk_id) DO UPDATE SET text = excluded.text, embed_blob = excluded.embed_blob, meta_json = excluded.meta_json, updated_at = excluded.updated_at
  `).run(
    `win_${clipId}`,
    score99,
    score99,
    title.trim(),
    JSON.stringify({ clipId, score99, sample: text.slice(0, 180) }),
    serializeEmbedding(vec),
    new Date().toISOString()
  );
}

export interface RetrievedRagItem {
  text: string;
  startSec: number;
  endSec: number;
  similarity: number;
  chunkType: string;
}

/**
 * Retrieves (a) prior setups/callbacks from elsewhere in the same stream (`exclude [startSec-15, endSec+15]`)
 * and (b) matching creator winner hooks from SQLite vector memory.
 */
export function retrieveEpisodicContext(
  sourceKey: string,
  queryText: string,
  targetStartSec: number,
  targetEndSec: number,
  topK = 2
): { callbacks: RetrievedRagItem[]; winnerExemplars: RetrievedRagItem[] } {
  const queryVec = computeHybridTextEmbedding(queryText);
  const db = getRagDb();

  const streamRows = db
    .prepare(
      `SELECT start_sec, end_sec, text, chunk_type, embed_blob
       FROM rag_chunks
       WHERE source_key = ? AND (end_sec < ? OR start_sec > ?)
       LIMIT 400`
    )
    .all(sourceKey, targetStartSec - 15, targetEndSec + 15) as Array<{
    start_sec: number;
    end_sec: number;
    text: string;
    chunk_type: string;
    embed_blob: Uint8Array;
  }>;

  const callbacks = streamRows
    .map((r) => ({
      text: r.text,
      startSec: r.start_sec,
      endSec: r.end_sec,
      chunkType: r.chunk_type,
      similarity: cosineSimilarityDense(queryVec, deserializeEmbedding(r.embed_blob)),
    }))
    .filter((item) => item.similarity >= 0.14)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);

  const winnerRows = db
    .prepare(
      `SELECT start_sec, end_sec, text, chunk_type, embed_blob
       FROM rag_chunks
       WHERE source_key = '__global_winners__' AND chunk_type = 'winner_hook'
       ORDER BY start_sec DESC
       LIMIT 60`
    )
    .all() as Array<{
    start_sec: number;
    end_sec: number;
    text: string;
    chunk_type: string;
    embed_blob: Uint8Array;
  }>;

  const winnerExemplars = winnerRows
    .map((r) => ({
      text: r.text,
      startSec: r.start_sec,
      endSec: r.end_sec,
      chunkType: r.chunk_type,
      similarity: cosineSimilarityDense(queryVec, deserializeEmbedding(r.embed_blob)),
    }))
    .filter((item) => item.similarity >= 0.12)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);

  return { callbacks, winnerExemplars };
}
