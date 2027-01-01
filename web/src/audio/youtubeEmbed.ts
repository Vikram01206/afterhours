import { learnSeekLead, type UnifiedTrack } from '@afterhours/shared';
import type { SyncTelemetry } from './engine';

interface YtPlayerInstance {
  loadVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  getPlaybackRate: () => number;
  destroy: () => void;
}

interface YtNamespace {
  Player: new (
    el: HTMLElement | string,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YtPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

function readSeekLead(): number {
  try {
    const saved = Number(localStorage.getItem('afterhours:ytSeekLead'));
    return Number.isFinite(saved) ? Math.min(3000, Math.max(0, saved)) : 0;
  } catch {
    return 0;
  }
}

let apiLoadPromise: Promise<YtNamespace> | null = null;

function loadYoutubeIframeApi(): Promise<YtNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<YtNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('YouTube player failed to initialize.'));
    };

    const existing = document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        apiLoadPromise = null;
        reject(new Error('Unable to load YouTube player script.'));
      };
      document.head.appendChild(script);
    }
  });
  return apiLoadPromise;
}

/** Further off than this and the player jumps; closer and it changes speed instead. */
const YT_JUMP_MS = 260;
/** Without speed changes, jumping is the only tool, so only accept what a jump can achieve. */
const YT_JUMP_ONLY_MS = 110;
const YT_JUMP_COOLDOWN_MS = 2600;
/** How long after a jump the position can be trusted. */
const YT_SETTLE_MS = 1100;
/** Just after a song loads, the wait is shorter and the aim is tighter, so a new arrival is in step almost at once. */
const YT_ARRIVE_JUMP_MS = 90;
const YT_ARRIVE_SETTLE_MS = 450;
const YT_ARRIVE_TRIES = 3;
const LEAD_KEY = 'afterhours:ytSeekLead';

/**
 * Synced controller around the official YouTube IFrame Player API (`youtube.com/iframe_api`).
 * Lets every listener stream full commercial tracks via their own browser session while
 * synchronized to Afterhours' authoritative NTP room clock.
 */
class YouTubeEmbedController {
  private container: HTMLElement | null = null;
  private player: YtPlayerInstance | null = null;
  private creating: Promise<void> | null = null;
  private ready = false;
  private volume = 0.85;
  private muted = false;
  private loadedTrackId: string | null = null;
  private loadedVideoId: string | null = null;
  private desiredPlay = false;
  private pendingSeekSec: number | null = null;
  private lastHardSeekAtMs = 0;
  private softSyncGraceUntilMs = 0;
  private speed = 1;
  private nudging = false;
  private canChangeSpeed = true;
  private jumpPending = false;
  /** Quick corrections left before normal, calmer syncing takes over. */
  private arriveTries = 0;
  private getTargetPositionSec: (() => number | null) | null = null;
  /** How late this browser lands after a jump. Learned, because it differs between devices. */
  private seekLeadMs = readSeekLead();
  private lastKnownTimeSec = 0;
  private lastKnownAtMs = 0;
  private timeTicker: ReturnType<typeof setInterval> | null = null;

  onTimeUpdate?: (sec: number, durationSec: number) => void;
  onStatusChange?: (status: 'idle' | 'loading' | 'playing' | 'paused' | 'error', error?: string) => void;
  onAutoplayBlocked?: () => void;

  /** Where the room is in the song at this very moment. */
  setTargetPositionProvider(provider: (() => number | null) | null): void {
    this.getTargetPositionSec = provider;
  }

  /** Fetch YouTube's player code ahead of time, while someone is still at the door. */
  warmUp(): void {
    void loadYoutubeIframeApi().catch(() => {
      // It is tried again when a song needs it
    });
  }

  attachContainer(el: HTMLElement | null): void {
    if (this.container === el) return;
    this.container = el;
    if (!el || !this.loadedVideoId) return;
    // Leaving a room and coming back makes a new box, and the old player went with the old
    // one. Start again in the new box from the same place in the song.
    if (this.player && !el.firstElementChild) {
      const since = this.desiredPlay && this.lastKnownAtMs ? (performance.now() - this.lastKnownAtMs) / 1000 : 0;
      this.pendingSeekSec = this.lastKnownTimeSec + since;
      this.stopTimeTicker();
      try {
        this.player.destroy();
      } catch {
        // Its frame has already left the page
      }
      this.player = null;
      this.ready = false;
      this.creating = null;
      this.arriveTries = YT_ARRIVE_TRIES;
    }
    if (!this.player && !this.creating) void this.ensurePlayer(this.loadedVideoId, this.pendingSeekSec ?? 0);
  }

