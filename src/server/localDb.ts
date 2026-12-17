/**
 * Pricing, Per-User 5-Axis Quota Wallet, Creator-Only Unlimited Admin,
 * & Scannable UPI QR Payment Gateway backed by local SQLite (`node:sqlite`).
 *
 * Plan Tiers:
 * - Creator / Owner (`role === 'creator'`): Unlimited access to everything
 * - Free Starter (`₹0`): 10 credits (5 min @ 0.5 min/cr), Basic editing, 1 export only, 0 social accounts, 0 cover+caption+audio bundle tasks
 * - Starter (`₹899`, `plan_899`): 110 credits (55 min), Standard editing, 20 exports, 1 social account, 20 cover+caption+audio tasks
 * - Growth (`₹1999`, `plan_1999`): 250 credits (125 min), Pro editing, 60 exports, 3 social accounts, 60 cover+caption+audio tasks
 * - Scale (`₹3999`, `plan_3999`): 520 credits (260 min), Full editing, 150 exports, 7 social accounts, 150 cover+caption+audio tasks
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { renderQrSvgDataUrl } from '../lib/upiQr';
import { FFMPEG, execFileAsync, getMediaCapabilities, getPublicClipsDir, getWorkDir } from './mediaTools';

export const SESSION_COOKIE_NAME = 'kiwa_sid';

interface HttpSessionStore {
  rawSid: string | null;
}

const httpSessionAls = new AsyncLocalStorage<HttpSessionStore>();
let inProcessSessionToken: string | null = null;

export function parseSessionCookie(cookieHeader?: string | string[]): string | null {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader || '';
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === SESSION_COOKIE_NAME) {
      const val = part.slice(idx + 1).trim();
      return /^[A-Za-z0-9_-]{24,128}$/.test(val) ? val : null;
    }
  }
  return null;
}

export function runWithHttpSession<T>(cookieHeader: string | string[] | undefined, fn: () => T): T {
  return httpSessionAls.run({ rawSid: parseSessionCookie(cookieHeader) }, fn);
}

export function buildSessionSetCookie(
  rawToken: string,
  isHttps = false,
  rememberMe = false
): string {
  const flags = [
    `${SESSION_COOKIE_NAME}=${rawToken}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
  ];
  if (rememberMe) {
    flags.push('Max-Age=2592000');
  }
  if (isHttps) flags.push('Secure');
  return flags.join('; ');
}

export function buildClearSessionCookie(isHttps = false): string {
  const flags = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0',
  ];
  if (isHttps) flags.push('Secure');
  return flags.join('; ');
}

// Salted scrypt(N=16384, r=8, p=1) digests for creator credential recognition (never stored in plaintext)
const CREATOR_EMAIL_SCRYPT =
  '7c95fd49310260372ec02af6d3982318:c1b4e0785f83d259f1a80a6f5dece0c7c92c0fb2aa107b72302226ef37272e08';
const CREATOR_PASS_SCRYPT =
  'ed1386c2003c0cf9ab48468dd110d0d1:be086abbf02e228567d3b2961cb15a6066f85c331836f6c143e041d500f26758271053786c8a45e7574c2560b3da6759b73f60d37bfae4b4dae5eb4ca5b3a79c';
const DUMMY_SCRYPT_HASH =
  '00112233445566778899aabbccddeeff:' + '00'.repeat(64);

export interface AuthSession {
  signedIn: boolean;
  userId?: string;
  email?: string;
  name?: string;
  provider: 'guest' | 'email' | 'google' | 'supabase';
  signedInAt?: string;
  rememberMe?: boolean;
}

export type PlanTier = 'free' | 'plan_899' | 'plan_1999' | 'plan_3999' | 'creator';
export type CreditPackId = 'plan_899' | 'plan_1999' | 'plan_3999';
export type EditingAccessLevel = 'basic' | 'standard' | 'pro' | 'full';

export interface PricingPlanSpec {
  id: CreditPackId;
  name: string;
  badge: string;
  amountInr: number;
  amountMinor: number;
  credits: number;
  clipMinutes: number;
  editingAccess: EditingAccessLevel;
  editingLabel: string;
  exportLimit: number;
  socialAccountsLimit: 1 | 3 | 7;
  bundleAudioLimit: number;
  tagline: string;
  popular?: boolean;
}

export const PRICING_PLANS: PricingPlanSpec[] = [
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
    badge: 'SCALE 520 CR',
    amountInr: 3999,
    amountMinor: 399900,
    credits: 520,
    clipMinutes: 260,
    editingAccess: 'full',
    editingLabel: 'Full Studio (Quad-Cam, Alpha Chat, XML & Script)',
    exportLimit: 150,
    socialAccountsLimit: 7,
    bundleAudioLimit: 150,
    tagline: 'High-volume studio & 7-account agency workflow',
  },
];

export const FREE_STARTING_CREDITS = 10; // 1 credit = 0.5 min -> 5.0 min free clipping
export const FREE_EXPORT_LIMIT = 1; // Free users get 1 export only
export const SECONDS_PER_CREDIT = 30; // 0.5 minutes

const EDITING_RANK: Record<EditingAccessLevel, number> = {
  basic: 0,
  standard: 1,
  pro: 2,
  full: 3,
};

export interface PlanState {
  userId: string;
  tier: PlanTier;
  isCreator: boolean;
  // 1. Clips generation minute / credit quota
  creditsTotal: number;
  creditsUsed: number;
  remainingCredits: number;
  remainingMinutes: number;
  // 2. Access to editing
  editingAccess: EditingAccessLevel;
  // 3. Export limit
  exportsUsed: number;
  exportLimit: number;
  remainingExports: number;
  // Backwards-compatible aliases
  freeExportsUsed: number;
  freeExportLimit: number;
  remainingFreeExports: number;
  // 4. Social 1-click accounts (0 / 1 / 3 / 7)
  socialAccountsLimit: number;
  // 5. Reels cover + Caption bundle + Audio processing tasks
  bundleAudioUsed: number;
  bundleAudioLimit: number;
  remainingBundleAudio: number;
  canClip: boolean;
  canExport: boolean;
  unlockedAt?: string;
  paymentProvider?: 'upi_qr';
  orderId?: string;
  creatorEmailConfigured: boolean;
  merchantUpiId: string;
  merchantName: string;
}

export interface CheckoutOrder {
  orderId: string;
  userId: string;
  provider: 'upi_qr';
  packId: CreditPackId;
  packName: string;
  credits: number;
  clipMinutes: number;
  exportLimitAdded: number;
  socialAccountsLimit: number;
  bundleAudioLimitAdded: number;
  amountInr: number;
  amountMinor: number;
  amountDisplay: string;
  currency: 'INR';
  upiId: string;
  upiUri: string;
  qrSvgDataUrl: string;
  mode: 'live' | 'qr_manual';
  expiresAt: string;
}

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = path.join(getWorkDir('db'), 'kiwastudio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_wallets (
      user_id TEXT PRIMARY KEY,
      email TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      tier TEXT NOT NULL DEFAULT 'free',
      credits_total INTEGER NOT NULL DEFAULT 10,
      credits_used INTEGER NOT NULL DEFAULT 0,
      exports_limit INTEGER NOT NULL DEFAULT 1,
      exports_used INTEGER NOT NULL DEFAULT 0,
      editing_access TEXT NOT NULL DEFAULT 'basic',
      social_accounts_limit INTEGER NOT NULL DEFAULT 0,
      bundle_audio_limit INTEGER NOT NULL DEFAULT 0,
      bundle_audio_used INTEGER NOT NULL DEFAULT 0,
      unlocked_at TEXT,
      last_order_id TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_accounts (
      account_id TEXT PRIMARY KEY,
      email_hmac TEXT UNIQUE NOT NULL,
      username_hmac TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      remember_me INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clips_archive (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS checkout_orders (
      order_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      plan_tier TEXT NOT NULL,
      credits_awarded INTEGER NOT NULL DEFAULT 0,
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      payment_ref TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing DB files
  const safeAlters = [
    `ALTER TABLE checkout_orders ADD COLUMN user_id TEXT NOT NULL DEFAULT 'guest'`,
    `ALTER TABLE checkout_orders ADD COLUMN credits_awarded INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE checkout_orders ADD COLUMN payment_ref TEXT`,
    `ALTER TABLE user_wallets ADD COLUMN exports_limit INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE user_wallets ADD COLUMN editing_access TEXT NOT NULL DEFAULT 'basic'`,
    `ALTER TABLE user_wallets ADD COLUMN social_accounts_limit INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE user_wallets ADD COLUMN bundle_audio_limit INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE user_wallets ADD COLUMN bundle_audio_used INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE auth_accounts ADD COLUMN username_hmac TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_username_hmac ON auth_accounts(username_hmac)`,
    `ALTER TABLE auth_sessions ADD COLUMN remember_me INTEGER NOT NULL DEFAULT 0`,
    // Purge any legacy plaintext email / session records on boot
    `UPDATE user_wallets SET email = NULL WHERE email IS NOT NULL`,
    `DELETE FROM kv_state WHERE key = 'auth_session'`,
  ];
  for (const sql of safeAlters) {
    try {
      db.exec(sql);
    } catch {}
  }

  dbInstance = db;
  return db;
}

function getKv<T>(key: string, fallback: T): T {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(key) as
    | { value_json?: string }
    | undefined;
  if (!row?.value_json) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

function setKv(key: string, value: unknown): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO kv_state (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), now);
}

/**
 * Host-only Creator Admin Key (`secrets/creator_key.txt` or `KIWA_CREATOR_KEY` env var).
 */
