import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, PushPin } from '@phosphor-icons/react';
import { formatTime, lyricTimeAt, songTimeAt } from '@afterhours/shared';
import { Avatar, Button, IconButton } from '../components/ui';
import { audioEngine } from '../audio/engine';
import { youtubeEmbed } from '../audio/youtubeEmbed';
import { useLocked } from '../lib/hooks';
import { usePrefs } from '../lib/prefs';
import { useNight } from '../lib/theme';
import { langOf } from '../lib/titles';
import { useRoomStore } from '../state/useRoomStore';

function nowSec(): number {
  const s = useRoomStore.getState();
  return s.playback.track?.source === 'youtube' && s.youtubeMode === 'embed'
    ? youtubeEmbed.currentTimeSec
    : audioEngine.currentTimeSec;
}

/** People tap a moment after they hear it. */
const TAP_LATE_MS = 250;
const NO_ANCHORS: never[] = [];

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
  // The last song's words are never shown over this one, not even while looking for its own.
  const stale = useRoomStore((s) => Boolean(s.lyrics?.ttml) && s.lyricsFor !== (s.playback.track?.id ?? null));
  const pins = useRoomStore((s) => s.lyricPins);
  const playhead = useRoomStore((s) => s.playheadSec);
  const isPlaying = useRoomStore((s) => s.playback.isPlaying);
  const offset = useRoomStore((s) => s.lyricOffsetSec);
  const setOffset = useRoomStore((s) => s.setLyricOffsetSec);
  const sendControl = useRoomStore((s) => s.sendControl);
  const pinLyric = useRoomStore((s) => s.pinLyric);
  const anchors = useRoomStore((s) => s.lyricAnchors);
  const lineUp = useRoomStore((s) => s.lineUpLyrics);
  const clearLine = useRoomStore((s) => s.clearLyricLine);
  const shared = useRoomStore((s) => s.lyricsShared);
  const locked = useLocked();
  const night = useNight();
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
  const [lining, setLining] = useState(false);
  const [taps, setTaps] = useState(0);
  const live = useRef({ locked, offset, anchors, lining });
  live.current = { locked, offset, anchors, lining };
  const [pinning, setPinning] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [pick, setPick] = useState(0);
  useEffect(() => {
    setPick(0);
    setLining(false);
  }, [track?.id]);

  /** Where the words should be right now, in their own time. */
  const wordsNow = () => Math.max(0, lyricTimeAt(nowSec() * 1000, live.current.anchors ?? NO_ANCHORS) + live.current.offset * 1000);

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
      node.currentTime = wordsNow();
      Object.assign(node.style, { display: 'block', width: '100%', height: '100%' });
      node.addEventListener('line-click', (ev: Event) => {
        const d = (ev as CustomEvent<{ timestamp?: number; time?: number }>).detail;
        const at = d?.timestamp ?? d?.time;
        if (typeof at !== 'number') return;
        if (live.current.lining) {
          lineUp(nowSec() * 1000 - TAP_LATE_MS, at);
          setTaps((n) => n + 1);
          return;
        }
        if (live.current.locked) return;
        const songMs = songTimeAt(at - live.current.offset * 1000, live.current.anchors ?? NO_ANCHORS);
        sendControl({ action: 'seek', positionMs: Math.max(0, Math.round(songMs)) });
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
  }, [lyrics?.ttml, track?.id, track?.title, track?.artist, sendControl, lineUp, script, night]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (el.current) el.current.currentTime = wordsNow();
      if (isPlaying) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, offset, anchors, lyrics?.ttml]);

  const timed = Boolean(lyrics?.synced || lyrics?.guessed);
  const canLineUp = timed && !stale && anchors !== null && !(shared && locked);
  const lined = (anchors?.length ?? 0) > 0;
  // Nobody knows if these fit this recording, so say so and offer the fix.
  const unsure = canLineUp && !lined && Boolean(lyrics?.guessed || lyrics?.otherCut);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div
        className="relative min-h-0 flex-1"
        style={{ maskImage: 'linear-gradient(to bottom, transparent, #000 12%, #000 82%, transparent)' }}
      >
        {(!lyrics?.ttml || stale) && (
          <p className="absolute inset-0 flex h-full items-center justify-center px-8 text-center text-lg text-ink-2">
            {!track ? 'Put a song on and the words show up here.' : loading || stale ? 'Looking for the words.' : 'No lyrics for this one. Just listen.'}
          </p>
        )}
        <div
          ref={host}
          aria-hidden={stale || undefined}
          className={!lyrics?.ttml ? 'hidden' : stale ? 'invisible h-full w-full' : 'h-full w-full'}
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

      {unsure && !lining && (
        <p className="shrink-0 pt-1 text-sm text-ink-2">
          {lyrics?.guessed ? 'Nobody has timed these words yet, so this is a guess.' : 'These words are from another cut, so they may be early or late.'} Press Line up to fix it.
        </p>
      )}
      {lyrics?.ttml && (
        <div className="flex h-12 shrink-0 items-center justify-between gap-2">
          {lining ? (
            <div className="flex w-full items-center gap-2" role="status">
              <p className="min-w-0 flex-1 text-base leading-tight font-medium">
                {lyrics.guessed
                  ? taps === 0
                    ? 'Tap each line as you hear it.'
                    : `${taps} lined up. More taps make it better.`
                  : taps === 0
                    ? 'Tap the line you hear right now.'
                    : `Lined up ${shared ? 'for everyone' : 'for you'}. Tap again if it is still off.`}
              </p>
              {lined && (
                <Button
                  size="sm"
                  kind="quiet"
                  onClick={() => {
                    clearLine();
                    setTaps(0);
                  }}
                >
                  Undo
                </Button>
              )}
              <Button size="sm" onClick={() => setLining(false)}>
                Done
              </Button>
            </div>
          ) : pinning !== null ? (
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
              <span className="flex gap-1.5 sm:gap-2">
                <Button size="sm" kind="outline" aria-label="Pin a note here" onClick={() => setPinning(playhead)}>
                  <PushPin size={17} />
                  <span className="max-sm:hidden">Pin a note</span>
                </Button>
                <Button
                  size="sm"
                  kind="outline"
                  aria-label="Wrong words? Try others"
                  onClick={() => {
                    if (!track) return;
                    setPick(pick + 1);
                    void refetch(track, pick + 1);
                  }}
                >
                  <span>
                    Wrong<span className="max-sm:hidden"> words</span>?
                  </span>
                </Button>
                {canLineUp && (
                  <Button
                    size="sm"
                    kind={unsure ? 'primary' : 'outline'}
                    aria-label="Line the words up with the song"
                    onClick={() => {
                      setTaps(0);
                      setLining(true);
                    }}
                  >
                    Line up
                  </Button>
                )}
              </span>
              {timed && (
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
