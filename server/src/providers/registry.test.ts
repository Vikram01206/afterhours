import { describe, expect, it } from 'vitest';
import type { UnifiedTrack } from '@afterhours/shared';
import { rankSearch } from './registry.js';

const t = (source: UnifiedTrack['source'], title: string, durationSec: number, losslessLabel: string | null = null, artist = 'Boogie Belgique'): UnifiedTrack => ({
  id: `${source}:${title}`, source, sourceTrackId: title, title, artist, durationSec, artworkUrl: null, formatLabel: '', losslessLabel,
});

describe('rankSearch', () => {
  const youtube = [t('youtube', 'Forever and Ever', 351), t('youtube', 'Volta', 280)];
  const archive = [t('archive', 'Forever & Ever', 350, 'FLAC'), t('archive', 'Volta', 999, 'FLAC')];

  it('shows each song once, from the favourite source', () => {
    const out = rankSearch('boogie belgique', [youtube, archive]);
    expect(out.map((x) => x.id)).toEqual(['youtube:Forever and Ever', 'youtube:Volta']);
  });

  it('swaps in the lossless copy, but never a different recording', () => {
    const out = rankSearch('boogie belgique', [youtube, archive], true);
    expect(out.map((x) => x.id)).toEqual(['archive:Forever & Ever', 'youtube:Volta']);
  });

  it('puts hour-long mixes below real songs', () => {
    const out = rankSearch('tycho', [[t('youtube', 'Tycho Full Album Mix', 3600, null, 'Tycho'), t('youtube', 'Glider', 290, null, 'Tycho')]]);
    expect(out[0]!.title).toBe('Glider');
  });
});
