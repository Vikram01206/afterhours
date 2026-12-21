import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalDiskStorage, parseHttpRange } from './adapter.js';

describe('parseHttpRange', () => {
  it('parses standard, open-ended, and suffix ranges', () => {
    expect(parseHttpRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseHttpRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseHttpRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseHttpRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
  });

  it('rejects out-of-bounds and malformed ranges', () => {
    expect(parseHttpRange('bytes=1000-1200', 1000)).toBe('invalid');
    expect(parseHttpRange('bytes=500-200', 1000)).toBe('invalid');
    expect(parseHttpRange('items=0-10', 1000)).toBe('invalid');
    expect(parseHttpRange(undefined, 1000)).toBeNull();
  });
});

describe('LocalDiskStorage', () => {
  it('blocks path traversal attempts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'afterhours-storage-'));
    try {
      const storage = new LocalDiskStorage(dir);
      await expect(storage.putBuffer('../escape.txt', Buffer.from('nope'))).rejects.toThrow(/escapes/);
      await storage.putBuffer('uploads/AFT-100/test.mp3', Buffer.from('hello'));
      expect(await storage.stat('uploads/AFT-100/test.mp3')).toEqual({ size: 5 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