  private startTimeTicker(): void {
    if (this.timeTicker) return;
    this.timeTicker = setInterval(() => {
      if (!this.player || !this.ready || !this.loadedTrackId) return;
      try {
        const cur = this.player.getCurrentTime();
        const dur = this.player.getDuration();
        if (Number.isFinite(cur)) {
          this.lastKnownTimeSec = cur;
          this.lastKnownAtMs = performance.now();
          this.onTimeUpdate?.(cur, Number.isFinite(dur) ? dur : 0);
        }
      } catch {
        // Ignore transient iframe state reads
      }
    }, 250);
  }

  private stopTimeTicker(): void {
    if (this.timeTicker) {
      clearInterval(this.timeTicker);
      this.timeTicker = null;
    }
  }

  private async ensurePlayer(initialVideoId: string, startSec: number): Promise<void> {
    if (this.player || !this.container) return;
    if (this.creating) return this.creating;

    this.creating = (async () => {
      try {
        const YT = await loadYoutubeIframeApi();
        if (!this.container) return;
        this.container.innerHTML = '';
        const host = document.createElement('div');
        host.style.width = '100%';
        host.style.height = '100%';
        this.container.appendChild(host);

        await new Promise<void>((resolve) => {
          this.ready = false;
          this.player = new YT.Player(host, {
            width: '100%',
            height: '100%',
            videoId: initialVideoId,
            playerVars: {
              autoplay: this.desiredPlay ? 1 : 0,
              controls: 0,
              disablekb: 1,
              fs: 0,
              iv_load_policy: 3,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              origin: window.location.origin,
              ...(startSec > 0 ? { start: Math.floor(startSec) } : {}),
            },
            events: {
              onReady: () => {
                this.ready = true;
                this.applyVolume();
                this.startTimeTicker();
                if (this.pendingSeekSec !== null) {
                  // Loading took a moment and the room did not wait, so ask again where it is.
                  const live = this.desiredPlay ? this.getTargetPositionSec?.() : null;
                  try {
                    this.player?.seekTo(live != null ? live + this.seekLeadMs / 1000 : this.pendingSeekSec, true);
                  } catch {
                    // Ignore seek errors on pre-ready
                  }
                  this.pendingSeekSec = null;
                }
                if (this.desiredPlay) {
                  this.softSyncGraceUntilMs = performance.now() + 1800;
                  this.player?.playVideo();
                }
                resolve();
              },
              onStateChange: (e) => {
                const state = e.data;
                if (state === 1) {
                  this.softSyncGraceUntilMs = performance.now() + (this.arriveTries > 0 ? 250 : 1200);
                  this.onStatusChange?.('playing');
                } else if (state === 2) {
                  this.onStatusChange?.('paused');
                } else if (state === 3) {
                  this.onStatusChange?.('loading');
                } else if (state === 0) {
                  this.onStatusChange?.('paused');
                }
              },
              onError: (e) => {
                const code = e.data;
                const msg =
                  code === 101 || code === 150
                    ? 'The owner disabled external embeds for this YouTube video — switch track or upload an MP3.'
                    : 'Unable to load this YouTube track right now.';
                this.onStatusChange?.('error', msg);
              },
            },
          });
        });
      } catch (err) {
        this.onStatusChange?.('error', err instanceof Error ? err.message : 'Unable to start YouTube player.');
      } finally {
        this.creating = null;
      }
    })();

    return this.creating;
  }

  private applyVolume(): void {
    if (!this.player || !this.ready) return;
    try {
      if (this.muted) this.player.mute();
      else {
        this.player.unMute();
        this.player.setVolume(Math.round(this.volume * 100));
      }
    } catch {
      // Ignore pre-ready calls
    }
  }

