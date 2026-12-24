import { useRef } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion';

/**
 * Interactive 1940s Jazz Salon artwork frame matching the approved design preview.
 * Uses Framer Motion MotionValues outside React state so pointer tilt stays 60fps.
 */
export function HeroSalonArtwork() {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();

  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const springX = useSpring(pointerX, { stiffness: 120, damping: 24 });
  const springY = useSpring(pointerY, { stiffness: 120, damping: 24 });

  const rotateY = useTransform(springX, [-0.5, 0.5], [-3, 3]);
  const rotateX = useTransform(springY, [-0.5, 0.5], [2.5, -2.5]);
  const imgX = useTransform(springX, [-0.5, 0.5], [6, -6]);
  const imgY = useTransform(springY, [-0.5, 0.5], [5, -5]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reduced || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    pointerX.set((e.clientX - rect.left) / rect.width - 0.5);
    pointerY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handlePointerLeave = () => {
    pointerX.set(0);
    pointerY.set(0);
  };

  return (
    <motion.div
      ref={frameRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      initial={reduced ? undefined : { opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
      style={reduced ? undefined : { rotateX, rotateY, transformPerspective: 1100 }}
      className="relative aspect-[1.41/1] w-full overflow-hidden rounded-[1.8rem] border border-[rgba(213,181,118,0.42)] bg-[#190f0c] shadow-[0_32px_84px_-18px_rgba(0,0,0,0.88),0_0_80px_-24px_rgba(176,82,42,0.28)]"
    >
      {/* Parallax & subtle breath over the 1940s Salon Girl artwork */}
      <motion.img
        src="/art/hero-salon.jpg"
        alt="Lady in black evening gown holding a crimson wine glass inside a velvet 1940s jazz parlor"
        style={reduced ? undefined : { x: imgX, y: imgY }}
        animate={reduced ? undefined : { scale: [1.03, 1.055, 1.03] }}
        transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
        className="h-full w-full scale-[1.03] object-cover object-center select-none"
      />

      {/* Brass Table Lamp Warm Candlelight Flicker (bottom-left) */}
      <motion.div
        aria-hidden="true"
        animate={reduced ? undefined : { opacity: [0.42, 0.72, 0.48, 0.66, 0.42], scale: [0.98, 1.05, 1] }}
        transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute -bottom-2 left-[2%] h-44 w-44 rounded-full mix-blend-screen md:h-52 md:w-52"
        style={{
          background:
            'radial-gradient(circle, rgba(255,198,108,0.52) 0%, rgba(213,140,56,0.18) 48%, rgba(0,0,0,0) 74%)',
        }}
      />

      {/* Wine Goblet Ruby Shimmer */}
      <motion.div
        aria-hidden="true"
        animate={reduced ? undefined : { opacity: [0.24, 0.5, 0.24], scale: [0.96, 1.08, 0.96] }}
        transition={{ duration: 5.8, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute left-[42%] top-[28%] h-32 w-32 rounded-full mix-blend-screen"
        style={{
          background:
            'radial-gradient(circle, rgba(205,58,72,0.42) 0%, rgba(0,0,0,0) 70%)',
        }}
      />

      {/* Curling Animated Smoke Wisps rising smoothly beside her glass */}
      <svg
        aria-hidden="true"
        viewBox="0 0 110 180"
        fill="none"
        className="smoke-wisp-1 pointer-events-none absolute left-[42%] top-[4%] h-[36%] w-[16%] blur-[3px]"
      >
        <path
          d="M52 172C52 144 30 128 42 100C54 72 74 56 54 28C42 12 48 4 56 2"
          stroke="#F4EDE2"
          strokeOpacity="0.52"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 110 180"
        fill="none"
        className="smoke-wisp-2 pointer-events-none absolute left-[44%] top-[7%] h-[34%] w-[14%] blur-[4px]"
      >
        <path
          d="M58 164C62 136 42 116 54 88C66 60 36 42 46 14"
          stroke="#D5B576"
          strokeOpacity="0.34"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>

      {/* Inner Specular Liquid-Glass Bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[1.8rem] border border-[rgba(255,232,198,0.14)] shadow-[inset_0_1px_0_rgba(255,248,236,0.16)]"
      />
    </motion.div>
  );
}