export function getOrCreateHostCreatorKey(): { keyPath: string; creatorKey: string } {
  const secretsDir = getWorkDir('secrets');
  const keyPath = path.join(secretsDir, 'creator_key.txt');
  const envKey = process.env.KIWA_CREATOR_KEY?.trim();
  if (envKey) {
    return { keyPath, creatorKey: envKey };
  }
  if (fs.existsSync(keyPath)) {
    const existing = fs.readFileSync(keyPath, 'utf8').trim();
    if (existing) return { keyPath, creatorKey: existing };
  }
  const generated = `kiwa_owner_${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(keyPath, `${generated}\n`, 'utf8');
  return { keyPath, creatorKey: generated };
}

export function getCreatorConfig(): {
  creatorEmail: string | null;
  merchantUpiId: string;
  merchantName: string;
  keyPath: string;
} {
  const saved = getKv<{ creatorEmail?: string; merchantUpiId?: string; merchantName?: string }>('creator_config', {});
  const envEmail = process.env.KIWA_CREATOR_EMAIL?.trim().toLowerCase() || null;
  const creatorEmail = envEmail || (saved.creatorEmail ? saved.creatorEmail.toLowerCase() : null);
  const merchantUpiId = process.env.KIWA_MERCHANT_UPI_ID?.trim() || saved.merchantUpiId || 'kiwastudio@upi';
  const merchantName = process.env.KIWA_MERCHANT_NAME?.trim() || saved.merchantName || 'KiwaStudio';
  const { keyPath } = getOrCreateHostCreatorKey();
  return { creatorEmail, merchantUpiId, merchantName, keyPath };
}

export function isCreatorEmail(email?: string): boolean {
  if (!email) return false;
  const { creatorEmail } = getCreatorConfig();
  return Boolean(creatorEmail && email.trim().toLowerCase() === creatorEmail);
}

function getAuthPepper(): Buffer {
  try {
    const secretsDir = getWorkDir('secrets');
    const pepperPath = path.join(secretsDir, 'auth_pepper.key');
    if (fs.existsSync(pepperPath)) {
      const hex = fs.readFileSync(pepperPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    }
    const fresh = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(pepperPath, `${fresh}\n`, { encoding: 'utf8', mode: 0o600 });
    return Buffer.from(fresh, 'hex');
  } catch {
    return crypto.randomBytes(32);
  }
}

function hmacEmailDigest(email: string): string {
  return crypto.createHmac('sha256', getAuthPepper()).update(email.trim().toLowerCase()).digest('hex');
}

function hashScryptSecret(secret: string, keylen = 64): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, keylen, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `${salt}:${derived}`;
}

function verifyScryptSecret(secret: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const derived = crypto.scryptSync(secret, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getCurrentRawSessionToken(): string | null {
  const als = httpSessionAls.getStore();
  if (als) return als.rawSid;
  return inProcessSessionToken;
}

export interface PublicAuthState {
  signedIn: boolean;
  rememberMe: boolean;
}

export interface PublicPlanState {
  tier: 'free' | 'plan_899' | 'plan_1999' | 'plan_3999' | 'unlimited';
  isUnlimited: boolean;
  creditsTotal: number;
  creditsUsed: number;
  remainingCredits: number;
  remainingMinutes: number;
  editingAccess: EditingAccessLevel;
  exportsUsed: number;
  exportLimit: number;
  remainingExports: number;
  freeExportsUsed: number;
  freeExportLimit: number;
  remainingFreeExports: number;
  socialAccountsLimit: number;
  bundleAudioUsed: number;
  bundleAudioLimit: number;
  remainingBundleAudio: number;
  canClip: boolean;
  canExport: boolean;
}

export function toPublicAuth(auth: AuthSession): PublicAuthState {
  return {
    signedIn: Boolean(auth.signedIn),
    rememberMe: Boolean(auth.signedIn && auth.rememberMe),
  };
}

export function toPublicPlan(plan: PlanState): PublicPlanState {
  return {
    tier: plan.isCreator ? 'unlimited' : (plan.tier === 'creator' ? 'unlimited' : plan.tier),
    isUnlimited: Boolean(plan.isCreator),
    creditsTotal: plan.creditsTotal,
    creditsUsed: plan.creditsUsed,
    remainingCredits: plan.remainingCredits,
    remainingMinutes: plan.remainingMinutes,
    editingAccess: plan.editingAccess,
    exportsUsed: plan.exportsUsed,
    exportLimit: plan.exportLimit,
    remainingExports: plan.remainingExports,
    freeExportsUsed: plan.freeExportsUsed,
    freeExportLimit: plan.freeExportLimit,
    remainingFreeExports: plan.remainingFreeExports,
    socialAccountsLimit: plan.socialAccountsLimit,
    bundleAudioUsed: plan.bundleAudioUsed,
    bundleAudioLimit: plan.bundleAudioLimit,
    remainingBundleAudio: plan.remainingBundleAudio,
    canClip: plan.canClip,
    canExport: plan.canExport,
  };
}

export function getAuthSession(): AuthSession {
  const rawToken = getCurrentRawSessionToken();
  if (!rawToken) {
    return { signedIn: false, provider: 'guest', rememberMe: false };
  }
  const db = getDb();
  const row = db
    .prepare('SELECT account_id, role, remember_me, expires_at FROM auth_sessions WHERE token_hash = ?')
    .get(hashSessionToken(rawToken)) as
    | { account_id?: string; role?: string; remember_me?: number; expires_at?: string }
    | undefined;
  if (!row?.account_id || !row.expires_at || Date.parse(row.expires_at) <= Date.now()) {
    return { signedIn: false, provider: 'guest', rememberMe: false };
  }
  return {
    signedIn: true,
    userId: row.account_id,
    provider: 'email',
    rememberMe: Number(row.remember_me) === 1,
  };
}

interface WalletRow {
  user_id: string;
  email: string | null;
  role: string;
  tier: string;
  credits_total: number;
  credits_used: number;
  exports_limit: number;
  exports_used: number;
  editing_access: EditingAccessLevel;
  social_accounts_limit: number;
  bundle_audio_limit: number;
  bundle_audio_used: number;
  unlocked_at: string | null;
  last_order_id: string | null;
}

function getOrCreateWallet(session = getAuthSession()): WalletRow {
  const db = getDb();
  const userId = session.signedIn && session.userId ? session.userId : 'guest';
  const sessionRow =
    session.signedIn && session.userId
      ? (db
          .prepare('SELECT role FROM auth_accounts WHERE account_id = ?')
          .get(session.userId) as { role?: string } | undefined)
      : undefined;
  const creatorMatch = sessionRow?.role === 'creator' || isCreatorEmail(session.email);

  const existing = db
    .prepare(
      `SELECT user_id, email, role, tier, credits_total, credits_used, exports_limit, exports_used,
              editing_access, social_accounts_limit, bundle_audio_limit, bundle_audio_used, unlocked_at, last_order_id
       FROM user_wallets WHERE user_id = ?`
    )
    .get(userId) as WalletRow | undefined;

  if (existing) {
    if (creatorMatch && existing.role !== 'creator') {
      db.prepare(
        `UPDATE user_wallets SET email = NULL, role = 'creator', tier = 'creator', editing_access = 'full', social_accounts_limit = 999, updated_at = ? WHERE user_id = ?`
      ).run(new Date().toISOString(), userId);
      return { ...existing, email: null, role: 'creator', tier: 'creator' };
    }
    return existing;
  }

  const now = new Date().toISOString();
  const role = creatorMatch ? 'creator' : 'user';
  const tier: PlanTier = creatorMatch ? 'creator' : 'free';
  db.prepare(
    `INSERT INTO user_wallets (
       user_id, email, role, tier, credits_total, credits_used,
       exports_limit, exports_used, editing_access, social_accounts_limit,
       bundle_audio_limit, bundle_audio_used, updated_at
     ) VALUES (?, NULL, ?, ?, ?, 0, ?, 0, ?, ?, ?, 0, ?)`
  ).run(
    userId,
    role,
    tier,
    FREE_STARTING_CREDITS,
    FREE_EXPORT_LIMIT,
    creatorMatch ? 'full' : 'basic',
    creatorMatch ? 999 : 0,
    creatorMatch ? 999999 : 0,
    now
  );

  return {
    user_id: userId,
    email: null,
    role,
    tier,
    credits_total: FREE_STARTING_CREDITS,
    credits_used: 0,
    exports_limit: FREE_EXPORT_LIMIT,
    exports_used: 0,
    editing_access: creatorMatch ? 'full' : 'basic',
    social_accounts_limit: creatorMatch ? 999 : 0,
    bundle_audio_limit: creatorMatch ? 999999 : 0,
    bundle_audio_used: 0,
    unlocked_at: null,
    last_order_id: null,
  };
}

export function ensureCreatorAccountId(): string {
  const db = getDb();
  const existing = db
    .prepare("SELECT account_id FROM auth_accounts WHERE role = 'creator' LIMIT 1")
    .get() as { account_id?: string } | undefined;
  if (existing?.account_id) return existing.account_id;

  const accountId = `acc_${crypto.randomBytes(16).toString('hex')}`;
  const creatorKeyHash = crypto.createHash('sha256').update(CREATOR_EMAIL_SCRYPT).digest('hex');
  db.prepare(
    `INSERT INTO auth_accounts (account_id, email_hmac, username_hmac, password_hash, role, created_at)
     VALUES (?, ?, NULL, ?, 'creator', ?)`
  ).run(accountId, `creator_${creatorKeyHash.slice(0, 32)}`, CREATOR_PASS_SCRYPT, new Date().toISOString());
  return accountId;
}

function sanitizeInputString(raw: unknown, maxLen = 254): string {
  return String(raw ?? '')
    .replace(/[\x00-\x1F\x7F<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

const DISPOSABLE_OR_FAKE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'test.org',
  'fake.com',
  'invalid.com',
  'localhost',
  'localhost.localdomain',
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
  'mintemail.com',
  'throwawaymail.com',
]);

const DOMAIN_TYPO_HINTS: Record<string, string> = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'outlok.com': 'outlook.com',
  'hotmial.com': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'icloud.co': 'icloud.com',
};

export async function verifyEmailLive(
  rawEmail: string,
  opts?: { skipDnsLookup?: boolean }
): Promise<{ valid: boolean; normalizedEmail?: string; reason?: string }> {
  const email = sanitizeInputString(rawEmail, 254).toLowerCase();
  if (!email) {
    return { valid: false, reason: 'Email address is required.' };
  }
  const rfcSafe =
    /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
  if (!rfcSafe.test(email) || email.includes('..')) {
    return { valid: false, reason: 'Enter a valid email address format (e.g. name@domain.com).' };
  }
  const [, domain] = email.split('@');
  const tld = domain.split('.').pop() || '';
  if (tld.length < 2 || !/^[a-z]{2,24}$/.test(tld)) {
    return { valid: false, reason: 'Email domain TLD is invalid.' };
  }
  if (DOMAIN_TYPO_HINTS[domain]) {
    return {
      valid: false,
      reason: `Email domain not found. Did you mean ${email.split('@')[0]}@${DOMAIN_TYPO_HINTS[domain]}?`,
    };
  }
  if (DISPOSABLE_OR_FAKE_DOMAINS.has(domain)) {
    return { valid: false, reason: 'Disposable or placeholder email domains are not allowed.' };
  }

  if (opts?.skipDnsLookup) {
    return { valid: true, normalizedEmail: email };
  }

  try {
    const dnsLookupPromise = (async () => {
      try {
        const mx = await dns.resolveMx(domain);
        if (Array.isArray(mx) && mx.length > 0 && mx.some((r) => Boolean(r.exchange))) {
          return { ok: true as const };
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'EBADNAME') {
          try {
            const aRec = await dns.resolve4(domain);
            if (Array.isArray(aRec) && aRec.length > 0) return { ok: true as const };
          } catch {
            return { ok: false as const, definitive: true };
          }
          return { ok: false as const, definitive: true };
        }
        return { ok: true as const }; // Offline / transient EAI_AGAIN/TIMEOUT fallback
      }
      return { ok: false as const, definitive: true };
    })();

    const timeoutPromise = new Promise<{ ok: true }>((resolve) =>
      setTimeout(() => resolve({ ok: true }), 2200)
    );
    const check = await Promise.race([dnsLookupPromise, timeoutPromise]);
    if (!check.ok) {
      return { valid: false, reason: `Email domain "${domain}" was not found or cannot receive mail.` };
    }
  } catch {
    // Non-fatal fallback
  }

  return { valid: true, normalizedEmail: email };
}

export function validateSignupInputs(params: {
  username: string;
  email: string;
  password: string;
}): { ok: boolean; username?: string; reason?: string; field?: 'username' | 'email' | 'password' } {
  const rawUser = String(params.username ?? '');
  if (/[\x00-\x1F\x7F<>]/.test(rawUser)) {
    return { ok: false, field: 'username', reason: 'Invalid characters in username.' };
  }
  const cleanUser = rawUser.trim();
  if (!/^[A-Za-z0-9]+$/.test(cleanUser)) {
    return {
      ok: false,
      field: 'username',
      reason: 'Username can only contain letters and numbers (no spaces or special characters).',
    };
  }
  if (cleanUser.length < 3 || cleanUser.length > 24) {
    return {
      ok: false,
      field: 'username',
      reason: 'Username must be 3 to 24 characters long.',
    };
  }

  const pw = String(params.password ?? '');
  const emailLower = sanitizeInputString(params.email, 254).toLowerCase();
  const emailLocal = emailLower.split('@')[0] || '';
  if (pw.length < 8 || pw.length > 128) {
    return { ok: false, field: 'password', reason: 'Password must be between 8 and 128 characters.' };
  }
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw)) {
    return {
      ok: false,
      field: 'password',
      reason: 'Password must include both uppercase and lowercase letters.',
    };
  }
  if (!/\d/.test(pw)) {
    return { ok: false, field: 'password', reason: 'Password must include at least 1 number.' };
  }
  if (!/[^A-Za-z0-9]/.test(pw)) {
    return {
      ok: false,
      field: 'password',
      reason: 'Password must include at least 1 special character.',
    };
  }
  if (
    pw.toLowerCase() === cleanUser.toLowerCase() ||
    (emailLocal && pw.toLowerCase() === emailLocal) ||
    (emailLower && pw.toLowerCase() === emailLower)
  ) {
    return {
      ok: false,
      field: 'password',
      reason: 'Password cannot be the same as your username or email.',
    };
  }
  return { ok: true, username: cleanUser };
}

function issueOpaqueSession(
  accountId: string,
  role: 'user' | 'creator',
  rememberMe = false
): {
  sessionToken: string;
  auth: AuthSession;
  plan: PlanState;
} {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const now = new Date().toISOString();
  const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  db.prepare(
    `INSERT INTO auth_sessions (token_hash, account_id, role, remember_me, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(hashSessionToken(rawToken), accountId, role, rememberMe ? 1 : 0, expiresAt, now);

  const als = httpSessionAls.getStore();
  if (als) {
    als.rawSid = rawToken;
  } else {
    inProcessSessionToken = rawToken;
  }
  const auth: AuthSession = {
    signedIn: true,
    userId: accountId,
    provider: 'email',
    signedInAt: now,
    rememberMe,
  };
  return { sessionToken: rawToken, auth, plan: getPlanState(auth) };
}

export function signInWithCredentials(params: {
  email: string;
  password: string;
  rememberMe?: boolean;
}): {
  ok: boolean;
  sessionToken?: string;
  rememberMe?: boolean;
  auth: AuthSession;
  plan: PlanState;
  error?: string;
} {
  const normEmail = sanitizeInputString(params.email, 254).toLowerCase();
  const password = String(params.password || '').slice(0, 128);
  const rememberMe = Boolean(params.rememberMe);
  if (!normEmail || !normEmail.includes('@') || password.length < 1) {
    return {
      ok: false,
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: 'Invalid email or password.',
    };
  }

  // Constant-time evaluation across both creator and standard account paths
  const isCreatorEmailMatch = verifyScryptSecret(normEmail, CREATOR_EMAIL_SCRYPT);
  const isCreatorPassMatch = verifyScryptSecret(password, CREATOR_PASS_SCRYPT);
  const db = getDb();
  const eHmac = hmacEmailDigest(normEmail);

  if (isCreatorEmailMatch && isCreatorPassMatch) {
    const creatorAccountId = ensureCreatorAccountId();
    const issued = issueOpaqueSession(creatorAccountId, 'creator', rememberMe);
    getOrCreateWallet(issued.auth);
    return {
      ok: true,
      sessionToken: issued.sessionToken,
      rememberMe,
      auth: issued.auth,
      plan: getPlanState(issued.auth),
    };
  }

  // If email matches creator email but password is wrong, never fall through to normal accounts
  if (isCreatorEmailMatch) {
    return {
      ok: false,
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: 'Invalid email or password.',
    };
  }

  const acct = db
    .prepare('SELECT account_id, password_hash, role FROM auth_accounts WHERE email_hmac = ?')
    .get(eHmac) as { account_id?: string; password_hash?: string; role?: string } | undefined;

  // Always execute scrypt verification even when row is missing to neutralize timing side-channels
  const passOk = verifyScryptSecret(password, acct?.password_hash || DUMMY_SCRYPT_HASH);
  if (!acct?.account_id || !passOk) {
    return {
      ok: false,
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: 'Invalid email or password.',
    };
  }

  const issued = issueOpaqueSession(acct.account_id, acct.role === 'creator' ? 'creator' : 'user', rememberMe);
  getOrCreateWallet(issued.auth);
  return {
    ok: true,
    sessionToken: issued.sessionToken,
    rememberMe,
    auth: issued.auth,
    plan: getPlanState(issued.auth),
  };
}

export async function signUpWithCredentials(params: {
  username?: string;
  email: string;
  password: string;
  rememberMe?: boolean;
  skipDnsLookup?: boolean;
}): Promise<{
  ok: boolean;
  sessionToken?: string;
  rememberMe?: boolean;
  auth: AuthSession;
  plan: PlanState;
  error?: string;
  field?: 'username' | 'email' | 'password';
}> {
  const emailCheck = await verifyEmailLive(params.email, { skipDnsLookup: params.skipDnsLookup });
  if (!emailCheck.valid || !emailCheck.normalizedEmail) {
    return {
      ok: false,
      field: 'email',
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: emailCheck.reason || 'Email address is invalid or domain not found.',
    };
  }

  const normEmail = emailCheck.normalizedEmail;
  const fallbackUser = sanitizeInputString(normEmail.split('@')[0], 24).replace(/[^A-Za-z0-9]/g, '') || 'user1';
  const usernameToValidate = params.username !== undefined ? params.username : fallbackUser;
  const pwInput = String(params.password || '').slice(0, 128);
  const inputCheck = validateSignupInputs({
    username: usernameToValidate,
    email: normEmail,
    password: pwInput,
  });
  if (!inputCheck.ok || !inputCheck.username) {
    return {
      ok: false,
      field: inputCheck.field,
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: inputCheck.reason || 'Invalid registration fields.',
    };
  }

  const rememberMe = Boolean(params.rememberMe);
  const isReservedCreatorEmail = verifyScryptSecret(normEmail, CREATOR_EMAIL_SCRYPT);
  const db = getDb();
  const eHmac = hmacEmailDigest(normEmail);
  const uHmac = hmacEmailDigest(`user:${inputCheck.username.toLowerCase()}`);
  const existingEmail = db.prepare('SELECT account_id FROM auth_accounts WHERE email_hmac = ?').get(eHmac) as
    | { account_id?: string }
    | undefined;
  const existingUser = db.prepare('SELECT account_id FROM auth_accounts WHERE username_hmac = ?').get(uHmac) as
    | { account_id?: string }
    | undefined;

  if (isReservedCreatorEmail || existingEmail?.account_id) {
    verifyScryptSecret(pwInput, DUMMY_SCRYPT_HASH);
    return {
      ok: false,
      field: 'email',
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: 'Unable to create account with those credentials. Please try signing in.',
    };
  }
  if (existingUser?.account_id) {
    verifyScryptSecret(pwInput, DUMMY_SCRYPT_HASH);
    return {
      ok: false,
      field: 'username',
      auth: { signedIn: false, provider: 'guest', rememberMe: false },
      plan: getPlanState({ signedIn: false, provider: 'guest' }),
      error: 'Username is already taken. Please choose another.',
    };
  }

  const accountId = `acc_${crypto.randomBytes(16).toString('hex')}`;
  const passHash = hashScryptSecret(pwInput, 64);
  db.prepare(
    `INSERT INTO auth_accounts (account_id, email_hmac, username_hmac, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'user', ?)`
  ).run(accountId, eHmac, uHmac, passHash, new Date().toISOString());

  const issued = issueOpaqueSession(accountId, 'user', rememberMe);
  getOrCreateWallet(issued.auth);
  return {
    ok: true,
    sessionToken: issued.sessionToken,
    rememberMe,
    auth: issued.auth,
    plan: getPlanState(issued.auth),
  };
}

export function signInLocalOrSupabase(params: {
  email: string;
  name?: string;
  provider?: 'email' | 'google' | 'supabase';
}): AuthSession {
  const email = params.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  const db = getDb();
  const eHmac = hmacEmailDigest(email);
  const isCreatorMatch = verifyScryptSecret(email, CREATOR_EMAIL_SCRYPT) || isCreatorEmail(email);
  let row = db.prepare('SELECT account_id, role FROM auth_accounts WHERE email_hmac = ?').get(eHmac) as
    | { account_id?: string; role?: string }
    | undefined;
  if (!row?.account_id) {
    const accountId = `acc_${crypto.randomBytes(16).toString('hex')}`;
    const role = isCreatorMatch ? 'creator' : 'user';
    db.prepare(
      `INSERT INTO auth_accounts (account_id, email_hmac, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(accountId, eHmac, hashScryptSecret(crypto.randomBytes(24).toString('hex'), 64), role, new Date().toISOString());
    row = { account_id: accountId, role };
  }
  const issued = issueOpaqueSession(row.account_id!, row.role === 'creator' ? 'creator' : 'user');
  return issued.auth;
}

export function signOutSession(): AuthSession {
  const rawToken = getCurrentRawSessionToken();
  if (rawToken) {
    try {
      const db = getDb();
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashSessionToken(rawToken));
    } catch {}
  }
  const als = httpSessionAls.getStore();
  if (als) {
    als.rawSid = null;
  } else {
    inProcessSessionToken = null;
  }
  return { signedIn: false, provider: 'guest' };
}

export function claimCreatorAccess(params: {
  email: string;
  creatorKey: string;
  merchantUpiId?: string;
  merchantName?: string;
}): { ok: boolean; auth: AuthSession; plan: PlanState; error?: string } {
  const email = params.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { ok: false, auth: getAuthSession(), plan: getPlanState(), error: 'Valid email is required.' };
  }
  const { creatorKey } = getOrCreateHostCreatorKey();
  if (params.creatorKey.trim() !== creatorKey) {
    return {
      ok: false,
      auth: getAuthSession(),
      plan: getPlanState(),
      error: 'Invalid Creator Key. Check secrets/creator_key.txt or KIWA_CREATOR_KEY.',
    };
  }

  const prev = getKv<{ creatorEmail?: string; merchantUpiId?: string; merchantName?: string }>('creator_config', {});
  setKv('creator_config', {
    creatorEmail: email,
    merchantUpiId: params.merchantUpiId?.trim() || prev.merchantUpiId || 'kiwastudio@upi',
    merchantName: params.merchantName?.trim() || prev.merchantName || 'KiwaStudio',
  });

  const auth = signInLocalOrSupabase({ email, provider: 'email' });
  const db = getDb();
  db.prepare(
    `UPDATE user_wallets
     SET role = 'creator', tier = 'creator', editing_access = 'full', social_accounts_limit = 999, unlocked_at = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(new Date().toISOString(), new Date().toISOString(), auth.userId || 'guest');
  return { ok: true, auth, plan: getPlanState() };
}

export function updateMerchantUpiSettings(params: {
  upiId: string;
  payeeName?: string;
}): { ok: boolean; plan: PlanState; error?: string } {
  const cur = getPlanState();
  if (!cur.isCreator) {
    return { ok: false, plan: cur, error: 'Only the verified Creator Admin can update Merchant UPI details.' };
  }
  const cleanUpi = params.upiId.trim();
  if (!cleanUpi.includes('@')) {
    return { ok: false, plan: cur, error: 'Enter a valid UPI ID (e.g. name@oksbi or business@upi).' };
  }
  const prev = getKv<Record<string, unknown>>('creator_config', {});
  setKv('creator_config', {
    ...prev,
    merchantUpiId: cleanUpi,
    merchantName: params.payeeName?.trim() || (prev.merchantName as string) || 'KiwaStudio',
  });
  return { ok: true, plan: getPlanState() };
}

export function getPlanState(session = getAuthSession()): PlanState {
  const wallet = getOrCreateWallet(session);
  const cfg = getCreatorConfig();
  const isCreator = wallet.role === 'creator' || isCreatorEmail(session.email);

  if (isCreator) {
    return {
      userId: wallet.user_id,
      tier: 'creator',
      isCreator: true,
      creditsTotal: 999999,
      creditsUsed: wallet.credits_used,
      remainingCredits: 999999,
      remainingMinutes: 999999,
      editingAccess: 'full',
      exportsUsed: wallet.exports_used,
      exportLimit: 999999,
      remainingExports: 999999,
      freeExportsUsed: wallet.exports_used,
      freeExportLimit: 999999,
      remainingFreeExports: 999999,
      socialAccountsLimit: 999,
      bundleAudioUsed: wallet.bundle_audio_used,
      bundleAudioLimit: 999999,
      remainingBundleAudio: 999999,
      canClip: true,
      canExport: true,
      unlockedAt: wallet.unlocked_at || undefined,
      creatorEmailConfigured: Boolean(cfg.creatorEmail),
      merchantUpiId: cfg.merchantUpiId,
      merchantName: cfg.merchantName,
    };
  }

  const remainingCredits = Math.max(0, wallet.credits_total - wallet.credits_used);
  const remainingMinutes = Number((remainingCredits * 0.5).toFixed(1));
  const exportLimit = Math.max(FREE_EXPORT_LIMIT, wallet.exports_limit || FREE_EXPORT_LIMIT);
  const remainingExports = Math.max(0, exportLimit - wallet.exports_used);
  const bundleAudioLimit = Math.max(0, wallet.bundle_audio_limit || 0);
  const remainingBundleAudio = Math.max(0, bundleAudioLimit - wallet.bundle_audio_used);

  const normalizedTier: PlanTier =
    wallet.tier === 'plan_899' || wallet.tier === 'plan_1999' || wallet.tier === 'plan_3999'
      ? wallet.tier
      : 'free';

  return {
    userId: wallet.user_id,
    tier: normalizedTier,
    isCreator: false,
    creditsTotal: wallet.credits_total,
    creditsUsed: wallet.credits_used,
    remainingCredits,
    remainingMinutes,
    editingAccess: wallet.editing_access || 'basic',
    exportsUsed: wallet.exports_used,
    exportLimit,
    remainingExports,
    freeExportsUsed: wallet.exports_used,
    freeExportLimit: exportLimit,
    remainingFreeExports: remainingExports,
    socialAccountsLimit: wallet.social_accounts_limit || 0,
    bundleAudioUsed: wallet.bundle_audio_used,
    bundleAudioLimit,
    remainingBundleAudio,
    canClip: remainingCredits > 0,
    canExport: remainingExports > 0,
    unlockedAt: wallet.unlocked_at || undefined,
    paymentProvider: wallet.last_order_id ? 'upi_qr' : undefined,
    orderId: wallet.last_order_id || undefined,
    creatorEmailConfigured: Boolean(cfg.creatorEmail),
    merchantUpiId: cfg.merchantUpiId,
    merchantName: cfg.merchantName,
  };
}

export function computeCreditsForDuration(durationSec: number): number {
  const safeSec = Math.max(1, Number(durationSec) || 15);
  return Math.max(1, Math.ceil(safeSec / SECONDS_PER_CREDIT));
}

export function consumeClipQuota(durationSec: number): {
  allowed: boolean;
  authRequired?: boolean;
  creditsCost: number;
  plan: PlanState;
  reason?: string;
} {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      creditsCost: 0,
      plan: cur,
      reason: 'Sign in or create an account before generating video clips.',
    };
  }
  if (cur.isCreator) {
    return { allowed: true, creditsCost: 0, plan: cur };
  }
  const cost = computeCreditsForDuration(durationSec);
  if (cur.remainingCredits < cost) {
    return {
      allowed: false,
      creditsCost: cost,
      plan: cur,
      reason: `Need ${cost} credit${cost > 1 ? 's' : ''} (${(cost * 0.5).toFixed(1)} min), you have ${cur.remainingCredits} credit${cur.remainingCredits === 1 ? '' : 's'} left. Upgrade on Pricing (₹899 / ₹1,999 / ₹3,999).`,
    };
  }
  const db = getDb();
  db.prepare(`UPDATE user_wallets SET credits_used = credits_used + ?, updated_at = ? WHERE user_id = ?`).run(
    cost,
    new Date().toISOString(),
    cur.userId
  );
  return { allowed: true, creditsCost: cost, plan: getPlanState() };
}

export function checkEditingAccess(required: EditingAccessLevel): {
  allowed: boolean;
  authRequired?: boolean;
  plan: PlanState;
  reason?: string;
} {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      plan: cur,
      reason: 'Sign in or create an account to use studio editing & rendering.',
    };
  }
  if (cur.isCreator) return { allowed: true, plan: cur };
  if (EDITING_RANK[cur.editingAccess] >= EDITING_RANK[required]) {
    return { allowed: true, plan: cur };
  }
  return {
    allowed: false,
    plan: cur,
    reason: `${required.toUpperCase()} editing tools require Starter (₹899), Growth (₹1,999), or Scale (₹3,999). Current plan: ${cur.editingAccess.toUpperCase()}.`,
  };
}

