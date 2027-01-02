import { useEffect, useRef, useState } from 'react';
import type { RoomSummary } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { Button, Choice, Sheet, TextField, Toggle } from './ui';

export interface RoomSettingsTarget {
  code: string;
  name: string;
  description: string;
  isPublic: boolean;
  hasPassword: boolean;
  hostOnlyControl: boolean;
  doodleLocked: boolean;
  autoplayEnabled: boolean;
  crossfadeSec: number;
  maxMembers: number;
}

export function settingsTargetFrom(r: RoomSummary): RoomSettingsTarget {
  return {
    code: r.code,
    name: r.name,
    description: r.description,
    isPublic: r.isPublic,
    hasPassword: r.hasPassword,
    hostOnlyControl: r.hostOnlyControl,
    doodleLocked: r.doodleLocked,
    autoplayEnabled: r.autoplayEnabled,
    crossfadeSec: r.crossfadeSec,
    maxMembers: r.maxMembers,
  };
}

export function RoomSettingsSheet({
  target,
  standingIn = false,
  onClose,
  onDeleted,
}: {
  target: RoomSettingsTarget | null;
  /** Host for now, while whoever started the room is away. Who gets in, and the room itself, are not theirs to change. */
  standingIn?: boolean;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const updateRoom = useRoomStore((s) => s.updateRoom);
  const deleteRoom = useRoomStore((s) => s.deleteRoom);
  const clearHistory = useRoomStore((s) => s.clearHistory);
  const [form, setForm] = useState<RoomSettingsTarget | null>(target);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [confirming, setConfirming] = useState<'delete' | 'history' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openCode = useRef<string | null>(null);

  useEffect(() => {
    // Fill the form when it opens. The room keeps re-rendering while music plays.
    if (!target) {
      openCode.current = null;
      return;
    }
    if (openCode.current === target.code) return;
    openCode.current = target.code;
    setForm(target);
    setLocked(target.hasPassword);
    setPassword('');
    setConfirming(null);
    setError(null);
  }, [target]);

  const change = (patch: Partial<RoomSettingsTarget>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !target) return;
    if (locked && !target.hasPassword && password.trim().length < 4) {
      setError('The password needs at least 4 characters.');
      return;
    }
    void run(async () => {
      await updateRoom(target.code, {
        name: form.name.trim() || target.name,
        description: form.description.trim(),
        ...(standingIn
          ? {}
          : {
              ...(!locked ? { clearPassword: true } : password.trim() ? { password: password.trim() } : {}),
              isPublic: form.isPublic,
              maxMembers: form.maxMembers,
            }),
        hostOnlyControl: form.hostOnlyControl,
        doodleLocked: form.doodleLocked,
        autoplayEnabled: form.autoplayEnabled,
        crossfadeSec: form.crossfadeSec,
      });
      onClose();
    }, 'Could not save the changes.');
  };

  return (
    <Sheet open={Boolean(target)} onClose={onClose} title="Room settings">
      {form && target && (
        <form onSubmit={save}>
          <div className="space-y-4">
            <TextField
              label="Room name"
              required
              maxLength={60}
              value={form.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <TextField
              label="What's the mood?"
              maxLength={160}
              value={form.description}
              onChange={(e) => change({ description: e.target.value })}
            />
          </div>
          <div className="mt-4 divide-y divide-line/60">
            <Toggle
              label="Keep playing"
              note="When the queue ends, carry on with songs that fit"
              checked={form.autoplayEnabled}
              onChange={(autoplayEnabled) => change({ autoplayEnabled })}
            />
            <Toggle
              label="Only the host controls the music"
              note="Others can still add songs and vote"
              checked={form.hostOnlyControl}
              onChange={(hostOnlyControl) => change({ hostOnlyControl })}
            />
            {!standingIn && (
              <Toggle
                label="Show it to everyone"
                note="Lists the room on the home page"
                checked={form.isPublic}
                onChange={(isPublic) => change({ isPublic })}
              />
            )}
            <Toggle
              label="Protect the drawing"
              note="Nobody can draw on it or wipe it"
              checked={form.doodleLocked}
              onChange={(doodleLocked) => change({ doodleLocked })}
            />
            {!standingIn && <Toggle label="Ask for a password" checked={locked} onChange={setLocked} />}
          </div>
          {locked && !standingIn && (
            <TextField
              className="mt-2"
              label={target.hasPassword ? 'New password (leave empty to keep the old one)' : 'Room password'}
              type="password"
              maxLength={64}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <div className="mt-5 space-y-5">
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Blend between songs</p>
              <Choice
                label="Blend between songs"
                value={form.crossfadeSec}
                onChange={(crossfadeSec) => change({ crossfadeSec })}
                options={[0, 3, 6, 9, 12].map((n) => ({ value: n, label: n ? `${n}s` : 'Off' }))}
              />
            </div>
            {!standingIn && <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Room for</p>
              <Choice
                label="Most people allowed in"
                value={form.maxMembers}
                onChange={(maxMembers) => change({ maxMembers })}
                options={[12, 25, 50].map((n) => ({ value: n, label: `${n} people` }))}
              />
            </div>}
          </div>
          {error && (
            <p role="alert" className="mt-4 text-base text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" busy={busy && !confirming} className="mt-6 w-full">
            Save
          </Button>
          <div className="mt-3 flex gap-2">
            <Button
              kind="quiet"
              className="flex-1"
              busy={busy && confirming === 'history'}
              onClick={() => {
                if (confirming !== 'history') setConfirming('history');
                else
                  void run(async () => {
                    await clearHistory(target.code);
                    setConfirming(null);
                  }, 'Could not clear the history.');
              }}
            >
              {confirming === 'history' ? 'Yes, clear it' : 'Clear history'}
            </Button>
            {!standingIn && <Button
              kind="danger"
              className="flex-1"
              busy={busy && confirming === 'delete'}
              onClick={() => {
                if (confirming !== 'delete') setConfirming('delete');
                else
                  void run(async () => {
                    await deleteRoom(target.code);
                    onClose();
                    onDeleted?.();
                  }, 'Could not delete the room.');
              }}
            >
              {confirming === 'delete' ? 'Yes, delete it' : 'Delete room'}
            </Button>}
          </div>
        </form>
      )}
    </Sheet>
  );
}
