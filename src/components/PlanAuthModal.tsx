import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  Crown,
  ExternalLink,
  Loader2,
  LogOut,
  Play,
  QrCode,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';

interface PlanAuthModalProps {
  onClose?: () => void;
  embedded?: boolean;
  onLoadSampleReel: (publicUrl: string, durationSec: number) => void;
  onStatusChanged: (summaryLabel: string) => void;
  onOpenLogin?: () => void;
  onRedirectDashboard?: () => void;
  onSignOutRedirect?: () => void;
  onNotify: (msg: string) => void;
}

interface PricingPlanSpec {
  id: 'plan_899' | 'plan_1999' | 'plan_3999';
  name: string;
  badge: string;
  amountInr: number;
  amountMinor: number;
  credits: number;
  clipMinutes: number;
  editingAccess: 'basic' | 'standard' | 'pro' | 'full';
  editingLabel: string;
  exportLimit: number;
  socialAccountsLimit: 1 | 3 | 7;
  bundleAudioLimit: number;
  tagline: string;
  popular?: boolean;
}

interface RuntimeStatus {
  gpuAcceleration: string;
  ollamaRequired: boolean;
  sqliteReady: boolean;
  ffmpegReady: boolean;
  whisperReady: boolean;
  auth: { signedIn: boolean };
  plan: {
    tier: 'free' | 'plan_899' | 'plan_1999' | 'plan_3999' | 'unlimited';
    isUnlimited: boolean;
    creditsTotal: number;
    creditsUsed: number;
    remainingCredits: number;
    remainingMinutes: number;
    editingAccess: 'basic' | 'standard' | 'pro' | 'full';
    exportsUsed: number;
    exportLimit: number;
    remainingExports: number;
    socialAccountsLimit: number;
    bundleAudioUsed: number;
    bundleAudioLimit: number;
    remainingBundleAudio: number;
    freeExportsUsed: number;
    freeExportLimit: number;
    remainingFreeExports: number;
    canClip: boolean;
    canExport: boolean;
  };
  packs?: PricingPlanSpec[];
}

interface ActiveUpiOrder {
  orderId: string;
  packId: PricingPlanSpec['id'];
  packName: string;
  credits: number;
  clipMinutes: number;
  exportLimitAdded: number;
  socialAccountsLimit: number;
  bundleAudioLimitAdded: number;
  amountInr: number;
  amountDisplay: string;
  upiId: string;
  upiUri: string;
  qrSvgDataUrl: string;
  mode: string;
}

const FALLBACK_PLANS: PricingPlanSpec[] = [
  {
    id: 'plan_899',
    name: 'Starter Plan',
    badge: 'STARTER',
    amountInr: 899,
    amountMinor: 89900,
    credits: 110,
    clipMinutes: 55,
    editingAccess: 'standard',
    editingLabel: 'Standard Editing (Reframe, Fonts & Sync)',
    exportLimit: 20,
    socialAccountsLimit: 1,
    bundleAudioLimit: 20,
    tagline: 'Solo creator starter tier',
  },
  {
    id: 'plan_1999',
    name: 'Growth Plan',
    badge: 'POPULAR',
    amountInr: 1999,
    amountMinor: 199900,
    credits: 250,
    clipMinutes: 125,
    editingAccess: 'pro',
    editingLabel: 'Pro Editing (+ Cold-Open, Bleep & Polish)',
    exportLimit: 60,
    socialAccountsLimit: 3,
    bundleAudioLimit: 60,
    tagline: 'Multi-platform daily Reels & Shorts',
    popular: true,
  },
  {
    id: 'plan_3999',
    name: 'Scale Plan',
    badge: 'SCALE · 520 CR',
    amountInr: 3999,
    amountMinor: 399900,
    credits: 520,
    clipMinutes: 260,
    editingAccess: 'full',
    editingLabel: 'Full Studio (Quad-Cam, Alpha Chat, XML & Script)',
    exportLimit: 150,
    socialAccountsLimit: 7,
    bundleAudioLimit: 150,
    tagline: 'High-volume studio & 7-account workflow',
  },
];

