import type { RoomSummary, ServerMsg } from '../../src/shared/protocol';
import { GameRoom, SERVER_FIXED_DT, type CreateRoomOptions } from './room';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const STALE_ROOM_MS = 30 * 60_000;

export class RoomManager {
  public rooms = new Map<string, GameRoom>();

  public generateCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Failed to generate unique room code');
  }

  public createRoom(opts: Omit<CreateRoomOptions, 'code'>): GameRoom {
    const code = this.generateCode();
    const room = new GameRoom({ ...opts, code });
    this.rooms.set(code, room);
    return room;
  }

  public getRoom(code: string): GameRoom | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  public listPublicRooms(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.isPublic && room.players.size > 0) {
        out.push(room.getSummary());
      }
    }
    return out;
  }

  public stepAll(dt = SERVER_FIXED_DT): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      room.pruneDisconnected(now);
      if (room.players.size === 0 || now - room.lastActivityMs > STALE_ROOM_MS) {
        this.rooms.delete(code);
        continue;
      }
      if (room.phase === 'playing') {
        room.step(dt);
      }
    }
  }

  public broadcastRoomListTo(send: (msg: ServerMsg) => void): void {
    send({ type: 'room_list', rooms: this.listPublicRooms() });
  }
}
