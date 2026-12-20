import type { ArmorZone, PenetrationResult, ShellType } from '../ballistics/types';
import type { TankBlueprintId, Vec2 } from '../game/types';

export interface NetTankState {
  x: number;
  y: number;
  hullAngle: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  selectedShell: ShellType;
  blueprintId: TankBlueprintId;
  eraFront: number;
  maxEraFront: number;
  alive: boolean;
}

export interface NetFirePayload {
  shellType: ShellType;
  origin: Vec2;
  dir: Vec2;
  penBonusMm: number;
  damageScale: number;
}

export interface NetHitPayload {
  zone: ArmorZone;
  hitPoint: Vec2;
  distanceMeters: number;
  shellShortRu: string;
  shellNameRu: string;
  result: PenetrationResult;
}

export type ClientMsg =
  | { type: 'create_room'; blueprintId: TankBlueprintId }
  | { type: 'join_room'; code: string; blueprintId: TankBlueprintId }
  | { type: 'state'; state: NetTankState }
  | { type: 'fire'; payload: NetFirePayload }
  | { type: 'hit'; payload: NetHitPayload }
  | { type: 'rematch' }
  | { type: 'leave' };

export type ServerMsg =
  | { type: 'room_created'; code: string; side: 0 }
  | { type: 'room_joined'; code: string; side: 1; peerBlueprint: TankBlueprintId }
  | { type: 'peer_joined'; peerBlueprint: TankBlueprintId }
  | { type: 'peer_left' }
  | { type: 'error'; message: string }
  | { type: 'state'; state: NetTankState }
  | { type: 'fire'; payload: NetFirePayload }
  | { type: 'hit'; payload: NetHitPayload }
  | { type: 'rematch' };
