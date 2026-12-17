import React, { useEffect, useMemo, useState } from 'react';
import { Scissors, Sparkles, SlidersHorizontal, Radio, Eye } from 'lucide-react';
import {
  formatStreamTime,
  type DiscoverMomentsApiResponse,
  type DiscoveredMomentDto,
} from '../lib/streamMoments';

interface MultiSignalTimelineProps {
  discovery: DiscoverMomentsApiResponse | null;
  isScanning: boolean;
  currentScanPosSec: number;
  onSeekTimeline?: (sec: number) => void;
  onScanNow: () => void;
  onCutMoment: (moment: DiscoveredMomentDto, customStartSec: number, customEndSec: number) => Promise<void> | void;
}

const SIGNAL_BADGE_MAP: Record<string, { label: string; bg: string }> = {
  chat: { label: 'Chat Replay', bg: 'bg-[#d9ccff]' },
  audio: { label: 'Audio Dynamics', bg: 'bg-[#ffc4d6]' },
  transcript: { label: 'Transcript', bg: 'bg-[#bfeaff]' },
  heatmap: { label: 'Most Replayed', bg: 'bg-[#f8db52]' },
  'viewer-clip': { label: 'Viewer Clips', bg: 'bg-[#b8f2d0]' },
  motion: { label: 'Visual Motion', bg: 'bg-[#ffd8a8]' },
  chapter: { label: 'Chapters', bg: 'bg-[#e9ecef]' },
};

