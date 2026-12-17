import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';

interface AuthLoginPageProps {
  onBack: () => void;
  onSuccessRedirect: (isUnlimited: boolean) => void;
  onNotify: (msg: string) => void;
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const sanitizeInput = (raw: string): string => raw.replace(/[\x00-\x1F\x7F<>]/g, '');

export const AuthLoginPage: React.FC<AuthLoginPageProps> = ({
  onBack,
  onSuccessRedirect,
  onNotify,
}) => {
  const [mode, setMode] = useState<'signup' | 'signin'>('signin');
  const [username, setUsername] = useState('');
  const [usernameHint, setUsernameHint] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  const [emailStatus, setEmailStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');
  const [emailReason, setEmailReason] = useState<string | null>(null);
  const verifiedEmailRef = useRef<string>('');

  const [progressStage, setProgressStage] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isBusy = progressStage !== null;

  // Password norms checklist for Signup
  const passwordChecks = useMemo(() => {
    const cleanUser = username.trim().toLowerCase();
    const cleanEmail = email.trim().toLowerCase();
    const emailLocal = cleanEmail.split('@')[0] || '';
    const diffFromUserOrEmail =
      password.length > 0 &&
      (!cleanUser || password.toLowerCase() !== cleanUser) &&
      (!emailLocal || password.toLowerCase() !== emailLocal) &&
      (!cleanEmail || password.toLowerCase() !== cleanEmail);

    return [
      { id: 'len', label: 'At least 8 characters', ok: password.length >= 8 },
      {
        id: 'case',
        label: 'Uppercase & lowercase letters (A-Z, a-z)',
        ok: /[A-Z]/.test(password) && /[a-z]/.test(password),
      },
      { id: 'num', label: 'At least 1 number (0-9)', ok: /\d/.test(password) },
      { id: 'spec', label: 'At least 1 special character (!@#$…)', ok: /[^A-Za-z0-9]/.test(password) },
      {
        id: 'diff',
        label: 'Different from username & email',
        ok: diffFromUserOrEmail,
      },
    ];
  }, [password, username, email]);

  const allPasswordNormsOk = passwordChecks.every((c) => c.ok);
  const isUsernameValid = /^[A-Za-z0-9]{3,24}$/.test(username.trim());

  const runBackendEmailVerify = async (rawEmail: string): Promise<{ valid: boolean; reason?: string }> => {
    const clean = sanitizeInput(rawEmail).trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setEmailStatus('invalid');
      const r = 'Enter a valid email address (e.g. name@domain.com).';
      setEmailReason(r);
      return { valid: false, reason: r };
    }
    setEmailStatus('checking');
    setEmailReason(null);
    try {
      const resp = await fetch('/api/opus/auth/verify-email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean }),
      });
      const json = (await resp.json().catch(() => ({}))) as { valid?: boolean; reason?: string };
      if (resp.ok && json.valid) {
        verifiedEmailRef.current = clean;
        setEmailStatus('valid');
        setEmailReason(null);
        return { valid: true };
      }
      verifiedEmailRef.current = '';
      setEmailStatus('invalid');
      const msg = json.reason || 'Email address is invalid or domain was not found.';
      setEmailReason(msg);
      return { valid: false, reason: msg };
    } catch {
      verifiedEmailRef.current = '';
      setEmailStatus('invalid');
      const msg = 'Could not verify email right now.';
      setEmailReason(msg);
      return { valid: false, reason: msg };
    }
  };

  // Live backend verification when typing email in Create Account mode
  useEffect(() => {
    if (mode !== 'signup') {
      setEmailStatus('idle');
      setEmailReason(null);
      return;
    }
    const clean = email.trim().toLowerCase();
    if (!clean) {
      setEmailStatus('idle');
      setEmailReason(null);
      verifiedEmailRef.current = '';
      return;
    }
    if (!clean.includes('@') || !clean.includes('.')) {
      setEmailStatus('idle');
      setEmailReason(null);
      verifiedEmailRef.current = '';
      return;
    }
    const timer = window.setTimeout(() => {
      void runBackendEmailVerify(clean);
    }, 480);
    return () => window.clearTimeout(timer);
  }, [email, mode]);

