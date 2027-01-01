import { useEffect, useRef } from 'react';
import { loadCover } from '../lib/light';
import { gsap, reducedMotion } from '../lib/smooth';
import { splitTitle } from '../lib/titles';
import { setArrivalGain, useRoomStore } from '../state/useRoomStore';
import type { NeedleScene } from '../three/needleScene';

/** Give up on the scene rather than keep anyone waiting at the door. */
const LOAD_LIMIT_MS = 1600;

/**
 * Walking into a room: the needle comes down on whatever is playing, and the
 * music comes up as it lands. Tap anywhere to go straight in.
 */
export function NeedleDrop({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const roomName = useRoomStore((s) => s.roomName);

  useEffect(() => {
    let scene: NeedleScene | null = null;
    let timeline: gsap.core.Timeline | null = null;
    let cancelled = false;
    const sound = { gain: 0 };
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      setArrivalGain(1);
      done.current();
    };
    if (reducedMotion()) {
      finish();
      return;
    }
    setArrivalGain(0);
    let bail = setTimeout(finish, LOAD_LIMIT_MS);

    const track = useRoomStore.getState().playback.track;
    const title = track ? splitTitle(track.title).title : useRoomStore.getState().roomName;
    void Promise.all([
      import('../three/needleScene'),
      import('../three/print').then((m) => m.labelFonts()),
      track?.artworkUrl ? loadCover(track.artworkUrl).catch(() => null) : null,
    ])
      .then(([{ createNeedleScene, NEEDLE_LENGTH, TOUCH_AT }, , cover]) => {
        if (cancelled || !canvas.current || !root.current) return;
        clearTimeout(bail);
        // Browsers slow animation right down in a tab nobody is looking at. The music must not wait for it.
        bail = setTimeout(finish, NEEDLE_LENGTH * 1000 + 1500);
        scene = createNeedleScene(canvas.current, {
          title,
          cover,
          ground: getComputedStyle(root.current).backgroundColor,
        });
        const clock = { t: 0 };
        scene.draw(0);
        timeline = gsap
          .timeline({ onComplete: finish })
          .to(canvas.current, { opacity: 1, duration: 0.35, ease: 'none' }, 0)
          .to(clock, { t: NEEDLE_LENGTH, duration: NEEDLE_LENGTH, ease: 'none', onUpdate: () => scene?.draw(clock.t) }, 0)
          .to(sound, { gain: 1, duration: 0.9, ease: 'power1.in', onUpdate: () => setArrivalGain(sound.gain) }, TOUCH_AT)
          .to(root.current, { opacity: 0, duration: 0.55, ease: 'power1.inOut' }, NEEDLE_LENGTH - 0.5);
      })
      .catch(finish);

    const skip = () => finish();
    const el = root.current;
    el?.addEventListener('pointerdown', skip);
    window.addEventListener('keydown', skip);
    return () => {
      cancelled = true;
      clearTimeout(bail);
      el?.removeEventListener('pointerdown', skip);
      window.removeEventListener('keydown', skip);
      timeline?.kill();
      scene?.dispose();
      setArrivalGain(1);
    };
  }, []);

  return (
    <div ref={root} role="status" aria-label={`Going into ${roomName}`} className="worn fixed inset-0 z-[70] cursor-pointer bg-field">
      <canvas ref={canvas} className="relative h-full w-full opacity-0" />
      <span className="sheet-edge" />
    </div>
  );
}
