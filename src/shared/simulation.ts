import {
  add,
  clampAngleRad,
  clampTurretToLimit,
  intersectSegmentOBB,
  intersectSegmentTank,
  len,
  normalize,
  resolveCircleOBB,
  resolveCircleRect,
  scale,
  sub,
  type TankSegmentHit,
} from './geometry';
import type { Obstacle, PlayerInput, TankEntity, Vec2, WreckEntity } from './types';

export function getTankReloadMultiplier(tank: TankEntity): number {
  let mult = 1;
  if (tank.modules.ammoRack < 50) mult *= 1.35;
  if (tank.modules.gun <= 0) mult *= 1.5;
  else if (tank.modules.gun < 50) mult *= 1.25;
  return mult;
}

export function getTankSpeedMultiplier(tank: TankEntity): number {
  if (tank.trackRepairTimer > 0 || tank.modules.tracks <= 0) return 0;
  let mult = 1;
  if (tank.modules.engine < 50) mult *= 0.6;
  if (tank.modules.tracks < 50) mult *= 0.55;
  return mult;
}

export function constrainTankToWorld(
  t: TankEntity,
  worldWidth: number,
  worldHeight: number,
  obstacles: Obstacle[],
  wrecks: WreckEntity[] = []
): void {
  const r = Math.max(t.halfW, t.halfH) * 0.88;
  t.pos.x = Math.max(r + 8, Math.min(worldWidth - r - 8, t.pos.x));
  t.pos.y = Math.max(r + 8, Math.min(worldHeight - r - 8, t.pos.y));
  for (const obs of obstacles) {
    t.pos = resolveCircleRect(t.pos, r, obs);
  }
  for (const wreck of wrecks) {
    t.pos = resolveCircleOBB(t.pos, r, wreck.pos, wreck.halfW, wreck.halfH, wreck.hullAngle);
  }
}

export function resolveTankOverlaps(
  tanks: TankEntity[],
  worldWidth: number,
  worldHeight: number,
  obstacles: Obstacle[],
  wrecks: WreckEntity[] = []
): void {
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
        constrainTankToWorld(a, worldWidth, worldHeight, obstacles, wrecks);
        constrainTankToWorld(b, worldWidth, worldHeight, obstacles, wrecks);
      }
    }
  }
}

export function stepTankStatusTimers(
  tank: TankEntity,
  dt: number,
  applyFireDamage: boolean
): { trackRecovered: boolean; diedFromFire: boolean } {
  let trackRecovered = false;
  let diedFromFire = false;

  tank.hitFlashTimer = Math.max(0, tank.hitFlashTimer - dt);
  tank.recoilOffset = Math.max(0, tank.recoilOffset - dt * 28);
  if (tank.reloadTimer > 0) {
    tank.reloadTimer = Math.max(0, tank.reloadTimer - dt);
  }
  if (tank.repairCooldown && tank.repairCooldown > 0) {
    tank.repairCooldown = Math.max(0, tank.repairCooldown - dt);
  }
  if (tank.spawnProtectTimer && tank.spawnProtectTimer > 0) {
    tank.spawnProtectTimer = Math.max(0, tank.spawnProtectTimer - dt);
  }

  if (tank.trackRepairTimer > 0) {
    tank.trackRepairTimer = Math.max(0, tank.trackRepairTimer - dt);
    if (tank.trackRepairTimer === 0 && tank.modules.tracks <= 0) {
      tank.modules.tracks = 40;
      trackRecovered = true;
    }
  }

  if (tank.fireTimer > 0) {
    tank.fireTimer = Math.max(0, tank.fireTimer - dt);
    if (applyFireDamage) {
      tank.hp = Math.max(0, tank.hp - 25 * dt);
      if (tank.hp <= 0 && tank.alive) {
        diedFromFire = true;
      }
    }
  }

  return { trackRecovered, diedFromFire };
}

export function applyRepairKit(tank: TankEntity, cooldownSec = 14): boolean {
  if (!tank.alive || (tank.repairCooldown ?? 0) > 0) return false;
  tank.repairCooldown = cooldownSec;
  tank.hp = Math.min(tank.maxHp, tank.hp + 200);
  tank.modules = { ammoRack: 100, engine: 100, gun: 100, tracks: 100 };
  tank.trackRepairTimer = 0;
  tank.fireTimer = 0;
  return true;
}

