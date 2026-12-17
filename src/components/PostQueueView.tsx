import React, { useState } from 'react';
import { CalendarClock, Check, Clock, Copy, ExternalLink, Loader2, Send, Sparkles, Trash2, TrendingUp } from 'lucide-react';
import { getUpcomingPeakSlots, PEAK_REGIONS, type PeakRegionId } from '../lib/peakClock';
import type { ClipRecord, ScheduledPost } from '../types';

interface ReachPlaybookResponse {
  clipId?: string;
  detectedNiche: string;
  detectedLanguage: string;
  heardTranscript: string;
  sourcesUsed: string[];
  topPerformersToday: Array<{
    title: string;
    views: number;
    channel: string;
    durationSec?: number;
    resolution?: string;
    source: string;
  }>;
  winningHookPattern: string;
  recommendedTitle: string;
  recommendedCaption: string;
  recommendedHashtags: string[];
  recommendedAspect: string;
  recommendedCaptionStyle: string;
  targetExportSpec: string;
  idealDurationRangeSec: [number, number];
  bestUploadWindow: string;
  uploadPlaybookSteps: string[];
}

interface PostQueueViewProps {
  posts: ScheduledPost[];
  clips?: ClipRecord[];
  onUpdatePost: (id: string, patch: Partial<ScheduledPost>) => void;
  onDeletePost: (id: string) => void;
  onSyncMetricsToClip: (clipId: string, views: number, likes: number, shares: number) => void;
  onOpenStudio: (clipId: string) => void;
  onNotify: (msg: string) => void;
}

