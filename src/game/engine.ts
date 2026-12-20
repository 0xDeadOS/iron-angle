import { evaluateArmorHit, previewAimShot } from '../ballistics/armorEngine';
import { createScaledShell, SHELLS } from '../ballistics/shells';
import type { AimPreview, ArmorZone, ShellType } from '../ballistics/types';
import { MODULE_NAMES_RU } from '../ballistics/types';
import { sound } from './audio';
import {
  add,
  clampAngleRad,
  intersectSegmentOBB,
  intersectSegmentRect,
  len,
  normalize,
  reflect,
  resolveCircleRect,
  scale,
  sub,
} from './geometry';
import { createTank } from './tanks';
import type { NetFirePayload, NetHitPayload, NetTankState } from '../network/protocol';
import type {
  FloatingText,
  GameMode,
  HitReport,
  Obstacle,
  Particle,
  Projectile,
  TankBlueprintId,
  TankEntity,
  UpgradeOption,
  Vec2,
} from './types';

export const WORLD_WIDTH = 1400;
export const WORLD_HEIGHT = 900;
/** 1 world unit = 0.4 meters -> combat distances span ~50m to ~520m */
export const METERS_PER_UNIT = 0.4;

const COMBAT_OBSTACLES: Obstacle[] = [
  { x: 340, y: 200, w: 110, h: 48 },
  { x: 950, y: 200, w: 110, h: 48 },
  { x: 340, y: 652, w: 110, h: 48 },
  { x: 950, y: 652, w: 110, h: 48 },
  { x: 660, y: 380, w: 80, h: 140 },
];

const SANDBOX_OBSTACLES: Obstacle[] = [];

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
  onMpState?: (state: NetTankState) => void;
  onMpFire?: (payload: NetFirePayload) => void;
  onMpHit?: (payload: NetHitPayload) => void;
  onMpMatchEnd?: (won: boolean) => void;
}

export class GameEngine {
  public mode: GameMode = 'combat';
  public player: TankEntity;
  public enemies: TankEntity[] = [];
  public projectiles: Projectile[] = [];
  public particles: Particle[] = [];
  public floatingTexts: FloatingText[] = [];
  public obstacles: Obstacle[] = COMBAT_OBSTACLES;

  public wave = 1;
  public kills = 0;
  public paused = false;
  public gameOver = false;
  public screenShake = 0;

  public repairCooldown = 0;
  public readonly repairMaxCooldown = 14;

  public sandboxTargetType: TankBlueprintId = 'enemy_medium';
  public sandboxTargetFire = false;

  public mouseWorld: Vec2 = { x: WORLD_WIDTH * 0.65, y: WORLD_HEIGHT * 0.5 };
  public aimRay: AimRayResult | null = null;
  public lastReport: HitReport | null = null;

  private keys = new Set<string>();
  private mouseDown = false;
  private projSeq = 1;
  private netSyncTimer = 0;
  private callbacks: EngineCallbacks;

  constructor(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
    this.player = createTank('player_mbt', { x: 220, y: WORLD_HEIGHT / 2 }, 0, true);
    this.startCombat();
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.projectiles = [];
    this.particles = [];
    this.floatingTexts = [];
    this.paused = false;
    this.gameOver = false;
    this.screenShake = 0;

    if (mode === 'combat') {
      this.startCombat();
    } else if (mode === 'sandbox') {
      this.startSandbox();
    } else {
      this.obstacles = COMBAT_OBSTACLES;
      this.enemies = [];
      this.paused = true;
    }
    this.callbacks.onStateChange();
  }

