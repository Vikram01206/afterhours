import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { DotsSixVertical } from '@phosphor-icons/react';
import { Button } from '../components/ui';
import { reducedMotion } from '../lib/smooth';

const KEY = 'afterhours:tour';

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === 'done';
  } catch {
    // Without storage it would come back every time, which is worse than never
    return true;
  }
}

type Place = 'now' | 'queue' | 'chat' | 'draw';

interface Step {
  place: Place;
  /** What to point at. The first one that is on screen is used. */
  targets: string[];
  title: string;
  text: string;
  picture?: () => React.ReactNode;
  phoneOnly?: boolean;
}

const STEPS: Step[] = [
  {
    place: 'now',
    targets: ['code'],
    title: 'This is your room',
    text: 'Send this code or link. Whoever opens it hears the same song, at the same second.',
  },
  {
    place: 'now',
    targets: ['pocket', 'play'],
    title: "Don't lock your phone",
    text: 'YouTube stops when it locks. Just put it down: after a minute the screen goes black and the song plays on. Hold the screen to come back.',
    phoneOnly: true,
  },
  {
    place: 'queue',
    targets: ['search'],
    title: 'Add a song',
    text: 'Search by song, artist or film. Plus adds it to the queue, and play puts it on now for everyone.',
  },
  {
    place: 'queue',
    targets: ['queue', 'search'],
    title: 'Change the order',
    text: 'Hold the dots next to a song and drag it up or down.',
    picture: () => <OrderPicture />,
  },
  {
    place: 'chat',
    targets: ['chat'],
    title: 'Talk over the music',
    text: 'You can see who is typing and who has read your message.',
    picture: () => <ChatPicture />,
  },
  {
    place: 'draw',
    targets: ['draw'],
    title: 'Draw on the wall',
    text: 'One wall for the whole room. Draw with a finger or the mouse and they all see it happen.',
    picture: () => <DrawPicture />,
  },
];

/** Two names changing places, the way a dragged row does. */
function OrderPicture() {
  const [rows, setRows] = useState(['Vaseegara', 'Rowdy Baby', 'Heat Waves']);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = setInterval(() => setRows(([a, b, c]) => [b!, a!, c!]), 1500);
    return () => clearInterval(t);
  }, []);
  return (
    <ul>
      {rows.map((name) => (
        <motion.li
          key={name}
          layout
          transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          className="font-serif flex h-9 items-center justify-between border-b border-line text-base last:border-0"
        >
          {name}
          <DotsSixVertical size={20} weight="bold" className={name === 'Vaseegara' ? 'text-mark' : 'text-ink-3'} />
        </motion.li>
      ))}
    </ul>
  );
}

function ChatPicture() {
  return (
    <div className="text-sm">
      <p className="text-right">
        <span className="inline-block rounded-plate bg-ink px-3 py-1.5 text-base text-sheet">this part 🔥</span>
      </p>
      <p className="mt-1 text-right text-ink-3">Seen by Meera</p>
      <p className="mt-1 flex items-center gap-2 text-ink-2">
        <span className="typing-dots">
          <i />
          <i />
          <i />
        </span>
        Meera is typing
      </p>
    </div>
  );
}

function DrawPicture() {
  return (
    <svg viewBox="0 0 280 80" className="h-20 w-full" fill="none" stroke="var(--mark)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
      <motion.path
        d="M20 58 C46 8 74 8 78 44 C80 66 58 66 62 44 C68 14 112 12 122 42 C128 62 150 60 156 40 C162 20 184 20 188 40 C192 62 222 60 258 22"
        initial={reducedMotion() ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.8, ease: 'easeInOut', repeat: Infinity, repeatDelay: 1.2 }}
      />
    </svg>
  );
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 14;
const EDGE = 14;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Beside the thing it points at: under it if it fits, else to its left, else above, else along the bottom. */
function besides(box: Box, card: { w: number; h: number }): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const midX = clamp(box.x + box.w / 2 - card.w / 2, EDGE, vw - card.w - EDGE);
  if (box.y + box.h + GAP + card.h + EDGE <= vh) return { x: midX, y: box.y + box.h + GAP };
  if (box.x - GAP - card.w >= EDGE) return { x: box.x - GAP - card.w, y: clamp(box.y + box.h / 2 - card.h / 2, EDGE, vh - card.h - EDGE) };
  if (box.y - GAP - card.h >= EDGE) return { x: midX, y: box.y - GAP - card.h };
  return { x: midX, y: vh - card.h - EDGE };
}

