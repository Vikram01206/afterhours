import { useRef, type PointerEvent, type Ref } from 'react';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import type { UnifiedTrack } from '@afterhours/shared';
import { Cover } from '../components/ui';
import { finePointer } from '../lib/smooth';

const DEPTH = 14;

/**
 * The record that is on, as an object: it leans toward the pointer, the disc
 * slides out and turns while music plays, and it flips over for a new song.
 */
export function Sleeve3D({
  track,
  playing,
  embedRef,
  showEmbed,
}: {
  track: UnifiedTrack | null;
  playing: boolean;
  /** YouTube's own player goes here when the room uses it. */
  embedRef: Ref<HTMLDivElement>;
  showEmbed: boolean;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const still = useReducedMotion();
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const spring = { stiffness: 130, damping: 16, mass: 0.6 };
  const rotateY = useSpring(useTransform(px, [-1, 1], [-17, 17]), spring);
  const rotateX = useSpring(useTransform(py, [-1, 1], [13, -13]), spring);

  const lean = (e: PointerEvent) => {
    if (still || !finePointer()) return;
    const r = box.current!.getBoundingClientRect();
    px.set(((e.clientX - r.left) / r.width) * 2 - 1);
    py.set(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  const rest = () => {
    px.set(0);
    py.set(0);
  };

  return (
    <div ref={box} onPointerMove={lean} onPointerLeave={rest} className="relative w-full" style={{ perspective: 1100 }}>
      <div
        ref={embedRef}
        className={showEmbed ? 'pointer-events-none aspect-video w-full overflow-hidden rounded-xl bg-black' : 'hidden'}
      />
      {!showEmbed && (
        <motion.div
          className="relative aspect-square w-full"
          style={{ rotateX, rotateY, transformStyle: 'preserve-3d' }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={track?.id ?? 'empty'}
              className="absolute inset-0"
              style={{ transformStyle: 'preserve-3d' }}
              initial={still ? { opacity: 0 } : { rotateY: 96, scale: 0.9 }}
              animate={still ? { opacity: 1 } : { rotateY: 0, scale: 1 }}
              exit={still ? { opacity: 0 } : { rotateY: -96, scale: 0.9, transition: { duration: 0.28, ease: [0.5, 0, 0.9, 0.4] } }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            >
              <motion.div
                className="absolute inset-[3%]"
                initial={false}
                animate={{ x: playing ? '37%' : '4%' }}
                transition={still ? { duration: 0 } : { type: 'spring', stiffness: 70, damping: 15, delay: 0.25 }}
                style={{ z: -2 }}
              >
                <div className="vinyl spin relative h-full w-full" data-paused={!playing}>
                  <span className="absolute inset-[33%] overflow-hidden rounded-full bg-accent">
                    {track?.artworkUrl && <Cover url={track.artworkUrl} className="h-full w-full !rounded-full" />}
                  </span>
                  <span className="absolute top-1/2 left-1/2 h-[3%] w-[3%] -translate-1/2 rounded-full bg-deep" />
                </div>
              </motion.div>

              <span
                className="absolute inset-y-0 right-0 bg-line"
                style={{ width: DEPTH, transform: `translateX(50%) rotateY(90deg)` }}
              />
              <span
                className="absolute inset-y-0 left-0 bg-line"
                style={{ width: DEPTH, transform: `translateX(-50%) rotateY(-90deg)` }}
              />
              <span
                className="absolute inset-x-0 bottom-0 bg-deep"
                style={{ height: DEPTH, transform: `translateY(50%) rotateX(-90deg)` }}
              />
              <div
                className="absolute inset-0 overflow-hidden rounded-[2px] bg-raised shadow-[0_30px_60px_-18px_rgb(0_0_0/0.6)]"
                style={{ transform: `translateZ(${DEPTH / 2}px)` }}
              >
                {track ? (
                  <Cover url={track.artworkUrl} className="h-full w-full !rounded-none" />
                ) : (
                  <span className="paper display flex h-full w-full items-center justify-center p-[14%] text-center text-[clamp(1.75rem,3.4vw,3rem)] outline-1 -outline-offset-12 outline-line">
                    Put something on
                  </span>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
}
