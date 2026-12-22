import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LandingPage } from './components/LandingPage';
import type { SidebarFilterState } from './components/PortalShell';
import { scoreSignalVector, trainLocalLogisticModel } from './lib/mlEngine';

const AddStreamerModal = lazy(() => import('./components/AddStreamerModal').then((m) => ({ default: m.AddStreamerModal })));
const AuthLoginPage = lazy(() => import('./components/AuthLoginPage').then((m) => ({ default: m.AuthLoginPage })));
const ClipStudioView = lazy(() => import('./components/ClipStudioView').then((m) => ({ default: m.ClipStudioView })));
const HowItWorksView = lazy(() => import('./components/HowItWorksView').then((m) => ({ default: m.HowItWorksView })));
const LiveMonitorView = lazy(() => import('./components/LiveMonitorView').then((m) => ({ default: m.LiveMonitorView })));
const OpsRndView = lazy(() => import('./components/OpsRndView').then((m) => ({ default: m.OpsRndView })));
const PortalShell = lazy(() => import('./components/PortalShell').then((m) => ({ default: m.PortalShell })));
const PlanAuthModal = lazy(() => import('./components/PlanAuthModal').then((m) => ({ default: m.PlanAuthModal })));
const PostQueueView = lazy(() => import('./components/PostQueueView').then((m) => ({ default: m.PostQueueView })));
const ReviewQueueView = lazy(() => import('./components/ReviewQueueView').then((m) => ({ default: m.ReviewQueueView })));
import { buildClipRecordFromMoment } from './lib/streamMoments';
import { createStreamerFromUrl, deleteClipBlob, storage, TENANT_ID } from './lib/storage';
import type {
  BrandTemplate,
  ClipRecord,
  ClipVerdict,
  DetectorConfig,
  ModelVersion,
  ModelWeights,
  Phase0WorkPackage,
  ScheduledPost,
  Streamer,
  StudioSection,
  WorkspaceView,
} from './types';