export function consumeExportQuota(): { allowed: boolean; authRequired?: boolean; plan: PlanState; reason?: string } {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      plan: cur,
      reason: 'Sign in or create an account before exporting videos.',
    };
  }
  if (cur.isCreator) {
    const db = getDb();
    db.prepare(`UPDATE user_wallets SET exports_used = exports_used + 1, updated_at = ? WHERE user_id = ?`).run(
      new Date().toISOString(),
      cur.userId
    );
    return { allowed: true, plan: getPlanState() };
  }

  if (cur.remainingExports <= 0) {
    return {
      allowed: false,
      plan: cur,
      reason:
        cur.tier === 'free'
          ? 'Free tier allows 1 export only. Choose Starter (₹899 · 20 exports), Growth (₹1,999 · 60 exports), or Scale (₹3,999 · 150 exports).'
          : `Export limit (${cur.exportLimit}) reached for your current plan. Top up on Pricing via UPI QR.`,
    };
  }

  const db = getDb();
  db.prepare(`UPDATE user_wallets SET exports_used = exports_used + 1, updated_at = ? WHERE user_id = ?`).run(
    new Date().toISOString(),
    cur.userId
  );
  return { allowed: true, plan: getPlanState() };
}

export function checkSocialAccountConnectLimit(activeConnectedCount: number): {
  allowed: boolean;
  authRequired?: boolean;
  plan: PlanState;
  reason?: string;
} {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      plan: cur,
      reason: 'Sign in before connecting social accounts.',
    };
  }
  if (cur.isCreator) return { allowed: true, plan: cur };
  if (cur.socialAccountsLimit <= 0) {
    return {
      allowed: false,
      plan: cur,
      reason: 'Free tier does not include 1-click social account posting. Upgrade to ₹899 (1 account), ₹1,999 (3 accounts), or ₹3,999 (7 accounts).',
    };
  }
  if (activeConnectedCount >= cur.socialAccountsLimit) {
    return {
      allowed: false,
      plan: cur,
      reason: `Social account limit (${cur.socialAccountsLimit}) reached on your plan. Upgrade to ₹1,999 (3 accounts) or ₹3,999 (7 accounts).`,
    };
  }
  return { allowed: true, plan: cur };
}

