import {
  evaluateArmorHit,
  evaluateHeSplash,
  previewAimShot,
} from '../shared/ballistics/armorEngine';
import {
  applyCustomRulesToTank,
  resolveTankShell,
  type CustomRulesConfig,
} from '../shared/ballistics/customRules';
import { createScaledShell, SHELLS } from '../shared/ballistics/shells';
import type {
  AimPreview,
  ArmorComponent,
  ArmorZone,
  ModuleType,
  PenetrationResult,
  ShellSpec,
  ShellType,
  SpallRayRecord,
} from '../shared/ballistics/types';
import { MODULE_NAMES_RU } from '../shared/ballistics/types';
import {
  add,
  clampAngleRad,
  clampTurretToLimit,
  getZoneFacingPoint,
  intersectSegmentOBB,
  intersectSegmentRect,
  intersectSegmentTank,
  len,
  lerp,
  lerpAngleRad,
  normalize,
  pointInOBB,
  reflect,
  scale,
  sub,
} from '../shared/geometry';
import {
  COMBAT_OBSTACLES,
  getMapById,
  METERS_PER_UNIT,
  SANDBOX_OBSTACLES,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type MapId,
} from '../shared/maps';
import type {
  RoomStatePayload,
  ServerFireEvent,
  ServerHitEvent,
} from '../shared/protocol';
import {
  applyRepairKit,
  applyShellSelection,
  constrainTankToWorld,
  createWreckFromTank,
  findTankProjectileHit,
  getTankReloadMultiplier,
  getTankSpeedMultiplier,
  resolveTankOverlaps,
  stepTankInput,
  stepTankStatusTimers,
} from '../shared/simulation';
import { createTank } from '../shared/tanks';
import type {
  ControlZoneState,
  GameMode,
  HitReport,
  KillFeedItem,
  Obstacle,
  PlayerInput,
  PlayerScoreRow,
  Projectile,
  PvpMode,
  SnapshotTank,
  TankBlueprintId,
  TankEntity,
  UpgradeOption,
  Vec2,
  WorldSnapshot,
  WreckEntity,
} from '../shared/types';
import {
  aimAndMaybeFireAi,
  spawnPveWave,
  updateAiCombatTank,
} from './aiController';
import { sound } from './audio';
import { EffectsManager } from './effects';

export { WORLD_WIDTH, WORLD_HEIGHT, METERS_PER_UNIT };

export interface AimRayResult {
  origin: Vec2;
  hitPoint: Vec2;
  normal: Vec2 | null;
  target: TankEntity | null;
  preview: AimPreview | null;
}

export interface EngineCallbacks {
  onHitReport: (report: HitReport) => void;
  onWaveClear: (wave: number, options: UpgradeOption[]) => void;
  onGameOver: (wave: number, kills: number) => void;
  onStateChange: () => void;
  onMpInput?: (input: PlayerInput) => void;
}

const MAX_HIT_HISTORY = 15;
const MP_FIXED_DT = 1 / 30;
const MP_INTERP_DELAY_MS = 85;

export class GameEngine {
  public mode: GameMode = 'combat';
  public worldWidth = WORLD_WIDTH;
  public worldHeight = WORLD_HEIGHT;
  public currentMapId: MapId = 'industrial';

  public player: TankEntity;
  public enemies: TankEntity[] = [];
  public projectiles: Projectile[] = [];
  public obstacles: Obstacle[] = COMBAT_OBSTACLES;
  public wrecks: WreckEntity[] = [];
  public effects = new EffectsManager();

  public wave = 1;
  public kills = 0;
  public paused = false;
  public gameOver = false;

  public repairCooldown = 0;
  public readonly repairMaxCooldown = 14;

  public sandboxTargetType: TankBlueprintId = 'enemy_medium';
  public sandboxTargetFire = false;
  public customRules: CustomRulesConfig | null = null;
  public xrayEnabled = false;
  public heatmapEnabled = false;
  public lastSpallViz: { rays: SpallRayRecord[]; ttl: number } | null = null;

  // Authoritative Multiplayer state
  public localPlayerId: string | null = null;
  public pvpMode: PvpMode = 'ffa';
  public controlZone: ControlZoneState | null = null;
  public killFeed: KillFeedItem[] = [];
  public scoreboard: PlayerScoreRow[] = [];
  public matchTimeLeftSec = 0;
  public teamScores = { red: 0, blue: 0 };
  public respawnTimer = 0;
  public friendlyFire = false;

  public mouseWorld: Vec2 = { x: WORLD_WIDTH * 0.65, y: WORLD_HEIGHT * 0.5 };
  public aimRay: AimRayResult | null = null;
  public lastReport: HitReport | null = null;
  public hitHistory: HitReport[] = [];

  private keys = new Set<string>();
  private mouseDown = false;
  private projSeq = 1;
  private wreckSeq = 1;
  private reportSeq = 1;
  private fireParticleTimers = new Map<string, number>();

  // Client prediction & interpolation state
  private inputSeq = 0;
  private pendingInputs: PlayerInput[] = [];
  private mpStepAccum = 0;
  private pendingShellSwitch: ShellType | null = null;
  private pendingRepair = false;
  private snapshotBuffer: WorldSnapshot[] = [];
  private serverTimeOffsetMs = 0;
  private hasTimeOffset = false;

  private callbacks: EngineCallbacks;

  constructor(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
    this.player = createTank('player_mbt', { x: 220, y: WORLD_HEIGHT / 2 }, 0, true);
    this.startCombat();
  }

  public get screenShake(): number {
    return this.effects.screenShake;
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.projectiles = [];
    this.wrecks = [];
    this.killFeed = [];
    this.scoreboard = [];
    this.controlZone = null;
    this.effects.clear();
    this.paused = false;
    this.gameOver = false;
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.hasTimeOffset = false;
    this.localPlayerId = null;

    if (mode === 'combat') {
      this.startCombat();
    } else if (mode === 'sandbox') {
      this.startSandbox();
    } else {
      this.worldWidth = WORLD_WIDTH;
      this.worldHeight = WORLD_HEIGHT;
      this.obstacles = COMBAT_OBSTACLES;
      this.enemies = [];
      this.paused = true;
    }
    this.callbacks.onStateChange();
  }

  public startAuthoritativeMatch(room: RoomStatePayload, snapshot: WorldSnapshot): void {
    this.mode = 'multiplayer';
    this.localPlayerId = room.yourId;
    this.pvpMode = room.mode;
    this.currentMapId = room.mapId;
    this.friendlyFire = room.friendlyFire;
    this.customRules = room.customRules;

    const map = getMapById(room.mapId);
    this.worldWidth = map.width;
    this.worldHeight = map.height;
    this.obstacles = map.obstacles;

    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.respawnTimer = 0;
    this.projectiles = [];
    this.wrecks = [];
    this.killFeed = [];
    this.effects.clear();
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.hasTimeOffset = false;
    this.mpStepAccum = 0;
    this.pendingShellSwitch = null;
    this.pendingRepair = false;

    const localMember = room.players.find((p) => p.id === room.yourId);
    this.player = createTank(
      localMember?.blueprintId ?? 'player_mbt',
      { x: this.worldWidth / 2, y: this.worldHeight / 2 },
      0,
      true,
      room.yourId
    );
    this.player.team = localMember?.team ?? 'ffa';
    this.player.callsign = localMember?.callsign ?? 'Вы';
    applyCustomRulesToTank(this.player, this.customRules);

    this.applyServerSnapshot(snapshot);
    this.effects.spawnText(
      { x: this.worldWidth / 2, y: 120 },
      room.mode === 'teams' ? 'КОМАНДНЫЙ БОЙ!' : 'ВСЕ ПРОТИВ ВСЕХ!',
      '#38bdf8',
      `Карта: ${map.nameRu}`
    );
    this.callbacks.onStateChange();
  }

