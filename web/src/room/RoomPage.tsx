import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowLeft,
  ChatCircle,
  Check,
  GearSix,
  LinkSimple,
  MicrophoneStage,
  Playlist,
  ScribbleLoop,
  SlidersHorizontal,
  VinylRecord,
  Sparkle,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { formatRoomCode } from '@afterhours/shared';
import { apiUrl } from '../config';
import { youtubeEmbed } from '../audio/youtubeEmbed';
import { Button, Cover, IconButton, LosslessBadge, TextField, trackQuality } from '../components/ui';
import { PrefsSheet } from '../components/PrefsSheet';
import { ThemeButton } from '../components/ThemeButton';
import { RoomSettingsSheet } from '../components/RoomSettingsSheet';
import { useIsWide, useLocked } from '../lib/hooks';
import { useRoomLight } from '../lib/light';
import { langOf, splitTitle } from '../lib/titles';
import { usePrefs } from '../lib/prefs';
import { seatIn } from '../lib/seats';
import { switchVersion, useNewVersion } from '../lib/version';
import { useRoomStore } from '../state/useRoomStore';
import { ChatPanel } from './ChatPanel';
import { DrawPanel } from './DrawPanel';
import { LyricsView } from './LyricsView';
import { NeedleDrop } from './NeedleDrop';
import { Tour, tourSeen } from './Tour';
import { People } from './People';
import { PocketButton, PocketMode } from './PocketMode';
import { isTouchPhone, useComeBack, useGoDark, useLockScreen, useOutlasted, useStayAwake, useStopsWithScreen } from './phone';
import { QueuePanel, useUploads } from './QueuePanel';
import { Sleeve3D } from './Sleeve3D';
import { AmbientButton, LyricsButton, PlayButton, Reactions, Scrubber, SkipButtons, Volume } from './Transport';

type Side = 'queue' | 'chat' | 'draw';
type View = 'now' | 'lyrics' | Side;

const sameRoom = (a: string | null, b: string) => a?.toUpperCase() === b.toUpperCase();

export function RoomPage({ code, onLeave }: { code: string; onLeave: () => void }) {
  const joined = useRoomStore((s) => sameRoom(s.code, code));
  const tryResumeSession = useRoomStore((s) => s.tryResumeSession);
  const [resuming, setResuming] = useState(() => !joined);
  /** A refresh puts you back where you were. Anything else is walking in. */
  const resumed = useRef(false);

  useEffect(() => {
    if (joined) {
      setResuming(false);
      return;
    }
    if (!tryResumeSession(code)) {
      setResuming(false);
      return;
    }
    resumed.current = true;
    // The saved session may have expired, so fall back to the door.
    const t = setTimeout(() => {
      resumed.current = false;
      setResuming(false);
    }, 2500);
    return () => clearTimeout(t);
  }, [code, joined, tryResumeSession]);

  if (joined) return <Room code={code} onLeave={onLeave} walkingIn={!resumed.current} />;
  if (resuming) return <div className="min-h-dvh bg-field" aria-busy="true" />;
  return <Door code={code} onLeave={onLeave} />;
}

