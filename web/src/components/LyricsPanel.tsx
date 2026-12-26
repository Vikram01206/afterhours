import { useEffect, useMemo, useRef, useState } from 'react';
import { ChatText, Minus, Plus, PushPin, SpinnerGap } from '@phosphor-icons/react';
import { formatTime } from '@afterhours/shared';
import { useRoomStore } from '../state/useRoomStore';
import { audioEngine } from '../audio/engine';
import { youtubeEmbed } from '../audio/youtubeEmbed';

function getActivePlaybackTimeSec(): number {
  const s = useRoomStore.getState();
  return s.playback.track?.source === 'youtube' && s.youtubeMode === 'embed'
    ? youtubeEmbed.currentTimeSec
    : audioEngine.currentTimeSec;
}

let amLyricsLoaded = false;
async function ensureAmLyrics(): Promise<void> {
  if (amLyricsLoaded) return;
  await import('@uimaxbai/am-lyrics/am-lyrics.js');
  amLyricsLoaded = true;
}

const SHADOW_HIDE_FOOTER_CSS = `
  .lyrics-footer,
  footer,
  [part="footer"],
  .lyrics-header,
  .header-controls,
  .am-lyrics-controls {
    visibility: hidden !important;
    pointer-events: none !important;
    height: 0 !important;
    overflow: hidden !important;
  }
  :host {
    --lyrics-font-family: "Lato", -apple-system, BlinkMacSystemFont, sans-serif;
    --lyplus-font-size-base: clamp(22px, 2.3vw, 34px);
    --lyrics-color-active: #efe7e2;
    --lyrics-color-inactive: rgba(239, 231, 226, 0.34);
    --lyrics-color-passed: rgba(239, 231, 226, 0.42);
    --lyrics-highlight-color: #d4b475;
    background: transparent !important;
  }
  .lyrics-container {
    padding-top: 24px !important;
    padding-bottom: 42% !important;
    background: transparent !important;
  }
`;

