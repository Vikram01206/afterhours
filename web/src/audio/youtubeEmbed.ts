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

function readLearned(key: string, otherwise: number, max: number): number {
  try {
    const saved = localStorage.getItem(key);
    return saved !== null && Number.isFinite(Number(saved)) ? Math.min(max, Math.max(0, Number(saved))) : otherwise;
  } catch {
    return otherwise;
  }
}

function remember(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Private mode: it is learned again next visit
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
/** Someone arriving mid-song hears nothing until they are this close, so the catching up is never heard. */
const YT_ARRIVE_JUMP_MS = 90;
const YT_ARRIVE_SETTLE_MS = 450;
const YT_ARRIVE_TRIES = 3;
const YT_ARRIVE_SILENT_MS = 1900;
/** The song that is on gets this long to itself before the next one starts loading. */
const YT_PREPARE_AFTER_MS = 4000;
const YT_START_LAG_MS = 110;
const LEAD_KEY = 'afterhours:ytSeekLead';
const LAG_KEY = 'afterhours:ytStartLag';

/** iPhones ignore the volume setting, so only mute can make a player quiet there. */
const IS_IOS =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/**
 * empty: nothing on it. loading: fetching a song in silence. ready: held at the first beat.
 * live: the song people hear. leaving: fading out.
 */
type DeckMode = 'empty' | 'loading' | 'ready' | 'live' | 'leaving';

interface Deck {
  player: YtPlayerInstance | null;
  ready: boolean;
  /** Set while a player is being made, and different each time, so an outdated attempt knows to stop. */
  creating: symbol | null;
  trackId: string | null;
  videoId: string | null;
  mode: DeckMode;
  startSec: number;
  silent: boolean;
  gain: number;
  fade: ReturnType<typeof setInterval> | null;
  error: string | null;
}

const emptyDeck = (): Deck => ({
  player: null,
  ready: false,
  creating: null,
  trackId: null,
  videoId: null,
  mode: 'empty',
  startSec: 0,
  silent: false,
  gain: 1,
  fade: null,
  error: null,
});

export interface SwitchPlan {
  /** Until the new song starts. */
  waitMs?: number;
  /** How long the old song takes to go quiet, ending as the new one starts. */
  fadeMs?: number;
  /** Both songs at once for this long, when the room has that on. */
  crossfadeMs?: number;
}

/**
 * Synced controller around the official YouTube IFrame Player API (`youtube.com/iframe_api`).
 * Every listener plays the song in their own browser, held to the room's clock.
 *
 * There are two players that take turns, like two turntables. While one plays, the other
 * loads the next song in silence and waits at its first beat, so a change of song is a
 * fade and a start instead of a gap, a start and a jump.
 */
class YouTubeEmbedController {
  private container: HTMLElement | null = null;
  private decks: [Deck, Deck] = [emptyDeck(), emptyDeck()];
  private frontIdx: 0 | 1 = 0;
  /** Set when this browser will not let a second player start by itself. */
  private oneDeck = false;
  private volume = 0.85;
  private muted = false;
  private desiredPlay = false;
  private fadeInMs = 0;
  private liveSinceMs = 0;
  private lastPlayCallMs = 0;
  private lastHardSeekAtMs = 0;
  private softSyncGraceUntilMs = 0;
  private speed = 1;
  private nudging = false;
  private canChangeSpeed = true;
  private jumpPending = false;
  private startPending = false;
  /** Quick corrections left before normal, calmer syncing takes over. */
  private arriveTries = 0;
  private getTargetPositionSec: (() => number | null) | null = null;
  /** How late this browser lands after a jump, and after being told to start. Learned, because devices differ. */
  private seekLeadMs = readLearned(LEAD_KEY, 0, 3000);
  private startLag = readLearned(LAG_KEY, YT_START_LAG_MS, 700);
  private lastKnownTimeSec = 0;
  private lastKnownAtMs = 0;
  private timeTicker: ReturnType<typeof setInterval> | null = null;

  onTimeUpdate?: (sec: number, durationSec: number) => void;
  onStatusChange?: (status: 'idle' | 'loading' | 'playing' | 'paused' | 'error', error?: string) => void;
  onAutoplayBlocked?: () => void;
  /** This song cannot be played outside YouTube, or is gone. */
  onRefused?: (trackId: string) => void;
  /** The next song is loaded and waiting at its first beat. */
  onPrepared?: (trackId: string) => void;

  private get front(): Deck {
    return this.decks[this.frontIdx];
  }

  private get spare(): Deck {
    return this.decks[this.frontIdx === 0 ? 1 : 0];
  }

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
    if (!el) return;
    // Leaving a room and coming back makes a new box, and the old players went with the old
    // one. Start again in the new box from the same place in the song.
    const { trackId, videoId } = this.front;
    if (!trackId || !videoId) return;
    const since = this.desiredPlay && this.lastKnownAtMs ? (performance.now() - this.lastKnownAtMs) / 1000 : 0;
    const at = this.lastKnownTimeSec + since;
    for (const d of this.decks) this.drop(d);
    el.replaceChildren();
    this.spare.mode = 'empty';
    this.spare.trackId = null;
    this.spare.videoId = null;
    this.fetch(this.front, trackId, videoId, at);
  }

  // ---- one player

  private async create(deck: Deck): Promise<void> {
    if (deck.player || deck.creating || !this.container) return;
    const attempt = Symbol('player');
    deck.creating = attempt;
    const box = this.container;
    try {
      const YT = await loadYoutubeIframeApi();
      // The room was left, or its box replaced, while YouTube's code was loading.
      if (this.container !== box || deck.creating !== attempt) return;
      const host = document.createElement('div');
      const shell = document.createElement('div');
      shell.style.cssText = 'position:absolute;inset:0';
      shell.appendChild(host);
      box.appendChild(shell);
      const madeWith = deck.videoId;
      const player: YtPlayerInstance = new YT.Player(host, {
        width: '100%',
        height: '100%',
        ...(deck.videoId ? { videoId: deck.videoId } : {}),
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          origin: window.location.origin,
          ...(deck.startSec >= 1 ? { start: Math.floor(deck.startSec) } : {}),
        },
        events: {
          onReady: () => {
            if (deck.player !== player) return;
            deck.ready = true;
            deck.creating = null;
            this.applyVolume(deck);
            this.startTimeTicker();
            if (deck.mode !== 'loading' || !deck.videoId) return;
            if (deck.videoId === madeWith) player.playVideo();
            else this.fetch(deck, deck.trackId!, deck.videoId, deck.startSec);
          },
          onStateChange: (e) => {
            if (deck.player === player) this.onDeckState(deck, e.data);
          },
          onError: (e) => {
            if (deck.player !== player) return;
            const refused = e.data === 100 || e.data === 101 || e.data === 150;
            deck.error = refused ? 'This one only plays on YouTube. Looking for another copy.' : 'This song would not load. Try another one.';
            if (deck === this.front) this.onStatusChange?.('error', deck.error);
            // Also for a song that is only getting ready, so it is sorted out before its turn.
            if (refused && deck.trackId) this.onRefused?.(deck.trackId);
          },
        },
      });
      deck.player = player;
    } catch (err) {
      if (deck.creating !== attempt) return;
      deck.creating = null;
      if (deck === this.front) this.onStatusChange?.('error', err instanceof Error ? err.message : 'Unable to start YouTube player.');
    }
  }

  /** Load a song in silence. It is held at its first beat unless the room is already playing it. */
  private fetch(deck: Deck, trackId: string, videoId: string, startSec: number): void {
    this.stopFade(deck);
    deck.trackId = trackId;
    deck.videoId = videoId;
    deck.startSec = Math.max(0, startSec);
    deck.mode = 'loading';
    deck.silent = true;
    deck.gain = 1;
    deck.error = null;
    if (!deck.player) {
      void this.create(deck);
      return;
    }
    if (!deck.ready) return;
    this.applyVolume(deck);
    try {
      deck.player.loadVideoById({ videoId, startSeconds: deck.startSec });
    } catch {
      // The player went away; the next song makes a new one
    }
  }

  private onDeckState(deck: Deck, state: number): void {
    const isFront = deck === this.front;
    if (state === 1 && deck.mode === 'loading') {
      if (isFront && this.desiredPlay) this.arrive(deck);
      else this.hold(deck);
      return;
    }
    if (state === 1 && deck.mode === 'ready') {
      // Started by itself after being held. Hold it again.
      this.hold(deck);
      return;
    }
    if (!isFront || deck.mode !== 'live') return;
    if (state === 1) {
      this.softSyncGraceUntilMs = Math.max(this.softSyncGraceUntilMs, performance.now() + (this.arriveTries > 0 ? 200 : 500));
      this.onStatusChange?.('playing');
    } else if (state === 2 || state === 0) this.onStatusChange?.('paused');
    else if (state === 3) this.onStatusChange?.('loading');
  }

  /** Loaded before it was needed: wait at the first beat. */
  private hold(deck: Deck): void {
    deck.mode = 'ready';
    try {
      deck.player?.pauseVideo();
      deck.player?.seekTo(deck.startSec, true);
    } catch {
      return;
    }
    if (deck === this.spare && deck.trackId) this.onPrepared?.(deck.trackId);
  }

  /** Loaded after the room had already started: catch up first, then be heard. */
  private arrive(deck: Deck): void {
    const now = performance.now();
    deck.mode = 'live';
    this.liveSinceMs = now;
    this.arriveTries = YT_ARRIVE_TRIES;
    this.softSyncGraceUntilMs = now;
    if (IS_IOS) this.bringIn(deck, 0);
    const live = this.getTargetPositionSec?.();
    if (live != null && Math.abs(live - (deck.player?.getCurrentTime() ?? 0)) * 1000 > YT_ARRIVE_JUMP_MS) {
      this.arriveTries--;
      this.jumpTo(live, YT_ARRIVE_SETTLE_MS);
    }
    this.onStatusChange?.('playing');
  }

  private bringIn(deck: Deck, ms: number): void {
    deck.silent = false;
    if (ms > 0) this.fadeDeck(deck, 0, 1, ms);
    else {
      deck.gain = 1;
      this.applyVolume(deck);
    }
  }

  /** The old song goes quiet, then its player is free for the next one. */
  private leave(deck: Deck, plan: SwitchPlan): void {
    const playing = deck.mode === 'live' && deck.ready && this.stateOf(deck) === 1;
    if (!playing) {
      this.rest(deck);
      return;
    }
    deck.mode = 'leaving';
    const wait = Math.max(0, plan.waitMs ?? 0);
    const cross = plan.crossfadeMs ?? 0;
    const ms = cross > 0 ? cross : Math.min(Math.max(plan.fadeMs ?? 250, 120), Math.max(wait, 120));
    const delay = cross > 0 ? wait : Math.max(0, wait - ms);
    this.fadeDeck(deck, deck.gain, 0, ms, delay, () => this.rest(deck));
  }

  private rest(deck: Deck): void {
    this.stopFade(deck);
    deck.trackId = null;
    deck.videoId = null;
    deck.mode = 'empty';
    deck.error = null;
    if (!deck.player || !deck.ready) return;
    try {
      deck.player.pauseVideo();
    } catch {
      // Ignore
    }
  }

  private drop(deck: Deck): void {
    this.stopFade(deck);
    const player = deck.player;
    deck.player = null;
    deck.ready = false;
    deck.creating = null;
    try {
      player?.destroy();
    } catch {
      // Its frame has already left the page
    }
  }

  private stopFade(deck: Deck): void {
    if (deck.fade) clearInterval(deck.fade);
    deck.fade = null;
  }

  private fadeDeck(deck: Deck, from: number, to: number, ms: number, delayMs = 0, done?: () => void): void {
    this.stopFade(deck);
    const startAt = performance.now() + delayMs;
    deck.gain = from;
    this.applyVolume(deck);
    deck.fade = setInterval(() => {
      const u = Math.min(1, Math.max(0, (performance.now() - startAt) / ms));
      // Equal power, so two songs together are never louder than one.
      deck.gain = to > from ? from + (to - from) * Math.sin((u * Math.PI) / 2) : to + (from - to) * Math.cos((u * Math.PI) / 2);
      this.applyVolume(deck);
      if (u < 1) return;
      this.stopFade(deck);
      done?.();
    }, 45);
  }

  private stateOf(deck: Deck): number {
    try {
      return deck.player && deck.ready ? deck.player.getPlayerState() : -1;
    } catch {
      return -1;
    }
  }

  private applyVolume(deck: Deck): void {
    if (!deck.player || !deck.ready) return;
    try {
      if (this.muted || (deck.silent && IS_IOS)) deck.player.mute();
      else deck.player.unMute();
      deck.player.setVolume(deck.silent ? 0 : Math.round(this.volume * deck.gain * 100));
    } catch {
      // Ignore pre-ready calls
    }
  }

  private startTimeTicker(): void {
    if (this.timeTicker) return;
    this.timeTicker = setInterval(() => {
      const d = this.front;
      if (!d.player || !d.ready || d.mode !== 'live') return;
      try {
        const cur = d.player.getCurrentTime();
        const dur = d.player.getDuration();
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
    if (this.timeTicker) clearInterval(this.timeTicker);
    this.timeTicker = null;
  }

  // ---- what the room uses

  get currentTrackId(): string | null {
    return this.front.trackId;
  }

  /** How long this browser takes from being told to start until it does. */
  get startLagMs(): number {
    return this.startLag;
  }

  get currentTimeSec(): number {
    const d = this.front;
    if (!d.player || !d.ready) return 0;
    if (d.mode !== 'live') return d.startSec;
    try {
      const raw = d.player.getCurrentTime();
      if (!Number.isFinite(raw)) return this.lastKnownTimeSec;
      const now = performance.now();
      if (d.player.getPlayerState() !== 1 || Math.abs(raw - this.lastKnownTimeSec) > 0.05 || this.lastKnownAtMs === 0) {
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
    const d = this.front;
    if (!d.player || !d.ready) return 0;
    try {
      const sec = d.player.getDuration();
      return Number.isFinite(sec) ? sec : 0;
    } catch {
      return 0;
    }
  }

  get isPaused(): boolean {
    return this.front.mode !== 'live' || this.stateOf(this.front) !== 1;
  }

  /** Already on its way to playing, so asking again would only hold it up. */
  get isStarting(): boolean {
    if (!this.desiredPlay) return false;
    return this.stateOf(this.front) === 3 || performance.now() - this.lastPlayCallMs < 1500;
  }

  setVolume(vol: number, muted = this.muted): void {
    this.volume = Math.min(1, Math.max(0, vol));
    this.muted = muted;
    for (const d of this.decks) this.applyVolume(d);
  }

  /** Put a song on. It waits for play(), and the one before it fades out meanwhile. */
  loadTrack(track: UnifiedTrack, startSec = 0, plan: SwitchPlan = {}): void {
    if (this.front.trackId === track.id) return;
    const old = this.front;
    const sounding = old.mode === 'live' && this.stateOf(old) === 1 && this.durationSec - this.currentTimeSec > 1;
    const prepared = this.spare.trackId === track.id && this.spare.mode !== 'leaving';
    const onlyPlayer = !old.player && !old.creating && (this.spare.player || this.spare.creating);
    if (prepared || onlyPlayer || (!this.oneDeck && old.mode !== 'empty')) {
      this.stopFade(this.spare);
      this.frontIdx = this.frontIdx === 0 ? 1 : 0;
      this.leave(old, plan);
    }
    this.desiredPlay = false;
    this.nudging = false;
    this.jumpPending = false;
    this.startPending = false;
    this.arriveTries = 0;
    this.speed = 1;
    // With nothing left to blend into, a slow fade-in would just be a quiet start.
    this.fadeInMs = sounding ? (plan.crossfadeMs ?? 0) : 0;
    this.lastPlayCallMs = 0;
    this.lastKnownTimeSec = Math.max(0, startSec);
    this.lastKnownAtMs = performance.now();

    const d = this.front;
    try {
      if (d.player && d.ready) d.player.setPlaybackRate(1);
    } catch {
      // Older players have no speed setting
    }
    if (d.trackId === track.id) {
      if (d.error) this.onStatusChange?.('error', d.error);
      else this.seekToSec(startSec);
      return;
    }
    this.onStatusChange?.('loading');
    this.fetch(d, track.id, track.sourceTrackId, startSec);
  }

  /** Get the next song ready on the other player. Safe to call as often as you like. */
  prepare(track: UnifiedTrack | null): void {
    const d = this.spare;
    if (this.oneDeck || d.mode === 'leaving' || (d.player && d.trackId === (track?.id ?? null))) return;
    const settled = this.front.mode === 'empty' || (this.front.mode === 'live' && performance.now() - this.liveSinceMs > YT_PREPARE_AFTER_MS);
    if (!settled || !this.container) return;
    if (track) {
      if (d.trackId !== track.id) this.fetch(d, track.id, track.sourceTrackId, 0);
    } else if (d.trackId) this.rest(d);
    // Nothing is next yet, but having the player made already saves a second when something is.
    else void this.create(d);
  }

  get preparedTrackId(): string | null {
    return this.spare.mode === 'ready' && !this.spare.error ? this.spare.trackId : null;
  }

  play(): void {
    this.desiredPlay = true;
    const d = this.front;
    const now = performance.now();
    this.lastPlayCallMs = now;
    if (!d.player || !d.ready) return;
    try {
      if (d.mode === 'ready') {
        d.mode = 'live';
        this.liveSinceMs = now;
        this.arriveTries = 0;
        this.startPending = true;
        this.softSyncGraceUntilMs = now + 700;
        this.bringIn(d, this.fadeInMs);
        this.fadeInMs = 0;
      } else if (d.mode === 'live') {
        this.lastHardSeekAtMs = now;
        this.softSyncGraceUntilMs = now + 900;
      }
      const state = d.player.getPlayerState();
      // While it is loading it starts by itself; asking again only matters if the browser refused.
      if (d.mode !== 'loading' || (state !== 1 && state !== 3)) d.player.playVideo();
      setTimeout(() => this.checkStarted(d, d.trackId), 1400);
    } catch {
      // Ignore transient errors
    }
  }

  private checkStarted(d: Deck, trackId: string | null, again = false): void {
    if (!this.desiredPlay || d !== this.front || d.error || !d.trackId || !d.videoId || d.trackId !== trackId) return;
    const state = this.stateOf(d);
    if (state === 1 || state === 3 || state === 0) return;
    const other = this.spare;
    if (!this.oneDeck && other.player && other.ready) {
      // A slow connection looks the same at first, so give it longer.
      if (d.mode === 'loading' && !again) {
        setTimeout(() => this.checkStarted(d, trackId, true), 3000);
        return;
      }
      // Phones may only trust the player that was started by a tap. Go back to that one for good.
      this.oneDeck = true;
      const { videoId } = d;
      const at = this.getTargetPositionSec?.() ?? d.startSec;
      this.rest(d);
      this.frontIdx = this.frontIdx === 0 ? 1 : 0;
      this.fetch(other, trackId!, videoId, at);
      return;
    }
    if (state === -1 || state === 5) this.onAutoplayBlocked?.();
  }

  pause(): void {
    this.desiredPlay = false;
    for (const d of this.decks) {
      if (d.mode === 'leaving') this.rest(d);
    }
    const d = this.front;
    if (!d.player || !d.ready || d.mode !== 'live') return;
    try {
      d.player.pauseVideo();
    } catch {
      // Ignore
    }
  }

  /** Another kind of player takes over. Keep these two, so coming back is quick. */
  standDown(plan: SwitchPlan = {}): void {
    if (this.front.mode === 'empty' || this.front.mode === 'leaving') return;
    this.desiredPlay = false;
    this.leave(this.front, plan);
  }

  seekToSec(sec: number): void {
    const safe = Math.max(0, sec);
    const d = this.front;
    this.lastKnownTimeSec = safe;
    this.lastKnownAtMs = performance.now();
    if (d.mode === 'loading' || d.mode === 'ready') {
      if (Math.abs(d.startSec - safe) < 0.05) return;
      d.startSec = safe;
    }
    if (!d.player || !d.ready || d.mode === 'loading' || d.mode === 'empty') return;
    try {
      d.player.seekTo(safe, true);
    } catch {
      // The sync loop asks again
    }
  }

  private jumpTo(sec: number, settleMs: number): void {
    const now = performance.now();
    this.lastHardSeekAtMs = now;
    this.softSyncGraceUntilMs = now + settleMs;
    this.setSpeed(1);
    this.seekToSec(sec + this.seekLeadMs / 1000);
    this.jumpPending = true;
  }

  applyHybridSync(targetMs: number, isPlaying: boolean): SyncTelemetry {
    const d = this.front;
    if (!d.player || !d.ready || !d.trackId) return { driftMs: 0, rate: 1, mode: 'waiting' };
    if (!isPlaying) {
      if (d.mode === 'loading' || d.mode === 'ready') {
        this.seekToSec(targetMs / 1000);
        return { driftMs: 0, rate: 1, mode: 'locked' };
      }
    } else if (d.mode !== 'live') return { driftMs: 0, rate: 1, mode: 'waiting' };

    let state = -1;
    let localMs = 0;
    try {
      state = d.player.getPlayerState();
      localMs = (d.player.getCurrentTime() || 0) * 1000;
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

    const driftMs = localMs - targetMs;
    const gap = Math.abs(driftMs);
    const nowPerf = performance.now();

    // Nobody should sit in silence for long, even if this device never gets close.
    if (d.silent && nowPerf - this.liveSinceMs > YT_ARRIVE_SILENT_MS) this.bringIn(d, 200);

    // Ignore sync while YouTube is buffering (3) or has ended (0)
    if (state === 3 || state === 0) return { driftMs: 0, rate: 1, mode: 'waiting' };
    if (nowPerf < this.softSyncGraceUntilMs) return { driftMs: Math.round(driftMs), rate: 1, mode: 'locked' };

    // Started on the beat: remember how late that was, and press a little sooner next time.
    if (this.startPending) {
      this.startPending = false;
      if (gap < 700) {
        this.startLag = Math.min(700, Math.max(0, this.startLag - driftMs * 0.6));
        remember(LAG_KEY, this.startLag);
      }
    }

    // The last jump has settled: remember how late it landed and aim ahead next time.
    if (this.jumpPending) {
      this.jumpPending = false;
      if (gap < 3000) {
        this.seekLeadMs = learnSeekLead(this.seekLeadMs, driftMs);
        remember(LEAD_KEY, this.seekLeadMs);
      }
    }

    const arriving = this.arriveTries > 0;
    const jumpAt = arriving ? YT_ARRIVE_JUMP_MS : this.canChangeSpeed ? YT_JUMP_MS : YT_JUMP_ONLY_MS;
    if (gap <= jumpAt || !arriving) {
      this.arriveTries = 0;
      if (d.silent) this.bringIn(d, 200);
    }
    if (gap > jumpAt && (arriving || nowPerf - this.lastHardSeekAtMs > YT_JUMP_COOLDOWN_MS)) {
      if (arriving) this.arriveTries--;
      this.jumpTo(targetMs / 1000, arriving ? YT_ARRIVE_SETTLE_MS : YT_SETTLE_MS);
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
    const d = this.front;
    if (!d.player || rate === this.speed) return;
    try {
      d.player.setPlaybackRate(rate);
      this.speed = rate;
      if (rate === 1) return;
      // Older players round 1.05 back to 1. Find out, then stop relying on it.
      setTimeout(() => {
        try {
          if (this.speed === rate && d === this.front && d.player && Math.abs(d.player.getPlaybackRate() - rate) > 0.01) this.canChangeSpeed = false;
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
    this.lastKnownTimeSec = 0;
    this.lastKnownAtMs = 0;
    this.stopTimeTicker();
    for (const d of this.decks) this.drop(d);
    this.decks = [emptyDeck(), emptyDeck()];
    this.frontIdx = 0;
    this.container?.replaceChildren();
  }
}

export const youtubeEmbed = new YouTubeEmbedController();
