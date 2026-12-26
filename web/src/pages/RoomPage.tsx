import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ListChecks,
  ChatCircleText,
  Check,
  ClockCounterClockwise,
  CloudRain,
  Copy,
  LockSimple,
  LockSimpleOpen,
  MusicNotesSimple,
  Pause,
  PencilLine,
  Play,
  Queue,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  VinylRecord,
  X,
} from '@phosphor-icons/react';
import { ALLOWED_REACTION_SYMBOLS, formatTime } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { youtubeEmbed } from '../audio/youtubeEmbed';
import { MeshBackdrop } from '../components/MeshBackdrop';
import { LyricsPanel } from '../components/LyricsPanel';
import { QueuePanel } from '../components/QueuePanel';
import { BallotPanel } from '../components/BallotPanel';
import { ChatPanel } from '../components/ChatPanel';
import { DoodleCanvas } from '../components/DoodleCanvas';
import { HistoryPanel } from '../components/HistoryPanel';
import { RoomSettingsModal } from '../components/RoomSettingsModal';
import { ReactionGlyph, ReactionOverlay } from '../components/ReactionOverlay';
import { apiUrl, resolveArtworkUrl } from '../config';

type SideTab = 'queue' | 'ballot' | 'chat' | 'doodle' | 'history';

export function RoomPage({ code, onLeave }: { code: string; onLeave: () => void }) {
  const roomName = useRoomStore((s) => s.roomName);
  const roomDescription = useRoomStore((s) => s.roomDescription);
  const isPublic = useRoomStore((s) => s.isPublic);
  const hasPassword = useRoomStore((s) => s.hasPassword);
  const maxMembers = useRoomStore((s) => s.maxMembers);
  const ownerUserId = useRoomStore((s) => s.ownerUserId);
  const authUserId = useRoomStore((s) => s.authUser?.id ?? null);
  const autoplayEnabled = useRoomStore((s) => s.autoplayEnabled);
  const storeCode = useRoomStore((s) => s.code);
  const you = useRoomStore((s) => s.you);
  const members = useRoomStore((s) => s.members);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const doodleLocked = useRoomStore((s) => s.doodleLocked);
  const doodleDrawingNames = useRoomStore((s) => s.doodleDrawingNames);
  const typingNames = useRoomStore((s) => s.typingNames);
  const unreadChatCount = useRoomStore((s) => s.unreadChatCount);
  const setChatVisible = useRoomStore((s) => s.setChatVisible);
  const crossfadeSec = useRoomStore((s) => s.crossfadeSec);
  const playback = useRoomStore((s) => s.playback);
  const youtubeMode = useRoomStore((s) => s.youtubeMode);
  const upcomingCount = useRoomStore((s) => Math.max(0, s.queue.items.length - Math.max(0, s.queue.index + 1)));
  const ballotCount = useRoomStore((s) => s.ballot.candidates.length);
  const toasts = useRoomStore((s) => s.toasts);
  const dismissToast = useRoomStore((s) => s.dismissToast);
  const pushToast = useRoomStore((s) => s.pushToast);
  const connection = useRoomStore((s) => s.connection);
  const clockSynced = useRoomStore((s) => s.clockSynced);
  const roundTripMs = useRoomStore((s) => s.roundTripMs);
  const telemetry = useRoomStore((s) => s.telemetry);
  const playheadSec = useRoomStore((s) => s.playheadSec);
  const durationSec = useRoomStore((s) => s.durationSec);
  const volume = useRoomStore((s) => s.volume);
  const muted = useRoomStore((s) => s.muted);
  const locallyPaused = useRoomStore((s) => s.locallyPaused);
  const autoplayBlocked = useRoomStore((s) => s.autoplayBlocked);
  const ambientMode = useRoomStore((s) => s.ambientMode);
  const ambientVolume = useRoomStore((s) => s.ambientVolume);
  const reactions = useRoomStore((s) => s.reactions);
  const error = useRoomStore((s) => s.error);
  const audioError = useRoomStore((s) => s.audioError);

  const tryResumeSession = useRoomStore((s) => s.tryResumeSession);
  const joinRoom = useRoomStore((s) => s.joinRoom);
  const displayName = useRoomStore((s) => s.displayName);
  const setDisplayName = useRoomStore((s) => s.setDisplayName);
  const leaveRoom = useRoomStore((s) => s.leaveRoom);
  const togglePlayLocalOrRoom = useRoomStore((s) => s.togglePlayLocalOrRoom);
  const sendControl = useRoomStore((s) => s.sendControl);
  const unlockAudio = useRoomStore((s) => s.unlockAudio);
  const setVolume = useRoomStore((s) => s.setVolume);
  const setAmbient = useRoomStore((s) => s.setAmbient);
  const sendReaction = useRoomStore((s) => s.sendReaction);
  const clearError = useRoomStore((s) => s.clearError);

  const [tab, setTab] = useState<SideTab>('queue');
  const [mobilePage, setMobilePage] = useState<0 | 1 | 2>(0);
  const mobileTrackRef = useRef<HTMLElement | null>(null);
  const programmaticScrollRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [showMobileAudio, setShowMobileAudio] = useState(false);
  const [showAmbient, setShowAmbient] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [joinPromptName, setJoinPromptName] = useState(displayName || '');
  const [joinPromptPassword, setJoinPromptPassword] = useState('');
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const showYoutubeEmbed = Boolean(
    storeCode &&
      storeCode.toUpperCase() === code.toUpperCase() &&
      playback.track?.source === 'youtube' &&
      youtubeMode === 'embed',
  );

  useEffect(() => {
    youtubeEmbed.attachContainer(showYoutubeEmbed ? ytMountRef.current : null);
  }, [showYoutubeEmbed, playback.track?.id]);

  // Check if direct invite room requires password
  useEffect(() => {
    if (storeCode && storeCode.toUpperCase() === code.toUpperCase()) return;
    let active = true;
    fetch(apiUrl(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { hasPassword?: boolean } | null) => {
        if (active && info?.hasPassword) setRequiresPassword(true);
      })
      .catch(() => {
        // Ignore preview error; joinRoom also enforces password check
      });
    return () => {
      active = false;
    };
  }, [code, storeCode]);

  const goToMobilePage = (index: 0 | 1 | 2) => {
    setMobilePage(index);
    const el = mobileTrackRef.current;
    if (!el || el.clientWidth <= 0) return;
    programmaticScrollRef.current = index;
    if (programmaticTimerRef.current) window.clearTimeout(programmaticTimerRef.current);
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = null;
    }, 450);
    el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
  };

  const handleMobileTrackScroll = () => {
    const el = mobileTrackRef.current;
    if (!el || el.clientWidth <= 0) return;
    if (window.innerWidth >= 1024) return;
    const idx = Math.max(0, Math.min(2, Math.round(el.scrollLeft / el.clientWidth))) as 0 | 1 | 2;
    if (programmaticScrollRef.current !== null) {
      if (idx === programmaticScrollRef.current) {
        programmaticScrollRef.current = null;
      }
      return;
    }
    if (idx !== mobilePage) setMobilePage(idx);
  };

  // Resume session on refresh if tab has matching token
  useEffect(() => {
    if (!storeCode || storeCode.toUpperCase() !== code.toUpperCase()) {
      tryResumeSession(code);
    }
  }, [code, storeCode, tryResumeSession]);

  // Keep unread chat counter in sync with active view (desktop Chat tab or mobile Lounge->Chat)
  useEffect(() => {
    const updateChatVisibility = () => {
      const visible = tab === 'chat' && (window.innerWidth >= 1024 || mobilePage === 2);
      setChatVisible(visible);
    };
    updateChatVisibility();
    window.addEventListener('resize', updateChatVisibility);
    return () => {
      window.removeEventListener('resize', updateChatVisibility);
      setChatVisible(false);
    };
  }, [tab, mobilePage, setChatVisible]);

  // Complete Apple Music / BitChord-grade keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!storeCode) return;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

      if (e.key === 'Escape') {
        setShowReactions(false);
        setShowMobileAudio(false);
        setShowAmbient(false);
        setShowMembers(false);
        setShowSettings(false);
        return;
      }

      if (isEditable || showSettings) return;

      if (e.key === '/') {
        e.preventDefault();
        setTab('queue');
        goToMobilePage(2);
        requestAnimationFrame(() => {
          const searchInput = document.querySelector<HTMLInputElement>('input[placeholder*="Search songs"]');
          searchInput?.focus();
        });
        return;
      }

      if (e.code === 'Space') {
        // Prevent focused buttons from double-firing click + keydown toggle
        e.preventDefault();
        if (target?.tagName === 'BUTTON') target.blur();
        togglePlayLocalOrRoom();
        return;
      }

      const lockedNow = hostOnlyControl && !you?.isHost;
      if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (lockedNow || !playback.track) return;
        if (e.shiftKey) {
          sendControl({ action: 'next' });
        } else {
          const dur = durationSec > 0 ? durationSec : playback.track.durationSec ?? 0;
          const maxMs = dur > 0 ? dur * 1000 : Number.MAX_SAFE_INTEGER;
          sendControl({ action: 'seek', positionMs: Math.min(maxMs, Math.round((playheadSec + 5) * 1000)) });
        }
        return;
      }

      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (lockedNow || !playback.track) return;
        if (e.shiftKey) {
          sendControl({ action: 'previous' });
        } else {
          sendControl({ action: 'seek', positionMs: Math.max(0, Math.round((playheadSec - 5) * 1000)) });
        }
        return;
      }

      if (e.code === 'ArrowUp') {
        e.preventDefault();
        setVolume(Math.min(1, Number((volume + 0.05).toFixed(2))), false);
        return;
      }

      if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolume(Math.max(0, Number((volume - 0.05).toFixed(2))), false);
        return;
      }

      if (e.key.toLowerCase() === 'm') {
        setVolume(volume, !muted);
        return;
      }

      if (e.key === '1') setTab('queue');
      else if (e.key === '2') setTab('ballot');
      else if (e.key === '3') setTab('chat');
      else if (e.key === '4') setTab('doodle');
      else if (e.key === '5') setTab('history');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [storeCode, showSettings, togglePlayLocalOrRoom, hostOnlyControl, you?.isHost, playback.track, playheadSec, durationSec, volume, muted, sendControl, setVolume]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/room/${code}`);
      setCopied(true);
      pushToast({ title: 'Invite link copied', subtitle: `${window.location.origin}/room/${code}`, tone: 'brass' });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleQuickJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoinBusy(true);
    try {
      const finalName = joinPromptName.trim() || 'Listener';
      setDisplayName(finalName);
      await joinRoom(code, finalName, joinPromptPassword || undefined);
    } catch (err) {
      const errCode = (err as { code?: string }).code;
      if (errCode === 'password_required' || errCode === 'invalid_password') {
        setRequiresPassword(true);
      }
      setJoinError(err instanceof Error ? err.message : 'Unable to join room');
    } finally {
      setJoinBusy(false);
    }
  };

  // Direct link visitor gate (zero login — just enter display name)
  if (!storeCode || storeCode.toUpperCase() !== code.toUpperCase()) {
    return (
      <div className="relative flex min-h-[100dvh] items-center justify-center p-4">
        <div className="ambient-mesh-fallback fixed inset-0 pointer-events-none" />
        <div className="grain-overlay" />
        <form onSubmit={handleQuickJoin} className="glass-pill relative z-10 w-full max-w-sm rounded-[2rem] p-7 text-center">
          <span className="font-mono-num text-[11px] uppercase tracking-[0.18em] text-[var(--brass)]">
            Room {code.toUpperCase()}
          </span>
          <h2 className="font-serif-display mt-2 text-3xl text-[var(--ink-primary)]">Step inside</h2>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">Pick a name to listen in sync immediately.</p>
          <input
            value={joinPromptName}
            onChange={(e) => setJoinPromptName(e.target.value)}
            maxLength={32}
            autoFocus
            placeholder="Your name"
            className="mt-5 w-full rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-4 py-2.5 text-center text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
          />
          {requiresPassword && (
            <input
              type="password"
              required
              value={joinPromptPassword}
              onChange={(e) => setJoinPromptPassword(e.target.value)}
              placeholder="Room password"
              className="mt-2.5 w-full rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-4 py-2.5 text-center text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
            />
          )}
          {joinError && <p className="mt-2.5 text-xs text-red-300">{joinError}</p>}
          {!joinError && error && <p className="mt-2.5 text-xs text-amber-300">{error}</p>}
          <button
            type="submit"
            disabled={joinBusy}
            onClick={() => clearError()}
            className="mt-4 w-full rounded-full bg-[var(--brass)] py-2.5 text-xs font-semibold text-[#181411] transition hover:bg-[var(--brass-hover)] disabled:opacity-50"
          >
            {joinBusy ? 'Joining...' : 'Join Listening Room'}
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="mt-3 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            Back to Lobby
          </button>
        </form>
      </div>
    );
  }

  const track = playback.track;
  const connectedMembers = members.filter((m) => m.connected);
  const someoneDrawing = !doodleLocked && Object.keys(doodleDrawingNames).length > 0;
  const someoneTyping = Object.keys(typingNames).length > 0;
  const chatAlert = someoneTyping || unreadChatCount > 0;
  const drawingTooltip = someoneDrawing ? `${Object.values(doodleDrawingNames).join(', ')} drawing in Doodle Space` : undefined;
  const chatTooltip = someoneTyping
    ? `${Object.values(typingNames).join(', ')} writing in Chat`
    : unreadChatCount > 0
      ? `${unreadChatCount} new chat message${unreadChatCount > 1 ? 's' : ''}`
      : undefined;
  const loungePulse = someoneDrawing || chatAlert;
  const loungeTooltip = [drawingTooltip, chatTooltip].filter(Boolean).join(' · ') || undefined;
  const locked = hostOnlyControl && !you?.isHost;
  const effectivePlayhead = scrubPreview ?? playheadSec;
  const maxDur = durationSec > 0 ? durationSec : track?.durationSec ?? 0;
  const driftLabel =
    playback.isPlaying && telemetry.mode !== 'waiting'
      ? ` · Δ${telemetry.driftMs >= 0 ? '+' : ''}${telemetry.driftMs}ms`
      : '';
  const syncLabel =
    connection !== 'live'
      ? 'Reconnecting...'
      : !clockSynced
        ? 'Syncing clock'
        : `Synced · ${Math.max(1, Math.round(roundTripMs))} ms${driftLabel}${telemetry.mode === 'soft' ? ' · tuning' : ''}`;

  return (
    <div className="relative flex min-h-[100dvh] flex-col overflow-x-hidden">
      <MeshBackdrop artworkUrl={track?.artworkUrl} playing={playback.isPlaying && !locallyPaused} />
      <div className="grain-overlay" />
      <ReactionOverlay reactions={reactions} />

      {/* Main Content Container: locked 100dvh carousel on mobile, asymmetric grid on lg+ */}
      <div className="relative z-10 flex h-[100dvh] flex-col overflow-hidden px-3 pt-2.5 pb-[calc(82px+env(safe-area-inset-bottom))] lg:h-auto lg:min-h-[100dvh] lg:overflow-visible lg:px-7 lg:pt-5 lg:pb-28">
        {/* Top Floating Liquid-Glass Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 pb-2 lg:flex-wrap lg:gap-3 lg:pb-4">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:gap-3.5">
            <button
              type="button"
              onClick={() => {
                leaveRoom();
                onLeave();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--aura-border)] bg-[rgba(24,14,15,0.62)] text-[var(--ink-secondary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)]"
              title="Leave room"
            >
              <ArrowLeft size={15} weight="light" />
            </button>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5">
                <span className="brand-wordmark hidden text-[11px] text-[var(--ink-secondary)] sm:inline">AFTERHOURS</span>
                <h1 className="font-serif-display truncate text-xl leading-none text-[var(--ink-primary)] sm:text-2xl lg:text-3xl">
                  {roomName || 'Late Checkout'}
                </h1>
              </div>
              <div className="mt-1 flex flex-nowrap items-center gap-2 overflow-hidden text-[10px] text-[var(--ink-muted)] lg:text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="font-mono-num flex shrink-0 items-center gap-1 rounded-full border border-[var(--aura-border)] bg-[rgba(24,14,15,0.56)] px-2.5 py-0.5 text-[10px] tracking-[0.08em] text-[var(--ink-primary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                  title="Copy invite link"
                >
                  {copied ? <Check size={10} weight="bold" /> : <Copy size={10} weight="light" />}
                  {copied ? 'Copied' : storeCode}
                </button>
                <span className="font-mono-num flex items-center gap-1.5 truncate">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      connection === 'live' && clockSynced ? 'bg-[var(--brass)]' : 'bg-[var(--ink-muted)]'
                    }`}
                  />
                  <span className="truncate">{syncLabel}</span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 lg:gap-2.5">
            {/* Room Settings / CRUD button (owner or host on unowned rooms) */}
            {((ownerUserId && ownerUserId === authUserId) || (!ownerUserId && you?.isHost)) && (
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                title="Edit or delete room"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--aura-border)] bg-[rgba(24,14,15,0.62)] text-[var(--ink-secondary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
              >
                <SlidersHorizontal size={15} weight="light" />
              </button>
            )}

            {/* Host / Shared Mode toggle */}
            {you?.isHost ? (
              <button
                type="button"
                onClick={() => sendControl({ action: 'setHostOnlyControl', enabled: !hostOnlyControl })}
                className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--aura-border)] bg-[rgba(24,14,15,0.62)] px-3 text-[11px] text-[var(--ink-primary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--brass)] lg:px-3.5"
                title={hostOnlyControl ? 'Host Mode' : 'Shared Mode'}
              >
                {hostOnlyControl ? <LockSimple size={13} weight="light" /> : <LockSimpleOpen size={13} weight="light" />}
                <span className="hidden md:inline">{hostOnlyControl ? 'Host Mode' : 'Shared Mode'}</span>
              </button>
            ) : (
              <span
                className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--aura-border)] bg-[rgba(24,14,15,0.5)] px-3 text-[11px] text-[var(--ink-secondary)] lg:px-3.5"
                title={hostOnlyControl ? 'Host Controls' : 'Shared'}
              >
                {hostOnlyControl ? <LockSimple size={13} weight="light" /> : <LockSimpleOpen size={13} weight="light" />}
                <span className="hidden md:inline">{hostOnlyControl ? 'Host Controls' : 'Shared'}</span>
              </span>
            )}

            {/* Ambient Bed Toggle */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowAmbient((v) => !v);
                  setShowMembers(false);
                }}
                className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] backdrop-blur-md transition lg:px-3.5 ${
                  ambientMode !== 'off'
                    ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                    : 'border-[var(--aura-border)] bg-[rgba(24,14,15,0.62)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
                title="Ambient sound"
              >
                {ambientMode === 'rain' ? <CloudRain size={14} weight="light" /> : <VinylRecord size={14} weight="light" />}
                <span className="hidden md:inline">
                  {ambientMode === 'off' ? 'Ambient' : ambientMode === 'vinyl' ? 'Vinyl Hiss' : 'Night Rain'}
                </span>
              </button>
              {showAmbient && (
                <div className="glass-pill absolute right-0 top-11 z-30 w-52 rounded-2xl p-3 space-y-2">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Ambient Bed</p>
                  {(['off', 'vinyl', 'rain'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setAmbient(m)}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs transition ${
                        ambientMode === m ? 'bg-[var(--brass-soft)] text-[var(--brass)]' : 'text-[var(--ink-secondary)] hover:bg-white/5'
                      }`}
                    >
                      <span>{m === 'off' ? 'Off' : m === 'vinyl' ? 'Warm Vinyl Crackle' : 'Soft Night Rain'}</span>
                      {ambientMode === m && <Check size={12} weight="bold" />}
                    </button>
                  ))}
                  {ambientMode !== 'off' && (
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={ambientVolume}
                      onChange={(e) => setAmbient(ambientMode, Number(e.target.value))}
                      className="brass-range mt-1 w-full"
                      aria-label="Ambient volume"
                    />
                  )}
                </div>
              )}
            </div>

            {/* Live Member Roster & Host Controls Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowMembers((v) => !v);
                  setShowAmbient(false);
                }}
                className="flex items-center -space-x-2 rounded-full p-0.5 transition hover:opacity-90"
                title={`${connectedMembers.length} listening — tap for members & host controls`}
                aria-label="Room members and host controls"
              >
                {connectedMembers.slice(0, 5).map((m) => (
                  <span
                    key={m.memberId}
                    className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#14110f] text-[11px] font-semibold text-[#efe7e2] ${
                      m.isHost ? 'ring-1 ring-[var(--brass)]' : ''
                    }`}
                    style={{ backgroundColor: m.avatarColor }}
                  >
                    {m.displayName.slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {connectedMembers.length > 5 && (
                  <span className="font-mono-num flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#14110f] bg-[#261f1b] text-[10px] text-[var(--ink-secondary)]">
                    +{connectedMembers.length - 5}
                  </span>
                )}
              </button>

              {showMembers && (
                <div className="glass-pill absolute right-0 top-11 z-40 w-72 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-muted)]">
                      Listeners ({connectedMembers.length}/{maxMembers})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMembers(false)}
                      className="rounded-full p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      aria-label="Close member list"
                    >
                      <X size={13} weight="light" />
                    </button>
                  </div>

                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 thin-scroll">
                    {connectedMembers.map((m) => {
                      const isMe = m.memberId === you?.memberId;
                      return (
                        <div key={m.memberId} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 hover:bg-white/[0.04]">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-[#efe7e2]"
                              style={{ backgroundColor: m.avatarColor }}
                            >
                              {m.displayName.slice(0, 1).toUpperCase()}
                            </span>
                            <span className="truncate text-xs text-[var(--ink-primary)]">
                              {m.displayName}
                              {isMe ? ' (You)' : ''}
                            </span>
                            {m.isHost && (
                              <span className="rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-[var(--brass)]">
                                Host
                              </span>
                            )}
                          </div>
                          {you?.isHost && !isMe && (
                            <button
                              type="button"
                              onClick={() => sendControl({ action: 'kick', memberId: m.memberId })}
                              className="shrink-0 rounded-full border border-red-400/25 px-2 py-0.5 text-[10px] text-red-300 transition hover:bg-red-950/40"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {you?.isHost && (
                    <div className="space-y-1.5 border-t border-[var(--hairline)] pt-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--brass)]">
                        Host Controls
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => sendControl({ action: 'setHostOnlyControl', enabled: !hostOnlyControl })}
                          className={`rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                            hostOnlyControl
                              ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                              : 'border-[var(--hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          {hostOnlyControl ? 'Host Mode On' : 'Shared Mode'}
                        </button>
                        <button
                          type="button"
                          onClick={() => sendControl({ action: 'setDoodleLock', enabled: !doodleLocked })}
                          className={`rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                            doodleLocked
                              ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                              : 'border-[var(--hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          {doodleLocked ? 'Doodle Locked' : 'Doodle Open'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Inline Notice Banners */}
        {(error || audioError || autoplayBlocked) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--brass-border)] bg-[rgba(24,20,17,0.82)] px-4 py-2 text-xs text-[var(--ink-primary)] backdrop-blur-md">
            <span>
              {autoplayBlocked
                ? 'Your browser paused autoplay — tap to join the room audio in sync.'
                : error ?? audioError}
            </span>
            <div className="flex items-center gap-2">
              {autoplayBlocked && (
                <button
                  type="button"
                  onClick={unlockAudio}
                  className="rounded-full bg-[var(--brass)] px-3 py-1 text-[11px] font-semibold text-[#181411]"
                >
                  Join Audio
                </button>
              )}
              {(error || audioError) && (
                <button type="button" onClick={clearError} className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]">
                  <X size={14} weight="light" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Mobile 3-Screen Swipe Switcher (Vinyl ↔ Lyrics ↔ Lounge) */}
        <div className="mb-2 flex shrink-0 items-center justify-center lg:hidden">
          <nav
            aria-label="Mobile room view"
            className="glass-pill relative grid w-full max-w-[330px] grid-cols-3 rounded-full p-1"
          >
            {(
              [
                { index: 0 as const, label: 'Vinyl', icon: VinylRecord },
                { index: 1 as const, label: 'Lyrics', icon: MusicNotesSimple },
                { index: 2 as const, label: 'Lounge', icon: Queue, badge: upcomingCount + ballotCount + unreadChatCount, pulseGreen: loungePulse },
              ]
            ).map(({ index, label, icon: Icon, badge, pulseGreen }) => (
              <button
                key={label}
                type="button"
                onClick={() => goToMobilePage(index)}
                title={pulseGreen ? loungeTooltip : undefined}
                className={`relative flex items-center justify-center gap-1.5 rounded-full py-1.5 text-[11px] font-medium transition-colors ${
                  mobilePage === index ? 'text-[var(--brass)]' : 'text-[var(--ink-secondary)]'
                }`}
              >
                {mobilePage === index && (
                  <motion.span
                    layoutId="mobile-stage-pill"
                    transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-[var(--brass-soft)] ring-1 ring-[var(--brass-border)]"
                  />
                )}
                <Icon size={13} weight="light" className="relative z-10 shrink-0" />
                <span className="relative z-10">{label}</span>
                {pulseGreen && (
                  <span
                    aria-label="Someone is drawing"
                    className="relative z-10 h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] animate-pulse"
                  />
                )}
                {badge && badge > 0 ? (
                  <span className="font-mono-num relative z-10 rounded-full bg-[rgba(212,180,117,0.2)] px-1.5 text-[9px] text-[var(--brass)]">
                    {badge}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>

        {/* Main Stage: Horizontal Snap Carousel on Mobile (<lg), 3-Column Asymmetric Grid on Desktop (lg+) */}
        <main
          ref={mobileTrackRef}
          onScroll={handleMobileTrackScroll}
          className="no-scrollbar flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden lg:grid lg:min-h-[calc(100dvh-195px)] lg:grid-cols-12 lg:gap-5 lg:overflow-visible"
        >
          {/* Slide 1 / Left: Spinning Vinyl & Album Sleeve Hero Stage */}
          <section className="flex h-full w-full shrink-0 snap-start snap-always flex-col items-center justify-center overflow-y-auto px-2 py-1 lg:col-span-4 lg:h-auto lg:w-auto lg:overflow-visible lg:px-0 lg:py-0">
            <div
              className={`relative flex w-full items-center justify-center ${
                showYoutubeEmbed ? 'max-w-[360px]' : 'max-w-[290px] sm:max-w-[330px] lg:max-w-[340px]'
              }`}
            >
              {/* Peeking spinning vinyl disc (shown for album sleeves) */}
              {!showYoutubeEmbed && (
                <div
                  className={`vinyl-disc absolute right-[-12%] h-[196px] w-[196px] rounded-full sm:right-[-14%] sm:h-[235px] sm:w-[235px] lg:h-[260px] lg:w-[260px] vinyl-spinning ${
                    playback.isPlaying && !locallyPaused ? '' : 'vinyl-paused'
                  }`}
                >
                  <div className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--brass-border)] bg-[#231b16] lg:h-20 lg:w-20">
                    <div className="h-3 w-3 rounded-full bg-[#120f0d] ring-1 ring-[var(--brass)]/40 lg:h-3.5 lg:w-3.5" />
                  </div>
                </div>
              )}

              {/* Tactile foreground sleeve / cinema embed frame */}
              <div
                className={`double-bezel relative z-10 transition-all duration-300 ${
                  showYoutubeEmbed
                    ? 'h-[202px] w-full max-w-[360px] rounded-[1.4rem]'
                    : 'aspect-square w-[212px] rounded-[1.6rem] sm:w-[250px] lg:w-[280px] lg:rounded-[1.8rem]'
                }`}
              >
                <div
                  className={`double-bezel-inner relative flex h-full w-full items-center justify-center overflow-hidden ${
                    showYoutubeEmbed ? 'rounded-[calc(1.4rem-6px)]' : 'rounded-[calc(1.6rem-6px)] lg:rounded-[calc(1.8rem-6px)]'
                  }`}
                >
                  <div
                    ref={ytMountRef}
                    className={showYoutubeEmbed ? 'h-full w-full bg-[#0e0b0a] pointer-events-none' : 'hidden'}
                  />
                  {!showYoutubeEmbed && (
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={track?.id ?? 'empty'}
                        initial={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }}
                        animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                        exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)' }}
                        transition={{ duration: 0.42, ease: [0.32, 0.72, 0, 1] }}
                        className="flex h-full w-full items-center justify-center"
                      >
                        {track?.artworkUrl ? (
                          <img src={resolveArtworkUrl(track.artworkUrl) ?? ''} alt={track.title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex flex-col items-center gap-2.5 px-6 text-center">
                            <VinylRecord size={34} weight="light" className="text-[var(--brass)]/70" />
                            <p className="font-serif-display text-lg text-[var(--ink-muted)]">
                              Ready to spin
                            </p>
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-5 w-full max-w-[320px] text-center lg:mt-8 lg:max-w-[340px] lg:text-left">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--aura-border)] bg-[var(--aura-soft)] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-primary)]">
                {track ? 'Now Playing' : 'Idle Room'}
              </div>
              <h2 className="font-serif-display mt-2.5 truncate text-3xl leading-tight text-[var(--ink-primary)] sm:text-4xl">
                {track?.title ?? 'No track playing'}
              </h2>
              <p className="mt-1 truncate text-sm text-[var(--ink-secondary)]">
                {track ? `${track.artist} · ${track.formatLabel}` : 'Swipe to Lounge to queue or drop audio'}
              </p>
              {track?.uploadedBy && (
                <p className="mt-1 text-[11px] text-[var(--ink-muted)]">Uploaded by {track.uploadedBy}</p>
              )}

              {/* Mobile quick-jump shortcuts */}
              <div className="mt-4 flex items-center justify-center gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => goToMobilePage(1)}
                  className="rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.58)] px-3 py-1 text-[11px] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                >
                  Swipe for Lyrics →
                </button>
                {!track && (
                  <button
                    type="button"
                    onClick={() => {
                      setTab('queue');
                      goToMobilePage(2);
                    }}
                    className="rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-3 py-1 text-[11px] text-[var(--brass)]"
                  >
                    + Add Song
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Slide 2 / Center: Apple Music-Style Syllable-Synced Lyrics Stage */}
          <section className="flex h-full w-full shrink-0 snap-start snap-always px-0.5 lg:col-span-4 lg:h-auto lg:w-auto lg:px-0">
            <div className="glass-panel flex h-full w-full flex-col rounded-[1.75rem] p-4 sm:p-5 lg:min-h-[380px] lg:max-h-[calc(100dvh-195px)] lg:rounded-[2rem]">
              <LyricsPanel />
            </div>
          </section>

          {/* Slide 3 / Right: Social Rail (Queue / Ballot / Chat / Doodle / Log) */}
          <section className="flex h-full w-full shrink-0 snap-start snap-always px-0.5 lg:col-span-4 lg:h-auto lg:w-auto lg:px-0">
            <div className="glass-panel flex h-full w-full flex-col rounded-[1.75rem] p-3.5 sm:p-4 lg:min-h-[420px] lg:max-h-[calc(100dvh-195px)] lg:rounded-[2rem]">
              {/* Tactile Sliding-Pill Segmented Tab Switcher */}
              <nav className="relative mb-3 grid grid-cols-5 gap-1 rounded-full border border-[var(--aura-border)] bg-[rgba(16,8,9,0.58)] p-1">
                {(
                  [
                    { id: 'queue', label: 'Queue', icon: Queue, badge: upcomingCount },
                    { id: 'ballot', label: 'Vote', icon: ListChecks, badge: ballotCount },
                    { id: 'chat', label: 'Chat', icon: ChatCircleText, badge: unreadChatCount > 0 ? unreadChatCount : undefined, pulseGreen: chatAlert, tooltip: chatTooltip },
                    { id: 'doodle', label: 'Draw', icon: PencilLine, pulseGreen: someoneDrawing, tooltip: drawingTooltip },
                    { id: 'history', label: 'Log', icon: ClockCounterClockwise },
                  ] as { id: SideTab; label: string; icon: typeof Queue; badge?: number; pulseGreen?: boolean; tooltip?: string }[]
                ).map(({ id, label, icon: Icon, badge, pulseGreen, tooltip }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    title={pulseGreen ? tooltip : undefined}
                    className={`relative flex min-h-[36px] flex-col items-center justify-center gap-0.5 rounded-full py-1 text-[10px] transition-colors sm:flex-row sm:gap-1.5 sm:py-1.5 sm:text-[11px] ${
                      tab === id ? 'font-semibold text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {tab === id && (
                      <motion.span
                        layoutId="room-rail-tab"
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-[var(--aura-tint)] ring-1 ring-[var(--aura-border)]"
                      />
                    )}
                    <Icon size={12} weight="light" className="relative z-10 shrink-0" />
                    <span className="relative z-10 lg:hidden xl:inline">{label}</span>
                    {pulseGreen && (
                      <span
                        aria-label="Someone is drawing in Doodle Space"
                        className="absolute right-1.5 top-1 z-20 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] animate-pulse sm:static"
                      />
                    )}
                    {badge && badge > 0 ? (
                      <motion.span
                        key={`${id}-${badge}`}
                        initial={{ scale: 1.4 }}
                        animate={{ scale: 1 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                        className="font-mono-num relative z-10 hidden rounded-full bg-[rgba(212,180,117,0.18)] px-1 text-[9px] text-[var(--brass)] sm:inline"
                      >
                        {badge}
                      </motion.span>
                    ) : null}
                  </button>
                ))}
              </nav>

              <div className="min-h-0 flex-1 overflow-hidden">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={tab}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
                    className="h-full"
                  >
                    {tab === 'queue' && <QueuePanel />}
                    {tab === 'ballot' && <BallotPanel />}
                    {tab === 'chat' && <ChatPanel />}
                    {tab === 'doodle' && <DoodleCanvas />}
                    {tab === 'history' && <HistoryPanel />}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </section>
        </main>
      </div>

      {/* Floating Liquid-Glass Confirmation Toast Stack */}
      <div className="pointer-events-none fixed bottom-24 right-5 z-[60] flex flex-col items-end gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 18, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.94 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              onClick={() => dismissToast(t.id)}
              className="glass-pill pointer-events-auto flex max-w-xs cursor-pointer items-center gap-2.5 rounded-2xl border-[var(--brass-border)] px-3.5 py-2.5"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--brass-soft)] text-[var(--brass)]">
                <Check size={12} weight="bold" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--ink-primary)]">{t.title}</p>
                {t.subtitle && <p className="truncate text-[11px] text-[var(--ink-muted)]">{t.subtitle}</p>}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Bottom Compact Mobile Miniplayer (<lg) & Full Desktop Transport Dock (lg+) */}
      <footer className="fixed bottom-[max(10px,env(safe-area-inset-bottom))] left-1/2 z-30 w-[calc(100%-20px)] max-w-[920px] -translate-x-1/2 lg:bottom-4 lg:w-[calc(100%-24px)]">
        {/* Mobile Miniplayer */}
        <div className="glass-pill relative overflow-hidden rounded-[1.45rem] px-3 pt-2 pb-1.5 lg:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (!track) {
                  setTab('queue');
                  goToMobilePage(2);
                } else {
                  goToMobilePage(0);
                }
              }}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[var(--hairline)] bg-[rgba(24,20,17,0.8)]">
                {track?.artworkUrl ? (
                  <img src={resolveArtworkUrl(track.artworkUrl) ?? ''} alt={track.title} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--brass)]/70">
                    <VinylRecord size={18} weight="light" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium leading-tight text-[var(--ink-primary)]">
                  {track?.title ?? 'Ready to spin'}
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[var(--ink-secondary)]">
                  <span className="truncate">{track ? track.artist : 'Tap to search or drop audio'}</span>
                  {track && (
                    <span className="font-mono-num shrink-0 text-[10px] text-[var(--ink-muted)]">
                      · {formatTime(effectivePlayhead)}/{maxDur > 0 ? formatTime(maxDur) : '--:--'}
                    </span>
                  )}
                </p>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={locked || !track}
                onClick={() => sendControl({ action: 'previous' })}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-secondary)] transition hover:text-[var(--ink-primary)] disabled:opacity-35"
                title="Previous"
              >
                <SkipBack size={15} weight="light" />
              </button>
              <motion.button
                whileTap={{ scale: 0.9 }}
                type="button"
                disabled={!track}
                onClick={togglePlayLocalOrRoom}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--brass)] text-[#181411] transition-colors hover:bg-[var(--brass-hover)] disabled:opacity-40"
                title={playback.isPlaying && !locallyPaused ? 'Pause' : 'Play'}
              >
                {playback.isPlaying && !locallyPaused ? <Pause size={15} weight="fill" /> : <Play size={15} weight="fill" />}
              </motion.button>
              <button
                type="button"
                disabled={locked || !track}
                onClick={() => sendControl({ action: 'next' })}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-secondary)] transition hover:text-[var(--ink-primary)] disabled:opacity-35"
                title="Next"
              >
                <SkipForward size={15} weight="light" />
              </button>
              <button
                type="button"
                onClick={() => setShowMobileAudio((v) => !v)}
                className={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
                  showMobileAudio
                    ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                    : 'border-[var(--hairline)] text-[var(--ink-secondary)]'
                }`}
                title="Reactions & Audio"
              >
                <Sparkle size={14} weight="light" />
              </button>
            </div>
          </div>

          {/* Slim bottom scrubbable progress track */}
          <div className="mt-1.5 flex items-center">
            <input
              type="range"
              min={0}
              max={Math.max(1, maxDur)}
              step={0.5}
              value={Math.min(effectivePlayhead, Math.max(1, maxDur))}
              disabled={locked || !track || maxDur <= 0}
              onChange={(e) => setScrubPreview(Number(e.target.value))}
              onPointerUp={(e) => {
                const sec = Number((e.target as HTMLInputElement).value);
                setScrubPreview(null);
                sendControl({ action: 'seek', positionMs: Math.round(sec * 1000) });
              }}
              className="brass-range w-full"
              aria-label="Mobile playback position"
            />
          </div>

          {/* Mobile Reactions + Volume Popover */}
          <AnimatePresence>
            {showMobileAudio && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                className="mt-2 flex flex-col gap-2 border-t border-[var(--hairline)] pt-2"
              >
                <div className="flex items-center justify-between gap-1">
                  {ALLOWED_REACTION_SYMBOLS.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        sendReaction(sym);
                        setShowMobileAudio(false);
                      }}
                      className="flex h-8 flex-1 items-center justify-center rounded-full bg-white/[0.04] text-[var(--ink-secondary)] transition hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                      title={sym}
                    >
                      <ReactionGlyph symbol={sym} size={15} />
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 px-1 pb-0.5">
                  <button
                    type="button"
                    onClick={() => setVolume(volume, !muted)}
                    className="rounded-full p-1 text-[var(--ink-secondary)]"
                    aria-label={muted ? 'Unmute' : 'Mute'}
                  >
                    {muted || volume === 0 ? <SpeakerSlash size={15} weight="light" /> : <SpeakerHigh size={15} weight="light" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => setVolume(Number(e.target.value), false)}
                    className="brass-range flex-1"
                    aria-label="Mobile volume"
                  />
                  {you?.isHost && (
                    <button
                      type="button"
                      onClick={() => {
                        const steps = [0, 3, 6, 9, 12];
                        const next = steps[(steps.indexOf(crossfadeSec) + 1) % steps.length] ?? 6;
                        sendControl({ action: 'setCrossfade', seconds: next });
                      }}
                      className="font-mono-num rounded-full border border-[var(--hairline)] px-2.5 py-0.5 text-[10px] text-[var(--brass)]"
                    >
                      {crossfadeSec === 0 ? 'XF Off' : `XF ${crossfadeSec}s`}
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Desktop Full Floating Transport Pill */}
        <div className="glass-pill hidden items-center justify-between gap-3 rounded-full px-5 py-2.5 lg:flex">
          {/* Transport Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={locked || !track}
              onClick={() => sendControl({ action: 'previous' })}
              className="rounded-full p-1.5 text-[var(--ink-secondary)] transition hover:text-[var(--ink-primary)] disabled:opacity-35"
              title="Previous"
            >
              <SkipBack size={16} weight="light" />
            </button>
            <motion.button
              whileTap={{ scale: 0.9 }}
              whileHover={{ scale: 1.05 }}
              type="button"
              disabled={!track}
              onClick={togglePlayLocalOrRoom}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--brass)] text-[#181411] transition-colors hover:bg-[var(--brass-hover)] disabled:opacity-40"
              title={playback.isPlaying && !locallyPaused ? 'Pause' : 'Play'}
            >
              {playback.isPlaying && !locallyPaused ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
            </motion.button>
            <button
              type="button"
              disabled={locked || !track}
              onClick={() => sendControl({ action: 'next' })}
              className="rounded-full p-1.5 text-[var(--ink-secondary)] transition hover:text-[var(--ink-primary)] disabled:opacity-35"
              title="Next"
            >
              <SkipForward size={16} weight="light" />
            </button>
          </div>

          {/* Synced Progress Scrubber */}
          <div className="flex flex-1 items-center gap-2.5 min-w-[160px]">
            <span className="font-mono-num w-9 text-right text-[11px] text-[var(--ink-secondary)]">
              {formatTime(effectivePlayhead)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, maxDur)}
              step={0.5}
              value={Math.min(effectivePlayhead, Math.max(1, maxDur))}
              disabled={locked || !track || maxDur <= 0}
              onChange={(e) => setScrubPreview(Number(e.target.value))}
              onPointerUp={(e) => {
                const sec = Number((e.target as HTMLInputElement).value);
                setScrubPreview(null);
                sendControl({ action: 'seek', positionMs: Math.round(sec * 1000) });
              }}
              onKeyUp={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  const sec = Number((e.target as HTMLInputElement).value);
                  setScrubPreview(null);
                  sendControl({ action: 'seek', positionMs: Math.round(sec * 1000) });
                }
              }}
              className="brass-range flex-1"
              aria-label="Playback position"
            />
            <span className="font-mono-num w-9 text-[11px] text-[var(--ink-muted)]">
              {maxDur > 0 ? formatTime(maxDur) : '--:--'}
            </span>
          </div>

          {/* Right Utilities: Crossfade badge, Reactions, Volume */}
          <div className="flex items-center gap-2">
            {you?.isHost && (
              <button
                type="button"
                onClick={() => {
                  const steps = [0, 3, 6, 9, 12];
                  const next = steps[(steps.indexOf(crossfadeSec) + 1) % steps.length] ?? 6;
                  sendControl({ action: 'setCrossfade', seconds: next });
                }}
                className="font-mono-num hidden rounded-full border border-[var(--hairline)] px-2.5 py-1 text-[10px] text-[var(--ink-muted)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)] sm:inline-block"
                title="Cycle equal-power crossfade length"
              >
                {crossfadeSec === 0 ? 'XF Off' : `XF ${crossfadeSec}s`}
              </button>
            )}

            {/* Reactions Picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowReactions((v) => !v)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                title="Send room reaction"
              >
                <Sparkle size={14} weight="light" />
              </button>
              {showReactions && (
                <div className="glass-pill absolute bottom-11 right-0 flex items-center gap-1 rounded-full p-1.5">
                  {ALLOWED_REACTION_SYMBOLS.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        sendReaction(sym);
                        setShowReactions(false);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-secondary)] transition hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                      title={sym}
                    >
                      <ReactionGlyph symbol={sym} size={15} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Volume */}
            <div className="hidden items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => setVolume(volume, !muted)}
                className="rounded-full p-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? <SpeakerSlash size={15} weight="light" /> : <SpeakerHigh size={15} weight="light" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => setVolume(Number(e.target.value), false)}
                className="brass-range w-16"
                aria-label="Volume"
              />
            </div>
          </div>
        </div>
      </footer>
      <RoomSettingsModal
        target={
          showSettings
            ? {
                code: storeCode,
                name: roomName,
                description: roomDescription,
                isPublic,
                hasPassword,
                hostOnlyControl,
                doodleLocked,
                autoplayEnabled,
                crossfadeSec,
                maxMembers,
              }
            : null
        }
        onClose={() => setShowSettings(false)}
        onDeleted={onLeave}
      />
    </div>
  );
}