export function applyShellSelection(
  tank: TankEntity,
  shellType: PlayerInput['selectShell'],
  isSandbox = false
): void {
  if (!shellType || tank.selectedShell === shellType) return;
  tank.selectedShell = shellType;
  if (!isSandbox && tank.reloadTimer <= 0 && tank.alive) {
    const switchReload = 0.5 * tank.reloadSec * getTankReloadMultiplier(tank);
    tank.reloadTimer = switchReload;
    tank.lastReloadDuration = switchReload;
  }
}

export function stepTankInput(
  tank: TankEntity,
  input: PlayerInput,
  dt: number,
  worldWidth: number,
  worldHeight: number,
  obstacles: Obstacle[],
  wrecks: WreckEntity[] = [],
  isSandbox = false
): void {
  if (!tank.alive) return;

  if (input.selectShell) {
    applyShellSelection(tank, input.selectShell, isSandbox);
  }
  if (input.repair) {
    applyRepairKit(tank);
  }

  const speedMult = getTankSpeedMultiplier(tank);
  const turn = Math.max(-1, Math.min(1, Number.isFinite(input.turn) ? input.turn : 0));
  const throttle = Math.max(-0.75, Math.min(1, Number.isFinite(input.throttle) ? input.throttle : 0));

  if (speedMult > 0) {
    tank.hullAngle = clampAngleRad(tank.hullAngle + turn * tank.turnSpeed * speedMult * dt);
    if (Math.abs(throttle) > 1e-4) {
      const forward = { x: Math.cos(tank.hullAngle), y: Math.sin(tank.hullAngle) };
      tank.pos = add(tank.pos, scale(forward, throttle * tank.moveSpeed * speedMult * dt));
      constrainTankToWorld(tank, worldWidth, worldHeight, obstacles, wrecks);
    }
  }

  if (Number.isFinite(input.turretAngle)) {
    const desiredTurret = clampTurretToLimit(
      tank.hullAngle,
      input.turretAngle,
      tank.turretTraverseLimitRad
    );
    const diff = clampAngleRad(desiredTurret - tank.turretAngle);
    const maxStep = tank.turretSpeed * dt;
    if (Math.abs(diff) <= maxStep) {
      tank.turretAngle = desiredTurret;
    } else {
      tank.turretAngle = clampTurretToLimit(
        tank.hullAngle,
        tank.turretAngle + Math.sign(diff) * maxStep,
        tank.turretTraverseLimitRad
      );
    }
  }
}

export function findTankProjectileHit(
  prevPos: Vec2,
  pos: Vec2,
  vel: Vec2,
  preferTurret: boolean,
  tank: TankEntity
): TankSegmentHit | null {
  if (preferTurret) {
    const turretHit = intersectSegmentTank(prevPos, pos, tank, {
      componentFilter: 'turret',
    });
    if (turretHit) return turretHit;

    const hullHit = intersectSegmentTank(prevPos, pos, tank, {
      componentFilter: 'hull',
    });
    if (!hullHit) return null;

    const lookaheadEnd = add(prevPos, scale(normalize(vel), tank.halfW * 2.4));
    const futureTurretHit = intersectSegmentOBB(
      prevPos,
      lookaheadEnd,
      tank.pos,
      tank.turretHalfW,
      tank.turretHalfH,
      tank.turretAngle
    );
    if (futureTurretHit) return null;
    return hullHit;
  }

  const hullHit = intersectSegmentTank(prevPos, pos, tank, { componentFilter: 'hull' });
  if (hullHit) return hullHit;
  return intersectSegmentTank(prevPos, pos, tank, { componentFilter: 'turret' });
}

export function createWreckFromTank(tank: TankEntity, wreckId: string): WreckEntity {
  return {
    id: wreckId,
    blueprintId: tank.blueprintId,
    pos: { ...tank.pos },
    hullAngle: tank.hullAngle,
    turretAngle: tank.turretAngle,
    halfW: tank.halfW,
    halfH: tank.halfH,
    turretHalfW: tank.turretHalfW,
    turretHalfH: tank.turretHalfH,
    barrelLength: tank.barrelLength,
    color: '#222933',
  };
}
