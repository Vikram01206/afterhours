import { motion, type MotionValue } from 'framer-motion';

/**
 * Anchored 1940s Jazz Salon artwork panel with restrained scroll-craft depth planes
 * and subtle atmospheric candlelight/smoke motion (no cursor wobble or card dancing).
 */
export function HeroSalonArtwork({
  artY,
  smokeY,
}: {
  artY?: MotionValue<number>;
  smokeY?: MotionValue<number>;
}) {
  return (
    <div className="relative aspect-[1.41/1] w-full overflow-hidden rounded-[1.8rem] border border-[rgba(213,181,118,0.42)] bg-[#190f0c] shadow-[0_32px_84px_-18px_rgba(0,0,0,0.88),0_0_80px_-24px_rgba(176,82,42,0.28)]">
      {/* Plane 1: Anchored salon painting with restrained vertical scroll parallax */}
      <motion.div style={artY ? { y: artY } : undefined} className="absolute -inset-y-6 inset-x-0">
        <img
          src="/art/hero-salon.jpg"
          alt="Lady in black evening gown holding a crimson wine glass inside a velvet 1940s jazz parlor"
          className="h-full w-full object-cover object-center select-none"
        />
      </motion.div>

      {/* Plane 2: Subtle stationary brass table-lamp glow (no scale bouncing) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-2 left-[2%] h-44 w-44 rounded-full mix-blend-screen opacity-55 md:h-52 md:w-52"
        style={{
          background:
            'radial-gradient(circle, rgba(255,198,108,0.48) 0%, rgba(213,140,56,0.16) 48%, rgba(0,0,0,0) 74%)',
        }}
      />

      {/* Plane 3: Atmospheric curling smoke wisps rising softly with independent scroll rate */}
      <motion.div
        aria-hidden="true"
        style={smokeY ? { y: smokeY } : undefined}
        className="pointer-events-none absolute inset-0"
      >
        <svg
          viewBox="0 0 110 180"
          fill="none"
          className="smoke-wisp-1 absolute left-[42%] top-[4%] h-[36%] w-[16%] blur-[3px]"
        >
          <path
            d="M52 172C52 144 30 128 42 100C54 72 74 56 54 28C42 12 48 4 56 2"
            stroke="#F4EDE2"
            strokeOpacity="0.48"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </svg>
        <svg
          viewBox="0 0 110 180"
          fill="none"
          className="smoke-wisp-2 absolute left-[44%] top-[7%] h-[34%] w-[14%] blur-[4px]"
        >
          <path
            d="M58 164C62 136 42 116 54 88C66 60 36 42 46 14"
            stroke="#D5B576"
            strokeOpacity="0.3"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </svg>
      </motion.div>

      {/* Plane 4: Soft vignette + specular bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[1.8rem] border border-[rgba(255,232,198,0.14)] shadow-[inset_0_1px_0_rgba(255,248,236,0.16)]"
      />
    </div>
  );
}
