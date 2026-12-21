import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { AuthUser } from '@afterhours/shared';
import { avatarColorFor } from '@afterhours/shared';

const scryptAsync = promisify(scrypt);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function generateAuthToken(): string {
  return `ahu_${randomBytes(32).toString('base64url')}`;
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export async function makeUserRecord(email: string, displayName: string, password: string): Promise<{ user: AuthUser; passwordHash: string }> {
  const cleanName = displayName.trim().slice(0, 32) || 'Listener';
  return {
    user: {
      id: randomUUID(),
      email: email.trim().toLowerCase(),
      displayName: cleanName,
      avatarColor: avatarColorFor(cleanName),
      createdAtMs: Date.now(),
    },
    passwordHash: await hashPassword(password),
  };
}
