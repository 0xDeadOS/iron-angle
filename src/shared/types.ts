import type {
  ArmorPlate,
  ArmorZone,
  ModuleType,
  PenetrationResult,
  ShellSpec,
  ShellType,
} from './ballistics/types';

export interface Vec2 {
  x: number;
  y: number;
}

export type GameMode = 'combat' | 'sandbox' | 'multiplayer';

export type PvpMode = 'ffa' | 'teams';

export type TeamId = 'red' | 'blue' | 'ffa';

export type TankBlueprintId =
  | 'player_mbt'
  | 'enemy_light'
  | 'enemy_medium'
  | 'enemy_heavy'
  | 'enemy_td';

export interface TankBlueprint {
  id: TankBlueprintId;
  nameRu: string;
  shortRu: string;
  color: string;
  accentColor: string;
  maxHp: number;
  halfW: number; // along +X (front-rear half-length)
  halfH: number; // along +Y (left-right half-width)
  turretHalfW: number;
  turretHalfH: number;
  turretRadius: number;
  barrelLength: number;
  caliberMm: number;
  moveSpeed: number;
  turnSpeed: number; // rad/s
  turretSpeed: number; // rad/s
  reloadSec: number;
  penBonusMm: number;
  damageScale: number;
  turretTraverseLimitRad?: number;
  armor: Record<ArmorZone, ArmorPlate>;
  turretArmor: Record<ArmorZone, ArmorPlate>;
}

export interface TankEntity {
  id: string;
  blueprintId: TankBlueprintId;
  nameRu: string;
  shortRu: string;
  callsign?: string;
  team?: TeamId;
  isPlayer: boolean;
  pos: Vec2;
  hullAngle: number; // radians, 0 = +X
  turretAngle: number; // radians, world space
  halfW: number;
  halfH: number;
  turretHalfW: number;
  turretHalfH: number;
  turretRadius: number;
  barrelLength: number;
  caliberMm: number;
  color: string;
  accentColor: string;
  hp: number;
  maxHp: number;
  moveSpeed: number;
  turnSpeed: number;
  turretSpeed: number;
  reloadSec: number;
  reloadTimer: number;
  lastReloadDuration: number;
  selectedShell: ShellType;
  penBonusMm: number;
  damageScale: number;
  turretTraverseLimitRad?: number;
  armor: Record<ArmorZone, ArmorPlate>;
  turretArmor: Record<ArmorZone, ArmorPlate>;
  modules: Record<ModuleType, number>; // 0..100
  trackRepairTimer: number;
  fireTimer: number;
  repairCooldown?: number;
  spawnProtectTimer?: number;
  aiStateTimer: number;
  aiStrafeDir: number;
  hitFlashTimer: number;
  recoilOffset: number;
  alive: boolean;
}

export interface WreckEntity {
  id: string;
  blueprintId: TankBlueprintId;
  pos: Vec2;
  hullAngle: number;
  turretAngle: number;
  halfW: number;
  halfH: number;
  turretHalfW: number;
  turretHalfH: number;
  barrelLength: number;
  color: string;
}

export interface Projectile {
  id: string;
  ownerId: string;
  ownerTeam?: TeamId;
  isPlayer: boolean;
  shell: ShellSpec;
  pos: Vec2;
  prevPos: Vec2;
  vel: Vec2;
  distanceTraveledUnits: number;
  remainingLifeSec: number;
  isRicochet: boolean;
  bounceCount: number;
  preferTurret: boolean;
}

export interface Obstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HitReport {
  id: string;
  timestamp: number;
  shooterName: string;
  targetName: string;
  isPlayerShot: boolean;
  caliberMm: number;
  shellShortRu: string;
  shellNameRu: string;
  distanceMeters: number;
  result: PenetrationResult;
}

export interface UpgradeOption {
  id: string;
  titleRu: string;
  descRu: string;
  icon: string;
  apply: (player: TankEntity) => void;
}

export interface PlayerInput {
  seq: number;
  throttle: number;
  turn: number;
  turretAngle: number;
  fire: boolean;
  selectShell: ShellType | null;
  repair: boolean;
  preferTurret?: boolean;
}

export interface ControlZoneState {
  x: number;
  y: number;
  radius: number;
  /** -100 = full blue capture, +100 = full red capture */
  progress: number;
  capturingTeam: TeamId | null;
  contested: boolean;
}

export interface PlayerScoreRow {
  id: string;
  callsign: string;
  blueprintId: TankBlueprintId;
  team: TeamId;
  kills: number;
  deaths: number;
  damageDealt: number;
  alive: boolean;
  connected: boolean;
}

export interface KillFeedItem {
  id: string;
  timestamp: number;
  killerId: string;
  killerName: string;
  killerTeam: TeamId;
  victimId: string;
  victimName: string;
  victimTeam: TeamId;
  shellShortRu: string;
  caliberMm: number;
  isAmmoRack: boolean;
  isFire: boolean;
}

export interface SnapshotTank {
  id: string;
  callsign: string;
  blueprintId: TankBlueprintId;
  team: TeamId;
  x: number;
  y: number;
  hullAngle: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  selectedShell: ShellType;
  reloadTimer: number;
  lastReloadDuration: number;
  repairCooldown: number;
  trackRepairTimer: number;
  fireTimer: number;
  spawnProtectTimer: number;
  respawnTimer: number;
  alive: boolean;
  lastProcessedSeq: number;
  modules: Record<ModuleType, number>;
  armorIntegrity: Record<ArmorZone, number>;
  turretArmorIntegrity: Record<ArmorZone, number>;
  hullFrontEra: number;
  turretFrontEra: number;
}

export interface SnapshotProjectile {
  id: string;
  ownerId: string;
  shellType: ShellType;
  caliberMm: number;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  isRicochet: boolean;
}

export interface WorldSnapshot {
  tick: number;
  serverTime: number;
  matchTimeLeftSec: number;
  teamScores: { red: number; blue: number };
  controlZone: ControlZoneState | null;
  tanks: SnapshotTank[];
  projectiles: SnapshotProjectile[];
  wrecks: WreckEntity[];
  scoreboard: PlayerScoreRow[];
}
