import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, PushPin } from '@phosphor-icons/react';
import { formatTime } from '@afterhours/shared';
import { Avatar, Button, IconButton } from '../components/ui';
import { audioEngine } from '../audio/engine';
import { youtubeEmbed } from '../audio/youtubeEmbed';
import { useLocked } from '../lib/hooks';
import { usePrefs } from '../lib/prefs';
import { langOf } from '../lib/titles';
import { useRoomStore } from '../state/useRoomStore';

function nowSec(): number {
  const s = useRoomStore.getState();
  return s.playback.track?.source === 'youtube' && s.youtubeMode === 'embed'
    ? youtubeEmbed.currentTimeSec
    : audioEngine.currentTimeSec;
}

const FONT =
  '"Young Serif", "Noto Serif Tamil", "Noto Serif Devanagari", "Noto Serif Telugu", "Noto Serif Kannada", "Noto Serif Bengali", "Noto Serif Gurmukhi", "Noto Serif Malayalam", "Noto Serif Gujarati", Georgia, serif';

// The lyrics element draws inside its own shadow root, so it gets its own sheet.
// Custom properties still reach it, which is how it follows the song's light.
const SHADOW_CSS = `
  .lyrics-footer, footer, [part="footer"], .lyrics-header, .header-controls, .am-lyrics-controls {
    visibility: hidden !important; pointer-events: none !important; height: 0 !important; overflow: hidden !important;
  }
  :host {
    --lyplus-font-size-base: var(--lyric-size, 34px);
    --lyplus-text-primary: var(--ink);
    --lyplus-text-secondary: color-mix(in oklab, var(--ink) 54%, transparent);
    --lyplus-inactive-text-opacity: 0.54;
    --am-lyrics-deselected-line-opacity: 0.92;
    /* Ink on paper is never out of focus. */
    --am-lyrics-blur-past: 0px;
    --am-lyrics-blur-future-1: 0px;
    --am-lyrics-blur-future-2: 0px;
    --am-lyrics-blur-future-3: 0px;
    --lyplus-blur-amount: 0px;
    --lyrics-highlight-color: var(--ink);
    --lyplus-font-size-subtext: 0.52em;
    --am-lyrics-transliteration-line-gap: 7px;
    font-weight: 700;
    font-synthesis: none;
    background: transparent !important;
  }
  .char-motion[data-glow]::after { text-shadow: none !important; }
  .lyrics-syllable.transliteration { font-family: "Libre Caslon Text", Georgia, serif; font-style: italic; font-weight: 400; opacity: 0.86; }
  .lyrics-container { padding-top: 12% !important; padding-bottom: 50% !important; background: transparent !important; }
`;

