import { useEffect, useRef, useState, type ReactNode } from 'react';
import { gsap, ScrollTrigger, reducedMotion } from '../lib/smooth';
import { useNight } from '../lib/theme';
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

/** The opening of the home page, as a screen-printed poster: one record, then the story of getting in sync. */
export function Journey({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const marks = useRef<(HTMLDivElement | null)[]>([]);
  const [still] = useState(reducedMotion);
  const [noGl, setNoGl] = useState(false);
  const night = useNight();
  const live = useRef<{ scene: RecordScene | null; night: boolean }>({ scene: null, night });

  useEffect(() => {
    live.current.night = night;
    live.current.scene?.setNight(night);
  }, [night]);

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
      import('../three/print').then((m) => m.labelFonts()),
    ]).then(([{ createRecordScene }]) => {
      if (cancelled) return;
      try {
        scene = createRecordScene(el, { still });
        live.current.scene = scene;
        scene.setNight(live.current.night);
      } catch {
        setNoGl(true);
        return;
      }
      const text = section.querySelector<HTMLElement>('.beat-hero > *');
      if (text) {
        const measure = () => scene?.setTextEnd(text.offsetTop + text.offsetHeight);
        const watch = new ResizeObserver(measure);
        watch.observe(text);
        measure();
        cleanups.push(() => watch.disconnect());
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

      // The poster is pulled one ink at a time. Once per visit, so coming back is instant.
      const sheet = { inks: introSeen() ? 3 : 0 };
      const print = () => scene?.setPrinted(sheet.inks);
      print();
      const intro = gsap.to(sheet, { inks: 3, duration: 1.5, ease: 'power1.inOut', onUpdate: print });
      scene.setRunning(true);
      try {
        sessionStorage.setItem(INTRO_KEY, '1');
      } catch {
        // Private mode: the poster simply prints again next time
      }
      cleanups.push(() => intro.kill());

      const onHide = () => scene?.setRunning(!document.hidden && (trigger?.progress ?? 0) < 1);
      document.addEventListener('visibilitychange', onHide);
      cleanups.push(() => document.removeEventListener('visibilitychange', onHide));
    });

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
      ctx.revert();
      live.current.scene = null;
      scene?.dispose();
    };
  }, [still]);

  return (
    <section ref={root} className={still ? 'relative' : 'relative h-[460vh]'}>
      <div className={still ? 'relative worn h-[100svh] overflow-hidden bg-field' : 'sticky top-0 worn h-[100svh] overflow-hidden bg-field'}>
        {noGl ? (
          <div className="vinyl absolute top-1/2 right-[8%] h-[min(60vh,46vw)] w-[min(60vh,46vw)] -translate-y-1/2">
            <span className="absolute inset-[32%] rounded-full bg-accent" />
          </div>
        ) : (
          <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />
        )}

        <div className="beat-hero absolute inset-0 flex items-start px-9 pt-26 sm:px-12 md:landscape:items-center md:landscape:pt-16 lg:px-16">
          {children}
        </div>

        {!still && (
          <>
            <div className="beat-apart invisible absolute inset-x-0 bottom-[7vh] px-5 text-center opacity-0 md:bottom-[9vh]">
              <h2 className="display mx-auto max-w-[22ch] text-[clamp(2.25rem,4.7vw,5rem)]">
                “Three, two, one, play” never works.
              </h2>
            </div>
            <div className="beat-together invisible absolute inset-x-0 bottom-[7vh] px-5 text-center opacity-0 md:bottom-[9vh]">
              <h2 className="display mx-auto max-w-[20ch] text-[clamp(2.25rem,4.7vw,5rem)]">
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
                <span className="nums block w-max text-sm text-ink-2 md:text-base" />
              </div>
            ))}
          </>
        )}
        {/* The camera falls through the red label, and the next section is that red. */}
        <div className="curtain pointer-events-none absolute inset-0 bg-[var(--wall)] opacity-0" />
      </div>
    </section>
  );
}