/** A short walk around the room, the first time someone comes in. */
export function Tour({ onGo, onClose }: { onGo: (place: Place) => void; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const [steps] = useState(() => STEPS.filter((s) => !s.phoneOnly || window.matchMedia('(pointer: coarse)').matches));
  const step = steps[at]!;
  const last = at === steps.length - 1;

  const finish = useCallback(() => {
    try {
      localStorage.setItem(KEY, 'done');
    } catch {
      // Private mode
    }
    onGo('now');
    onClose();
  }, [onClose, onGo]);

  const go = useRef(onGo);
  go.current = onGo;
  useEffect(() => go.current(step.place), [step.place]);

  // The page moves about as panels change, so keep looking rather than measuring once.
  useLayoutEffect(() => {
    const look = () => {
      const el = step.targets
        .flatMap((t) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${t}"]`)])
        .find((e) => e.offsetWidth > 0 && e.offsetHeight > 0);
      const r = el?.getBoundingClientRect();
      const found = r ? { x: r.left - 6, y: Math.max(6, r.top - 6), w: r.width + 12, h: Math.min(r.height + 12, window.innerHeight - Math.max(6, r.top - 6) - 6) } : null;
      setBox((b) => (b && found && Math.abs(b.x - found.x) + Math.abs(b.y - found.y) + Math.abs(b.w - found.w) + Math.abs(b.h - found.h) < 1 ? b : found));
      const c = card.current;
      if (!c) return;
      const size = { w: c.offsetWidth, h: c.offsetHeight };
      const p = found ? besides(found, size) : { x: (window.innerWidth - size.w) / 2, y: (window.innerHeight - size.h) / 2 };
      setSpot((s) => (s && Math.abs(s.x - p.x) + Math.abs(s.y - p.y) < 1 ? s : p));
    };
    look();
    const t = setInterval(look, 120);
    return () => clearInterval(t);
  }, [step]);

  useEffect(() => card.current?.querySelector<HTMLElement>('[data-next]')?.focus({ preventScroll: true }), [at]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight' && !last) setAt((n) => n + 1);
      else if (e.key === 'ArrowLeft') setAt((n) => Math.max(0, n - 1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [finish, last]);

  const move = { duration: reducedMotion() ? 0 : 0.4, ease: [0.16, 1, 0.3, 1] as const };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="tour-title" className="fixed inset-0 z-50">
      {box && (
        <motion.span
          aria-hidden="true"
          initial={{ opacity: 0, left: box.x, top: box.y, width: box.w, height: box.h }}
          animate={{ opacity: 1, left: box.x, top: box.y, width: box.w, height: box.h }}
          transition={move}
          className="absolute rounded-plate border-[3px] border-accent"
          style={{ boxShadow: '0 0 0 200vmax rgb(18 19 15 / 0.62)' }}
        />
      )}
      <motion.div
        ref={card}
        initial={{ opacity: 0 }}
        animate={spot ? { opacity: 1, left: spot.x, top: spot.y } : { opacity: 0 }}
        transition={move}
        className="paper absolute w-[min(21.5rem,calc(100vw-28px))] rounded-plate border-[1.5px] border-rule p-5"
      >
        <p className="nums text-sm text-ink-3">
          {at + 1} of {steps.length}
        </p>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={at} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
            <h2 id="tour-title" className="display mt-1 text-[1.7rem]">
              {step.title}
            </h2>
            <p className="mt-2 text-base text-ink-2">{step.text}</p>
            {step.picture && (
              <div aria-hidden="true" className="mt-4 rounded-plate bg-raised px-3.5 py-2">
                {step.picture()}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        <div className="mt-5 flex items-center justify-between gap-2">
          {last ? (
            <Button kind="quiet" onClick={() => setAt(at - 1)}>
              Back
            </Button>
          ) : (
            <Button kind="quiet" onClick={finish}>
              Skip
            </Button>
          )}
          <Button data-next="" onClick={() => (last ? finish() : setAt(at + 1))}>
            {last ? 'Got it' : 'Next'}
          </Button>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
