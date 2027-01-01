import { useSyncExternalStore } from 'react';
import { useRoomStore } from '../state/useRoomStore';

/**
 * An open tab keeps running the version it was opened with. This notices when a newer one is
 * up and moves over by itself, but only when nobody would be interrupted. During a song the
 * room shows a button instead (see Notices in RoomPage).
 */
const LOOK_MS = 5 * 60_000;
const TRY_MS = 5_000;
/** Somebody who has just touched the page is still using it. */
const QUIET_MS = 15_000;
const KEY = 'afterhours:switchedTo';

/** The files a page is made of. Their names change with their contents, so they say which version it is. */
export function versionOf(html: string): string | null {
  const files = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!);
  return files.length > 0 ? [...new Set(files)].sort().join(' ') : null;
}

let mine: string | null = null;
let newer: string | null = null;
let touchedAt = 0;
let holds = 0;
const listeners = new Set<() => void>();

/** Do not switch while this is going on, such as an upload. Call what it returns when it is over. */
export function holdVersion(): () => void {
  let held = true;
  holds++;
  return () => {
    if (held) holds--;
    held = false;
  };
}

/** Whether moving over right now would take anything away from anybody. */
function nobodyMinds(): boolean {
  const s = useRoomStore.getState();
  if (s.code) {
    if (s.playback.isPlaying && !s.locallyPaused) return false;
    // Leaving for a second can hand the host's role to a friend.
    if (s.members.some((m) => m.connected && m.memberId !== s.you?.memberId)) return false;
  }
  if (holds > 0 || Date.now() - touchedAt < QUIET_MS) return false;
  if (document.querySelector('[role="dialog"]')) return false;
  return ![...document.querySelectorAll<HTMLInputElement>('input:not([type="range"]):not([type="checkbox"]), textarea')].some((i) => i.value);
}

/** Load the newest version. A room puts you back where you were. */
export function switchVersion(): void {
  try {
    // Remembered so that a slow cache can never send the page round in circles.
    sessionStorage.setItem(KEY, newer ?? 'missing');
  } catch {
    // Private mode
  }
  window.location.reload();
}

function alreadyTried(version: string): boolean {
  try {
    return sessionStorage.getItem(KEY) === version;
  } catch {
    return true;
  }
}

function found(version: string): void {
  newer = version;
  for (const tell of listeners) tell();
  setInterval(() => {
    if (nobodyMinds()) switchVersion();
  }, TRY_MS);
}

async function look(): Promise<void> {
  if (newer || !mine || document.hidden) return;
  try {
    const res = await fetch('/', { cache: 'no-store' });
    const theirs = res.ok ? versionOf(await res.text()) : null;
    if (!theirs || theirs === mine || alreadyTried(theirs)) return;
    found(theirs);
  } catch {
    // Offline. Look again later
  }
}

export function startVersionWatch(): void {
  mine = versionOf(document.documentElement.outerHTML);
  const touched = () => {
    touchedAt = Date.now();
  };
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(e, touched, { passive: true });
  setInterval(() => void look(), LOOK_MS);
  document.addEventListener('visibilitychange', () => void look());

  // Only the newest version's files are kept, so an old tab can find a part of itself gone.
  // Then it cannot wait, unless there is music on to spoil.
  window.addEventListener('vite:preloadError', (e) => {
    if (newer === null && alreadyTried('missing')) return;
    e.preventDefault();
    if (useRoomStore.getState().audioStatus !== 'playing') switchVersion();
    else if (newer === null) found('missing');
  });
  // That worked, so it may be tried again another day.
  setTimeout(() => {
    if (alreadyTried('missing')) sessionStorage.removeItem(KEY);
  }, 60_000);
}

/** True when a newer version is waiting for a good moment. */
export function useNewVersion(): boolean {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => newer !== null,
  );
}
