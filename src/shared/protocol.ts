import type { CustomRulesConfig } from './ballistics/customRules';
import type { ShellType } from './ballistics/types';
import type { MapId } from './maps';
import type {
  HitReport,
  KillFeedItem,
  PlayerInput,
  PlayerScoreRow,
  PvpMode,
  TankBlueprintId,
  TeamId,
  Vec2,
  WorldSnapshot,
} from './types';

export interface RoomSummary {
  code: string;
  name: string;
  mode: PvpMode;
  mapId: MapId;
  playerCount: number;
  maxPlayers: number;
  phase: 'lobby' | 'playing' | 'ended';
  friendlyFire: boolean;
  ffaRespawn: boolean;
  hasCustomRules: boolean;
}

export interface RoomMemberInfo {
  id: string;
  callsign: string;
  blueprintId: TankBlueprintId;
  team: TeamId;
  ready: boolean;
  connected: boolean;
  kills: number;
  deaths: number;
  damageDealt: number;
}

export interface RoomStatePayload {
  code: string;
  name: string;
  hostId: string;
  yourId: string;
  mode: PvpMode;
  mapId: MapId;
  maxPlayers: number;
  friendlyFire: boolean;
  ffaRespawn: boolean;
  isPublic: boolean;
  phase: 'lobby' | 'playing' | 'ended';
  players: RoomMemberInfo[];
  customRules: CustomRulesConfig | null;
  rematchVotes: {
    readyIds: string[];
    totalCount: number;
  };
  mapVotes: Partial<Record<MapId, number>>;
}

export interface ServerFireEvent {
  tankId: string;
  origin: Vec2;
  angle: number;
  shellType: ShellType;
  caliberMm: number;
}

export interface ServerHitEvent {
  shooterId: string;
  targetId: string;
  hitPoint: Vec2;
  report: HitReport;
  criticalText?: string;
}

export interface MatchEndPayload {
  winnerTeam: TeamId | null;
  winnerId: string | null;
  winnerName: string;
  reason: string;
  scoreboard: PlayerScoreRow[];
}

export type ClientMsg =
  | { type: 'list_rooms' }
  | {
      type: 'create_room';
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
  | {
      type: 'join_room';
      code: string;
      callsign: string;
      blueprintId: TankBlueprintId;
    }
  | { type: 'reconnect'; code: string; token: string }
  | {
      type: 'update_room';
      name?: string;
      mode?: PvpMode;
      mapId?: MapId;
      maxPlayers?: number;
      friendlyFire?: boolean;
      ffaRespawn?: boolean;
      isPublic?: boolean;
      customRules?: CustomRulesConfig | null;
    }
  | { type: 'select_tank'; blueprintId: TankBlueprintId }
  | { type: 'select_team'; team: TeamId }
  | { type: 'autobalance' }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'start_match' }
  | { type: 'input'; input: PlayerInput }
  | { type: 'vote_rematch'; mapId?: MapId }
  | { type: 'return_to_lobby' }
  | { type: 'leave' };

export type ServerMsg =
  | { type: 'room_list'; rooms: RoomSummary[] }
  | { type: 'room_joined'; room: RoomStatePayload; reconnectToken: string }
  | { type: 'room_state'; room: RoomStatePayload }
  | { type: 'match_started'; room: RoomStatePayload; snapshot: WorldSnapshot }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'fire_event'; payload: ServerFireEvent }
  | { type: 'hit_event'; payload: ServerHitEvent }
  | { type: 'splash_wave'; payload: { pos: Vec2; radius: number } }
  | { type: 'kill_event'; payload: KillFeedItem }
  | { type: 'match_ended'; payload: MatchEndPayload }
  | { type: 'error'; message: string };