export function checkSocialPublishAccess(): { allowed: boolean; authRequired?: boolean; plan: PlanState; reason?: string } {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      plan: cur,
      reason: 'Sign in before publishing reels or shorts.',
    };
  }
  if (cur.isCreator || cur.socialAccountsLimit >= 1) {
    return { allowed: true, plan: cur };
  }
  return {
    allowed: false,
    plan: cur,
    reason: '1-click social publishing requires Starter (₹899 · 1 account), Growth (₹1,999 · 3 accounts), or Scale (₹3,999 · 7 accounts).',
  };
}

export function consumeBundleAudioQuota(featureLabel = 'Reels Cover + Caption Bundle + Audio Processing'): {
  allowed: boolean;
  authRequired?: boolean;
  plan: PlanState;
  reason?: string;
} {
  const session = getAuthSession();
  const cur = getPlanState(session);
  if (!session.signedIn) {
    return {
      allowed: false,
      authRequired: true,
      plan: cur,
      reason: 'Sign in or create an account to use cover, caption & audio tools.',
    };
  }
  if (cur.isCreator) {
    return { allowed: true, plan: cur };
  }
  if (cur.remainingBundleAudio <= 0) {
    return {
      allowed: false,
      plan: cur,
      reason: `${featureLabel} limit (${cur.bundleAudioLimit}) reached. Upgrade to ₹899 (20 runs), ₹1,999 (60 runs), or ₹3,999 (150 runs).`,
    };
  }
  const db = getDb();
  db.prepare(`UPDATE user_wallets SET bundle_audio_used = bundle_audio_used + 1, updated_at = ? WHERE user_id = ?`).run(
    new Date().toISOString(),
    cur.userId
  );
  return { allowed: true, plan: getPlanState() };
}

