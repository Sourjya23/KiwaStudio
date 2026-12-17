import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG, getPublicClipsDir } from './mediaTools';
import { publishToFacebookReels, publishToYouTubeShorts } from './socialPublishers';
import { getUpcomingPeakSlots } from '../lib/peakClock';
import { applyEditingOps, createInitialEditingScript } from '../lib/opusEditingScript';
import { encodeQrMatrix, renderQrSvgDataUrl } from '../lib/upiQr';
import {
  buildSessionSetCookie,
  checkEditingAccess,
  checkSocialAccountConnectLimit,
  checkSocialPublishAccess,
  computeCreditsForDuration,
  consumeBundleAudioQuota,
  consumeClipQuota,
  consumeExportQuota,
  createCheckoutOrder,
  ensureCreatorAccountId,
  ensureSampleReelMp4,
  getAuthSession,
  getLocalRuntimeStatus,
  getPlanState,
  listClipsFromSqlite,
  parseSessionCookie,
  runWithHttpSession,
  saveClipsToSqlite,
  signInLocalOrSupabase,
  signInWithCredentials,
  signOutSession,
  signUpWithCredentials,
  toPublicAuth,
  toPublicPlan,
  verifyCheckoutOrder,
  verifyEmailLive,
} from './localDb';
import { loadStructuredWorkspaceState, syncWorkspaceToStructuredDb, transferLegacyWorkspaceToCreator } from './structuredDb';

const execFileAsync = promisify(execFile);

test('Peak Asia & India clock produces sorted IST, BST, and SGT scroll windows', () => {
  const fixedNow = Date.UTC(2026, 11, 3, 6, 0, 0); // 11:30 AM IST / 12:00 PM BST / 2:00 PM SGT
  const ist = getUpcomingPeakSlots('ist', fixedNow);
  assert.equal(ist.length, 3);
  assert.ok(ist[0].displayTime.includes('IST'));
  assert.ok(ist[0].scheduledIsoLocal < ist[1].scheduledIsoLocal);
  const bst = getUpcomingPeakSlots('bst', fixedNow);
  assert.ok(bst.every((s) => s.displayTime.includes('BST')));
  const sgt = getUpcomingPeakSlots('sgt', fixedNow);
  assert.ok(sgt.every((s) => s.displayTime.includes('SGT')));
});

test('ClipAnything EditingScript supports remove_fillers, attach_intro_outro, and add_broll_overlay', () => {
  const init = createInitialEditingScript({
    clipId: 'clip_edit_ops',
    durationSec: 15,
    aspectMode: '9:16',
    captionStyle: {
      x: 50,
      y: 74,
      width: 84,
      fontFamily: 'Anton',
      fontSize: 32,
      textColor: '#ffffff',
      highlightColor: '#f8db52',
      strokeColor: '#0f0f14',
      bgOpacity: 0.65,
      karaokeMode: 'word-pop',
      showCreditWatermark: false,
    },
    videoFilter: { preset: 'original', brightness: 1, contrast: 1, saturate: 1, vignette: 0, playbackSpeed: 1 },
    cues: [
      { id: 'c1', startSec: 0.2, endSec: 1.0, text: 'Um, uh' },
      { id: 'c2', startSec: 1.2, endSec: 4.5, text: 'You know, basically this strategy doubles retention.' },
    ],
  });

  const res = applyEditingOps(init, [
    { type: 'remove_fillers' },
    { type: 'attach_intro_outro', outroText: 'FOLLOW FOR MORE', durationSec: 2.2 },
    { type: 'add_broll_overlay', label: 'Dashboard Metrics', startSec: 2.0, endSec: 4.5 },
  ]);

  assert.equal(res.state.cues.length, 1);
  assert.ok(!res.state.cues[0].text.toLowerCase().includes('basically'));
  assert.equal(res.state.deletedRanges.length, 1);
  assert.equal(res.state.textOverlays.length, 2);
  assert.ok(res.state.textOverlays.some((o) => o.text === 'FOLLOW FOR MORE'));
  assert.ok(res.state.textOverlays.some((o) => o.text.includes('B-ROLL:')));
});

