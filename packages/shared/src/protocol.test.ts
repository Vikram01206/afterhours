import { describe, expect, it } from 'vitest';
import { cleanRoomCode, formatRoomCode } from './protocol.js';

describe('room codes', () => {
  it('reads six digits however they are typed', () => {
    for (const typed of ['482913', '482 913', '482-913', ' 482  913 ']) expect(cleanRoomCode(typed)).toBe('482913');
  });

  it('still opens rooms made with the older codes', () => {
    expect(cleanRoomCode('mid-c9ca04')).toBe('MID-C9CA04');
    expect(formatRoomCode('MID-C9CA04')).toBe('MID-C9CA04');
  });

  it('splits six digits so they are easy to say', () => {
    expect(formatRoomCode('048213')).toBe('048 213');
  });
});