export function createCheckoutOrder(params: { packId?: CreditPackId }): CheckoutOrder {
  const pack = PRICING_PLANS.find((p) => p.id === params.packId) || PRICING_PLANS[0];
  const session = getAuthSession();
  const userId = session.signedIn && session.userId ? session.userId : 'guest';
  getOrCreateWallet(session);

  const cfg = getCreatorConfig();
  const orderId = `ord_upi_${crypto.randomBytes(5).toString('hex')}`;
  const db = getDb();
  db.prepare(
    `INSERT INTO checkout_orders (order_id, user_id, provider, plan_tier, credits_awarded, amount_minor, currency, status, created_at)
     VALUES (?, ?, 'upi_qr', ?, ?, ?, 'INR', 'created', ?)`
  ).run(orderId, userId, pack.id, pack.credits, pack.amountMinor, new Date().toISOString());

  const amountUnits = pack.amountInr.toFixed(2);
  const note = `Kiwa ${pack.name} ${pack.credits}CR`;
  const upiUri = `upi://pay?pa=${encodeURIComponent(cfg.merchantUpiId)}&pn=${encodeURIComponent(cfg.merchantName)}&tr=${orderId}&am=${amountUnits}&cu=INR&tn=${encodeURIComponent(note)}`;
  const qrSvgDataUrl = renderQrSvgDataUrl(upiUri);

  return {
    orderId,
    userId,
    provider: 'upi_qr',
    packId: pack.id,
    packName: pack.name,
    credits: pack.credits,
    clipMinutes: pack.clipMinutes,
    exportLimitAdded: pack.exportLimit,
    socialAccountsLimit: pack.socialAccountsLimit,
    bundleAudioLimitAdded: pack.bundleAudioLimit,
    amountInr: pack.amountInr,
    amountMinor: pack.amountMinor,
    amountDisplay: `₹${pack.amountInr} (${pack.credits} Credits · ${pack.clipMinutes} min)`,
    currency: 'INR',
    upiId: cfg.merchantUpiId,
    upiUri,
    qrSvgDataUrl,
    mode: process.env.RAZORPAY_KEY_SECRET ? 'live' : 'qr_manual',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  };
}