  public startMultiplayerMatch(
    side: 0 | 1,
    localBlueprint: TankBlueprintId,
    peerBlueprint: TankBlueprintId
  ): void {
    this.mode = 'multiplayer';
    this.obstacles = COMBAT_OBSTACLES;
    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.projectiles = [];
    this.particles = [];
    this.floatingTexts = [];
    this.netSyncTimer = 0;

    const myPos = side === 0 ? { x: 180, y: WORLD_HEIGHT / 2 } : { x: WORLD_WIDTH - 180, y: WORLD_HEIGHT / 2 };
    const peerPos = side === 0 ? { x: WORLD_WIDTH - 180, y: WORLD_HEIGHT / 2 } : { x: 180, y: WORLD_HEIGHT / 2 };
    const myAngle = side === 0 ? 0 : Math.PI;
    const peerAngle = side === 0 ? Math.PI : 0;

    this.player = createTank(localBlueprint, myPos, myAngle, true);
    const peer = createTank(peerBlueprint, peerPos, peerAngle, false);
    this.enemies = [peer];
    this.spawnText({ x: WORLD_WIDTH / 2, y: 120 }, 'БОЙ НАЧАЛСЯ!', '#38bdf8');
    this.callbacks.onStateChange();
  }

  public clearRemoteOpponent(): void {
    if (this.mode === 'multiplayer') {
      this.enemies = [];
      this.projectiles = [];
      this.paused = true;
      this.callbacks.onStateChange();
    }
  }

  public applyRemoteState(state: NetTankState): void {
    if (this.mode !== 'multiplayer') return;
    let peer = this.enemies[0];
    if (!peer || peer.blueprintId !== state.blueprintId) {
      peer = createTank(state.blueprintId, { x: state.x, y: state.y }, state.hullAngle, false);
      this.enemies = [peer];
    }
    peer.pos.x += (state.x - peer.pos.x) * 0.55;
    peer.pos.y += (state.y - peer.pos.y) * 0.55;
    peer.hullAngle = state.hullAngle;
    peer.turretAngle = state.turretAngle;
    peer.hp = state.hp;
    peer.maxHp = state.maxHp;
    peer.selectedShell = state.selectedShell;
    peer.armor.front.eraCharges = state.eraFront;
    peer.armor.front.maxEraCharges = state.maxEraFront;
    peer.alive = state.alive;
  }

  public spawnRemoteFire(payload: NetFirePayload): void {
    if (this.mode !== 'multiplayer') return;
    const peer = this.enemies[0];
    if (!peer) return;
    const shell = createScaledShell(SHELLS[payload.shellType], payload.penBonusMm, payload.damageScale);
    const speedUnits = shell.velocityMps * 0.92;
    this.projectiles.push({
      id: `rproj_${this.projSeq++}`,
      ownerId: peer.id,
      isPlayer: false,
      shell,
      pos: { ...payload.origin },
      prevPos: { ...payload.origin },
      vel: scale(payload.dir, speedUnits),
      distanceTraveledUnits: 0,
      remainingLifeSec: 2.2,
      isRicochet: false,
      bounceCount: 0,
    });
    peer.recoilOffset = 8;
    sound.playCannon(false);
  }

  public applyRemoteHit(payload: NetHitPayload): void {
    if (this.mode !== 'multiplayer') return;
    const target = this.player;
    const plate = target.armor[payload.zone];
    const r = payload.result;

    if (r.eraTriggered && plate.eraCharges > 0) {
      plate.eraCharges = Math.max(0, plate.eraCharges - 1);
      this.spawnSparks(payload.hitPoint, '#ffffff', 16);
      sound.playEraPop();
    }
    if (r.hpDamage > 0) {
      target.hp = Math.max(0, target.hp - r.hpDamage);
      target.hitFlashTimer = 0.14;
    }
    if (r.moduleDamaged && r.moduleDamageAmount > 0) {
      target.modules[r.moduleDamaged] = Math.max(0, target.modules[r.moduleDamaged] - r.moduleDamageAmount);
    }

    const labelPos = { x: payload.hitPoint.x, y: payload.hitPoint.y - 16 };
    if (r.outcome === 'RICOCHET') {
      sound.playRicochet();
      this.spawnSparks(payload.hitPoint, '#38bdf8', 18);
      this.spawnText(labelPos, `РИКОШЕТ ${r.totalImpactAngleDeg}°`, '#38bdf8');
    } else if (r.outcome === 'ERA_BLOCKED') {
      this.spawnSparks(payload.hitPoint, '#e2e8f0', 20);
      this.spawnText(labelPos, 'ДЗ ПОГАСИЛА!', '#e2e8f0');
    } else if (r.outcome === 'NON_PENETRATION') {
      sound.playNonPen();
      this.spawnSparks(payload.hitPoint, '#fbbf24', 11);
      this.spawnText(labelPos, 'НЕПРОБИТИЕ', '#fbbf24');
    } else if (r.outcome === 'HE_SPLASH') {
      sound.playPenetration();
      this.spawnExplosion(payload.hitPoint, '#fb923c', 18);
      this.spawnText(labelPos, `ОСКОЛКИ -${r.hpDamage}`, '#fb923c');
      this.screenShake = Math.max(this.screenShake, 4);
    } else {
      sound.playPenetration();
      this.spawnExplosion(payload.hitPoint, '#ef4444', 20);
      this.spawnText(labelPos, `ПРОБИТИЕ -${r.hpDamage}`, '#f87171');
      this.screenShake = Math.max(this.screenShake, 6);
    }

    if (target.hp <= 0 && target.alive) {
      target.alive = false;
      sound.playExplosion();
      this.spawnExplosion(target.pos, '#f97316', 38);
      this.gameOver = true;
      this.callbacks.onMpMatchEnd?.(false);
    }
    this.callbacks.onStateChange();
  }