  get currentTrackId(): string | null {
    return this.loadedTrackId;
  }

  get currentTimeSec(): number {
    if (!this.player || !this.ready) return 0;
    try {
      const raw = this.player.getCurrentTime();
      if (!Number.isFinite(raw)) return this.lastKnownTimeSec;
      const playing = this.player.getPlayerState() === 1;
      const now = performance.now();
      if (!playing) {
        this.lastKnownTimeSec = raw;
        this.lastKnownAtMs = now;
        return raw;
      }
      if (Math.abs(raw - this.lastKnownTimeSec) > 0.05 || this.lastKnownAtMs === 0) {
        this.lastKnownTimeSec = raw;
        this.lastKnownAtMs = now;
        return raw;
      }
      return this.lastKnownTimeSec + Math.min(0.4, Math.max(0, (now - this.lastKnownAtMs) / 1000));
    } catch {
      return this.lastKnownTimeSec;
    }
  }

  get durationSec(): number {
    if (!this.player || !this.ready) return 0;
    try {
      const d = this.player.getDuration();
      return Number.isFinite(d) ? d : 0;
    } catch {
      return 0;
    }
  }

  get isPaused(): boolean {
    if (!this.player || !this.ready) return true;
    try {
      return this.player.getPlayerState() !== 1;
    } catch {
      return true;
    }
  }

  setVolume(vol: number, muted = this.muted): void {
    this.volume = Math.min(1, Math.max(0, vol));
    this.muted = muted;
    this.applyVolume();
  }

  loadTrack(track: UnifiedTrack, startSec = 0): void {
    if (this.loadedTrackId === track.id) return;
    this.loadedTrackId = track.id;
    this.loadedVideoId = track.sourceTrackId;
    this.pendingSeekSec = startSec > 0 ? startSec : null;
    this.nudging = false;
    this.jumpPending = false;
    this.arriveTries = YT_ARRIVE_TRIES;
    this.setSpeed(1);
    this.onStatusChange?.('loading');

    if (!this.player) {
      if (this.container) {
        void this.ensurePlayer(track.sourceTrackId, startSec);
      }
      return;
    }

    if (!this.ready) return;
    try {
      if (this.desiredPlay) {
        this.player.loadVideoById({ videoId: track.sourceTrackId, startSeconds: Math.max(0, startSec) });
        this.softSyncGraceUntilMs = performance.now() + 1800;
      } else {
        this.player.cueVideoById({ videoId: track.sourceTrackId, startSeconds: Math.max(0, startSec) });
      }
      this.pendingSeekSec = null;
    } catch {
      // Retry via sync loop if loading raced player ready
    }
  }

  play(): void {
    this.desiredPlay = true;
    if (!this.player || !this.ready) return;
    try {
      this.lastHardSeekAtMs = performance.now();
      this.softSyncGraceUntilMs = performance.now() + 1500;
      this.player.playVideo();
      setTimeout(() => {
        if (this.desiredPlay && this.player && this.ready) {
          const st = this.player.getPlayerState();
          // -1 (unstarted) after explicit playVideo() usually means mobile autoplay was blocked by browser
          if (st === -1) {
            this.onAutoplayBlocked?.();
          }
        }
      }, 1200);
    } catch {
      // Ignore transient errors
    }
  }

  pause(): void {
    this.desiredPlay = false;
    if (!this.player || !this.ready) return;
    try {
      this.player.pauseVideo();
    } catch {
      // Ignore
    }
  }

  seekToSec(sec: number): void {
    const safe = Math.max(0, sec);
    if (!this.player || !this.ready) {
      this.pendingSeekSec = safe;
      return;
    }
    this.pendingSeekSec = null;
    this.lastKnownTimeSec = safe;
    this.lastKnownAtMs = performance.now();
    try {
      this.player.seekTo(safe, true);
    } catch {
      this.pendingSeekSec = safe;
    }
  }