export function LyricsView() {
  const track = useRoomStore((s) => s.playback.track);
  const lyrics = useRoomStore((s) => s.lyrics);
  const loading = useRoomStore((s) => s.lyricsLoading);
  const pins = useRoomStore((s) => s.lyricPins);
  const playhead = useRoomStore((s) => s.playheadSec);
  const isPlaying = useRoomStore((s) => s.playback.isPlaying);
  const offset = useRoomStore((s) => s.lyricOffsetSec);
  const setOffset = useRoomStore((s) => s.setLyricOffsetSec);
  const sendControl = useRoomStore((s) => s.sendControl);
  const pinLyric = useRoomStore((s) => s.pinLyric);
  const locked = useLocked();
  const script = usePrefs((s) => s.lyricScript);
  const refetch = useRoomStore((s) => s.fetchLyricsFor);

  // Switching to or from English letters needs different words from the server.
  const wantsLatin = script === 'latin';
  const asked = useRef(wantsLatin);
  useEffect(() => {
    if (asked.current === wantsLatin) return;
    asked.current = wantsLatin;
    const current = useRoomStore.getState().playback.track;
    if (current) void refetch(current);
  }, [wantsLatin, refetch]);

  const host = useRef<HTMLDivElement | null>(null);
  const el = useRef<(HTMLElement & Record<string, unknown>) | null>(null);
  const live = useRef({ locked, offset });
  live.current = { locked, offset };
  const [pinning, setPinning] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [pick, setPick] = useState(0);
  useEffect(() => setPick(0), [track?.id]);

  const activePin = useMemo(() => {
    const ms = playhead * 1000;
    return pins.find((p) => ms >= p.lineTimeMs - 400 && ms <= p.lineTimeMs + 4200) ?? null;
  }, [pins, playhead]);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    box.innerHTML = '';
    el.current = null;
    if (!lyrics?.ttml) return;
    let cancelled = false;
    void import('@uimaxbai/am-lyrics/am-lyrics.js').then(async () => {
      await customElements.whenDefined('am-lyrics');
      if (cancelled || !host.current) return;
      const node = document.createElement('am-lyrics') as unknown as HTMLElement & Record<string, unknown>;
      node.setAttribute('song-title', track?.title ?? '');
      node.setAttribute('song-artist', track?.artist ?? '');
      node.setAttribute('highlight-color', getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#fff');
      node.setAttribute('font-family', FONT);
      // Ours already has the English-letter line; without this it would ask Google for one.
      node.noAutoAlternates = true;
      node.showRomanization = script === 'both';
      // The element reads its lyrics when it is attached, so they go in first.
      node.ttml = lyrics.ttml;
      node.currentTime = Math.max(0, (nowSec() + live.current.offset) * 1000);
      Object.assign(node.style, { display: 'block', width: '100%', height: '100%' });
      node.addEventListener('line-click', (ev: Event) => {
        const d = (ev as CustomEvent<{ timestamp?: number; time?: number }>).detail;
        const at = d?.timestamp ?? d?.time;
        if (typeof at !== 'number' || live.current.locked) return;
        sendControl({ action: 'seek', positionMs: Math.max(0, Math.round(at - live.current.offset * 1000)) });
      });
      host.current.appendChild(node);
      el.current = node;
      const shadow = node.shadowRoot;
      if (shadow && 'adoptedStyleSheets' in shadow) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(SHADOW_CSS);
        shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lyrics?.ttml, track?.id, track?.title, track?.artist, sendControl, script]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (el.current) el.current.currentTime = Math.max(0, (nowSec() + offset) * 1000);
      if (isPlaying) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, offset, lyrics?.ttml]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div
        className="relative min-h-0 flex-1"
        style={{ maskImage: 'linear-gradient(to bottom, transparent, #000 12%, #000 82%, transparent)' }}
      >
        {!lyrics?.ttml && (
          <p className="flex h-full items-center justify-center px-8 text-center text-lg text-ink-2">
            {!track ? 'Put a song on and the words show up here.' : loading ? 'Looking for the words.' : 'No lyrics for this one. Just listen.'}
          </p>
        )}
        <div
          ref={host}
          className={lyrics?.ttml ? 'h-full w-full' : 'hidden'}
          style={{ '--lyric-size': 'clamp(26px, 2.9vw, 46px)' } as React.CSSProperties}
        />
      </div>

      {activePin && (
        <div className="pointer-events-none absolute inset-x-4 bottom-16 flex justify-center">
          <div className="paper flex max-w-md items-center gap-3 rounded-plate py-2.5 pr-5 pl-3">
            <Avatar name={activePin.displayName} color={activePin.avatarColor} size={32} />
            <p lang={langOf(activePin.text)} className="aside text-base">{activePin.text}</p>
          </div>
        </div>
      )}

      {lyrics?.ttml && (
        <div className="flex h-12 shrink-0 items-center justify-between gap-2">
          {pinning !== null ? (
            <form
              className="flex w-full items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) pinLyric(Math.round(pinning * 1000), note.trim());
                setNote('');
                setPinning(null);
              }}
            >
              <input
                type="text"
                autoFocus
                maxLength={140}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setPinning(null)}
                aria-label={`Note at ${formatTime(pinning)}`}
                placeholder={`Say something about ${formatTime(pinning)}`}
                className="h-11 min-w-0 flex-1 rounded-plate bg-raised px-4 text-base placeholder:text-ink-3"
              />
              <Button type="submit">Pin it</Button>
            </form>
          ) : (
            <>
              <span className="flex gap-2">
                <Button size="sm" kind="outline" aria-label="Pin a note here" onClick={() => setPinning(playhead)}>
                  <PushPin size={17} />
                  <span className="max-sm:hidden">Pin a note</span>
                </Button>
                <Button
                  size="sm"
                  kind="outline"
                  onClick={() => {
                    if (!track) return;
                    setPick(pick + 1);
                    void refetch(track, pick + 1);
                  }}
                >
                  Wrong words?
                </Button>
              </span>
              {lyrics.synced && (
                <span className="nums flex items-center text-sm text-ink-2" title="Shift the lyrics if they run early or late">
                  <IconButton label="Lyrics later" size={36} onClick={() => setOffset(Number((offset - 0.1).toFixed(1)))}>
                    <Minus size={16} />
                  </IconButton>
                  {offset > 0 ? '+' : ''}
                  {offset.toFixed(1)}s
                  <IconButton label="Lyrics earlier" size={36} onClick={() => setOffset(Number((offset + 0.1).toFixed(1)))}>
                    <Plus size={16} />
                  </IconButton>
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
