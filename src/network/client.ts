import type { CustomRulesConfig } from '../shared/ballistics/customRules';
import type { MapId } from '../shared/maps';
import type { ClientMsg, ServerMsg } from '../shared/protocol';
import type { PlayerInput, PvpMode, TankBlueprintId, TeamId } from '../shared/types';

const STORAGE_KEY = 'iron_angle_reconnect';

export interface CreateRoomParams {
  callsign: string;
  blueprintId: TankBlueprintId;
  name?: string;
  mode?: PvpMode;
  mapId?: MapId;
  maxPlayers?: number;
  friendlyFire?: boolean;
  ffaRespawn?: boolean;
  isPublic?: boolean;
  customRules?: CustomRulesConfig | null;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private onMessage: (msg: ServerMsg) => void;
  private onStatus: (status: 'disconnected' | 'connecting' | 'connected') => void;
  public roomCode: string | null = null;
  public playerId: string | null = null;
  public reconnectToken: string | null = null;
  private manualDisconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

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

  private saveReconnectSession(): void {
    if (typeof sessionStorage === 'undefined') return;
    if (this.roomCode && this.reconnectToken) {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ code: this.roomCode, token: this.reconnectToken })
      );
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }

  public getSavedSession(): { code: string; token: string } | null {
    if (typeof sessionStorage === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { code?: string; token?: string };
      if (parsed.code && parsed.token) return { code: parsed.code, token: parsed.token };
    } catch {
      // ignore
    }
    return null;
  }

  public clearSavedSession(): void {
    this.reconnectToken = null;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.manualDisconnect = false;
    this.closeSocketOnly();
    this.onStatus('connecting');

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;
      let settled = false;

      ws.onopen = () => {
        settled = true;
        this.onStatus('connected');
        resolve();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as ServerMsg;
          if (msg.type === 'room_joined') {
            this.roomCode = msg.room.code;
            this.playerId = msg.room.yourId;
            this.reconnectToken = msg.reconnectToken;
            this.saveReconnectSession();
          } else if (msg.type === 'room_state') {
            this.roomCode = msg.room.code;
            this.playerId = msg.room.yourId;
          }
          this.onMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Не удалось подключиться к серверу (запустите npm run server)'));
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.onStatus('disconnected');
          if (!this.manualDisconnect && this.roomCode && this.reconnectToken) {
            const code = this.roomCode;
            const token = this.reconnectToken;
            this.reconnectTimer = setTimeout(() => {
              void this.reconnect(code, token).catch(() => {});
            }, 1200);
          }
        }
      };
    });
  }

  private closeSocketOnly(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  public send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public async listRooms(): Promise<void> {
    await this.connect();
    this.send({ type: 'list_rooms' });
  }

  public async createRoom(params: CreateRoomParams): Promise<void> {
    await this.connect();
    this.send({ type: 'create_room', ...params });
  }

  public async joinRoom(
    code: string,
    callsign: string,
    blueprintId: TankBlueprintId
  ): Promise<void> {
    await this.connect();
    this.send({
      type: 'join_room',
      code: code.trim().toUpperCase(),
      callsign,
      blueprintId,
    });
  }

  public async reconnect(code: string, token: string): Promise<void> {
    await this.connect();
    this.send({ type: 'reconnect', code: code.trim().toUpperCase(), token });
  }

  public updateRoom(patch: Omit<Extract<ClientMsg, { type: 'update_room' }>, 'type'>): void {
    this.send({ type: 'update_room', ...patch });
  }

  public selectTank(blueprintId: TankBlueprintId): void {
    this.send({ type: 'select_tank', blueprintId });
  }

  public selectTeam(team: TeamId): void {
    this.send({ type: 'select_team', team });
  }

  public autobalance(): void {
    this.send({ type: 'autobalance' });
  }

  public setReady(ready: boolean): void {
    this.send({ type: 'set_ready', ready });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public sendInput(input: PlayerInput): void {
    this.send({ type: 'input', input });
  }

  public voteRematch(mapId?: MapId): void {
    this.send({ type: 'vote_rematch', mapId });
  }

  public returnToLobby(): void {
    this.send({ type: 'return_to_lobby' });
  }

  public leave(): void {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.send({ type: 'leave' });
    this.roomCode = null;
    this.playerId = null;
    this.clearSavedSession();
  }

  public disconnect(): void {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeSocketOnly();
    this.roomCode = null;
    this.playerId = null;
    this.clearSavedSession();
  }
}
