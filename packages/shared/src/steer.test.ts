import { describe, expect, it } from 'vitest';
import { learnSeekLead, steer } from './steer.js';

describe('steer', () => {
  it('closes a gap and then stops touching the speed', () => {
    let drift = 90;
    let steering = false;
    let rate = 1;
    for (let t = 0; t < 12_000; t += 120) {
      ({ rate, steering } = steer(drift, steering));
      drift += (rate - 1) * 120;
    }
    expect(Math.abs(drift)).toBeLessThan(6);
    expect(rate).toBe(1);
  });

  it('never changes speed enough to hear', () => {
    expect(steer(300, true).rate).toBeCloseTo(0.96);
    expect(steer(-300, true).rate).toBeCloseTo(1.04);
  });
});

describe('learnSeekLead', () => {
  it('finds how late a player lands within a few jumps', () => {
    let lead = 0;
    const lateBy = 740;
    for (let i = 0; i < 4; i++) lead = learnSeekLead(lead, lead - lateBy);
    expect(Math.abs(lead - lateBy)).toBeLessThan(5);
  });
});