export function LyricsPanel() {
  const track = useRoomStore((s) => s.playback.track);
  const lyrics = useRoomStore((s) => s.lyrics);
  const lyricsLoading = useRoomStore((s) => s.lyricsLoading);
  const lyricPins = useRoomStore((s) => s.lyricPins);
  const playheadSec = useRoomStore((s) => s.playheadSec);
  const isPlaying = useRoomStore((s) => s.playback.isPlaying);
  const lyricOffsetSec = useRoomStore((s) => s.lyricOffsetSec);
  const setLyricOffsetSec = useRoomStore((s) => s.setLyricOffsetSec);
  const sendControl = useRoomStore((s) => s.sendControl);
  const pinLyric = useRoomStore((s) => s.pinLyric);
  const hostOnlyControl = useRoomStore((s) => s.hostOnlyControl);
  const isHost = useRoomStore((s) => s.you?.isHost ?? false);
  const fetchLyricsFor = useRoomStore((s) => s.fetchLyricsFor);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const elRef = useRef<(HTMLElement & Record<string, unknown>) | null>(null);
  const liveStateRef = useRef({ hostOnlyControl, isHost, lyricOffsetSec });
  liveStateRef.current = { hostOnlyControl, isHost, lyricOffsetSec };
  const [pinDraft, setPinDraft] = useState('');
  const [showPinBox, setShowPinBox] = useState(false);

  // Surface any Whisper Pin whose timestamp is within ~3.5s of current playhead
  const activeWhisper = useMemo(() => {
    const ms = playheadSec * 1000;
    return lyricPins.find((p) => ms >= p.lineTimeMs - 400 && ms <= p.lineTimeMs + 3600) ?? null;
  }, [lyricPins, playheadSec]);

  // Mount unmodified <am-lyrics> element with ttml set BEFORE attaching (exact BitChord rule)
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    container.innerHTML = '';
    elRef.current = null;
    if (!lyrics?.ttml) return;

    let cancelled = false;
    void ensureAmLyrics().then(() => {
      if (cancelled || !hostRef.current) return;
      const el = document.createElement('am-lyrics') as HTMLElement & Record<string, unknown>;
      el.setAttribute('song-title', track?.title ?? '');
      el.setAttribute('song-artist', track?.artist ?? '');
      el.setAttribute('highlight-color', '#d4b475');
      el.setAttribute('font-family', '"Lato", -apple-system, BlinkMacSystemFont, sans-serif');
      el.ttml = lyrics.ttml;
      el.currentTime = Math.max(0, (getActivePlaybackTimeSec() + lyricOffsetSec) * 1000);
      el.style.display = 'block';
      el.style.width = '100%';
      el.style.height = '100%';

      el.addEventListener('line-click', (ev: Event) => {
        const detail = (ev as CustomEvent<{ timestamp?: number; time?: number }>).detail;
        const tsMs = typeof detail?.timestamp === 'number' ? detail.timestamp : typeof detail?.time === 'number' ? detail.time : null;
        if (tsMs === null) return;
        const { hostOnlyControl: locked, isHost: host, lyricOffsetSec: offset } = liveStateRef.current;
        if (!locked || host) {
          sendControl({ action: 'seek', positionMs: Math.max(0, Math.round(tsMs - offset * 1000)) });
        }
      });

      hostRef.current.appendChild(el);
      elRef.current = el;

      // Adopt stylesheet into shadow root once custom element is defined
      void customElements.whenDefined('am-lyrics').then(() => {
        if (cancelled) return;
        const shadow = el.shadowRoot;
        if (shadow && 'adoptedStyleSheets' in shadow) {
          try {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(SHADOW_HIDE_FOOTER_CSS);
            shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
          } catch {
            // Ignore if browser disallows
          }
        }
      });
    });

    return () => {
      cancelled = true;
    };
  }, [lyrics?.ttml, track?.id]);

  // Smooth RAF clock feed (mirrors BitChord LyricClock)
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const el = elRef.current;
      if (el) {
        el.currentTime = Math.max(0, (getActivePlaybackTimeSec() + lyricOffsetSec) * 1000);
      }
      if (isPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    };
    tick();
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, lyricOffsetSec, lyrics?.ttml]);

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = pinDraft.trim();
    if (!text) return;
    pinLyric(Math.round(playheadSec * 1000), text);
    setPinDraft('');
    setShowPinBox(false);
  };

  if (!track) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <ChatText size={28} weight="light" className="text-[var(--ink-muted)]" />
        <p className="font-serif-display text-2xl text-[var(--ink-primary)]">Quiet for now</p>
        <p className="max-w-xs text-sm text-[var(--ink-secondary)]">
          Search for a song or drop a local audio file to light up syllable-synced lyrics.
        </p>
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Subtle header bar with provider badge, offset & whisper pin trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--hairline)]">
        <div className="flex items-center gap-2">
          <span className="text-[11px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
            {lyricsLoading
              ? 'Finding lyrics...'
              : lyrics?.sourceId && lyrics.sourceId !== 'none'
                ? `${lyrics.sourceLabel}${lyrics.wordSynced ? ' · Word Synced' : lyrics.synced ? ' · Line Synced' : ''}`
                : 'Lyrics'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {lyrics?.synced && (
            <div className="flex items-center gap-1 rounded-full border border-[var(--hairline)] bg-[rgba(239,231,226,0.03)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)]">
              <button
                type="button"
                onClick={() => setLyricOffsetSec(Number((lyricOffsetSec - 0.1).toFixed(1)))}
                className="p-0.5 hover:text-[var(--brass)]"
                title="Delay lyrics 0.1s"
              >
                <Minus size={11} weight="light" />
              </button>
              <span className="font-mono-num min-w-[34px] text-center">
                {lyricOffsetSec >= 0 ? `+${lyricOffsetSec.toFixed(1)}s` : `${lyricOffsetSec.toFixed(1)}s`}
              </span>
              <button
                type="button"
                onClick={() => setLyricOffsetSec(Number((lyricOffsetSec + 0.1).toFixed(1)))}
                className="p-0.5 hover:text-[var(--brass)]"
                title="Advance lyrics 0.1s"
              >
                <Plus size={11} weight="light" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowPinBox((v) => !v)}
            className="flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[rgba(239,231,226,0.04)] px-2.5 py-1 text-[11px] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
          >
            <PushPin size={12} weight="light" />
            <span>Pin {formatTime(playheadSec)}</span>
          </button>
        </div>
      </div>

      {/* Inline Whisper Pin composer */}
      {showPinBox && (
        <form onSubmit={handlePinSubmit} className="mt-3 flex items-center gap-2 rounded-2xl border border-[var(--brass-border)] bg-[var(--brass-soft)] p-2">
          <input
            value={pinDraft}
            onChange={(e) => setPinDraft(e.target.value)}
            maxLength={140}
            autoFocus
            placeholder={`Leave a whisper note at ${formatTime(playheadSec)}...`}
            className="flex-1 bg-transparent px-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-full bg-[var(--brass)] px-3 py-1 text-[11px] font-semibold text-[#1a1512] transition hover:bg-[var(--brass-hover)]"
          >
            Pin
          </button>
        </form>
      )}

      {/* Live surfaced Whisper Pin toast */}
      {activeWhisper && (
        <div className="mt-3 flex items-center gap-2.5 rounded-2xl border border-[var(--brass-border)] bg-[rgba(24,20,17,0.82)] px-3.5 py-2 backdrop-blur-md">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-[#efe7e2]"
            style={{ background: activeWhisper.avatarColor }}
          >
            {activeWhisper.displayName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <span className="text-[11px] text-[var(--brass)]">{activeWhisper.displayName}</span>
            <p className="truncate text-xs text-[var(--ink-primary)]">{activeWhisper.text}</p>
          </div>
          <span className="font-mono-num text-[10px] text-[var(--ink-muted)]">
            {formatTime(activeWhisper.lineTimeMs / 1000)}
          </span>
        </div>
      )}

      {/* Lyrics viewport */}
      <div className="relative mt-2 min-h-0 flex-1 overflow-hidden">
        {lyricsLoading && (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--ink-muted)]">
            <SpinnerGap size={18} weight="light" className="animate-spin text-[var(--brass)]" />
            <span>Syncing lyrics...</span>
          </div>
        )}

        {!lyricsLoading && !lyrics?.ttml && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="font-serif-display text-xl text-[var(--ink-primary)]">No synced lyrics yet</p>
            <p className="max-w-xs text-xs text-[var(--ink-muted)]">
              Local edits and instrumental cuts often don&apos;t have matching catalogs.
            </p>
            <button
              type="button"
              onClick={() => void fetchLyricsFor(track, 'lrclib')}
              className="rounded-full border border-[var(--hairline)] px-3.5 py-1.5 text-xs text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--brass)]"
            >
              Retry LRCLIB
            </button>
          </div>
        )}

        <div
          ref={hostRef}
          className={`h-full w-full ${lyricsLoading || !lyrics?.ttml ? 'hidden' : 'block'}`}
        />
      </div>

      {/* Tiny strip showing count of whisper pins on this track */}
      {lyricPins.length > 0 && (
        <div className="mt-2 flex items-center gap-2 overflow-x-auto pt-2 border-t border-[var(--hairline)] thin-scroll">
          <span className="shrink-0 text-[10px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            Pins ({lyricPins.length})
          </span>
          {lyricPins.slice(0, 8).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                if (!hostOnlyControl || isHost) sendControl({ action: 'seek', positionMs: p.lineTimeMs });
              }}
              className="shrink-0 rounded-full border border-[var(--hairline)] bg-[rgba(239,231,226,0.03)] px-2.5 py-0.5 text-[11px] text-[var(--ink-secondary)] transition hover:border-[var(--brass-border)] hover:text-[var(--ink-primary)]"
            >
              <span className="font-mono-num mr-1.5 text-[var(--brass)]">{formatTime(p.lineTimeMs / 1000)}</span>
              {p.text.slice(0, 26)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
