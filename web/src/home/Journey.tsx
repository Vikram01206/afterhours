import { useEffect, useRef, useState, type ReactNode } from 'react';
import { gsap, ScrollTrigger, finePointer, reducedMotion } from '../lib/smooth';
import type { RecordScene } from './recordScene';

const FRIENDS = ['You', 'Your best friend', 'The one on bad wifi'];
const INTRO_KEY = 'afterhours:intro';

function introSeen(): boolean {
  try {
    return sessionStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

/** The opening of the home page: one record, then the story of getting in sync. */
export function Journey({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const marks = useRef<(HTMLDivElement | null)[]>([]);
  const [still] = useState(reducedMotion);
  const [noGl, setNoGl] = useState(false);

  useEffect(() => {
    const section = root.current;
    const el = canvas.current;
    if (!section || !el) return;
    let scene: RecordScene | null = null;
    let cancelled = false;
    const cleanups: (() => void)[] = [];

    const ctx = gsap.context(() => {
      if (still) return;
      const q = gsap.utils.selector(section);

      const story = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: section,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 0.6,
          onToggle: (self) => scene?.setRunning(self.isActive || self.progress === 0),
        },
        onUpdate: () => scene?.setProgress(story.progress()),
      });
      story
        .to(q('.beat-hero'), { autoAlpha: 0, yPercent: -18, duration: 0.1 }, 0.03)
        .fromTo(q('.beat-apart'), { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: 0.07, ease: 'power2.out' }, 0.2)
        .fromTo(q('.mark'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, 0.26)
        .to(q('.beat-apart'), { autoAlpha: 0, y: -40, duration: 0.05 }, 0.42)
        .fromTo(q('.beat-together'), { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: 0.07, ease: 'power2.out' }, 0.5)
        .to(q('.mark'), { autoAlpha: 0, duration: 0.04 }, 0.68)
        .to(q('.beat-together'), { autoAlpha: 0, y: -40, duration: 0.05 }, 0.74)
        .to(q('.curtain'), { opacity: 1, duration: 0.09 }, 0.91)
        .to({}, { duration: 0.001 }, 1);
    }, section);

    void Promise.all([
      import('./recordScene'),
      // The label is painted once, so its typefaces have to be there first.
      import('../three/parts').then((m) => m.labelFonts()),
    ]).then(([{ createRecordScene }]) => {
      if (cancelled) return;
      try {
        scene = createRecordScene(el, { still });
      } catch {
        setNoGl(true);
        return;
      }
      if (still) return;
      const trigger = ScrollTrigger.getAll().find((t) => t.trigger === section);
      scene.setProgress(trigger?.progress ?? 0);
      scene.onFrame = (points) => {
        points.forEach((p, i) => {
          const mark = marks.current[i];
          if (!mark) return;
          mark.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
          const line = mark.lastElementChild as HTMLElement;
          const text =
            Math.abs(p.offMs) < 12 ? 'right on time' : p.offMs > 0 ? `${p.offMs} ms early` : `${-p.offMs} ms late`;
          if (line.textContent !== text) line.textContent = text;
        });
      };
      scene.setRunning(true);

      // The street lamp flickers on. Once per visit, so coming back is instant.
      const lamp = { power: 0 };
      const show = () => scene?.setPower(lamp.power);
      const intro = gsap.timeline({ onUpdate: show });
      if (introSeen()) intro.to(lamp, { power: 1, duration: 0.5 });
      else {
        intro
          .to(lamp, { power: 0.5, duration: 0.06, delay: 0.25 })
          .to(lamp, { power: 0.08, duration: 0.09 })
          .to(lamp, { power: 0.75, duration: 0.05, delay: 0.16 })
          .to(lamp, { power: 0.2, duration: 0.12 })
          .to(lamp, { power: 1, duration: 1.1, ease: 'power2.out' });
        try {
          sessionStorage.setItem(INTRO_KEY, '1');
        } catch {
          // Private mode: the lamp simply flickers again next time
        }
      }
      cleanups.push(() => intro.kill());

      if (finePointer()) {
        const onMove = (e: PointerEvent) =>
          scene?.setPointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
        window.addEventListener('pointermove', onMove, { passive: true });
        cleanups.push(() => window.removeEventListener('pointermove', onMove));
      }
      const onHide = () => scene?.setRunning(!document.hidden && (trigger?.progress ?? 0) < 1);
      document.addEventListener('visibilitychange', onHide);
      cleanups.push(() => document.removeEventListener('visibilitychange', onHide));
    });

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
      ctx.revert();
      scene?.dispose();
    };
  }, [still]);

  return (
    <section ref={root} className={still ? 'relative' : 'relative h-[460vh]'}>
      <div className={still ? 'relative h-[100svh] overflow-hidden' : 'sticky top-0 h-[100svh] overflow-hidden'}>
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(60% 80% at 80% 12%, oklch(0.5 0.06 84 / 0.34), transparent 65%), radial-gradient(90% 90% at 12% 90%, var(--glow), transparent 70%), linear-gradient(180deg, var(--field), var(--deep))',
          }}
        />
        <span className="inlay z-10" />
        {noGl ? (
          <div className="vinyl spin absolute top-1/2 right-[8%] h-[min(60vh,46vw)] w-[min(60vh,46vw)] -translate-y-1/2" />
        ) : (
          <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />
        )}

        <div className="beat-hero absolute inset-0 flex items-start px-9 pt-28 sm:px-12 md:items-center md:pt-16 lg:px-16">
          {children}
        </div>

        {!still && (
          <>
            <div className="beat-apart invisible absolute inset-x-0 bottom-[7vh] px-5 text-center opacity-0 md:bottom-[9vh]">
              <h2 className="display mx-auto max-w-[20ch] text-[clamp(2.5rem,6vw,5.5rem)]">
                “Three, two, one, play” never works.
              </h2>
            </div>
            <div className="beat-together invisible absolute inset-x-0 bottom-[7vh] px-5 text-center opacity-0 md:bottom-[9vh]">
              <h2 className="display mx-auto max-w-[18ch] text-[clamp(2.5rem,6vw,5.5rem)]">
                Here, everyone keeps the same time.
              </h2>
            </div>
            {FRIENDS.map((name, i) => (
              <div
                key={name}
                ref={(el) => {
                  marks.current[i] = el;
                }}
                className="mark invisible absolute top-0 left-0 w-0 opacity-0 max-md:text-left md:flex md:flex-col md:items-center"
                aria-hidden="true"
              >
                <span className="font-serif block w-max max-w-[40vw] text-lg md:text-xl">{name}</span>
                <span className="nums block w-max text-sm text-accent md:text-base" />
              </div>
            ))}
            <div className="curtain pointer-events-none absolute inset-0 bg-deep opacity-0" />
          </>
        )}
      </div>
    </section>
  );
}