  public startCombat(): void {
    this.mode = 'combat';
    this.obstacles = COMBAT_OBSTACLES;
    this.wave = 1;
    this.kills = 0;
    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.projectiles = [];
    this.particles = [];
    this.floatingTexts = [];
    this.player = createTank('player_mbt', { x: 210, y: WORLD_HEIGHT / 2 }, 0, true);
    this.spawnWave(1);
    this.callbacks.onStateChange();
  }

  public startSandbox(): void {
    this.mode = 'sandbox';
    this.obstacles = SANDBOX_OBSTACLES;
    this.gameOver = false;
    this.paused = false;
    this.repairCooldown = 0;
    this.projectiles = [];
    this.particles = [];
    this.floatingTexts = [];
    this.player = createTank('player_mbt', { x: 300, y: WORLD_HEIGHT / 2 }, 0, true);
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

  public resetSandboxTarget(): void {
    if (this.mode === 'sandbox') {
      this.spawnSandboxTarget();
      this.player.hp = this.player.maxHp;
      this.player.armor.front.eraCharges = this.player.armor.front.maxEraCharges;
      this.player.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
      this.spawnText(this.enemies[0].pos, 'ЦЕЛЬ СБРОШЕНА', '#93c5fd');
      this.callbacks.onStateChange();
    }
  }

  public spawnWave(waveNum: number): void {
    this.enemies = [];
    const roster: TankBlueprintId[] = [];
    if (waveNum === 1) {
      roster.push('enemy_light', 'enemy_medium');
    } else if (waveNum === 2) {
      roster.push('enemy_light', 'enemy_medium', 'enemy_medium');
    } else if (waveNum === 3) {
      roster.push('enemy_medium', 'enemy_heavy', 'enemy_light');
    } else {
      roster.push('enemy_heavy', 'enemy_td', 'enemy_medium');
      if (waveNum >= 5) roster.push('enemy_light');
    }

    const spawns: Vec2[] = [
      { x: WORLD_WIDTH - 190, y: 170 },
      { x: WORLD_WIDTH - 180, y: WORLD_HEIGHT / 2 },
      { x: WORLD_WIDTH - 190, y: WORLD_HEIGHT - 170 },
      { x: WORLD_WIDTH - 340, y: 150 },
    ];

    roster.forEach((bp, i) => {
      const sp = spawns[i % spawns.length];
      const jitter = { x: sp.x + (Math.random() - 0.5) * 40, y: sp.y + (Math.random() - 0.5) * 40 };
      const enemy = createTank(bp, jitter, Math.PI, false);
      this.enemies.push(enemy);
    });

    this.spawnText(
      { x: WORLD_WIDTH / 2, y: 130 },
      `ВОЛНА ${waveNum}`,
      '#fbbf24',
      `Противников: ${roster.length}`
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
          p.armor.left.nominalMm += 15;
          p.armor.right.nominalMm += 15;
          p.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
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
    this.player.selectedShell = type;
    this.callbacks.onStateChange();
  }

  public useRepairKit(): void {
    if (this.repairCooldown > 0 || !this.player.alive) return;
    this.repairCooldown = this.repairMaxCooldown;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 200);
    this.player.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
    this.spawnText(this.player.pos, 'РЕМОНТ +200', '#34d399');
    this.callbacks.onStateChange();
  }

  public update(dtRaw: number): void {
    const dt = Math.min(dtRaw, 0.05);
    this.screenShake = Math.max(0, this.screenShake - dt * 18);

    this.updateParticles(dt);
    this.updateFloatingTexts(dt);

    if (this.paused || this.gameOver) return;

    if (this.repairCooldown > 0) {
      this.repairCooldown = Math.max(0, this.repairCooldown - dt);
    }

    this.updatePlayer(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateAimRay();

    if (this.mode === 'multiplayer' && this.callbacks.onMpState) {
      this.netSyncTimer -= dt;
      if (this.netSyncTimer <= 0) {
        this.netSyncTimer = 0.05; // 20 Hz
        const p = this.player;
        this.callbacks.onMpState({
          x: p.pos.x,
          y: p.pos.y,
          hullAngle: p.hullAngle,
          turretAngle: p.turretAngle,
          hp: p.hp,
          maxHp: p.maxHp,
          selectedShell: p.selectedShell,
          blueprintId: p.blueprintId,
          eraFront: p.armor.front.eraCharges,
          maxEraFront: p.armor.front.maxEraCharges,
          alive: p.alive,
        });
      }
    }
  }

  private getTankReloadMultiplier(tank: TankEntity): number {
    let mult = 1;
    if (tank.modules.ammoRack < 50) mult *= 1.35;
    if (tank.modules.gun < 50) mult *= 1.25;
    return mult;
  }

  private getTankSpeedMultiplier(tank: TankEntity): number {
    let mult = 1;
    if (tank.modules.engine < 50) mult *= 0.6;
    if (tank.modules.tracks < 50) mult *= 0.55;
    return mult;
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    if (!p.alive) return;

    p.hitFlashTimer = Math.max(0, p.hitFlashTimer - dt);
    p.recoilOffset = Math.max(0, p.recoilOffset - dt * 28);
    if (p.reloadTimer > 0) {
      p.reloadTimer = Math.max(0, p.reloadTimer - dt);
    }

    const speedMult = this.getTankSpeedMultiplier(p);
    let turn = 0;
    let throttle = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) turn -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) turn += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 0.72;

    p.hullAngle = clampAngleRad(p.hullAngle + turn * p.turnSpeed * speedMult * dt);
    if (throttle !== 0) {
      const forward = { x: Math.cos(p.hullAngle), y: Math.sin(p.hullAngle) };
      p.pos = add(p.pos, scale(forward, throttle * p.moveSpeed * speedMult * dt));
      this.constrainTank(p);
    }

    // Turret tracks mouse
    const desiredTurret = Math.atan2(this.mouseWorld.y - p.pos.y, this.mouseWorld.x - p.pos.x);
    const diff = clampAngleRad(desiredTurret - p.turretAngle);
    const maxStep = p.turretSpeed * dt;
    if (Math.abs(diff) <= maxStep) p.turretAngle = desiredTurret;
    else p.turretAngle = clampAngleRad(p.turretAngle + Math.sign(diff) * maxStep);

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
      e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
      e.recoilOffset = Math.max(0, e.recoilOffset - dt * 28);
      if (e.reloadTimer > 0) e.reloadTimer = Math.max(0, e.reloadTimer - dt);

      if (this.mode === 'sandbox') {
        if (this.sandboxTargetFire && this.player.alive) {
          this.aimAndMaybeFire(e, dt);
        }
        continue;
      }

      if (this.mode === 'multiplayer') {
        // Remote opponent is driven strictly by network state messages
        continue;
      }

      if (!this.player.alive) continue;

      const toPlayer = sub(this.player.pos, e.pos);
      const dist = len(toPlayer);
      const angleToPlayer = Math.atan2(toPlayer.y, toPlayer.x);

      // Desired hull angle: angle armor ~22° when close/medium to bounce shots!
      const preferredAngleOffset = dist < 440 ? e.aiStrafeDir * 0.36 : 0;
      const desiredHull = clampAngleRad(angleToPlayer + preferredAngleOffset);
      const hullDiff = clampAngleRad(desiredHull - e.hullAngle);
      const speedMult = this.getTankSpeedMultiplier(e);
      const turnStep = e.turnSpeed * speedMult * dt;
      if (Math.abs(hullDiff) <= turnStep) e.hullAngle = desiredHull;
      else e.hullAngle = clampAngleRad(e.hullAngle + Math.sign(hullDiff) * turnStep);

      e.aiStateTimer -= dt;
      if (e.aiStateTimer <= 0) {
        e.aiStateTimer = 2.0 + Math.random() * 2.5;
        e.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
      }

      // Move toward optimal combat range (260..420 units)
      const fwd = { x: Math.cos(e.hullAngle), y: Math.sin(e.hullAngle) };
      if (dist > 390) {
        e.pos = add(e.pos, scale(fwd, e.moveSpeed * speedMult * dt));
      } else if (dist < 220) {
        e.pos = add(e.pos, scale(fwd, -e.moveSpeed * 0.6 * speedMult * dt));
      }
      this.constrainTank(e);

      this.aimAndMaybeFire(e, dt);
    }

