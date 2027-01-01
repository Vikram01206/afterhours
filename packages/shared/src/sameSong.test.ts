import { describe, expect, it } from 'vitest';
import { copiesOf } from './sameSong.js';
import type { UnifiedTrack } from './types.js';

const t = (title: string, artist: string, durationSec: number | null, id = title): UnifiedTrack => ({
  id, source: 'youtube', sourceTrackId: id, title, artist, durationSec, artworkUrl: null, formatLabel: '',
});
const titles = (wanted: UnifiedTrack, ...found: UnifiedTrack[]) => copiesOf(wanted, found).map((x) => x.title);

describe('another copy of the same song', () => {
  const soda = t('Soda Pop (Funny Indian Remix)', 'Vindaloo Singh', 77, 'song');

  it("finds the artist's own upload of a song that is blocked here", () => {
    expect(
      titles(
        soda,
        t('Candy Shop (Funny Indian Remix)', 'Vindaloo Singh', 78),
        t('SODA POP | Indian Remix | Vindaloo Singh', 'Vindaloo Singh', 72),
        t('Soda Pop | Funny Indian Remix | Vindaloo Singh', 'Vindaloo Singh', 77),
      ),
    ).toEqual(['Soda Pop | Funny Indian Remix | Vindaloo Singh', 'SODA POP | Indian Remix | Vindaloo Singh']);
    expect(titles(t('Pink Blush (Indian Version)', 'Vindaloo Singh', 85), t('Pink Blush ( Indian Version ) - Vindaloo Singh', 'Vindaloo Singh', 85))).toHaveLength(1);
    expect(titles(t('God Bless the USA (Funny Indian Version)', 'Vindaloo Singh', 149), t('GOD BLESS THE USA l Funny Indian Version by Vindaloo Singh', 'Vindaloo Singh', 149))).toHaveLength(1);
  });

  it('never takes a different song, length or artist', () => {
    expect(titles(soda, t('Soda Pop', 'Saja Boys', 151), t('Soda Pop', 'Someone Else', 90))).toEqual([]);
    expect(titles(t('Stay', 'Rihanna', 240), t('Stay', 'The Kid LAROI', 240))).toEqual([]);
    expect(titles(soda, soda)).toEqual([]);
  });

  it('does not take the dubbed film for the original', () => {
    const wanted = { ...t('Maya Machindra', 'A.R. Rahman, Swarnalatha', 335, 'a'), album: 'Indian (Original Motion Picture Soundtrack)' };
    const hindi = { ...t('Maya Machindra', 'S. P. Balasubrahmanyam, Swarnalatha', 337, 'b'), album: 'Hindustani (Original Motion Picture Soundtrack)' };
    const tamil = { ...t('Maya Machindra', 'Unknown Artist', 336, 'c'), album: 'Indian' };
    expect(copiesOf(wanted, [hindi, tamil]).map((x) => x.id)).toEqual(['c']);
  });

  it('puts the plain recording ahead of live and slowed ones', () => {
    const wanted = t('Kannaana Kanney', 'Sid Sriram', 270, 'x');
    expect(titles(wanted, t('Kannaana Kanney (Slowed)', 'Sid Sriram', 275), t('Viswasam - Kannaana Kanney Lyric | Sid Sriram', 'Sony Music South', 268))[0]).toContain('Lyric');
  });
});
