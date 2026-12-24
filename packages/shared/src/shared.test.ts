import { describe, expect, it } from 'vitest';
import { ServerClock } from './clock.js';
import { equalPowerCrossfade } from './fade.js';
import { detectSingleMove, effectivePositionAt, moveArrayItem } from './queue.js';
import { EMPTY_PLAYBACK, type UnifiedTrack } from './types.js';

const track = (id: string, durationSec = 200): UnifiedTrack => ({
  id,
  source: 'youtube',
  sourceTrackId: id,
  title: `Track ${id}`,
  artist: 'Artist',
  durationSec,
  artworkUrl: null,
  formatLabel: 'Opus 251 · Stream',
});

describe('ServerClock', () => {
  it('picks lowest-RTT sample for accurate offset', () => {
    let now = 1000;
    const clock = new ServerClock(() => now);
    // Noisy sample: RTT 200ms, offset looks like +5500
    clock.record(1000, 6600, 1200);
    expect(clock.roundTripMs).toBe(200);
    // Crisp sample: RTT 20ms, true offset +5000
    clock.record(2000, 7010, 2020);
    expect(clock.roundTripMs).toBe(20);
    expect(clock.offsetMs).toBe(5000);
    now = 3000;
    expect(clock.serverNowMs()).toBe(8000);
    expect(clock.hasCalibrated).toBe(true);
  });

  it('requires 2 samples or low RTT before releasing playback calibration', () => {
    const clock = new ServerClock(() => 1000);
    expect(clock.hasCalibrated).toBe(false);
    // High-RTT cold sample alone does not prematurely lock calibration
    clock.record(1000, 5000, 1400);
    expect(clock.hasCalibrated).toBe(false);
    // Second sample confirms offset calibration
    clock.record(1500, 5500, 1650);
    expect(clock.hasCalibrated).toBe(true);
  });
});

describe('equalPowerCrossfade', () => {
  it('preserves constant power gainA^2 + gainB^2 === 1', () => {
    for (const t of [0, 1.5, 3, 4.5, 6]) {
      const { gainA, gainB } = equalPowerCrossfade(t, 0, 6);
      expect(gainA * gainA + gainB * gainB).toBeCloseTo(1, 5);
    }
  });
});

describe('queue helpers', () => {
  it('detects single move cleanly', () => {
    expect(detectSingleMove(['a', 'b', 'c', 'd'], ['a', 'c', 'd', 'b'])).toEqual({
      fromIndex: 1,
      toIndex: 3,
      trackId: 'b',
    });
    expect(detectSingleMove(['a', 'b', 'c'], ['a', 'b', 'c'])).toBeNull();
  });

  it('moves items without mutating source', () => {
    const src = ['a', 'b', 'c'];
    expect(moveArrayItem(src, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(src).toEqual(['a', 'b', 'c']);
  });

  it('computes anchored playback position clamped to duration', () => {
    const pb = {
      ...EMPTY_PLAYBACK,
      track: track('x', 10),
      isPlaying: true,
      positionMs: 3000,
      anchorMs: 1000,
    };
    expect(effectivePositionAt(pb, 500)).toBe(3000);
    expect(effectivePositionAt(pb, 3500)).toBe(5500);
    expect(effectivePositionAt(pb, 20_000)).toBe(10_000);
  });
});
