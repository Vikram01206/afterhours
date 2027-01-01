import { useEffect, useMemo, useRef, useState } from 'react';
import { GearSix, SignOut, UserCircle } from '@phosphor-icons/react';
import { cleanRoomCode, formatRoomCode, type RoomSummary } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { youtubeEmbed } from '../audio/youtubeEmbed';
import { Avatar, Button, Choice, IconButton, Sheet, TextField, Toggle } from '../components/ui';
import { AuthSheet } from '../components/AuthSheet';
import { RoomSettingsSheet, settingsTargetFrom, type RoomSettingsTarget } from '../components/RoomSettingsSheet';
import { PrefsSheet } from '../components/PrefsSheet';
import { CodeInput } from '../components/CodeInput';
import { Crate } from './Crate';
import { Journey } from './Journey';
import { gsap, reducedMotion, scrollToEl, startSmoothScroll } from '../lib/smooth';

const PROMISE = 'Queue it. Vote on it. Sing the words together. Draw on the walls. Nobody has to hold the aux.';

export function HomePage({ onEnterRoom }: { onEnterRoom: (code: string) => void }) {
  const displayName = useRoomStore((s) => s.displayName);
  const setDisplayName = useRoomStore((s) => s.setDisplayName);
  const authUser = useRoomStore((s) => s.authUser);
  const logout = useRoomStore((s) => s.logout);
  const rooms = useRoomStore((s) => s.rooms);
  const myRooms = useRoomStore((s) => s.myRooms);
  const lobbyError = useRoomStore((s) => s.lobbyError);
  const leaveNotice = useRoomStore((s) => s.error);
  const clearError = useRoomStore((s) => s.clearError);
  const fetchRooms = useRoomStore((s) => s.fetchRooms);
  const joinRoom = useRoomStore((s) => s.joinRoom);
  const deleteRoom = useRoomStore((s) => s.deleteRoom);

  const crateRef = useRef<HTMLElement | null>(null);
  const promiseRef = useRef<HTMLParagraphElement | null>(null);
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [editing, setEditing] = useState<RoomSettingsTarget | null>(null);
  const [deleting, setDeleting] = useState<RoomSummary | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ code: string; name?: string } | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => startSmoothScroll(), []);

  useEffect(() => {
    void fetchRooms();
    const timer = setInterval(() => void fetchRooms(), 10_000);
    return () => clearInterval(timer);
  }, [fetchRooms]);

  useEffect(() => {
    const el = promiseRef.current;
    if (!el || reducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        el.querySelectorAll('.w'),
        { opacity: 0.16 },
        {
          opacity: 1,
          ease: 'none',
          stagger: 0.1,
          scrollTrigger: { trigger: el, start: 'top 80%', end: 'bottom 62%', scrub: 0.4 },
        },
      );
    }, el);
    return () => ctx.revert();
  }, []);

  const allRooms = useMemo(() => {
    const mine = new Set(myRooms.map((r) => r.code));
    return [...myRooms, ...rooms.filter((r) => !mine.has(r.code))];
  }, [myRooms, rooms]);
  const ownedCodes = useMemo(() => new Set(myRooms.map((r) => r.code)), [myRooms]);

  const myName = authUser?.displayName || displayName.trim() || 'Listener';

  const enter = async (rawCode: string, known?: { name?: string; hasPassword?: boolean }, pass?: string) => {
    const clean = cleanRoomCode(rawCode);
    if (!clean) {
      setJoinError('Type the room code your friend sent you.');
      return;
    }
    if (known?.hasPassword && !pass) {
      setLocked({ code: clean, name: known.name });
      setPassword('');
      setPasswordError(null);
      return;
    }
    setJoinError(null);
    setPasswordError(null);
    setBusyCode(clean);
    try {
      onEnterRoom(await joinRoom(clean, myName, pass));
    } catch (err) {
      const kind = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : 'Could not get into that room.';
      if (kind === 'password_required' || kind === 'invalid_password') {
        setLocked({ code: clean, name: known?.name });
        setPasswordError(kind === 'invalid_password' ? 'That password is wrong. Try again.' : null);
      } else if (kind === 'not_found') {
        setJoinError(`No room has the code ${formatRoomCode(clean)}. Check it with your friend.`);
        setCode('');
      } else {
        setJoinError(message);
        if (pass) setPasswordError(message);
      }
    } finally {
      setBusyCode(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusyCode(deleting.code);
    setDeleteError(null);
    try {
      await deleteRoom(deleting.code);
      setDeleting(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the room.');
    } finally {
      setBusyCode(null);
    }
  };

  const lastRoom = myRooms[0] ?? null;

  return (
    <div className="relative">
      <span className="sheet-edge !fixed !z-30" />
      <header className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-9 py-8 sm:px-12 lg:px-16">
        <a href="/" className="wordmark text-lg sm:text-xl">
          Afterhours
        </a>
        <div className="flex items-center gap-1">
          <IconButton label="Sound and sources" onClick={() => setShowPrefs(true)}>
            <GearSix size={24} />
          </IconButton>
          {authUser ? (
            <>
              <Avatar name={authUser.displayName} color={authUser.avatarColor} />
              <IconButton label={`Sign out ${authUser.displayName}`} onClick={() => void logout()}>
                <SignOut size={22} />
              </IconButton>
            </>
          ) : (
            <Button kind="quiet" aria-label="Sign in" className="max-sm:w-11 max-sm:px-0" onClick={() => setSigningIn(true)}>
              <UserCircle size={22} />
              <span className="max-sm:hidden">Sign in</span>
            </Button>
          )}
        </div>
      </header>

      <main>
        <Journey>
          <div className="w-full max-w-xl">
            <h1 className="display text-[clamp(3rem,5.5vw,7rem)] text-nowrap">
              Same song,
              <br />
              same second.
            </h1>
            <p className="mt-3.5 max-w-[38ch] text-base text-ink-2 md:mt-5 md:max-w-[34ch] md:text-xl md:landscape:max-w-[min(34ch,33vw)]">
              Open a room, send the link, and hear it together from wherever you all are.
            </p>
            <div className="mt-4 flex items-center gap-2 md:mt-7 md:gap-3">
              {lastRoom ? (
                <Button
                  size="lg"
                  busy={busyCode === lastRoom.code}
                  onClick={() => void enter(lastRoom.code, lastRoom)}
                  className="min-w-0 !shrink max-sm:px-4"
                >
                  <span className="truncate">Back to {lastRoom.name}</span>
                </Button>
              ) : (
                <Button size="lg" className="max-sm:px-5" onClick={() => setCreating(true)}>
                  Start a room
                </Button>
              )}
              {allRooms.length > 0 && (
                <Button size="lg" kind="quiet" className="max-sm:px-5" onClick={() => scrollToEl(crateRef.current)}>
                  {lastRoom ? 'All rooms' : 'Open rooms'}
                </Button>
              )}
            </div>
            <div className="mt-4 md:mt-7">
              <p className="mb-1.5 text-base font-medium text-ink-2">Have a room code?</p>
              <CodeInput
                value={code}
                busy={busyCode !== null && busyCode === code}
                onChange={(next) => {
                  if (!code) youtubeEmbed.warmUp();
                  setCode(next);
                  setJoinError(null);
                }}
                onComplete={(done) => void enter(done)}
              />
            </div>
            {(joinError || leaveNotice) && (
              <p role="alert" className="mt-3 text-base text-danger">
                {joinError ?? leaveNotice}
                {!joinError && (
                  <button type="button" onClick={clearError} className="ml-3 underline">
                    OK
                  </button>
                )}
              </p>
            )}
          </div>
        </Journey>

        <section ref={crateRef} className="print-red worn relative overflow-hidden px-7 py-24 sm:px-10 md:py-32 lg:px-16">
          <div className="relative mx-auto max-w-6xl">
            <h2 className="display text-[clamp(2.4rem,5.4vw,5rem)]">
              {allRooms.length > 0 ? 'Flick through the crate' : 'The crate is empty'}
            </h2>
            {lobbyError && (
              <p role="alert" className="mt-4 text-lg text-danger">
                {lobbyError}. Rooms will show up here once the server is back.
              </p>
            )}
            <Crate
              rooms={allRooms}
              ownedCodes={ownedCodes}
              busyCode={busyCode}
              onEnter={(r) => void enter(r.code, r)}
              onNew={() => setCreating(true)}
              onEdit={(r) => setEditing(settingsTargetFrom(r))}
              onDelete={(r) => {
                setDeleteError(null);
                setDeleting(r);
              }}
            />
          </div>
        </section>

        <section className="paper px-6 py-28 sm:px-10 md:py-44 lg:px-16">
          <p
            ref={promiseRef}
            aria-label={PROMISE}
            className="display mx-auto max-w-6xl text-[clamp(2.5rem,7.2vw,6.75rem)]"
          >
            {PROMISE.split(' ').map((w, i) => (
              <span key={i} aria-hidden="true" className="w">
                {w}{' '}
              </span>
            ))}
          </p>
        </section>

        <footer className="print-black worn relative flex flex-wrap items-center justify-between gap-8 px-10 py-20 sm:px-16 md:py-28 lg:px-24">
          <span className="wordmark relative text-[clamp(1.75rem,6vw,5rem)]">Afterhours</span>
          <Button size="lg" className="relative" onClick={() => setCreating(true)}>
            Start a room
          </Button>
        </footer>
      </main>

      <CreateSheet
        open={creating}
        onClose={() => setCreating(false)}
        guestName={authUser ? null : displayName}
        onGuestName={setDisplayName}
        myName={myName}
        onCreated={onEnterRoom}
      />
      <AuthSheet open={signingIn} onClose={() => setSigningIn(false)} />
      <PrefsSheet open={showPrefs} onClose={() => setShowPrefs(false)} />
      <RoomSettingsSheet target={editing} onClose={() => setEditing(null)} />

      <Sheet open={Boolean(deleting)} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name ?? 'room'}?`}>
        <p className="text-base text-ink-2">
          Its queue, chat, drawings, history and uploaded songs go with it. This can't be undone.
        </p>
        {deleteError && <p className="mt-3 text-base text-danger">{deleteError}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button kind="quiet" onClick={() => setDeleting(null)}>
            Keep it
          </Button>
          <Button kind="danger" busy={busyCode === deleting?.code} onClick={() => void confirmDelete()}>
            Delete room
          </Button>
        </div>
      </Sheet>

      <Sheet open={Boolean(locked)} onClose={() => setLocked(null)} title={locked?.name ?? 'This room is locked'}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (locked) void enter(locked.code, { name: locked.name, hasPassword: true }, password);
          }}
        >
          <TextField
            label="Room password"
            type="password"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {passwordError && <p className="mt-3 text-base text-danger">{passwordError}</p>}
          <Button type="submit" size="lg" busy={busyCode === locked?.code} className="mt-6 w-full">
            Go in
          </Button>
        </form>
      </Sheet>
    </div>
  );
}

function CreateSheet({
  open,
  onClose,
  guestName,
  onGuestName,
  myName,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Null when signed in, because the account already has a name. */
  guestName: string | null;
  onGuestName: (name: string) => void;
  myName: string;
  onCreated: (code: string) => void;
}) {
  const createRoom = useRoomStore((s) => s.createRoom);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [listed, setListed] = useState(false);
  const [hostOnly, setHostOnly] = useState(false);
  const [size, setSize] = useState(25);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsPassword && password.trim().length < 4) {
      setError('The password needs at least 4 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const code = await createRoom({
        name: name.trim() || 'Late Checkout',
        description: note.trim(),
        isPublic: listed,
        openAccess: !needsPassword,
        ...(needsPassword ? { password: password.trim() } : {}),
        displayName: myName,
        hostOnlyControl: hostOnly,
        maxMembers: size,
      });
      onCreated(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the room.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Start a room">
      <form onSubmit={submit}>
        <div className="space-y-4">
          <TextField
            label="Room name"
            autoFocus
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Late Checkout"
          />
          <TextField
            label="What's the mood? (optional)"
            maxLength={160}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ilaiyaraaja, rain, no skips"
          />
          {guestName !== null && (
            <TextField
              label="Your name"
              maxLength={32}
              value={guestName}
              onChange={(e) => onGuestName(e.target.value)}
              placeholder="Listener"
            />
          )}
        </div>
        <div className="mt-4 divide-y divide-line/60">
          <Toggle
            label="Show it to everyone"
            note="Otherwise only people with the link can find it"
            checked={listed}
            onChange={setListed}
          />
          <Toggle
            label="Only I control the music"
            note="Others can still add songs and vote"
            checked={hostOnly}
            onChange={setHostOnly}
          />
          <Toggle label="Ask for a password" checked={needsPassword} onChange={setNeedsPassword} />
        </div>
        {needsPassword && (
          <TextField
            className="mt-2"
            label="Room password"
            type="password"
            minLength={4}
            maxLength={64}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
        <div className="mt-4">
          <p className="mb-1.5 text-sm font-medium text-ink-2">Room for</p>
          <Choice
            label="Most people allowed in"
            value={size}
            onChange={setSize}
            options={[12, 25, 50].map((n) => ({ value: n, label: `${n} people` }))}
          />
        </div>
        {error && (
          <p role="alert" className="mt-4 text-base text-danger">
            {error}
          </p>
        )}
        {guestName !== null && (
          <p className="mt-4 text-sm text-ink-3">
            Without an account, a room is cleared a day after the last visit. Sign in first to keep it.
          </p>
        )}
        <Button type="submit" size="lg" busy={busy} className="mt-6 w-full">
          Start the room
        </Button>
      </form>
    </Sheet>
  );
}
