export interface QuotaCheckResult {
  allowed: boolean;
  authRequired?: boolean;
  reason?: string;
  badgeLabel?: string;
}

export function formatBadgeFromPlan(plan?: {
  isUnlimited?: boolean;
  isCreator?: boolean;
  tier?: string;
  remainingCredits?: number;
}): string {
  if (!plan) return '10 CR · 1 EXP';
  if (plan.isUnlimited || plan.isCreator || plan.tier === 'unlimited' || plan.tier === 'creator') {
    return 'UNLIMITED ∞';
  }
  if (plan.tier === 'plan_899' || plan.tier === 'plan_1999' || plan.tier === 'plan_3999') {
    return `${plan.remainingCredits ?? 0} CR · PRO`;
  }
  return `${plan.remainingCredits ?? 10} CR · 1 EXP`;
}

export function emitQuotaRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kiwa:quota-changed'));
  }
}

export async function consumeClipCreditsClient(durationSec: number): Promise<QuotaCheckResult> {
  try {
    const resp = await fetch('/api/opus/plan/consume-clip', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSec }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      allowed?: boolean;
      authRequired?: boolean;
      reason?: string;
      plan?: { isUnlimited?: boolean; tier?: string; remainingCredits?: number };
    };
    emitQuotaRefresh();
    return {
      allowed: resp.ok && json.allowed !== false,
      authRequired: resp.status === 401 || Boolean(json.authRequired),
      reason: json.reason,
      badgeLabel: formatBadgeFromPlan(json.plan),
    };
  } catch {
    return { allowed: false, authRequired: true, reason: 'Sign in required.' };
  }
}

export async function consumeExportQuotaClient(): Promise<QuotaCheckResult> {
  try {
    const resp = await fetch('/api/opus/plan/consume-export', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    });
    const json = (await resp.json().catch(() => ({}))) as {
      allowed?: boolean;
      authRequired?: boolean;
      reason?: string;
      plan?: { isUnlimited?: boolean; tier?: string; remainingCredits?: number };
    };
    emitQuotaRefresh();
    return {
      allowed: resp.ok && json.allowed !== false,
      authRequired: resp.status === 401 || Boolean(json.authRequired),
      reason: json.reason,
      badgeLabel: formatBadgeFromPlan(json.plan),
    };
  } catch {
    return { allowed: false, authRequired: true, reason: 'Sign in required.' };
  }
}
