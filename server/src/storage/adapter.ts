import { createReadStream, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export interface StorageStat {
  size: number;
}

export interface StorageAdapter {
  putBuffer(key: string, data: Buffer, contentType?: string): Promise<void>;
  /** Store a file without holding all of it in memory. */
  putFile(key: string, path: string, contentType?: string): Promise<void>;
  stat(key: string): Promise<StorageStat | null>;
  createReadStream(key: string, range?: { start: number; end: number }): Readable | Promise<Readable>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

export function sanitizeStorageKey(key: string): string {
  const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Invalid storage key');
  }
  const segments = cleaned.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error('Storage key escapes root directory');
  }
  return cleaned;
}

/**
 * Local disk storage adapter with strict path-traversal protection.
 */
export class LocalDiskStorage implements StorageAdapter {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
    mkdirSync(this.root, { recursive: true });
  }

  private safePath(key: string): string {
    const cleaned = sanitizeStorageKey(key);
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

  async putFile(key: string, path: string): Promise<void> {
    const filePath = this.safePath(key);
    mkdirSync(dirname(filePath), { recursive: true });
    await copyFile(path, filePath);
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

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

export function resolveS3ConfigFromEnv(env: Record<string, string | undefined> = process.env): S3StorageConfig | null {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const endpoint =
    env.R2_ENDPOINT?.trim() ||
    env.S3_ENDPOINT?.trim() ||
    env.AWS_ENDPOINT_URL_S3?.trim() ||
    env.ENDPOINT?.trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');

  const bucket =
    env.R2_BUCKET?.trim() ||
    env.S3_BUCKET?.trim() ||
    env.AWS_S3_BUCKET_NAME?.trim() ||
    env.BUCKET_NAME?.trim() ||
    env.BUCKET?.trim() ||
    '';

  const accessKeyId =
    env.R2_ACCESS_KEY_ID?.trim() ||
    env.S3_ACCESS_KEY_ID?.trim() ||
    env.AWS_ACCESS_KEY_ID?.trim() ||
    env.ACCESS_KEY_ID?.trim() ||
    '';

  const secretAccessKey =
    env.R2_SECRET_ACCESS_KEY?.trim() ||
    env.S3_SECRET_ACCESS_KEY?.trim() ||
    env.AWS_SECRET_ACCESS_KEY?.trim() ||
    env.SECRET_ACCESS_KEY?.trim() ||
    '';

  const region = env.R2_REGION?.trim() || env.S3_REGION?.trim() || env.AWS_REGION?.trim() || 'auto';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return { endpoint, bucket, accessKeyId, secretAccessKey, region };
}

/**
 * S3-compatible object storage adapter for Cloudflare R2 (10 GB free, $0 egress)
 * and Railway Storage Buckets, with full HTTP Range streaming and deletion support.
 */
export class S3ObjectStorage implements StorageAdapter {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async putBuffer(key: string, data: Buffer, contentType?: string): Promise<void> {
    const safeKey = sanitizeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        Body: data,
        ContentLength: data.byteLength,
        ...(contentType ? { ContentType: contentType } : {}),
      }),
    );
  }

  async putFile(key: string, path: string, contentType?: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: sanitizeStorageKey(key),
        Body: createReadStream(path),
        ContentLength: statSync(path).size,
        ...(contentType ? { ContentType: contentType } : {}),
      }),
    );
  }

  async stat(key: string): Promise<StorageStat | null> {
    const safeKey = sanitizeStorageKey(key);
    try {
      const head = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
      if (typeof head.ContentLength !== 'number') return null;
      return { size: head.ContentLength };
    } catch (err) {
      const typed = err as { $metadata?: { httpStatusCode?: number }; name?: string };
      if (typed?.$metadata?.httpStatusCode === 404 || typed?.name === 'NotFound' || typed?.name === 'NoSuchKey') {
        return null;
      }
      throw err;
    }
  }

  async createReadStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const safeKey = sanitizeStorageKey(key);
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }),
    );
    if (!res.Body) {
      throw new Error(`Object "${safeKey}" returned empty stream`);
    }
    return res.Body as Readable;
  }

  async delete(key: string): Promise<void> {
    const safeKey = sanitizeStorageKey(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
    } catch {
      // Ignore missing objects.
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    const safePrefix = sanitizeStorageKey(prefix);
    const prefixWithSlash = safePrefix.endsWith('/') ? safePrefix : `${safePrefix}/`;
    let continuationToken: string | undefined;

    do {
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefixWithSlash,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }),
      );
      const objects = (listed.Contents ?? [])
        .map((item) => item.Key)
        .filter((k): k is string => Boolean(k))
        .map((Key) => ({ Key }));

      if (objects.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: objects, Quiet: true },
          }),
        );
      }

      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
  }
}

export function createStorageFromEnv(
  fallbackDir: string,
  env: Record<string, string | undefined> = process.env,
): { storage: StorageAdapter; kind: 'r2' | 'local' } {
  const s3Config = resolveS3ConfigFromEnv(env);
  if (s3Config) {
    return { storage: new S3ObjectStorage(s3Config), kind: 'r2' };
  }
  return { storage: new LocalDiskStorage(fallbackDir), kind: 'local' };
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
