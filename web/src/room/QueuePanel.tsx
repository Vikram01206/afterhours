import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder, motion, useDragControls } from 'framer-motion';
import {
  ArrowsClockwise,
  Check,
  DotsSixVertical,
  MagnifyingGlass,
  Play,
  Plus,
  ThumbsDown,
  ThumbsUp,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import type { UnifiedTrack } from '@afterhours/shared';
import { Button, IconButton, LosslessBadge, Toggle, TrackRow, trackQuality } from '../components/ui';
import { useFlash, useLocked } from '../lib/hooks';
import { splitTitle } from '../lib/titles';
import { holdVersion } from '../lib/version';
import { usePrefs } from '../lib/prefs';
import { useRoomStore } from '../state/useRoomStore';

const AUDIO_FILES = 'audio/*,.mp3,.wav,.flac,.m4a,.ogg,.opus';

function Heading({ children, side }: { children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div className="mb-1 flex min-h-10 items-center justify-between gap-3 px-2">
      <h3 className="font-serif text-xl">{children}</h3>
      {side}
    </div>
  );
}

/** Upload files one after another and queue each as it lands. */
export function useUploads(): { uploading: string | null; upload: (files: FileList | File[] | null) => Promise<void> } {
  const uploadAudio = useRoomStore((s) => s.uploadAudio);
  const sendControl = useRoomStore((s) => s.sendControl);
  const pushToast = useRoomStore((s) => s.pushToast);
  const [uploading, setUploading] = useState<string | null>(null);
  const upload = async (files: FileList | File[] | null) => {
    const list = files ? [...files] : [];
    const release = holdVersion();
    for (const [i, file] of list.entries()) {
      setUploading(list.length > 1 ? `Uploading ${i + 1} of ${list.length}` : 'Uploading');
      try {
        const track = await uploadAudio(file);
        sendControl({ action: 'queueAdd', tracks: [track] });
        pushToast({ title: `Added ${track.title}`, subtitle: track.formatLabel });
      } catch (err) {
        pushToast({
          title: `Could not add ${file.name}`,
          subtitle: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      }
    }
    release();
    setUploading(null);
  };
  return { uploading, upload };
}

export function QueuePanel() {
  const queue = useRoomStore((s) => s.queue);
  const current = useRoomStore((s) => s.playback.track);
  const candidates = useRoomStore((s) => s.ballot.candidates);
  const sendControl = useRoomStore((s) => s.sendControl);
  const searchTracks = useRoomStore((s) => s.searchTracks);
  const sources = usePrefs((s) => s.sources);
  const quality = usePrefs((s) => s.quality);
  const locked = useLocked();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedTrack[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setSearchError(null);
      setSearching(false);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = setTimeout(() => {
      searchTracks(q)
        .then((found) => {
          if (!live) return;
          setResults(found);
          setSearchError(found.length ? null : `Nothing found for "${q}". Try the artist's name too.`);
        })
        .catch((err: unknown) => live && setSearchError(err instanceof Error ? err.message : 'Search is not working right now.'))
        .finally(() => live && setSearching(false));
    }, 420);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, searchTracks, sources, quality]);

  const upcoming = useMemo(() => queue.items.slice(Math.max(0, queue.index + 1)), [queue]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-4 pb-3">
        <div data-tour="search" className="flex h-12 items-center gap-3 border-b-[1.5px] border-ink pr-0.5 pl-1.5 focus-within:border-mark focus-within:shadow-[0_1.5px_0_var(--mark)]">
          <MagnifyingGlass size={22} className={searching ? 'animate-pulse text-mark' : 'text-ink-2'} />
          <input
            id="song-search"
            type="text"
            role="searchbox"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            aria-label="Search for a song"
            placeholder="Song, artist or film"
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-lg placeholder:text-ink-3"
          />
          {query && (
            <IconButton label="Clear search" size={40} onClick={() => setQuery('')}>
              <X size={20} />
            </IconButton>
          )}
        </div>
      </div>

      <div className="scroll-area min-h-0 flex-1 px-2 pb-6">
        {query.trim().length >= 2 ? (
          <section aria-live="polite" aria-busy={searching}>
            {searchError && !searching && <p className="px-2 py-6 text-center text-base text-ink-2">{searchError}</p>}
            {!results && searching && <RowSkeletons />}
            <div className={searching ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              {results?.map((t) => <AddableRow key={t.id} track={t} />)}
            </div>
          </section>
        ) : (
          <div className="space-y-7">
            <section data-tour="queue">
              <Heading
                side={
                  upcoming.length > 0 && !locked ? (
                    <Button size="sm" kind="quiet" onClick={() => sendControl({ action: 'queueClear' })}>
                      Clear
                    </Button>
                  ) : null
                }
              >
                Up next
              </Heading>
              {upcoming.length === 0 ? (
                <p className="px-2 text-base text-ink-2">
                  {current ? 'Nothing after this one.' : 'Search above, or pick a file, to put the first song on.'}
                </p>
              ) : (
                <UpNext items={upcoming} offset={Math.max(0, queue.index + 1)} locked={locked} />
              )}
            </section>
            {candidates.length > 0 && <Votes />}
            <Picks />
            <Files />
            <Played />
          </div>
        )}
      </div>
    </div>
  );
}

function RowSkeletons() {
  return (
    <div aria-hidden="true">
      {[70, 52, 84, 60, 46].map((w) => (
        <div key={w} className="flex animate-pulse items-center gap-3 p-2">
          <span className="h-12 w-12 rounded-[2px] bg-raised" />
          <span className="flex-1 space-y-2">
            <span className="block h-4 rounded bg-raised" style={{ width: `${w}%` }} />
            <span className="block h-3 w-1/3 rounded bg-raised" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Tapping the row queues the song. Playing it right now interrupts everyone, so that is a separate button. */
function AddableRow({ track, detail, children }: { track: UnifiedTrack; detail?: React.ReactNode; children?: React.ReactNode }) {
  // Rows with an extra button of their own drop these two on a phone, so the title has room.
  const spare = children ? 'max-sm:hidden' : '';
  const sendControl = useRoomStore((s) => s.sendControl);
  const nominate = useRoomStore((s) => s.nominateTrack);
  const upForVote = useRoomStore((s) => s.ballot.candidates.some((c) => c.track.id === track.id));
  const wantBest = usePrefs((s) => s.quality === 'best');
  const locked = useLocked();
  const [added, flash] = useFlash();
  const done = added.has(track.id);
  const quality = trackQuality(track, wantBest);
  const add = () => {
    sendControl({ action: 'queueAdd', tracks: [track] });
    flash(track.id);
  };

  return (
    <TrackRow
      track={track}
      detail={detail}
      badge={quality.lossless ? <LosslessBadge text={quality.text} /> : null}
      pressLabel={`Add ${track.title} by ${track.artist} to the queue`}
      onPress={add}
    >
      {children}
      {!locked && (
        <IconButton
          label={`Play ${track.title} now, for everyone`}
          size={38}
          className={spare}
          onClick={() => sendControl({ action: 'setTrack', track, isPlaying: true })}
        >
          <Play size={18} weight="fill" />
        </IconButton>
      )}
      <IconButton
        label={upForVote ? 'Already up for a vote' : `Put ${track.title} to a vote`}
        size={38}
        className={spare}
        disabled={upForVote}
        onClick={() => nominate(track)}
      >
        <ThumbsUp size={19} weight={upForVote ? 'fill' : 'regular'} />
      </IconButton>
      <IconButton label={done ? `Added ${track.title}` : `Add ${track.title}`} size={40} onClick={add}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={done ? 'done' : 'add'}
            initial={{ scale: 0.3, rotate: -60, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            exit={{ scale: 0.3, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 26 }}
            className={`pointer-events-none flex h-8 w-8 items-center justify-center rounded-full ${
              done ? 'bg-accent text-on-accent' : ''
            }`}
          >
            {done ? <Check size={18} weight="bold" /> : <Plus size={20} weight="bold" />}
          </motion.span>
        </AnimatePresence>
      </IconButton>
    </TrackRow>
  );
}

interface QueueItem {
  key: string;
  track: UnifiedTrack;
}

/** Same song twice in a queue needs two keys, so count repeats. */
function withKeys(items: UnifiedTrack[]): QueueItem[] {
  const seen = new Map<string, number>();
  return items.map((track) => {
    const n = seen.get(track.id) ?? 0;
    seen.set(track.id, n + 1);
    return { key: `${track.id}#${n}`, track };
  });
}

function UpNext({ items, offset, locked }: { items: UnifiedTrack[]; offset: number; locked: boolean }) {
  const sendControl = useRoomStore((s) => s.sendControl);
  const server = useMemo(() => withKeys(items), [items]);
  const [order, setOrder] = useState(server);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setOrder(server);
  }, [server]);

  const move = (key: string, to: number) => {
    const from = server.findIndex((x) => x.key === key);
    if (from < 0 || to < 0 || to >= server.length || from === to) return;
    sendControl({ action: 'queueMove', fromIndex: offset + from, toIndex: offset + to });
  };

  return (
    <Reorder.Group axis="y" values={order} onReorder={setOrder} as="ul">
      {order.map((item, i) => (
        <UpNextRow
          key={item.key}
          item={item}
          place={i + 1}
          locked={locked}
          onDragStart={() => {
            dragging.current = true;
          }}
          onDrop={() => {
            dragging.current = false;
            move(item.key, order.findIndex((x) => x.key === item.key));
          }}
          onNudge={(by) => move(item.key, server.findIndex((x) => x.key === item.key) + by)}
          onRemove={() =>
            sendControl({ action: 'queueRemove', index: offset + server.findIndex((x) => x.key === item.key) })
          }
        />
      ))}
    </Reorder.Group>
  );
}

function UpNextRow({
  item,
  place,
  locked,
  onDragStart,
  onDrop,
  onNudge,
  onRemove,
}: {
  item: QueueItem;
  place: number;
  locked: boolean;
  onDragStart: () => void;
  onDrop: () => void;
  onNudge: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const controls = useDragControls();
  const wantBest = usePrefs((s) => s.quality === 'best');
  const quality = trackQuality(item.track, wantBest);
  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      onDragStart={onDragStart}
      onDragEnd={onDrop}
      whileDrag={{ scale: 1.02, zIndex: 5, backgroundColor: 'var(--raised)', boxShadow: '0 10px 24px -8px rgb(0 0 0 / 0.35)' }}
      className="relative"
    >
      <TrackRow
        track={item.track}
        number={place}
        badge={quality.lossless ? <LosslessBadge text={quality.text} /> : null}
      >
        {!locked && (
          <>
            <IconButton label={`Remove ${item.track.title}`} size={38} onClick={onRemove}>
              <X size={18} />
            </IconButton>
            <IconButton
              label={`Move ${item.track.title}. Drag, or use the up and down arrow keys`}
              size={38}
              className="cursor-grab touch-none active:cursor-grabbing"
              onPointerDown={(e) => controls.start(e)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                e.stopPropagation();
                onNudge(e.key === 'ArrowUp' ? -1 : 1);
              }}
            >
              <DotsSixVertical size={22} weight="bold" />
            </IconButton>
          </>
        )}
      </TrackRow>
    </Reorder.Item>
  );
}

function Votes() {
  const ballot = useRoomStore((s) => s.ballot);
  const you = useRoomStore((s) => s.you);
  const toggleVote = useRoomStore((s) => s.toggleVote);
  const removeCandidate = useRoomStore((s) => s.removeCandidate);
  const lockBallotNow = useRoomStore((s) => s.lockBallotNow);
  const locked = useLocked();
  const sorted = [...ballot.candidates].sort(
    (a, b) => b.voterIds.length - a.voterIds.length || a.createdAtMs - b.createdAtMs,
  );
  const top = Math.max(1, sorted[0]?.voterIds.length ?? 1);
  return (
    <section>
      <Heading
        side={
          !locked ? (
            <Button size="sm" kind="quiet" onClick={lockBallotNow}>
              Call it now
            </Button>
          ) : null
        }
      >
        Up for a vote
      </Heading>
      <p className="mb-1 px-2 text-sm text-ink-3">The winner plays next. Voting closes 20 seconds before this song ends.</p>
      <ul>
        {sorted.map((c) => {
          const mine = c.voterIds.includes(you?.memberId ?? '');
          return (
            <motion.li layout key={c.id} className="relative overflow-hidden">
              <motion.span
                className="absolute inset-0 origin-left bg-accent/30"
                initial={false}
                animate={{ scaleX: c.voterIds.length / top }}
                transition={{ type: 'spring', stiffness: 160, damping: 24 }}
              />
              <div className="relative">
                <TrackRow track={c.track} detail={`${c.track.artist}, from ${c.nominatedByName}`}>
                  {(c.nominatedById === you?.memberId || you?.isHost) && (
                    <IconButton label={`Withdraw ${c.track.title}`} size={38} onClick={() => removeCandidate(c.id)}>
                      <X size={18} />
                    </IconButton>
                  )}
                  <button
                    type="button"
                    aria-pressed={mine}
                    aria-label={`${mine ? 'Take back your vote for' : 'Vote for'} ${c.track.title}. ${c.voterIds.length} votes`}
                    onClick={() => toggleVote(c.id)}
                    className={`nums flex h-10 items-center gap-1.5 rounded-plate px-3.5 text-base font-semibold transition active:scale-95 ${
                      mine ? 'bg-accent text-on-accent' : 'bg-raised text-ink hover:brightness-105'
                    }`}
                  >
                    <ThumbsUp size={18} weight={mine ? 'fill' : 'bold'} />
                    {c.voterIds.length}
                  </button>
                </TrackRow>
              </div>
            </motion.li>
          );
        })}
      </ul>
    </section>
  );
}

function Picks() {
  const picks = useRoomStore((s) => s.picks);
  const loading = useRoomStore((s) => s.picksLoading);
  const queue = useRoomStore((s) => s.queue);
  const current = useRoomStore((s) => s.playback.track);
  const autoplay = useRoomStore((s) => s.autoplayEnabled);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const refreshPicks = useRoomStore((s) => s.refreshPicks);
  const dismissPick = useRoomStore((s) => s.dismissPick);
  const sendControl = useRoomStore((s) => s.sendControl);
  const queued = useMemo(
    () => new Set([current?.id, ...queue.items.slice(Math.max(0, queue.index)).map((t) => t.id)]),
    [current, queue],
  );
  const shown = picks.filter((t) => !queued.has(t.id));
  if (!current && shown.length === 0) return null;

  return (
    <section aria-busy={loading}>
      <Heading
        side={
          <Button size="sm" kind="quiet" disabled={loading} onClick={refreshPicks}>
            <ArrowsClockwise size={17} weight="bold" className={loading ? 'animate-spin' : ''} />
            {loading ? 'Looking' : 'Show others'}
          </Button>
        }
      >
        Would fit next
      </Heading>
      {isHost ? (
        <div className="px-2">
          <Toggle
            label="Keep playing"
            note="When the queue ends, carry on from this list"
            checked={autoplay}
            onChange={(enabled) => sendControl({ action: 'setAutoplay', enabled })}
          />
        </div>
      ) : (
        autoplay && <p className="px-2 pb-1 text-sm text-ink-3">When the queue ends, the room carries on from this list.</p>
      )}
      {shown.length > 0 && current && (
        <p className="px-2 pb-1 text-sm text-ink-3">Songs that go with {splitTitle(current.title).title}, and what you all like here.</p>
      )}
      {shown.length === 0 && (loading ? <RowSkeletons /> : <p className="px-2 text-base text-ink-2">No good matches for this song yet.</p>)}
      <AnimatePresence initial={false} mode="popLayout">
        {shown.map((t) => (
          <motion.div
            key={t.id}
            layout="position"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: loading ? 0.5 : 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
          >
            {/* The line above covers "Goes with"; only say more when there is more to say */}
            <AddableRow track={t} detail={t.reason && !t.reason.startsWith('Goes with') ? `${t.reason}. ${t.artist}` : undefined}>
              <IconButton label={`Not ${t.title}. Suggest less like it`} size={38} onClick={() => dismissPick(t.id)}>
                <ThumbsDown size={19} />
              </IconButton>
            </AddableRow>
          </motion.div>
        ))}
      </AnimatePresence>
    </section>
  );
}

function Files() {
  const uploads = useRoomStore((s) => s.uploads);
  const saved = useRoomStore((s) => Boolean(s.ownerUserId));
  const deleteUpload = useRoomStore((s) => s.deleteUpload);
  const pushToast = useRoomStore((s) => s.pushToast);
  const locked = useLocked();
  const { uploading, upload } = useUploads();
  const input = useRef<HTMLInputElement | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <section>
      <Heading>Your own files</Heading>
      <p className="px-2 text-base text-ink-2">
        FLAC and WAV play for everyone exactly as they are, up to 100 MB each. Drop them anywhere in the room.
      </p>
      <p className="mt-1 px-2 text-sm text-ink-3">
        {saved
          ? 'They stay in this room until someone deletes them.'
          : 'This room and its files are cleared a month after the last visit.'}
      </p>
      <input
        ref={input}
        type="file"
        multiple
        accept={AUDIO_FILES}
        className="hidden"
        onChange={(e) => {
          void upload(e.target.files).finally(() => {
            if (input.current) input.current.value = '';
          });
        }}
      />
      <Button kind="outline" className="mx-2 mt-3" busy={Boolean(uploading)} onClick={() => input.current?.click()}>
        {!uploading && <UploadSimple size={20} />}
        {uploading ?? 'Choose files'}
      </Button>
      <div className="mt-2">
        {uploads.map((u) => (
          <AddableRow key={u.id} track={u} detail={u.uploadedBy ? `${u.artist}, from ${u.uploadedBy}` : undefined}>
            {!locked && (
              <IconButton
                label={confirming === u.id ? `Really delete ${u.title}?` : `Delete ${u.title}`}
                size={38}
                className={confirming === u.id ? '!bg-danger !text-sheet' : ''}
                onBlur={() => setConfirming(null)}
                onClick={() => {
                  if (confirming !== u.id) {
                    setConfirming(u.id);
                    return;
                  }
                  setConfirming(null);
                  deleteUpload(u.sourceTrackId).catch((err: unknown) =>
                    pushToast({
                      title: `Could not delete ${u.title}`,
                      subtitle: err instanceof Error ? err.message : undefined,
                      tone: 'error',
                    }),
                  );
                }}
              >
                <Trash size={18} weight={confirming === u.id ? 'fill' : 'regular'} />
              </IconButton>
            )}
          </AddableRow>
        ))}
      </div>
    </section>
  );
}

function ago(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function Played() {
  const history = useRoomStore((s) => s.history);
  const currentId = useRoomStore((s) => s.playback.track?.id);
  const [all, setAll] = useState(false);
  const earlier = history.filter((h, i) => !(i === 0 && h.track.id === currentId));
  if (earlier.length === 0) return null;
  return (
    <section>
      <Heading
        side={
          earlier.length > 4 ? (
            <Button size="sm" kind="quiet" onClick={() => setAll((v) => !v)}>
              {all ? 'Show less' : `All ${earlier.length}`}
            </Button>
          ) : null
        }
      >
        Played earlier
      </Heading>
      {earlier.slice(0, all ? undefined : 4).map((h) => (
        <AddableRow key={h.id} track={h.track} detail={`${h.track.artist}. ${h.playedBy}, ${ago(h.playedAtMs)}`} />
      ))}
    </section>
  );
}
