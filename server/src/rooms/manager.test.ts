import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SYNC_CONSTANTS, type RoomPlayback, type UnifiedTrack, type WsServerFrame } from '@afterhours/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { SqliteRoomStore } from '../db/store.js';
import type { ProviderRegistry } from '../providers/registry.js';
import type { RecoEngine } from '../reco/engine.js';
import type { StorageAdapter } from '../storage/adapter.js';
import { RoomManager } from './manager.js';

const song = (n: string, durationSec = 100): UnifiedTrack => ({
  id: `yt:${n}`,
  source: 'youtube',
  sourceTrackId: n,
  title: `Song ${n}`,
  artist: `Singer ${n}`,
  durationSec,
  artworkUrl: null,
  formatLabel: 'YouTube',
});

class FakeSocket extends EventEmitter {
  readyState = 1;
  OPEN = 1;
  last: RoomPlayback | null = null;
  send(raw: string): void {
    const frame = JSON.parse(raw) as WsServerFrame;
    if (frame.type === 'state') this.last = frame.playback;
  }
  close(): void {}
  say(frame: unknown): void {
    this.emit('message', JSON.stringify(frame));
  }
}

describe('changing songs', () => {
  let rooms: RoomManager;
  const people: FakeSocket[] = [];

  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    people.length = 0;
    const store = new SqliteRoomStore(join(mkdtempSync(join(tmpdir(), 'afterhours-')), 'test.sqlite'));
    rooms = new RoomManager(store, {} as StorageAdapter, { canPlayHere: async () => true } as unknown as ProviderRegistry, { pick: async () => [] } as unknown as RecoEngine);
    const first = await rooms.createRoom({ displayName: 'V', openAccess: true });
    const second = await rooms.joinRoom(first.code, 'Meera');
    for (const { token } of [first, second]) {
      const socket = new FakeSocket();
      const { room, session } = rooms.authenticateToken(first.code, token)!;
      rooms.attachSocket(room, session, socket as unknown as WebSocket);
      people.push(socket);
    }
    people[0]!.say({ type: 'control', action: 'setCrossfade', seconds: 0 });
    people[0]!.say({ type: 'control', action: 'queueAdd', tracks: [song('a'), song('b'), song('c')] });
  });

  afterEach(() => {
    rooms.dispose();
    vi.useRealTimers();
  });

  const lead = () => people[0]!.last!.anchorMs - people[0]!.last!.updatedAtMs;
  const ready = (who: FakeSocket, preparedTrackId: string) => who.say({ type: 'report', positionMs: 0, isPlaying: true, preparedTrackId });

  it('waits for players to load a song nobody has yet', () => {
    expect(people[0]!.last!.track!.id).toBe('yt:a');
    expect(lead()).toBe(SYNC_CONSTANTS.SWITCH_LEAD_MS);
  });

  it('starts at once only when everybody has the song', () => {
    ready(people[0]!, 'yt:b');
    people[0]!.say({ type: 'control', action: 'next' });
    expect(people[0]!.last!.track!.id).toBe('yt:b');
    expect(lead()).toBe(SYNC_CONSTANTS.SWITCH_LEAD_MS);
    ready(people[0]!, 'yt:c');
    ready(people[1]!, 'yt:c');
    people[0]!.say({ type: 'control', action: 'next' });
    expect(people[1]!.last!.track!.id).toBe('yt:c');
    expect(lead()).toBe(SYNC_CONSTANTS.SWITCH_READY_LEAD_MS);
  });

  it('does not wait for someone who has left', () => {
    ready(people[0]!, 'yt:b');
    people[1]!.emit('close');
    people[0]!.say({ type: 'control', action: 'next' });
    expect(lead()).toBe(SYNC_CONSTANTS.SWITCH_READY_LEAD_MS);
  });

  it('lines the next song up with the end of this one', () => {
    const endsAt = people[0]!.last!.anchorMs + 100_000;
    vi.advanceTimersByTime(endsAt - Date.now() - 200);
    expect(people[0]!.last!.track!.id).toBe('yt:b');
    expect(people[0]!.last!.anchorMs).toBe(endsAt + SYNC_CONSTANTS.SONG_GAP_MS);
  });

  it('overlaps the two when the room blends songs', () => {
    people[0]!.say({ type: 'control', action: 'setCrossfade', seconds: 6 });
    people[0]!.say({ type: 'control', action: 'seek', positionMs: 50_000 });
    const endsAt = people[0]!.last!.anchorMs + 50_000;
    vi.advanceTimersByTime(endsAt - Date.now() - 1000);
    expect(people[0]!.last!.track!.id).toBe('yt:b');
    expect(people[0]!.last!.anchorMs).toBe(endsAt - 6000);
  });

  it('plays the last song to its very end', () => {
    people[0]!.say({ type: 'control', action: 'next' });
    people[0]!.say({ type: 'control', action: 'next' });
    const endsAt = people[0]!.last!.anchorMs + 100_000;
    vi.advanceTimersByTime(endsAt - Date.now());
    expect(people[0]!.last!.isPlaying).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(people[0]!.last!.isPlaying).toBe(false);
  });
});

