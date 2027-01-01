import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DeviceMobileSlash } from '@phosphor-icons/react';
import { langOf, splitTitle } from '../lib/titles';
import { useRoomStore } from '../state/useRoomStore';

const HOLD_MS = 700;
const clockNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function PocketButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Pocket mode: keep playing with a black screen"
      className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-plate text-sm font-medium text-ink-2 active:scale-95"
    >
      <DeviceMobileSlash size={26} />
      Pocket
    </button>
  );
}

/**
 * A black screen that is still on, so a YouTube song keeps playing in a pocket. Taps do
 * nothing; holding for a moment brings the room back.
 */
export function PocketMode({ onClose }: { onClose: () => void }) {
  const track = useRoomStore((s) => s.playback.track);
  const [time, setTime] = useState(clockNow);
  const [dim, setDim] = useState(false);
  const [holding, setHolding] = useState(false);
  const [shift, setShift] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    root.current?.focus();
    // Hide the browser's bars where the phone allows it.
    void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    const quiet = setTimeout(() => setDim(true), 4000);
    const tick = setInterval(() => {
      setTime(clockNow());
      // Nudge the text about so it never burns into the screen.
      setShift((n) => (n + 1) % 5);
    }, 30_000);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(quiet);
      clearInterval(tick);
      if (hold.current) clearTimeout(hold.current);
      window.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const start = () => {
    setDim(false);
    setHolding(true);
    hold.current = setTimeout(() => close.current(), HOLD_MS);
  };
  const stop = () => {
    setHolding(false);
    if (hold.current) clearTimeout(hold.current);
    setTimeout(() => setDim(true), 2500);
  };

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-label="Pocket mode. Hold anywhere to come back."
      tabIndex={-1}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed inset-0 z-[90] flex touch-none flex-col items-center justify-center bg-[#000] px-10 text-center text-cream outline-none select-none"
    >
      <div className="transition duration-1000" style={{ opacity: dim ? 0.16 : 0.75, transform: `translateY(${(shift - 2) * 22}px)` }}>
        <p className="nums text-6xl font-semibold">{time}</p>
        {track && (
          <p lang={langOf(track.title)} className="font-serif mt-5 line-clamp-2 text-xl">
            {splitTitle(track.title).title}
          </p>
        )}
        <p className="mt-10 text-base">Hold anywhere to come back</p>
        <span className="mx-auto mt-4 block h-1 w-40 overflow-hidden bg-cream/20">
          <span
            className="block h-full origin-left bg-accent"
            style={{ transform: `scaleX(${holding ? 1 : 0})`, transition: holding ? `transform ${HOLD_MS}ms linear` : 'transform 150ms' }}
          />
        </span>
      </div>
    </div>,
    document.body,
  );
}