  const handleUsernameChange = (val: string) => {
    const clean = sanitizeInput(val);
    if (/[^A-Za-z0-9]/.test(clean)) {
      setUsernameHint('Only letters and numbers allowed — special characters removed.');
    } else {
      setUsernameHint(null);
    }
    const alnumOnly = clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
    setUsername(alnumOnly);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setErrorMsg(null);

    const cleanEmail = sanitizeInput(email).trim();
    const cleanUsername = sanitizeInput(username).trim();

    if (mode === 'signup') {
      // 1) Block bad username before processing
      if (!/^[A-Za-z0-9]{3,24}$/.test(cleanUsername)) {
        const msg = 'Username must be 3–24 letters or numbers only (no special characters).';
        setErrorMsg(msg);
        onNotify(msg);
        return;
      }

      // 2) Verify email via backend BEFORE running any signup processing buffer
      if (verifiedEmailRef.current !== cleanEmail.toLowerCase() || emailStatus !== 'valid') {
        const check = await runBackendEmailVerify(cleanEmail);
        if (!check.valid) {
          const msg = check.reason || 'Invalid email or domain not found.';
          setErrorMsg(msg);
          onNotify(msg);
          return;
        }
      }

      // 3) Check solid password norms before processing
      if (!allPasswordNormsOk) {
        const failed = passwordChecks.find((c) => !c.ok);
        const msg = failed
          ? `Password requirement not met: ${failed.label}`
          : 'Please meet all password strength requirements.';
        setErrorMsg(msg);
        onNotify(msg);
        return;
      }
    } else {
      if (!cleanEmail || !cleanEmail.includes('@')) {
        const msg = 'Please enter a valid email address.';
        setErrorMsg(msg);
        onNotify(msg);
        return;
      }
      if (!password) {
        const msg = 'Please enter your password.';
        setErrorMsg(msg);
        onNotify(msg);
        return;
      }
    }

    try {
      setProgressStage(mode === 'signin' ? 'Verifying credentials…' : 'Creating encrypted account…');
      setProgressPct(40);
      onNotify(mode === 'signin' ? 'Verifying credentials…' : 'Creating your account…');
      await sleepMs(420);

      const endpoint = mode === 'signin' ? '/api/opus/auth/signin' : '/api/opus/auth/signup';
      const payload =
        mode === 'signup'
          ? { username: cleanUsername, email: cleanEmail, password, rememberMe }
          : { email: cleanEmail, password, rememberMe };

      const resp = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        field?: 'username' | 'email' | 'password';
        error?: string;
        plan?: { isUnlimited?: boolean; tier?: string };
      };

      if (!resp.ok || !json.ok) {
        setProgressStage(null);
        setProgressPct(0);
        const msg = json.error || 'Authentication failed.';
        if (json.field === 'email') {
          setEmailStatus('invalid');
          setEmailReason(msg);
        }
        setErrorMsg(msg);
        onNotify(msg);
        return;
      }

      // Immediately wipe sensitive form fields from React state
      setUsername('');
      setEmail('');
      setPassword('');

      const isUnlimited = Boolean(json.plan?.isUnlimited || json.plan?.tier === 'unlimited');
      setProgressStage('Unlocking your workspace…');
      setProgressPct(90);
      onNotify(
        isUnlimited
          ? 'Authenticated! Opening unlimited dashboard…'
          : 'Authenticated! Loading your dashboard…'
      );
      await sleepMs(620);

      setProgressPct(100);
      setProgressStage(null);
      onSuccessRedirect(isUnlimited);
    } catch {
      setProgressStage(null);
      setProgressPct(0);
      setErrorMsg('Authentication service unavailable. Please retry.');
      onNotify('Authentication service unavailable.');
    }
  };

  return (
    <div className="min-h-screen bg-[#111214] text-[#f4f5f7] flex flex-col justify-between p-4 sm:p-6">
      {/* Top Minimal Navigation */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-white/10 bg-[#1b1c1f] text-[#d1d5dc] hover:text-white hover:border-white/20 text-xs font-medium transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-[#a3a8b1]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>Private Studio Access</span>
        </div>
      </header>

      {/* Centered Two-Column Horizontal Split Container (Left: Proper-Fit Video, Right: Auth) */}
      <main className="max-w-[1180px] w-full mx-auto my-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-[24px] border border-white/[0.08] bg-[#16171a] overflow-hidden shadow-[0_28px_70px_-16px_rgba(0,0,0,0.9)]">
          {/* Left Half: Full-Cover Edge-to-Edge Auto-Mute Looping Video */}
          <div className="lg:col-span-7 relative bg-black lg:border-r lg:border-white/[0.08] border-b lg:border-b-0 border-white/[0.08] min-h-[260px] lg:min-h-[540px]">
            <video
              src="/auth-bg.mp4"
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              aria-label="KiwaStudio workflow showcase"
              className="absolute inset-0 w-full h-full object-cover block"
            />
          </div>

          {/* Right Half: Sign In / Sign Up Auth Panel with Live Aurora Orange Backdrop */}
          <div className="lg:col-span-5 relative overflow-hidden p-6 sm:p-8 flex flex-col justify-center bg-[#141518]">
            <div aria-hidden="true" className="kiwa-aurora-bg pointer-events-none absolute inset-0" />
            <div className="relative z-10 max-w-[360px] w-full mx-auto space-y-5">
              {/* Top Icon + Heading */}
              <div className="text-center space-y-2">
                <div className="w-10 h-10 mx-auto rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center">
                  <img src="/brand-icon.png" alt="KiwaStudio" className="w-6 h-6 object-contain" />
                </div>
                <h1 className="text-[22px] font-semibold tracking-tight text-white">
                  {mode === 'signup' ? 'Create an account' : 'Welcome back'}
                </h1>
                <p className="text-[13px] text-[#8c93a3]">
                  {mode === 'signup'
                    ? "Let's start your journey with us today"
                    : 'Sign in to open your clipping workspace'}
                </p>
              </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-username" className="block text-[12px] font-medium text-[#d1d5dc]">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-username"
                    name="username"
                    type="text"
                    disabled={isBusy}
                    autoComplete="username"
                    value={username}
                    onChange={(e) => handleUsernameChange(e.target.value)}
                    placeholder="letters and numbers only"
                    className="w-full h-11 pl-10 pr-9 text-[13px] rounded-xl border border-white/10 bg-[#111215] text-white placeholder-[#6b7280] focus:outline-none focus:border-white/30 transition-colors"
                  />
                  {username.length > 0 && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2">
                      {isUsernameValid ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-amber-400" />
                      )}
                    </span>
                  )}
                </div>
                {usernameHint && (
                  <p className="text-[11px] text-amber-400">{usernameHint}</p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-[12px] font-medium text-[#d1d5dc]">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  disabled={isBusy}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    verifiedEmailRef.current = '';
                    setEmail(sanitizeInput(e.target.value));
                  }}
                  onBlur={() => {
                    if (mode === 'signup' && email.trim()) {
                      void runBackendEmailVerify(email);
                    }
                  }}
                  placeholder="you@domain.com"
                  className={`w-full h-11 pl-10 pr-9 text-[13px] rounded-xl border bg-[#111215] text-white placeholder-[#6b7280] focus:outline-none transition-colors ${
                    emailStatus === 'invalid'
                      ? 'border-red-500/70 focus:border-red-400'
                      : emailStatus === 'valid'
                        ? 'border-emerald-500/50 focus:border-emerald-400'
                        : 'border-white/10 focus:border-white/30'
                  }`}
                />
                {mode === 'signup' && emailStatus !== 'idle' && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2">
                    {emailStatus === 'checking' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#a3a8b1]" />
                    ) : emailStatus === 'valid' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-400" />
                    )}
                  </span>
                )}
              </div>
              {mode === 'signup' && emailReason && (
                <p className="text-[11px] text-red-400">{emailReason}</p>
              )}
              {mode === 'signup' && emailStatus === 'valid' && (
                <p className="text-[11px] text-emerald-400">Email domain verified and active.</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auth-password" className="block text-[12px] font-medium text-[#d1d5dc]">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  disabled={isBusy}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full h-11 pl-10 pr-10 text-[13px] rounded-xl border border-white/10 bg-[#111215] text-white placeholder-[#6b7280] focus:outline-none focus:border-white/30 transition-colors"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6b7280] hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password Strength Checklist with Checkmarks (Signup Mode) */}
              {mode === 'signup' && (
                <ul className="pt-2 space-y-1 text-[11px]">
                  {passwordChecks.map((rule) => (
                    <li
                      key={rule.id}
                      className={`flex items-center gap-2 transition-colors ${
                        rule.ok ? 'text-emerald-400' : 'text-[#8c93a3]'
                      }`}
                    >
                      {rule.ok ? (
                        <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <Circle className="w-3 h-3 shrink-0 text-[#4b5563]" />
                      )}
                      <span>{rule.label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Remember Me Checkbox */}
            <label className="flex items-center gap-2.5 text-[12px] text-[#a3a8b1] hover:text-white cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={rememberMe}
                disabled={isBusy}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded accent-[#ff4f18] cursor-pointer"
              />
              <span>Remember me (open dashboard directly next visit)</span>
            </label>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-500/10 text-red-400 px-3.5 py-2.5 text-xs font-medium"
              >
                {errorMsg}
              </div>
            )}

            {/* Smooth ~1s Progression Buffer Indicator */}
            {isBusy && (
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#111215] p-3">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="inline-flex items-center gap-2 text-white">
                    {progressPct >= 85 ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff4f18]" />
                    )}
                    <span>{progressStage}</span>
                  </span>
                  <span className="text-[11px] text-[#8c93a3]">{progressPct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#ff4f18] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <p className="text-center text-[11px] text-[#8c93a3] pt-1">
              By continuing, you agree to KiwaStudio Terms of Service
            </p>

            {/* Primary White Pill CTA Matching Reference */}
            <button
              type="submit"
              disabled={isBusy}
              className="w-full h-11 rounded-xl bg-white hover:bg-[#f3f4f6] text-[#141517] text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
            >
              {isBusy && <Loader2 className="w-4 h-4 animate-spin text-[#141517]" />}
              <span>
                {isBusy ? progressStage : mode === 'signup' ? 'Sign Up' : 'Log in'}
              </span>
            </button>
          </form>

          {/* Bottom Mode Switch Link */}
          <div className="text-center text-[12.5px] text-[#8c93a3] pt-1">
            {mode === 'signup' ? (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setMode('signin');
                    setErrorMsg(null);
                    setEmailReason(null);
                  }}
                  className="text-white font-semibold hover:underline cursor-pointer"
                >
                  Log in
                </button>
              </>
            ) : (
              <>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg(null);
                    setEmailReason(null);
                  }}
                  className="text-white font-semibold hover:underline cursor-pointer"
                >
                  Sign up
                </button>
              </>
            )}
          </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-[11px] text-[#8c93a3]">
        KiwaStudio · Stream to Shorts &amp; Reels
      </footer>
    </div>
  );
};