test('UPI QR Encoder generates valid ISO 18004 matrix & SVG data URL', () => {
  const uri = 'upi://pay?pa=kiwastudio@upi&pn=KiwaStudio&tr=ord_test_123&am=199.00&cu=INR&tn=Kiwa%2050%20Credits';
  const qr = encodeQrMatrix(uri);
  assert.ok(qr.version >= 4 && qr.version <= 10);
  assert.equal(qr.size, qr.version * 4 + 17);
  // Top-left finder pattern corner and center must be dark
  assert.equal(qr.modules[0][0], true);
  assert.equal(qr.modules[3][3], true);
  assert.equal(qr.modules[1][1], false);
  const svgUrl = renderQrSvgDataUrl(uri);
  assert.ok(svgUrl.startsWith('data:image/svg+xml;utf8,'));
});

test('SQLite Auth, 10 Credits (0.5 min/cr), 1-Export Free Limit, UPI QR Checkout & Creator Admin', async () => {
  // Unauthenticated guest is strictly blocked from generating or exporting clips
  signOutSession();
  const anonClip = consumeClipQuota(30);
  assert.equal(anonClip.allowed, false);
  assert.equal(anonClip.authRequired, true);
  assert.equal(consumeExportQuota().authRequired, true);

  const uniqueEmail = `user_${Date.now()}@kiwa-test.app`;
  const session = signInLocalOrSupabase({ email: uniqueEmail, provider: 'email' });
  assert.equal(session.signedIn, true);
  assert.equal(session.email, undefined);
  assert.ok(session.userId && session.userId.startsWith('acc_'));

  // Fresh free user: 10 credits (5 min), basic editing, 1 export only, 0 social, 0 bundle/audio
  const initPlan = getPlanState();
  assert.equal(initPlan.isCreator, false);
  assert.equal(initPlan.tier, 'free');
  assert.equal(initPlan.remainingCredits, 10);
  assert.equal(initPlan.editingAccess, 'basic');
  assert.equal(initPlan.exportLimit, 1);
  assert.equal(initPlan.socialAccountsLimit, 0);
  assert.equal(initPlan.bundleAudioLimit, 0);
  assert.equal(checkEditingAccess('standard').allowed, false);
  assert.equal(checkSocialPublishAccess().allowed, false);
  assert.equal(consumeBundleAudioQuota('4K Cover').allowed, false);
  assert.equal(computeCreditsForDuration(30), 1); // 0.5 min = 1 credit
  assert.equal(computeCreditsForDuration(45), 2); // >0.5 min = 2 credits

  // 1st export allowed, 2nd export blocked for free user
  assert.equal(consumeExportQuota().allowed, true);
  assert.equal(consumeExportQuota().allowed, false);

  // Consume all 10 credits (two 150s / 5-credit cuts -> 10 credits)
  assert.equal(consumeClipQuota(150).creditsCost, 5);
  assert.equal(consumeClipQuota(150).creditsCost, 5);
  assert.equal(getPlanState().remainingCredits, 0);
  assert.equal(consumeClipQuota(30).allowed, false);

  // Purchase Starter ₹899 (+110 credits, Standard editing, 20 exports, 1 social account, 20 bundle/audio)
  const order899 = createCheckoutOrder({ packId: 'plan_899' });
  assert.ok(order899.upiUri.startsWith('upi://pay?'));
  assert.ok(order899.qrSvgDataUrl.startsWith('data:image/svg+xml;utf8,'));
  assert.equal(verifyCheckoutOrder({ orderId: order899.orderId, paymentRef: '123' }).ok, false); // invalid short UTR
  const utr1 = `UTR1_${Date.now()}`;
  const v899 = verifyCheckoutOrder({ orderId: order899.orderId, paymentRef: utr1 });
  assert.equal(v899.ok, true);
  assert.equal(v899.creditsAdded, 110);
  assert.equal(v899.plan.tier, 'plan_899');
  assert.equal(v899.plan.editingAccess, 'standard');
  assert.equal(v899.plan.socialAccountsLimit, 1);
  assert.equal(checkEditingAccess('standard').allowed, true);
  assert.equal(checkEditingAccess('pro').allowed, false);
  assert.equal(checkSocialAccountConnectLimit(0).allowed, true);
  assert.equal(checkSocialAccountConnectLimit(1).allowed, false); // capped at 1 account
  assert.equal(consumeBundleAudioQuota('4K Cover').allowed, true);
  assert.equal(consumeExportQuota().allowed, true);

  // Duplicate UTR rejected
  const dupOrder = createCheckoutOrder({ packId: 'plan_899' });
  assert.equal(verifyCheckoutOrder({ orderId: dupOrder.orderId, paymentRef: utr1 }).ok, false);

  // Purchase Scale ₹3999 (+520 credits, Full editing, 7 social accounts, +150 exports & bundle/audio)
  const order3999 = createCheckoutOrder({ packId: 'plan_3999' });
  assert.equal(order3999.credits, 520);
  assert.equal(order3999.socialAccountsLimit, 7);
  const v3999 = verifyCheckoutOrder({ orderId: order3999.orderId, paymentRef: `UTR3_${Date.now()}` });
  assert.equal(v3999.ok, true);
  assert.equal(v3999.plan.tier, 'plan_3999');
  assert.equal(v3999.plan.editingAccess, 'full');
  assert.equal(v3999.plan.socialAccountsLimit, 7);
  assert.equal(checkEditingAccess('full').allowed, true);
  assert.equal(checkSocialAccountConnectLimit(6).allowed, true);
  assert.equal(checkSocialAccountConnectLimit(7).allowed, false); // capped at 7 accounts

  // Unified scrypt Auth, Email Verification, Username/Password norms & Remember Me
  assert.equal((await verifyEmailLive('bad-email', { skipDnsLookup: true })).valid, false);
  assert.equal((await verifyEmailLive('fake@gamil.com', { skipDnsLookup: true })).valid, false);
  assert.equal((await verifyEmailLive('anon@mailinator.com', { skipDnsLookup: true })).valid, false);

  const randUser = `User${String(Date.now()).slice(-6)}`;
  const randEmail = `user_${Date.now()}@kiwa-verified.org`;
  // Special chars in username blocked
  const badUser = await signUpWithCredentials({
    username: 'bad_user!',
    email: randEmail,
    password: 'StrongPass#2026',
    skipDnsLookup: true,
  });
  assert.equal(badUser.ok, false);
  // Password same as username blocked
  const samePw = await signUpWithCredentials({
    username: randUser,
    email: randEmail,
    password: randUser,
    skipDnsLookup: true,
  });
  assert.equal(samePw.ok, false);

  const signupOk = await signUpWithCredentials({
    username: randUser,
    email: randEmail,
    password: 'StrongPass#2026',
    rememberMe: true,
    skipDnsLookup: true,
  });
  assert.equal(signupOk.ok, true);
  assert.ok(signupOk.sessionToken && signupOk.sessionToken.length >= 32);
  // Wrong password rejected with generic error
  const badLogin = signInWithCredentials({ email: randEmail, password: 'WrongPassword!' });
  assert.equal(badLogin.ok, false);
  assert.equal(badLogin.error, 'Invalid email or password.');

  // Sanitized public network shapes expose ZERO identity (no email, name, userId, isCreator, creatorKeyPath)
  const pubAuth = toPublicAuth(signupOk.auth);
  assert.deepEqual(Object.keys(pubAuth).sort(), ['rememberMe', 'signedIn']);
  assert.equal(pubAuth.rememberMe, true);
  const pubPlan = toPublicPlan(signupOk.plan) as unknown as Record<string, unknown>;
  assert.equal('userId' in pubPlan, false);
  assert.equal('isCreator' in pubPlan, false);
  assert.equal('creatorEmailConfigured' in pubPlan, false);

  // Cookie persistence vs session-only + isolation
  const persistHdr = buildSessionSetCookie(signupOk.sessionToken!, false, true);
  assert.ok(persistHdr.includes('HttpOnly') && persistHdr.includes('SameSite=Strict') && persistHdr.includes('Max-Age='));
  const sessionOnlyHdr = buildSessionSetCookie(signupOk.sessionToken!, false, false);
  assert.equal(sessionOnlyHdr.includes('Max-Age='), false);
  assert.equal(parseSessionCookie(persistHdr), signupOk.sessionToken);
  assert.equal(parseSessionCookie('kiwa_sid=tampered!'), null);
  runWithHttpSession(undefined, () => {
    assert.equal(getAuthSession().signedIn, false);
    assert.equal(getPlanState().isCreator, false);
  });

  // Creator transfer of legacy workspace rows isolates normal users cleanly
  const creatorAccId = ensureCreatorAccountId();
  syncWorkspaceToStructuredDb({
    clips: [],
    streamers: [],
    posts: [],
  }, signupOk.auth.userId);
  transferLegacyWorkspaceToCreator(creatorAccId);
  assert.equal(loadStructuredWorkspaceState('').clips.length, 0);

  saveClipsToSqlite([{ id: 'sql_clip_1', title: 'SQLite Stored Highlight' }]);
  const listed = listClipsFromSqlite<{ id: string; title: string }>();
  assert.ok(listed.some((c) => c.id === 'sql_clip_1'));

  const rt = (await getLocalRuntimeStatus()) as Record<string, unknown>;
  assert.equal(rt.ollamaRequired, false);
  assert.equal(rt.sqliteReady, true);
  assert.equal(rt.ffmpegReady, true);
  assert.equal('creatorKeyPath' in rt, false);

  const sample = await ensureSampleReelMp4();
  assert.equal(sample.ok, true, sample.error || 'Sample reel generation failed');
  assert.ok(sample.publicUrl.endsWith('kiwa_sample_reel.mp4'));
  const out = signOutSession();
  assert.equal(out.signedIn, false);
});

