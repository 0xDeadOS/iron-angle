import type { TankBlueprintId } from '../game/types';
import type { ClientMsg, NetFirePayload, NetHitPayload, NetTankState, ServerMsg } from './protocol';

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private onMessage: (msg: ServerMsg) => void;
  private onStatus: (status: 'disconnected' | 'connecting' | 'connected') => void;
  public roomCode: string | null = null;
  public side: 0 | 1 | null = null;

  constructor(
    onMessage: (msg: ServerMsg) => void,
    onStatus: (status: 'disconnected' | 'connecting' | 'connected') => void
  ) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  private getWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    this.disconnect();
    this.onStatus('connecting');

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        this.onStatus('connected');
        resolve();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as ServerMsg;
          if (msg.type === 'room_created') {
            this.roomCode = msg.code;
            this.side = msg.side;
          } else if (msg.type === 'room_joined') {
            this.roomCode = msg.code;
            this.side = msg.side;
          } else if (msg.type === 'peer_left') {
            // stay in room waiting
          }
          this.onMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        reject(new Error('Не удалось подключиться к серверу (запустите npm run server)'));
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.roomCode = null;
          this.side = null;
          this.onStatus('disconnected');
        }
      };
    });
  }

  public send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public async createRoom(blueprintId: TankBlueprintId): Promise<void> {
    await this.connect();
    this.send({ type: 'create_room', blueprintId });
  }

  public async joinRoom(code: string, blueprintId: TankBlueprintId): Promise<void> {
    await this.connect();
    this.send({ type: 'join_room', code: code.trim().toUpperCase(), blueprintId });
  }

  public sendState(state: NetTankState): void {
    this.send({ type: 'state', state });
  }

  public sendFire(payload: NetFirePayload): void {
    this.send({ type: 'fire', payload });
  }

  public sendHit(payload: NetHitPayload): void {
    this.send({ type: 'hit', payload });
  }

  public sendRematch(): void {
    this.send({ type: 'rematch' });
  }

  public leave(): void {
    this.send({ type: 'leave' });
    this.roomCode = null;
    this.side = null;
  }

  public disconnect(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.roomCode = null;
    this.side = null;
  }
}
