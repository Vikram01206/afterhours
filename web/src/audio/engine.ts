import {
  SYNC_CONSTANTS,
  equalPowerCrossfade,
  steer,
  type UnifiedTrack,
} from '@afterhours/shared';
import { apiUrl } from '../config';
import { usePrefs } from '../lib/prefs';

export function streamUrlForTrack(track: UnifiedTrack): string {
  if (track.source === 'upload') {
    return apiUrl(`/api/uploads/${encodeURIComponent(track.sourceTrackId)}/stream`);
  }
  const base = apiUrl(`/api/stream/${track.source}/${encodeURIComponent(track.sourceTrackId)}`);
  if (track.source === 'youtube') {
    const q = new URLSearchParams({ title: track.title, artist: track.artist });
    return `${base}?${q.toString()}`;
  }
  if (track.losslessLabel && usePrefs.getState().quality === 'best') return `${base}?quality=lossless`;
  return base;
}

export interface SyncTelemetry {
  driftMs: number;
  rate: number;
  mode: 'locked' | 'soft' | 'seek' | 'waiting';
}

/** A few samples of nothing, as a WAV. */
const SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==';

/**
 * Dual-deck HTMLAudio engine with:
 * - Equal-power crossfade (cos/sin, ported from BitChord)
 * - Small speed changes (see steer) to stay on the room's clock, and a jump only when far off.
 */
class DualDeckAudioEngine {
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private activeIdx: 0 | 1 = 0;
  private loadedTrackIds: [string | null, string | null] = [null, null];
  private volume = 0.85;
  private muted = false;
  private lastHardSeekAtMs = 0;
  private softSyncGraceUntilMs = 0;
  private steering = false;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private isCrossfading = false;
  private fadeGains: { a: number; b: number } = { a: 1, b: 0 };
  private outgoingIdx: 0 | 1 = 1;
  private pendingSeekSec: [number | null, number | null] = [null, null];
  private getTargetPositionSec: (() => number | null) | null = null;
  private unlocking = false;

  onTimeUpdate?: (sec: number, durationSec: number) => void;
  onStatusChange?: (status: 'idle' | 'loading' | 'playing' | 'paused' | 'error', error?: string) => void;

  setTargetPositionProvider(provider: (() => number | null) | null): void {
    this.getTargetPositionSec = provider;
  }

  constructor() {
    const a = new Audio();
    const b = new Audio();
    for (const el of [a, b]) {
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
    }
    this.decks = [a, b];
    this.bindDeckEvents(0);
    this.bindDeckEvents(1);
    this.applyVolume();
  }

  /**
   * Call from a touch. Phones let a player start later, with the screen off, only if it has
   * been started by a touch once, and crossfades need both players.
   */
  unlock(): void {
    for (const [i, el] of this.decks.entries()) {
      if (!el.paused) continue;
      const empty = !this.loadedTrackIds[i];
      // The song on the front player is started by the play button itself.
      if (!empty && i === this.activeIdx) continue;
      this.unlocking = true;
      if (empty) el.src = SILENCE;
      el.muted = true;
      void el
        .play()
        .then(() => {
          // A song may have been put on in the meantime. Leave that one alone.
          if (i !== this.activeIdx || !this.loadedTrackIds[i]) el.pause();
        })
        .catch(() => {})
        .finally(() => {
          el.muted = false;
          this.unlocking = false;
        });
    }
  }

  private get front(): HTMLAudioElement {
    return this.decks[this.activeIdx];
  }

  private get back(): HTMLAudioElement {
    return this.decks[this.activeIdx === 0 ? 1 : 0];
  }

