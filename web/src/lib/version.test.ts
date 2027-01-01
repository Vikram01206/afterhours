import { describe, expect, it, vi } from 'vitest';

vi.mock('../state/useRoomStore', () => ({ useRoomStore: { getState: () => ({}) } }));
const { versionOf } = await import('./version');

const page = (js: string, css = 'index-C1.css') =>
  `<head><link rel="icon" href="data:x"><link href="https://fonts.googleapis.com/css2?x" rel="stylesheet">
   <script type="module" crossorigin src="/assets/${js}"></script><link rel="stylesheet" crossorigin href="/assets/${css}"></head>`;

describe('which version a page is', () => {
  it('changes with the script or the styles, and with nothing else', () => {
    expect(versionOf(page('index-A.js'))).toBe(versionOf(`<!-- later -->${page('index-A.js')}`));
    expect(versionOf(page('index-A.js'))).not.toBe(versionOf(page('index-B.js')));
    expect(versionOf(page('index-A.js'))).not.toBe(versionOf(page('index-A.js', 'index-C2.css')));
  });

  it('knows when a page is not ours', () => {
    expect(versionOf('<h1>502 Bad Gateway</h1>')).toBeNull();
  });
});
