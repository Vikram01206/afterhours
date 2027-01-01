import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, LockSimple, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import type { RoomSummary } from '@afterhours/shared';
import { Avatar, Button, IconButton } from '../components/ui';
import { resolveArtworkUrl } from '../config';
import { LACQUERS, lacquerToVars } from '../lib/light';
import { gsap, reducedMotion } from '../lib/smooth';
import { langOf, splitTitle } from '../lib/titles';

function lacquerFor(code: string) {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LACQUERS[h % LACQUERS.length]!;
}

function Sleeve({ room }: { room: RoomSummary }) {
  const art = resolveArtworkUrl(room.currentTrack?.artworkUrl, 900);
  if (art) return <img src={art} alt="" draggable={false} className="h-full w-full rounded-[2px] object-cover" />;
  return (
    <div
      className="relative flex h-full w-full items-center justify-center rounded-[2px] p-[14%] text-center"
      style={{ ...lacquerToVars(lacquerFor(room.code)), background: 'var(--lacquer)' } as React.CSSProperties}
    >
      <span className="inlay" />
      <span lang={langOf(room.name)} className="display line-clamp-4 text-[clamp(1.5rem,11cqw,3.25rem)] text-accent">
        {room.name}
      </span>
    </div>
  );
}

/**
 * Rooms as records in a crate. Flick through them: the ones you pass fall
 * forward toward you, the next ones wait behind.
 */