export const PlanAuthModal: React.FC<PlanAuthModalProps> = ({
  onClose,
  embedded = false,
  onLoadSampleReel,
  onStatusChanged,
  onOpenLogin,
  onRedirectDashboard,
  onSignOutRedirect,
  onNotify,
}) => {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [usernameInput, setUsernameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [rememberMeInput, setRememberMeInput] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingOrder, setPendingOrder] = useState<ActiveUpiOrder | null>(null);
  const [utrRef, setUtrRef] = useState('');

  const sleepMs = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

  const formatSummaryBadge = (json: RuntimeStatus): string => {
    if (json.plan.isUnlimited || json.plan.tier === 'unlimited') return 'UNLIMITED ∞';
    if (json.plan.tier !== 'free') return `${json.plan.remainingCredits} CR · PRO`;
    return `${json.plan.remainingCredits} CR · 1 EXP`;
  };

  const refreshStatus = async () => {
    try {
      const r = await fetch('/api/opus/runtime-status', { credentials: 'same-origin' });
      const json = (await r.json()) as RuntimeStatus & { ok?: boolean };
      if (json.ok) {
        setStatus(json);
        onStatusChanged(formatSummaryBadge(json));
      }
    } catch { }
  };

  useEffect(() => {
    void refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuthSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const email = emailInput.replace(/[\x00-\x1F\x7F<>]/g, '').trim();
    const cleanUser = usernameInput.replace(/[\x00-\x1F\x7F<>]/g, '').trim();
    if (authMode === 'signup') {
      if (!/^[A-Za-z0-9]{3,24}$/.test(cleanUser)) {
        onNotify('Username must be 3–24 letters or numbers only.');
        return;
      }
      const evResp = await fetch('/api/opus/auth/verify-email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      }).catch(() => null);
      const evJson = (await evResp?.json().catch(() => ({}))) as { valid?: boolean; reason?: string } | undefined;
      if (!evResp?.ok || !evJson?.valid) {
        onNotify(evJson?.reason || 'Email address is invalid or domain not found.');
        return;
      }
      const emailLocal = email.toLowerCase().split('@')[0] || '';
      if (
        passwordInput.length < 8 ||
        !/[A-Z]/.test(passwordInput) ||
        !/[a-z]/.test(passwordInput) ||
        !/\d/.test(passwordInput) ||
        !/[^A-Za-z0-9]/.test(passwordInput) ||
        passwordInput.toLowerCase() === cleanUser.toLowerCase() ||
        (emailLocal && passwordInput.toLowerCase() === emailLocal)
      ) {
        onNotify('Password must be 8+ chars with upper, lower, number, symbol, and differ from username/email.');
        return;
      }
    } else {
      if (!email || !email.includes('@')) {
        onNotify('Enter a valid email address.');
        return;
      }
      if (!passwordInput) {
        onNotify('Please enter your password.');
        return;
      }
    }
    setBusy('signin');
    try {
      onNotify(authMode === 'signin' ? 'Verifying credentials…' : 'Creating encrypted account…');
      await sleepMs(400);
      const endpoint = authMode === 'signin' ? '/api/opus/auth/signin' : '/api/opus/auth/signup';
      const bodyPayload =
        authMode === 'signup'
          ? { username: cleanUser, email, password: passwordInput, rememberMe: rememberMeInput }
          : { email, password: passwordInput, rememberMe: rememberMeInput };
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const json = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        plan?: { isUnlimited?: boolean; tier?: string };
      };
      if (!r.ok || !json.ok) {
        onNotify(json.error || 'Invalid email or password.');
        return;
      }
      setUsernameInput('');
      setEmailInput('');
      setPasswordInput('');
      const unlockedUnlimited = Boolean(json.plan?.isUnlimited || json.plan?.tier === 'unlimited');
      onNotify(
        unlockedUnlimited
          ? 'Signed in! Redirecting to unlimited dashboard…'
          : 'Signed in! Preparing your dashboard…'
      );
      await refreshStatus();
      await sleepMs(650);
      onRedirectDashboard?.();
      onClose?.();
    } finally {
      setBusy(null);
    }
  };

  const handleSignOut = async () => {
    setBusy('signout');
    try {
      onNotify('Ending private session…');
      await sleepMs(450);
      await fetch('/api/opus/auth/signout', { method: 'POST', credentials: 'same-origin' });
      await refreshStatus();
      await sleepMs(450);
      onNotify('Logged out cleanly.');
      onSignOutRedirect?.();
    } finally {
      setBusy(null);
    }
  };

  const handleStartUpiCheckout = async (packId: PricingPlanSpec['id']) => {
    setBusy(packId);
    setUtrRef('');
    try {
      const r = await fetch('/api/opus/plan/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId }),
      });
      const json = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        order?: ActiveUpiOrder;
        error?: string;
      };
      if (r.ok && json.ok && json.order) {
        setPendingOrder(json.order);
      } else {
        onNotify(json.error || 'Could not generate UPI QR order.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyUpiPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOrder) return;
    setBusy('verify');
    try {
      const r = await fetch('/api/opus/plan/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: pendingOrder.orderId,
          paymentRef: utrRef.trim(),
        }),
      });
      const json = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        creditsAdded?: number;
        error?: string;
      };
      if (r.ok && json.ok) {
        onNotify(
          `UPI Verified! Activated ${pendingOrder.packName}: +${json.creditsAdded || pendingOrder.credits} credits, ${pendingOrder.exportLimitAdded} exports & ${pendingOrder.socialAccountsLimit} social account(s).`
        );
        setPendingOrder(null);
        setUtrRef('');
        await refreshStatus();
      } else {
        onNotify(json.error || 'UPI verification failed.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleLoadSample = async () => {
    setBusy('sample');
    try {
      const r = await fetch('/api/opus/sample-reel', { method: 'POST', credentials: 'same-origin' });
      const json = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        publicUrl?: string;
        durationSec?: number;
        error?: string;
      };
      if (r.ok && json.ok && json.publicUrl) {
        onLoadSampleReel(json.publicUrl, json.durationSec || 59.99);
        onClose?.();
      } else {
        onNotify(json.error || 'Could not load sample reel.');
      }
    } finally {
      setBusy(null);
    }
  };

  const plans = status?.packs?.length ? status.packs : FALLBACK_PLANS;
  const isUnlimited = Boolean(status?.plan.isUnlimited || status?.plan.tier === 'unlimited');

  const pageBody = (
    <div className={`space-y-6 ${embedded ? 'max-w-[1320px]' : 'max-w-5xl max-h-[85vh] overflow-y-auto kiwa-scroll p-4'}`}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-[240px]">
          <span className="font-mono-tabular text-xs font-black tracking-[0.09em] uppercase">
            PRICING PLANS, 5-AXIS LIMITS &amp; UPI QR GATEWAY
          </span>
          <span className="flex-1 h-[1px] bg-[var(--line-soft)] hidden sm:block" />
        </div>
        {!embedded && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="kiwa-btn kiwa-btn-white w-8 h-8 !p-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 1. Active Wallet & 5-Limit Usage Strip */}
      <section className={`p-5 sm:p-6 ${isUnlimited ? 'jk-hatch-purple' : 'jk-hatch-yellow'} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--line)] bg-[var(--field)] text-[var(--ink)] font-mono-tabular text-[11px] font-semibold uppercase">
                {isUnlimited ? <Crown className="w-3.5 h-3.5 text-[#ff4f18]" /> : <Coins className="w-3.5 h-3.5 text-[#ff4f18]" />}
                <span>
                  {isUnlimited
                    ? 'UNLIMITED STUDIO · FULL ACCESS'
                    : status?.plan.tier === 'plan_3999'
                      ? 'SCALE PLAN (₹3,999)'
                      : status?.plan.tier === 'plan_1999'
                        ? 'GROWTH PLAN (₹1,999)'
                        : status?.plan.tier === 'plan_899'
                          ? 'STARTER PLAN (₹899)'
                          : 'FREE STARTER TIER'}
                </span>
              </span>
              {!isUnlimited && (
                <span className="font-mono-tabular text-[11px] font-semibold px-3 py-1 rounded-full border border-[#ff4f18]/40 bg-[#ff4f18]/12 text-[#ff4f18]">
                  1 CREDIT = 0.5 MIN CLIPPING
                </span>
              )}
            </div>

            <h2 className="font-serif-lv text-3xl sm:text-4xl text-[var(--ink)] pt-1">
              {isUnlimited
                ? 'Full Limitless Dashboard'
                : `${status?.plan.remainingCredits ?? 10} Credits (${status?.plan.remainingMinutes ?? 5.0} min left)`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy === 'sample'}
              onClick={handleLoadSample}
              className="lv-btn-primary rounded-full h-10 px-4 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{busy === 'sample' ? 'Preparing…' : 'Open Sample Reel'}</span>
            </button>
          </div>
        </div>

        {/* Live 5-Meter Quota Breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1 font-mono-tabular text-[11px]">
          <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--field)] text-[var(--ink)]">
            <div className="text-[10px] font-medium text-[var(--muted)]">1. CLIP MINUTES</div>
            <div className="font-semibold text-xs mt-1">
              {isUnlimited ? 'Unlimited ∞' : `${status?.plan.remainingMinutes ?? 5}m (${status?.plan.remainingCredits ?? 10} CR)`}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--field)] text-[var(--ink)]">
            <div className="text-[10px] font-medium text-[var(--muted)]">2. EDITING ACCESS</div>
            <div className="font-semibold text-xs uppercase mt-1">
              {isUnlimited ? 'Full ∞' : status?.plan.editingAccess || 'Basic'}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--field)] text-[var(--ink)]">
            <div className="text-[10px] font-medium text-[var(--muted)]">3. EXPORTS LEFT</div>
            <div className="font-semibold text-xs mt-1">
              {isUnlimited ? 'Unlimited ∞' : `${status?.plan.remainingExports ?? 1} / ${status?.plan.exportLimit ?? 1}`}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--field)] text-[var(--ink)]">
            <div className="text-[10px] font-medium text-[var(--muted)]">4. SOCIAL 1-CLICK</div>
            <div className="font-semibold text-xs mt-1">
              {isUnlimited ? 'Unlimited ∞' : `${status?.plan.socialAccountsLimit ?? 0} Account${(status?.plan.socialAccountsLimit ?? 0) === 1 ? '' : 's'}`}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--field)] text-[var(--ink)]">
            <div className="text-[10px] font-medium text-[var(--muted)]">5. COVER+COPY+AUDIO</div>
            <div className="font-semibold text-xs mt-1">
              {isUnlimited ? 'Unlimited ∞' : `${status?.plan.remainingBundleAudio ?? 0} / ${status?.plan.bundleAudioLimit ?? 0}`}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Explicit 5-Axis Pricing Matrix (₹0 Free, ₹899, ₹1,999, ₹3,999) */}
      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <span className="jk-label">PLANS &amp; FEATURE LIMITS</span>
          <span className="flex-1 h-[1px] bg-[var(--line-soft)]" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* Card 1: Free Starter (₹0) */}
          <article className="kiwa-card p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--line-soft)]">
                <span className="kiwa-group-stamp bg-[var(--surface-2)] !text-[var(--ink)]">FREE STARTER</span>
                <span className="font-mono-tabular text-[11px] font-bold text-[var(--muted)]">10 CR</span>
              </div>
              <div>
                <div className="font-display text-3xl tracking-tight">₹0</div>
                <div className="text-xs text-[var(--muted)] mt-0.5">Test KiwaStudio locally</div>
              </div>
              <ul className="space-y-2 text-xs pt-2 border-t border-[var(--line-soft)]">
                <li><strong>1. Clipping:</strong> 10 credits (5 min @ 0.5m/cr)</li>
                <li><strong>2. Editing:</strong> Basic Trim &amp; Subtitles</li>
                <li><strong>3. Exports:</strong> 1 Export Only</li>
                <li><strong>4. Social 1-Click:</strong> 0 accounts (manual copy)</li>
                <li><strong>5. Cover/Copy/Audio:</strong> Preview only (locked)</li>
              </ul>
            </div>
            <div className="font-mono-tabular text-[11px] font-black text-center py-2.5 rounded-[6px] border-2 border-[var(--ink)] bg-[var(--paper-2)]">
              {status?.plan.tier === 'free' ? 'CURRENT PLAN' : 'FREE BASE'}
            </div>
          </article>

          {/* Cards 2-4: ₹899, ₹1,999, ₹3,999 (520 Credits) */}
          {plans.map((pack) => (
            <article
              key={pack.id}
              className={`kiwa-card kiwa-card-interactive p-5 flex flex-col justify-between gap-4 ${pack.popular ? 'ring-2 ring-[var(--yellow)]' : ''
                }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--line-soft)]">
                  <span
                    className={`kiwa-group-stamp ${
                      pack.popular ? 'bg-[var(--yellow)]' : pack.id === 'plan_3999' ? 'bg-[var(--lavender)]' : 'bg-[var(--mint)]'
                    }`}
                  >
                    {pack.badge}
                  </span>
                  <span className="font-mono-tabular text-[11px] font-extrabold text-[var(--muted)]">
                    {pack.credits} CR
                  </span>
                </div>

                <div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-3xl tracking-tight">
                      ₹{pack.amountInr.toLocaleString('en-IN')}
                    </span>
                    <span className="font-mono-tabular text-[11px] font-bold text-[var(--muted)]">
                      / {pack.clipMinutes} min
                    </span>
                  </div>
                  <div className="text-xs font-bold mt-0.5">{pack.name} · {pack.tagline}</div>
                </div>

                <ul className="space-y-2 text-xs pt-2 border-t border-[var(--line-soft)]">
                  <li>
                    <strong>1. Clipping:</strong> {pack.credits} credits ({pack.clipMinutes} min)
                  </li>
                  <li>
                    <strong>2. Editing:</strong> {pack.editingLabel}
                  </li>
                  <li>
                    <strong>3. Exports:</strong> {pack.exportLimit} Exports
                  </li>
                  <li>
                    <strong>4. Social 1-Click:</strong> {pack.socialAccountsLimit} account{pack.socialAccountsLimit === 1 ? '' : 's'}
                  </li>
                  <li>
                    <strong>5. Cover+Copy+Audio:</strong> {pack.bundleAudioLimit} runs (4K Covers, Captions &amp; Audio Polish)
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleStartUpiCheckout(pack.id)}
                className={`kiwa-btn w-full h-10 text-xs font-black ${pack.popular ? 'kiwa-btn-yellow' : 'kiwa-btn-white'
                  }`}
              >
                <QrCode className="w-4 h-4" />
                <span>{busy === pack.id ? 'Generating QR…' : `Pay ₹${pack.amountInr} via UPI QR`}</span>
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* 3. Live Scannable UPI QR Payment Gateway */}
      {pendingOrder && (
        <section
          className="kiwa-card p-5 sm:p-6 space-y-4 border-2 border-[var(--ink)] bg-[var(--surface)]"
          aria-label="UPI QR Payment Gateway"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line-soft)]">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-[6px] border-2 border-[var(--ink)] bg-[var(--mint)] text-[#111] flex items-center justify-center">
                <QrCode className="w-4 h-4" />
              </span>
              <div>
                <h3 className="font-display text-base uppercase tracking-tight">
                  Scan &amp; Pay via Any UPI App
                </h3>
                <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                  GPay · PhonePe · Paytm · BHIM · Order {pendingOrder.orderId}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingOrder(null)}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-xs"
            >
              Cancel Order
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-4 flex flex-col items-center gap-2.5">
              <div className="p-3 bg-white border-2 border-[var(--ink)] rounded-[10px] shadow-[4px_4px_0_var(--shadow-color)]">
                <img
                  src={pendingOrder.qrSvgDataUrl}
                  alt={`UPI QR code for ₹${pendingOrder.amountInr}`}
                  className="w-48 h-48 block"
                />
              </div>
              <span className="font-mono-tabular text-[11px] font-black px-2.5 py-0.5 rounded-[4px] border border-[var(--ink)] bg-[var(--yellow)] text-[#111]">
                ₹{pendingOrder.amountInr}.00 · +{pendingOrder.credits} CREDITS
              </span>
            </div>

            <div className="md:col-span-8 space-y-4">
              <div className="p-3.5 rounded-[8px] border border-[var(--line-mid)] bg-[var(--paper)] space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[var(--muted)]">Merchant UPI ID:</span>
                  <div className="flex items-center gap-2">
                    <code className="font-mono-tabular font-black px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--ink)]">
                      {pendingOrder.upiId}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(pendingOrder.upiId).catch(() => { });
                        onNotify(`Copied UPI ID: ${pendingOrder.upiId}`);
                      }}
                      className="kiwa-btn kiwa-btn-white px-2 py-1 text-[11px]"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[var(--muted)]">Plan Selected:</span>
                  <span className="font-extrabold">
                    {pendingOrder.packName} · {pendingOrder.credits} CR ({pendingOrder.clipMinutes}m) · {pendingOrder.exportLimitAdded} Exp · {pendingOrder.socialAccountsLimit} Social · {pendingOrder.bundleAudioLimitAdded} Cover/Audio
                  </span>
                </div>
                <div className="pt-1">
                  <a
                    href={pendingOrder.upiUri}
                    className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-bold underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open directly in Mobile UPI App</span>
                  </a>
                </div>
              </div>

              <form onSubmit={handleVerifyUpiPayment} className="space-y-2.5">
                <label className="block font-mono-tabular text-[11px] font-black uppercase">
                  Enter 12-Digit UPI UTR / Transaction Reference after paying:
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={utrRef}
                    onChange={(e) => setUtrRef(e.target.value)}
                    placeholder="e.g. 432819045612"
                    className="flex-1 border-2 border-[var(--ink)] rounded-[6px] bg-[var(--input)] px-3 py-2 text-xs font-mono-tabular font-bold"
                  />
                  <button
                    type="submit"
                    disabled={busy === 'verify'}
                    className="kiwa-btn kiwa-btn-green px-4 py-2 text-xs font-black"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{busy === 'verify' ? 'Verifying…' : 'Verify & Credit Account'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
      )}

      {/* 4. User Account Session & Hardware Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 kiwa-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-tabular text-[11px] font-black uppercase flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              Account Session
            </span>
            {status?.auth.signedIn && (
              <span className="px-2.5 py-0.5 rounded-full bg-[var(--mint)] text-[#111] font-mono-tabular text-[10.5px] font-bold">
                Private Session Active
              </span>
            )}
          </div>
          {status?.auth.signedIn ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--muted)]">
                Encrypted HttpOnly session synced. Zero PII exposed on network or storage.
              </span>
              <button
                type="button"
                disabled={busy === 'signout'}
                onClick={handleSignOut}
                className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
              >
                {busy === 'signout' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                <span>{busy === 'signout' ? 'Signing out…' : 'Sign Out'}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAuthMode('signin')}
                  className={`px-2.5 py-1 rounded-full font-semibold cursor-pointer ${
                    authMode === 'signin'
                      ? 'bg-[var(--surface-2)] text-[var(--ink)] border border-[var(--line-mid)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('signup')}
                  className={`px-2.5 py-1 rounded-full font-semibold cursor-pointer ${
                    authMode === 'signup'
                      ? 'bg-[var(--surface-2)] text-[var(--ink)] border border-[var(--line-mid)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Create Account
                </button>
                {onOpenLogin && (
                  <button
                    type="button"
                    onClick={onOpenLogin}
                    className="ml-auto text-[11px] font-semibold text-[#ff4f18] hover:underline cursor-pointer"
                  >
                    Open Full Login Page →
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {authMode === 'signup' && (
                  <input
                    id="plan-auth-username"
                    name="username"
                    type="text"
                    required
                    disabled={busy === 'signin'}
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 24))}
                    placeholder="Username (A-Z, 0-9)..."
                    className="flex-1 min-w-[140px] border border-[var(--line)] rounded-xl bg-[var(--input)] px-3 py-1.5 text-xs font-medium"
                  />
                )}
                <input
                  id="plan-auth-email"
                  name="email"
                  type="email"
                  required
                  disabled={busy === 'signin'}
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Email address..."
                  className="flex-1 min-w-[160px] border border-[var(--line)] rounded-xl bg-[var(--input)] px-3 py-1.5 text-xs font-medium"
                />
                <input
                  id="plan-auth-password"
                  name="password"
                  type="password"
                  required
                  minLength={authMode === 'signup' ? 8 : 1}
                  disabled={busy === 'signin'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Password..."
                  className="flex-1 min-w-[140px] border border-[var(--line)] rounded-xl bg-[var(--input)] px-3 py-1.5 text-xs font-medium"
                />
                <button
                  type="submit"
                  disabled={busy === 'signin'}
                  className="kiwa-btn kiwa-btn-yellow px-4 py-1.5 text-xs inline-flex items-center gap-1.5"
                >
                  {busy === 'signin' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{busy === 'signin' ? 'Authenticating…' : authMode === 'signin' ? 'Sign In' : 'Sign Up'}</span>
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-[11px] text-[var(--muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMeInput}
                  onChange={(e) => setRememberMeInput(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#ff4f18]"
                />
                <span>Remember me</span>
              </label>
            </form>
          )}
        </div>

        <div className="lg:col-span-5 kiwa-panel p-4 flex flex-col justify-between gap-2 text-xs">
          <div className="flex items-center justify-between font-semibold">
            <span className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#ff4f18]" />
              Studio Status
            </span>
            <span className="flex items-center gap-1 text-[var(--muted)]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              UPI Verified
            </span>
          </div>
          <div className="text-[var(--muted)]">
            Clips, covers, captions, and multi-platform publishing ready.
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--line-soft)] font-medium text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
              <Sparkles className="w-3.5 h-3.5 text-[#ff4f18]" />
              1 credit = 0.5 min of clipping
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return pageBody;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pricing, Plans & UPI Payment Gateway"
    >
      <div className="w-full max-w-5xl bg-[var(--paper)] border-2 border-[var(--ink)] rounded-[10px] shadow-[8px_8px_0_var(--shadow-color)] overflow-hidden">
        {pageBody}
      </div>
    </div>
  );
};
