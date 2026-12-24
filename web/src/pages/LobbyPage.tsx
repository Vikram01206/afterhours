import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import {
  ArrowRight,
  LockSimple,
  PencilSimple,
  SignOut,
  SpinnerGap,
  Trash,
  UserCircle,
  UsersThree,
  VinylRecord,
} from '@phosphor-icons/react';
import type { RoomSummary } from '@afterhours/shared';
import { hasHostToken, useRoomStore } from '../state/useRoomStore';
import { AuthModal } from '../components/AuthModal';
import { HeroSalonArtwork } from '../components/HeroSalonArtwork';
import { RoomSettingsModal, type RoomSettingsTarget } from '../components/RoomSettingsModal';
import { resolveArtworkUrl } from '../config';

const SPRING = { type: 'spring' as const, stiffness: 320, damping: 28 };

export function LobbyPage({ onEnterRoom }: { onEnterRoom: (code: string) => void }) {
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const reducedMotion = useReducedMotion();
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroSectionRef,
    offset: ['start start', 'end start'],
  });
  // Independent scroll-craft depth planes (restrained transforms, zero cursor wobble)
  const copyY = useTransform(heroScroll, [0, 1], [0, -32]);
  const copyOpacity = useTransform(heroScroll, [0, 0.82], [1, 0.2]);
  const artY = useTransform(heroScroll, [0, 1], [-12, 24]);
  const smokeY = useTransform(heroScroll, [0, 1], [0, -38]);
  const glowY = useTransform(heroScroll, [0, 1], [0, 48]);

  const displayName = useRoomStore((s) => s.displayName);
  const setDisplayName = useRoomStore((s) => s.setDisplayName);
  const authUser = useRoomStore((s) => s.authUser);
  const logout = useRoomStore((s) => s.logout);
  const rooms = useRoomStore((s) => s.rooms);
  const myRooms = useRoomStore((s) => s.myRooms);
  const lobbyLoading = useRoomStore((s) => s.lobbyLoading);
  const lobbyError = useRoomStore((s) => s.lobbyError);
  const fetchRooms = useRoomStore((s) => s.fetchRooms);
  const createRoom = useRoomStore((s) => s.createRoom);
  const joinRoom = useRoomStore((s) => s.joinRoom);
  const deleteRoom = useRoomStore((s) => s.deleteRoom);

  const joinInputRef = useRef<HTMLInputElement | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [editTarget, setEditTarget] = useState<RoomSettingsTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomSummary | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [openAccess, setOpenAccess] = useState(true);
  const [roomPassword, setRoomPassword] = useState('');
  const [maxMembers, setMaxMembers] = useState(25);
  // Rooms stay private by default unless the creator explicitly marks them Public
  const [isPublic, setIsPublic] = useState(false);
  const [hostOnly, setHostOnly] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState<{ code: string; name?: string } | null>(null);
  const [joinPassword, setJoinPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    void fetchRooms();
    const timer = setInterval(() => void fetchRooms(), 10_000);
    return () => clearInterval(timer);
  }, [fetchRooms]);

  const effectiveName = () => (authUser?.displayName || displayName.trim() || 'Listener');

  const handleJoin = async (code: string, knownRoom?: { name?: string; hasPassword?: boolean }, suppliedPassword?: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) {
      setFormError('Enter a room code to join.');
      return;
    }
    if (knownRoom?.hasPassword && !suppliedPassword) {
      setPasswordTarget({ code: clean, name: knownRoom.name });
      setJoinPassword('');
      setPasswordError(null);
      return;
    }
    setFormError(null);
    setPasswordError(null);
    setBusy(true);
    try {
      const joined = await joinRoom(clean, effectiveName(), suppliedPassword);
      setPasswordTarget(null);
      setJoinPassword('');
      onEnterRoom(joined);
    } catch (err) {
      const errCode = (err as { code?: string }).code;
      const msg = err instanceof Error ? err.message : 'Unable to join room.';
      if (errCode === 'password_required' || errCode === 'invalid_password') {
        setPasswordTarget({ code: clean, name: knownRoom?.name });
        setPasswordError(errCode === 'invalid_password' ? msg : null);
      } else {
        setFormError(msg);
        if (passwordTarget) setPasswordError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    await handleJoin(passwordTarget.code, { name: passwordTarget.name, hasPassword: true }, joinPassword);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!openAccess && roomPassword.trim().length < 4) {
      setFormError('Set a room password (at least 4 characters) or pick Open Room.');
      return;
    }
    setBusy(true);
    try {
      const created = await createRoom({
        name: roomName.trim() || 'Late Checkout',
        description: roomDesc.trim(),
        isPublic,
        openAccess,
        ...(openAccess ? {} : { password: roomPassword.trim() }),
        displayName: effectiveName(),
        hostOnlyControl: hostOnly,
        maxMembers,
      });
      setShowCreate(false);
      setRoomName('');
      setRoomDesc('');
      setRoomPassword('');
      setIsPublic(false);
      onEnterRoom(created);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create room.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await deleteRoom(deleteTarget.code);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete room.');
    } finally {
      setBusy(false);
    }
  };

  const featured = rooms[0] ?? null;
  const others = rooms.slice(1);
  const canManageRoom = (room: RoomSummary) =>
    Boolean((authUser && room.ownerUserId === authUser.id) || (!room.ownerUserId && hasHostToken(room.code)));

  const openCreateModal = () => {
    setFormError(null);
    setIsPublic(false);
    setShowCreate(true);
  };

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden">
      <div className="ambient-mesh-fallback pointer-events-none fixed inset-0" style={{ zIndex: 0 }} />
      <div className="grain-overlay" />

      <div className="relative z-10">
        {/* Full-Width Top Navigation Matching Approved Preview */}
        <motion.header
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
          className="border-b border-[rgba(213,181,118,0.16)]"
        >
          <div className="mx-auto flex max-w-[1340px] flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-12">
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[rgba(213,181,118,0.55)] bg-[rgba(213,181,118,0.05)] text-[var(--brass)]">
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-[rgba(213,181,118,0.3)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--brass)]" />
                </span>
              </div>
              <div>
                <h1 className="brand-wordmark text-[22px] tracking-[0.2em] text-[var(--ink-primary)] md:text-[25px]">
                  AFTERHOURS
                </h1>
                <p className="mt-1 text-[9px] font-medium uppercase tracking-[0.24em] text-[var(--ink-muted)] md:text-[10px]">
                  Private Listening Rooms
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 md:gap-5">
              <a
                href="#lobby-directory"
                className="hidden text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--ink-secondary)] transition hover:text-[var(--brass)] sm:inline"
              >
                Our Story
              </a>
              <span aria-hidden="true" className="hidden h-3.5 w-px bg-[rgba(213,181,118,0.25)] sm:inline-block" />

              {!authUser ? (
                <>
                  <label className="hidden items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(24,18,16,0.65)] px-3.5 py-2 backdrop-blur-md md:flex">
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Guest</span>
                    <input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      maxLength={32}
                      placeholder="Your name"
                      className="w-24 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAuth(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[rgba(24,18,16,0.6)] px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--ink-primary)] backdrop-blur-md transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                  >
                    <UserCircle size={15} weight="light" />
                    <span>Sign In</span>
                  </button>
                </>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] py-1 pl-1.5 pr-3 backdrop-blur-md">
                  <span
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold text-[#efe7e2]"
                    style={{ backgroundColor: authUser.avatarColor }}
                  >
                    {authUser.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="text-xs font-medium text-[var(--ink-primary)]">{authUser.displayName}</span>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    title="Sign out"
                    className="ml-1 rounded-full p-1 text-[var(--ink-secondary)] hover:text-[var(--brass)]"
                  >
                    <SignOut size={13} weight="light" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={openCreateModal}
                className="brass-cta min-h-[40px] rounded-full px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em]"
              >
                Create a Room
              </button>
            </div>
          </div>
        </motion.header>

        <div className="mx-auto max-w-[1340px] px-5 md:px-12">
          {/* Full-Viewport First Screen: 50/50 Editorial Vintage Hollywood Hero (Scroll-Craft Depth) */}
          <section
            ref={heroSectionRef}
            className="relative grid min-h-[calc(100dvh-86px)] grid-cols-1 content-center items-center gap-10 py-10 lg:grid-cols-12 lg:gap-14 lg:py-12"
          >
            {/* Atmospheric Rear Warmth Plane */}
            <motion.div
              aria-hidden="true"
              style={reducedMotion ? undefined : { y: glowY }}
              className="pointer-events-none absolute -right-12 top-1/2 -z-10 h-[420px] w-[420px] -translate-y-1/2 rounded-full opacity-55 blur-3xl lg:h-[520px] lg:w-[520px]"
            >
              <div
                className="h-full w-full rounded-full"
                style={{ background: 'radial-gradient(circle, rgba(164, 52, 46, 0.22) 0%, rgba(213, 181, 118, 0.08) 50%, transparent 72%)' }}
              />
            </motion.div>

            <motion.div
              initial={reducedMotion ? undefined : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
              style={reducedMotion ? undefined : { y: copyY, opacity: copyOpacity }}
              className="lg:col-span-5"
            >
              <span className="inline-flex items-center rounded-full border border-[rgba(213,181,118,0.4)] bg-[rgba(213,181,118,0.06)] px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--brass)]">
                Your Night, In Sync
              </span>

              <h2 className="font-serif-display mt-6 text-5xl leading-[0.95] tracking-tight text-[#f4ede2] sm:text-6xl xl:text-[5.15rem]">
                Stay for the
                <span className="mt-1 block italic text-[var(--brass)]">after hours.</span>
              </h2>

              <p className="mt-6 max-w-[40ch] text-base leading-relaxed text-[var(--ink-secondary)] md:text-lg">
                A private room for the songs, stories, and people you want to keep close.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-6">
                <button
                  type="button"
                  onClick={() => {
                    if (myRooms[0]) {
                      void handleJoin(myRooms[0].code, myRooms[0]);
                    } else if (joinCode.trim()) {
                      void handleJoin(joinCode);
                    } else {
                      openCreateModal();
                    }
                  }}
                  className="brass-cta min-h-[46px] rounded-full px-7 py-3 text-[11px] font-bold uppercase tracking-[0.14em]"
                >
                  Enter the Room
                </button>
                <a
                  href="#lobby-directory"
                  onClick={() => {
                    setTimeout(() => joinInputRef.current?.focus(), 350);
                  }}
                  className="inline-flex items-center gap-2 border-b border-[rgba(213,181,118,0.42)] pb-1 text-sm font-medium text-[var(--ink-primary)] transition hover:border-[var(--brass)] hover:text-[var(--brass)]"
                >
                  <span>Explore the listening experience</span>
                  <ArrowRight size={14} weight="light" className="text-[var(--brass)]" />
                </a>
              </div>
            </motion.div>

            <motion.div
              initial={reducedMotion ? undefined : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="lg:col-span-7"
            >
              <HeroSalonArtwork
                artY={reducedMotion ? undefined : artY}
                smokeY={reducedMotion ? undefined : smokeY}
              />
            </motion.div>
          </section>

          {/* Below-the-Fold Lobby Directory Chapter (Cleanly separated from Opening Hero) */}
          <motion.section
            id="lobby-directory"
            initial={reducedMotion ? undefined : { opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="border-t border-[rgba(213,181,118,0.12)] pt-12 pb-10"
          >
            <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-[1.5rem] px-5 py-4 md:px-7">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleJoin(joinCode);
                }}
                className="flex flex-1 flex-wrap items-center gap-3"
              >
                <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--brass)]">
                  Join By Code
                </span>
                <input
                  ref={joinInputRef}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="VNY-E2B86E"
                  className="font-mono-num min-h-[42px] w-48 rounded-xl border border-[rgba(213,181,118,0.24)] bg-[rgba(12,9,8,0.75)] px-4 py-2 text-sm uppercase tracking-[0.1em] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="flex min-h-[42px] items-center gap-2 rounded-full border border-[rgba(213,181,118,0.44)] bg-[rgba(213,181,118,0.14)] px-5 py-2 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--brass)] hover:text-[#17110c] disabled:opacity-50"
                >
                  {busy ? <SpinnerGap size={14} className="animate-spin" /> : <span>Step Inside</span>}
                  <ArrowRight size={14} weight="light" />
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2.5 rounded-full border border-[rgba(213,181,118,0.22)] bg-[rgba(213,181,118,0.06)] px-4 py-2 text-xs text-[var(--ink-secondary)]">
                <LockSimple size={14} weight="light" className="text-[var(--brass)]" />
                <span>New rooms stay Private by default — only invited guests see them</span>
              </div>
            </div>
            {formError && <p className="mt-2.5 px-2 text-xs text-red-300">{formError}</p>}
          </motion.section>

          {/* My Private & Saved Rooms (visible for signed-in users AND guest creators holding host tokens) */}
          {(authUser || myRooms.length > 0) && (
            <section className="space-y-4 pb-12">
              <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
                <h3 className="font-serif-display text-2xl text-[var(--ink-primary)]">Your Private &amp; Saved Rooms</h3>
                <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">{myRooms.length} owned</span>
              </div>

              {myRooms.length === 0 ? (
                <p className="rounded-2xl border border-[var(--hairline)] bg-[rgba(24,18,16,0.45)] px-5 py-6 text-xs text-[var(--ink-muted)]">
                  Rooms you create stay private to you here — invite friends anytime with your room code.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <AnimatePresence>
                    {myRooms.map((room) => (
                      <motion.div
                        key={room.code}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94 }}
                        transition={SPRING}
                        className="glass-panel flex flex-col justify-between gap-4 rounded-[1.5rem] p-5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num text-[10px] tracking-[0.14em] text-[var(--brass)]">{room.code}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] ${
                                  room.isPublic
                                    ? 'border border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                                    : 'border border-[rgba(213,181,118,0.3)] bg-[rgba(213,181,118,0.12)] text-[var(--brass)]'
                                }`}
                              >
                                {room.isPublic ? 'Public' : 'Private'}
                              </span>
                            </div>
                            <h4 className="font-serif-display mt-1.5 truncate text-2xl text-[var(--ink-primary)]">{room.name}</h4>
                            {room.description && (
                              <p className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">{room.description}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEditTarget({
                                  code: room.code,
                                  name: room.name,
                                  description: room.description,
                                  isPublic: room.isPublic,
                                  hasPassword: room.hasPassword,
                                  hostOnlyControl: room.hostOnlyControl,
                                  doodleLocked: room.doodleLocked,
                                  autoplayEnabled: room.autoplayEnabled,
                                  crossfadeSec: room.crossfadeSec,
                                  maxMembers: room.maxMembers,
                                })
                              }
                              title="Edit room"
                              aria-label={`Edit ${room.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                            >
                              <PencilSimple size={14} weight="light" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(room)}
                              title="Delete room"
                              aria-label={`Delete ${room.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--ink-secondary)] transition hover:border-red-400/35 hover:bg-red-950/35 hover:text-red-300"
                            >
                              <Trash size={14} weight="light" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3">
                          <span className="truncate text-xs text-[var(--ink-muted)]">
                            {room.currentTrack ? `Last: ${room.currentTrack.title}` : `${room.memberCount} listening`}
                          </span>
                          <motion.button
                            whileTap={{ scale: 0.94 }}
                            type="button"
                            onClick={() => void handleJoin(room.code, room)}
                            className="brass-cta shrink-0 rounded-full px-4 py-1.5 text-[11px] font-bold"
                          >
                            {room.hasPassword ? 'Unlock' : 'Enter'}
                          </motion.button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </section>
          )}

          {/* Open Public Rooms */}
          <section className="space-y-6 pb-16">
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
              <h3 className="font-serif-display text-2xl text-[var(--ink-primary)]">Open Public Rooms</h3>
              <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                {lobbyLoading && rooms.length === 0 ? 'Loading...' : `${rooms.length} live`}
              </span>
            </div>

            {lobbyError && (
              <div className="rounded-2xl border border-red-400/25 bg-red-950/20 px-4 py-3 text-xs text-red-200">
                {lobbyError}
              </div>
            )}

            {!lobbyLoading && rooms.length === 0 && (
              <div className="glass-panel flex flex-col items-center justify-center rounded-[1.8rem] px-6 py-14 text-center">
                <div className="vinyl-disc mb-5 flex h-16 w-16 items-center justify-center rounded-full">
                  <div className="h-5 w-5 rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)]" />
                </div>
                <p className="font-serif-display text-2xl text-[var(--ink-primary)]">No public rooms open yet</p>
                <p className="mt-2 max-w-sm text-sm text-[var(--ink-secondary)]">
                  Create a private room for friends, or opt a room into the public lobby anytime.
                </p>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="brass-cta mt-6 rounded-full px-6 py-2.5 text-xs font-bold"
                >
                  Create a Room
                </button>
              </div>
            )}

            {featured && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="double-bezel group relative rounded-[2rem] text-left transition hover:border-[var(--brass-border)] lg:col-span-7">
                  <div className="double-bezel-inner relative flex h-full flex-col justify-between overflow-hidden rounded-[calc(2rem-6px)] p-7">
                    <div className="flex items-start justify-between gap-4">
                      <button
                        type="button"
                        onClick={() => void handleJoin(featured.code, featured)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="font-mono-num inline-flex items-center gap-1.5 text-[11px] tracking-[0.14em] text-[var(--brass)]">
                          {featured.hasPassword && <LockSimple size={11} weight="fill" />}
                          {featured.code} · {featured.hostOnlyControl ? 'Host Mode' : 'Shared Queue'}
                        </span>
                        <h4 className="font-serif-display mt-2 text-3xl text-[var(--ink-primary)]">
                          {featured.name}
                        </h4>
                        <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                          {featured.description || `Hosted by ${featured.hostName}`}
                        </p>
                      </button>
                      <div className="flex items-center gap-1.5">
                        {canManageRoom(featured) && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditTarget({
                                  code: featured.code,
                                  name: featured.name,
                                  description: featured.description,
                                  isPublic: featured.isPublic,
                                  hasPassword: featured.hasPassword,
                                  hostOnlyControl: featured.hostOnlyControl,
                                  doodleLocked: featured.doodleLocked,
                                  autoplayEnabled: featured.autoplayEnabled,
                                  crossfadeSec: featured.crossfadeSec,
                                  maxMembers: featured.maxMembers,
                                });
                              }}
                              title="Edit room"
                              aria-label={`Edit ${featured.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.65)] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                            >
                              <PencilSimple size={14} weight="light" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget(featured);
                              }}
                              title="Delete room"
                              aria-label={`Delete ${featured.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.65)] text-[var(--ink-secondary)] transition hover:border-red-400/40 hover:text-red-300"
                            >
                              <Trash size={14} weight="light" />
                            </button>
                          </>
                        )}
                        <span className="flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.6)] px-3 py-1 text-[11px] text-[var(--ink-secondary)]">
                          <UsersThree size={13} weight="light" className="text-[var(--brass)]" />
                          <span className="font-mono-num">{featured.memberCount}</span>
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleJoin(featured.code, featured)}
                      className="mt-10 flex w-full items-end justify-between gap-4 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[var(--hairline)] bg-[#231d19]">
                          {featured.currentTrack?.artworkUrl ? (
                            <img src={resolveArtworkUrl(featured.currentTrack.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="vinyl-disc h-full w-full" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
                            {featured.isPlaying ? 'Now Spinning' : 'On Standby'}
                          </p>
                          <p className="truncate text-sm text-[var(--ink-primary)]">
                            {featured.currentTrack?.title ?? 'Waiting for first track'}
                          </p>
                          <p className="truncate text-xs text-[var(--ink-muted)]">
                            {featured.currentTrack?.artist ?? 'Enter to drop a song'}
                          </p>
                        </div>
                      </div>

                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--brass-border)] text-[var(--brass)] transition group-hover:translate-x-0.5 group-hover:bg-[var(--brass)] group-hover:text-[#181411]">
                        <ArrowRight size={15} weight="light" />
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-4 lg:col-span-5">
                  {others.map((room, i) => (
                    <motion.div
                      key={room.code}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ ...SPRING, delay: Math.min(i * 0.04, 0.2) }}
                      className="group glass-panel flex items-center justify-between gap-3 rounded-[1.5rem] px-5 py-4 transition hover:border-[var(--brass-border)]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleJoin(room.code, room)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num inline-flex items-center gap-1 text-[10px] tracking-[0.12em] text-[var(--brass)]">
                            {room.hasPassword && <LockSimple size={10} weight="fill" />}
                            {room.code}
                          </span>
                          <span className="text-[10px] text-[var(--ink-muted)]">· {room.memberCount} listening</span>
                        </div>
                        <p className="font-serif-display mt-1 truncate text-xl text-[var(--ink-primary)]">{room.name}</p>
                        <p className="truncate text-xs text-[var(--ink-muted)]">
                          {room.currentTrack ? `${room.currentTrack.title} — ${room.currentTrack.artist}` : room.description || `Hosted by ${room.hostName}`}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        {canManageRoom(room) && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setEditTarget({
                                  code: room.code,
                                  name: room.name,
                                  description: room.description,
                                  isPublic: room.isPublic,
                                  hasPassword: room.hasPassword,
                                  hostOnlyControl: room.hostOnlyControl,
                                  doodleLocked: room.doodleLocked,
                                  autoplayEnabled: room.autoplayEnabled,
                                  crossfadeSec: room.crossfadeSec,
                                  maxMembers: room.maxMembers,
                                })
                              }
                              title="Edit room"
                              aria-label={`Edit ${room.name}`}
                              className="rounded-full p-1.5 text-[var(--ink-muted)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                            >
                              <PencilSimple size={14} weight="light" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(room)}
                              title="Delete room"
                              aria-label={`Delete ${room.name}`}
                              className="rounded-full p-1.5 text-[var(--ink-muted)] hover:bg-red-950/35 hover:text-red-300"
                            >
                              <Trash size={14} weight="light" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleJoin(room.code, room)}
                          aria-label={`Enter ${room.name}`}
                          className="rounded-full p-1.5 text-[var(--ink-muted)] transition hover:text-[var(--brass)]"
                        >
                          <ArrowRight size={15} weight="light" />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Create Room Modal */}
      <AnimatePresence>
        {showCreate && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c0a08]/75 p-4 backdrop-blur-md"
            onClick={(e) => e.target === e.currentTarget && setShowCreate(false)}
            onKeyDown={(e) => e.key === 'Escape' && setShowCreate(false)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={SPRING}
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-room-title"
              onSubmit={handleCreate}
              className="glass-pill max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-[2rem] p-7 thin-scroll"
            >
              <span className="brand-wordmark text-[11px] text-[var(--brass)]">AFTERHOURS</span>
              <h3 id="create-room-title" className="font-serif-display mt-1.5 text-3xl text-[var(--ink-primary)]">
                Open a Room
              </h3>
              <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                {authUser ? 'Saved permanently to your account with song history.' : 'Instant ephemeral room — sign in anytime to save rooms permanently.'}
              </p>

              <div className="mt-5 space-y-3.5">
                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Room Name</span>
                  <input
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    maxLength={60}
                    autoFocus
                    placeholder="Late Checkout"
                    className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.78)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Vibe Note (optional)</span>
                  <input
                    value={roomDesc}
                    onChange={(e) => setRoomDesc(e.target.value)}
                    maxLength={160}
                    placeholder="Ilaiyaraaja, rain & quiet conversations..."
                    className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.78)] px-3.5 py-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="block text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Room Access</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setOpenAccess(true)}
                      className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                        openAccess
                          ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                          : 'border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span className="block font-medium">Open Room</span>
                      <span className="block text-[10px] opacity-80">Multi-user open join</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenAccess(false)}
                      className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                        !openAccess
                          ? 'border-[var(--brass-border)] bg-[var(--brass-soft)] text-[var(--brass)]'
                          : 'border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span className="block font-medium">Password Lock</span>
                      <span className="block text-[10px] opacity-80">Require passcode</span>
                    </button>
                  </div>
                  {!openAccess && (
                    <input
                      type="password"
                      required
                      minLength={4}
                      maxLength={64}
                      value={roomPassword}
                      onChange={(e) => setRoomPassword(e.target.value)}
                      placeholder="4+ character room passcode"
                      className="mt-1.5 w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.78)] px-3.5 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                    />
                  )}
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2">
                  <span className="text-xs text-[var(--ink-primary)]">Max Listeners</span>
                  <div className="flex items-center gap-1">
                    {[12, 25, 50].map((cap) => (
                      <button
                        key={cap}
                        type="button"
                        onClick={() => setMaxMembers(cap)}
                        className={`font-mono-num rounded-full px-2.5 py-0.5 text-[10px] transition ${
                          maxMembers === cap ? 'bg-[var(--brass)] text-[#181411]' : 'text-[var(--ink-secondary)] hover:bg-white/5'
                        }`}
                      >
                        {cap}
                      </button>
                    ))}
                  </div>
                </div>

                {!authUser && (
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Your Display Name</span>
                    <input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      maxLength={32}
                      placeholder="Listener"
                      className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.78)] px-3.5 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                    />
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                    <span className="text-xs text-[var(--ink-primary)]">Public Lobby</span>
                    <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="accent-[#d4b475]" />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                    <span className="text-xs text-[var(--ink-primary)]">Host Mode</span>
                    <input type="checkbox" checked={hostOnly} onChange={(e) => setHostOnly(e.target.checked)} className="accent-[#d4b475]" />
                  </label>
                </div>
              </div>

              {formError && <p className="mt-3 text-xs text-red-300">{formError}</p>}

              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-full border border-[var(--hairline)] px-4 py-2 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[var(--brass)] px-5 py-2 text-xs font-semibold text-[#181411] transition hover:bg-[var(--brass-hover)] disabled:opacity-50"
                >
                  {busy ? 'Opening...' : 'Create & Enter'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c0a08]/78 p-4 backdrop-blur-md"
            onClick={(e) => e.target === e.currentTarget && setDeleteTarget(null)}
            onKeyDown={(e) => e.key === 'Escape' && setDeleteTarget(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={SPRING}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-room-title"
              className="glass-pill w-full max-w-sm rounded-[2rem] p-6 text-center"
            >
              <h3 id="delete-room-title" className="font-serif-display text-2xl text-[var(--ink-primary)]">Delete “{deleteTarget.name}”?</h3>
              <p className="mt-2 text-xs text-[var(--ink-secondary)]">
                This permanently removes room <span className="font-mono-num text-[var(--brass)]">{deleteTarget.code}</span>, its song history, doodles, and uploaded tracks.
              </p>
              {deleteError && <p className="mt-3 text-xs text-red-300">{deleteError}</p>}
              <div className="mt-6 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                  }}
                  className="rounded-full border border-[var(--hairline)] px-4 py-2 text-xs text-[var(--ink-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                  className="rounded-full bg-red-500/85 px-5 py-2 text-xs font-semibold text-white hover:bg-red-500"
                >
                  {busy ? 'Deleting...' : 'Delete Room'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Room Password Prompt Modal */}
      <AnimatePresence>
        {passwordTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c0a08]/78 p-4 backdrop-blur-md"
            onClick={(e) => e.target === e.currentTarget && setPasswordTarget(null)}
            onKeyDown={(e) => e.key === 'Escape' && setPasswordTarget(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={SPRING}
              role="dialog"
              aria-modal="true"
              aria-labelledby="room-pass-title"
              onSubmit={handlePasswordSubmit}
              className="glass-pill w-full max-w-sm rounded-[2rem] p-6"
            >
              <span className="font-mono-num inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-[var(--brass)]">
                <LockSimple size={11} weight="fill" />
                Room {passwordTarget.code}
              </span>
              <h3 id="room-pass-title" className="font-serif-display mt-1 text-2xl text-[var(--ink-primary)]">
                {passwordTarget.name || 'Enter Password'}
              </h3>
              <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                Enter the room passcode to enter & sync playback.
              </p>

              <input
                type="password"
                required
                autoFocus
                value={joinPassword}
                onChange={(e) => setJoinPassword(e.target.value)}
                placeholder="Room password"
                className="mt-4 w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
              />
              {passwordError && <p className="mt-2.5 text-xs text-red-300">{passwordError}</p>}

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordTarget(null)}
                  className="rounded-full border border-[var(--hairline)] px-4 py-2 text-xs text-[var(--ink-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-[var(--brass)] px-5 py-2 text-xs font-semibold text-[#181411] hover:bg-[var(--brass-hover)] disabled:opacity-50"
                >
                  {busy ? 'Unlocking...' : 'Step Inside'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <AuthModal open={showAuth} onClose={() => setShowAuth(false)} />
      <RoomSettingsModal target={editTarget} onClose={() => setEditTarget(null)} />
    </div>
  );
}
