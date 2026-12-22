/**
 * Zero-API / Optional Local LLM Semantic Judge for Viral Candidates
 * Synced with SupoClip (`ai.py` 4-axis Virality rubric + `sanitizeHookTitle`)
 * and ViralCutter (`create_viral_segments.py` 4-stage JSON recovery + `startText` anchor snapping).
 */

import { indexWinnerHookForRag, retrieveEpisodicContext } from './episodicRag';
import type { FusionCandidate } from './momentFusion';

export interface ViralityRubric4 {
  hookScore: number; // 0..25
  engagementScore: number; // 0..25
  valueScore: number; // 0..25
  shareabilityScore: number; // 0..25
}

interface JudgeAssessment {
  id: string;
  keep: boolean;
  startSec?: number;
  endSec?: number;
  startText?: string;
  title?: string;
  whyViral?: string;
  hookType?: 'question' | 'statement' | 'statistic' | 'story' | 'contrast' | 'none';
  scoreDelta?: number;
  hookScore?: number;
  engagementScore?: number;
  valueScore?: number;
  shareabilityScore?: number;
}

function buildJudgePrompt(
  candidates: FusionCandidate[],
  ragHints?: Map<string, { priorSetup?: string; styleRef?: string }>
): string {
  const rows = candidates.slice(0, 12).map((c) => {
    const rag = ragHints?.get(c.id);
    return {
      id: c.id,
      title: c.suggestedTitle || c.hookSentence || c.text.slice(0, 60),
      startSec: c.startSec,
      endSec: c.endSec,
      baselineScore: c.viralScore99,
      ...(c.tcnPattern ? { arcPattern: c.tcnPattern } : {}),
      ...(rag?.priorSetup ? { priorSetup: rag.priorSetup } : {}),
      ...(rag?.styleRef ? { winnerHookRef: rag.styleRef } : {}),
      text: c.text.slice(0, 460),
    };
  });

  return `You are a short-form viral video editor. Score each clip using SupoClip's 4-dimension rubric (each 0-25 integers; total 0-99):
- hookScore (0-25): scroll-stopping opening in first 3s (never start mid-thought or on "he/it/that/so like")
- engagementScore (0-25): emotional tension, curiosity, pacing
- valueScore (0-25): crisp takeaway, punchline, or entertainment payoff
- shareabilityScore (0-25): save/DM trigger
For each clip return: startText (first 3-5 exact words if opening should snap forward), concise punchy hook title (preserve %/$/₹ symbols), hookType (question|statement|statistic|story|contrast), and 1-sentence whyViral in English.

Return ONLY valid JSON:
{"results":[{"id":"...","keep":true,"startSec":0,"endSec":0,"startText":"","title":"...","hookType":"question","whyViral":"...","hookScore":20,"engagementScore":20,"valueScore":18,"shareabilityScore":18,"scoreDelta":0}]}

Candidates:
${JSON.stringify(rows)}`;
}

/**
 * ViralCutter 4-stage bulletproof LLM JSON recovery:
 * Stage A: strip DeepSeek <think> blocks & markdown fences -> direct JSON.parse
 * Stage B: balanced outer `{...}` scan
 * Stage C: item-by-item `{...}` salvage inside truncated `"results": [` arrays
 */
export function cleanAndParseLlmJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  // Stage A: direct parse or outer brace slice
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
    } catch {
      // continue to balanced scan & item salvage
    }
  }

  // Stage B: balanced object scan starting from key `"results"`
  const resultsIdx = cleaned.indexOf('"results"');
  if (resultsIdx !== -1) {
    const openBefore = cleaned.lastIndexOf('{', resultsIdx);
    if (openBefore !== -1) {
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let i = openBefore; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(cleaned.slice(openBefore, i + 1)) as Record<string, unknown>;
            } catch {
              break;
            }
          }
        }
      }
    }

    // Stage C: salvage complete `{...}` objects from truncated array (hit max_tokens mid-response)
    const arrOpen = cleaned.indexOf('[', resultsIdx);
    if (arrOpen !== -1) {
      const salvaged: unknown[] = [];
      let objStart = -1;
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let i = arrOpen + 1; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart !== -1) {
            try {
              salvaged.push(JSON.parse(cleaned.slice(objStart, i + 1)));
            } catch {}
            objStart = -1;
          }
        } else if (ch === ']' && depth === 0) {
          break;
        }
      }
      if (salvaged.length > 0) {
        return { results: salvaged };
      }
    }
  }

  return null;
}

/**
 * SupoClip hook title sanitizer: preserves `%`, `$`, `₹`, `€` number signs and collapses stray spaces.
 */
