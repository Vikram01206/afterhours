import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  Check,
  FastForward,
  MagnifyingGlass,
  Plus,
  SpinnerGap,
  Trash,
} from '@phosphor-icons/react';
import { formatTime, type UnifiedTrack } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { resolveArtworkUrl } from '../config';

const SPRING = { type: 'spring' as const, stiffness: 320, damping: 28 };

export function BallotPanel() {
  const ballot = useRoomStore((s) => s.ballot);
  const myId = useRoomStore((s) => s.you?.memberId ?? '');
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const currentTrack = useRoomStore((s) => s.playback.track);
  const playheadSec = useRoomStore((s) => s.playheadSec);
  const durationSec = useRoomStore((s) => s.durationSec);
  const nominateTrack = useRoomStore((s) => s.nominateTrack);
  const toggleVote = useRoomStore((s) => s.toggleVote);
  const removeCandidate = useRoomStore((s) => s.removeCandidate);
  const lockBallotNow = useRoomStore((s) => s.lockBallotNow);
  const voteSkip = useRoomStore((s) => s.voteSkip);
  const searchTracks = useRoomStore((s) => s.searchTracks);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const sorted = [...ballot.candidates].sort((a, b) => {
    if (b.voterIds.length !== a.voterIds.length) return b.voterIds.length - a.voterIds.length;
    return a.createdAtMs - b.createdAtMs;
  });
  const topVotes = Math.max(1, sorted[0]?.voterIds.length ?? 1);
  const remainingSec = durationSec > 0 ? Math.max(0, Math.round(durationSec - playheadSec)) : null;
  const hasSkipVoted = ballot.skipVoteIds.includes(myId);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const found = await searchTracks(query);
      setResults(found);
      if (found.length === 0) setSearchError('No matching tracks found.');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Header & auto-lock status */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
            Up Next Ballot · Round {ballot.roundId}
          </p>
          <p className="text-xs text-[var(--ink-secondary)]">
            {remainingSec !== null && remainingSec > 20
              ? `Auto-locks in ${formatTime(remainingSec - 20)}`
              : 'Locks winner right before track ends'}
          </p>
        </div>
        {sorted.length > 0 && (!hostOnlyControl || isHost) && (
          <motion.button
            whileTap={{ scale: 0.92 }}
            type="button"
            onClick={lockBallotNow}
            className="rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-2.5 py-1 text-[11px] text-[var(--brass)] transition hover:bg-[var(--brass)] hover:text-[#1a1512]"
          >
            Lock Winner
          </motion.button>
        )}
      </div>

      {/* Nominate track search */}
      <form
        onSubmit={handleSearch}
        className="flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.65)] px-3 py-2 focus-within:border-[var(--brass-border)]"
      >
        <MagnifyingGlass size={14} weight="light" className="shrink-0 text-[var(--ink-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Nominate a song for the vote..."
          className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
        />
        {searching && <SpinnerGap size={14} weight="light" className="animate-spin text-[var(--brass)]" />}
      </form>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 thin-scroll">
        {searchError && (
          <p className="rounded-xl border border-red-400/25 bg-red-950/20 px-3 py-2 text-[11px] text-red-200">
            {searchError}
          </p>
        )}

        <AnimatePresence>
          {results.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="space-y-1 rounded-2xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.45)] p-2"
            >
              {results.slice(0, 5).map((t) => (
                <div key={t.id} className="flex items-center gap-2 py-1">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-[var(--ink-primary)]">{t.title}</p>
                    <p className="truncate text-[10px] text-[var(--ink-muted)]">{t.artist}</p>
                  </div>
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    type="button"
                    onClick={() => {
                      nominateTrack(t);
                      setResults([]);
                      setQuery('');
                    }}
                    className="flex items-center gap-1 rounded-full border border-[var(--brass-border)] px-2.5 py-0.5 text-[10px] text-[var(--brass)] hover:bg-[var(--brass-soft)]"
                  >
                    <Plus size={10} weight="light" />
                    <span>Nominate</span>
                  </motion.button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {sorted.length === 0 ? (
          <div className="rounded-2xl border border-[var(--hairline)] px-4 py-8 text-center">
            <p className="font-serif-display text-lg text-[var(--ink-primary)]">Ballot is open</p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Nominate tracks above or from Queue search — friends vote on what spins next.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <AnimatePresence initial={false}>
              {sorted.map((c, idx) => {
                const voted = c.voterIds.includes(myId);
                const pct = Math.round((c.voterIds.length / topVotes) * 100);
                const canRemove = c.nominatedById === myId || isHost;
                return (
                  <motion.div
                    key={c.id}
                    layout
                    initial={{ opacity: 0, y: 12, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
                    transition={SPRING}
                    className="relative overflow-hidden rounded-2xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.025)] p-2.5"
                  >
                    {/* Spring-animated brass vote tally bar */}
                    <motion.div
                      animate={{ width: `${pct}%` }}
                      transition={SPRING}
                      className="pointer-events-none absolute inset-y-0 left-0"
                      style={{
                        background: idx === 0 ? 'rgba(212, 180, 117, 0.16)' : 'rgba(239, 231, 226, 0.05)',
                      }}
                    />
                    <div className="relative flex items-center gap-2.5">
                      <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#241e1a]">
                        {c.track.artworkUrl && <img src={resolveArtworkUrl(c.track.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[var(--ink-primary)]">{c.track.title}</p>
                        <p className="truncate text-[10px] text-[var(--ink-muted)]">
                          {c.track.artist} · by {c.nominatedByName}
                        </p>
                      </div>
                      {canRemove && (
                        <button
                          type="button"
                          onClick={() => removeCandidate(c.id)}
                          className="p-1 text-[var(--ink-muted)] hover:text-red-300"
                          title="Remove nominee"
                          aria-label={`Remove ${c.track.title}`}
                        >
                          <Trash size={12} weight="light" />
                        </button>
                      )}
                      <motion.button
                        whileTap={{ scale: 0.88 }}
                        type="button"
                        onClick={() => toggleVote(c.id)}
                        className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          voted
                            ? 'border-[var(--brass)] bg-[var(--brass)] text-[#1a1512]'
                            : 'border-[var(--hairline)] bg-[rgba(18,15,13,0.55)] text-[var(--ink-primary)] hover:border-[var(--brass-border)]'
                        }`}
                      >
                        {voted ? <Check size={11} weight="bold" /> : <ArrowUp size={11} weight="light" />}
                        <motion.span
                          key={c.voterIds.length}
                          initial={{ scale: 1.3 }}
                          animate={{ scale: 1 }}
                          className="font-mono-num"
                        >
                          {c.voterIds.length}
                        </motion.span>
                      </motion.button>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Vote-to-Skip Strip */}
      {currentTrack && (
        <div className="flex items-center justify-between rounded-2xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.5)] px-3.5 py-2.5">
          <div>
            <p className="text-xs text-[var(--ink-primary)]">Vote to Skip Current</p>
            <p className="font-mono-num text-[10px] text-[var(--ink-muted)]">
              {ballot.skipVoteIds.length} / {ballot.skipNeeded} votes needed
            </p>
          </div>
          <motion.button
            whileTap={{ scale: 0.92 }}
            type="button"
            onClick={voteSkip}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition ${
              hasSkipVoted
                ? 'border-[var(--brass)] bg-[var(--brass-soft)] text-[var(--brass)]'
                : 'border-[var(--hairline)] text-[var(--ink-secondary)] hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <FastForward size={13} weight="light" />
            <span>{hasSkipVoted ? 'Voted' : 'Skip'}</span>
          </motion.button>
        </div>
      )}
    </div>
  );
}
