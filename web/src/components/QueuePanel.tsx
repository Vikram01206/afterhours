import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowsClockwise,
  ArrowUp,
  Check,
  ListChecks,
  MagnifyingGlass,
  Play,
  Plus,
  Sparkle,
  SpinnerGap,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { formatTime, isStreamableTrackSource, type UnifiedTrack } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { resolveArtworkUrl } from '../config';

const SPRING = { type: 'spring' as const, stiffness: 360, damping: 28 };

export function QueuePanel() {
  const queue = useRoomStore((s) => s.queue);
  const uploads = useRoomStore((s) => s.uploads);
  const playbackTrack = useRoomStore((s) => s.playback.track);
  const suggestions = useRoomStore((s) => s.suggestions);
  const suggestionsLoading = useRoomStore((s) => s.suggestionsLoading);
  const suggestionsPage = useRoomStore((s) => s.suggestionsPage);
  const refreshSuggestions = useRoomStore((s) => s.refreshSuggestions);
  const history = useRoomStore((s) => s.history);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const sendControl = useRoomStore((s) => s.sendControl);
  const searchTracks = useRoomStore((s) => s.searchTracks);
  const uploadAudio = useRoomStore((s) => s.uploadAudio);
  const deleteUpload = useRoomStore((s) => s.deleteUpload);
  const nominateTrack = useRoomStore((s) => s.nominateTrack);
  const pushToast = useRoomStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedTrack[]>([]);
  const [fullOnly, setFullOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingUploadId, setDeletingUploadId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [nominatedIds, setNominatedIds] = useState<Record<string, boolean>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);

  const locked = hostOnlyControl && !isHost;

  const markTransient = (setter: React.Dispatch<React.SetStateAction<Record<string, boolean>>>, id: string) => {
    setter((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setter((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 1700);
  };

  const handleQueueAdd = (track: UnifiedTrack) => {
    sendControl({ action: 'queueAdd', tracks: [track] });
    markTransient(setAddedIds, track.id);
    pushToast({ title: 'Added to Up Next', subtitle: `${track.title} · ${track.artist}`, tone: 'brass' });
  };

  const handleNominate = (track: UnifiedTrack) => {
    nominateTrack(track);
    markTransient(setNominatedIds, track.id);
  };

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

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      const track = await uploadAudio(file);
      sendControl({ action: 'queueAdd', tracks: [track] });
      pushToast({ title: 'Uploaded & queued', subtitle: track.title, tone: 'brass' });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const upcoming = queue.items.map((track, idx) => ({ track, idx })).slice(Math.max(0, queue.index + 1));
  const queuedIds = new Set([
    ...(playbackTrack ? [playbackTrack.id] : []),
    ...upcoming.map((u) => u.track.id),
  ]);
  const allEligibleSuggestions = suggestions.filter((t) => !queuedIds.has(t.id));
  const pageSize = 5;
  const startIdx = allEligibleSuggestions.length > 0 ? (suggestionsPage * pageSize) % allEligibleSuggestions.length : 0;
  const filteredSuggestions = allEligibleSuggestions.slice(startIdx, startIdx + pageSize);
  const canSuggest = Boolean(
    (playbackTrack && isStreamableTrackSource(playbackTrack.source)) ||
      allEligibleSuggestions.length > 0 ||
      history.some((h) => isStreamableTrackSource(h.track.source)) ||
      queue.items.some((t) => isStreamableTrackSource(t.source)),
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Unified search input */}
      <form
        onSubmit={handleSearch}
        className="flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[rgba(18,15,13,0.65)] px-3 py-2 transition focus-within:border-[var(--brass-border)]"
      >
        <MagnifyingGlass size={14} weight="light" className="shrink-0 text-[var(--ink-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search songs to play or vote..."
          className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
        />
        {searching ? (
          <SpinnerGap size={14} weight="light" className="animate-spin text-[var(--brass)]" />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setResults([]);
              setSearchError(null);
            }}
            className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            aria-label="Clear search"
          >
            <X size={13} weight="light" />
          </button>
        ) : null}
      </form>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 thin-scroll">
        <AnimatePresence>
          {searchError && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="rounded-xl border border-red-400/25 bg-red-950/20 px-3 py-2 text-[11px] text-red-200"
            >
              {searchError}
            </motion.p>
          )}
        </AnimatePresence>

        {/* Search results with staggered cascade & morphing Add button */}
        <AnimatePresence>
          {results.length > 0 && (() => {
            const visibleResults = fullOnly ? results.filter((t) => t.source !== 'itunes') : results;
            const previewCount = results.filter((t) => t.source === 'itunes').length;
            return (
            <motion.section
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] uppercase tracking-[0.16em] text-[var(--brass)]">Search Results</p>
                {previewCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFullOnly((v) => !v)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                      fullOnly
                        ? 'border-[var(--brass)] bg-[var(--brass-soft)] text-[var(--brass)]'
                        : 'border-[var(--hairline)] text-[var(--ink-muted)] hover:border-[var(--brass-border)] hover:text-[var(--ink-secondary)]'
                    }`}
                  >
                    {fullOnly ? 'Full tracks only' : `Hide ${previewCount} 30s previews`}
                  </button>
                )}
              </div>
              {visibleResults.length === 0 ? (
                <p className="rounded-xl border border-[var(--hairline)] px-3 py-2 text-[11px] text-[var(--ink-muted)]">
                  Only 30s iTunes previews matched this query — click &ldquo;Full tracks only&rdquo; to show them or upload an MP3/M4A.
                </p>
              ) : (
              visibleResults.map((t, i) => {
                const isAdded = Boolean(addedIds[t.id]);
                const isNominated = Boolean(nominatedIds[t.id]);
                return (
                  <motion.div
                    key={t.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...SPRING, delay: Math.min(i * 0.028, 0.22) }}
                    className="group flex items-center gap-2.5 rounded-xl border border-transparent p-1.5 transition hover:border-[var(--hairline)] hover:bg-[rgba(239,231,226,0.03)]"
                  >
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#241e1a]">
                      {t.artworkUrl && <img src={resolveArtworkUrl(t.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-medium text-[var(--ink-primary)]">{t.title}</p>
                        {t.source === 'itunes' && (
                          <span className="shrink-0 rounded border border-[var(--hairline)] px-1 py-0 text-[9px] uppercase tracking-wider text-[var(--ink-muted)]">
                            30s
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-[var(--ink-muted)]">
                        {t.artist}
                        {t.durationSec ? ` · ${formatTime(t.durationSec)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      {!locked && (
                        <motion.button
                          whileTap={{ scale: 0.88 }}
                          type="button"
                          onClick={() => {
                            sendControl({ action: 'setTrack', track: t, isPlaying: true });
                            pushToast({ title: 'Now spinning', subtitle: t.title, tone: 'brass' });
                          }}
                          title="Play now"
                          aria-label={`Play ${t.title}`}
                          className="rounded-full p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                        >
                          <Play size={12} weight="fill" />
                        </motion.button>
                      )}

                      {/* Unmistakable Queue Add feedback button */}
                      <motion.button
                        whileTap={{ scale: 0.88 }}
                        layout
                        type="button"
                        onClick={() => handleQueueAdd(t)}
                        title={isAdded ? 'Added to Up Next' : 'Add to queue'}
                        aria-label={`Add ${t.title} to queue`}
                        className={`flex h-7 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors ${
                          isAdded
                            ? 'border-[var(--brass)] bg-[var(--brass)] text-[#181411]'
                            : 'border-transparent text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]'
                        }`}
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {isAdded ? (
                            <motion.span
                              key="added"
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.6, opacity: 0 }}
                              transition={{ duration: 0.16 }}
                              className="flex items-center gap-1"
                            >
                              <Check size={11} weight="bold" />
                              <span>Added</span>
                            </motion.span>
                          ) : (
                            <motion.span
                              key="add"
                              initial={{ scale: 0.7, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.7, opacity: 0 }}
                              transition={{ duration: 0.14 }}
                            >
                              <Plus size={13} weight="light" />
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </motion.button>

                      <motion.button
                        whileTap={{ scale: 0.88 }}
                        type="button"
                        onClick={() => handleNominate(t)}
                        title="Nominate to Ballot"
                        aria-label={`Nominate ${t.title}`}
                        className={`rounded-full p-1.5 transition-colors ${
                          isNominated
                            ? 'bg-[var(--brass-soft)] text-[var(--brass)]'
                            : 'text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]'
                        }`}
                      >
                        {isNominated ? <Check size={13} weight="bold" /> : <ListChecks size={13} weight="light" />}
                      </motion.button>
                    </div>
                  </motion.div>
                );
              }))}
            </motion.section>
            );
          })()}
        </AnimatePresence>

        {/* Up Next Queue with fluid Framer Motion reordering */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
              <span>Up Next</span>
              <motion.span
                key={upcoming.length}
                initial={{ scale: 1.35, color: '#d4b475' }}
                animate={{ scale: 1, color: '#94877e' }}
                transition={SPRING}
                className="font-mono-num"
              >
                ({upcoming.length})
              </motion.span>
            </p>
            {upcoming.length > 0 && !locked && (
              <button
                type="button"
                onClick={() => sendControl({ action: 'queueClear' })}
                className="text-[11px] text-[var(--ink-muted)] transition hover:text-[var(--brass)]"
              >
                Clear
              </button>
            )}
          </div>

          {upcoming.length === 0 ? (
            <p className="rounded-xl border border-[var(--hairline)] px-3 py-4 text-center text-xs text-[var(--ink-muted)]">
              {playbackTrack ? 'No tracks queued after this one.' : 'Queue is empty — search or upload a track.'}
            </p>
          ) : (
            <div className="divide-y divide-[var(--hairline)]">
              <AnimatePresence initial={false}>
                {upcoming.map(({ track, idx }) => (
                  <motion.div
                    key={`${track.id}-${idx}`}
                    layout
                    initial={{ opacity: 0, x: 18, scale: 0.96 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -16, scale: 0.95 }}
                    transition={SPRING}
                    className="group flex items-center gap-2.5 py-2"
                  >
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#241e1a]">
                      {track.artworkUrl && <img src={resolveArtworkUrl(track.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs text-[var(--ink-primary)]">{track.title}</p>
                      <p className="truncate text-[10px] text-[var(--ink-muted)]">
                        {track.artist} ·{' '}
                        <span className={track.source === 'upload' ? 'text-[var(--brass)]' : ''}>
                          {track.source === 'upload' ? track.formatLabel : 'Stream'}
                        </span>
                      </p>
                    </div>
                    {!locked && (
                      <div className="flex items-center gap-0.5 opacity-100 transition md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100">
                        <motion.button
                          whileTap={{ scale: 0.85 }}
                          type="button"
                          onClick={() => sendControl({ action: 'queueMove', fromIndex: idx, toIndex: Math.max(queue.index + 1, idx - 1) })}
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--brass)]"
                          title="Move up"
                          aria-label={`Move ${track.title} up`}
                        >
                          <ArrowUp size={12} weight="light" />
                        </motion.button>
                        <motion.button
                          whileTap={{ scale: 0.85 }}
                          type="button"
                          onClick={() => sendControl({ action: 'queueMove', fromIndex: idx, toIndex: Math.min(queue.items.length - 1, idx + 1) })}
                          className="p-1 text-[var(--ink-muted)] hover:text-[var(--brass)]"
                          title="Move down"
                          aria-label={`Move ${track.title} down`}
                        >
                          <ArrowDown size={12} weight="light" />
                        </motion.button>
                        <motion.button
                          whileTap={{ scale: 0.85 }}
                          type="button"
                          onClick={() => sendControl({ action: 'queueRemove', index: idx })}
                          className="p-1 text-[var(--ink-muted)] hover:text-red-300"
                          title="Remove"
                          aria-label={`Remove ${track.title}`}
                        >
                          <X size={12} weight="light" />
                        </motion.button>
                      </div>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </section>

        {/* Non-Autoplaying Suggestions + Refreshable Suggest Button */}
        {(canSuggest || suggestionsLoading || filteredSuggestions.length > 0) && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
                Suggested Next
              </p>
              <motion.button
                whileTap={{ scale: 0.94 }}
                type="button"
                disabled={suggestionsLoading}
                onClick={() => void refreshSuggestions()}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-2.5 py-1 text-[10px] font-medium text-[var(--brass)] transition hover:bg-[var(--brass)] hover:text-[#181411] disabled:opacity-50"
                title="Suggest similar tracks (click again to refresh)"
              >
                {filteredSuggestions.length > 0 ? (
                  <ArrowsClockwise size={11} weight="bold" className={suggestionsLoading ? 'animate-spin' : ''} />
                ) : (
                  <Sparkle size={11} weight="fill" />
                )}
                <span>{suggestionsLoading ? 'Finding...' : filteredSuggestions.length > 0 ? 'Refresh' : 'Suggest'}</span>
              </motion.button>
            </div>
            {suggestionsLoading && filteredSuggestions.length === 0 ? (
              <p className="rounded-xl border border-[var(--hairline)] px-3 py-2.5 text-center text-[11px] text-[var(--ink-muted)]">
                Finding similar songs...
              </p>
            ) : filteredSuggestions.length === 0 ? (
              <p className="rounded-xl border border-[var(--hairline)] px-3 py-2.5 text-center text-[11px] text-[var(--ink-muted)]">
                Tap Suggest to browse similar songs without auto-playing.
              </p>
            ) : (
              <div className="divide-y divide-[var(--hairline)]">
                {filteredSuggestions.map((t) => {
                  const isAdded = Boolean(addedIds[t.id]);
                  const isNominated = Boolean(nominatedIds[t.id]);
                  return (
                    <div key={t.id} className="group flex items-center gap-2.5 py-1.5">
                      <div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg bg-[#241e1a]">
                        {t.artworkUrl && (
                          <img src={resolveArtworkUrl(t.artworkUrl) ?? ''} alt="" className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs text-[var(--ink-primary)]">{t.title}</p>
                        <p className="truncate text-[10px] text-[var(--ink-muted)]">
                          {t.artist}
                          {t.durationSec ? ` · ${formatTime(t.durationSec)}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        {!locked && (
                          <button
                            type="button"
                            onClick={() => {
                              sendControl({ action: 'setTrack', track: t, isPlaying: true });
                              pushToast({ title: 'Now spinning', subtitle: t.title, tone: 'brass' });
                            }}
                            title="Play now"
                            aria-label={`Play ${t.title}`}
                            className="rounded-full p-1 text-[var(--ink-secondary)] hover:bg-[var(--brass-soft)] hover:text-[var(--brass)]"
                          >
                            <Play size={11} weight="fill" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleQueueAdd(t)}
                          title={isAdded ? 'Added to queue' : 'Add to queue'}
                          aria-label={`Add ${t.title} to queue`}
                          className={`rounded-full border px-2.5 py-1 text-[10px] font-medium transition ${
                            isAdded
                              ? 'border-[var(--brass)] bg-[var(--brass)] text-[#181411]'
                              : 'border-[var(--aura-border)] bg-[var(--aura-soft)] text-[var(--ink-primary)] hover:border-[var(--brass-border)] hover:text-[var(--brass)]'
                          }`}
                        >
                          {isAdded ? 'Added' : '+ Queue'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNominate(t)}
                          title="Nominate to Ballot"
                          aria-label={`Nominate ${t.title}`}
                          className={`rounded-full p-1 transition ${
                            isNominated
                              ? 'bg-[var(--brass-soft)] text-[var(--brass)]'
                              : 'text-[var(--ink-muted)] hover:text-[var(--brass)]'
                          }`}
                        >
                          {isNominated ? <Check size={12} weight="bold" /> : <ListChecks size={12} weight="light" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Room Uploads Library */}
        {uploads.length > 0 && (
          <section className="space-y-1.5">
            <p className="text-[10px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
              Room Uploads ({uploads.length})
            </p>
            <div className="divide-y divide-[var(--hairline)]">
              {uploads.map((u) => (
                <div key={u.id} className="flex items-center gap-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-[var(--ink-primary)]">{u.title}</p>
                    <p className="truncate text-[10px] text-[var(--ink-muted)]">
                      {u.formatLabel} · {u.uploadedBy ?? 'Member'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <motion.button
                      whileTap={{ scale: 0.92 }}
                      type="button"
                      onClick={() => handleQueueAdd(u)}
                      className="rounded-full border border-[var(--aura-border)] bg-[var(--aura-soft)] px-2.5 py-1 text-[10px] font-medium text-[var(--ink-primary)] hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
                    >
                      + Queue
                    </motion.button>
                    {!locked && (
                      <motion.button
                        whileTap={{ scale: 0.88 }}
                        type="button"
                        disabled={deletingUploadId === u.sourceTrackId}
                        onClick={async () => {
                          setUploadError(null);
                          setDeletingUploadId(u.sourceTrackId);
                          try {
                            await deleteUpload(u.sourceTrackId);
                          } catch (err) {
                            setUploadError(err instanceof Error ? err.message : 'Unable to delete upload.');
                          } finally {
                            setDeletingUploadId(null);
                          }
                        }}
                        title={`Delete ${u.title}`}
                        aria-label={`Delete uploaded track ${u.title}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--ink-muted)] transition hover:border-red-400/40 hover:bg-red-950/35 hover:text-red-300 disabled:opacity-45"
                      >
                        {deletingUploadId === u.sourceTrackId ? (
                          <SpinnerGap size={12} className="animate-spin" />
                        ) : (
                          <Trash size={12} weight="light" />
                        )}
                      </motion.button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Velvet-Glass Local Upload Tray */}
      <motion.div
        whileHover={{ scale: 1.005 }}
        whileTap={{ scale: 0.99 }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void handleFiles(e.dataTransfer.files);
        }}
        onClick={() => fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}
        className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-3 text-center transition ${
          dragActive
            ? 'border-[var(--brass)] bg-[var(--brass-soft)]'
            : 'border-[var(--aura-border)] bg-[var(--aura-soft)] hover:border-[var(--brass)]'
        }`}
      >
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.opus"
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <div className="flex items-center justify-center gap-2 text-xs text-[var(--ink-primary)]">
          {uploading ? (
            <SpinnerGap size={15} weight="light" className="animate-spin text-[var(--brass)]" />
          ) : (
            <UploadSimple size={15} weight="light" className="text-[var(--brass)]" />
          )}
          <span>{uploading ? 'Uploading to room...' : 'Drop MP3, WAV, FLAC, or M4A'}</span>
        </div>
        {uploadError && <p className="mt-1 text-[11px] text-red-300">{uploadError}</p>}
      </motion.div>
    </div>
  );
}
