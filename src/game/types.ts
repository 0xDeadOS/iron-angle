import type {
  ArmorPlate,
  ArmorZone,
  ModuleType,
  PenetrationResult,
  ShellSpec,
  ShellType,
} from '../ballistics/types';

export interface Vec2 {
  x: number;
  y: number;
}

export type GameMode = 'combat' | 'sandbox' | 'multiplayer';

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
  turretRadius: number;
  barrelLength: number;
  moveSpeed: number;
  turnSpeed: number; // rad/s
  turretSpeed: number; // rad/s
  reloadSec: number;
  penBonusMm: number;
  damageScale: number;
  armor: Record<ArmorZone, ArmorPlate>;
}

export interface TankEntity {
  id: string;
  blueprintId: TankBlueprintId;
  nameRu: string;
  shortRu: string;
  isPlayer: boolean;
  pos: Vec2;
  hullAngle: number; // radians, 0 = +X
  turretAngle: number; // radians, world space
  halfW: number;
  halfH: number;
  turretRadius: number;
  barrelLength: number;
  color: string;
  accentColor: string;
  hp: number;
  maxHp: number;
  moveSpeed: number;
  turnSpeed: number;
  turretSpeed: number;
  reloadSec: number;
  reloadTimer: number;
  selectedShell: ShellType;
  penBonusMm: number;
  damageScale: number;
  armor: Record<ArmorZone, ArmorPlate>;
  modules: Record<ModuleType, number>; // 0..100
  aiStateTimer: number;
  aiStrafeDir: number;
  hitFlashTimer: number;
  recoilOffset: number;
  alive: boolean;
}

export interface Projectile {
  id: string;
  ownerId: string;
  isPlayer: boolean;
  shell: ShellSpec;
  pos: Vec2;
  prevPos: Vec2;
  vel: Vec2;
  distanceTraveledUnits: number;
  remainingLifeSec: number;
  isRicochet: boolean;
  bounceCount: number;
}

export interface Particle {
  pos: Vec2;
  vel: Vec2;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  glow?: boolean;
}

export interface FloatingText {
  pos: Vec2;
  vel: Vec2;
  text: string;
  subText?: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface Obstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HitReport {
  timestamp: number;
  shooterName: string;
  targetName: string;
  isPlayerShot: boolean;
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
