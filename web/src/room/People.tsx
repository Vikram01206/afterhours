import { useState } from 'react';
import { CrownSimple, PencilSimpleLine, UserPlus } from '@phosphor-icons/react';
import { Avatar, Button, Sheet, Toggle } from '../components/ui';
import { ReactionIcon } from './reactions';
import { useRoomStore } from '../state/useRoomStore';

/** Everyone in the room, and what each of them is doing right now. */
export function People({ onInvite }: { onInvite: () => void }) {
  const members = useRoomStore((s) => s.members);
  const you = useRoomStore((s) => s.you);
  const typing = useRoomStore((s) => s.typingNames);
  const drawing = useRoomStore((s) => s.doodleDrawingNames);
  const reactions = useRoomStore((s) => s.reactions);
  const [open, setOpen] = useState(false);

  // One seat per name: reopening the link on the same phone should not look like two people.
  const here = members.filter((m) => m.connected || m.memberId === you?.memberId);
  const shown = here.slice(0, 7);

  return (
    <>
      <div className="flex items-start gap-1">
        {shown.map((m) => (
          <button
            key={m.memberId}
            type="button"
            onClick={() => setOpen(true)}
            className="relative flex w-16 flex-col items-center gap-1.5 rounded-plate py-1 transition hover:bg-raised"
          >
            <span className="relative">
              <Avatar name={m.displayName} color={m.avatarColor} size={44} />
              {m.isHost && (
                <span title="Host" className="absolute -top-1.5 -right-1.5 rounded-full bg-ink p-[3px] text-sheet">
                  <CrownSimple size={13} weight="fill" />
                </span>
              )}
              {typing[m.memberId] ? (
                <span className="absolute -right-3 -bottom-1 flex gap-0.5 rounded-full bg-ink px-1.5 py-1.5" title="Typing">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="typing-dot h-1 w-1 rounded-full bg-sheet"
                      style={{ animationDelay: `${i * 0.16}s` }}
                    />
                  ))}
                </span>
              ) : drawing[m.memberId] ? (
                <span className="absolute -right-2 -bottom-1 rounded-full bg-ink p-1 text-sheet" title="Drawing">
                  <PencilSimpleLine size={13} weight="bold" />
                </span>
              ) : null}
              {reactions
                .filter((r) => r.memberId === m.memberId)
                .map((r) => (
                  <span
                    key={r.id}
                    className="float-up pointer-events-none absolute top-0 left-1/2 z-30 -ml-5 text-accent drop-shadow-[-2px_2px_0_var(--black)]"
                    style={{ '--drift': `${r.drift}px` } as React.CSSProperties}
                  >
                    <ReactionIcon symbol={r.symbol} size={40} />
                  </span>
                ))}
            </span>
            <span className="w-full truncate text-center text-sm text-ink-2">
              {m.memberId === you?.memberId ? 'You' : m.displayName}
            </span>
          </button>
        ))}
        {here.length > shown.length && (
          <button type="button" onClick={() => setOpen(true)} className="h-12 px-2 text-base font-semibold text-ink-2">
            +{here.length - shown.length}
          </button>
        )}
        <button
          type="button"
          onClick={onInvite}
          className="flex w-16 flex-col items-center gap-1.5 rounded-plate py-1 text-ink-2 transition hover:bg-raised hover:text-ink"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full ring-[1.5px] ring-ink ring-inset">
            <UserPlus size={22} />
          </span>
          <span className="text-sm">Invite</span>
        </button>
      </div>
      <PeopleSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function PeopleSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const members = useRoomStore((s) => s.members);
  const you = useRoomStore((s) => s.you);
  const maxMembers = useRoomStore((s) => s.maxMembers);
  const hostOnly = useRoomStore((s) => s.hostOnlyControl);
  const sendControl = useRoomStore((s) => s.sendControl);
  const connection = useRoomStore((s) => s.connection);
  const roundTripMs = useRoomStore((s) => s.roundTripMs);
  const telemetry = useRoomStore((s) => s.telemetry);
  const here = members.filter((m) => m.connected);

  return (
    <Sheet open={open} onClose={onClose} title="In the room" note={`${here.length} of ${maxMembers} seats taken`}>
      <ul className="space-y-1">
        {here.map((m) => (
          <li key={m.memberId} className="flex items-center gap-3 py-1.5">
            <Avatar name={m.displayName} color={m.avatarColor} size={40} />
            <span className="min-w-0 flex-1 truncate text-base font-medium">
              {m.displayName}
              <span className="text-ink-3">
                {m.memberId === you?.memberId ? ', you' : ''}
                {m.isHost ? ', host' : ''}
              </span>
            </span>
            {you?.isHost && m.memberId !== you.memberId && (
              <Button size="sm" kind="danger" onClick={() => sendControl({ action: 'kick', memberId: m.memberId })}>
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {you?.isHost && (
        <div className="mt-4 border-t border-line/60 pt-2">
          <Toggle
            label="Only I control the music"
            note="Others can still add songs and vote"
            checked={hostOnly}
            onChange={(enabled) => sendControl({ action: 'setHostOnlyControl', enabled })}
          />
        </div>
      )}
      <p className="nums mt-4 text-sm text-ink-3">
        {connection === 'live'
          ? `You are ${Math.abs(telemetry.driftMs)} ms from the room's clock. Server reply time ${Math.max(1, Math.round(roundTripMs))} ms.`
          : 'Reconnecting to the room.'}
      </p>
    </Sheet>
  );
}
