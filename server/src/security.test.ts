import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPublic, visitorAddress } from './security.js';

describe('visitorAddress', () => {
  it('ignores headers from someone connected directly', () => {
    expect(visitorAddress('203.0.113.9', { 'x-forwarded-for': '1.1.1.1' }, false)).toBe('203.0.113.9');
  });

  it('takes the address the proxy added, not the one the caller made up', () => {
    expect(visitorAddress('10.0.0.4', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }, false)).toBe('198.51.100.7');
    expect(visitorAddress('::ffff:127.0.0.1', { 'cf-connecting-ip': '198.51.100.8' }, false)).toBe('198.51.100.8');
  });

  it('uses the header Railway sets', () => {
    const headers = { 'x-real-ip': '198.51.100.9', 'cf-connecting-ip': '6.6.6.6', 'x-forwarded-for': '6.6.6.6' };
    expect(visitorAddress('100.64.0.3', headers, true)).toBe('198.51.100.9');
  });
});

describe('fetchPublic', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not follow a public address into a private one', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: URL) => {
      asked.push(url.toString());
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
    });
    await expect(fetchPublic(new URL('https://93.184.215.14/song.mp3'), {})).rejects.toThrow();
    expect(asked).toEqual(['https://93.184.215.14/song.mp3']);
  });

  it('follows one public address to another, but not for ever', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => (++n < 3 ? new Response(null, { status: 302, headers: { location: 'https://93.184.215.14/next' } }) : new Response('ok')));
    expect(await (await fetchPublic(new URL('https://93.184.215.14/a'), {})).text()).toBe('ok');
    vi.stubGlobal('fetch', async () => new Response(null, { status: 302, headers: { location: 'https://93.184.215.14/loop' } }));
    await expect(fetchPublic(new URL('https://93.184.215.14/a'), {})).rejects.toThrow();
  });
});
