import { useEffect, useRef, useState } from 'react';
import { coverForCanvas } from '../lib/light';
import { splitTitle } from '../lib/titles';
import { audioEngine } from '../audio/engine';
import { useRoomStore } from '../state/useRoomStore';

/**
 * YouTube stops its player when a phone's screen goes off; that is theirs to decide.
 * Everything else plays through our own audio, which is allowed to carry on.
 */
export const useStopsWithScreen = (): boolean =>
  useRoomStore((s) => s.playback.track?.source === 'youtube' && s.youtubeMode === 'embed');

export const isTouchPhone = (): boolean => window.matchMedia('(pointer: coarse)').matches;

/** Song, cover and buttons on the lock screen, for songs that play with the screen off. */
export function useLockScreen(): void {
  const track = useRoomStore((s) => s.playback.track);
  const roomName = useRoomStore((s) => s.roomName);
  const playing = useRoomStore((s) => s.playback.isPlaying && !s.locallyPaused);
  const seq = useRoomStore((s) => s.playback.seq);
  const locked = useRoomStore((s) => s.hostOnlyControl && !s.you?.isHost);
  const notOurs = useStopsWithScreen();

  useEffect(() => {
    // Phones only let a page start sound after a touch, and each of the two players needs its own.
    const unlock = () => audioEngine.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    if (!track || notOurs) {
      ms.metadata = null;
      return;
    }
    const art = track.artworkUrl ? coverForCanvas(track.artworkUrl) : null;
    ms.metadata = new MediaMetadata({
      title: splitTitle(track.title).title,
      artist: track.artist,
      album: roomName || 'Afterhours',
      artwork: art ? [{ src: new URL(art, window.location.href).href, sizes: '512x512' }] : [],
    });
    return () => {
      ms.metadata = null;
    };
  }, [track, roomName, notOurs]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || !track || notOurs) return;
    const room = useRoomStore.getState;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // This phone does not have that button
      }
    };
    // From the lock screen, pause is only for you. The room plays on.
    set('pause', () => room().pauseHere());
    set('play', () => room().resumeHere());
    set('nexttrack', locked ? null : () => room().sendControl({ action: 'next' }));
    set('previoustrack', locked ? null : () => room().sendControl({ action: 'previous' }));
    set('seekto', locked ? null : (d) => d.seekTime != null && room().sendControl({ action: 'seek', positionMs: Math.round(d.seekTime * 1000) }));
    return () => (['pause', 'play', 'nexttrack', 'previoustrack', 'seekto'] as const).forEach((a) => set(a, null));
  }, [track, notOurs, locked]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || !track || notOurs) return;
    ms.playbackState = playing ? 'playing' : 'paused';
    const t = setTimeout(() => {
      const duration = audioEngine.durationSec || track.durationSec || 0;
      if (duration > 0) ms.setPositionState?.({ duration, position: Math.min(duration, audioEngine.currentTimeSec), playbackRate: 1 });
    }, 600);
    return () => clearTimeout(t);
  }, [track, notOurs, playing, seq]);
}

/** Keep the screen from switching itself off while `on`. */
export function useStayAwake(on: boolean): void {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const hold = async () => {
      if (document.hidden || over) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (over) void lock.release();
      } catch {
        // Low battery, or not allowed here
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}

/** How long a phone is left alone before its screen goes dark. */
const PUT_DOWN_MS = 60_000;

/**
 * Locking the phone would stop a YouTube song, so the screen goes black by itself instead,
 * once the phone has been put down. Nobody should have to remember a button for that.
 */
export function useGoDark(on: boolean, goDark: () => void): void {
  const act = useRef(goDark);
  act.current = goDark;
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout>;
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Something is open, or half written. Leave them to it and look again later.
        const busy = document.hidden || document.querySelector('[role="dialog"]') || document.activeElement?.matches('input, textarea');
        if (busy) again();
        else act.current();
      }, PUT_DOWN_MS);
    };
    again();
    const touched = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const e of touched) window.addEventListener(e, again, { passive: true });
    document.addEventListener('visibilitychange', again);
    return () => {
      clearTimeout(timer);
      for (const e of touched) window.removeEventListener(e, again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [on]);
}

/** True once `waiting` has gone on for this long. */
export function useOutlasted(waiting: boolean, ms: number): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    setOver(false);
    if (!waiting) return;
    const t = setTimeout(() => setOver(true), ms);
    return () => clearTimeout(t);
  }, [waiting, ms]);
  return over;
}

/** Back from a locked screen: pick the song up where the room is, and say why it stopped. */
export function useComeBack(): void {
  const told = useRef(false);
  useEffect(() => {
    let left = 0;
    const onChange = () => {
      if (document.hidden) {
        left = Date.now();
        return;
      }
      const s = useRoomStore.getState();
      if (!left || !s.playback.isPlaying || s.locallyPaused) return;
      const away = Date.now() - left;
      left = 0;
      s.unlockAudio();
      const youtube = s.playback.track?.source === 'youtube' && s.youtubeMode === 'embed';
      if (youtube && away > 4000 && !told.current && isTouchPhone()) {
        told.current = true;
        s.pushToast({ title: 'YouTube stops when the phone is locked', subtitle: 'Just put it down. It goes dark and plays on' });
      }
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
}
