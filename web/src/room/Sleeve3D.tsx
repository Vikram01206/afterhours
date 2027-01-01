import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { UnifiedTrack } from '@afterhours/shared';
import { Cover } from '../components/ui';

const DEPTH = 14;

/**
 * The record that is on, as an object: the disc slides out and turns while music
 * plays, and it flips over for a new song. It does not react to the pointer.
 */
export function Sleeve3D({ track, playing }: { track: UnifiedTrack | null; playing: boolean }) {
  const still = useReducedMotion();

  return (
    <div className="relative aspect-square w-full" style={{ perspective: 1100 }}>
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
            <div className="vinyl relative h-full w-full">
              <span className="spin absolute inset-[32%] overflow-hidden rounded-full bg-accent ring-2 ring-sheet" data-paused={!playing}>
                {track?.artworkUrl && <Cover url={track.artworkUrl} className="h-full w-full !rounded-full" />}
              </span>
              <span className="absolute top-1/2 left-1/2 h-[3%] w-[3%] -translate-1/2 rounded-full bg-sheet ring-[3px] ring-black" />
            </div>
          </motion.div>

          <span
            className="absolute inset-y-0 right-0 bg-black"
            style={{ width: DEPTH, transform: `translateX(50%) rotateY(90deg)` }}
          />
          <span
            className="absolute inset-y-0 left-0 bg-black"
            style={{ width: DEPTH, transform: `translateX(-50%) rotateY(-90deg)` }}
          />
          <span
            className="absolute inset-x-0 bottom-0 bg-black"
            style={{ height: DEPTH, transform: `translateY(50%) rotateX(-90deg)` }}
          />
          <div
            className="absolute inset-0 overflow-hidden cast bg-sheet outline-2 outline-black"
            style={{ transform: `translateZ(${DEPTH / 2}px)` }}
          >
            {track ? (
              <Cover url={track.artworkUrl} className="h-full w-full !rounded-none" />
            ) : (
              <span className="paper display flex h-full w-full items-center justify-center p-[14%] text-center text-[clamp(1.6rem,2.8vw,2.6rem)] outline-[1.5px] -outline-offset-12 outline-black">
                Put something on
              </span>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
