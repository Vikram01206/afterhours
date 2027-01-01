import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type SearchSource = 'youtube' | 'audius' | 'archive';
export type Quality = 'best' | 'light';
/** How to show words that are in an Indian script. */
export type LyricScript = 'both' | 'native' | 'latin';
/** 'song' follows the cover art. Anything else is the name of a ground in lib/light.ts. */
export type LightMode = string;

export const SOURCE_INFO: Record<SearchSource, { name: string; note: string }> = {
  youtube: { name: 'YouTube', note: 'Nearly everything, compressed audio' },
  audius: { name: 'Audius', note: 'Independent artists, MP3 320' },
  archive: { name: 'Internet Archive', note: 'Live sets and netlabels, often in FLAC' },
};

interface Prefs {
  quality: Quality;
  setQuality: (quality: Quality) => void;
  sources: { id: SearchSource; on: boolean }[];
  toggleSource: (id: SearchSource) => void;
  moveSource: (id: SearchSource, by: -1 | 1) => void;
  light: LightMode;
  setLight: (light: LightMode) => void;
  theme: 'auto' | 'day' | 'night';
  setTheme: (theme: 'auto' | 'day' | 'night') => void;
  /** On a phone: turn the screen black by itself during YouTube songs, which stop if it locks. */
  goDark: boolean;
  setGoDark: (on: boolean) => void;
  lyricScript: LyricScript;
  setLyricScript: (script: LyricScript) => void;
}

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      quality: 'best',
      setQuality: (quality) => set({ quality }),
      sources: [
        { id: 'youtube', on: true },
        { id: 'audius', on: true },
        { id: 'archive', on: true },
      ],
      toggleSource: (id) =>
        set((s) => {
          const sources = s.sources.map((x) => (x.id === id ? { ...x, on: !x.on } : x));
          // Search needs at least one source, so the last one stays on.
          return sources.some((x) => x.on) ? { sources } : s;
        }),
      moveSource: (id, by) =>
        set((s) => {
          const from = s.sources.findIndex((x) => x.id === id);
          const to = from + by;
          if (from < 0 || to < 0 || to >= s.sources.length) return s;
          const sources = [...s.sources];
          [sources[from], sources[to]] = [sources[to]!, sources[from]!];
          return { sources };
        }),
      light: 'song',
      setLight: (light) => set({ light }),
      theme: 'auto',
      setTheme: (theme) => set({ theme }),
      goDark: true,
      setGoDark: (goDark) => set({ goDark }),
      lyricScript: 'both',
      setLyricScript: (lyricScript) => set({ lyricScript }),
    }),
    {
      name: 'afterhours:prefs',
      version: 3,
      // Earlier versions kept colours here that no longer exist.
      migrate: (old) => ({ ...(old as Prefs), light: 'song' }),
    },
  ),
);
