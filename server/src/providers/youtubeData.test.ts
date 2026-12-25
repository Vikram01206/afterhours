import { describe, expect, it } from 'vitest';
import { YoutubeDataProvider, parseIsoDurationSec } from './youtubeData.js';

describe('parseIsoDurationSec', () => {
  it('parses standard ISO-8601 video durations cleanly', () => {
    expect(parseIsoDurationSec('PT4M22S')).toBe(262);
    expect(parseIsoDurationSec('PT1H2M5S')).toBe(3725);
    expect(parseIsoDurationSec('PT45S')).toBe(45);
    expect(parseIsoDurationSec('PT3M')).toBe(180);
    expect(parseIsoDurationSec('')).toBeNull();
    expect(parseIsoDurationSec('invalid')).toBeNull();
  });
});

describe('YoutubeDataProvider', () => {
  it('reports disabled when YOUTUBE_API_KEY is unset and returns empty results safely', async () => {
    const prev = process.env.YOUTUBE_API_KEY;
    delete process.env.YOUTUBE_API_KEY;
    try {
      const provider = new YoutubeDataProvider();
      expect(provider.enabled).toBe(false);
      await expect(provider.search('snow reeta')).resolves.toEqual([]);
    } finally {
      if (prev !== undefined) process.env.YOUTUBE_API_KEY = prev;
    }
  });
});
