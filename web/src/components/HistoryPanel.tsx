import { AnimatePresence, motion } from 'framer-motion';
import { ClockCounterClockwise, ListChecks, Play, Plus, Trash } from '@phosphor-icons/react';
import { formatTime } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { resolveArtworkUrl } from '../config';

const SPRING = { type: 'spring' as const, stiffness: 340, damping: 28 };

function timeAgo(ms: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export function HistoryPanel() {
  const code = useRoomStore((s) => s.code);
  const history = useRoomStore((s) => s.history);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const ownerUserId = useRoomStore((s) => s.ownerUserId);
  const authUserId = useRoomStore((s) => s.authUser?.id ?? null);
  const sendControl = useRoomStore((s) => s.sendControl);
  const nominateTrack = useRoomStore((s) => s.nominateTrack);
  const clearHistory = useRoomStore((s) => s.clearHistory);
  const pushToast = useRoomStore((s) => s.pushToast);

  const locked = hostOnlyControl && !isHost;
  const canClear = Boolean((ownerUserId && ownerUserId === authUserId) || (!ownerUserId && isHost));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
            Song History ({history.length})
          </p>
          <p className="text-xs text-[var(--ink-secondary)]">Replay anything spun in this room</p>
        </div>
        {canClear && history.length > 0 && code && (
          <button
            type="button"
            onClick={() => void clearHistory(code)}
            className="flex items-center gap-1 rounded-full border border-[var(--hairline)] px-2.5 py-1 text-[11px] text-[var(--ink-muted)] transition hover:border-red-400/40 hover:text-red-300"
          >
            <Trash size={11} weight="light" />
            Clear
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1 thin-scroll">
        {history.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <ClockCounterClockwise size={24} weight="light" className="text-[var(--ink-muted)]" />
            <p className="font-serif-display text-lg text-[var(--ink-primary)]">No tracks logged yet</p>
            <p className="text-xs text-[var(--ink-muted)]">Every song played in this room is saved here automatically.</p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--hairline)]">
            <AnimatePresence initial={false}>
              {history.map((entry, idx) => (
                <motion.div
                  key={entry.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ ...SPRING, delay: Math.min(idx * 0.02, 0.16) }}
                  className="group flex items-center gap-2.5 py-2"
                >
                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#241e1a]">
                    {entry.track.artworkUrl && <img src={resolveArtworkUrl(entry.track.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-[var(--ink-primary)]">{entry.track.title}</p>
                    <p className="truncate text-[10px] text-[var(--ink-muted)]">
                      {entry.track.artist}
                      {entry.track.durationSec ? ` · ${formatTime(entry.track.durationSec)}` : ''} · {entry.playedBy} · {timeAgo(entry.playedAtMs)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {!locked && (
                      <motion.button
                        whileTap={{ scale: 0.88 }}
                        type="button"
                        onClick={() => {
                          sendControl({ action: 'setTrack', track: entry.track, isPlaying: true });
                          pushToast({ title: 'Replaying track', subtitle: entry.track.title, tone: 'brass' });
                        }}
                        title="Play again"
                        className="rounded-full p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                      >
                        <Play size={12} weight="fill" />
                      </motion.button>
                    )}
                    <motion.button
                      whileTap={{ scale: 0.88 }}
                      type="button"
                      onClick={() => {
                        sendControl({ action: 'queueAdd', tracks: [entry.track] });
                        pushToast({ title: 'Added to Up Next', subtitle: entry.track.title, tone: 'brass' });
                      }}
                      title="Add to Queue"
                      className="rounded-full p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                    >
                      <Plus size={12} weight="light" />
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.88 }}
                      type="button"
                      onClick={() => nominateTrack(entry.track)}
                      title="Nominate to Ballot"
                      className="rounded-full p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                    >
                      <ListChecks size={12} weight="light" />
                    </motion.button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}
