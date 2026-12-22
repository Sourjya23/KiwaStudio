/**
 * Narrative Clip Post-Caption Writer
 *
 * Listens to the entire generated clip (spoken conversation + acoustic energy/pitch tones),
 * understands who did what, emotional peaks (cheers, intensity, silence-to-burst), and stakes,
 * and synthesizes an active broadcast-style narrative post caption
 * (e.g. "G hits the Dagger to win it all for UTAH") rather than truncating a random subtitle line.
 */

import type { WordCue } from '../types';
import { estimateVoicePitchHz } from './audioPrescan';
import { execFileAsync, FFMPEG } from './mediaTools';
import { analyzeAudioSignals, probeMedia, type AudioSignalReport } from './opusPerception';
import { extractTranscriptFromLocalVideo } from './opusTranscript';

export type NarrativeTone =
  | 'euphoric-climax'
  | 'clutch-hype'
  | 'shocking-twist'
  | 'heated-debate'
  | 'comedic-chaos'
  | 'inspiring-insight';

export interface NarrativeCaptionResult {
  headlineCaption: string;
  socialCaption: string;
  tone: NarrativeTone;
  toneLabel: string;
  entitiesDetected: string[];
  hashtags: string[];
  heardTranscript: string;
  chapterContext?: string;
  source: 'gemini' | 'ollama' | 'narrative-nlp';
}

const STOP_NAMES = new Set([
  'the', 'and', 'for', 'this', 'that', 'with', 'from', 'just', 'now', 'here', 'there',
  'what', 'when', 'where', 'why', 'how', 'wait', 'look', 'watch', 'guys', 'bro', 'man',
  'yeah', 'okay', 'oh', 'god', 'way', 'all', 'out', 'win', 'won', 'hit', 'hits',
  'nba', 'finals', 'quarter', 'crowd', 'streamer', 'team', 'clip', 'game', 'shot',
]);

