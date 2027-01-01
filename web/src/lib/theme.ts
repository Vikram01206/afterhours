import { useSyncExternalStore } from 'react';
import { usePrefs } from './prefs';

/** 'auto' follows the phone or computer. */
export type Theme = 'auto' | 'day' | 'night';

const device = () => window.matchMedia('(prefers-color-scheme: dark)');
const SHEET = { day: '#f8dfb0', night: '#1b1c17' } as const;

export function isNight(): boolean {
  const { theme } = usePrefs.getState();
  return theme === 'night' || (theme === 'auto' && device().matches);
}

/** index.html does this once before anything is drawn, so a dark page never flashes light. */
function apply(): void {
  const now = isNight() ? 'night' : 'day';
  const root = document.documentElement;
  if (root.dataset.theme === now) return;
  const paint = () => {
    // The ground normally fades with each song. Here everything has to change together.
    root.style.transition = 'none';
    setTimeout(() => root.style.removeProperty('transition'), 150);
    root.dataset.theme = now;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', SHEET[now]);
    for (const tell of listeners) tell();
  };
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm || document.visibilityState === 'hidden' || !document.startViewTransition) paint();
  else document.startViewTransition(paint);
}

const listeners = new Set<() => void>();

export function startTheme(): void {
  apply();
  device().addEventListener('change', apply);
  usePrefs.subscribe((s, before) => {
    if (s.theme !== before.theme) apply();
  });
}

/** Whether the page is printed dark right now. */
export function useNight(): boolean {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => document.documentElement.dataset.theme === 'night',
  );
}