export const MultiSignalTimeline: React.FC<MultiSignalTimelineProps> = ({
  discovery,
  isScanning,
  currentScanPosSec,
  onSeekTimeline,
  onScanNow,
  onCutMoment,
}) => {
  const [activeTab, setActiveTab] = useState<'top' | 'review'>('top');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [trimStartSec, setTrimStartSec] = useState<number>(0);
  const [trimEndSec, setTrimEndSec] = useState<number>(30);
  const [isCutting, setIsCutting] = useState(false);

  const primaryMoments = discovery?.moments ?? [];
  const reviewMoments = discovery?.reviewMoments ?? [];
  const visibleList = activeTab === 'top' ? primaryMoments : reviewMoments;

  const selectedMoment = useMemo(() => {
    if (!visibleList.length) return null;
    return visibleList.find((m) => m.id === selectedId) ?? visibleList[0];
  }, [selectedId, visibleList]);

  useEffect(() => {
    if (selectedMoment) {
      setTrimStartSec(Math.round(selectedMoment.startSec));
      setTrimEndSec(Math.round(selectedMoment.endSec));
    }
  }, [selectedMoment?.id, selectedMoment?.startSec, selectedMoment?.endSec]);

  const totalDur = Math.max(60, discovery?.totalDurationSec || 1800);
  const series = discovery?.timelineSeries ?? [];

  const buildPolylinePoints = (key: 'chat' | 'audio' | 'heatmap' | 'transcript') => {
    if (series.length < 2) return '';
    return series
      .map((pt) => {
        const x = (pt.tSec / totalDur) * 1000;
        const y = 94 - Math.min(1, Math.max(0, pt[key])) * 84;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const handleCutSelected = async () => {
    if (!selectedMoment || isCutting) return;
    setIsCutting(true);
    try {
      const safeStart = Math.max(0, trimStartSec);
      const safeEnd = Math.min(totalDur, Math.max(safeStart + 8, trimEndSec));
      await onCutMoment(selectedMoment, safeStart, safeEnd);
    } finally {
      setIsCutting(false);
    }
  };

  return (
    <section className="kiwa-card bg-white p-4 space-y-3" aria-label="Multi-signal viral timeline">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--ink)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="kiwa-stamp bg-[var(--yellow)] text-[var(--ink)] text-[11px] flex items-center gap-1">
            <Radio className="w-3.5 h-3.5" />
            <span>MULTI-SIGNAL DISCOVERY TIMELINE</span>
          </span>

          {discovery?.signalsUsed?.map((sig) => {
            const info = SIGNAL_BADGE_MAP[sig] || { label: sig, bg: 'bg-[var(--paper)]' };
            return (
              <span
                key={sig}
                className={`px-2 py-0.5 text-[10.5px] font-mono-tabular font-extrabold border border-[var(--ink)] ${info.bg}`}
              >
                {info.label}
              </span>
            );
          })}

          {discovery?.judgeUsed && discovery.judgeUsed !== 'none' && (
            <span className="px-2 py-0.5 text-[10.5px] font-mono-tabular font-extrabold border border-[var(--ink)] bg-[#c3fae8]">
              AI Verified ({discovery.judgeUsed})
            </span>
          )}

          {discovery?.totalAnchorsDiscovered ? (
            <span className="text-[11px] font-mono-tabular font-bold text-[var(--muted)]">
              {discovery.totalAnchorsDiscovered} anchors → {discovery.totalCandidatesEvaluated ?? primaryMoments.length} scored
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex border-2 border-[var(--ink)] overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setActiveTab('top');
                setSelectedId(null);
              }}
              className={`px-2.5 py-1 text-[11px] font-extrabold cursor-pointer ${
                activeTab === 'top'
                  ? 'bg-[var(--yellow)] text-[#141517]'
                  : 'bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
              }`}
            >
              Top ({primaryMoments.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('review');
                setSelectedId(null);
              }}
              className={`px-2.5 py-1 text-[11px] font-extrabold cursor-pointer flex items-center gap-1 ${
                activeTab === 'review'
                  ? 'bg-[var(--yellow)] text-[#141517]'
                  : 'bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>Review Tier ({reviewMoments.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onScanNow}
            disabled={isScanning}
            className="kiwa-btn kiwa-btn-yellow px-3 py-1 text-xs font-black"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isScanning ? 'Scanning…' : 'Scan Full VOD'}</span>
          </button>
        </div>
      </div>

      {/* SVG Activity Chart across Full VOD Duration */}
      <div className="border-2 border-[var(--ink)] bg-[#14141b] p-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between text-[10px] font-mono-tabular text-white/75">
          <span>
            FULL STREAM SPECTRUM ({formatStreamTime(totalDur)} total — zero blind-spot cutoff)
          </span>
          <div className="flex items-center gap-3">
            <span className="text-[#d9ccff]">● Chat</span>
            <span className="text-[#ff8fab]">● Audio</span>
            <span className="text-[#f8db52]">● Heatmap</span>
            <span className="text-[#69c9ed]">● Transcript</span>
          </div>
        </div>

        <svg viewBox="0 0 1000 104" className="w-full h-24 block overflow-visible">
          {/* Baseline grid */}
          <line x1="0" y1="94" x2="1000" y2="94" stroke="#ffffff22" strokeWidth="1" />
          <line x1="0" y1="52" x2="1000" y2="52" stroke="#ffffff14" strokeDasharray="4 4" strokeWidth="1" />

          {/* Signal curves */}
          {series.length >= 2 && (
            <>
              <polyline fill="none" stroke="#69c9ed" strokeWidth="1.5" opacity="0.7" points={buildPolylinePoints('transcript')} />
              <polyline fill="none" stroke="#f8db52" strokeWidth="1.8" opacity="0.85" points={buildPolylinePoints('heatmap')} />
              <polyline fill="none" stroke="#ff8fab" strokeWidth="2" opacity="0.9" points={buildPolylinePoints('audio')} />
              <polyline fill="none" stroke="#b69bfa" strokeWidth="2.2" opacity="0.95" points={buildPolylinePoints('chat')} />
            </>
          )}

          {/* Review-tier markers (subtle hollow pins) */}
          {reviewMoments.map((rm) => {
            const x = Math.min(994, Math.max(6, (rm.startSec / totalDur) * 1000));
            return (
              <g
                key={rm.id}
                onClick={() => {
                  setActiveTab('review');
                  setSelectedId(rm.id);
                  onSeekTimeline?.(rm.startSec);
                }}
                className="cursor-pointer"
              >
                <line x1={x} y1="14" x2={x} y2="94" stroke="#ffffff40" strokeDasharray="2 2" strokeWidth="1" />
                <circle cx={x} cy="16" r="4" fill="#14141b" stroke="#69c9ed" strokeWidth="1.5" />
              </g>
            );
          })}

          {/* Primary Top Moments markers */}
          {primaryMoments.map((m, idx) => {
            const x = Math.min(988, Math.max(12, (m.startSec / totalDur) * 1000));
            const w = Math.max(6, ((m.endSec - m.startSec) / totalDur) * 1000);
            const isSel = selectedMoment?.id === m.id;
            return (
              <g
                key={m.id}
                onClick={() => {
                  setActiveTab('top');
                  setSelectedId(m.id);
                  onSeekTimeline?.(m.startSec);
                }}
                className="cursor-pointer"
              >
                <rect x={x} y="10" width={w} height="84" fill={isSel ? '#f8db5244' : '#70d59b22'} />
                <line x1={x} y1="6" x2={x} y2="94" stroke={isSel ? '#f8db52' : '#70d59b'} strokeWidth={isSel ? 2.5 : 1.5} />
                <rect
                  x={x - 9}
                  y="2"
                  width="18"
                  height="15"
                  rx="2"
                  fill={isSel ? '#f8db52' : '#70d59b'}
                  stroke="#0f0f14"
                  strokeWidth="1.2"
                />
                <text x={x} y="13" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#0f0f14">
                  {idx + 1}
                </text>
              </g>
            );
          })}

          {/* Current Scanner Cursor */}
          {currentScanPosSec > 0 && (
            <line
              x1={(Math.min(totalDur, currentScanPosSec) / totalDur) * 1000}
              y1="0"
              x2={(Math.min(totalDur, currentScanPosSec) / totalDur) * 1000}
              y2="100"
              stroke="#ff6654"
              strokeWidth="1.5"
            />
          )}
        </svg>
      </div>

      {/* Selected Moment Triage + Boundary Trim Bar */}
      {visibleList.length > 0 && selectedMoment ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1">
          {/* Candidate Pills */}
          <div className="lg:col-span-5 flex flex-wrap gap-1.5 content-start max-h-36 overflow-y-auto pr-1">
            {visibleList.map((m, idx) => {
              const active = m.id === selectedMoment.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(m.id);
                    onSeekTimeline?.(m.startSec);
                  }}
                  className={`px-2.5 py-1.5 text-left border-2 border-[var(--ink)] text-xs font-bold cursor-pointer transition ${
                    active ? 'bg-[var(--yellow)] shadow-[2px_2px_0_#0f0f14]' : 'bg-[var(--paper)] hover:bg-white'
                  }`}
                >
                  <span className="font-mono-tabular font-black mr-1.5">#{idx + 1}</span>
                  <span className="font-mono-tabular text-[10.5px] mr-1.5">{formatStreamTime(m.startSec)}</span>
                  <span className="px-1 py-0.5 text-[10px] bg-white border border-[var(--ink)] font-mono-tabular">
                    {m.viralScore99}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Detail + Interactive Start/End Trim Handles */}
          <div className="lg:col-span-7 border-2 border-[var(--ink)] bg-[var(--paper)] p-3 flex flex-col justify-between gap-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-1.5 py-0.5 text-[10.5px] font-mono-tabular font-black bg-[var(--ink)] text-[#f8db52]">
                    SCORE {selectedMoment.viralScore99}/99
                  </span>
                  {selectedMoment.reasonTags.slice(0, 3).map((tag) => (
                    <span key={tag} className="px-1.5 py-0.5 text-[10px] font-bold bg-white border border-[var(--ink)]">
                      {tag}
                    </span>
                  ))}
                  {typeof selectedMoment.coldOpenHookSec === 'number' && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold bg-[#ffd8a8] border border-[var(--ink)]">
                      Hook @ {formatStreamTime(selectedMoment.coldOpenHookSec)}
                    </span>
                  )}
                </div>
                <p className="font-display text-sm leading-tight truncate">{selectedMoment.title}</p>
                <p className="text-[11px] text-[var(--muted)] line-clamp-2">
                  {selectedMoment.whyViral || selectedMoment.hookSummary}
                </p>
              </div>
            </div>

            {/* Interactive Start / End Trim Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ink)]/20">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular font-bold">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--ink)]" />
                <div className="inline-flex items-center border border-[var(--ink)] bg-white">
                  <button
                    type="button"
                    onClick={() => setTrimStartSec((s) => Math.max(0, s - 3))}
                    className="px-1.5 py-0.5 hover:bg-[var(--yellow)] border-r border-[var(--ink)] cursor-pointer"
                  >
                    -3s
                  </button>
                  <span className="px-2 py-0.5">Start {formatStreamTime(trimStartSec)}</span>
                  <button
                    type="button"
                    onClick={() => setTrimStartSec((s) => Math.min(trimEndSec - 10, s + 3))}
                    className="px-1.5 py-0.5 hover:bg-[var(--yellow)] border-l border-[var(--ink)] cursor-pointer"
                  >
                    +3s
                  </button>
                </div>

                <div className="inline-flex items-center border border-[var(--ink)] bg-white">
                  <button
                    type="button"
                    onClick={() => setTrimEndSec((e) => Math.max(trimStartSec + 10, e - 3))}
                    className="px-1.5 py-0.5 hover:bg-[var(--yellow)] border-r border-[var(--ink)] cursor-pointer"
                  >
                    -3s
                  </button>
                  <span className="px-2 py-0.5">End {formatStreamTime(trimEndSec)}</span>
                  <button
                    type="button"
                    onClick={() => setTrimEndSec((e) => Math.min(totalDur, e + 3))}
                    className="px-1.5 py-0.5 hover:bg-[var(--yellow)] border-l border-[var(--ink)] cursor-pointer"
                  >
                    +3s
                  </button>
                </div>

                <span className="text-[10.5px] text-[var(--muted)]">
                  ({Math.max(8, trimEndSec - trimStartSec)}s)
                </span>
              </div>

              <button
                type="button"
                onClick={handleCutSelected}
                disabled={isCutting}
                className="kiwa-btn kiwa-btn-green px-3 py-1.5 text-xs font-black"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>{isCutting ? 'Cutting MP4…' : 'Cut Adjusted Window'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs font-mono-tabular text-[var(--muted)]">
          Click <strong>Scan Full VOD</strong> or ingest a live/VOD link to visualize chat bursts, audio peaks, transcript hooks, and review-tier candidates across the entire timeline.
        </p>
      )}
    </section>
  );
};
