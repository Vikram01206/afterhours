import { EventEmitter } from 'node:events';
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
    const store = new SqliteRoomStore(':memory:');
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

describe('leaving and coming back', () => {
  const setup = async (password?: string) => {
    const store = new SqliteRoomStore(':memory:');
    const rooms = new RoomManager(store, {} as StorageAdapter, {} as unknown as ProviderRegistry, { pick: async () => [] } as unknown as RecoEngine);
    const host = await rooms.createRoom({ displayName: 'V', openAccess: !password, password });
    const enter = (token: string) => {
      const auth = rooms.authenticateToken(host.code, token);
      if (!auth) return null;
      const socket = new FakeSocket();
      rooms.attachSocket(auth.room, auth.session, socket as unknown as WebSocket);
      return { socket, member: auth.session.member };
    };
    const leave = (p: { socket: FakeSocket }) => p.socket.emit('close', 1000, Buffer.from('leave'));
    const inside = () => rooms.getRoomSummary(host.code)!.members.map((m) => `${m.displayName}${m.isHost ? ' (host)' : ''}`);
    return { rooms, host, enter, leave, inside };
  };

  it('gives one person one seat, however often they come and go', async () => {
    const { rooms, host, enter, leave, inside } = await setup();
    const first = enter(host.token)!;
    for (let i = 0; i < 4; i++) {
      leave(i === 0 ? first : enter(host.token)!);
      const again = await rooms.joinRoom(host.code, 'V', { seat: host.token });
      expect(again.you.memberId).toBe(host.you.memberId);
      expect(again.token).toBe(host.token);
    }
    enter(host.token);
    expect(inside()).toEqual(['V (host)']);
    rooms.dispose();
  });

  it('can come back under another name', async () => {
    const { rooms, host, enter, inside } = await setup();
    await rooms.joinRoom(host.code, 'Vik', { seat: host.token });
    enter(host.token);
    expect(inside()).toEqual(['Vik (host)']);
    rooms.dispose();
  });

  it('hands the room over at once, and back when whoever started it returns', async () => {
    const { rooms, host, enter, leave, inside } = await setup();
    const v = enter(host.token)!;
    enter((await rooms.joinRoom(host.code, 'Meera')).token);
    leave(v);
    expect(inside()).toEqual(['Meera (host)']);
    enter(host.token);
    expect(inside().sort()).toEqual(['Meera', 'V (host)']);
    rooms.dispose();
  });

  it('does not count a stranger with a made-up seat', async () => {
    const { rooms, host, enter, inside } = await setup();
    enter(host.token);
    const other = await rooms.joinRoom(host.code, 'V', { seat: 'x'.repeat(32) });
    expect(other.you.memberId).not.toBe(host.you.memberId);
    enter(other.token);
    expect(inside()).toEqual(['V (host)', 'V']);
    rooms.dispose();
  });

  it('asks everyone who is away for a new password', async () => {
    const { rooms, host, enter, leave } = await setup('first one');
    enter(host.token);
    const away = await rooms.joinRoom(host.code, 'Meera', { password: 'first one' });
    const here = await rooms.joinRoom(host.code, 'Arun', { password: 'first one' });
    leave(enter(away.token)!);
    enter(here.token);
    await rooms.joinRoom(host.code, 'Meera', { seat: away.token });
    await rooms.updateRoom(host.code, { password: 'second one' }, { roomToken: host.token });
    expect(rooms.authenticateToken(host.code, away.token)).toBeNull();
    await expect(rooms.joinRoom(host.code, 'Meera', { seat: away.token })).rejects.toThrow(/password/);
    expect(rooms.authenticateToken(host.code, here.token)).not.toBeNull();
    expect(rooms.authenticateToken(host.code, host.token)).not.toBeNull();
    rooms.dispose();
  });
});

describe('who may change what', () => {
  const setup = async () => {
    const store = new SqliteRoomStore(':memory:');
    const rooms = new RoomManager(store, { deletePrefix: async () => {} } as unknown as StorageAdapter, {} as unknown as ProviderRegistry, { pick: async () => [] } as unknown as RecoEngine);
    const host = await rooms.createRoom({ displayName: 'V', openAccess: true });
    const mate = await rooms.joinRoom(host.code, 'Meera');
    const enter = (token: string) => {
      const auth = rooms.authenticateToken(host.code, token)!;
      const socket = new FakeSocket();
      rooms.attachSocket(auth.room, auth.session, socket as unknown as WebSocket);
      return socket;
    };
    const v = enter(host.token);
    const meera = enter(mate.token);
    return { store, rooms, host, mate, v, meera };
  };

  it('lets a stand-in host look after the music, not the keys or the room', async () => {
    const { rooms, host, mate, v } = await setup();
    v.emit('close', 1000, Buffer.from('leave'));
    const standIn = { roomToken: mate.token };
    await expect(rooms.updateRoom(host.code, { crossfadeSec: 4 }, standIn)).resolves.toBeTruthy();
    await expect(rooms.updateRoom(host.code, { password: 'taken over' }, standIn)).rejects.toMatchObject({ statusCode: 403 });
    await expect(rooms.updateRoom(host.code, { isPublic: false }, standIn)).rejects.toMatchObject({ statusCode: 403 });
    await expect(rooms.deleteRoom(host.code, standIn)).rejects.toMatchObject({ statusCode: 403 });
    await rooms.deleteRoom(host.code, { roomToken: host.token });
    expect(rooms.getRoomSummary(host.code)).toBeNull();
    rooms.dispose();
  });

  it('keeps word timings only for the song that is playing', async () => {
    const { store, rooms, meera } = await setup();
    const line = (trackId: string) => meera.say({ type: 'lyric.line', trackId, sourceId: 'lrc:1', anchors: [{ songMs: 1000, lyricMs: 2000 }] });
    line('yt:another');
    expect(store.getLyricAnchors('yt:another', 'lrc:1')).toEqual([]);
    meera.say({ type: 'control', action: 'setTrack', track: song('a') });
    line('yt:a');
    expect(store.getLyricAnchors('yt:a', 'lrc:1')).toEqual([{ songMs: 1000, lyricMs: 2000 }]);
    rooms.dispose();
  });
});

describe('a host who drops out', () => {
  const setup = async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const store = new SqliteRoomStore(':memory:');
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
    const store = new SqliteRoomStore(':memory:');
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
