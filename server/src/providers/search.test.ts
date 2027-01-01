import type { UnifiedTrack } from '@afterhours/shared';
import { describe, expect, it } from 'vitest';
import { rankSearch } from './registry.js';

const t = (title: string, artist: string): UnifiedTrack => ({
  id: `${title}-${artist}`, source: 'youtube', sourceTrackId: title, title, artist, durationSec: 200, artworkUrl: null, formatLabel: '',
});
const first = (query: string, ...found: UnifiedTrack[]) => rankSearch(query, [found])[0]!.artist;

describe('what comes first in a search', () => {
  it('puts the singer ahead of a cover that borrows their name', () => {
    expect(first('Heat Waves Glass Animals', t('Heat Waves - Glass Animals', 'HomingVibe'), t('Heat Waves', 'Glass Animals'))).toBe('Glass Animals');
  });

  it('puts the song that was named ahead of others by the same person', () => {
    expect(first('Munbe Vaa A.R. Rahman', t('Happy Family Theme', 'A.R.Rahman'), t('Munbe Vaa', 'Naresh Iyer, Shreya Ghoshal'))).toBe('Naresh Iyer, Shreya Ghoshal');
  });

  it('still finds a song by its name alone', () => {
    expect(first('Vaseegara', t('Vaseegara Remix', 'Someone'), t('Vaseegara', 'Bombay Jayashri'))).toBe('Bombay Jayashri');
  });
});