export default function App() {
  const [showDashboard, setShowDashboard] = useState<boolean>(() => {
    return typeof window !== 'undefined' && window.location.hash.startsWith('#/dashboard');
  });
  const [showLogin, setShowLogin] = useState<boolean>(() => {
    return typeof window !== 'undefined' && window.location.hash.startsWith('#/login');
  });
  const [activeView, setActiveView] = useState<WorkspaceView>('monitor');
  const [studioSection, setStudioSection] = useState<StudioSection>('frame');

  useEffect(() => {
    const onHash = () => {
      setShowDashboard(window.location.hash.startsWith('#/dashboard'));
      setShowLogin(window.location.hash.startsWith('#/login'));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const handleOpenLogin = useCallback(() => {
    setShowLogin(true);
    setShowDashboard(false);
    if (window.location.hash !== '#/login') {
      window.location.hash = '#/login';
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleBackFromLogin = useCallback(() => {
    setShowLogin(false);
    setShowDashboard(false);
    window.location.hash = '#/';
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleSignOut = useCallback(async () => {
    setToast('Signing out securely…');
    await new Promise<void>((r) => window.setTimeout(r, 450));
    try {
      await fetch('/api/opus/auth/signout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Clear local session state cleanly regardless
    }
    setIsSignedIn(false);
    setIsUnlimitedUser(false);
    setAccountSummary('5 CR · 1 EXP');
    setIsFreeTier(true);
    setClips([]);
    setStreamers([]);
    setPosts([]);
    setShowLogin(false);
    setShowDashboard(false);
    window.location.hash = '#/';
    window.scrollTo({ top: 0, behavior: 'auto' });
    setToast('Logged out cleanly.');
  }, []);

  const [authChecked, setAuthChecked] = useState(false);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isUnlimitedUser, setIsUnlimitedUser] = useState(false);
  const [isFreeTier, setIsFreeTier] = useState(true);
  const pendingDestinationRef = useRef<{ view: WorkspaceView; prefillUrl?: string } | null>(null);

  const openDashboardDirect = useCallback((initialView: WorkspaceView = 'monitor', prefillUrl?: string) => {
    const cleanUrl = (prefillUrl || '').trim();
    if (cleanUrl) {
      const created = createStreamerFromUrl(cleanUrl);
      setStreamers((prev) => [created, ...prev]);
      setActiveStreamerId(created.id);
      setQuickIngestUrl(cleanUrl);
    }
    setActiveView(cleanUrl ? 'monitor' : initialView);
    setShowLogin(false);
    setShowDashboard(true);
    if (window.location.hash !== '#/dashboard') {
      window.location.hash = '#/dashboard';
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleEnterDashboard = useCallback(
    (initialView: WorkspaceView = 'monitor', prefillUrl?: string) => {
      if (!isSignedIn) {
        pendingDestinationRef.current = { view: initialView, prefillUrl };
        handleOpenLogin();
        return;
      }
      openDashboardDirect(initialView, prefillUrl);
    },
    [handleOpenLogin, isSignedIn, openDashboardDirect]
  );
  const [filters, setFilters] = useState<SidebarFilterState>({
    tier: 'all',
    platform: 'all',
    signalTag: 'all',
    queuePreset: 'all',
    verdictFilter: 'all',
    durationFilter: 'all',
  });

  // Persistent zero-cost browser state (localStorage + IndexedDB blobs)
  const [streamers, setStreamers] = useState<Streamer[]>(() => storage.loadStreamers());
  const [activeStreamerId, setActiveStreamerId] = useState<string>(
    () => storage.loadStreamers()[0]?.id ?? ''
  );
  const [clips, setClips] = useState<ClipRecord[]>(() => storage.loadClipsMeta());
  const [selectedClipId, setSelectedClipId] = useState<string>(
    () => storage.loadClipsMeta()[0]?.id ?? ''
  );
  const [templates, setTemplates] = useState<BrandTemplate[]>(() => storage.loadTemplates());
  const [config, setConfig] = useState<DetectorConfig>(() => storage.loadConfig());
  const [weights, setWeights] = useState<ModelWeights>(() => storage.loadWeights());
  const [models, setModels] = useState<ModelVersion[]>(() => storage.loadModels());
  const [posts, setPosts] = useState<ScheduledPost[]>(() => storage.loadPosts());
  const [workPackages, setWorkPackages] = useState<Phase0WorkPackage[]>(() =>
    storage.loadWorkPackages()
  );

  // Sync persisted account & plan summary + Remember Me auto-redirect on boot
  const syncPlanBadge = useCallback(() => {
    fetch('/api/opus/runtime-status', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((json: {
        ok?: boolean;
        auth?: { signedIn?: boolean; rememberMe?: boolean };
        plan?: { isUnlimited?: boolean; tier?: string; remainingCredits?: number };
      }) => {
        if (json.ok) {
          const signedIn = Boolean(json.auth?.signedIn);
          const rememberMe = Boolean(json.auth?.rememberMe);
          const unlimited = Boolean(json.plan?.isUnlimited || json.plan?.tier === 'unlimited');
          setIsSignedIn(signedIn);
          setIsUnlimitedUser(unlimited);
          setIsFreeTier(!unlimited && (json.plan?.tier === 'free' || !json.plan?.tier));
          setAuthChecked(true);

          if (json.plan) {
            const label = unlimited
              ? 'UNLIMITED ∞'
              : json.plan.tier === 'free' || !json.plan.tier
                ? `${json.plan.remainingCredits ?? 5} CR · 1 EXP`
                : `${json.plan.remainingCredits ?? 0} CR · PRO`;
            setAccountSummary(label);
          }

          // Remember-Me direct redirect from Landing Page -> Dashboard
          const hash = window.location.hash;
          if (signedIn && rememberMe && (!hash || hash === '#/' || hash === '#')) {
            setShowLogin(false);
            setShowDashboard(true);
            window.location.hash = '#/dashboard';
            setToast(unlimited ? 'Welcome back! Opening unlimited studio…' : 'Welcome back! Opening dashboard…');
          }
        } else {
          setAuthChecked(true);
        }
      })
      .catch(() => {
        setAuthChecked(true);
      });
  }, []);

  useEffect(() => {
    syncPlanBadge();
    const handler = () => syncPlanBadge();
    window.addEventListener('kiwa:quota-changed', handler);
    return () => window.removeEventListener('kiwa:quota-changed', handler);
  }, [syncPlanBadge]);

  // UI overlays & notifications
  const [showAddStreamer, setShowAddStreamer] = useState(false);
  const [accountSummary, setAccountSummary] = useState('10 CR · 1 EXP');
  const [quickIngestUrl, setQuickIngestUrl] = useState('');
  const [engineConfigStreamer, setEngineConfigStreamer] = useState<Streamer | null>(null);
  const [isRecordingLive, setIsRecordingLive] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Persist changes to localStorage only while authenticated
  useEffect(() => { if (isSignedIn) storage.saveStreamers(streamers); }, [isSignedIn, streamers]);
  useEffect(() => { if (isSignedIn) storage.saveClipsMeta(clips); }, [isSignedIn, clips]);
  useEffect(() => storage.saveTemplates(templates), [templates]);
  useEffect(() => storage.saveConfig(config), [config]);
  useEffect(() => storage.saveWeights(weights), [weights]);
  useEffect(() => storage.saveModels(models), [models]);
  useEffect(() => { if (isSignedIn) storage.savePosts(posts); }, [isSignedIn, posts]);
  useEffect(() => storage.saveWorkPackages(workPackages), [workPackages]);

  // Scoped SQLite sync + seamless transfer of pre-auth local clips to Creator on Creator sign-in
  const sqlHydratedRef = useRef(false);
  useEffect(() => {
    if (!authChecked) return;
    let cancelled = false;
    sqlHydratedRef.current = false;

    // Protect pre-auth localStorage clips for one-time Creator transfer, while keeping unauthenticated views clean
    if (!isSignedIn) {
      try {
        if (!localStorage.getItem('kiwa_creator_migrated') && !localStorage.getItem('kiwa_pending_creator_transfer')) {
          const legacyClips = storage.loadClipsMeta();
          const legacyStreamers = storage.loadStreamers();
          const legacyPosts = storage.loadPosts();
          if (legacyClips.length > 0 || legacyStreamers.length > 0 || legacyPosts.length > 0) {
            localStorage.setItem(
              'kiwa_pending_creator_transfer',
              JSON.stringify({ clips: legacyClips, streamers: legacyStreamers, posts: legacyPosts })
            );
          }
        }
      } catch {}
      setClips([]);
      setStreamers([]);
      setPosts([]);
      sqlHydratedRef.current = false;
      return () => {
        cancelled = true;
      };
    }

    fetch('/api/db/state', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((json: {
        ok?: boolean;
        state?: {
          streamers?: Streamer[];
          clips?: ClipRecord[];
          templates?: BrandTemplate[];
          posts?: ScheduledPost[];
          config?: DetectorConfig;
          weights?: ModelWeights;
          models?: ModelVersion[];
          workPackages?: Phase0WorkPackage[];
        };
      }) => {
        if (cancelled || !json.ok || !json.state) {
          sqlHydratedRef.current = true;
          return;
        }
        const db = json.state;
        const deletedClips = storage.getDeletedClipIds();
        const deletedStreamers = storage.getDeletedStreamerIds();

        const mergeById = <T extends { id: string }>(localArr: T[], dbArr?: T[], deleted?: Set<string>): T[] => {
          const map = new Map<string, T>();
          for (const item of dbArr || []) {
            if (!deleted?.has(item.id)) map.set(item.id, item);
          }
          for (const item of localArr) {
            if (!deleted?.has(item.id) && !map.has(item.id)) map.set(item.id, item);
          }
          return Array.from(map.values());
        };

        let pendingClips: ClipRecord[] = [];
        let pendingStreamers: Streamer[] = [];
        let pendingPosts: ScheduledPost[] = [];

        if (isUnlimitedUser) {
          try {
            const rawPending = localStorage.getItem('kiwa_pending_creator_transfer');
            if (rawPending) {
              const parsed = JSON.parse(rawPending) as {
                clips?: ClipRecord[];
                streamers?: Streamer[];
                posts?: ScheduledPost[];
              };
              pendingClips = parsed.clips || [];
              pendingStreamers = parsed.streamers || [];
              pendingPosts = parsed.posts || [];
              localStorage.setItem('kiwa_creator_migrated', '1');
              localStorage.removeItem('kiwa_pending_creator_transfer');
            }
          } catch {}
        }

        const nextClips = isUnlimitedUser
          ? mergeById(pendingClips, db.clips, deletedClips)
          : (db.clips || []).filter((c) => !deletedClips.has(c.id));
        const nextStreamers = isUnlimitedUser
          ? mergeById(pendingStreamers, db.streamers, deletedStreamers)
          : (db.streamers || []).filter((s) => !deletedStreamers.has(s.id));
        const nextPosts = isUnlimitedUser ? mergeById(pendingPosts, db.posts) : (db.posts || []);

        setClips(nextClips);
        setStreamers(nextStreamers);
        setActiveStreamerId(nextStreamers[0]?.id ?? '');
        setSelectedClipId(nextClips[0]?.id ?? '');
        setPosts(nextPosts);
        if (db.templates && db.templates.length > 0) {
          setTemplates((prev) => mergeById(prev, db.templates));
        }

        if (isUnlimitedUser && (pendingClips.length > 0 || pendingStreamers.length > 0)) {
          fetch('/api/db/state', {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              streamers: nextStreamers,
              clips: nextClips,
              templates,
              posts: nextPosts,
              config,
              weights,
              models,
              workPackages,
            }),
          }).catch(() => {});
        }
        sqlHydratedRef.current = true;
      })
      .catch(() => {
        sqlHydratedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked, isSignedIn, isUnlimitedUser]);

  useEffect(() => {
    if (!sqlHydratedRef.current || !isSignedIn) return;
    const t = window.setTimeout(() => {
      fetch('/api/db/state', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          streamers,
          clips,
          templates,
          posts,
          config,
          weights,
          models,
          workPackages,
        }),
      }).catch(() => {});
    }, 300);
    return () => window.clearTimeout(t);
  }, [isSignedIn, streamers, clips, templates, posts, config, weights, models, workPackages]);

  const championModel = useMemo(
    () => models.find((m) => m.isChampion) ?? models[0],
    [models]
  );

  const sidebarCounts = useMemo(
    () => ({
      allChannels: streamers.length,
      hot: streamers.filter((s) => s.tier === 'hot' || s.tier === 'verifying').length,
      warm: streamers.filter((s) => s.tier === 'warm').length,
      cold: streamers.filter((s) => s.tier === 'cold').length,
      twitch: streamers.filter((s) => s.platform === 'twitch').length,
      kick: streamers.filter((s) => s.platform === 'kick').length,
      youtube: streamers.filter((s) => s.platform === 'youtube').length,
      facebook: streamers.filter((s) => s.platform === 'facebook').length,
      clipsTotal: clips.length,
      clipsUncertain: clips.filter((c) => c.uncertaintyScore >= 0.45 && c.label === 'unreviewed')
        .length,
      clipsGood: clips.filter((c) => c.label === 'good').length,
      clipsExpiring: clips.filter((c) => c.expiresAt !== null).length,
      templates: templates.length,
      posts: posts.length,
    }),
    [streamers, clips, templates.length, posts.length]
  );

  const handleChangeFilters = useCallback(
    (next: Partial<SidebarFilterState>, jumpView?: WorkspaceView) => {
      setFilters((prev) => ({ ...prev, ...next }));
      if (jumpView) setActiveView(jumpView);
    },
    []
  );

  const handleAddStreamer = useCallback(
    (streamer: Streamer) => {
      setStreamers((prev) => [streamer, ...prev]);
      setActiveStreamerId(streamer.id);
      setShowAddStreamer(false);
      setQuickIngestUrl('');
      setActiveView('monitor');
      setEngineConfigStreamer(streamer);
      notify(`Loaded ${streamer.name} (${streamer.platform.toUpperCase()}) live in Kiwa.`);
    },
    [notify]
  );

  const handleDeleteStreamer = useCallback(
    (id: string) => {
      storage.deleteStreamer(id);
      setStreamers((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (activeStreamerId === id) {
          setActiveStreamerId(next[0]?.id ?? '');
        }
        return next;
      });
      notify('Permanently removed stream channel.');
    },
    [activeStreamerId, notify]
  );

  const handleUpdateStreamer = useCallback((id: string, patch: Partial<Streamer>) => {
    setStreamers((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const handleClipCaptured = useCallback((clip: ClipRecord) => {
    setClips((prev) => {
      const existingIdx = prev.findIndex(
        (c) =>
          c.id === clip.id ||
          (clip.eventId && c.eventId === clip.eventId) ||
          (c.streamerId === clip.streamerId &&
            c.creditAttribution === clip.creditAttribution &&
            Math.abs(c.durationSec - clip.durationSec) <= 2)
      );
      if (existingIdx !== -1) {
        const existing = prev[existingIdx];
        // Avoid duplicates: upgrade in place only if the incoming clip brings a cut local MP4
        if (
          (clip.videoUrl?.startsWith('/clips/') && !existing.videoUrl?.startsWith('/clips/')) ||
          (clip.captions.length > existing.captions.length)
        ) {
          const updated = [...prev];
          updated[existingIdx] = { ...existing, ...clip, id: existing.id };
          return updated;
        }
        return prev;
      }
      return [clip, ...prev];
    });
    setSelectedClipId((cur) => cur || clip.id);
  }, []);

  const handleLoadSampleReel = useCallback(
    (publicUrl: string, durationSec: number) => {
      const sampleDur = durationSec > 10 ? durationSec : 59.99;
      const sampleClip = buildClipRecordFromMoment({
        id: 'clip_kiwa_sample_reel',
        videoUrl: publicUrl,
        aspectMode: '16:9',
        session: {
          id: 'str_sample_rajshamani',
          streamerName: 'Raj Shamani',
          platform: 'youtube',
          url: 'https://youtube.com/watch?v=kiwa_sample_rajshamani',
          width: 1920,
          height: 1080,
          fps: 30,
        },
        moment: {
          title: 'Raj Shamani — Featured Sample Reel',
          startSec: 0,
          endSec: sampleDur,
          durationSec: sampleDur,
          audioEnergy: 0.9,
          motionDelta: 0.78,
          chatVelocity: 0.86,
          transcriptExcitement: 0.92,
          viralScore99: 94,
          facecamRoi: { x: 0.12, y: 0.18, w: 0.32, h: 0.48 },
          cues: [],
          hookSummary: 'Featured Raj Shamani 1080p30 subtitled sample reel.',
          reasonTags: ['Sample Reel', 'Raj Shamani', '1080p30'],
        },
      });
      handleClipCaptured(sampleClip);
      setSelectedClipId(sampleClip.id);
      setActiveView('studio');
      notify('Loaded Raj Shamani Sample Reel into Clip Studio!');
    },
    [handleClipCaptured, notify]
  );

  // Sync clips periodically into local SQLite archive when server available
  useEffect(() => {
    if (clips.length === 0) return;
    fetch('/api/opus/db/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clips: clips.slice(0, 60) }),
    }).catch(() => {});
  }, [clips]);

  const handleRateClip = useCallback(
    (clipId: string, verdict: ClipVerdict) => {
      setClips((prev) =>
        prev.map((c) => {
          if (c.id !== clipId) return c;
          const nextExpires = verdict === 'good' ? null : c.expiresAt ?? Date.now() + 48 * 3600 * 1000;
          return { ...c, label: verdict, expiresAt: nextExpires };
        })
      );
      if (verdict === 'good') {
        notify('Marked Viral Good — retained permanently & added to positive ML training set.');
      } else if (verdict === 'bad') {
        notify('Marked Not Viral Bad — logged as hard negative for baseline retraining.');
      }
    },
    [notify]
  );

  const handleToggleBookmark = useCallback((clipId: string) => {
    setClips((prev) =>
      prev.map((c) => (c.id === clipId ? { ...c, isBookmarked: !c.isBookmarked } : c))
    );
  }, []);

  const handleUpdateClipMetrics = useCallback(
    (clipId: string, views: number, likes: number, shares: number) => {
      setClips((prev) =>
        prev.map((c) =>
          c.id === clipId ? { ...c, postPublishMetrics: { views, likes, shares } } : c
        )
      );
      notify('Saved post-publish engagement metrics into training vector.');
    },
    [notify]
  );

  const [trashedClips, setTrashedClips] = useState<ClipRecord[]>([]);

  const handleDeleteClip = useCallback(
    (clipId: string) => {
      const target = clips.find((c) => c.id === clipId);
      if (target) {
        setTrashedClips((prev) => [target, ...prev.filter((x) => x.id !== clipId)].slice(0, 20));
        if (target.videoUrl && (target.videoUrl.startsWith('/clips/') || target.videoUrl.startsWith('/generated-clips/'))) {
          void fetch('/api/opus/trash-clip', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoUrl: target.videoUrl }),
          }).catch(() => {});
        }
      }
      setClips((prev) => {
        const next = prev.filter((c) => c.id !== clipId);
        if (selectedClipId === clipId) {
          setSelectedClipId(next[0]?.id ?? '');
        }
        return next;
      });
      notify('Moved clip to Trash (Undo available in Review Clips).');
    },
    [clips, selectedClipId, notify]
  );

  const handleRestoreLastTrash = useCallback(() => {
    setTrashedClips((prev) => {
      if (prev.length === 0) return prev;
      const [restored, ...rest] = prev;
      setClips((cur) => (cur.some((c) => c.id === restored.id) ? cur : [restored, ...cur]));
      setSelectedClipId(restored.id);
      notify(`Restored "${restored.title}" from Trash.`);
      return rest;
    });
  }, [notify]);

  const handleUpdateClip = useCallback((id: string, patch: Partial<ClipRecord>) => {
    setClips((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  // In-browser zero-API chronological time-split L2 logistic model recalibration
  const handleTrainBaseline = useCallback(() => {
    const res = trainLocalLogisticModel(clips, weights);
    setWeights(res.weights);

    // Re-score all clips live with the updated weights
    setClips((prev) =>
      prev.map((c) => {
        const s = scoreSignalVector(c.featureVector, res.weights);
        return {
          ...c,
          viralityProb: s.prob,
          viralityScore99: s.viralityScore99,
          uncertaintyScore: s.uncertaintyScore,
          pillarScores: s.pillarScores,
          groupScores: s.groupScores,
          topTriggerReasons: s.topTriggerReasons,
        };
      })
    );

    const nextVersion = `v0.${models.length + 1}-logistic-local`;
    setModels((prev) => [
      ...prev.map((m) => ({ ...m, isChampion: false })),
      {
        tenant_id: TENANT_ID,
        version: nextVersion,
        family: 'logistic_baseline',
        trainedAt: Date.now(),
        labelCount: res.labeledCount,
        prAuc: res.prAuc,
        precisionAtK: res.precisionAtK,
        operatorApprovalRate: res.approvalRate,
        isChampion: true,
        notes: `Retrained in-browser on ${res.labeledCount} labeled clips (time-split PR-AUC ${res.prAuc.toFixed(2)}, Prec@K ${res.precisionAtK.toFixed(2)}).`,
      },
    ]);

    notify(
      `Promoted ${nextVersion} (PR-AUC ${res.prAuc.toFixed(2)} · Prec@K ${res.precisionAtK.toFixed(2)}) & re-ranked queue.`
    );
  }, [clips, weights, models.length, notify]);

  const handlePurgeExpiredClips = useCallback(() => {
    const toRemove = clips.filter((c) => c.label === 'bad' || (c.expiresAt !== null && c.expiresAt < Date.now()));
    if (toRemove.length === 0) {
      notify('No expired or Bad-labeled blobs to purge right now.');
      return;
    }
    toRemove.forEach((c) => deleteClipBlob(c.id));
    setClips((prev) => prev.filter((c) => !toRemove.some((r) => r.id === c.id)));
    notify(`Purged ${toRemove.length} expired/rejected clip(s) to reclaim local storage.`);
  }, [clips, notify]);

  const handleOpenStudio = useCallback((clipId: string) => {
    setSelectedClipId(clipId);
    setActiveView('studio');
  }, []);

  const toastNode = toast ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[110] max-w-md rounded-2xl border border-[var(--line-mid)] bg-[var(--surface)] text-[var(--ink)] shadow-[0_18px_40px_-14px_rgba(0,0,0,0.65)] px-4 py-3 text-xs font-medium flex items-center justify-between gap-3"
    >
      <span className="inline-flex items-center gap-2">
        <span className="w-2 h-2 rounded-full bg-[#ff4f18] shrink-0 animate-pulse" />
        <span>{toast}</span>
      </span>
      <button
        type="button"
        onClick={() => setToast(null)}
        className="text-[11px] font-semibold text-[#ff4f18] hover:underline cursor-pointer shrink-0"
      >
        Dismiss
      </button>
    </div>
  ) : null;

  if (showLogin) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#141517]" />}>
        <AuthLoginPage
          onBack={handleBackFromLogin}
          onSuccessRedirect={(unlockedUnlimited) => {
            setIsSignedIn(true);
            setIsUnlimitedUser(unlockedUnlimited);
            syncPlanBadge();
            const pending = pendingDestinationRef.current;
            pendingDestinationRef.current = null;
            openDashboardDirect(pending?.view || 'monitor', pending?.prefillUrl);
            notify(
              unlockedUnlimited
                ? 'Welcome! Unlimited dashboard ready.'
                : 'Signed in! Studio ready.'
            );
          }}
          onNotify={notify}
        />
        {toastNode}
      </Suspense>
    );
  }

  if (!showDashboard) {
    return (
      <>
        <LandingPage onEnterDashboard={handleEnterDashboard} />
        {toastNode}
      </>
    );
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#141517]" />}>
    <PortalShell
      activeView={activeView}
      onSelectView={setActiveView}
      onOpenAddStreamer={() => {
        setQuickIngestUrl('');
        setShowAddStreamer(true);
      }}
      filters={filters}
      onChangeFilters={handleChangeFilters}
      counts={sidebarCounts}
      isRecordingLive={isRecordingLive}
      studioSection={studioSection}
      onSelectStudioSection={setStudioSection}
      accountSummary={accountSummary}
      isSignedIn={isSignedIn}
      onOpenLogin={handleOpenLogin}
      onSignOut={handleSignOut}
    >
      <div style={{ display: activeView === 'monitor' ? 'block' : 'none' }}>
        <LiveMonitorView
          streamers={streamers}
          activeStreamerId={activeStreamerId}
          onSelectStreamer={setActiveStreamerId}
          onAddStreamer={handleAddStreamer}
          onDeleteStreamer={handleDeleteStreamer}
          onUpdateStreamer={handleUpdateStreamer}
          templates={templates}
          config={config}
          onUpdateConfig={(patch) => setConfig((c) => ({ ...c, ...patch }))}
          weights={weights}
          tierFilter={filters.tier}
          platformFilter={filters.platform}
          searchQuery=""
          onChangeQuickFilter={(tier, platform) =>
            setFilters((prev) => ({ ...prev, tier, platform }))
          }
          onClipCaptured={handleClipCaptured}
          onOpenClipInStudio={handleOpenStudio}
          onRecordingStateChange={setIsRecordingLive}
          onNavigateView={setActiveView}
          onNotify={notify}
          isSignedIn={isSignedIn}
          onRequireAuth={handleOpenLogin}
          engineConfigStreamer={engineConfigStreamer}
          onClearEngineConfigStreamer={() => setEngineConfigStreamer(null)}
        />
      </div>

      {activeView === 'queue' && (
        <ReviewQueueView
          clips={clips}
          platformFilter={filters.platform}
          signalTagFilter={filters.signalTag}
          queuePreset={filters.queuePreset}
          verdictFilter={filters.verdictFilter || 'all'}
          durationFilter={filters.durationFilter || 'all'}
          searchQuery=""
          championModel={championModel}
          onRateClip={handleRateClip}
          onToggleBookmark={handleToggleBookmark}
          onUpdateMetrics={handleUpdateClipMetrics}
          onUpdateClip={handleUpdateClip}
          onDeleteClip={handleDeleteClip}
          trashedCount={trashedClips.length}
          onRestoreLastTrash={handleRestoreLastTrash}
          onOpenStudio={handleOpenStudio}
          onOpenPricing={() => setActiveView('plan')}
          onTrainBaseline={handleTrainBaseline}
          onResetFilters={() =>
            setFilters({
              tier: 'all',
              platform: 'all',
              signalTag: 'all',
              queuePreset: 'all',
              verdictFilter: 'all',
              durationFilter: 'all',
            })
          }
          onNotify={notify}
        />
      )}

      {activeView === 'studio' && (
        <ClipStudioView
          activeSection={studioSection}
          onChangeSection={setStudioSection}
          clips={clips}
          selectedClipId={selectedClipId}
          onSelectClip={setSelectedClipId}
          onUpdateClip={handleUpdateClip}
          templates={templates}
          onSaveTemplate={(tpl) => setTemplates((prev) => [tpl, ...prev])}
          onDeleteTemplate={(id) =>
            setTemplates((prev) => (prev.length > 1 ? prev.filter((t) => t.id !== id) : prev))
          }
          onStagePost={(post) => {
            setPosts((prev) => [post, ...prev]);
            setActiveView('posts');
          }}
          onOpenPricing={() => setActiveView('plan')}
          isSignedIn={isSignedIn}
          isFreeTier={isFreeTier}
          onRequireAuth={handleOpenLogin}
          onNotify={notify}
        />
      )}

      {activeView === 'posts' && (
        <PostQueueView
          posts={posts}
          clips={clips}
          onUpdatePost={(id, patch) =>
            setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
          }
          onDeletePost={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
          onSyncMetricsToClip={handleUpdateClipMetrics}
          onOpenStudio={handleOpenStudio}
          onNotify={notify}
        />
      )}

      {activeView === 'plan' && (
        <PlanAuthModal
          embedded
          onLoadSampleReel={handleLoadSampleReel}
          onStatusChanged={(label) => {
            setAccountSummary(label);
            syncPlanBadge();
          }}
          onOpenLogin={handleOpenLogin}
          onRedirectDashboard={() => {
            syncPlanBadge();
            handleEnterDashboard('monitor');
          }}
          onSignOutRedirect={() => {
            setIsSignedIn(false);
            setIsUnlimitedUser(false);
            setAccountSummary('10 CR · 1 EXP');
            setClips([]);
            setStreamers([]);
            setPosts([]);
            setShowLogin(false);
            setShowDashboard(false);
            window.location.hash = '#/';
            window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onNotify={notify}
        />
      )}

      {activeView === 'ops' && <OpsRndView />}

      {activeView === 'guide' && <HowItWorksView onSelectView={setActiveView} />}

      {showAddStreamer && (
        <AddStreamerModal
          initialUrl={quickIngestUrl}
          onClose={() => setShowAddStreamer(false)}
          onAdd={handleAddStreamer}
        />
      )}

      {toastNode}
    </PortalShell>
    </Suspense>
  );
}
