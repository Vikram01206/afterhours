import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRoomStore } from '../state/useRoomStore';

/** Side-by-side layout from 1024 px up, one view at a time below that. */
export function useIsWide(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia('(min-width: 1024px)');
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => window.matchMedia('(min-width: 1024px)').matches,
  );
}

/** True for guests in a room where only the host runs the music. */
export function useLocked(): boolean {
  return useRoomStore((s) => s.hostOnlyControl && !s.you?.isHost);
}

/** A set of ids that forget themselves, for "Added" ticks. */
export function useFlash(ms = 1800): [ReadonlySet<string>, (id: string) => void] {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const live = timers.current;
    return () => live.forEach(clearTimeout);
  }, []);
  const flash = useCallback(
    (id: string) => {
      setIds((prev) => new Set(prev).add(id));
      const t = setTimeout(() => {
        timers.current.delete(t);
        setIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, ms);
      timers.current.add(t);
    },
    [ms],
  );
  return [ids, flash];
}