export function Crate({
  rooms,
  ownedCodes,
  busyCode,
  onEnter,
  onNew,
  onEdit,
  onDelete,
}: {
  rooms: RoomSummary[];
  ownedCodes: ReadonlySet<string>;
  busyCode: string | null;
  onEnter: (room: RoomSummary) => void;
  onNew: () => void;
  onEdit: (room: RoomSummary) => void;
  onDelete: (room: RoomSummary) => void;
}) {
  const count = rooms.length + 1;
  const [index, setIndex] = useState(0);
  const stage = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const pos = useRef({ v: 0 });
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);

  const place = () => {
    const v = pos.current.v;
    stage.current?.querySelectorAll<HTMLElement>('[data-sleeve]').forEach((el, i) => {
      const d = i - v;
      if (d >= 0) {
        // Waiting behind, each one a little higher and further back
        el.style.transform = `translate3d(0, ${-d * 16}px, ${-d * 105}px) rotateX(${Math.min(d, 1) * -7}deg)`;
        el.style.opacity = String(Math.max(0, Math.min(1, 5.5 - d)));
      } else {
        // Already flicked past: falls toward the viewer and out of the way
        const t = Math.min(1, -d);
        el.style.transform = `translate3d(0, ${t * 60}px, ${t * 150}px) rotateX(${t * 86}deg)`;
        el.style.opacity = String(Math.max(0, 1 - Math.max(0, t - 0.45) * 2.2));
      }
      el.style.zIndex = String(100 - Math.round(Math.abs(d) * 10) - (d < 0 ? 0 : 1));
      el.style.visibility = d < -1.05 || d > 5.5 ? 'hidden' : 'visible';
      el.style.filter = d > 0 ? `brightness(${Math.max(0.4, 1 - d * 0.16)})` : 'none';
    });
  };

  const go = (next: number) => {
    const to = Math.max(0, Math.min(count - 1, next));
    setIndex(to);
    gsap.to(pos.current, {
      v: to,
      duration: reducedMotion() ? 0 : 0.75,
      ease: 'power3.out',
      overwrite: true,
      onUpdate: place,
      onComplete: place,
    });
  };

  useEffect(() => {
    if (index > count - 1) go(count - 1);
    else place();
    // Re-place whenever the set of rooms changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  // The crate swings round to face you as it scrolls in.
  useEffect(() => {
    if (!box.current || reducedMotion()) return;
    const tween = gsap.fromTo(
      box.current,
      { rotateY: -74, rotateX: 16, y: 120 },
      {
        rotateY: -22,
        rotateX: 5,
        y: 0,
        ease: 'none',
        scrollTrigger: { trigger: stage.current, start: 'top 95%', end: 'top 25%', scrub: 0.5 },
      },
    );
    return () => {
      tween.scrollTrigger?.kill();
      tween.kill();
    };
  }, []);

  const room = rooms[index] ?? null;
  const owned = room ? ownedCodes.has(room.code) : false;

  return (
    <div className="grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-16">
      <div
        ref={stage}
        role="group"
        aria-label="Rooms. Use the arrow keys to flick through."
        tabIndex={0}
        className="relative mx-auto mt-36 aspect-square w-[min(68vw,440px)] touch-pan-y select-none md:mt-32"
        style={{ perspective: '1300px', perspectiveOrigin: '50% -10%' }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            go(index + 1);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            go(index - 1);
          }
        }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, from: pos.current.v, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) < 6) return;
          if (!d.moved) {
            d.moved = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            gsap.killTweensOf(pos.current);
          }
          pos.current.v = Math.max(-0.25, Math.min(count - 0.75, d.from - dx / 190));
          place();
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d) return;
          if (d.moved) {
            const dx = e.clientX - d.x;
            go(Math.abs(dx) > 40 ? Math.round(d.from) - Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / 190)) : index);
            return;
          }
          const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-sleeve]');
          const i = Number(hit?.dataset.sleeve ?? index);
          if (i !== index) go(i);
          else if (room) onEnter(room);
          else onNew();
        }}
        onPointerCancel={() => {
          drag.current = null;
          go(index);
        }}
      >
        <div
          ref={box}
          className="absolute inset-0"
          style={{ transformStyle: 'preserve-3d', transform: 'rotateX(5deg) rotateY(-22deg)' }}
        >
        {[...rooms, null].map((r, i) => (
          <div
            key={r?.code ?? 'new'}
            data-sleeve={i}
            className="absolute inset-0 cursor-pointer shadow-[0_24px_50px_-12px_rgb(0_0_0/0.65)]"
            style={{ transformOrigin: '50% 100%', willChange: 'transform', containerType: 'inline-size' }}
          >
            {r ? (
              <Sleeve room={r} />
            ) : (
              <div className="paper flex h-full w-full flex-col items-center justify-center gap-[6%] rounded-[2px] p-[12%] text-center outline-1 -outline-offset-12 outline-line">
                <span className="display text-[clamp(1.5rem,11cqw,3.25rem)]">A blank sleeve, yours to fill</span>
                <Plus size={40} />
              </div>
            )}
          </div>
        ))}
        </div>
      </div>

      <div className="min-h-[17rem] text-center md:text-left" aria-live="polite">
        {room ? (
          <>
            <p className="flex items-center justify-center gap-2 text-base text-ink-3 md:justify-start">
              {room.hasPassword && <LockSimple size={18} weight="fill" aria-label="Needs a password" />}
              {owned ? 'Your room' : room.memberCount > 0 ? `Hosted by ${room.hostName}` : 'Open to everyone'}
            </p>
            <h3 lang={langOf(room.name)} className="display mt-2 text-[clamp(2.75rem,5.6vw,4.75rem)]">
              {room.name}
            </h3>
            {room.description && (
              <p lang={langOf(room.description)} className="font-serif mt-3 text-xl text-ink-2 italic">
                {room.description}
              </p>
            )}
            <p className="mt-4 text-lg text-ink-2">
              {room.currentTrack
                ? `${room.isPlaying ? 'Playing' : 'Last played'} ${splitTitle(room.currentTrack.title).title} by ${room.currentTrack.artist.split(',')[0]}`
                : 'Nothing on yet'}
            </p>
            {room.memberCount > 0 && (
              <div className="mt-4 flex items-center justify-center gap-3 md:justify-start">
                <span className="flex -space-x-2">
                  {room.members.slice(0, 5).map((m, i) => (
                    <span key={i} className="rounded-full ring-2 ring-deep">
                      <Avatar name={m.displayName} color={m.avatarColor} size={32} />
                    </span>
                  ))}
                </span>
                <span className="text-base text-ink-2">{room.memberCount} in there now</span>
              </div>
            )}
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <Button size="lg" busy={busyCode === room.code} onClick={() => onEnter(room)}>
                Go in
              </Button>
              {owned && (
                <>
                  <IconButton label={`Edit ${room.name}`} size={52} onClick={() => onEdit(room)}>
                    <PencilSimple size={22} />
                  </IconButton>
                  <IconButton label={`Delete ${room.name}`} size={52} onClick={() => onDelete(room)}>
                    <Trash size={22} />
                  </IconButton>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <h3 className="display text-[clamp(2.75rem,5.6vw,4.75rem)]">Start your own</h3>
            <p className="mx-auto mt-3 max-w-[34ch] text-lg text-ink-2 md:mx-0">
              Name it, send the code, and put the first song on.
            </p>
            <Button size="lg" className="mt-7" onClick={onNew}>
              Start a room
            </Button>
          </>
        )}
        {count > 1 && (
          <div className="mt-8 flex items-center justify-center gap-1 md:-ml-3 md:justify-start">
            <IconButton label="Previous room" size={52} disabled={index === 0} onClick={() => go(index - 1)}>
              <ArrowLeft size={24} />
            </IconButton>
            <IconButton label="Next room" size={52} disabled={index === count - 1} onClick={() => go(index + 1)}>
              <ArrowRight size={24} />
            </IconButton>
          </div>
        )}
      </div>
    </div>
  );
}