describe('a host who drops out', () => {
  const setup = async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const store = new SqliteRoomStore(join(mkdtempSync(join(tmpdir(), 'afterhours-')), 'test.sqlite'));
    const rooms = new RoomManager(store, {} as StorageAdapter, {} as unknown as ProviderRegistry, { pick: async () => [] } as unknown as RecoEngine);
    const host = await rooms.createRoom({ displayName: 'V', openAccess: true });
    const friend = await rooms.joinRoom(host.code, 'Meera');
    const enter = (token: string) => {
      const { room, session } = rooms.authenticateToken(host.code, token)!;
      const socket = new FakeSocket();
      rooms.attachSocket(room, session, socket as unknown as WebSocket);
      return { socket, session };
    };
    const a = enter(host.token);
    const b = enter(friend.token);
    vi.advanceTimersByTime(60_000);
    return { rooms, a, b, back: () => enter(host.token) };
  };
  afterEach(() => void vi.useRealTimers());

  it('is still the host after a refresh', async () => {
    const { rooms, a, b, back } = await setup();
    a.socket.emit('close');
    vi.advanceTimersByTime(3000);
    expect(b.session.member.isHost).toBe(false);
    const again = back();
    vi.advanceTimersByTime(60_000);
    expect(again.session.member.isHost).toBe(true);
    expect(b.session.member.isHost).toBe(false);
    rooms.dispose();
  });

  it('hands over when they do not come back', async () => {
    const { rooms, a, b } = await setup();
    a.socket.emit('close');
    vi.advanceTimersByTime(21_000);
    expect(b.session.member.isHost).toBe(true);
    expect(a.session.member.isHost).toBe(false);
    rooms.dispose();
  });
});

describe('songs that only play on YouTube itself', () => {
  const copy = { ...song('copy'), title: 'Song a' };
  const setup = async (anotherCopy: () => Promise<UnifiedTrack | null>) => {
    const store = new SqliteRoomStore(join(mkdtempSync(join(tmpdir(), 'afterhours-')), 'test.sqlite'));
    const providers = { canPlayHere: async (t: UnifiedTrack) => t.id !== 'yt:a', anotherCopy } as unknown as ProviderRegistry;
    const rooms = new RoomManager(store, {} as StorageAdapter, providers, { pick: async () => [] } as unknown as RecoEngine);
    const { code, token } = await rooms.createRoom({ displayName: 'V', openAccess: true });
    const { room, session } = rooms.authenticateToken(code, token)!;
    const socket = new FakeSocket();
    rooms.attachSocket(room, session, socket as unknown as WebSocket);
    return { rooms, socket };
  };

  it('puts another copy on for everyone', async () => {
    const { rooms, socket } = await setup(async () => copy);
    socket.say({ type: 'control', action: 'queueAdd', tracks: [song('a'), song('b')] });
    await vi.waitFor(() => expect(socket.last!.track!.id).toBe('yt:copy'));
    expect(socket.last!.isPlaying).toBe(true);
    rooms.dispose();
  });

  it('skips it when there is no other copy, but only once a player says so', async () => {
    const { rooms, socket } = await setup(async () => null);
    socket.say({ type: 'control', action: 'queueAdd', tracks: [song('a'), song('b')] });
    await new Promise((r) => setTimeout(r, 30));
    expect(socket.last!.track!.id).toBe('yt:a');
    socket.say({ type: 'track.broken', trackId: 'yt:a' });
    await vi.waitFor(() => expect(socket.last!.track!.id).toBe('yt:b'));
    rooms.dispose();
  });
});
