/**
 * Pre-Clip Entertainment Topics Gate (ported from opus-pro/reel-runbook `entertainment-rubric.md`).
 *
 * Kept strictly separate from Hook / Virality score: prevents polishing "like trap" or
 * "trivia nobody asked for" clips that people watch passively but never share in DMs.
 */

export type EntertainmentVerdict = 'GREENLIGHT' | 'REWORK' | 'KILL';
export type EntertainmentProfile =
  | 'Hit shape'
  | 'Like trap'
  | 'Smart but cold'
  | 'Rage bait'
  | 'Trivia nobody asked for';

export interface EntertainmentGateResult {
  totalScore: number; // 0..100
  verdict: EntertainmentVerdict;
  profile: EntertainmentProfile;
  ahaScore: number; // 0..10
  shareScore: number; // 0..10
  dimensions: {
    whoCares: number; // 0..10 (wt 15)
    fresh: number; // 0..10 (wt 10)
    surprise: number; // 0..10 (wt 15)
    click: number; // 0..10 (wt 10, truth-capped at 4 if unverified)
    shareMotive: number; // 0..10 (wt 20)
    arousal: number; // 0..10 (wt 10)
    depth: number; // 0..10 (wt 10)
    series: number; // 0..10 (wt 10)
  };
}

const SHARE_TRIGGER_RE =
  /\b(send this|tag someone|you need to|everyone does|wait till|nobody tells you|the real reason|mistake|secret|actually|actually works|how to|stop doing|never)\b/i;
const SURPRISE_RE =
  /\b(wait|plot twist|turns out|unexpected|actually|insane|crazy|no way|bro what|wtf|shocking|never knew|truth is)\b/i;
const RAGE_RE =
  /\b(stupid|idiot|trash|scam|worst|hate|ruined|overrated|garbage|cancelled)\b/i;
const NUMBER_PROOF_RE = /\b\d+(?:\.\d+)?%|\$\d+|\b\d+\s*(?:million|billion|x|times|days|hours|seconds)\b/i;

function clamp10(v: number): number {
  return Math.max(0, Math.min(10, Number(v.toFixed(1))));
}

/**
 * Evaluates a candidate clip's underlying topic/shareability using the 8-dimension
 * `reel-runbook` entertainment rubric.
 */
export function evaluateEntertainmentTopic(input: {
  text: string;
  hookSentence?: string;
  audioEnergy?: number;
  chatVelocity?: number;
  durationSec?: number;
}): EntertainmentGateResult {
  const combined = `${input.hookSentence || ''} ${input.text || ''}`.trim();
  const words = combined.split(/\s+/).filter(Boolean).length;

  const hasShareTrigger = SHARE_TRIGGER_RE.test(combined);
  const hasSurprise = SURPRISE_RE.test(combined);
  const hasNumberProof = NUMBER_PROOF_RE.test(combined);
  const hasRage = RAGE_RE.test(combined);
  const energy = Math.max(0, Math.min(1, input.audioEnergy ?? 0.5));
  const chat = Math.max(0, Math.min(1, input.chatVelocity ?? 0.4));

  const whoCares = clamp10(4.5 + (words >= 12 ? 1.5 : 0) + (hasShareTrigger ? 1.8 : 0) + chat * 1.8);
  const fresh = clamp10(5.2 + (hasSurprise ? 2.0 : 0) + (hasNumberProof ? 1.4 : 0));
  const surprise = clamp10(4.0 + (hasSurprise ? 3.2 : 0) + (hasNumberProof ? 1.2 : 0) + energy * 1.2);
  // Truth cap: unverifiable claims without concrete numbers cap click at 4..6 unless grounded
  const rawClick = 4.2 + (hasNumberProof ? 3.4 : 0) + (hasSurprise ? 1.6 : 0);
  const click = clamp10(hasNumberProof ? rawClick : Math.min(6.0, rawClick));
  const shareMotive = clamp10(3.8 + (hasShareTrigger ? 3.0 : 0) + (hasNumberProof ? 1.2 : 0) + chat * 2.0);
  const arousal = clamp10(3.5 + energy * 4.0 + chat * 2.0 + (hasRage ? 1.0 : 0));
  const depth = clamp10(words >= 25 ? 6.8 : words >= 12 ? 5.5 : 3.5);
  const series = clamp10(5.5 + (hasShareTrigger ? 1.5 : 0));

  const totalScore = Math.round(
    (whoCares * 15 +
      fresh * 10 +
      surprise * 15 +
      click * 10 +
      shareMotive * 20 +
      arousal * 10 +
      depth * 10 +
      series * 10) /
      10
  );

  const ahaScore = Number(((surprise * 15 + click * 10) / 25).toFixed(1));
  const shareScore = Number(((shareMotive * 20 + arousal * 10) / 30).toFixed(1));

  let verdict: EntertainmentVerdict = 'REWORK';
  if (whoCares <= 3 || fresh <= 2) {
    verdict = 'KILL';
  } else if (totalScore >= 70 && shareMotive >= 6 && (ahaScore >= 6 || arousal >= 7)) {
    verdict = 'GREENLIGHT';
  }

  let profile: EntertainmentProfile = 'Hit shape';
  if (hasRage && shareMotive < 6) {
    profile = 'Rage bait';
  } else if (ahaScore >= 6 && arousal < 5) {
    profile = 'Smart but cold';
  } else if (whoCares >= 6 && shareMotive < 6) {
    profile = 'Like trap';
  } else if (verdict !== 'GREENLIGHT') {
    profile = 'Trivia nobody asked for';
  }

  return {
    totalScore,
    verdict,
    profile,
    ahaScore,
    shareScore,
    dimensions: {
      whoCares,
      fresh,
      surprise,
      click,
      shareMotive,
      arousal,
      depth,
      series,
    },
  };
}
