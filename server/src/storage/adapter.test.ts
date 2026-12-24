import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LocalDiskStorage,
  S3ObjectStorage,
  createStorageFromEnv,
  parseHttpRange,
  resolveS3ConfigFromEnv,
  sanitizeStorageKey,
} from './adapter.js';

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

describe('LocalDiskStorage & R2 config resolution', () => {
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

  it('sanitizes object keys and resolves Cloudflare R2 env config', () => {
    expect(sanitizeStorageKey('/uploads/AFT-100/song.mp3')).toBe('uploads/AFT-100/song.mp3');
    expect(() => sanitizeStorageKey('uploads/../secret')).toThrow(/escapes/);

    const dir = mkdtempSync(join(tmpdir(), 'afterhours-fallback-'));
    try {
      const local = createStorageFromEnv(dir, {});
      expect(local.kind).toBe('local');
      expect(local.storage).toBeInstanceOf(LocalDiskStorage);

      const r2Cfg = resolveS3ConfigFromEnv({
        R2_ACCOUNT_ID: 'acc123',
        R2_BUCKET: 'afterhours-audio',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
      });
      expect(r2Cfg).toEqual({
        endpoint: 'https://acc123.r2.cloudflarestorage.com',
        bucket: 'afterhours-audio',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        region: 'auto',
      });

      const r2 = createStorageFromEnv(dir, {
        R2_ACCOUNT_ID: 'acc123',
        R2_BUCKET: 'afterhours-audio',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
      });
      expect(r2.kind).toBe('r2');
      expect(r2.storage).toBeInstanceOf(S3ObjectStorage);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