function Door({ code, onLeave }: { code: string; onLeave: () => void }) {
  const joinRoom = useRoomStore((s) => s.joinRoom);
  const savedName = useRoomStore((s) => s.displayName);
  const setDisplayName = useRoomStore((s) => s.setDisplayName);
  const notice = useRoomStore((s) => s.error);
  const clearError = useRoomStore((s) => s.clearError);
  const [name, setName] = useState(savedName);
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [info, setInfo] = useState<{ name?: string; missing?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Get YouTube's player ready while they type their name, so the song starts sooner.
  useEffect(() => youtubeEmbed.warmUp(), []);

  useEffect(() => {
    let live = true;
    fetch(apiUrl(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`))
      .then(async (r) => {
        if (!live) return;
        if (r.status === 404) setInfo({ missing: true });
        else if (r.ok) {
          const d = (await r.json()) as { hasPassword?: boolean; name?: string };
          if (!live) return;
          // Someone who has been let in before does not have to say the password again.
          setNeedsPassword(Boolean(d.hasPassword) && !seatIn(code));
          setInfo({ name: d.name });
        }
      })
      .catch(() => {
        // Joining reports connection problems itself
      });
    return () => {
      live = false;
    };
  }, [code]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setError(null);
    setBusy(true);
    try {
      const finalName = name.trim() || 'Listener';
      setDisplayName(finalName);
      await joinRoom(code, finalName, password || undefined);
    } catch (err) {
      const kind = (err as { code?: string }).code;
      if (kind === 'password_required' || kind === 'invalid_password') setNeedsPassword(true);
      setError(
        kind === 'invalid_password'
          ? 'That password is wrong. Try again.'
          : err instanceof Error
            ? err.message
            : 'Could not get into the room.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="worn relative flex min-h-dvh items-center justify-center overflow-hidden bg-field p-7"
    >
      <div aria-hidden="true" className="vinyl absolute -right-[22vmin] -bottom-[34vmin] h-[120vmin] w-[120vmin]">
        <span className="absolute inset-[32%] rounded-full bg-accent ring-3 ring-cream" />
      </div>
      <span className="sheet-edge" />
      <form
        onSubmit={submit}
        className="paper cast relative w-full max-w-md p-9 outline-[1.5px] -outline-offset-8 outline-rule sm:p-12"
      >
        {info.missing ? (
          <>
            <h1 className="display text-[2.6rem]">That room is gone</h1>
            <p className="mt-4 text-lg text-ink-2">
              No room has the code {formatRoomCode(code)}. Check the link, or start a new one.
            </p>
            <Button size="lg" className="mt-7 w-full" onClick={onLeave}>
              Go to the home page
            </Button>
          </>
        ) : (
          <>
            <h1 className="display text-[2.6rem]">{info.name ? `${info.name} is open` : 'You are invited'}</h1>
            <p className="mt-4 text-lg text-ink-2">Say who you are and you'll drop in right where the song is.</p>
            <div className="mt-7 space-y-4">
              <TextField label="Your name" autoFocus maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder="Listener" />
              {needsPassword && (
                <TextField label="Room password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              )}
            </div>
            {(error ?? notice) && (
              <p role="alert" className="mt-4 text-base text-danger">
                {error ?? notice}
              </p>
            )}
            <Button type="submit" size="lg" busy={busy} className="mt-6 w-full">
              Go in
            </Button>
            <Button kind="quiet" className="mt-3 w-full" onClick={onLeave}>
              Not now
            </Button>
          </>
        )}
      </form>
    </div>
  );
}

/** Long titles get smaller type instead of being cut off. */
function titleSize(title: string, compact: boolean): string {
  const n = title.length;
  if (compact) return n < 14 ? '2.6rem' : n < 26 ? '2.05rem' : n < 44 ? '1.7rem' : '1.4rem';
  return n < 11
    ? 'clamp(3.25rem, 6.6vw, 7rem)'
    : n < 22
      ? 'clamp(2.6rem, 4.9vw, 5.25rem)'
      : n < 40
        ? 'clamp(2.1rem, 3.5vw, 3.9rem)'
        : 'clamp(1.75rem, 2.6vw, 2.75rem)';
}

function NowTitle({ compact }: { compact: boolean }) {
  const track = useRoomStore((s) => s.playback.track);
  const wantBest = usePrefs((s) => s.quality === 'best');
  if (!track) {
    return (
      <div>
        <h1 className="display" style={{ fontSize: titleSize('Quiet in here', compact) }}>
          Quiet in here
        </h1>
        <p className="mt-3 text-xl text-ink-2">Find a song and it starts for everyone.</p>
      </div>
    );
  }
  const quality = trackQuality(track, wantBest);
  const { title, note } = splitTitle(track.title);
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={track.id}
        initial={{ opacity: 0, y: 22 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -14, transition: { duration: 0.2 } }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      >
        <h1 lang={langOf(title)} className="display line-clamp-3 pb-[0.1em]" style={{ fontSize: titleSize(title, compact) }}>
          {title}
        </h1>
        {note && <p className={`aside text-ink-2 ${compact ? 'text-lg' : 'text-2xl'}`}>{note}</p>}
        <p className={`mt-2 line-clamp-2 text-ink-2 ${compact ? 'text-base' : 'text-lg xl:text-xl'}`}>{track.artist}</p>
        {quality.lossless && (
          <p className={`mt-2 flex ${compact ? 'max-lg:justify-center' : ''}`}>
            <LosslessBadge text={quality.text} />
          </p>
        )}
      </motion.div>
    </AnimatePresence>
  );
}

function Notices() {
  const error = useRoomStore((s) => s.error);
  const audioError = useRoomStore((s) => s.audioError);
  const blocked = useRoomStore((s) => s.autoplayBlocked);
  const connection = useRoomStore((s) => s.connection);
  const unlockAudio = useRoomStore((s) => s.unlockAudio);
  const clearError = useRoomStore((s) => s.clearError);
  const newVersion = useNewVersion();
  const [later, setLater] = useState(false);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    // A short drop heals by itself, so only mention longer ones.
    if (connection === 'live') {
      setLost(false);
      return;
    }
    const t = setTimeout(() => setLost(true), 2500);
    return () => clearTimeout(t);
  }, [connection]);

  const trouble = blocked
    ? 'Your browser is holding the sound back.'
    : lost
      ? 'Lost the room. Getting you back in.'
      : (error ?? audioError);
  const offer = !trouble && newVersion && !later;
  const text = trouble ?? (offer ? 'A newer Afterhours is ready.' : null);
  return (
    <AnimatePresence>
      {text && (
        <motion.div
          role="status"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="relative z-20 shrink-0 overflow-hidden"
        >
          <div className="mx-4 mb-4 paper flex min-h-13 items-center gap-3 rounded-plate border-[1.5px] border-rule py-1.5 pr-1.5 pl-4 lg:mx-8">
            {offer ? <Sparkle size={22} weight="fill" className="shrink-0" /> : <WarningCircle size={22} weight="fill" className="shrink-0" />}
            <p className="flex-1 text-base font-medium">{text}</p>
            {blocked ? (
              <Button size="sm" onClick={unlockAudio}>
                Turn sound on
              </Button>
            ) : offer ? (
              <>
                <Button size="sm" onClick={switchVersion}>
                  Switch now
                </Button>
                <IconButton label="Later" size={40} onClick={() => setLater(true)}>
                  <X size={20} />
                </IconButton>
              </>
            ) : (
              !lost &&
              error && (
                <IconButton label="Dismiss" size={40} onClick={clearError}>
                  <X size={20} />
                </IconButton>
              )
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Toasts({ wide }: { wide: boolean }) {
  const toasts = useRoomStore((s) => s.toasts);
  const dismiss = useRoomStore((s) => s.dismissToast);
  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed z-40 flex flex-col gap-2 ${wide ? 'bottom-6 left-6 items-start' : 'inset-x-4 bottom-40 items-center'}`}
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.button
            key={t.id}
            layout
            type="button"
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => dismiss(t.id)}
            className={`paper pointer-events-auto max-w-sm rounded-plate border-[1.5px] border-rule px-5 py-3 text-left ${
              t.tone === 'error' ? '!border-l-8 !border-l-accent' : ''
            }`}
          >
            <span className="font-serif block truncate text-base">{t.title}</span>
            {t.subtitle && <span className="block truncate text-sm text-ink-3">{t.subtitle}</span>}
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}

function Room({ code, onLeave, walkingIn }: { code: string; onLeave: () => void; walkingIn: boolean }) {
  const wide = useIsWide();
  const [arriving, setArriving] = useState(walkingIn);
  const locked = useLocked();
  const track = useRoomStore((s) => s.playback.track);
  const playing = useRoomStore((s) => s.playback.isPlaying && !s.locallyPaused);
  const hasLyrics = useRoomStore((s) => Boolean(s.lyrics?.ttml));
  const upcoming = useRoomStore((s) => Math.max(0, s.queue.items.length - Math.max(0, s.queue.index + 1)));
  const unread = useRoomStore((s) => s.unreadChatCount);
  const someoneDrawing = useRoomStore((s) => Object.keys(s.doodleDrawingNames).length > 0);
  const someoneTyping = useRoomStore((s) => Object.keys(s.typingNames).length > 0);
  const roomName = useRoomStore((s) => s.roomName);
  const mood = useRoomStore((s) => s.roomDescription);
  const canManage = useRoomStore((s) =>
    Boolean(s.you?.startedRoom) || (s.ownerUserId && s.you?.startedRoom === undefined ? s.ownerUserId === s.authUser?.id : Boolean(s.you?.isHost)),
  );
  // Someone standing in as host looks after the music, not the keys. Older servers do not say.
  const startedRoom = useRoomStore((s) => s.you?.startedRoom ?? true);
  const leaveRoom = useRoomStore((s) => s.leaveRoom);
  const pushToast = useRoomStore((s) => s.pushToast);
  const setChatVisible = useRoomStore((s) => s.setChatVisible);
  const { upload } = useUploads();

  const [side, setSide] = useState<Side>('queue');
  const [view, setView] = useState<View>('now');
  const [wantLyrics, setWantLyrics] = useState(true);
  const [copied, setCopied] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [dropping, setDropping] = useState(false);
  /** The black screen: 'tapped' by the button, or 'left' when the phone was put down. */
  const [pocket, setPocket] = useState<'tapped' | 'left' | null>(null);
  const wantsDark = usePrefs((s) => s.goDark);
  const [touring, setTouring] = useState(() => !tourSeen());
  const stopsWithScreen = useStopsWithScreen();
  const embed = useRef<HTMLDivElement | null>(null);
  const lyricsOpen = wide && wantLyrics && hasLyrics;
  const activeSide: Side = wide ? side : view === 'chat' || view === 'draw' ? view : 'queue';

  useRoomLight(track?.artworkUrl);
  useLockScreen();
  useComeBack();
  // Once the music has been over for a while, let the phone go to sleep like any other time.
  const finished = useOutlasted(Boolean(pocket) && !playing, 5 * 60_000);
  useStayAwake(pocket ? !finished : playing && stopsWithScreen && isTouchPhone());
  // Not while someone may be reading: lyrics, chat and the drawing stay lit.
  useGoDark(
    wantsDark && isTouchPhone() && playing && stopsWithScreen && !pocket && !touring && !arriving && !wide && (view === 'now' || view === 'queue'),
    () => setPocket('left'),
  );

  useEffect(() => {
    youtubeEmbed.attachContainer(embed.current);
    return () => youtubeEmbed.attachContainer(null);
  }, []);

  const chatOpen = wide ? side === 'chat' : view === 'chat';
  useEffect(() => {
    setChatVisible(chatOpen);
    return () => setChatVisible(false);
  }, [chatOpen, setChatVisible]);

  useEffect(() => {
    document.title = track ? `${splitTitle(track.title).title} in ${roomName || 'Afterhours'}` : roomName || 'Afterhours';
    return () => {
      document.title = 'Afterhours';
    };
  }, [track, roomName]);

  useShortcuts({
    onSearch: () => {
      setSide('queue');
      setView('queue');
      requestAnimationFrame(() => document.getElementById('song-search')?.focus());
    },
    onSide: (s) => {
      setSide(s);
      setView(s);
    },
    paused: showPrefs || showSettings || touring,
  });

  const invite = async () => {
    const url = `${window.location.origin}/room/${code.toUpperCase()}`;
    try {
      if (!wide && navigator.share) {
        await navigator.share({ title: roomName || 'Afterhours', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      pushToast({ title: 'Link copied', subtitle: 'Send it to whoever should be here' });
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      // Closing the share menu is not a failure
      if ((err as Error).name !== 'AbortError') pushToast({ title: `Room code: ${formatRoomCode(code)}`, subtitle: url });
    }
  };

  const settings = useRoomStore(
    useShallow((s) => ({
      name: s.roomName,
      description: s.roomDescription,
      isPublic: s.isPublic,
      hasPassword: s.hasPassword,
      hostOnlyControl: s.hostOnlyControl,
      doodleLocked: s.doodleLocked,
      autoplayEnabled: s.autoplayEnabled,
      crossfadeSec: s.crossfadeSec,
      maxMembers: s.maxMembers,
    })),
  );

  return (
    <div
      className="fixed inset-0 flex flex-col overflow-hidden bg-field lg:flex-row"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) setDropping(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
    >
      {/* YouTube songs are played by YouTube's own player in each listener's browser. It sits
          here, behind the room, and the cover is what people see. One box for both layouts,
          so turning a tablet never interrupts the song. */}
      <div ref={embed} aria-hidden="true" inert className="pointer-events-none absolute top-0 left-0 h-[200px] w-[200px] overflow-hidden" />
      <div className="worn relative flex min-h-0 min-w-0 flex-1 flex-col bg-field lg:px-3 lg:py-3">
        <span className="sheet-edge max-lg:border-b-0" />
        <header className="relative flex items-center gap-2 px-4 pt-4 pb-3 lg:px-9 lg:pt-8 lg:pb-3">
          <IconButton
            label="Leave the room"
            onClick={() => {
              leaveRoom();
              onLeave();
            }}
          >
            <ArrowLeft size={24} />
          </IconButton>
          <div className="min-w-0 flex-1">
            <p lang={langOf(roomName)} className="font-serif truncate text-lg leading-tight lg:text-2xl">
              {roomName}
            </p>
            {mood && (
              <p lang={langOf(mood)} className="aside truncate text-sm text-ink-3">
                {mood}
              </p>
            )}
          </div>
          <Button kind="outline" size={wide ? 'md' : 'sm'} onClick={() => void invite()} aria-label="Copy the invite link" data-tour="code">
            {copied ? <Check size={20} weight="bold" /> : <LinkSimple size={20} weight="bold" className="max-sm:hidden" />}
            <span className="nums tracking-wider">{formatRoomCode(code)}</span>
          </Button>
          {wide && <ThemeButton />}
          <IconButton label="Sound, sources and light" onClick={() => setShowPrefs(true)}>
            <SlidersHorizontal size={23} />
          </IconButton>
          {canManage && (
            <IconButton label="Room settings" onClick={() => setShowSettings(true)}>
              <GearSix size={23} />
            </IconButton>
          )}
        </header>

        <Notices />

        {wide ? (
          <>
            <div className="relative flex min-h-0 flex-1 items-center gap-[4vw] px-10 xl:px-14">
              <motion.div
                layout
                transition={{ type: 'spring', stiffness: 120, damping: 22 }}
                className={lyricsOpen ? 'flex w-[36%] max-w-[420px] shrink-0 flex-col gap-7' : 'flex w-full items-center gap-[4%]'}
              >
                <motion.div
                  layout
                  transition={{ type: 'spring', stiffness: 120, damping: 22 }}
                  className="shrink-0"
                  style={{ width: lyricsOpen ? 'min(100%, 50vh)' : 'min(52%, 72vh)' }}
                >
                  {/* The sleeve leaves room on its right for the disc to slide out */}
                  <div className="w-[73%]">
                    <Sleeve3D track={track} playing={playing} />
                  </div>
                </motion.div>
                <motion.div layout="position" className="min-w-0 flex-1">
                  <NowTitle compact={lyricsOpen} />
                  <div className={lyricsOpen ? 'mt-5 -ml-2' : 'mt-8 -ml-2'}>
                    <People onInvite={() => void invite()} />
                  </div>
                </motion.div>
              </motion.div>
              {lyricsOpen && (
                <motion.div
                  initial={{ opacity: 0, x: 40 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full min-w-0 flex-1"
                >
                  <LyricsView />
                </motion.div>
              )}
            </div>
            <footer className="relative px-10 pt-2 pb-8 xl:px-14">
              <Scrubber />
              {/* Narrow windows get two lines, so no button is ever cut off. */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 xl:grid xl:grid-cols-[1fr_auto_1fr]">
                <div className="flex items-center gap-1">
                  <Volume />
                  <AmbientButton />
                  <LyricsButton showing={wantLyrics} onToggle={() => setWantLyrics((v) => !v)} />
                </div>
                <div className="flex justify-center max-xl:order-first max-xl:w-full">
                  <SkipButtons>
                    <PlayButton />
                  </SkipButtons>
                </div>
                <div className="flex justify-end">
                  <Reactions />
                </div>
              </div>
            </footer>
          </>
        ) : (
          <div className="relative min-h-0 flex-1">
            <div
              className={`absolute inset-0 flex flex-col px-6 pb-3 text-center transition-opacity duration-300 ${
                view === 'now' ? '' : 'pointer-events-none invisible opacity-0'
              }`}
            >
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <div style={{ width: 'min(66vw, 34dvh)', marginRight: playing ? '14%' : 0 }} className="transition-[margin] duration-700">
                  <Sleeve3D track={track} playing={playing} />
                </div>
              </div>
              <div className="pt-4">
                <NowTitle compact />
              </div>
              <div className="pt-4">
                <Scrubber />
              </div>
              <div data-tour="play" className="grid grid-cols-[1fr_auto_1fr] items-center pt-1">
                <span>{stopsWithScreen && playing && <PocketButton onClick={() => setPocket('tapped')} />}</span>
                <SkipButtons size={60}>
                  <PlayButton size={72} />
                </SkipButtons>
              </div>
              <div className="flex justify-center pt-2">
                <Reactions />
              </div>
              <div className="flex justify-center overflow-x-clip pt-1">
                <People onInvite={() => void invite()} />
              </div>
            </div>
            {view === 'lyrics' && (
              <div className="absolute inset-0 px-5">
                <LyricsView />
              </div>
            )}
            {(view === 'queue' || view === 'chat' || view === 'draw') && (
              <div className="paper absolute inset-0 z-10 pt-3">
                <SidePanel side={activeSide} />
              </div>
            )}
          </div>
        )}

        {!wide && view !== 'now' && track && (
          <div className="paper relative z-10 flex items-center gap-1 border-t-[1.5px] border-rule px-3 pt-2">
            <button type="button" onClick={() => setView('now')} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left" aria-label="Open the player">
              <Cover url={track.artworkUrl} size={44} />
              <span className="min-w-0">
                <span lang={langOf(track.title)} className="font-serif block truncate text-base leading-tight">
                  {splitTitle(track.title).title}
                </span>
                <span className="block truncate text-sm text-ink-3">{track.artist}</span>
              </span>
            </button>
            {locked ? <PlayButton size={46} /> : <SkipButtons size={42}><PlayButton size={46} /></SkipButtons>}
          </div>
        )}

        {!wide && (
          <nav aria-label="Room" className="paper relative z-10 grid grid-cols-5 px-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            <NavItem Icon={VinylRecord} label="Now" on={view === 'now'} onClick={() => setView('now')} />
            <NavItem Icon={MicrophoneStage} label="Lyrics" on={view === 'lyrics'} onClick={() => setView('lyrics')} />
            <NavItem Icon={Playlist} label="Queue" on={view === 'queue'} count={upcoming} onClick={() => setView('queue')} />
            <NavItem Icon={ChatCircle} label="Chat" on={view === 'chat'} count={unread} dot={someoneTyping} onClick={() => setView('chat')} />
            <NavItem Icon={ScribbleLoop} label="Draw" on={view === 'draw'} dot={someoneDrawing} onClick={() => setView('draw')} />
          </nav>
        )}
      </div>

      {wide && (
        <aside className="paper relative flex w-[380px] shrink-0 flex-col xl:w-[430px]">
          <div role="tablist" aria-label="Room panel" className="mx-5 mt-5 mb-4 flex gap-6 border-b-[1.5px] border-rule">
            {(
              [
                { id: 'queue', label: 'Queue', count: upcoming },
                { id: 'chat', label: 'Chat', count: unread, dot: someoneTyping && side !== 'chat' },
                { id: 'draw', label: 'Draw', dot: someoneDrawing },
              ] as { id: Side; label: string; count?: number; dot?: boolean }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={side === t.id}
                aria-controls="room-panel"
                onClick={() => setSide(t.id)}
                className={`font-serif relative flex h-12 items-center gap-2 text-xl transition ${
                  side === t.id ? 'text-ink after:absolute after:inset-x-0 after:-bottom-[3px] after:h-[5px] after:bg-accent' : 'text-ink-3 hover:text-ink'
                }`}
              >
                {t.label}
                {t.count ? <span className="nums font-sans text-sm text-ink-3">{t.count}</span> : null}
                {t.dot && <span className="h-2.5 w-2.5 rounded-full bg-accent" title={t.id === 'chat' ? 'Someone is typing' : 'Someone is drawing'} />}
              </button>
            ))}
          </div>
          <div id="room-panel" role="tabpanel" aria-labelledby={`tab-${side}`} className="min-h-0 flex-1">
            <SidePanel side={side} />
          </div>
        </aside>
      )}

      {arriving && <NeedleDrop onDone={() => setArriving(false)} />}
      {touring && !arriving && (
        <Tour
          onGo={(place) => {
            if (place !== 'now') setSide(place);
            setView(place);
          }}
          onClose={() => setTouring(false)}
        />
      )}
      {pocket && <PocketMode byItself={pocket === 'left'} onClose={() => setPocket(null)} />}
      <Toasts wide={wide} />
      {dropping && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center print-red p-8 text-center">
          <span className="sheet-edge" />
          <p className="display text-[clamp(2.75rem,7vw,6.5rem)]">Drop it, and we all hear it</p>
        </div>
      )}
      <PrefsSheet
        open={showPrefs}
        onClose={() => setShowPrefs(false)}
        onTour={() => {
          setShowPrefs(false);
          setTouring(true);
        }}
      />
      <RoomSettingsSheet
        target={showSettings ? { code, ...settings } : null}
        standingIn={!startedRoom}
        onClose={() => setShowSettings(false)}
        onDeleted={onLeave}
      />
    </div>
  );
}

function SidePanel({ side }: { side: Side }) {
  return side === 'queue' ? <QueuePanel /> : side === 'chat' ? <ChatPanel /> : <DrawPanel />;
}

function NavItem({
  Icon,
  label,
  on,
  count,
  dot,
  onClick,
}: {
  Icon: typeof Playlist;
  label: string;
  on: boolean;
  count?: number;
  dot?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={on ? 'page' : undefined}
      onClick={onClick}
      className={`relative flex h-14 flex-col items-center justify-center gap-0.5 text-sm font-medium transition ${on ? 'text-ink after:absolute after:inset-x-3 after:top-0 after:h-1 after:bg-accent' : 'text-ink-3'}`}
    >
      <span className="relative">
        <Icon size={26} weight={on ? 'fill' : 'regular'} />
        {count ? (
          <span className="nums absolute -top-1.5 left-4 min-w-5 rounded-full bg-accent px-1 text-center text-xs leading-5 font-bold text-on-accent">
            {count}
          </span>
        ) : dot ? (
          <span className="absolute -top-0.5 left-5 h-2.5 w-2.5 rounded-full bg-accent" />
        ) : null}
      </span>
      {label}
    </button>
  );
}

function useShortcuts({ onSearch, onSide, paused }: { onSearch: () => void; onSide: (s: Side) => void; paused: boolean }) {
  const latest = useRef({ onSearch, onSide, paused });
  latest.current = { onSearch, onSide, paused };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (latest.current.paused || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      const s = useRoomStore.getState();
      const locked = s.hostOnlyControl && !s.you?.isHost;
      const seekBy = (sec: number) => {
        const max = (s.durationSec || s.playback.track?.durationSec || 0) * 1000 || Number.MAX_SAFE_INTEGER;
        s.sendControl({ action: 'seek', positionMs: Math.round(Math.min(max, Math.max(0, (s.playheadSec + sec) * 1000))) });
      };
      switch (e.key) {
        case '/':
          e.preventDefault();
          latest.current.onSearch();
          return;
        case ' ':
          // A focused button already handles Space itself
          if (target?.closest('button, [role="button"]')) return;
          e.preventDefault();
          s.togglePlayLocalOrRoom();
          return;
        case 'ArrowRight':
        case 'ArrowLeft': {
          if (locked || !s.playback.track) return;
          e.preventDefault();
          const forward = e.key === 'ArrowRight';
          if (e.shiftKey) s.sendControl({ action: forward ? 'next' : 'previous' });
          else seekBy(forward ? 5 : -5);
          return;
        }
        case 'ArrowUp':
        case 'ArrowDown':
          e.preventDefault();
          s.setVolume(Math.min(1, Math.max(0, Number((s.volume + (e.key === 'ArrowUp' ? 0.05 : -0.05)).toFixed(2)))), false);
          return;
        case 'm':
        case 'M':
          s.setVolume(s.volume, !s.muted);
          return;
        case '1':
          latest.current.onSide('queue');
          return;
        case '2':
          latest.current.onSide('chat');
          return;
        case '3':
          latest.current.onSide('draw');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