    // Separate overlapping tanks softly
    const all = [this.player, ...this.enemies].filter((t) => t.alive);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const minDist = Math.max(a.halfW, a.halfH) + Math.max(b.halfW, b.halfH) - 4;
        const delta = sub(b.pos, a.pos);
        const d = len(delta);
        if (d > 0.01 && d < minDist) {
          const push = scale(normalize(delta), (minDist - d) * 0.5);
          a.pos = sub(a.pos, push);
          b.pos = add(b.pos, push);
          this.constrainTank(a);
          this.constrainTank(b);
        }
      }
    }
  }

  private aimAndMaybeFire(e: TankEntity, dt: number): void {
    const angleToPlayer = Math.atan2(this.player.pos.y - e.pos.y, this.player.pos.x - e.pos.x);
    const diff = clampAngleRad(angleToPlayer - e.turretAngle);
    const maxStep = e.turretSpeed * dt;
    if (Math.abs(diff) <= maxStep) e.turretAngle = angleToPlayer;
    else e.turretAngle = clampAngleRad(e.turretAngle + Math.sign(diff) * maxStep);

    if (Math.abs(diff) < 0.09 && e.reloadTimer <= 0 && this.hasLineOfSight(e.pos, this.player.pos)) {
      this.fireTank(e);
    }
  }

  private hasLineOfSight(a: Vec2, b: Vec2): boolean {
    for (const obs of this.obstacles) {
      if (intersectSegmentRect(a, b, obs)) return false;
    }
    return true;
  }

  private constrainTank(t: TankEntity): void {
    const r = Math.max(t.halfW, t.halfH) * 0.88;
    t.pos.x = Math.max(r + 8, Math.min(WORLD_WIDTH - r - 8, t.pos.x));
    t.pos.y = Math.max(r + 8, Math.min(WORLD_HEIGHT - r - 8, t.pos.y));
    for (const obs of this.obstacles) {
      t.pos = resolveCircleRect(t.pos, r, obs);
    }
  }

  private fireTank(tank: TankEntity): void {
    const shellBase = SHELLS[tank.selectedShell];
    const shell = createScaledShell(shellBase, tank.penBonusMm, tank.damageScale);
    const dir = { x: Math.cos(tank.turretAngle), y: Math.sin(tank.turretAngle) };
    const muzzle = add(tank.pos, scale(dir, tank.barrelLength + 4));

    // Scale world projectile speed nicely so shots feel crisp and readable
    const speedUnits = shell.velocityMps * 0.92;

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
    });

    tank.reloadTimer = tank.reloadSec * this.getTankReloadMultiplier(tank);
    tank.recoilOffset = 8;
    if (tank.isPlayer) this.screenShake = Math.max(this.screenShake, 3.5);
    sound.playCannon(tank.isPlayer);

    if (this.mode === 'multiplayer' && tank.isPlayer && this.callbacks.onMpFire) {
      this.callbacks.onMpFire({
        shellType: tank.selectedShell,
        origin: { ...muzzle },
        dir: { ...dir },
        penBonusMm: tank.penBonusMm,
        damageScale: tank.damageScale,
      });
    }

    // Muzzle flash particles
    for (let i = 0; i < 8; i++) {
      const spread = (Math.random() - 0.5) * 0.55;
      const spd = 80 + Math.random() * 190;
      const vDir = {
        x: Math.cos(tank.turretAngle + spread),
        y: Math.sin(tank.turretAngle + spread),
      };
      this.particles.push({
        pos: { ...muzzle },
        vel: scale(vDir, spd),
        life: 0.14 + Math.random() * 0.12,
        maxLife: 0.26,
        size: 3 + Math.random() * 4,
        color: i % 2 === 0 ? '#fde68a' : '#f97316',
        glow: true,
      });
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
        pr.pos.x > WORLD_WIDTH + 20 ||
        pr.pos.y < -20 ||
        pr.pos.y > WORLD_HEIGHT + 20
      ) {
        continue;
      }

      // Check obstacle hit
      let obstacleHit: { t: number; hitPoint: Vec2 } | null = null;
      for (const obs of this.obstacles) {
        const hit = intersectSegmentRect(pr.prevPos, pr.pos, obs);
        if (hit && (!obstacleHit || hit.t < obstacleHit.t)) {
          obstacleHit = hit;
        }
      }

      // Check tank hits
      const candidates = [this.player, ...this.enemies].filter(
        (t) => t.alive && (t.id !== pr.ownerId || pr.bounceCount > 0)
      );

      let closestTank: TankEntity | null = null;
      let closestHit: ReturnType<typeof intersectSegmentOBB> = null;
      for (const t of candidates) {
        const h = intersectSegmentOBB(pr.prevPos, pr.pos, t.pos, t.halfW, t.halfH, t.hullAngle);
        if (h && (!closestHit || h.t < closestHit.t)) {
          closestHit = h;
          closestTank = t;
        }
      }

      if (obstacleHit && (!closestHit || obstacleHit.t < closestHit.t)) {
        this.spawnSparks(obstacleHit.hitPoint, '#d1d5db', 7);
        continue;
      }

      if (closestTank && closestHit) {
        // In multiplayer, the shooter is authoritative for its own shot hits
        if (this.mode === 'multiplayer' && !pr.isPlayer && closestTank.isPlayer) {
          continue;
        }

        const distanceMeters = pr.distanceTraveledUnits * METERS_PER_UNIT;
        const plate = closestTank.armor[closestHit.zone];
        const result = evaluateArmorHit({
          shell: pr.shell,
          distanceMeters,
          impactAngleDeg: closestHit.impactAngleDeg,
          plate,
          targetModules: closestTank.modules,
        });

        if (this.mode === 'multiplayer' && pr.isPlayer && !closestTank.isPlayer && this.callbacks.onMpHit) {
          this.callbacks.onMpHit({
            zone: closestHit.zone,
            hitPoint: { ...closestHit.hitPoint },
            distanceMeters: Math.round(distanceMeters),
            shellShortRu: pr.shell.shortRu,
            shellNameRu: pr.shell.nameRu,
            result,
          });
        }

        // Apply ERA consumption
        if (result.eraTriggered && plate.eraCharges > 0) {
          plate.eraCharges = Math.max(0, plate.eraCharges - 1);
          this.spawnSparks(closestHit.hitPoint, '#ffffff', 16);
          sound.playEraPop();
        }

        // Apply armor integrity degradation
        if (result.outcome === 'HE_SPLASH') {
          plate.integrity = Math.max(0.68, plate.integrity - 0.05);
        } else if (result.outcome === 'NON_PENETRATION') {
          plate.integrity = Math.max(0.75, plate.integrity - 0.015);
        } else if (result.outcome === 'PENETRATION') {
          plate.integrity = Math.max(0.7, plate.integrity - 0.03);
        }

        // Apply damage & modules
        if (result.hpDamage > 0) {
          closestTank.hp = Math.max(0, closestTank.hp - result.hpDamage);
          closestTank.hitFlashTimer = 0.14;
        }
        if (result.moduleDamaged && result.moduleDamageAmount > 0) {
          const cur = closestTank.modules[result.moduleDamaged];
          closestTank.modules[result.moduleDamaged] = Math.max(0, cur - result.moduleDamageAmount);
        }

        // Visuals, sound & callouts
        const labelPos = { x: closestHit.hitPoint.x, y: closestHit.hitPoint.y - 16 };
        if (result.outcome === 'RICOCHET') {
          sound.playRicochet();
          this.spawnSparks(closestHit.hitPoint, '#38bdf8', 18);
          this.spawnText(labelPos, `РИКОШЕТ ${result.totalImpactAngleDeg}°`, '#38bdf8');
          if (pr.bounceCount < 1) {
            const refl = reflect(normalize(pr.vel), closestHit.outwardNormalWorld);
            const speed = len(pr.vel) * 0.55;
            pr.pos = add(closestHit.hitPoint, scale(refl, 6));
            pr.vel = scale(refl, speed);
            pr.shell = createScaledShell(pr.shell, -pr.shell.basePenMm * 0.55, 0.5);
            pr.isRicochet = true;
            pr.bounceCount += 1;
            pr.remainingLifeSec = Math.min(pr.remainingLifeSec, 0.9);
            aliveProjectiles.push(pr);
          }
        } else if (result.outcome === 'ERA_BLOCKED') {
          this.spawnSparks(closestHit.hitPoint, '#e2e8f0', 20);
          this.spawnText(labelPos, 'ДЗ ПОГАСИЛА!', '#e2e8f0', `-${result.rawPenetrationMm - result.rolledPenetrationMm}мм`);
        } else if (result.outcome === 'NON_PENETRATION') {
          sound.playNonPen();
          this.spawnSparks(closestHit.hitPoint, '#fbbf24', 11);
          this.spawnText(labelPos, 'НЕПРОБИТИЕ', '#fbbf24', `${result.effectiveArmorMm}мм`);
        } else if (result.outcome === 'HE_SPLASH') {
          sound.playPenetration();
          this.spawnExplosion(closestHit.hitPoint, '#fb923c', 18);
          this.spawnText(
            labelPos,
            `ОСКОЛКИ -${result.hpDamage}`,
            '#fb923c',
            result.moduleDamaged ? MODULE_NAMES_RU[result.moduleDamaged] : undefined
          );
          if (pr.isPlayer || closestTank.isPlayer) this.screenShake = Math.max(this.screenShake, 4);
        } else {
          // PENETRATION
          sound.playPenetration();
          this.spawnExplosion(closestHit.hitPoint, '#ef4444', 20);
          const subT = result.overmatchTier === 3
            ? '3× КАЛИБР!'
            : result.moduleDamaged
              ? MODULE_NAMES_RU[result.moduleDamaged]
              : undefined;
          this.spawnText(labelPos, `ПРОБИТИЕ -${result.hpDamage}`, '#4ade80', subT);
          if (pr.isPlayer || closestTank.isPlayer) this.screenShake = Math.max(this.screenShake, 6);
        }

        // Emit structured report for Ballistics Inspector
        const shooterName = pr.isPlayer
          ? this.player.nameRu
          : this.enemies.find((e) => e.id === pr.ownerId)?.nameRu ?? 'Противник';
        const report: HitReport = {
          timestamp: Date.now(),
          shooterName,
          targetName: closestTank.nameRu,
          isPlayerShot: pr.isPlayer,
          shellShortRu: pr.shell.shortRu,
          shellNameRu: pr.shell.nameRu,
          distanceMeters: Math.round(distanceMeters),
          result,
        };
        if (pr.isPlayer || !this.lastReport) {
          this.lastReport = report;
          this.callbacks.onHitReport(report);
        }

        // Handle tank destruction
        if (closestTank.hp <= 0) {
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
    this.spawnExplosion(tank.pos, '#f97316', 38);
    this.screenShake = Math.max(this.screenShake, 10);

    if (tank.isPlayer) {
      if (this.mode === 'sandbox') {
        tank.alive = true;
        tank.hp = tank.maxHp;
        this.spawnText(tank.pos, 'ВОССТАНОВЛЕН', '#34d399');
      } else {
        this.gameOver = true;
        this.callbacks.onGameOver(this.wave, this.kills);
      }
      return;
    }

    if (this.mode === 'sandbox') {
      this.spawnText(tank.pos, 'УНИЧТОЖЕНА · СБРОС', '#fbbf24');
      setTimeout(() => {
        if (this.mode === 'sandbox' && this.enemies[0] && !this.enemies[0].alive) {
          this.spawnSandboxTarget();
          this.callbacks.onStateChange();
        }
      }, 950);
      return;
    }

    if (this.mode === 'multiplayer') {
      this.gameOver = true;
      this.callbacks.onMpMatchEnd?.(true);
      return;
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
    const maxDist = 1100;
    const end = add(origin, scale(dir, maxDist));

    let bestT = 1;
    let bestPoint = end;
    let bestNormal: Vec2 | null = null;
    let bestTarget: TankEntity | null = null;
    let bestZone: ArmorZone | null = null;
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

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const h = intersectSegmentOBB(origin, end, e.pos, e.halfW, e.halfH, e.hullAngle);
      if (h && h.t < bestT) {
        bestT = h.t;
        bestPoint = h.hitPoint;
        bestNormal = h.outwardNormalWorld;
        bestTarget = e;
        bestZone = h.zone;
        bestAngleDeg = h.impactAngleDeg;
      }
    }

    let preview: AimPreview | null = null;
    if (bestTarget && bestZone) {
      const distMeters = len(sub(bestPoint, origin)) * METERS_PER_UNIT;
      const shell = createScaledShell(SHELLS[p.selectedShell], p.penBonusMm, p.damageScale);
      preview = previewAimShot(shell, distMeters, bestAngleDeg, bestTarget.armor[bestZone]);
    }

    this.aimRay = {
      origin,
      hitPoint: bestPoint,
      normal: bestNormal,
      target: bestTarget,
      preview,
    };
  }

  private spawnSparks(pos: Vec2, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 220;
      this.particles.push({
        pos: { ...pos },
        vel: { x: Math.cos(a) * spd, y: Math.sin(a) * spd },
        life: 0.22 + Math.random() * 0.24,
        maxLife: 0.46,
        size: 2 + Math.random() * 2.5,
        color,
        glow: true,
      });
    }
  }

  private spawnExplosion(pos: Vec2, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 30 + Math.random() * 190;
      this.particles.push({
        pos: { ...pos },
        vel: { x: Math.cos(a) * spd, y: Math.sin(a) * spd },
        life: 0.28 + Math.random() * 0.42,
        maxLife: 0.7,
        size: 3 + Math.random() * 6,
        color: i % 3 === 0 ? '#fef08a' : i % 3 === 1 ? color : '#374151',
        glow: i % 3 !== 2,
      });
    }
  }

  private spawnText(pos: Vec2, text: string, color: string, subText?: string): void {
    this.floatingTexts.push({
      pos: { ...pos },
      vel: { x: (Math.random() - 0.5) * 18, y: -42 },
      text,
      subText,
      color,
      life: 1.25,
      maxLife: 1.25,
    });
  }

  private updateParticles(dt: number): void {
    this.particles = this.particles.filter((p) => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.pos = add(p.pos, scale(p.vel, dt));
      p.vel = scale(p.vel, 0.92);
      return true;
    });
  }

  private updateFloatingTexts(dt: number): void {
    this.floatingTexts = this.floatingTexts.filter((f) => {
      f.life -= dt;
      if (f.life <= 0) return false;
      f.pos = add(f.pos, scale(f.vel, dt));
      return true;
    });
  }
}