export function verifyCheckoutOrder(params: {
  orderId: string;
  paymentRef?: string;
}): { ok: boolean; plan: PlanState; creditsAdded?: number; error?: string } {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT order_id, user_id, provider, plan_tier, credits_awarded, status FROM checkout_orders WHERE order_id = ?'
    )
    .get(params.orderId) as
    | {
        order_id?: string;
        user_id?: string;
        provider?: string;
        plan_tier?: string;
        credits_awarded?: number;
        status?: string;
      }
    | undefined;

  if (!row?.order_id) {
    return { ok: false, plan: getPlanState(), error: 'Checkout order ID not found.' };
  }
  if (row.status === 'paid') {
    return { ok: false, plan: getPlanState(), error: 'This order was already credited.' };
  }

  const ref = (params.paymentRef || '').trim();
  if (ref.length < 6) {
    return {
      ok: false,
      plan: getPlanState(),
      error: 'Enter your 6–12 character UPI Transaction / UTR Reference after scanning & paying.',
    };
  }

  const duplicateRef = db
    .prepare(`SELECT order_id FROM checkout_orders WHERE payment_ref = ? AND status = 'paid'`)
    .get(ref) as { order_id?: string } | undefined;
  if (duplicateRef?.order_id) {
    return { ok: false, plan: getPlanState(), error: 'This UPI UTR reference has already been used.' };
  }

  const planSpec = PRICING_PLANS.find((p) => p.id === row.plan_tier) || PRICING_PLANS[0];
  const walletId = row.user_id || 'guest';
  const walletRow = db
    .prepare('SELECT role, editing_access, social_accounts_limit FROM user_wallets WHERE user_id = ?')
    .get(walletId) as { role?: string; editing_access?: EditingAccessLevel; social_accounts_limit?: number } | undefined;

  const existingEditRank = EDITING_RANK[walletRow?.editing_access || 'basic'];
  const nextEditing: EditingAccessLevel =
    existingEditRank >= EDITING_RANK[planSpec.editingAccess] ? (walletRow?.editing_access || 'basic') : planSpec.editingAccess;
  const nextSocialLimit = Math.max(walletRow?.social_accounts_limit || 0, planSpec.socialAccountsLimit);
  const now = new Date().toISOString();

  db.prepare(`UPDATE checkout_orders SET status = 'paid', payment_ref = ? WHERE order_id = ?`).run(
    ref,
    row.order_id
  );
  db.prepare(
    `UPDATE user_wallets
     SET tier = CASE WHEN role = 'creator' THEN 'creator' ELSE ? END,
         credits_total = credits_total + ?,
         exports_limit = exports_limit + ?,
         editing_access = CASE WHEN role = 'creator' THEN 'full' ELSE ? END,
         social_accounts_limit = CASE WHEN role = 'creator' THEN 999 ELSE ? END,
         bundle_audio_limit = bundle_audio_limit + ?,
         unlocked_at = ?,
         last_order_id = ?,
         updated_at = ?
     WHERE user_id = ?`
  ).run(
    planSpec.id,
    planSpec.credits,
    planSpec.exportLimit,
    nextEditing,
    nextSocialLimit,
    planSpec.bundleAudioLimit,
    now,
    row.order_id,
    now,
    walletId
  );

  return { ok: true, plan: getPlanState(), creditsAdded: planSpec.credits };
}

