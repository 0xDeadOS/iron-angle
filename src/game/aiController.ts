import {
  add,
  clampAngleRad,
  clampTurretToLimit,
  intersectSegmentRect,
  len,
  normalize,
  scale,
  sub,
} from '../shared/geometry';
import { PVE_ENEMY_SPAWNS } from '../shared/maps';
import { createTank } from '../shared/tanks';
import type { Obstacle, TankBlueprintId, TankEntity, Vec2 } from '../shared/types';

export function buildWaveRoster(waveNum: number): TankBlueprintId[] {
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
  return roster;
}

/**
 * Scales full PvP blueprints down for early PvE waves and gradually scales up for higher waves.
 */
export function applyPveWaveModifiers(tank: TankEntity, wave: number): void {
  const w = Math.max(1, wave);
  let hpScale: number;
  let reloadScale: number;
  let penDelta: number;
  let dmgScale: number;

  if (w === 1) {
    hpScale = 0.62;
    reloadScale = 1.65;
    penDelta = -36;
    dmgScale = 0.62;
  } else if (w === 2) {
    hpScale = 0.74;
    reloadScale = 1.45;
    penDelta = -24;
    dmgScale = 0.72;
  } else if (w === 3) {
    hpScale = 0.88;
    reloadScale = 1.25;
    penDelta = -12;
    dmgScale = 0.84;
  } else if (w === 4) {
    hpScale = 1.0;
    reloadScale = 1.1;
    penDelta = 0;
    dmgScale = 0.94;
  } else {
    hpScale = 1.0 + Math.min(0.6, (w - 4) * 0.1);
    reloadScale = Math.max(0.85, 1.05 - (w - 4) * 0.04);
    penDelta = Math.min(25, (w - 4) * 4);
    dmgScale = 1.0 + Math.min(0.25, (w - 4) * 0.05);
  }

  tank.maxHp = Math.round(tank.maxHp * hpScale);
  tank.hp = tank.maxHp;
  tank.reloadSec = Number((tank.reloadSec * reloadScale).toFixed(2));
  tank.lastReloadDuration = tank.reloadSec;
  tank.reloadTimer = 1.0 + Math.random() * 1.4;
  tank.penBonusMm += penDelta;
  tank.damageScale = Number((tank.damageScale * dmgScale).toFixed(2));
  tank.aiStateTimer = 1.5 + Math.random() * 2;
  tank.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
}

export function spawnPveWave(waveNum: number): TankEntity[] {
  const roster = buildWaveRoster(waveNum);
  return roster.map((bp, i) => {
    const sp = PVE_ENEMY_SPAWNS[i % PVE_ENEMY_SPAWNS.length];
    const jitter: Vec2 = {
      x: sp.x + (Math.random() - 0.5) * 40,
      y: sp.y + (Math.random() - 0.5) * 40,
    };
    const enemy = createTank(bp, jitter, Math.PI, false);
    applyPveWaveModifiers(enemy, waveNum);
    return enemy;
  });
}

export function hasLineOfSight(a: Vec2, b: Vec2, obstacles: Obstacle[]): boolean {
  for (const obs of obstacles) {
    if (intersectSegmentRect(a, b, obs)) return false;
  }
  return true;
}

export function getTankSpeedMultiplier(tank: TankEntity): number {
  if (tank.trackRepairTimer > 0 || tank.modules.tracks <= 0) return 0;
  let mult = 1;
  if (tank.modules.engine < 50) mult *= 0.6;
  if (tank.modules.tracks < 50) mult *= 0.55;
  return mult;
}

