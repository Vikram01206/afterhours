import { describe, expect, it } from 'vitest';
import { visitorAddress } from './security.js';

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