export function sanitizeHookTitle(title: string, sourceText = ''): string {
  let out = title.replace(/\s+/g, ' ').trim();
  if (!out) return out;
  for (const sym of ['%', '$', '₹', '€', '£']) {
    const m = sourceText.match(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*\\${sym}|\\${sym}\\s*(\\d+(?:[.,]\\d+)?)`));
    if (m && !out.includes(sym)) {
      const digits = m[1] || m[2];
      if (digits && out.includes(digits)) {
        out = out.replace(digits, sym === '%' ? `${digits}%` : `${sym}${digits}`);
      }
    }
  }
  return out.slice(0, 90);
}

/**
 * ViralCutter fuzzy start-text anchor snapping: snaps opening timestamp onto exact cue matching `startText`.
 */
export function snapStartSecByTextAnchor(
  segments: FusionCandidate['segments'],
  startText: string | undefined,
  fallbackSec: number
): number {
  if (!startText || !segments || segments.length === 0) return fallbackSec;
  const needleWords = startText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (needleWords.length === 0) return fallbackSec;
  const prefix = needleWords.slice(0, Math.min(3, needleWords.length)).join(' ');
  const hit = segments.find((seg) => seg.text.toLowerCase().replace(/[^a-z0-9\s]/g, '').includes(prefix));
  if (hit && Math.abs(hit.startSec - fallbackSec) <= 10) {
    return Number(hit.startSec.toFixed(2));
  }
  return fallbackSec;
}

async function callOllamaJudge(prompt: string): Promise<string | null> {
  const baseUrl = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const model = process.env.KIWA_OLLAMA_MODEL || 'llama3.2';
  try {
    const tags = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(450) });
    if (!tags.ok) return null;

    const res = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        format: 'json',
        options: { temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(18_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    return data.response || null;
  } catch {
    return null;
  }
}

async function callGeminiJudge(prompt: string): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.KIWA_GEMINI_MODEL || 'gemini-3.5-flash-lite';
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text || null;
  } catch {
    return null;
  }
}

export interface SemanticJudgeResult {
  candidates: FusionCandidate[];
  judgeUsed: 'ollama' | 'gemini' | 'none';
}

export async function runOptionalSemanticJudge(
  candidates: FusionCandidate[],
  maxEvaluate = 12,
  sourceKey?: string
): Promise<SemanticJudgeResult> {
  const spoken = candidates.filter((c) => c.text.trim().length >= 30).slice(0, maxEvaluate);
  if (spoken.length === 0) {
    return { candidates, judgeUsed: 'none' };
  }

  const ragHints = new Map<string, { priorSetup?: string; styleRef?: string }>();
  if (sourceKey) {
    for (const c of spoken) {
      try {
        const ctx = retrieveEpisodicContext(sourceKey, c.text.slice(0, 320), c.startSec, c.endSec, 2);
        const priorSetup = ctx.callbacks[0]?.text.slice(0, 180);
        const styleRef = ctx.winnerExemplars[0]?.text.slice(0, 120);
        if (priorSetup || styleRef) {
          ragHints.set(c.id, { priorSetup, styleRef });
        }
      } catch {
        // Non-fatal: RAG retrieval fallback
      }
    }
  }

  const prompt = buildJudgePrompt(spoken, ragHints);
  let judgeUsed: SemanticJudgeResult['judgeUsed'] = 'none';
  let raw: string | null = null;

  if (process.env.GEMINI_API_KEY) {
    raw = await callGeminiJudge(prompt);
    if (raw) judgeUsed = 'gemini';
  }
  if (!raw) {
    raw = await callOllamaJudge(prompt);
    if (raw) judgeUsed = 'ollama';
  }

  if (!raw) return { candidates, judgeUsed: 'none' };

  const parsed = cleanAndParseLlmJson(raw);
  const results = Array.isArray(parsed?.results) ? (parsed.results as JudgeAssessment[]) : [];
  if (results.length === 0) return { candidates, judgeUsed: 'none' };

  const map = new Map(results.map((r) => [r.id, r]));
  const updated = candidates.map((c) => {
    const j = map.get(c.id);
    if (!j) return c;

    // SupoClip 4-axis rubric score if returned, blended cleanly with delta fallback
    const hasRubric =
      typeof j.hookScore === 'number' &&
      typeof j.engagementScore === 'number' &&
      typeof j.valueScore === 'number' &&
      typeof j.shareabilityScore === 'number';
    const rubricSum = hasRubric
      ? Math.max(40, Math.min(99, Math.round(j.hookScore! + j.engagementScore! + j.valueScore! + j.shareabilityScore!)))
      : null;

    const delta = Math.max(-8, Math.min(8, Number(j.scoreDelta || 0)));
    const nextScore = rubricSum !== null
      ? Math.round(c.viralScore99 * 0.45 + rubricSum * 0.55)
      : Math.max(45, Math.min(99, Math.round(c.viralScore99 + delta)));

    const anchoredStart = snapStartSecByTextAnchor(c.segments, j.startText, c.startSec);
    const safeStart =
      typeof j.startSec === 'number' && Math.abs(j.startSec - anchoredStart) <= 8
        ? Number(j.startSec.toFixed(2))
        : anchoredStart;
    const safeEnd =
      typeof j.endSec === 'number' && j.endSec - safeStart >= 12 && Math.abs(j.endSec - c.endSec) <= 8
        ? Number(j.endSec.toFixed(2))
        : c.endSec;

    return {
      ...c,
      startSec: safeStart,
      endSec: safeEnd,
      durationSec: Number(Math.max(8, safeEnd - safeStart).toFixed(2)),
      viralScore99: nextScore,
      suggestedTitle:
        typeof j.title === 'string' && j.title.trim().length > 4
          ? sanitizeHookTitle(j.title, c.text)
          : c.suggestedTitle,
      whyViral: typeof j.whyViral === 'string' && j.whyViral.trim().length > 6 ? j.whyViral.trim() : c.whyViral,
    };
  });

  const filtered = updated.filter((c) => {
    const j = map.get(c.id);
    return !j || j.keep !== false || c.viralScore99 >= 85;
  });

  const finalList = (filtered.length > 0 ? filtered : updated).sort((a, b) => b.viralScore99 - a.viralScore99);
  for (const winner of finalList) {
    if (winner.viralScore99 >= 85 && (winner.suggestedTitle || winner.hookSentence)) {
      try {
        indexWinnerHookForRag(
          winner.id,
          winner.suggestedTitle || winner.hookSentence || '',
          winner.text,
          winner.viralScore99
        );
      } catch {
        // Non-fatal: SQLite winner memory indexing skipped
      }
    }
  }

  return {
    candidates: finalList,
    judgeUsed,
  };
}
