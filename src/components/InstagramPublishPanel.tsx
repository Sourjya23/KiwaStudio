import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Instagram, Link2, RefreshCw, Send, ShieldCheck, Unlink } from 'lucide-react';
import type { ClipRecord } from '../types';

interface InstagramPublishPanelProps {
  clip: ClipRecord;
  coverPreviewUrl: string | null;
  onNotify: (msg: string) => void;
  onCoverGenerated?: (coverUrl: string) => void;
}

interface IgAccountState {
  connected: boolean;
  username?: string;
  igUserId?: string;
  publicBaseUrl?: string;
}

interface SimpleAccountState {
  connected: boolean;
  label?: string;
  id?: string;
}

export const InstagramPublishPanel: React.FC<InstagramPublishPanelProps> = ({
  clip,
  coverPreviewUrl,
  onNotify,
  onCoverGenerated,
}) => {
  const [account, setAccount] = useState<IgAccountState>({ connected: false });
  const [ytAccount, setYtAccount] = useState<SimpleAccountState>({ connected: false });
  const [fbAccount, setFbAccount] = useState<SimpleAccountState>({ connected: false });
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [igUserIdInput, setIgUserIdInput] = useState('');
  const [publicBaseInput, setPublicBaseInput] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const [postCaption, setPostCaption] = useState('');
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [activeCopyPlatform, setActiveCopyPlatform] = useState<'instagram' | 'youtube' | 'facebook'>('instagram');
  const [ytTitle, setYtTitle] = useState('');
  const [ytDescription, setYtDescription] = useState('');
  const [fbTitle, setFbTitle] = useState('');
  const [fbDescription, setFbDescription] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isGeneratingCopy, setIsGeneratingCopy] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{
    ok: boolean;
    dryRun?: boolean;
    statusMessage: string;
    renderedVideoUrl?: string;
    coverUrl?: string;
    permalink?: string;
  } | null>(null);

  useEffect(() => {
    fetch('/api/opus/instagram/status')
      .then((r) => r.json())
      .then((json: IgAccountState & { ok?: boolean }) => {
        if (json.ok) {
          setAccount({
            connected: Boolean(json.connected),
            username: json.username,
            igUserId: json.igUserId,
            publicBaseUrl: json.publicBaseUrl,
          });
        }
      })
      .catch(() => {});
    fetch('/api/opus/youtube/status')
      .then((r) => r.json())
      .then((json: { ok?: boolean; connected?: boolean; channelTitle?: string; channelId?: string }) => {
        if (json.ok) {
          setYtAccount({ connected: Boolean(json.connected), label: json.channelTitle, id: json.channelId });
        }
      })
      .catch(() => {});
    fetch('/api/opus/facebook/status')
      .then((r) => r.json())
      .then((json: { ok?: boolean; connected?: boolean; pageName?: string; pageId?: string }) => {
        if (json.ok) {
          setFbAccount({ connected: Boolean(json.connected), label: json.pageName, id: json.pageId });
        }
      })
      .catch(() => {});
  }, []);

  const handleGenerateCopy = async () => {
    setIsGeneratingCopy(true);
    try {
      const resp = await fetch('/api/opus/instagram/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: clip.title,
          captions: clip.captions,
          streamerName: clip.streamerName,
          hookSummary: clip.topTriggerReasons?.[0]?.label,
          creditAttribution: clip.creditAttribution,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        caption?: string;
        hashtags?: string[];
        platforms?: {
          instagram?: { caption: string; hashtags: string[] };
          youtubeShorts?: { title: string; description: string; hashtags: string[] };
          facebookReels?: { title: string; description: string; hashtags: string[] };
        };
      };
      if (resp.ok && json.ok && json.caption) {
        setPostCaption(json.caption);
        setHashtags(json.hashtags ?? []);
        if (json.platforms?.youtubeShorts) {
          setYtTitle(json.platforms.youtubeShorts.title);
          setYtDescription(json.platforms.youtubeShorts.description);
        }
        if (json.platforms?.facebookReels) {
          setFbTitle(json.platforms.facebookReels.title);
          setFbDescription(json.platforms.facebookReels.description);
        }
      }
    } finally {
      setIsGeneratingCopy(false);
    }
  };

  useEffect(() => {
    setPublishResult(null);
    void handleGenerateCopy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id]);

  const activeConnected =
    activeCopyPlatform === 'instagram'
      ? account.connected
      : activeCopyPlatform === 'youtube'
        ? ytAccount.connected
        : fbAccount.connected;
  const activeAccountLabel =
    activeCopyPlatform === 'instagram'
      ? account.username ? `@${account.username}` : ''
      : activeCopyPlatform === 'youtube'
        ? ytAccount.label || 'YouTube Channel'
        : fbAccount.label || 'Facebook Page';

  const handleConnect = async () => {
    if (!tokenInput.trim()) {
      onNotify(`Paste your ${activeCopyPlatform === 'youtube' ? 'YouTube OAuth' : 'Meta Graph API'} Access Token first.`);
      return;
    }
    setIsConnecting(true);
    try {
      const endpoint =
        activeCopyPlatform === 'instagram'
          ? '/api/opus/instagram/connect'
          : activeCopyPlatform === 'youtube'
            ? '/api/opus/youtube/connect'
            : '/api/opus/facebook/connect';
      const payload =
        activeCopyPlatform === 'instagram'
          ? {
              accessToken: tokenInput.trim(),
              igUserId: igUserIdInput.trim() || undefined,
              publicBaseUrl: publicBaseInput.trim() || undefined,
            }
          : activeCopyPlatform === 'youtube'
            ? { accessToken: tokenInput.trim() }
            : { accessToken: tokenInput.trim(), pageId: igUserIdInput.trim() || undefined };

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await resp.json().catch(() => ({}))) as IgAccountState & {
        ok?: boolean;
        channelTitle?: string;
        channelId?: string;
        pageName?: string;
        pageId?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        onNotify(json.error || `Could not link ${activeCopyPlatform} account.`);
        return;
      }
      if (activeCopyPlatform === 'instagram') {
        setAccount({
          connected: true,
          username: json.username,
          igUserId: json.igUserId,
          publicBaseUrl: json.publicBaseUrl,
        });
        onNotify(`Linked Instagram Business Account @${json.username}!`);
      } else if (activeCopyPlatform === 'youtube') {
        setYtAccount({ connected: true, label: json.channelTitle, id: json.channelId });
        onNotify(`Linked YouTube Channel "${json.channelTitle}"!`);
      } else {
        setFbAccount({ connected: true, label: json.pageName, id: json.pageId });
        onNotify(`Linked Facebook Page "${json.pageName}"!`);
      }
      setShowConnectForm(false);
      setTokenInput('');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const endpoint =
      activeCopyPlatform === 'instagram'
        ? '/api/opus/instagram/disconnect'
        : activeCopyPlatform === 'youtube'
          ? '/api/opus/youtube/disconnect'
          : '/api/opus/facebook/disconnect';
    await fetch(endpoint, { method: 'POST' });
    if (activeCopyPlatform === 'instagram') setAccount({ connected: false });
    else if (activeCopyPlatform === 'youtube') setYtAccount({ connected: false });
    else setFbAccount({ connected: false });
    onNotify(`Unlinked ${activeCopyPlatform} account.`);
  };

  const handlePublish = async (dryRun: boolean) => {
    if (!clip.videoUrl) {
      onNotify('Cut or render a local MP4 clip before publishing.');
      return;
    }
    setIsPublishing(true);
    try {
      const endpoint =
        activeCopyPlatform === 'instagram'
          ? '/api/opus/instagram/publish'
          : activeCopyPlatform === 'youtube'
            ? '/api/opus/youtube/publish'
            : '/api/opus/facebook/publish';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clipId: clip.id,
          videoUrl: clip.videoUrl,
          coverUrl: coverPreviewUrl || clip.thumbnailUrl,
          title: clip.title,
          streamerName: clip.streamerName,
          captions: clip.captions,
          captionStyle: clip.captionStyle,
          aspectMode: clip.aspectMode,
          reframeMode: clip.reframeMode,
          videoFilter: clip.videoFilter,
          customCaption: postCaption,
          customTitle: activeCopyPlatform === 'youtube' ? ytTitle : fbTitle,
          customDescription: activeCopyPlatform === 'youtube' ? ytDescription : fbDescription,
          customHashtags: hashtags,
          creditAttribution: clip.creditAttribution,
          dryRun,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        dryRun?: boolean;
        statusMessage?: string;
        renderedVideoUrl?: string;
        coverUrl?: string;
        permalink?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        onNotify(json.error || json.statusMessage || 'Instagram publish failed.');
        setPublishResult({
          ok: false,
          statusMessage: json.error || json.statusMessage || 'Publish failed.',
        });
        return;
      }
      if (json.coverUrl && onCoverGenerated) {
        onCoverGenerated(json.coverUrl);
      }
      setPublishResult({
        ok: true,
        dryRun: json.dryRun,
        statusMessage: json.statusMessage || 'Ready!',
        renderedVideoUrl: json.renderedVideoUrl,
        coverUrl: json.coverUrl,
        permalink: json.permalink,
      });
      onNotify(json.statusMessage || 'Instagram Reel pipeline verified!');
    } finally {
      setIsPublishing(false);
    }
  };

  const copyText = (text: string, fieldKey: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 1600);
  };

  return (
    <div className="pt-3 border-t-2 border-[var(--ink)] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Instagram className="w-4 h-4 text-[#e1306c]" />
          <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-wider">
            1-Click {activeCopyPlatform === 'instagram' ? 'Instagram Reels' : activeCopyPlatform === 'youtube' ? 'YouTube Shorts' : 'Facebook Reels'} Publisher
          </span>
          {activeConnected ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono-tabular font-bold bg-[#d3f9d8] text-[#2b8a3e] border border-[var(--ink)]">
              <CheckCircle2 className="w-3 h-3" />
              {activeAccountLabel}
            </span>
          ) : (
            <span className="px-2 py-0.5 text-[10px] font-mono-tabular font-bold bg-[var(--paper)] border border-[var(--ink)] text-[var(--ink-soft)]">
              Not Linked (Dry-Run Ready)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeConnected ? (
            <button
              type="button"
              onClick={handleDisconnect}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[10.5px]"
            >
              <Unlink className="w-3 h-3" />
              <span>Unlink {activeCopyPlatform === 'instagram' ? 'IG' : activeCopyPlatform === 'youtube' ? 'YT' : 'FB'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowConnectForm((s) => !s)}
              className="kiwa-btn kiwa-btn-white px-2.5 py-1 text-[10.5px]"
            >
              <Link2 className="w-3 h-3" />
              <span>
                {showConnectForm
                  ? 'Hide Link Form'
                  : `Link ${activeCopyPlatform === 'instagram' ? 'Instagram' : activeCopyPlatform === 'youtube' ? 'YouTube' : 'Facebook'}`}
              </span>
            </button>
          )}
        </div>
      </div>

      {showConnectForm && !activeConnected && (
        <div className="p-2.5 bg-[var(--paper)] border-2 border-[var(--ink)] space-y-2 text-[11px]">
          <div className="font-semibold">
            {activeCopyPlatform === 'youtube'
              ? 'Connect YouTube Channel via Google OAuth Access Token (youtube.upload scope):'
              : activeCopyPlatform === 'facebook'
                ? 'Connect Facebook Page via Meta Graph API Token:'
                : 'Connect an Instagram Business / Creator account via Meta Graph API token:'}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={activeCopyPlatform === 'youtube' ? 'YouTube OAuth Access Token' : 'Meta Graph API Access Token'}
              aria-label="Platform Access Token"
              className="border border-[var(--ink)] bg-white px-2 py-1 font-mono-tabular"
            />
            {activeCopyPlatform !== 'youtube' && (
              <input
                type="text"
                value={igUserIdInput}
                onChange={(e) => setIgUserIdInput(e.target.value)}
                placeholder={activeCopyPlatform === 'facebook' ? 'Page ID (auto-detected if blank)' : 'IG User ID (auto-detected if blank)'}
                aria-label="Account or Page ID"
                className="border border-[var(--ink)] bg-white px-2 py-1 font-mono-tabular"
              />
            )}
            {activeCopyPlatform === 'instagram' && (
              <input
                type="url"
                value={publicBaseInput}
                onChange={(e) => setPublicBaseInput(e.target.value)}
                placeholder="Optional public HTTPS URL for cover"
                aria-label="Public Base URL"
                className="border border-[var(--ink)] bg-white px-2 py-1 font-mono-tabular"
              />
            )}
          </div>
          <button
            type="button"
            onClick={handleConnect}
            disabled={isConnecting}
            className="kiwa-btn kiwa-btn-yellow px-3 py-1 text-[11px]"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{isConnecting ? 'Verifying Token…' : `Save & Link ${activeCopyPlatform === 'instagram' ? 'Instagram' : activeCopyPlatform === 'youtube' ? 'YouTube' : 'Facebook'}`}</span>
          </button>
        </div>
      )}

      {/* Multi-Platform Reach Captions (IG Reels / YT Shorts / FB Reels) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {([
              { id: 'instagram', label: `IG Reels (${hashtags.length} tags)` },
              { id: 'youtube', label: 'YouTube Shorts' },
              { id: 'facebook', label: 'Facebook Reels' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCopyPlatform(tab.id)}
                className={`px-2 py-0.5 text-[10px] font-mono-tabular font-bold border border-[var(--ink)] cursor-pointer ${
                  activeCopyPlatform === tab.id
                    ? 'bg-[var(--yellow)] text-[var(--ink)]'
                    : 'bg-white text-[var(--ink-soft)] hover:bg-[var(--paper)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                copyText(
                  activeCopyPlatform === 'instagram'
                    ? postCaption
                    : activeCopyPlatform === 'youtube'
                      ? `${ytTitle}\n\n${ytDescription}`
                      : `${fbTitle}\n\n${fbDescription}`,
                  'caption'
                )
              }
              className="px-2 py-0.5 text-[10px] font-mono-tabular font-bold border border-[var(--ink)] bg-white hover:bg-[var(--paper)] inline-flex items-center gap-1 cursor-pointer"
            >
              {copiedField === 'caption' ? <Check className="w-3 h-3 text-[#2b8a3e]" /> : <Copy className="w-3 h-3" />}
              <span>{copiedField === 'caption' ? 'Copied' : 'Copy Post'}</span>
            </button>
            <button
              type="button"
              onClick={handleGenerateCopy}
              disabled={isGeneratingCopy}
              className="px-2 py-0.5 text-[10px] font-mono-tabular font-bold border border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{isGeneratingCopy ? 'Writing…' : 'Regenerate All'}</span>
            </button>
          </div>
        </div>

        {activeCopyPlatform === 'instagram' && (
          <textarea
            rows={4}
            value={postCaption}
            onChange={(e) => setPostCaption(e.target.value)}
            aria-label="Instagram post caption and hashtags"
            className="w-full border-2 border-[var(--ink)] bg-white p-2 text-[11.5px] leading-snug font-sans"
          />
        )}

        {activeCopyPlatform === 'youtube' && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={ytTitle}
                onChange={(e) => setYtTitle(e.target.value.slice(0, 100))}
                aria-label="YouTube Shorts title"
                placeholder="YouTube Shorts Title (<= 100 chars)"
                className="flex-1 min-w-0 border-2 border-[var(--ink)] bg-white px-2 py-1 text-[11.5px] font-bold"
              />
              <span className="text-[10px] font-mono-tabular font-bold text-[var(--ink-soft)] shrink-0">
                {ytTitle.length}/100
              </span>
            </div>
            <textarea
              rows={3}
              value={ytDescription}
              onChange={(e) => setYtDescription(e.target.value)}
              aria-label="YouTube Shorts description"
              className="w-full border-2 border-[var(--ink)] bg-white p-2 text-[11.5px] leading-snug font-sans"
            />
          </div>
        )}

        {activeCopyPlatform === 'facebook' && (
          <div className="space-y-1.5">
            <input
              type="text"
              value={fbTitle}
              onChange={(e) => setFbTitle(e.target.value)}
              aria-label="Facebook Reels headline"
              placeholder="Facebook Reels Headline"
              className="w-full border-2 border-[var(--ink)] bg-white px-2 py-1 text-[11.5px] font-bold"
            />
            <textarea
              rows={3}
              value={fbDescription}
              onChange={(e) => setFbDescription(e.target.value)}
              aria-label="Facebook Reels description"
              className="w-full border-2 border-[var(--ink)] bg-white p-2 text-[11.5px] leading-snug font-sans"
            />
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => handlePublish(true)}
          disabled={isPublishing}
          className="kiwa-btn kiwa-btn-white px-3 py-1.5 text-[11px]"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{isPublishing ? 'Preparing Reel + Cover…' : 'Verify Reel + Cover Bundle'}</span>
        </button>
        <button
          type="button"
          onClick={() => handlePublish(false)}
          disabled={isPublishing}
          className="kiwa-btn kiwa-btn-yellow px-3.5 py-1.5 text-[11px] font-black"
        >
          <Send className="w-3.5 h-3.5" />
          <span>
            {isPublishing
              ? 'Publishing…'
              : activeCopyPlatform === 'instagram'
                ? '1-Click Post Reel to Instagram'
                : activeCopyPlatform === 'youtube'
                  ? '1-Click Post Short to YouTube'
                  : '1-Click Post Reel to Facebook'}
          </span>
        </button>
      </div>

      {publishResult && (
        <div
          className={`p-2 border-2 border-[var(--ink)] text-[11px] font-mono-tabular flex flex-wrap items-center justify-between gap-2 ${
            publishResult.ok ? 'bg-[#ebfbee]' : 'bg-[#fff5f5]'
          }`}
        >
          <span className="font-bold">{publishResult.statusMessage}</span>
          <div className="flex items-center gap-2">
            {publishResult.renderedVideoUrl && (
              <a href={publishResult.renderedVideoUrl} download className="underline text-[#1c7ed6]">
                Edited Reel MP4
              </a>
            )}
            {publishResult.coverUrl && (
              <a href={publishResult.coverUrl} download className="underline text-[#2b8a3e]">
                4K Cover JPG
              </a>
            )}
            {publishResult.permalink && (
              <a href={publishResult.permalink} target="_blank" rel="noreferrer" className="underline text-[#e1306c]">
                View Live Reel
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
