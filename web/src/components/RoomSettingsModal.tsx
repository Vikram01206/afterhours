import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SpinnerGap, Trash, X } from '@phosphor-icons/react';
import { useRoomStore } from '../state/useRoomStore';

export interface RoomSettingsTarget {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  hostOnlyControl: boolean;
  doodleLocked?: boolean;
  autoplayEnabled?: boolean;
  crossfadeSec: number;
}

export function RoomSettingsModal({
  target,
  onClose,
  onDeleted,
}: {
  target: RoomSettingsTarget | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const updateRoom = useRoomStore((s) => s.updateRoom);
  const deleteRoom = useRoomStore((s) => s.deleteRoom);
  const clearHistory = useRoomStore((s) => s.clearHistory);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [password, setPassword] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [hostOnlyControl, setHostOnlyControl] = useState(false);
  const [doodleLocked, setDoodleLocked] = useState(false);
  const [crossfadeSec, setCrossfadeSec] = useState(6);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncedCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!target) {
      syncedCodeRef.current = null;
      return;
    }
    // Only seed form inputs when opening or switching rooms — never on parent playhead ticks!
    if (syncedCodeRef.current === target.code) return;
    syncedCodeRef.current = target.code;
    setName(target.name);
    setDescription(target.description);
    setPassword('');
    setIsPublic(target.isPublic);
    setHostOnlyControl(target.hostOnlyControl);
    setDoodleLocked(Boolean(target.doodleLocked));
    setCrossfadeSec(target.crossfadeSec);
    setConfirmDelete(false);
    setConfirmClear(false);
    setError(null);
  }, [target]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await updateRoom(target.code, {
        name: name.trim() || target.name,
        description: description.trim(),
        ...(password.trim() ? { password: password.trim() } : {}),
        isPublic,
        hostOnlyControl,
        doodleLocked,
        crossfadeSec,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await deleteRoom(target.code);
      onClose();
      onDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete room');
    } finally {
      setBusy(false);
    }
  };

  const handleClearHistory = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await clearHistory(target.code);
      setConfirmClear(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear history');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c0a08]/78 p-4 backdrop-blur-md"
          onClick={(e) => e.target === e.currentTarget && onClose()}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="room-settings-title"
            onSubmit={handleSave}
            className="glass-pill relative w-full max-w-md rounded-[2rem] p-7"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="absolute right-5 top-5 rounded-full p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X size={16} weight="light" />
            </button>

            <span className="font-mono-num text-[10px] uppercase tracking-[0.16em] text-[var(--brass)]">
              Room {target.code}
            </span>
            <h3 id="room-settings-title" className="font-serif-display mt-1 text-3xl text-[var(--ink-primary)]">Edit Room</h3>

            <div className="mt-5 space-y-3.5">
              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Room Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  required
                  className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2 text-sm text-[var(--ink-primary)] focus:border-[var(--brass-border)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">Vibe / Note</span>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={160}
                  placeholder="Midnight jazz, rain & rough mixes..."
                  className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">New Room Password (Optional)</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={4}
                  maxLength={64}
                  placeholder="Leave blank to keep existing passcode"
                  className="w-full rounded-xl border border-[var(--hairline)] bg-[rgba(18,15,13,0.82)] px-3.5 py-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brass-border)] focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                  <span className="text-xs text-[var(--ink-primary)]">Public Lobby</span>
                  <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="accent-[#d4b475]" />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                  <span className="text-xs text-[var(--ink-primary)]">Host Mode</span>
                  <input type="checkbox" checked={hostOnlyControl} onChange={(e) => setHostOnlyControl(e.target.checked)} className="accent-[#d4b475]" />
                </label>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                <div>
                  <span className="block text-xs text-[var(--ink-primary)]">Lock Shared Doodle</span>
                  <span className="block text-[10px] text-[var(--ink-muted)]">Prevent anyone from erasing or clearing canvas</span>
                </div>
                <input type="checkbox" checked={doodleLocked} onChange={(e) => setDoodleLocked(e.target.checked)} className="accent-[#d4b475]" />
              </label>

              <div className="flex items-center justify-between rounded-xl border border-[var(--hairline)] bg-[rgba(239,231,226,0.02)] px-3 py-2.5">
                <span className="text-xs text-[var(--ink-primary)]">Crossfade</span>
                <div className="flex items-center gap-1">
                  {[0, 3, 6, 9, 12].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setCrossfadeSec(sec)}
                      className={`font-mono-num rounded-full px-2 py-0.5 text-[10px] transition ${
                        crossfadeSec === sec
                          ? 'bg-[var(--brass)] text-[#181411]'
                          : 'text-[var(--ink-secondary)] hover:bg-white/5'
                      }`}
                    >
                      {sec === 0 ? 'Off' : `${sec}s`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {error && <p className="mt-3 text-xs text-red-300">{error}</p>}

            <div className="mt-6 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="flex items-center gap-1 rounded-full border border-red-400/25 px-3 py-1.5 text-[11px] text-red-300 transition hover:bg-red-950/30"
                  >
                    <Trash size={12} weight="light" />
                    Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete()}
                    className="rounded-full bg-red-500/85 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-red-500"
                  >
                    Confirm Delete
                  </button>
                )}
                {!confirmClear ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmClear(true)}
                    className="rounded-full border border-[var(--hairline)] px-3 py-1.5 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    Clear History
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleClearHistory()}
                    className="rounded-full border border-[var(--brass-border)] bg-[var(--brass-soft)] px-3 py-1.5 text-[11px] text-[var(--brass)]"
                  >
                    Confirm Clear
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 rounded-full bg-[var(--brass)] px-5 py-2 text-xs font-semibold text-[#181411] transition hover:bg-[var(--brass-hover)] disabled:opacity-50"
              >
                {busy && <SpinnerGap size={12} className="animate-spin" />}
                Save
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