  public endAuthoritativeMatch(): void {
    if (this.mode === 'multiplayer') {
      this.gameOver = true;
      this.callbacks.onStateChange();
    }
  }

  private syncTankFromSnapshot(tank: TankEntity, s: SnapshotTank): void {
    tank.pos.x = s.x;
    tank.pos.y = s.y;
    tank.hullAngle = s.hullAngle;
    tank.turretAngle = s.turretAngle;
    tank.hp = s.hp;
    tank.maxHp = s.maxHp;
    tank.selectedShell = s.selectedShell;
    tank.reloadTimer = s.reloadTimer;
    tank.lastReloadDuration = s.lastReloadDuration;
    tank.repairCooldown = s.repairCooldown;
    tank.trackRepairTimer = s.trackRepairTimer;
    tank.fireTimer = s.fireTimer;
    tank.spawnProtectTimer = s.spawnProtectTimer;
    tank.alive = s.alive;
    tank.team = s.team;
    tank.callsign = s.callsign;
    tank.modules = { ...s.modules };
    (['front', 'left', 'right', 'rear'] as ArmorZone[]).forEach((z) => {
      tank.armor[z].integrity = s.armorIntegrity[z] ?? tank.armor[z].integrity;
      tank.turretArmor[z].integrity =
        s.turretArmorIntegrity[z] ?? tank.turretArmor[z].integrity;
    });
    tank.armor.front.eraCharges = s.hullFrontEra;
    tank.turretArmor.front.eraCharges = s.turretFrontEra;
  }

  public applyServerSnapshot(snapshot: WorldSnapshot): void {
    if (this.mode !== 'multiplayer') return;

    const rawOffset = snapshot.serverTime - Date.now();
    if (!this.hasTimeOffset) {
      this.serverTimeOffsetMs = rawOffset;
      this.hasTimeOffset = true;
    } else {
      this.serverTimeOffsetMs = lerp(this.serverTimeOffsetMs, rawOffset, 0.12);
    }

    this.snapshotBuffer.push(snapshot);
    if (this.snapshotBuffer.length > 24) {
      this.snapshotBuffer.shift();
    }

    this.wrecks = snapshot.wrecks;
    this.controlZone = snapshot.controlZone;
    this.scoreboard = snapshot.scoreboard;
    this.matchTimeLeftSec = snapshot.matchTimeLeftSec;
    this.teamScores = snapshot.teamScores;

    // Sync authoritative projectiles while keeping smooth visual prevPos
    const prevMap = new Map(this.projectiles.map((pr) => [pr.id, pr]));
    this.projectiles = snapshot.projectiles.map((sp) => {
      const old = prevMap.get(sp.id);
      const baseShell = createScaledShell(SHELLS[sp.shellType], 0, 1, sp.caliberMm);
      return {
        id: sp.id,
        ownerId: sp.ownerId,
        isPlayer: sp.ownerId === this.localPlayerId,
        shell: { ...baseShell, color: sp.color },
        pos: { x: sp.x, y: sp.y },
        prevPos: old ? { ...old.pos } : { x: sp.x - sp.vx * 0.016, y: sp.y - sp.vy * 0.016 },
        vel: { x: sp.vx, y: sp.vy },
        distanceTraveledUnits: 0,
        remainingLifeSec: 1,
        isRicochet: sp.isRicochet,
        bounceCount: sp.isRicochet ? 1 : 0,
        preferTurret: true,
      };
    });

    // Reconcile local player
    const localSnap = snapshot.tanks.find((t) => t.id === this.localPlayerId);
    if (localSnap) {
      this.respawnTimer = localSnap.respawnTimer;
      this.repairCooldown = localSnap.repairCooldown;

      if (this.player.blueprintId !== localSnap.blueprintId) {
        this.player = createTank(
          localSnap.blueprintId,
          { x: localSnap.x, y: localSnap.y },
          localSnap.hullAngle,
          true,
          localSnap.id
        );
        applyCustomRulesToTank(this.player, this.customRules);
      }

      this.syncTankFromSnapshot(this.player, localSnap);

      // Replay unacknowledged inputs on top of server state
      this.pendingInputs = this.pendingInputs.filter((inp) => inp.seq > localSnap.lastProcessedSeq);
      if (this.player.alive) {
        for (const inp of this.pendingInputs) {
          stepTankInput(
            this.player,
            inp,
            MP_FIXED_DT,
            this.worldWidth,
            this.worldHeight,
            this.obstacles,
            this.wrecks,
            false
          );
        }
      } else {
        this.pendingInputs = [];
      }
    }

    // Create/sync remote tank entities
    const existingEnemies = new Map(this.enemies.map((e) => [e.id, e]));
    const nextEnemies: TankEntity[] = [];
    for (const s of snapshot.tanks) {
      if (s.id === this.localPlayerId) continue;
      let enemy = existingEnemies.get(s.id);
      if (!enemy || enemy.blueprintId !== s.blueprintId) {
        enemy = createTank(s.blueprintId, { x: s.x, y: s.y }, s.hullAngle, false, s.id);
        applyCustomRulesToTank(enemy, this.customRules);
        this.syncTankFromSnapshot(enemy, s);
      } else {
        // Keep current interpolated pos/angles; update discrete fields from latest snapshot
        const prevPos = { ...enemy.pos };
        const prevHull = enemy.hullAngle;
        const prevTurret = enemy.turretAngle;
        const wasAlive = enemy.alive;
        this.syncTankFromSnapshot(enemy, s);
        if (wasAlive && s.alive) {
          enemy.pos = prevPos;
          enemy.hullAngle = prevHull;
          enemy.turretAngle = prevTurret;
        }
      }
      nextEnemies.push(enemy);
    }
    this.enemies = nextEnemies;
  }

  private interpolateRemoteTanks(): void {
    if (this.snapshotBuffer.length === 0) return;
    const renderTime = Date.now() + this.serverTimeOffsetMs - MP_INTERP_DELAY_MS;

    let s0 = this.snapshotBuffer[0];
    let s1 = this.snapshotBuffer[this.snapshotBuffer.length - 1];

    if (renderTime <= s0.serverTime) {
      s1 = s0;
    } else if (renderTime >= s1.serverTime) {
      s0 = s1;
    } else {
      for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
        const a = this.snapshotBuffer[i];
        const b = this.snapshotBuffer[i + 1];
        if (renderTime >= a.serverTime && renderTime <= b.serverTime) {
          s0 = a;
          s1 = b;
          break;
        }
      }
    }