async function analyzeClipAcousticEmotion(
  videoPath?: string | null,
  fallbackAudio?: AudioSignalReport | null
): Promise<{
  peakDb: number;
  meanDb: number;
  surgeDeltaDb: number;
  pitchPeakHz: number;
  toneCues: string[];
}> {
  let report = fallbackAudio ?? null;
  let pitchPeakHz = 0;

  if (videoPath) {
    try {
      const probe = await probeMedia(videoPath);
      if (probe.hasAudio) {
        if (!report) {
          report = await analyzeAudioSignals(videoPath, [], true).catch(() => null);
        }
        // Sample 16kHz PCM across clip to measure vocal pitch excitation
        const pcmOut = await execFileAsync(
          FFMPEG,
          ['-hide_banner', '-loglevel', 'error', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
          { timeout: 15_000, maxBuffer: 12 * 1024 * 1024, encoding: 'buffer' as never }
        ).catch(() => null);
        if (pcmOut && Buffer.isBuffer(pcmOut.stdout) && pcmOut.stdout.length >= 4096) {
          const buf = pcmOut.stdout as Buffer;
          const totalSamples = Math.floor(buf.length / 2);
          const f32 = new Float32Array(Math.min(totalSamples, 16000 * 8));
          const step = Math.max(1, Math.floor(totalSamples / f32.length));
          for (let i = 0; i < f32.length; i++) {
            f32[i] = buf.readInt16LE(Math.min(totalSamples - 1, i * step) * 2) / 32768;
          }
          for (let off = 0; off + 2048 <= f32.length; off += 2048) {
            const hz = estimateVoicePitchHz(f32.subarray(off, off + 2048));
            if (hz > pitchPeakHz) pitchPeakHz = hz;
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const pts = report?.rmsTimeline || [];
  const peakDb = pts.length > 0 ? Math.max(...pts.map((p) => p.rmsDb)) : -16;
  const meanDb = pts.length > 0 ? pts.reduce((a, b) => a + b.rmsDb, 0) / pts.length : -22;
  const surgeDeltaDb = Number((peakDb - meanDb).toFixed(1));
  const toneCues: string[] = [];
  if (surgeDeltaDb >= 7) toneCues.push('Loud Acoustic Eruption / Crowd Cheering');
  if (pitchPeakHz >= 210) toneCues.push(`High Vocal Pitch Surge (${pitchPeakHz} Hz)`);
  if ((report?.silences.length || 0) >= 2 && surgeDeltaDb >= 5) toneCues.push('Tense Pause Into Climax');
  if (toneCues.length === 0) toneCues.push('Conversational / Expressive Delivery');

  return { peakDb, meanDb, surgeDeltaDb, pitchPeakHz, toneCues };
}

function detectNarrativeTone(
  fullText: string,
  surgeDeltaDb: number,
  pitchPeakHz: number
): { tone: NarrativeTone; toneLabel: string } {
  const lower = fullText.toLowerCase();
  if (
    /\b(champion|champions|title|finals|trophy|won it all|buzzer beater|dagger|game winner|walk-off|gold medal)\b/i.test(lower)
  ) {
    return { tone: 'euphoric-climax', toneLabel: 'Championship / Euphoric Climax' };
  }
  if (
    /\b(clutch|last second|overtime|4th quarter|1 hp|comeback|miracle|insane shot|crowd)\b/i.test(lower) ||
    (surgeDeltaDb >= 8 && pitchPeakHz >= 200)
  ) {
    return { tone: 'clutch-hype', toneLabel: 'High-Stakes Clutch Hype' };
  }
  if (/\b(exposed|secret|twist|lied|plot twist|shocked|no way|wait what|caught)\b/i.test(lower)) {
    return { tone: 'shocking-twist', toneLabel: 'Shocking Twist / Reveal' };
  }
  if (/\b(disagree|wrong|argue|debate|never|stop doing|mistake|unpopular)\b/i.test(lower)) {
    return { tone: 'heated-debate', toneLabel: 'Bold Take / Heated Debate' };
  }
  if (/\b(laugh|roast|funny|hilarious|prank|meme|cry laughing)\b/i.test(lower)) {
    return { tone: 'comedic-chaos', toneLabel: 'Comedic Chaos / Reaction' };
  }
  return { tone: 'inspiring-insight', toneLabel: 'Sharp Story & Insight' };
}

function extractEntitiesFromText(text: string): {
  personOrActor: string | null;
  teamOrOrg: string | null;
  allEntities: string[];
} {
  // 1) Look for single-letter or short player callouts ("player named G", "G hits", "G shoots")
  const explicitNameMatch =
    text.match(/\b(?:named|called|player)\s+([A-Z][a-zA-Z0-9]{0,16})\b/) ||
    text.match(/\b([A-Z][a-zA-Z]{2,15})\s+(?:hit|hits|shot|shoots|won|wins|scored|built|said|proved|dropped)\b/);

  // 2) Team / city / ALL-CAPS entity ("UTAH", "LAKERS", "INDIA", "TSM")
  const allCapsMatches = Array.from(
    new Set(
      (text.match(/\b[A-Z]{2,12}\b/g) || []).filter(
        (w) => !STOP_NAMES.has(w.toLowerCase()) && w !== 'NBA' && w !== 'NFL' && w !== 'MVP'
      )
    )
  );
  const forTeamMatch = text.match(/\b(?:for|beats?|over|vs)\s+([A-Z][a-zA-Z]{2,14})\b/);

  // 3) General Proper Nouns (capitalized words inside sentences)
  const capWords = Array.from(
    new Set(
      (text.match(/\b[A-Z][a-zA-Z]{1,16}\b/g) || []).filter(
        (w) => !STOP_NAMES.has(w.toLowerCase())
      )
    )
  );

  const actor =
    (explicitNameMatch?.[1] && !STOP_NAMES.has(explicitNameMatch[1].toLowerCase()) ? explicitNameMatch[1] : null) ||
    capWords.find((w) => w.toUpperCase() !== w) ||
    capWords[0] ||
    null;

  const team =
    allCapsMatches[0] ||
    (forTeamMatch?.[1] && forTeamMatch[1] !== actor ? forTeamMatch[1].toUpperCase() : null) ||
    null;

  const allEntities = Array.from(
    new Set([actor, team, ...allCapsMatches, ...capWords].filter((x): x is string => Boolean(x)))
  ).slice(0, 6);

  return { personOrActor: actor, teamOrOrg: team, allEntities };
}

function buildDeterministicNarrativeHeadline(params: {
  fullText: string;
  clipTitle?: string;
  chapterTitle?: string;
  streamerName?: string;
  tone: NarrativeTone;
  entities: { personOrActor: string | null; teamOrOrg: string | null; allEntities: string[] };
}): { headlineCaption: string; hashtags: string[] } {
  const { fullText, clipTitle, chapterTitle, streamerName, tone, entities } = params;
  const lower = fullText.toLowerCase();
  const actor = entities.personOrActor || streamerName || 'He';
  const team = entities.teamOrOrg;
  const cleanChapter = (chapterTitle || '').replace(/^\d{1,2}:\d{2}(?::\d{2})?\s*[-–|]?\s*/, '').trim();

  // Sports / Clutch Buzzer-Beater Narrative Synthesis
  if (
    /\b(buzzer[\s-]?beater|dagger|game[\s-]?winner|3[\s-]?pointer|final\s+(?:4th\s+)?quarter)\b/i.test(lower) &&
    /\b(won|win|champion|champions|victory|title)\b/i.test(lower)
  ) {
    const moveWord = /\bdagger\b/i.test(lower)
      ? 'Dagger'
      : /\bbuzzer[\s-]?beater\b/i.test(lower)
        ? 'Dagger'
        : 'Game Winner';
    const headline = team
      ? `${actor} hits the ${moveWord} to win it all for ${team}`
      : `${actor} hits the ${moveWord} to win the Championship`;
    return {
      headlineCaption: headline,
      hashtags: ['#NBA', '#BuzzerBeater', '#Clutch', ...(team ? [`#${team.replace(/[^a-zA-Z0-9]/g, '')}`] : []), '#Shorts'],
    };
  }

  if (tone === 'euphoric-climax' || tone === 'clutch-hype') {
    const action = /\bclutch|ace\b/i.test(lower)
      ? 'pulls off an unreal clutch'
      : /\bwin|won|champion\b/i.test(lower)
        ? 'seals the win in the final seconds'
        : 'delivers an unforgettable moment';
    return {
      headlineCaption: team ? `${actor} ${action} for ${team}` : `${actor} ${action}`,
      hashtags: ['#Clutch', '#ViralMoments', '#Hype', ...(team ? [`#${team}`] : []), '#Shorts'],
    };
  }

  if (tone === 'shocking-twist') {
    const topicNoun =
      fullText.match(/\b(?:about|behind|inside)\s+([a-zA-Z0-9\s]{4,28})/i)?.[1]?.trim() ||
      'the hidden truth nobody saw coming';
    return {
      headlineCaption: `${actor} exposes ${topicNoun}`,
      hashtags: ['#PlotTwist', '#Exposed', '#Viral', '#Reels'],
    };
  }

  if (tone === 'heated-debate') {
    const coreSentence =
      fullText
        .split(/[.!?]+/)
        .map((s) => s.trim())
        .find((s) => s.length >= 18 && s.length <= 76) || clipTitle || `${actor} drops a bold take`;
    return {
      headlineCaption: coreSentence.replace(/\s+/g, ' '),
      hashtags: ['#HotTake', '#PodcastClips', '#Debate', '#Reels'],
    };
  }

  if (tone === 'comedic-chaos') {
    return {
      headlineCaption: `${actor} could not hold it together after this reaction`,
      hashtags: ['#Funny', '#Comedy', '#Reaction', '#Reels'],
    };
  }

  // Insight / Conversation synthesis: weave timestamp/chapter topic with full-clip hook (avoid blind copy-paste)
  const sentences = fullText
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);
  const scored = sentences.map((s) => {
    let sc = 0;
    if (/\b(you|people|never|always|learn|understand|secret|why|how|change|build|win|mistake|truth|future|billion|million)\b/i.test(s)) sc += 2.5;
    if (/\?/.test(s) || /\d/.test(s)) sc += 1.5;
    if (s.length >= 24 && s.length <= 68) sc += 2;
    if (/^(and|so|but|because|then|well|yeah)\b/i.test(s)) sc -= 2;
    return { s, sc };
  });
  scored.sort((a, b) => b.sc - a.sc);

  if (cleanChapter) {
    const chClean = cleanChapter.replace(/[.!?]+$/, '').trim();
    const isStrongQuote = (scored[0]?.sc ?? 0) >= 4.5 && (scored[0]?.s.length ?? 999) <= 62;
    const headline = isStrongQuote
      ? `${chClean}: "${scored[0].s}"`
      : /how|why|what|secret|truth|future/i.test(chClean)
        ? `${actor} on ${chClean}`
        : `Why ${actor}'s take on ${chClean} changes everything`;
    return {
      headlineCaption: headline,
      hashtags: ['#Insights', '#PodcastClips', '#Storytime', '#Shorts'],
    };
  }

  const best = scored[0]?.s || clipTitle || `${actor} breaks down the key moment`;

  return {
    headlineCaption: best.charAt(0).toUpperCase() + best.slice(1),
    hashtags: ['#Insights', '#Storytime', '#Podcast', '#Shorts'],
  };
}

async function tryLlmNarrativeSynthesis(params: {
  transcript: string;
  clipTitle?: string;
  chapterTitle?: string;
  chapterRangeLabel?: string;
  durationSec?: number;
  streamerName?: string;
  toneLabel: string;
  toneCues: string[];
}): Promise<{ headlineCaption?: string; socialCaption?: string; hashtags?: string[]; source: 'gemini' | 'ollama' } | null> {
  const chapterLine = params.chapterTitle
    ? `- Timestamp / Chapter Topic${params.chapterRangeLabel ? ` (${params.chapterRangeLabel})` : ''}: ${params.chapterTitle}\n`
    : '';
  const durLine = params.durationSec ? `- Full Clip Length: ${Math.round(params.durationSec)}s (analyze ALL of it, NOT just the first 3 seconds!)\n` : '';
  const prompt = `You just listened to a FULL video clip end-to-end. Read the entire conversation transcript, the stream timestamp/chapter topic (if given), AND the acoustic mood cues.

RULES:
1. Do NOT just copy-paste the first 3-second opening sentence or generic draft title.
2. Analyze the FULL clip from start to finish (whether 32s, 53s, 98s, or 124s+) and understand what the speaker is actually arguing, revealing, or reacting to.
3. Write a curiosity-driven social caption/headline that makes viewers STOP scrolling and click to watch. Only quote a line verbatim if it genuinely sparks curiosity.
4. Active present tense, 6-14 words, captures WHO did WHAT + WHY it matters / emotional payoff.
   - Example: a player named G hitting a 4th-quarter buzzer-beater for Utah -> "G hits the Dagger to win it all for UTAH"

Clip Metadata:
- Streamer/Speaker: ${params.streamerName || 'Unknown'}
${chapterLine}${durLine}- Draft Title: ${params.clipTitle || 'Highlight'}
- Detected Audio & Mood Tone: ${params.toneLabel} (${params.toneCues.join(', ')})
- Full Spoken Conversation (entire clip): "${params.transcript.slice(0, 6000)}"

Return ONLY valid JSON:
{"headlineCaption":"...","socialCaption":"1-2 line curiosity-driven post caption matching the clip tone and chapter topic","hashtags":["#tag1","#tag2","#tag3","#tag4"]}`;

  // 1) Optional Gemini API
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.KIWA_GEMINI_MODEL || 'gemini-3.5-flash-lite';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.35, responseMimeType: 'application/json' },
          }),
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(raw.replace(/```json|```/gi, '').trim()) as {
          headlineCaption?: string;
          socialCaption?: string;
          hashtags?: string[];
        };
        if (parsed.headlineCaption) {
          return { ...parsed, source: 'gemini' };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 2) Optional Local Ollama
  try {
    const baseUrl = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const model = process.env.KIWA_OLLAMA_MODEL || 'llama3.2';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    const resp = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, format: 'json', stream: false }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as { response?: string };
      const raw = json.response || '';
      const parsed = JSON.parse(raw.replace(/```json|```/gi, '').trim()) as {
        headlineCaption?: string;
        socialCaption?: string;
        hashtags?: string[];
      };
      if (parsed.headlineCaption) {
        return { ...parsed, source: 'ollama' };
      }
    }
  } catch {
    // Fallback below
  }

  return null;
}