  applyHybridSync(targetMs: number, isPlaying: boolean): SyncTelemetry {
    this.desiredPlay = isPlaying;
    if (!this.player || !this.ready || !this.loadedTrackId) {
      return { driftMs: 0, rate: 1, mode: 'waiting' };
    }

    let state = -1;
    let localMs = 0;
    try {
      state = this.player.getPlayerState();
      localMs = (this.player.getCurrentTime() || 0) * 1000;
    } catch {
      return { driftMs: 0, rate: 1, mode: 'waiting' };
    }

    if (!isPlaying) {
      if (state === 1) this.pause();
      const diff = Math.abs(localMs - targetMs);
      if (diff > 500) {
        this.seekToSec(targetMs / 1000);
        return { driftMs: Math.round(diff), rate: 1, mode: 'seek' };
      }
      return { driftMs: 0, rate: 1, mode: 'locked' };
    }

    // Ignore sync while YouTube IFrame is actively buffering (3) or ended (0)
    if (state === 3 || state === 0) {
      return { driftMs: 0, rate: 1, mode: 'waiting' };
    }

    const driftMs = localMs - targetMs;
    const gap = Math.abs(driftMs);
    const nowPerf = performance.now();

    if (nowPerf < this.softSyncGraceUntilMs) {
      return { driftMs: Math.round(driftMs), rate: 1, mode: 'locked' };
    }

    // The last jump has settled: remember how late it landed and aim ahead next time.
    if (this.jumpPending) {
      this.jumpPending = false;
      if (gap < 3000) {
        this.seekLeadMs = learnSeekLead(this.seekLeadMs, driftMs);
        try {
          localStorage.setItem(LEAD_KEY, String(this.seekLeadMs));
        } catch {
          // Private mode: it is learned again next visit
        }
      }
    }

    const arriving = this.arriveTries > 0;
    const jumpAt = arriving ? YT_ARRIVE_JUMP_MS : this.canChangeSpeed ? YT_JUMP_MS : YT_JUMP_ONLY_MS;
    if (arriving && gap <= jumpAt) this.arriveTries = 0;
    if (gap > jumpAt && (arriving || nowPerf - this.lastHardSeekAtMs > YT_JUMP_COOLDOWN_MS)) {
      if (arriving) this.arriveTries--;
      this.lastHardSeekAtMs = nowPerf;
      this.softSyncGraceUntilMs = nowPerf + (arriving ? YT_ARRIVE_SETTLE_MS : YT_SETTLE_MS);
      this.setSpeed(1);
      this.seekToSec((targetMs + this.seekLeadMs) / 1000);
      this.jumpPending = true;
      return { driftMs: Math.round(driftMs), rate: 1, mode: 'seek' };
    }

    if (!this.canChangeSpeed) return { driftMs: Math.round(driftMs), rate: 1, mode: 'locked' };

    // YouTube only takes speeds in steps of 5%, so switch it on and off rather than easing.
    if (gap > 35) this.nudging = true;
    else if (gap < 10) this.nudging = false;
    const rate = this.nudging ? (driftMs > 0 ? 0.95 : 1.05) : 1;
    this.setSpeed(rate);
    return { driftMs: Math.round(driftMs), rate, mode: this.nudging ? 'soft' : 'locked' };
  }

  private setSpeed(rate: number): void {
    if (!this.player || rate === this.speed) return;
    try {
      this.player.setPlaybackRate(rate);
      this.speed = rate;
      if (rate === 1) return;
      // Older players round 1.05 back to 1. Find out, then stop relying on it.
      setTimeout(() => {
        try {
          if (this.speed === rate && this.player && Math.abs(this.player.getPlaybackRate() - rate) > 0.01) this.canChangeSpeed = false;
        } catch {
          // The player went away
        }
      }, 600);
    } catch {
      this.canChangeSpeed = false;
    }
  }

  reset(): void {
    this.desiredPlay = false;
    this.loadedTrackId = null;
    this.loadedVideoId = null;
    this.pendingSeekSec = null;
    this.lastKnownTimeSec = 0;
    this.lastKnownAtMs = 0;
    this.stopTimeTicker();
    if (this.player && this.ready) {
      try {
        this.player.stopVideo();
      } catch {
        // Ignore
      }
    }
    if (this.player) {
      try {
        this.player.destroy();
      } catch {
        // Ignore
      }
      this.player = null;
      this.ready = false;
    }
  }
}

export const youtubeEmbed = new YouTubeEmbedController();
