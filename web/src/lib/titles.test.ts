import { describe, expect, it } from 'vitest';
import { langOf, splitTitle } from './titles';

describe('splitTitle', () => {
  it('moves the film under the song', () => {
    expect(splitTitle('Ik Vaari Aa (From "Raabta")')).toEqual({ title: 'Ik Vaari Aa', note: 'from Raabta' });
    expect(splitTitle('Hukum - Thalaivar Alappara - Tamil (From "Jailer")')).toEqual({
      title: 'Hukum - Thalaivar Alappara',
      note: 'from Jailer',
    });
  });

  it('moves guests out of the title and leaves other brackets alone', () => {
    expect(splitTitle('Say My Name (feat. Zyra)')).toEqual({ title: 'Say My Name', note: 'with Zyra' });
    expect(splitTitle('Higher Ground (Reprise)')).toEqual({ title: 'Higher Ground (Reprise)', note: null });
    expect(splitTitle('From')).toEqual({ title: 'From', note: null });
  });
});

it('knows Tamil from English', () => {
  expect(langOf('முன்பே வா')).toBe('ta');
  expect(langOf('Munbe Vaa')).toBeUndefined();
});