    const span = Math.max(1, s1.serverTime - s0.serverTime);
    const t = s0 === s1 ? 1 : Math.max(0, Math.min(1, (renderTime - s0.serverTime) / span));

    const map0 = new Map(s0.tanks.map((tk) => [tk.id, tk]));
    const map1 = new Map(s1.tanks.map((tk) => [tk.id, tk]));

    for (const enemy of this.enemies) {
      const a = map0.get(enemy.id);
      const b = map1.get(enemy.id);
      if (a && b && a.alive && b.alive) {
        // Guard against respawn teleport jump
        if (len(sub({ x: b.x, y: b.y }, { x: a.x, y: a.y })) > 180) {
          enemy.pos.x = b.x;
          enemy.pos.y = b.y;
          enemy.hullAngle = b.hullAngle;
          enemy.turretAngle = b.turretAngle;
        } else {
          enemy.pos.x = lerp(a.x, b.x, t);
          enemy.pos.y = lerp(a.y, b.y, t);
          enemy.hullAngle = lerpAngleRad(a.hullAngle, b.hullAngle, t);
          enemy.turretAngle = lerpAngleRad(a.turretAngle, b.turretAngle, t);
        }
      } else if (b) {
        enemy.pos.x = b.x;
        enemy.pos.y = b.y;
        enemy.hullAngle = b.hullAngle;
        enemy.turretAngle = b.turretAngle;
      }
    }
  }

  public handleServerFireEvent(ev: ServerFireEvent): void {
    if (this.mode !== 'multiplayer') return;
    const isLocal = ev.tankId === this.localPlayerId;
    const tank = isLocal ? this.player : this.enemies.find((e) => e.id === ev.tankId);
    if (tank) {
      tank.recoilOffset = 8;
    }
    if (isLocal) {
      this.effects.addShake(3.5);
    }
    this.effects.spawnMuzzleFlash(ev.origin, ev.angle);
    sound.playCannon(isLocal);
  }

  public handleServerHitEvent(ev: ServerHitEvent): void {
    if (this.mode !== 'multiplayer') return;
    const isPlayerShot = ev.shooterId === this.localPlayerId;
    const isTargetPlayer = ev.targetId === this.localPlayerId;
    const targetTank = isTargetPlayer
      ? this.player
      : this.enemies.find((e) => e.id === ev.targetId);

    if (ev.report.result.eraTriggered) {
      this.effects.spawnSparks(ev.hitPoint, '#ffffff', 16);
      sound.playEraPop();
    }
    if (targetTank && ev.report.result.hpDamage > 0) {
      targetTank.hitFlashTimer = 0.14;
    }

    this.applyImpactFeedback(ev.report.result, ev.hitPoint, isPlayerShot, isTargetPlayer);

    if (ev.criticalText && targetTank) {
      if (ev.criticalText === 'ДЕТОНАЦИЯ БК!') {
        sound.playAmmoRackExplosion();
        this.effects.spawnExplosion(targetTank.pos, '#ef4444', 44);
        this.effects.addShake(11);
      }
      this.effects.spawnText(
        { x: targetTank.pos.x, y: targetTank.pos.y - 44 },
        ev.criticalText,
        ev.criticalText === 'ДЕТОНАЦИЯ БК!' ? '#ef4444' : '#facc15'
      );
    }

    const report: HitReport = {
      ...ev.report,
      isPlayerShot,
    };
    this.recordHitReport(report, isTargetPlayer);
  }

  public handleServerSplashWave(pos: Vec2, radius: number): void {
    if (this.mode !== 'multiplayer') return;
    this.effects.spawnShockwave(pos, radius, '#fb923c');
    this.effects.spawnExplosion(pos, '#fb923c', 14);
    sound.playPenetration();
  }

  public handleServerKillEvent(item: KillFeedItem): void {
    if (this.mode !== 'multiplayer') return;
    this.killFeed.unshift(item);
    if (this.killFeed.length > 6) this.killFeed.length = 6;

    const victim =
      item.victimId === this.localPlayerId
        ? this.player
        : this.enemies.find((e) => e.id === item.victimId);
    if (victim) {
      sound.playExplosion();
      this.effects.spawnExplosion(victim.pos, '#f97316', 38);
      this.effects.addShake(item.victimId === this.localPlayerId ? 10 : 5);
    }
    this.callbacks.onStateChange();
  }

  public startCombat(): void {
    this.mode = 'combat';
    this.worldWidth = WORLD_WIDTH;
    this.worldHeight = WORLD_HEIGHT;
    this.obstacles = COMBAT_OBSTACLES;
    this.wrecks = [];
    this.wave = 1;
    this.kills = 0;
    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.projectiles = [];
    this.effects.clear();
    this.player = createTank('player_mbt', { x: 210, y: WORLD_HEIGHT / 2 }, 0, true);
    this.spawnWave(1);
    this.callbacks.onStateChange();
  }

  public startSandbox(): void {
    this.mode = 'sandbox';
    this.worldWidth = WORLD_WIDTH;
    this.worldHeight = WORLD_HEIGHT;
    this.obstacles = SANDBOX_OBSTACLES;
    this.wrecks = [];
    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.projectiles = [];
    this.effects.clear();
    this.player = createTank('player_mbt', { x: 300, y: WORLD_HEIGHT / 2 }, 0, true);
    applyCustomRulesToTank(this.player, this.customRules);
    this.spawnSandboxTarget();
    this.callbacks.onStateChange();
  }

  public spawnSandboxTarget(angleRad?: number): void {
    const prevAngle = this.enemies[0]?.hullAngle ?? Math.PI;
    const target = createTank(
      this.sandboxTargetType,
      { x: 930, y: WORLD_HEIGHT / 2 },
      angleRad ?? prevAngle,
      false
    );
    target.turretAngle = target.hullAngle;
    applyCustomRulesToTank(target, this.customRules);
    this.enemies = [target];
    this.projectiles = [];
  }

  public setSandboxTargetType(id: TankBlueprintId): void {
    this.sandboxTargetType = id;
    if (this.mode === 'sandbox') {
      this.spawnSandboxTarget();
      this.callbacks.onStateChange();
    }
  }

  public setSandboxPlayerType(id: TankBlueprintId): void {
    if (this.mode !== 'sandbox') return;
    const pos = { ...this.player.pos };
    const angle = this.player.hullAngle;
    const shell = this.player.selectedShell;
    this.player = createTank(id, pos, angle, true);
    this.player.selectedShell = shell;
    applyCustomRulesToTank(this.player, this.customRules);
    this.callbacks.onStateChange();
  }

  public setSandboxCustomRules(rules: CustomRulesConfig | null): void {
    this.customRules = rules;
    if (this.mode === 'sandbox') {
      const pPos = { ...this.player.pos };
      const pAng = this.player.hullAngle;
      const pShell = this.player.selectedShell;
      this.player = createTank(this.player.blueprintId, pPos, pAng, true);
      this.player.selectedShell = pShell;
      applyCustomRulesToTank(this.player, this.customRules);
      this.spawnSandboxTarget();
      this.callbacks.onStateChange();
    }
  }

  public setSandboxTargetAngleDeg(deg: number): void {
    if (this.mode === 'sandbox' && this.enemies[0]) {
      const rad = (deg * Math.PI) / 180;
      this.enemies[0].hullAngle = rad;
      if (!this.sandboxTargetFire) {
        this.enemies[0].turretAngle = rad;
      }
    }
  }

  public getSandboxTargetAngleDeg(): number {
    if (!this.enemies[0]) return 180;
    return Math.round((clampAngleRad(this.enemies[0].hullAngle) * 180) / Math.PI);
  }

  public toggleSandboxFire(): boolean {
    this.sandboxTargetFire = !this.sandboxTargetFire;
    return this.sandboxTargetFire;
  }

  public toggleXray(): boolean {
    this.xrayEnabled = !this.xrayEnabled;
    return this.xrayEnabled;
  }

  public toggleHeatmap(): boolean {
    this.heatmapEnabled = !this.heatmapEnabled;
    return this.heatmapEnabled;
  }

  public setCustomRules(rules: CustomRulesConfig | null): void {
    this.customRules = rules;
    if (this.mode === 'sandbox') {
      const pPos = { ...this.player.pos };
      const pAng = this.player.hullAngle;
      const pShell = this.player.selectedShell;
      const tPos = this.enemies[0] ? { ...this.enemies[0].pos } : { x: 960, y: 450 };
      const tAng = this.enemies[0] ? this.enemies[0].hullAngle : Math.PI;
      this.player = createTank(this.player.blueprintId, pPos, pAng, true);
      this.player.selectedShell = pShell;
      applyCustomRulesToTank(this.player, rules);
      this.spawnSandboxTarget();
      if (this.enemies[0]) {
        this.enemies[0].pos = tPos;
        this.enemies[0].hullAngle = tAng;
        this.enemies[0].turretAngle = tAng;
      }
      this.callbacks.onStateChange();
    }
  }

  public resetSandboxTarget(): void {
    if (this.mode === 'sandbox') {
      this.spawnSandboxTarget();
      this.player.hp = this.player.maxHp;
      this.player.armor.front.eraCharges = this.player.armor.front.maxEraCharges;
      this.player.turretArmor.front.eraCharges = this.player.turretArmor.front.maxEraCharges;
      this.player.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
      this.player.fireTimer = 0;
      this.player.trackRepairTimer = 0;
      if (this.enemies[0]) {
        this.effects.spawnText(this.enemies[0].pos, 'ЦЕЛЬ СБРОШЕНА', '#93c5fd');
      }
      this.callbacks.onStateChange();
    }
  }

  public spawnWave(waveNum: number): void {
    this.enemies = spawnPveWave(waveNum);
    this.effects.spawnText(
      { x: this.worldWidth / 2, y: 130 },
      `ВОЛНА ${waveNum}`,
      '#fbbf24',
      `Противников: ${this.enemies.length}`
    );
  }

  private buildUpgrades(): UpgradeOption[] {
    return [
      {
        id: 'pen',
        icon: '⌖',
        titleRu: 'Усиленный ствол',
        descRu: '+22 мм к пробитию всех снарядов',
        apply: (p) => {
          p.penBonusMm += 22;
        },
      },
      {
        id: 'reload',
        icon: '↻',
        titleRu: 'Автомат заряжания',
        descRu: '-18% время перезарядки орудия',
        apply: (p) => {
          p.reloadSec = Math.max(0.75, p.reloadSec * 0.82);
        },
      },
      {
        id: 'armor',
        icon: '🛡',
        titleRu: 'Ремонт и ДЗ',
        descRu: 'Восст. 400 HP, полная ДЗ и +15 мм бортов',
        apply: (p) => {
          p.hp = Math.min(p.maxHp, p.hp + 400);
          p.armor.front.maxEraCharges = Math.min(4, p.armor.front.maxEraCharges + 1);
          p.armor.front.eraCharges = p.armor.front.maxEraCharges;
          p.turretArmor.front.eraCharges = p.turretArmor.front.maxEraCharges;
          p.armor.left.nominalMm += 15;
          p.armor.right.nominalMm += 15;
          p.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
          p.fireTimer = 0;
          p.trackRepairTimer = 0;
        },
      },
    ];
  }

  public applyUpgrade(option: UpgradeOption): void {
    option.apply(this.player);
    this.wave += 1;
    this.paused = false;
    this.spawnWave(this.wave);
    this.callbacks.onStateChange();
  }

  public setKey(code: string, down: boolean): void {
    if (down) {
      this.keys.add(code);
      if (code === 'Digit1') this.selectShell('AP');
      if (code === 'Digit2') this.selectShell('APCR');
      if (code === 'Digit3') this.selectShell('HEAT');
      if (code === 'Digit4') this.selectShell('HE');
      if (code === 'Space') this.useRepairKit();
      if (code === 'KeyR' && this.mode === 'sandbox') this.resetSandboxTarget();
      if (code === 'KeyX') {
        this.toggleXray();
        this.callbacks.onStateChange();
      }
      if (code === 'KeyH') {
        this.toggleHeatmap();
        this.callbacks.onStateChange();
      }
    } else {
      this.keys.delete(code);
    }
  }

  public clearKeys(): void {
    this.keys.clear();
    this.mouseDown = false;
  }

  public setMouseDown(down: boolean): void {
    this.mouseDown = down;
    if (down) sound.unlock();
  }

  public setMouseWorld(pos: Vec2): void {
    this.mouseWorld = pos;
  }

  public selectShell(type: ShellType): void {
    const p = this.player;
    if (p.selectedShell === type) return;

    if (this.mode === 'multiplayer') {
      this.pendingShellSwitch = type;
      applyShellSelection(p, type, false);
      this.callbacks.onStateChange();
      return;
    }

    applyShellSelection(p, type, this.mode === 'sandbox');
    this.callbacks.onStateChange();
  }

  public useRepairKit(): void {
    if (this.repairCooldown > 0 || !this.player.alive) return;
    if (this.mode === 'multiplayer') {
      this.pendingRepair = true;
      this.player.repairCooldown = this.repairCooldown;
      if (applyRepairKit(this.player, this.repairMaxCooldown)) {
        this.repairCooldown = this.repairMaxCooldown;
        this.effects.spawnText(this.player.pos, 'РЕМОНТ +200', '#34d399');
      }
      this.callbacks.onStateChange();
      return;
    }

    this.player.repairCooldown = this.repairCooldown;
    if (applyRepairKit(this.player, this.repairMaxCooldown)) {
      this.repairCooldown = this.repairMaxCooldown;
      this.effects.spawnText(this.player.pos, 'РЕМОНТ +200', '#34d399');
      this.callbacks.onStateChange();
    }
  }

  public selectHitReport(reportId: string): void {
    const found = this.hitHistory.find((r) => r.id === reportId);
    if (found) {
      this.lastReport = found;
      this.callbacks.onHitReport(found);
    }
  }

  public update(dtRaw: number): void {
    const dt = Math.min(dtRaw, 0.05);
    this.effects.update(dt);
    if (this.lastSpallViz) {
      this.lastSpallViz.ttl = Math.max(0, this.lastSpallViz.ttl - dt);
      if (this.lastSpallViz.ttl <= 0 && !this.xrayEnabled) {
        this.lastSpallViz = null;
      }
    }

    if (this.paused || this.gameOver) return;

    if (this.mode === 'multiplayer') {
      this.updateMultiplayer(dt);
      return;
    }

    if (this.repairCooldown > 0) {
      this.repairCooldown = Math.max(0, this.repairCooldown - dt);
    }

    this.updateLocalPlayer(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateAimRay();
  }

  private readPlayerDriveAxes(): { turn: number; throttle: number; desiredTurret: number } {
    let turn = 0;
    let throttle = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) turn -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) turn += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 0.72;
    const desiredTurret = Math.atan2(
      this.mouseWorld.y - this.player.pos.y,
      this.mouseWorld.x - this.player.pos.x
    );
    return { turn, throttle, desiredTurret };
  }

  private updateMultiplayer(dt: number): void {
    // Visual fire particles & flash decay
    for (const tank of [this.player, ...this.enemies]) {
      tank.hitFlashTimer = Math.max(0, tank.hitFlashTimer - dt);
      tank.recoilOffset = Math.max(0, tank.recoilOffset - dt * 28);
      if (tank.alive && tank.fireTimer > 0) {
        const prevT = this.fireParticleTimers.get(tank.id) ?? 0;
        const nextT = prevT - dt;
        if (nextT <= 0) {
          this.effects.spawnFireEmber(tank.pos);
          this.fireParticleTimers.set(tank.id, 0.08);
        } else {
          this.fireParticleTimers.set(tank.id, nextT);
        }
      }
    }

    // Smooth visual dead-reckoning for server projectiles between snapshots
    for (const pr of this.projectiles) {
      pr.prevPos = { ...pr.pos };
      pr.pos = add(pr.pos, scale(pr.vel, dt));
    }

    this.interpolateRemoteTanks();
    this.updateAimRay();

    // Fixed 30Hz input + client-side prediction
    this.mpStepAccum += dt;
    while (this.mpStepAccum >= MP_FIXED_DT) {
      this.mpStepAccum -= MP_FIXED_DT;

      if (this.player.alive) {
        const { turn, throttle, desiredTurret } = this.readPlayerDriveAxes();
        const preferTurret = this.aimRay?.preview?.component !== 'hull';

        const input: PlayerInput = {
          seq: ++this.inputSeq,
          throttle,
          turn,
          turretAngle: desiredTurret,
          fire: this.mouseDown && this.player.reloadTimer <= 0,
          selectShell: this.pendingShellSwitch,
          repair: this.pendingRepair,
          preferTurret,
        };
        this.pendingShellSwitch = null;
        this.pendingRepair = false;

        this.callbacks.onMpInput?.(input);
        this.pendingInputs.push(input);
        if (this.pendingInputs.length > 90) {
          this.pendingInputs.shift();
        }

        stepTankInput(
          this.player,
          input,
          MP_FIXED_DT,
          this.worldWidth,
          this.worldHeight,
          this.obstacles,
          this.wrecks,
          false
        );
        stepTankStatusTimers(this.player, MP_FIXED_DT, false);
        if (this.player.reloadTimer > 0) {
          this.player.reloadTimer = Math.max(0, this.player.reloadTimer - MP_FIXED_DT);
        }
      } else {
        this.pendingShellSwitch = null;
        this.pendingRepair = false;
      }
    }
  }

  public getTankReloadMultiplier(tank: TankEntity): number {
    return getTankReloadMultiplier(tank);
  }

  private runTankTimersWithFeedback(tank: TankEntity, dt: number): void {
    const { trackRecovered, diedFromFire } = stepTankStatusTimers(tank, dt, true);
    if (trackRecovered) {
      this.effects.spawnText(tank.pos, 'ГУСЕНИЦЫ ВОССТ.', '#34d399');
    }
    if (tank.fireTimer > 0 && tank.alive) {
      const prevTimer = this.fireParticleTimers.get(tank.id) ?? 0;
      const nextTimer = prevTimer - dt;
      if (nextTimer <= 0) {
        this.effects.spawnFireEmber(tank.pos);
        this.fireParticleTimers.set(tank.id, 0.08);
      } else {
        this.fireParticleTimers.set(tank.id, nextTimer);
      }
    }
    if (diedFromFire && tank.alive) {
      this.handleTankDestroyed(tank);
    }
  }

  private updateLocalPlayer(dt: number): void {
    const p = this.player;
    if (!p.alive) return;

    this.runTankTimersWithFeedback(p, dt);
    if (!p.alive) return;

    const { turn, throttle, desiredTurret } = this.readPlayerDriveAxes();
    const speedMult = getTankSpeedMultiplier(p);

    if (speedMult > 0) {
      p.hullAngle = clampAngleRad(p.hullAngle + turn * p.turnSpeed * speedMult * dt);
      if (throttle !== 0) {
        const forward = { x: Math.cos(p.hullAngle), y: Math.sin(p.hullAngle) };
        p.pos = add(p.pos, scale(forward, throttle * p.moveSpeed * speedMult * dt));
        constrainTankToWorld(p, this.worldWidth, this.worldHeight, this.obstacles, this.wrecks);
      }
    }

    const clampedDesired = clampTurretToLimit(p.hullAngle, desiredTurret, p.turretTraverseLimitRad);
    const diff = clampAngleRad(clampedDesired - p.turretAngle);
    const maxStep = p.turretSpeed * dt;
    if (Math.abs(diff) <= maxStep) {
      p.turretAngle = clampedDesired;
    } else {
      p.turretAngle = clampTurretToLimit(
        p.hullAngle,
        p.turretAngle + Math.sign(diff) * maxStep,
        p.turretTraverseLimitRad
      );
    }

    // Sandbox Q/E rotates target
    if (this.mode === 'sandbox' && this.enemies[0]) {
      const target = this.enemies[0];
      let rot = 0;
      if (this.keys.has('KeyQ')) rot -= 1;
      if (this.keys.has('KeyE')) rot += 1;
      if (rot !== 0) {
        target.hullAngle = clampAngleRad(target.hullAngle + rot * 1.45 * dt);
        if (!this.sandboxTargetFire) {
          target.turretAngle = target.hullAngle;
        }
      }
    }

    if (this.mouseDown && p.reloadTimer <= 0) {
      this.fireTank(p);
    }
  }

  private updateEnemies(dt: number): void {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      this.runTankTimersWithFeedback(e, dt);
      if (!e.alive) continue;

      if (this.mode === 'sandbox') {
        if (this.sandboxTargetFire && this.player.alive) {
          aimAndMaybeFireAi(e, this.player, this.obstacles, dt, (t) => this.fireTank(t));
        }
        continue;
      }

      if (!this.player.alive) continue;

      updateAiCombatTank(
        e,
        this.player,
        this.obstacles,
        dt,
        (t) => constrainTankToWorld(t, this.worldWidth, this.worldHeight, this.obstacles, this.wrecks),
        (t) => this.fireTank(t)
      );
    }

    const all = [this.player, ...this.enemies].filter((t) => t.alive);
    resolveTankOverlaps(all, this.worldWidth, this.worldHeight, this.obstacles, this.wrecks);
  }

  private fireTank(tank: TankEntity): void {
    const shell = resolveTankShell(
      tank,
      tank.selectedShell,
      this.mode === 'sandbox' ? this.customRules : null
    );

    let shotAngle = tank.turretAngle;
    if (tank.modules.gun <= 0) {
      shotAngle += (Math.random() - 0.5) * 9 * (Math.PI / 180);
    }

    const dir = { x: Math.cos(shotAngle), y: Math.sin(shotAngle) };
    const muzzle = add(
      tank.pos,
      scale({ x: Math.cos(tank.turretAngle), y: Math.sin(tank.turretAngle) }, tank.barrelLength + 4)
    );
    const speedUnits = shell.velocityMps * 0.92;

    const preferTurret = tank.isPlayer
      ? this.aimRay?.preview?.component === 'turret'
      : Math.random() < 0.45;

    this.projectiles.push({
      id: `proj_${this.projSeq++}`,
      ownerId: tank.id,
      isPlayer: tank.isPlayer,
      shell,
      pos: { ...muzzle },
      prevPos: { ...muzzle },
      vel: scale(dir, speedUnits),
      distanceTraveledUnits: 0,
      remainingLifeSec: 2.2,
      isRicochet: false,
      bounceCount: 0,
      preferTurret,
    });

    const reloadDuration = tank.reloadSec * getTankReloadMultiplier(tank);
    tank.reloadTimer = reloadDuration;
    tank.lastReloadDuration = reloadDuration;
    tank.recoilOffset = 8;
    if (tank.isPlayer) this.effects.addShake(3.5);
    sound.playCannon(tank.isPlayer);
    this.effects.spawnMuzzleFlash(muzzle, tank.turretAngle);
  }

  private degradePlateIntegrity(
    plate: { integrity: number },
    outcome: PenetrationResult['outcome']
  ): void {
    if (outcome === 'HE_SPLASH') {
      plate.integrity = Math.max(0.68, plate.integrity - 0.05);
    } else if (outcome === 'NON_PENETRATION') {
      plate.integrity = Math.max(0.75, plate.integrity - 0.015);
    } else if (outcome === 'PENETRATION') {
      plate.integrity = Math.max(0.7, plate.integrity - 0.03);
    }
  }

  private applyImpactFeedback(
    result: PenetrationResult,
    hitPoint: Vec2,
    isPlayerShot: boolean,
    isTargetPlayer: boolean
  ): void {
    const labelPos = { x: hitPoint.x, y: hitPoint.y - 16 };
    if (result.outcome === 'RICOCHET') {
      sound.playRicochet();
      this.effects.spawnSparks(hitPoint, '#38bdf8', 18);
      this.effects.spawnText(labelPos, `РИКОШЕТ ${result.totalImpactAngleDeg}°`, '#38bdf8');
    } else if (result.outcome === 'ERA_BLOCKED') {
      this.effects.spawnSparks(hitPoint, '#e2e8f0', 20);
      this.effects.spawnText(
        labelPos,
        'ДЗ ПОГАСИЛА!',
        '#e2e8f0',
        `-${result.rawPenetrationMm - result.rolledPenetrationMm}мм`
      );
    } else if (result.outcome === 'NON_PENETRATION') {
      sound.playNonPen();
      this.effects.spawnSparks(hitPoint, '#fbbf24', 11);
      this.effects.spawnText(labelPos, 'НЕПРОБИТИЕ', '#fbbf24', `${result.effectiveArmorMm}мм`);
    } else if (result.outcome === 'HE_SPLASH') {
      sound.playPenetration();
      this.effects.spawnExplosion(hitPoint, '#fb923c', 18);
      this.effects.spawnText(
        labelPos,
        `ОСКОЛКИ -${result.hpDamage}`,
        '#fb923c',
        result.moduleDamaged ? MODULE_NAMES_RU[result.moduleDamaged] : undefined
      );
      if (isPlayerShot || isTargetPlayer) this.effects.addShake(4);
    } else {
      sound.playPenetration();
      this.effects.spawnExplosion(hitPoint, '#ef4444', 20);
      const subT =
        result.overmatchTier === 3
          ? '3× КАЛИБР!'
          : result.moduleDamaged
            ? MODULE_NAMES_RU[result.moduleDamaged]
            : undefined;
      this.effects.spawnText(
        labelPos,
        `ПРОБИТИЕ -${result.hpDamage}`,
        isPlayerShot ? '#4ade80' : '#f87171',
        subT
      );
      if (isPlayerShot || isTargetPlayer) this.effects.addShake(6);
    }
  }

  private checkModuleCriticalTransitions(
    tank: TankEntity,
    prevModules: Record<ModuleType, number>,
    hitPoint: Vec2
  ): void {
    const msgPos = { x: tank.pos.x, y: tank.pos.y - 34 };
    if (prevModules.tracks > 0 && tank.modules.tracks <= 0) {
      tank.trackRepairTimer = 4.5;
      this.effects.spawnText(msgPos, 'ГУСЕНИЦА СБИТА!', '#facc15', 'Обездвижен 4.5с');
    }
    if (prevModules.engine > 0 && tank.modules.engine <= 0) {
      tank.fireTimer = 4.0;
      this.effects.spawnText({ x: tank.pos.x, y: tank.pos.y - 50 }, 'ПОЖАР ДВИГАТЕЛЯ!', '#fb923c');
    }
    if (prevModules.gun > 0 && tank.modules.gun <= 0) {
      this.effects.spawnText(
        { x: hitPoint.x, y: hitPoint.y - 32 },
        'ОРУДИЕ ПОВРЕЖДЕНО!',
        '#facc15',
        'Разброс ±4.5°'
      );
    }
    if (prevModules.ammoRack > 0 && tank.modules.ammoRack <= 0 && tank.alive) {
      const lowHpInstant = tank.hp < tank.maxHp * 0.35;
      const bonusDmg = Math.round(tank.maxHp * 0.4);
      tank.hp = lowHpInstant ? 0 : Math.max(0, tank.hp - bonusDmg);
      sound.playAmmoRackExplosion();
      this.effects.spawnExplosion(tank.pos, '#ef4444', 44);
      this.effects.addShake(11);
      this.effects.spawnText(
        { x: tank.pos.x, y: tank.pos.y - 58 },
        'ДЕТОНАЦИЯ БК!',
        '#ef4444',
        lowHpInstant ? 'Мгновенный подрыв' : `-${bonusDmg} HP`
      );
    }
  }

  private applyHeSplashAround(
    epicenter: Vec2,
    shell: ShellSpec,
    ownerId: string,
    isPlayerShot: boolean,
    excludeTankId: string | null
  ): void {
    if (shell.type !== 'HE' || shell.splashRadius <= 0) return;

    this.effects.spawnShockwave(epicenter, shell.splashRadius, '#fb923c');

    const targets = [this.player, ...this.enemies].filter(
      (t) => t.alive && t.id !== excludeTankId
    );

    const shooterName = isPlayerShot
      ? this.player.nameRu
      : this.enemies.find((e) => e.id === ownerId)?.nameRu ?? 'Противник';

    for (const tank of targets) {
      const centerDist = len(sub(tank.pos, epicenter));
      const approxHullRadius = (tank.halfW + tank.halfH) * 0.42;
      const effectiveDist = Math.max(0, centerDist - approxHullRadius);
      if (effectiveDist > shell.splashRadius) continue;

      const zone = getZoneFacingPoint(epicenter, tank.pos, tank.hullAngle);
      const plate = tank.armor[zone];
      const result = evaluateHeSplash(shell, effectiveDist, plate, Math.random, 'hull', tank.modules);
      if (result.hpDamage <= 0) continue;

      const prevModules = { ...tank.modules };
      this.degradePlateIntegrity(plate, 'HE_SPLASH');
      tank.hp = Math.max(0, tank.hp - result.hpDamage);
      tank.hitFlashTimer = 0.12;
      if (result.moduleDamaged && result.moduleDamageAmount > 0) {
        tank.modules[result.moduleDamaged] = Math.max(
          0,
          tank.modules[result.moduleDamaged] - result.moduleDamageAmount
        );
      }

      this.effects.spawnText(
        { x: tank.pos.x, y: tank.pos.y - 20 },
        `СПЛЕШ -${result.hpDamage}`,
        '#fb923c',
        result.moduleDamaged ? MODULE_NAMES_RU[result.moduleDamaged] : undefined
      );

      this.checkModuleCriticalTransitions(tank, prevModules, tank.pos);

      const report: HitReport = {
        id: `rep_${this.reportSeq++}`,
        timestamp: Date.now(),
        shooterName,
        targetName: tank.nameRu,
        isPlayerShot,
        caliberMm: shell.caliberMm,
        shellShortRu: shell.shortRu,
        shellNameRu: shell.nameRu,
        distanceMeters: Math.round(effectiveDist * METERS_PER_UNIT),
        result,
      };
      this.recordHitReport(report, tank.isPlayer);

      if (tank.hp <= 0 && tank.alive) {
        this.handleTankDestroyed(tank);
      }
    }
  }

  private recordHitReport(report: HitReport, forceInspect = false): void {
    if (report.result.spallRays && report.result.spallRays.length > 0) {
      this.lastSpallViz = { rays: report.result.spallRays, ttl: 1.8 };
    }
    this.hitHistory.unshift(report);
    if (this.hitHistory.length > MAX_HIT_HISTORY) {
      this.hitHistory.length = MAX_HIT_HISTORY;
    }
    if (report.isPlayerShot || forceInspect || !this.lastReport) {
      this.lastReport = report;
      this.callbacks.onHitReport(report);
    } else {
      this.callbacks.onStateChange();
    }
  }

  private updateProjectiles(dt: number): void {
    const aliveProjectiles: Projectile[] = [];

    for (const pr of this.projectiles) {
      pr.prevPos = { ...pr.pos };
      pr.pos = add(pr.pos, scale(pr.vel, dt));
      pr.distanceTraveledUnits += len(sub(pr.pos, pr.prevPos));
      pr.remainingLifeSec -= dt;

      if (
        pr.remainingLifeSec <= 0 ||
        pr.pos.x < -20 ||
        pr.pos.x > this.worldWidth + 20 ||
        pr.pos.y < -20 ||
        pr.pos.y > this.worldHeight + 20
      ) {
        continue;
      }

      let solidHit: { t: number; hitPoint: Vec2 } | null = null;
      for (const obs of this.obstacles) {
        const hit = intersectSegmentRect(pr.prevPos, pr.pos, obs);
        if (hit && (!solidHit || hit.t < solidHit.t)) solidHit = hit;
      }
      for (const wreck of this.wrecks) {
        const hit = intersectSegmentOBB(
          pr.prevPos,
          pr.pos,
          wreck.pos,
          wreck.halfW,
          wreck.halfH,
          wreck.hullAngle
        );
        if (hit && (!solidHit || hit.t < solidHit.t)) solidHit = hit;
      }

      const candidates = [this.player, ...this.enemies].filter(
        (t) => t.alive && (t.id !== pr.ownerId || pr.bounceCount > 0)
      );

      let closestTank: TankEntity | null = null;
      let closestHit: ReturnType<typeof findTankProjectileHit> = null;
      for (const t of candidates) {
        const h = findTankProjectileHit(pr.prevPos, pr.pos, pr.vel, pr.preferTurret, t);
        if (h && (!closestHit || h.t < closestHit.t)) {
          closestHit = h;
          closestTank = t;
        }
      }

      if (solidHit && (!closestHit || solidHit.t < closestHit.t)) {
        this.effects.spawnSparks(solidHit.hitPoint, '#d1d5db', 7);
        if (pr.shell.type === 'HE' && pr.shell.splashRadius > 0) {
          this.effects.spawnExplosion(solidHit.hitPoint, '#fb923c', 16);
          sound.playPenetration();
          this.applyHeSplashAround(solidHit.hitPoint, pr.shell, pr.ownerId, pr.isPlayer, null);
        }
        continue;
      }

      if (closestTank && closestHit) {
        const distanceMeters = pr.distanceTraveledUnits * METERS_PER_UNIT;
        const component: ArmorComponent = closestHit.component;
        const plate =
          component === 'turret'
            ? closestTank.turretArmor[closestHit.zone]
            : closestTank.armor[closestHit.zone];

        const result = evaluateArmorHit({
          shell: pr.shell,
          distanceMeters,
          impactAngleDeg: closestHit.impactAngleDeg,
          plate,
          targetModules: closestTank.modules,
          component,
          spall: {
            entryPos: closestHit.hitPoint,
            shotDir: normalize(pr.vel),
            tank: closestTank,
          },
        });

        const prevModules = { ...closestTank.modules };

        if (result.eraTriggered && plate.eraCharges > 0) {
          plate.eraCharges = Math.max(0, plate.eraCharges - 1);
          this.effects.spawnSparks(closestHit.hitPoint, '#ffffff', 16);
          sound.playEraPop();
        }

        this.degradePlateIntegrity(plate, result.outcome);

        if (result.hpDamage > 0) {
          closestTank.hp = Math.max(0, closestTank.hp - result.hpDamage);
          closestTank.hitFlashTimer = 0.14;
        }
        if (result.moduleHits && result.moduleHits.length > 0) {
          for (const mh of result.moduleHits) {
            const cur = closestTank.modules[mh.module];
            closestTank.modules[mh.module] = Math.max(0, cur - mh.damage);
          }
        } else if (result.moduleDamaged && result.moduleDamageAmount > 0) {
          const cur = closestTank.modules[result.moduleDamaged];
          closestTank.modules[result.moduleDamaged] = Math.max(0, cur - result.moduleDamageAmount);
        }

        this.applyImpactFeedback(result, closestHit.hitPoint, pr.isPlayer, closestTank.isPlayer);
        this.checkModuleCriticalTransitions(closestTank, prevModules, closestHit.hitPoint);

        if (result.outcome === 'RICOCHET' && pr.bounceCount < 1) {
          const refl = reflect(normalize(pr.vel), closestHit.outwardNormalWorld);
          const speed = len(pr.vel) * 0.55;
          pr.pos = add(closestHit.hitPoint, scale(refl, 6));
          pr.vel = scale(refl, speed);
          pr.shell = createScaledShell(
            pr.shell,
            -pr.shell.basePenMm * 0.55,
            0.5,
            pr.shell.caliberMm
          );
          pr.isRicochet = true;
          pr.bounceCount += 1;
          pr.remainingLifeSec = Math.min(pr.remainingLifeSec, 0.9);
          aliveProjectiles.push(pr);
        }

        const shooterName = pr.isPlayer
          ? this.player.nameRu
          : this.enemies.find((e) => e.id === pr.ownerId)?.nameRu ?? 'Противник';
        const report: HitReport = {
          id: `rep_${this.reportSeq++}`,
          timestamp: Date.now(),
          shooterName,
          targetName: closestTank.nameRu,
          isPlayerShot: pr.isPlayer,
          caliberMm: pr.shell.caliberMm,
          shellShortRu: pr.shell.shortRu,
          shellNameRu: pr.shell.nameRu,
          distanceMeters: Math.round(distanceMeters),
          result,
        };
        this.recordHitReport(report, closestTank.isPlayer);

        if (pr.shell.type === 'HE' && pr.shell.splashRadius > 0) {
          this.applyHeSplashAround(
            closestHit.hitPoint,
            pr.shell,
            pr.ownerId,
            pr.isPlayer,
            closestTank.id
          );
        }

        if (closestTank.hp <= 0 && closestTank.alive) {
          this.handleTankDestroyed(closestTank);
        }

        continue;
      }

      aliveProjectiles.push(pr);
    }

    this.projectiles = aliveProjectiles;
  }

  private handleTankDestroyed(tank: TankEntity): void {
    tank.alive = false;
    sound.playExplosion();
    this.effects.spawnExplosion(tank.pos, '#f97316', 38);
    this.effects.addShake(10);

    if (tank.isPlayer) {
      if (this.mode === 'sandbox') {
        tank.alive = true;
        tank.hp = tank.maxHp;
        tank.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
        tank.fireTimer = 0;
        tank.trackRepairTimer = 0;
        this.effects.spawnText(tank.pos, 'ВОССТАНОВЛЕН', '#34d399');
        return;
      }
      this.gameOver = true;
      this.callbacks.onGameOver(this.wave, this.kills);
      return;
    }

    if (this.mode === 'sandbox') {
      this.effects.spawnText(tank.pos, 'УНИЧТОЖЕНА · СБРОС', '#fbbf24');
      setTimeout(() => {
        if (this.mode === 'sandbox' && this.enemies[0] && !this.enemies[0].alive) {
          this.spawnSandboxTarget();
          this.callbacks.onStateChange();
        }
      }, 950);
      return;
    }

    if (this.mode === 'combat') {
      this.wrecks.push(createWreckFromTank(tank, `cwreck_${this.wreckSeq++}`));
      if (this.wrecks.length > 8) this.wrecks.shift();
    }

    this.kills += 1;
    const remaining = this.enemies.filter((e) => e.alive).length;
    this.callbacks.onStateChange();

    if (remaining === 0) {
      this.paused = true;
      this.callbacks.onWaveClear(this.wave, this.buildUpgrades());
    }
  }

  private updateAimRay(): void {
    const p = this.player;
    const dir = { x: Math.cos(p.turretAngle), y: Math.sin(p.turretAngle) };
    const origin = add(p.pos, scale(dir, p.barrelLength + 4));
    const maxDist = 1400;
    const end = add(origin, scale(dir, maxDist));

    let bestT = 1;
    let bestPoint = end;
    let bestNormal: Vec2 | null = null;
    let bestTarget: TankEntity | null = null;
    let bestZone: ArmorZone | null = null;
    let bestComponent: ArmorComponent = 'hull';
    let bestAngleDeg = 0;

    for (const obs of this.obstacles) {
      const h = intersectSegmentRect(origin, end, obs);
      if (h && h.t < bestT) {
        bestT = h.t;
        bestPoint = h.hitPoint;
        bestNormal = h.normal;
        bestTarget = null;
        bestZone = null;
      }
    }

    for (const wreck of this.wrecks) {
      const h = intersectSegmentOBB(
        origin,
        end,
        wreck.pos,
        wreck.halfW,
        wreck.halfH,
        wreck.hullAngle
      );
      if (h && h.t < bestT) {
        bestT = h.t;
        bestPoint = h.hitPoint;
        bestNormal = h.outwardNormalWorld;
        bestTarget = null;
        bestZone = null;
      }
    }

    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (
        this.mode === 'multiplayer' &&
        this.pvpMode === 'teams' &&
        !this.friendlyFire &&
        e.team === p.team
      ) {
        continue;
      }

      const mouseOnHull = pointInOBB(this.mouseWorld, e.pos, e.halfW, e.halfH, e.hullAngle);
      const mouseOnTurret = pointInOBB(
        this.mouseWorld,
        e.pos,
        e.turretHalfW,
        e.turretHalfH,
        e.turretAngle
      );
      const filter: ArmorComponent | undefined =
        mouseOnHull && !mouseOnTurret ? 'hull' : undefined;

      const h = intersectSegmentTank(origin, end, e, { componentFilter: filter });
      if (h && h.t < bestT) {
        bestT = h.t;
        bestPoint = h.hitPoint;
        bestNormal = h.outwardNormalWorld;
        bestTarget = e;
        bestZone = h.zone;
        bestComponent = h.component;
        bestAngleDeg = h.impactAngleDeg;
      }
    }

    let preview: AimPreview | null = null;
    if (bestTarget && bestZone) {
      const distMeters = len(sub(bestPoint, origin)) * METERS_PER_UNIT;
      const shell = resolveTankShell(
        p,
        p.selectedShell,
        this.mode === 'multiplayer' || this.mode === 'sandbox' ? this.customRules : null
      );
      const plate =
        bestComponent === 'turret'
          ? bestTarget.turretArmor[bestZone]
          : bestTarget.armor[bestZone];
      preview = previewAimShot(shell, distMeters, bestAngleDeg, plate, bestComponent);
    }

    this.aimRay = {
      origin,
      hitPoint: bestPoint,
      normal: bestNormal,
      target: bestTarget,
      preview,
    };
  }
}
