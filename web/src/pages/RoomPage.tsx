import { useEffect, useState } from 'react';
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
import { MeshBackdrop } from '../components/MeshBackdrop';
import { LyricsPanel } from '../components/LyricsPanel';
import { QueuePanel } from '../components/QueuePanel';
import { BallotPanel } from '../components/BallotPanel';
import { ChatPanel } from '../components/ChatPanel';
import { DoodleCanvas } from '../components/DoodleCanvas';
import { HistoryPanel } from '../components/HistoryPanel';
import { RoomSettingsModal } from '../components/RoomSettingsModal';
import { ReactionGlyph, ReactionOverlay } from '../components/ReactionOverlay';
import { resolveArtworkUrl } from '../config';

type SideTab = 'queue' | 'ballot' | 'chat' | 'doodle' | 'history';

export function RoomPage({ code, onLeave }: { code: string; onLeave: () => void }) {
  const roomName = useRoomStore((s) => s.roomName);
  const roomDescription = useRoomStore((s) => s.roomDescription);
  const isPublic = useRoomStore((s) => s.isPublic);
  const ownerUserId = useRoomStore((s) => s.ownerUserId);
  const authUserId = useRoomStore((s) => s.authUser?.id ?? null);
  const autoplayEnabled = useRoomStore((s) => s.autoplayEnabled);
  const storeCode = useRoomStore((s) => s.code);
  const you = useRoomStore((s) => s.you);
  const members = useRoomStore((s) => s.members);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const crossfadeSec = useRoomStore((s) => s.crossfadeSec);
  const playback = useRoomStore((s) => s.playback);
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
  const [copied, setCopied] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [showAmbient, setShowAmbient] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [joinPromptName, setJoinPromptName] = useState(displayName || '');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);

  // Resume session on refresh if tab has matching token
  useEffect(() => {
    if (!storeCode || storeCode.toUpperCase() !== code.toUpperCase()) {
      tryResumeSession(code);
    }
  }, [code, storeCode, tryResumeSession]);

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
        setShowAmbient(false);
        setShowSettings(false);
        return;
      }

      if (isEditable || showSettings) return;

      if (e.key === '/') {
        e.preventDefault();
        setTab('queue');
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
      await joinRoom(code, finalName);
    } catch (err) {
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
          {joinError && <p className="mt-2.5 text-xs text-red-300">{joinError}</p>}
          <button
            type="submit"
            disabled={joinBusy}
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

      {/* Main Content Container */}
      <div className="relative z-10 flex min-h-[100dvh] flex-col px-4 pt-4 pb-28 md:px-7 md:pt-5">
        {/* Top Floating Minimal Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                leaveRoom();
                onLeave();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.6)] text-[var(--ink-secondary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)]"
              title="Leave room"
            >
              <ArrowLeft size={15} weight="light" />
            </button>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5">
                <span className="brand-wordmark hidden text-[11px] text-[var(--brass)] sm:inline">AFTERHOURS</span>
                <h1 className="font-serif-display truncate text-2xl leading-none text-[var(--ink-primary)] md:text-3xl">
                  {roomName || 'Late Checkout'}
                </h1>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="font-mono-num flex items-center gap-1 rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.5)] px-2 py-0.5 text-[10px] tracking-[0.08em] text-[var(--brass)] transition hover:border-[var(--brass-border)]"
                  title="Copy invite link"
                >
                  {copied ? <Check size={10} weight="bold" /> : <Copy size={10} weight="light" />}
                  {copied ? 'Copied Link' : storeCode}
                </button>
                <span className="font-mono-num flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      connection === 'live' && clockSynced ? 'bg-[var(--brass)]' : 'bg-[var(--ink-muted)]'
                    }`}
                  />
                  {syncLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Room Settings / CRUD button (owner or host on unowned rooms) */}
            {((ownerUserId && ownerUserId === authUserId) || (!ownerUserId && you?.isHost)) && (
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                title="Edit or delete room"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.62)] text-[var(--ink-secondary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
              >
                <SlidersHorizontal size={14} weight="light" />
              </button>
            )}

            {/* Host / Shared Mode toggle */}
            {you?.isHost ? (
              <button
                type="button"
                onClick={() => sendControl({ action: 'setHostOnlyControl', enabled: !hostOnlyControl })}
                className="flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.62)] px-3 py-1.5 text-[11px] text-[var(--ink-secondary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
              >
                {hostOnlyControl ? <LockSimple size={12} weight="light" /> : <LockSimpleOpen size={12} weight="light" />}
                <span>{hostOnlyControl ? 'Host Mode' : 'Shared Mode'}</span>
              </button>
            ) : (
              <span className="flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.5)] px-3 py-1.5 text-[11px] text-[var(--ink-muted)]">
                {hostOnlyControl ? <LockSimple size={12} weight="light" /> : <LockSimpleOpen size={12} weight="light" />}
                {hostOnlyControl ? 'Host Controls' : 'Shared'}
              </span>
            )}

            {/* Ambient Bed Toggle */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAmbient((v) => !v)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] backdrop-blur-md transition ${
                  ambientMode !== 'off'
                    ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                    : 'border-[var(--hairline)] bg-[rgba(24,20,17,0.62)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {ambientMode === 'rain' ? <CloudRain size={13} weight="light" /> : <VinylRecord size={13} weight="light" />}
                <span className="hidden sm:inline">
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

            {/* Live Member Presence Avatar Stack */}
            <div className="flex items-center -space-x-2" title={`${connectedMembers.length} listening now`}>
              {connectedMembers.slice(0, 5).map((m) => (
                <span
                  key={m.memberId}
                  title={`${m.displayName}${m.isHost ? ' (Host)' : ''}`}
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

        {/* Main 3-Zone Asymmetric Stage */}
        <main className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-12 lg:min-h-[calc(100dvh-195px)]">
          {/* Left: Spinning Vinyl & Album Sleeve Hero Stage */}
          <section className="flex flex-col items-center justify-center py-4 lg:col-span-4 lg:py-0">
            <div className="relative flex w-full max-w-[340px] items-center justify-center">
              {/* Peeking spinning vinyl disc */}
              <div
                className={`vinyl-disc absolute right-[-14%] h-[230px] w-[230px] rounded-full sm:h-[260px] sm:w-[260px] vinyl-spinning ${
                  playback.isPlaying && !locallyPaused ? '' : 'vinyl-paused'
                }`}
              >
                <div className="absolute left-1/2 top-1/2 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--brass-border)] bg-[#231b16]">
                  <div className="h-3.5 w-3.5 rounded-full bg-[#120f0d] ring-1 ring-[var(--brass)]/40" />
                </div>
              </div>

              {/* Tactile foreground record sleeve with smooth track switch transition */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={track?.id ?? 'empty'}
                  initial={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }}
                  animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)' }}
                  transition={{ duration: 0.42, ease: [0.32, 0.72, 0, 1] }}
                  className="double-bezel relative z-10 aspect-square w-[250px] rounded-[1.8rem] sm:w-[280px]"
                >
                  <div className="double-bezel-inner flex h-full w-full items-center justify-center overflow-hidden rounded-[calc(1.8rem-6px)]">
                    {track?.artworkUrl ? (
                      <img src={resolveArtworkUrl(track.artworkUrl) ?? ''} alt={track.title} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex flex-col items-center gap-3 px-6 text-center">
                        <VinylRecord size={36} weight="light" className="text-[var(--brass)]/70" />
                        <p className="font-serif-display text-lg text-[var(--ink-muted)]">
                          Ready to spin
                        </p>
                      </div>
                    )}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="mt-8 w-full max-w-[340px] text-center lg:text-left">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(24,20,17,0.55)] px-2.5 py-0.5 text-[10px] uppercase tracking-[0.14em] text-[var(--brass)]">
                {track ? track.formatLabel : 'Idle Room'}
              </div>
              <h2 className="font-serif-display mt-2.5 truncate text-3xl leading-tight text-[var(--ink-primary)]">
                {track?.title ?? 'No track playing'}
              </h2>
              <p className="mt-1 truncate text-sm text-[var(--ink-secondary)]">
                {track ? track.artist : 'Search a song or drop a file in Queue'}
              </p>
              {track?.uploadedBy && (
                <p className="mt-1 text-[11px] text-[var(--ink-muted)]">Uploaded by {track.uploadedBy}</p>
              )}
            </div>
          </section>

          {/* Center: Apple Music-Style Syllable-Synced Lyrics Stage */}
          <section className="glass-panel flex min-h-[380px] flex-col rounded-[2rem] p-5 lg:col-span-4 lg:max-h-[calc(100dvh-195px)]">
            <LyricsPanel />
          </section>

          {/* Right: Social Rail (Queue / Ballot / Chat / Doodle) */}
          <section className="glass-panel flex min-h-[420px] flex-col rounded-[2rem] p-4 lg:col-span-4 lg:max-h-[calc(100dvh-195px)]">
            {/* Tactile Sliding-Pill Segmented Tab Switcher */}
            <nav className="relative mb-3 grid grid-cols-5 gap-0.5 rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.65)] p-1">
              {(
                [
                  { id: 'queue', label: 'Queue', icon: Queue, badge: upcomingCount },
                  { id: 'ballot', label: 'Vote', icon: ListChecks, badge: ballotCount },
                  { id: 'chat', label: 'Chat', icon: ChatCircleText },
                  { id: 'doodle', label: 'Doodle', icon: PencilLine },
                  { id: 'history', label: 'Log', icon: ClockCounterClockwise },
                ] as { id: SideTab; label: string; icon: typeof Queue; badge?: number }[]
              ).map(({ id, label, icon: Icon, badge }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`relative flex items-center justify-center gap-1 rounded-full py-1.5 text-[10px] transition-colors sm:text-[11px] ${
                    tab === id ? 'text-[var(--brass)]' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {tab === id && (
                    <motion.span
                      layoutId="room-rail-tab"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-[var(--brass-soft)] ring-1 ring-[var(--brass-border)]"
                    />
                  )}
                  <Icon size={12} weight="light" className="relative z-10 shrink-0" />
                  <span className="relative z-10 hidden xl:inline">{label}</span>
                  {badge && badge > 0 ? (
                    <motion.span
                      key={`${id}-${badge}`}
                      initial={{ scale: 1.4 }}
                      animate={{ scale: 1 }}
                      transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                      className="font-mono-num relative z-10 rounded-full bg-[rgba(212,180,117,0.18)] px-1 text-[9px] text-[var(--brass)]"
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

      {/* Bottom Floating Liquid-Glass Transport Pill */}
      <footer className="fixed bottom-4 left-1/2 z-30 w-[calc(100%-24px)] max-w-[920px] -translate-x-1/2">
        <div className="glass-pill flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-2.5 md:flex-nowrap md:rounded-full md:px-5">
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
                hostOnlyControl,
                autoplayEnabled,
                crossfadeSec,
              }
            : null
        }
        onClose={() => setShowSettings(false)}
        onDeleted={onLeave}
      />
    </div>
  );
}