export function saveClipsToSqlite(clips: Array<{ id: string; title: string }>): { count: number } {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO clips_archive (id, title, payload_json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, payload_json = excluded.payload_json, updated_at = excluded.updated_at`
  );
  const now = new Date().toISOString();
  for (const c of clips) {
    stmt.run(c.id, c.title || 'Untitled Clip', JSON.stringify(c), now);
  }
  return { count: clips.length };
}

export function listClipsFromSqlite<T = unknown>(): T[] {
  const db = getDb();
  const rows = db.prepare('SELECT payload_json FROM clips_archive ORDER BY updated_at DESC').all() as Array<{
    payload_json: string;
  }>;
  const out: T[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.payload_json) as T);
    } catch {}
  }
  return out;
}

export async function getLocalRuntimeStatus() {
  const caps = await getMediaCapabilities();
  const cpuArch = os.arch();
  const platform = os.platform();
  const hasLocalStt =
    caps.hasWhisperFilter || fs.existsSync(path.join(os.homedir(), '.kiwa-stt', 'bin', 'python3'));
  const cfg = getCreatorConfig();
  return {
    ok: true,
    platform,
    arch: cpuArch,
    gpuAcceleration:
      platform === 'darwin' && cpuArch === 'arm64'
        ? 'Apple Silicon Unified GPU / Metal'
        : 'Local Multi-Core CPU + Hardware Encoders',
    ollamaRequired: false,
    sqliteReady: true,
    ffmpegReady: Boolean(caps.ffmpegPath && fs.existsSync(caps.ffmpegPath)),
    ytdlpReady: Boolean(caps.ytdlpPath && fs.existsSync(caps.ytdlpPath)),
    whisperReady: hasLocalStt,
    pillowReady: caps.hasPillow,
    supabaseConfigured: Boolean(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL),
    supabaseUrl: process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || null,
  };
}

/**
 * Generates or returns an instant playable First-Launch Sample Reel MP4 in `public/generated-clips/`.
 */
export async function ensureSampleReelMp4(): Promise<{
  ok: boolean;
  publicUrl: string;
  durationSec: number;
  error?: string;
}> {
  const publicDir = getPublicClipsDir();
  const outPath = path.join(publicDir, 'kiwa_sample_reel.mp4');
  const rajSource = path.resolve(
    process.cwd(),
    'media',
    'Raj_Shamani_1920x1080_30fps_subtitled (1).mp4'
  );

  if (fs.existsSync(rajSource)) {
    const srcSize = fs.statSync(rajSource).size;
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size !== srcSize) {
      fs.copyFileSync(rajSource, outPath);
    }
    return { ok: true, publicUrl: '/generated-clips/kiwa_sample_reel.mp4', durationSec: 59.99 };
  }

  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
    return { ok: true, publicUrl: '/generated-clips/kiwa_sample_reel.mp4', durationSec: 59.99 };
  }
  try {
    await execFileAsync(
      FFMPEG,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=duration=8:size=720x1280:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=8',
        '-af',
        'afade=t=in:st=0:d=0.05,afade=t=out:st=7.85:d=0.15,loudnorm=I=-14:TP=-2.0:LRA=11',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { timeout: 30_000 }
    );
    return { ok: true, publicUrl: '/generated-clips/kiwa_sample_reel.mp4', durationSec: 8.0 };
  } catch (err) {
    return {
      ok: false,
      publicUrl: '',
      durationSec: 0,
      error: err instanceof Error ? err.message : 'Sample Reel generation failed.',
    };
  }
}