export const PostQueueView: React.FC<PostQueueViewProps> = ({
  posts,
  clips = [],
  onUpdatePost,
  onDeletePost,
  onSyncMetricsToClip,
  onOpenStudio,
  onNotify,
}) => {
  const [regionId, setRegionId] = useState<PeakRegionId>('ist');
  const [playbooksByPost, setPlaybooksByPost] = useState<Record<string, ReachPlaybookResponse>>({});
  const [loadingPostId, setLoadingPostId] = useState<string | null>(null);
  const peakSlots = getUpcomingPeakSlots(regionId);

  const runReachPlaybook = async (post: ScheduledPost) => {
    setLoadingPostId(post.id);
    try {
      const linkedClip = clips.find((c) => c.id === post.clipId);
      const transcriptText =
        linkedClip?.captions
          ?.filter((c) => !c.muted)
          .map((c) => c.text)
          .join(' ')
          .trim() || post.captionCopy;

      const resp = await fetch('/api/opus/reach-playbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clipId: post.clipId,
          clipTitle: post.clipTitle,
          streamerName: post.streamerName,
          transcriptText,
          videoUrl: linkedClip?.videoUrl,
          durationSec: linkedClip?.durationSec,
          regionId,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; playbook?: ReachPlaybookResponse; error?: string };
      if (!json.ok || !json.playbook) {
        onNotify(json.error || 'Could not generate Today Reach Playbook.');
        return;
      }
      setPlaybooksByPost((prev) => ({ ...prev, [post.id]: json.playbook! }));
      onNotify(`Analyzed ${json.playbook.detectedNiche} trends & built Today's Reach Playbook!`);
    } catch {
      onNotify('Daily Reach Playbook network error — make sure local Kiwa server is running.');
    } finally {
      setLoadingPostId(null);
    }
  };

  const copyCaptionWithCredit = (post: ScheduledPost) => {
    const full = `${post.captionCopy}\n\n${post.creditLine}`;
    navigator.clipboard?.writeText(full).catch(() => {});
    onNotify('Copied post caption + streamer credit attribution to clipboard.');
  };

  const applyPeakSlotToAllStaged = (slotIso: string, displayLabel: string) => {
    const staged = posts.filter((p) => p.status === 'staged');
    if (staged.length === 0) {
      onNotify('No staged posts waiting — add a clip from Clip Studio first.');
      return;
    }
    staged.forEach((p, idx) => {
      const slot = peakSlots[idx % peakSlots.length] || { scheduledIsoLocal: slotIso, displayTime: displayLabel };
      onUpdatePost(p.id, { scheduledFor: idx === 0 ? slotIso : slot.scheduledIsoLocal });
    });
    onNotify(`Aligned ${staged.length} staged post(s) to Peak Asia/India scroll windows starting ${displayLabel}!`);
  };

  const dispatchDueStaged = () => {
    const staged = posts.filter((p) => p.status === 'staged');
    if (staged.length === 0) {
      onNotify('All staged posts are already exported or posted.');
      return;
    }
    staged.forEach((p) => onUpdatePost(p.id, { status: 'posted' }));
    onNotify(`Marked ${staged.length} staged post(s) dispatched to Instagram / Shorts / Reels queue!`);
  };

  return (
    <div className="space-y-6 max-w-[1320px]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono-tabular text-xs font-black tracking-[0.09em] uppercase">
          {posts.length} QUEUED SHORTS &amp; REELS
        </span>
        <span className="flex-1 h-[1px] bg-[var(--line-soft)]" />
      </div>

      {/* Peak Asia & India Scheduling Clock */}
      <div className="kiwa-panel bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Clock className="w-4 h-4 text-[var(--ink)]" />
            <span className="font-mono-tabular text-xs font-black uppercase">
              Peak Asia &amp; India Clock
            </span>
            <div className="flex gap-1">
              {PEAK_REGIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRegionId(r.id)}
                  className={`px-2 py-0.5 text-[10.5px] font-mono-tabular font-bold border border-[var(--ink)] cursor-pointer ${
                    regionId === r.id ? 'bg-[var(--yellow)] text-[var(--ink)]' : 'bg-[var(--paper)] text-[var(--muted)]'
                  }`}
                >
                  {r.shortLabel}
                </button>
              ))}
            </div>
          </div>
          {posts.some((p) => p.status === 'staged') && (
            <button
              type="button"
              onClick={dispatchDueStaged}
              className="kiwa-btn kiwa-btn-green px-3 py-1.5 text-[11px] font-black"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Dispatch All Staged</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {peakSlots.map((slot) => (
            <button
              key={slot.id}
              type="button"
              onClick={() => applyPeakSlotToAllStaged(slot.scheduledIsoLocal, slot.displayTime)}
              className="flex items-center justify-between gap-2 p-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] text-left transition-colors cursor-pointer"
            >
              <div>
                <div className="font-mono-tabular text-[11px] font-black uppercase">
                  {slot.displayTime}
                </div>
                <div className="text-[11px] font-semibold text-[var(--muted)]">
                  {slot.label}
                </div>
              </div>
              <span className="px-2 py-0.5 bg-white border border-[var(--ink)] font-mono-tabular text-[10px] font-bold shrink-0">
                {slot.countdownText}
              </span>
            </button>
          ))}
        </div>
      </div>

      {posts.length === 0 ? (
        <div className="kiwa-panel bg-white p-8 text-center space-y-2">
          <CalendarClock className="w-8 h-8 mx-auto text-[var(--muted)]" />
          <h2 className="font-display text-lg">No Shorts Staged Yet</h2>
          <p className="text-sm text-[var(--muted)]">
            Open any clip in Clip Studio and click <strong>Stage to Post Queue</strong> to schedule daily Shorts, Reels, or X posts.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {posts.map((post) => (
            <article key={post.id} className="kiwa-card bg-white overflow-hidden flex flex-col">
              <div className="flex gap-4 p-4 border-b-2 border-[var(--ink)]">
                {post.thumbnailUrl ? (
                  <img
                    src={post.thumbnailUrl}
                    alt={post.clipTitle}
                    referrerPolicy="no-referrer"
                    className="w-28 h-20 object-cover border-2 border-[var(--ink)] shrink-0 bg-[#0f0f14]"
                  />
                ) : (
                  <div className="w-28 h-20 border-2 border-[var(--ink)] shrink-0 bg-[#0f0f14] text-white font-mono-tabular text-[10px] font-bold flex items-center justify-center uppercase">
                    {post.platformSource}
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[10.5px] font-bold uppercase text-[var(--muted)]">
                      {post.platformSource} · {post.streamerName} · {post.scheduledFor.replace('T', ' ')}
                    </span>
                    <span
                      className={`font-mono-tabular text-[10px] font-extrabold uppercase px-2 py-0.5 border border-[var(--ink)] ${
                        post.status === 'posted'
                          ? 'bg-[var(--green)]'
                          : post.status === 'exported'
                            ? 'bg-[var(--blue)]'
                            : 'bg-[var(--yellow)]'
                      }`}
                    >
                      {post.status}
                    </span>
                  </div>
                  <h2 className="font-arcade font-extrabold text-[15px] leading-snug truncate">
                    {post.clipTitle}
                  </h2>
                  <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    Targets: {post.targets.map((t) => t.replace('_', ' ').toUpperCase()).join(' · ')}
                  </p>
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    {peakSlots.map((slot) => (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => {
                          onUpdatePost(post.id, { scheduledFor: slot.scheduledIsoLocal });
                          onNotify(`Scheduled "${post.clipTitle}" for ${slot.displayTime}!`);
                        }}
                        className={`px-1.5 py-0.5 text-[9.5px] font-mono-tabular font-bold border border-[var(--ink)] cursor-pointer ${
                          post.scheduledFor === slot.scheduledIsoLocal
                            ? 'bg-[var(--yellow)] text-[var(--ink)]'
                            : 'bg-[var(--paper)] text-[var(--muted)] hover:bg-white'
                        }`}
                      >
                        {slot.displayTime}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-4 space-y-3 flex-1">
                <div>
                  <label className="block font-mono-tabular text-[10px] font-bold uppercase text-[var(--muted)] mb-1">
                    Caption Copy &amp; Credit
                  </label>
                  <textarea
                    rows={2}
                    value={post.captionCopy}
                    onChange={(e) => onUpdatePost(post.id, { captionCopy: e.target.value })}
                    className="w-full border-2 border-[var(--ink)] bg-[var(--input)] p-2 text-xs font-semibold"
                  />
                  <p className="font-mono-tabular text-[11px] text-[var(--muted)] mt-1">
                    {post.creditLine}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono-tabular text-[11px]">
                  <label className="font-bold">
                    Views
                    <input
                      type="number"
                      value={post.metrics.views}
                      onChange={(e) => {
                        const views = Number(e.target.value) || 0;
                        const next = { ...post.metrics, views };
                        onUpdatePost(post.id, { metrics: next });
                        onSyncMetricsToClip(post.clipId, next.views, next.likes, next.shares);
                      }}
                      className="w-full border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 mt-0.5"
                    />
                  </label>
                  <label className="font-bold">
                    Likes
                    <input
                      type="number"
                      value={post.metrics.likes}
                      onChange={(e) => {
                        const likes = Number(e.target.value) || 0;
                        const next = { ...post.metrics, likes };
                        onUpdatePost(post.id, { metrics: next });
                        onSyncMetricsToClip(post.clipId, next.views, next.likes, next.shares);
                      }}
                      className="w-full border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 mt-0.5"
                    />
                  </label>
                  <label className="font-bold">
                    Shares
                    <input
                      type="number"
                      value={post.metrics.shares}
                      onChange={(e) => {
                        const shares = Number(e.target.value) || 0;
                        const next = { ...post.metrics, shares };
                        onUpdatePost(post.id, { metrics: next });
                        onSyncMetricsToClip(post.clipId, next.views, next.likes, next.shares);
                      }}
                      className="w-full border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 mt-0.5"
                    />
                  </label>
                </div>
              </div>

              {playbooksByPost[post.id] && (
                <div className="px-4 py-3 border-t-2 border-[var(--ink)] bg-[#fff9e2] space-y-2.5 text-xs">
                  {(() => {
                    const pb = playbooksByPost[post.id];
                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-black uppercase">
                            <Sparkles className="w-3.5 h-3.5 text-[#ff4f18]" />
                            Today&apos;s Reach Playbook · {pb.detectedNiche} ({pb.detectedLanguage.toUpperCase()})
                          </span>
                          <span className="font-mono-tabular text-[10px] font-bold px-2 py-0.5 border border-[var(--ink)] bg-white">
                            {pb.sourcesUsed.join(' + ')}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono-tabular text-[10.5px]">
                          <div className="p-2 border border-[var(--ink)] bg-white">
                            <div className="font-black uppercase text-[var(--muted)]">Best Upload Time</div>
                            <div className="font-bold">{pb.bestUploadWindow}</div>
                          </div>
                          <div className="p-2 border border-[var(--ink)] bg-white">
                            <div className="font-black uppercase text-[var(--muted)]">Recommended Export</div>
                            <div className="font-bold">
                              {pb.recommendedAspect} · {pb.recommendedCaptionStyle} · {pb.idealDurationRangeSec[0]}–{pb.idealDurationRangeSec[1]}s
                            </div>
                          </div>
                        </div>
                        <ul className="space-y-1 text-[11px] list-disc pl-4 font-medium">
                          {pb.uploadPlaybookSteps.map((st, idx) => (
                            <li key={idx}>{st}</li>
                          ))}
                        </ul>
                        {pb.topPerformersToday.length > 0 && (
                          <div className="p-2 border border-[var(--ink)] bg-white/80 space-y-1">
                            <div className="font-mono-tabular text-[10px] font-black uppercase text-[var(--muted)]">
                              Top Daily Reels / Shorts Analyzed ({pb.topPerformersToday.length})
                            </div>
                            {pb.topPerformersToday.slice(0, 2).map((top, ti) => (
                              <div key={ti} className="text-[11px] font-semibold truncate">
                                • {top.title} ({top.views.toLocaleString()} views · {top.resolution || '1080x1920'})
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              onUpdatePost(post.id, {
                                clipTitle: pb.recommendedTitle,
                                captionCopy: pb.recommendedCaption,
                              });
                              onNotify('Applied Playbook Title, Caption & Trending Hashtags to scheduled post!');
                            }}
                            className="kiwa-btn kiwa-btn-ink px-2.5 py-1 text-[11px]"
                          >
                            Apply Title + Caption + {pb.recommendedHashtags.length} Tags
                          </button>
                          <span className="font-mono-tabular text-[10px] text-[var(--muted)] truncate">
                            {pb.targetExportSpec}
                          </span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="px-4 py-3 border-t-2 border-[var(--ink)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyCaptionWithCredit(post)}
                    className="kiwa-btn kiwa-btn-white px-3 py-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Copy+Credit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => runReachPlaybook(post)}
                    disabled={loadingPostId === post.id}
                    className="kiwa-btn kiwa-btn-yellow px-3 py-1.5"
                  >
                    {loadingPostId === post.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <TrendingUp className="w-3.5 h-3.5" />
                    )}
                    <span>{loadingPostId === post.id ? 'Analyzing...' : "Today's Reach Playbook"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenStudio(post.clipId)}
                    className="kiwa-btn kiwa-btn-white px-3 py-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Studio</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePost(post.id, {
                        status:
                          post.status === 'staged'
                            ? 'exported'
                            : post.status === 'exported'
                              ? 'posted'
                              : 'staged',
                      })
                    }
                    className="kiwa-btn kiwa-btn-green px-3 py-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {post.status === 'staged'
                        ? 'Mark Exported'
                        : post.status === 'exported'
                          ? 'Mark Posted'
                          : 'Reset Staged'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePost(post.id)}
                    aria-label="Delete staged post"
                    className="w-8 h-8 border-2 border-[var(--ink)] bg-white hover:bg-[var(--red)] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