export function aimAndMaybeFireAi(
  enemy: TankEntity,
  target: TankEntity,
  obstacles: Obstacle[],
  dt: number,
  onFire: (tank: TankEntity) => void
): void {
  const angleToPlayer = Math.atan2(target.pos.y - enemy.pos.y, target.pos.x - enemy.pos.x);
  const clampedTarget = clampTurretToLimit(
    enemy.hullAngle,
    angleToPlayer,
    enemy.turretTraverseLimitRad
  );
  const diff = clampAngleRad(clampedTarget - enemy.turretAngle);
  const maxStep = enemy.turretSpeed * dt;
  if (Math.abs(diff) <= maxStep) {
    enemy.turretAngle = clampedTarget;
  } else {
    enemy.turretAngle = clampTurretToLimit(
      enemy.hullAngle,
      enemy.turretAngle + Math.sign(diff) * maxStep,
      enemy.turretTraverseLimitRad
    );
  }

  const aimDiffToTarget = Math.abs(clampAngleRad(angleToPlayer - enemy.turretAngle));
  if (
    aimDiffToTarget < 0.09 &&
    enemy.reloadTimer <= 0 &&
    hasLineOfSight(enemy.pos, target.pos, obstacles)
  ) {
    onFire(enemy);
  }
}

export function updateAiCombatTank(
  enemy: TankEntity,
  player: TankEntity,
  obstacles: Obstacle[],
  dt: number,
  constrainTank: (t: TankEntity) => void,
  onFire: (t: TankEntity) => void
): void {
  const toPlayer = sub(player.pos, enemy.pos);
  const dist = len(toPlayer);
  const angleToPlayer = Math.atan2(toPlayer.y, toPlayer.x);

  // TD points front directly at player; turreted tanks angle armor ~21°
  const angleOffset =
    enemy.turretTraverseLimitRad !== undefined ? 0 : dist < 440 ? enemy.aiStrafeDir * 0.36 : 0;
  const desiredHull = clampAngleRad(angleToPlayer + angleOffset);
  const hullDiff = clampAngleRad(desiredHull - enemy.hullAngle);
  const speedMult = getTankSpeedMultiplier(enemy);
  const turnStep = enemy.turnSpeed * speedMult * dt;
  if (speedMult > 0) {
    if (Math.abs(hullDiff) <= turnStep) enemy.hullAngle = desiredHull;
    else enemy.hullAngle = clampAngleRad(enemy.hullAngle + Math.sign(hullDiff) * turnStep);
    enemy.turretAngle = clampTurretToLimit(
      enemy.hullAngle,
      enemy.turretAngle,
      enemy.turretTraverseLimitRad
    );
  }

  enemy.aiStateTimer -= dt;
  if (enemy.aiStateTimer <= 0) {
    enemy.aiStateTimer = 2.0 + Math.random() * 2.5;
    enemy.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
  }

  if (speedMult > 0) {
    const fwd = { x: Math.cos(enemy.hullAngle), y: Math.sin(enemy.hullAngle) };
    if (dist > 390) {
      enemy.pos = add(enemy.pos, scale(fwd, enemy.moveSpeed * speedMult * dt));
    } else if (dist < 220) {
      enemy.pos = add(enemy.pos, scale(fwd, -enemy.moveSpeed * 0.6 * speedMult * dt));
    }
    constrainTank(enemy);
  }

  aimAndMaybeFireAi(enemy, player, obstacles, dt, onFire);
}

export function separateOverlappingTanks(tanks: TankEntity[], constrainTank: (t: TankEntity) => void): void {
  for (let i = 0; i < tanks.length; i++) {
    for (let j = i + 1; j < tanks.length; j++) {
      const a = tanks[i];
      const b = tanks[j];
      const minDist = Math.max(a.halfW, a.halfH) + Math.max(b.halfW, b.halfH) - 4;
      const delta = sub(b.pos, a.pos);
      const d = len(delta);
      if (d > 0.01 && d < minDist) {
        const push = scale(normalize(delta), (minDist - d) * 0.5);
        a.pos = sub(a.pos, push);
        b.pos = add(b.pos, push);
        constrainTank(a);
        constrainTank(b);
      }
    }
  }
}
