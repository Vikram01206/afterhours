import { createReadStream, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { Readable } from 'node:stream';

export interface StorageStat {
  size: number;
}

export interface StorageAdapter {
  putBuffer(key: string, data: Buffer): Promise<void>;
  stat(key: string): Promise<StorageStat | null>;
  createReadStream(key: string, range?: { start: number; end: number }): Readable;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

/**
 * Local disk storage adapter with strict path-traversal protection.
 * Swappable with S3 / Cloudflare R2 via the StorageAdapter interface.
 */
export class LocalDiskStorage implements StorageAdapter {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
    mkdirSync(this.root, { recursive: true });
  }

  private safePath(key: string): string {
    const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('\0')) {
      throw new Error('Invalid storage key');
    }
    const target = resolve(this.root, cleaned);
    const rel = relative(this.root, target);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error('Storage key escapes root directory');
    }
    return target;
  }

  async putBuffer(key: string, data: Buffer): Promise<void> {
    const filePath = this.safePath(key);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, data);
  }

  async stat(key: string): Promise<StorageStat | null> {
    try {
      const s = statSync(this.safePath(key));
      return s.isFile() ? { size: s.size } : null;
    } catch {
      return null;
    }
  }

  createReadStream(key: string, range?: { start: number; end: number }): Readable {
    const filePath = this.safePath(key);
    if (range) {
      return createReadStream(filePath, { start: range.start, end: range.end });
    }
    return createReadStream(filePath);
  }

  async delete(key: string): Promise<void> {
    try {
      rmSync(this.safePath(key), { force: true });
    } catch {
      // Ignore missing files.
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    try {
      rmSync(this.safePath(prefix), { recursive: true, force: true });
    } catch {
      // Ignore missing directories.
    }
  }
}

export function parseHttpRange(header: string | undefined, totalSize: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) return 'invalid';

  if (!startRaw && endRaw) {
    const suffixLen = Number(endRaw);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0 || totalSize <= 0) return 'invalid';
    return { start: Math.max(0, totalSize - suffixLen), end: totalSize - 1 };
  }

  const start = Number(startRaw);
  const end = endRaw ? Number(endRaw) : totalSize - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return 'invalid';
  if (start < 0 || start >= totalSize || end < start) return 'invalid';
  return { start, end: Math.min(end, totalSize - 1) };
}