  private bindDeckEvents(idx: 0 | 1): void {
    const el = this.decks[idx];
    const applyPendingSeek = () => {
      const target = this.pendingSeekSec[idx];
      if (target !== null && el.readyState >= 1) {
        this.pendingSeekSec[idx] = null;
        // Recompute live room position at the moment audio finishes buffering to eliminate join stutter
        const liveSec = idx === this.activeIdx ? (this.getTargetPositionSec?.() ?? target) : target;
        try {
          const max = Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.1) : liveSec;
          el.currentTime = Math.min(Math.max(0, liveSec), max);
          if (idx === this.activeIdx) this.lastHardSeekAtMs = performance.now();
        } catch {
          this.pendingSeekSec[idx] = liveSec;
        }
      }
    };
    el.addEventListener('loadedmetadata', applyPendingSeek);
    el.addEventListener('canplay', applyPendingSeek);
    el.addEventListener('timeupdate', () => {
      if (idx !== this.activeIdx) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.onTimeUpdate?.(el.currentTime, dur);
    });
    el.addEventListener('playing', () => {
      if (idx === this.activeIdx && !this.unlocking) this.onStatusChange?.('playing');
    });
    el.addEventListener('pause', () => {
      if (idx === this.activeIdx && !this.isCrossfading && !this.unlocking) this.onStatusChange?.('paused');
    });
    el.addEventListener('waiting', () => {
      if (idx === this.activeIdx) this.onStatusChange?.('loading');
    });
    el.addEventListener('error', () => {
      if (idx !== this.activeIdx || !this.loadedTrackIds[idx]) return;
      void this.reportStreamError(idx, 'Unable to stream this track right now.');
    });
  }

  private effectiveVolume(): number {
    return this.muted ? 0 : this.volume;
  }

  private applyVolume(): void {
    const master = this.effectiveVolume();
    if (this.isCrossfading) {
      this.decks[this.outgoingIdx].volume = Math.max(0, Math.min(1, this.fadeGains.a * master));
      this.decks[this.activeIdx].volume = Math.max(0, Math.min(1, this.fadeGains.b * master));
      return;
    }
    this.front.volume = master;
    this.back.volume = 0;
  }

  setVolume(vol: number, muted = this.muted): void {
    this.volume = Math.min(1, Math.max(0, vol));
    this.muted = muted;
    this.applyVolume();
  }

  get currentTrackId(): string | null {
    return this.loadedTrackIds[this.activeIdx];
  }

  get currentTimeSec(): number {
    return this.front.currentTime || 0;
  }

  get durationSec(): number {
    return Number.isFinite(this.front.duration) ? this.front.duration : 0;
  }

  get isPaused(): boolean {
    return this.front.paused;
  }

  cancelCrossfade(): void {
    if (this.fadeTimer) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    this.isCrossfading = false;
    this.front.volume = this.effectiveVolume();
    this.back.volume = 0;
  }

  preloadNext(track: UnifiedTrack | null): void {
    const backIdx: 0 | 1 = this.activeIdx === 0 ? 1 : 0;
    if (!track || this.loadedTrackIds[backIdx] === track.id) return;
    const url = streamUrlForTrack(track);
    this.loadedTrackIds[backIdx] = track.id;
    this.back.src = url;
    this.back.load();
  }

  loadTrack(track: UnifiedTrack, crossfadeSec = 0): void {
    const url = streamUrlForTrack(track);
    const backIdx: 0 | 1 = this.activeIdx === 0 ? 1 : 0;

    // Equal-power crossfade if front is playing and crossfade enabled
    if (crossfadeSec > 0 && !this.front.paused && this.loadedTrackIds[this.activeIdx] && this.loadedTrackIds[this.activeIdx] !== track.id) {
      this.cancelCrossfade();
      const outgoingIdx = this.activeIdx;
      const outgoing = this.front;
      const incoming = this.back;
      if (this.loadedTrackIds[backIdx] !== track.id) {
        incoming.src = url;
        this.loadedTrackIds[backIdx] = track.id;
      }
      try {
        incoming.currentTime = 0;
      } catch {
        // Not seekable yet
      }
      incoming.volume = 0;
      this.outgoingIdx = outgoingIdx;
      this.activeIdx = backIdx;
      this.fadeGains = { a: 1, b: 0 };
      this.isCrossfading = true;
      const startedAt = performance.now();

      void incoming.play().catch(() => {
        this.cancelCrossfade();
      });

      this.fadeTimer = setInterval(() => {
        const elapsedSec = (performance.now() - startedAt) / 1000;
        const { u, gainA, gainB } = equalPowerCrossfade(elapsedSec, 0, crossfadeSec);
        this.fadeGains = { a: gainA, b: gainB };
        this.applyVolume();
        if (u >= 1) {
          outgoing.pause();
          outgoing.volume = 0;
          this.isCrossfading = false;
          this.applyVolume();
          if (this.fadeTimer) {
            clearInterval(this.fadeTimer);
            this.fadeTimer = null;
          }
        }
      }, 40);
      return;
    }

    this.cancelCrossfade();
    if (this.loadedTrackIds[this.activeIdx] === track.id) return;
    this.loadedTrackIds[this.activeIdx] = track.id;
    this.pendingSeekSec[this.activeIdx] = null;
    this.front.src = url;
    this.front.playbackRate = 1;
    this.front.load();
    this.onStatusChange?.('loading');
  }

  private async reportStreamError(idx: 0 | 1, fallbackMessage: string): Promise<void> {
    const el = this.decks[idx];
    const failedSrc = el.currentSrc || el.src;
    const failedTrackId = this.loadedTrackIds[idx];
    if (!failedTrackId) return;

    if (failedSrc && failedSrc.includes('/api/')) {
      try {
        const res = await fetch(failedSrc, { headers: { Range: 'bytes=0-0' } });
        if (idx !== this.activeIdx || this.loadedTrackIds[idx] !== failedTrackId) return;
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          if (body?.message) {
            this.onStatusChange?.('error', `Stream unavailable: ${body.message}. Upload an MP3/M4A file or switch track.`);
            return;
          }
        }
      } catch {
        if (idx === this.activeIdx && this.loadedTrackIds[idx] === failedTrackId) {
          this.onStatusChange?.('error', 'Unable to reach audio stream server.');
        }
        return;
      }
    }
    if (idx === this.activeIdx && this.loadedTrackIds[idx] === failedTrackId) {
      this.onStatusChange?.('error', fallbackMessage);
    }
  }

  async play(): Promise<'ok' | 'blocked' | 'error'> {
    try {
      await this.front.play();
      // Give the browser audio pipeline a brief cooldown before soft/hard sync reacts right after start
      const now = performance.now();
      this.lastHardSeekAtMs = now;
      this.softSyncGraceUntilMs = now + 700;
      this.steering = false;
      return 'ok';
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        this.onStatusChange?.('paused');
        return 'blocked';
      }
      if (name === 'AbortError') {
        return 'ok';
      }
      const fallback = err instanceof Error ? err.message : 'Unable to play this audio stream.';
      if (name === 'NotSupportedError') {
        void this.reportStreamError(this.activeIdx, fallback);
      } else {
        this.onStatusChange?.('error', fallback);
      }
      return 'error';
    }
  }

  pause(): void {
    this.cancelCrossfade();
    this.front.pause();
    this.front.playbackRate = 1;
  }

  seekToSec(sec: number): void {
    const safe = Math.max(0, sec);
    if (this.front.readyState < 1) {
      this.pendingSeekSec[this.activeIdx] = safe;
      return;
    }
    this.pendingSeekSec[this.activeIdx] = null;
    try {
      const max = Number.isFinite(this.front.duration) && this.front.duration > 0 ? Math.max(0, this.front.duration - 0.1) : safe;
      this.front.currentTime = Math.min(safe, max);
    } catch {
      this.pendingSeekSec[this.activeIdx] = safe;
    }
  }

  /**
   * Aligns active audio element with authoritative server playhead using hybrid soft-sync.
   */
  applyHybridSync(targetMs: number, isPlaying: boolean): SyncTelemetry {
    if (!isPlaying) {
      if (this.front.playbackRate !== 1) this.front.playbackRate = 1;
      const diff = Math.abs(this.front.currentTime * 1000 - targetMs);
      if (diff > 350 && this.front.readyState >= 1) {
        this.seekToSec(targetMs / 1000);
        return { driftMs: Math.round(diff), rate: 1, mode: 'seek' };
      }
      return { driftMs: 0, rate: 1, mode: 'locked' };
    }

    if (this.front.readyState < 3 || this.front.seeking || this.front.ended) {
      return { driftMs: 0, rate: 1, mode: 'waiting' };
    }

    const localMs = this.front.currentTime * 1000;
    const driftMs = localMs - targetMs;
    const absDrift = Math.abs(driftMs);
    const nowPerf = performance.now();

    if (nowPerf < this.softSyncGraceUntilMs) {
      if (this.front.playbackRate !== 1) this.front.playbackRate = 1;
      return { driftMs: Math.round(driftMs), rate: 1, mode: 'locked' };
    }

    if (absDrift > SYNC_CONSTANTS.SOFT_SYNC_MAX_MS && nowPerf - this.lastHardSeekAtMs > SYNC_CONSTANTS.HARD_SYNC_COOLDOWN_MS) {
      this.lastHardSeekAtMs = nowPerf;
      this.front.playbackRate = 1;
      this.seekToSec(targetMs / 1000);
      return { driftMs: Math.round(driftMs), rate: 1, mode: 'seek' };
    }

    const next = steer(driftMs, this.steering);
    this.steering = next.steering;
    if (Math.abs(this.front.playbackRate - next.rate) > 0.002) this.front.playbackRate = next.rate;
    return { driftMs: Math.round(driftMs), rate: next.rate, mode: next.steering ? 'soft' : 'locked' };
  }

  reset(): void {
    this.cancelCrossfade();
    for (let i = 0; i < 2; i++) {
      const d = this.decks[i]!;
      d.pause();
      d.removeAttribute('src');
      d.load();
      this.loadedTrackIds[i] = null;
    }
  }
}

export const audioEngine = new DualDeckAudioEngine();