export async function synthesizeNarrativePostCaption(params: {
  clipTitle?: string;
  chapterTitle?: string;
  chapterRangeLabel?: string;
  durationSec?: number;
  streamerName?: string;
  videoPath?: string | null;
  captions?: WordCue[];
  transcriptText?: string;
  enableLlm?: boolean;
}): Promise<NarrativeCaptionResult> {
  let spokenLines = (params.captions || [])
    .filter((c) => !String(c.id || '').startsWith('hook_') && !/^\[.*\]$/.test(c.text.trim()))
    .map((c) => c.text.trim())
    .filter(Boolean);

  let fullText = (params.transcriptText || spokenLines.join(' ')).trim();

  // Listen to clip audio if transcript is sparse or missing
  if (fullText.split(/\s+/).length < 5 && params.videoPath) {
    try {
      const stt = await extractTranscriptFromLocalVideo(params.videoPath);
      if (stt.fullText.trim().length > fullText.length) {
        fullText = stt.fullText.trim();
        spokenLines = stt.segments.map((s) => s.text.trim()).filter(Boolean);
      }
    } catch {
      // Non-fatal
    }
  }

  const effectiveContext = [params.chapterTitle, fullText, params.clipTitle].filter(Boolean).join('. ').trim();
  const acoustics = await analyzeClipAcousticEmotion(params.videoPath);
  const { tone, toneLabel } = detectNarrativeTone(effectiveContext, acoustics.surgeDeltaDb, acoustics.pitchPeakHz);
  const entities = extractEntitiesFromText(effectiveContext);

  if (params.enableLlm !== false && effectiveContext.length >= 16) {
    const llmOut = await tryLlmNarrativeSynthesis({
      transcript: fullText || effectiveContext,
      clipTitle: params.clipTitle,
      chapterTitle: params.chapterTitle,
      chapterRangeLabel: params.chapterRangeLabel,
      durationSec: params.durationSec,
      streamerName: params.streamerName,
      toneLabel,
      toneCues: acoustics.toneCues,
    });
    if (llmOut?.headlineCaption) {
      const tags = Array.isArray(llmOut.hashtags) && llmOut.hashtags.length > 0 ? llmOut.hashtags : ['#Shorts', '#Reels'];
      return {
        headlineCaption: llmOut.headlineCaption.trim(),
        socialCaption:
          llmOut.socialCaption?.trim() || `${llmOut.headlineCaption.trim()}\n\n${tags.join(' ')}`,
        tone,
        toneLabel,
        entitiesDetected: entities.allEntities,
        hashtags: tags,
        heardTranscript: fullText || params.clipTitle || '',
        chapterContext: params.chapterTitle,
        source: llmOut.source,
      };
    }
  }

  const fallback = buildDeterministicNarrativeHeadline({
    fullText: fullText || effectiveContext,
    clipTitle: params.clipTitle,
    chapterTitle: params.chapterTitle,
    streamerName: params.streamerName,
    tone,
    entities,
  });

  const toneSuffix =
    acoustics.surgeDeltaDb >= 7
      ? 'Watch how the energy explodes at the climax.'
      : 'Full moment from the conversation.';

  return {
    headlineCaption: fallback.headlineCaption,
    socialCaption: `${fallback.headlineCaption}\n\n${toneSuffix}\n${fallback.hashtags.join(' ')}`,
    tone,
    toneLabel,
    entitiesDetected: entities.allEntities,
    hashtags: fallback.hashtags,
    heardTranscript: fullText || params.clipTitle || '',
    chapterContext: params.chapterTitle,
    source: 'narrative-nlp',
  };
}
