import { useEffect, useState } from 'react';
import {
  CloudRain,
  MicrophoneStage,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerSlash,
  VinylRecord,
} from '@phosphor-icons/react';
import { ALLOWED_REACTION_SYMBOLS, formatTime } from '@afterhours/shared';
import { Button, IconButton } from '../components/ui';
import { useLocked } from '../lib/hooks';
import { useRoomStore } from '../state/useRoomStore';
import { ReactionIcon, reactionName } from './reactions';

const fill = (value: number, max: number) => ({ '--fill': `${max > 0 ? (value / max) * 100 : 0}%` }) as React.CSSProperties;

export function Scrubber() {
  const playhead = useRoomStore((s) => s.playheadSec);
  const duration = useRoomStore((s) => (s.durationSec > 0 ? s.durationSec : (s.playback.track?.durationSec ?? 0)));
  const hasTrack = useRoomStore((s) => Boolean(s.playback.track));
  const sendControl = useRoomStore((s) => s.sendControl);
  const locked = useLocked();
  const [preview, setPreview] = useState<number | null>(null);
  const at = Math.min(preview ?? playhead, duration || 0);

  const commit = (sec: number) => {
    setPreview(null);
    sendControl({ action: 'seek', positionMs: Math.round(sec * 1000) });
  };

  return (
    <div className="nums flex items-center gap-3 text-sm text-ink-2">
      <span className="w-11 text-right">{formatTime(at)}</span>
      <input
        type="range"
        className="slider"
        aria-label="Position in the song"
        aria-valuetext={`${formatTime(at)} of ${formatTime(duration)}`}
        min={0}
        max={Math.max(1, duration)}
        step={0.5}
        value={at}
        style={fill(at, duration)}
        disabled={locked || !hasTrack || duration <= 0}
        onChange={(e) => setPreview(Number(e.target.value))}
        onPointerUp={(e) => commit(Number(e.currentTarget.value))}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow')) commit(Number(e.currentTarget.value));
        }}
      />
      <span className="w-11">{duration > 0 ? formatTime(duration) : ''}</span>
    </div>
  );
}

export function PlayButton({ size = 68 }: { size?: number }) {
  const hasTrack = useRoomStore((s) => Boolean(s.playback.track));
  const playing = useRoomStore((s) => s.playback.isPlaying && !s.locallyPaused);
  const toggle = useRoomStore((s) => s.togglePlayLocalOrRoom);
  const Icon = playing ? Pause : Play;
  return (
    <button
      type="button"
      aria-label={playing ? 'Pause' : 'Play'}
      disabled={!hasTrack}
      onClick={toggle}
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-ink text-deep transition duration-200 hover:scale-105 active:scale-90 disabled:opacity-35"
    >
      <Icon size={size * 0.44} weight="fill" />
    </button>
  );
}

export function SkipButtons({ children, size = 52 }: { children: React.ReactNode; size?: number }) {
  const hasTrack = useRoomStore((s) => Boolean(s.playback.track));
  const ballot = useRoomStore((s) => s.ballot);
  const myId = useRoomStore((s) => s.you?.memberId ?? '');
  const voteSkip = useRoomStore((s) => s.voteSkip);
  const sendControl = useRoomStore((s) => s.sendControl);
  const locked = useLocked();
  if (locked) {
    const voted = ballot.skipVoteIds.includes(myId);
    return (
      <div className="flex items-center gap-3">
        {children}
        <Button kind={voted ? 'primary' : 'quiet'} disabled={!hasTrack} onClick={voteSkip}>
          {voted ? 'Voted to skip' : 'Vote to skip'}
          <span className="nums opacity-75">
            {ballot.skipVoteIds.length}/{ballot.skipNeeded}
          </span>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <IconButton
        label="Previous song"
        size={size}
        disabled={!hasTrack}
        onClick={() => sendControl({ action: 'previous' })}
        className="!text-ink"
      >
        <SkipBack size={size * 0.52} weight="fill" />
      </IconButton>
      {children}
      <IconButton
        label="Next song"
        size={size}
        disabled={!hasTrack}
        onClick={() => sendControl({ action: 'next' })}
        className="!text-ink"
      >
        <SkipForward size={size * 0.52} weight="fill" />
      </IconButton>
    </div>
  );
}

export function Reactions() {
  const send = useRoomStore((s) => s.sendReaction);
  return (
    <div className="flex items-center" role="group" aria-label="React">
      {ALLOWED_REACTION_SYMBOLS.map((symbol) => (
        <IconButton key={symbol} label={reactionName(symbol)} size={42} onClick={() => send(symbol)} className="hover:!text-accent">
          <ReactionIcon symbol={symbol} />
        </IconButton>
      ))}
    </div>
  );
}

export function Volume() {
  const volume = useRoomStore((s) => s.volume);
  const muted = useRoomStore((s) => s.muted);
  const setVolume = useRoomStore((s) => s.setVolume);
  const silent = muted || volume === 0;
  return (
    <div className="flex items-center gap-1">
      <IconButton label={silent ? 'Unmute' : 'Mute'} onClick={() => setVolume(volume || 0.5, !silent)}>
        {silent ? <SpeakerSlash size={22} /> : <SpeakerHigh size={22} />}
      </IconButton>
      <input
        type="range"
        className="slider !w-24"
        aria-label="Volume, only for you"
        min={0}
        max={1}
        step={0.02}
        value={muted ? 0 : volume}
        style={fill(muted ? 0 : volume, 1)}
        onChange={(e) => setVolume(Number(e.target.value), false)}
      />
    </div>
  );
}

const AMBIENT = [
  { mode: 'off', name: 'Background sound: off' },
  { mode: 'rain', name: 'Background sound: night rain' },
  { mode: 'vinyl', name: 'Background sound: record crackle' },
] as const;

/** Cycles off, rain, crackle. Plays only for you. */
export function AmbientButton() {
  const mode = useRoomStore((s) => s.ambientMode);
  const setAmbient = useRoomStore((s) => s.setAmbient);
  const i = AMBIENT.findIndex((a) => a.mode === mode);
  return (
    <IconButton label={AMBIENT[i]!.name} active={mode !== 'off'} onClick={() => setAmbient(AMBIENT[(i + 1) % AMBIENT.length]!.mode)}>
      {mode === 'vinyl' ? <VinylRecord size={22} /> : <CloudRain size={22} />}
    </IconButton>
  );
}

export function LyricsButton({ showing, onToggle }: { showing: boolean; onToggle: () => void }) {
  const track = useRoomStore((s) => s.playback.track);
  const has = useRoomStore((s) => Boolean(s.lyrics?.ttml));
  const loading = useRoomStore((s) => s.lyricsLoading);
  const retry = useRoomStore((s) => s.fetchLyricsFor);
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => setAsked(null), [track?.id]);
  const label = loading
    ? 'Looking for lyrics'
    : has
      ? showing
        ? 'Hide lyrics'
        : 'Show lyrics'
      : asked
        ? 'No lyrics for this song'
        : 'No lyrics found. Look again';
  return (
    <IconButton
      label={label}
      active={has && showing}
      disabled={!track || loading || (!has && asked !== null)}
      onClick={() => {
        if (has) onToggle();
        else if (track) {
          setAsked(track.id);
          void retry(track);
        }
      }}
    >
      <MicrophoneStage size={22} className={loading ? 'animate-pulse' : ''} />
    </IconButton>
  );
}
