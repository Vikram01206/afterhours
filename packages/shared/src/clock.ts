/**
 * NTP-style monotonic server clock offset tracker (ported from BitChord ServerClock.kt / clock.ts).
 * Keeps the lowest-RTT sample within the last 12 samples and 120s window.
 */

const WINDOW = 12;
const SAMPLE_TTL_MS = 120_000;

interface Sample {
  offsetMs: number;
  roundTripMs: number;
  takenAtMs: number;
}

export const monotonicNow = (): number => {
  if (typeof performance !== 'undefined' && typeof performance.timeOrigin === 'number') {
    return performance.timeOrigin + performance.now();
  }
  return Date.now();
};

export class ServerClock {
  private samples: Sample[] = [];
  offsetMs: number | null = null;
  roundTripMs = 0;

  constructor(private readonly localNowMs: () => number = monotonicNow) {}

  get synced(): boolean {
    return this.offsetMs !== null;
  }

  /**
   * True once at least 3 WS/clock samples are recorded OR 2 samples with low RTT (<= 220ms) have arrived,
   * preventing a single noisy cold-handshake packet from miscalibrating initial playback.
   */
  get hasCalibrated(): boolean {
    if (this.offsetMs === null) return false;
    return this.samples.length >= 3 || (this.samples.length >= 2 && this.roundTripMs <= 220);
  }

  record(sentAtLocalMs: number, serverMs: number, receivedAtLocalMs: number): void {
    const roundTrip = Math.max(0, receivedAtLocalMs - sentAtLocalMs);
    const midpoint = sentAtLocalMs + Math.floor(roundTrip / 2);
    this.samples.push({
      offsetMs: serverMs - midpoint,
      roundTripMs: roundTrip,
      takenAtMs: receivedAtLocalMs,
    });
    while (this.samples.length > WINDOW) this.samples.shift();
    const cutoff = receivedAtLocalMs - SAMPLE_TTL_MS;
    const fresh = this.samples.filter((s) => s.takenAtMs >= cutoff);
    const usable = fresh.length ? fresh : this.samples;
    const best = usable.reduce((a, b) => (b.roundTripMs < a.roundTripMs ? b : a));
    this.offsetMs = best.offsetMs;
    this.roundTripMs = best.roundTripMs;
  }

  serverNowMs(): number | null {
    return this.offsetMs === null ? null : this.localNowMs() + this.offsetMs;
  }

  reset(): void {
    this.samples = [];
    this.offsetMs = null;
    this.roundTripMs = 0;
  }

  nowMs(): number {
    return this.localNowMs();
  }
}