test('YT Shorts & Facebook Reels preflight dryRun render valid 1080x1920 MP4 + platform copy', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwa-social-test-'));
  const srcMp4 = path.join(tmpDir, 'social_src.mp4');
  const createdPublic: string[] = [];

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
        'testsrc=duration=4:size=1280x720:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        srcMp4,
      ],
      { timeout: 20_000 }
    );

    const ytRes = await publishToYouTubeShorts({
      clipId: 'yt_preflight_1',
      sourceVideoPath: srcMp4,
      title: 'Why 90% of AI Apps Miss Local Speed',
      captions: [{ id: '1', startSec: 0.2, endSec: 2.5, text: 'Why do 90% of AI apps require expensive cloud GPUs?' }],
      dryRun: true,
    });
    assert.equal(ytRes.ok, true, ytRes.error);
    assert.ok(ytRes.title.length <= 100 && ytRes.title.includes('#Shorts'));
    if (ytRes.renderedVideoUrl) createdPublic.push(path.join(getPublicClipsDir(), path.basename(ytRes.renderedVideoUrl)));
    if (ytRes.coverUrl) createdPublic.push(path.join(getPublicClipsDir(), path.basename(ytRes.coverUrl)));

    const fbRes = await publishToFacebookReels({
      clipId: 'fb_preflight_1',
      sourceVideoPath: srcMp4,
      existingCoverPath: createdPublic.find((p) => p.endsWith('.jpg')),
      title: 'Local GPU Video Editing',
      captions: [{ id: '1', startSec: 0.2, endSec: 2.5, text: 'Run pro video clipping natively on your laptop.' }],
      dryRun: true,
    });
    assert.equal(fbRes.ok, true, fbRes.error);
    assert.ok(fbRes.title.length >= 4 && fbRes.caption.length > 10);
    if (fbRes.renderedVideoUrl) createdPublic.push(path.join(getPublicClipsDir(), path.basename(fbRes.renderedVideoUrl)));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of createdPublic) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});
