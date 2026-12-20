import type { ArmorComponent, ArmorZone } from './ballistics/types';
import type { Obstacle, Vec2 } from './types';

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function len(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function normalize(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.y);
  if (l < 1e-6) return { x: 1, y: 0 };
  return { x: v.x / l, y: v.y / l };
}

export function rotate(v: Vec2, angleRad: number): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

export function reflect(dir: Vec2, normal: Vec2): Vec2 {
  const d = dot(dir, normal);
  return { x: dir.x - 2 * d * normal.x, y: dir.y - 2 * d * normal.y };
}

export function clampAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function lerp(from: number, to: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return from + (to - from) * k;
}

/**
 * Interpolates between two angles along the shortest arc across ±π.
 */
export function lerpAngleRad(from: number, to: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const delta = clampAngleRad(to - from);
  return clampAngleRad(from + delta * k);
}

/**
 * Clamps a desired turret angle to [hullAngle - limit, hullAngle + limit] if limit is defined.
 */
export function clampTurretToLimit(
  hullAngle: number,
  turretAngle: number,
  traverseLimitRad?: number
): number {
  if (traverseLimitRad === undefined) return clampAngleRad(turretAngle);
  const rel = clampAngleRad(turretAngle - hullAngle);
  const clamped = Math.max(-traverseLimitRad, Math.min(traverseLimitRad, rel));
  return clampAngleRad(hullAngle + clamped);
}

export function pointInOBB(
  point: Vec2,
  center: Vec2,
  halfW: number,
  halfH: number,
  angle: number
): boolean {
  const local = rotate(sub(point, center), -angle);
  return Math.abs(local.x) <= halfW && Math.abs(local.y) <= halfH;
}

export function getZoneFacingPoint(point: Vec2, center: Vec2, angle: number): ArmorZone {
  const local = rotate(sub(point, center), -angle);
  if (Math.abs(local.x) >= Math.abs(local.y)) {
    return local.x >= 0 ? 'front' : 'rear';
  }
  return local.y >= 0 ? 'right' : 'left';
}

export interface OBBHit {
  t: number;
  hitPoint: Vec2;
  zone: ArmorZone;
  outwardNormalWorld: Vec2;
  impactAngleDeg: number;
}

/**
 * Intersects line segment p0 -> p1 with an oriented bounding box (OBB).
 * Local axes: +X = front, -X = rear, +Y = right, -Y = left.
 */
export function intersectSegmentOBB(
  p0: Vec2,
  p1: Vec2,
  center: Vec2,
  halfW: number,
  halfH: number,
  angle: number
): OBBHit | null {
  const localP0 = rotate(sub(p0, center), -angle);
  const localP1 = rotate(sub(p1, center), -angle);
  const d = sub(localP1, localP0);

  let tMin = 0;
  let tMax = 1;
  let hitZone: ArmorZone = 'front';
  let localNormal: Vec2 = { x: 1, y: 0 };

  // X slab (front / rear)
  if (Math.abs(d.x) < 1e-6) {
    if (localP0.x < -halfW || localP0.x > halfW) return null;
  } else {
    const invDx = 1 / d.x;
    let t1 = (-halfW - localP0.x) * invDx;
    let t2 = (halfW - localP0.x) * invDx;
    let z1: ArmorZone = 'rear';
    let n1: Vec2 = { x: -1, y: 0 };

    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      z1 = 'front';
      n1 = { x: 1, y: 0 };
    }

    if (t1 > tMin) {
      tMin = t1;
      hitZone = z1;
      localNormal = n1;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // Y slab (left / right)
  if (Math.abs(d.y) < 1e-6) {
    if (localP0.y < -halfH || localP0.y > halfH) return null;
  } else {
    const invDy = 1 / d.y;
    let t1 = (-halfH - localP0.y) * invDy;
    let t2 = (halfH - localP0.y) * invDy;
    let z1: ArmorZone = 'left';
    let n1: Vec2 = { x: 0, y: -1 };

    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      z1 = 'right';
      n1 = { x: 0, y: 1 };
    }

    if (t1 > tMin) {
      tMin = t1;
      hitZone = z1;
      localNormal = n1;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin < 0 || tMin > 1) return null;

  const hitPoint = add(p0, scale(sub(p1, p0), tMin));
  const outwardNormalWorld = normalize(rotate(localNormal, angle));
  const incomingDir = normalize(sub(p1, p0));
  const cosAngle = Math.max(0, Math.min(1, -dot(incomingDir, outwardNormalWorld)));
  const impactAngleDeg = Math.acos(cosAngle) * (180 / Math.PI);

  return {
    t: tMin,
    hitPoint,
    zone: hitZone,
    outwardNormalWorld,
    impactAngleDeg,
  };
}

export interface TankHitboxShape {
  pos: Vec2;
  halfW: number;
  halfH: number;
  hullAngle: number;
  turretHalfW: number;
  turretHalfH: number;
  turretAngle: number;
}

export interface TankSegmentHit extends OBBHit {
  component: ArmorComponent;
}

/**
 * Checks segment p0 -> p1 against turret OBB (oriented by turretAngle) and hull OBB (oriented by hullAngle).
 * If the segment intersects the turret (unless componentFilter === 'hull'), returns the turret hit;
 * otherwise returns the hull hit.
 */
export function intersectSegmentTank(
  p0: Vec2,
  p1: Vec2,
  tank: TankHitboxShape,
  options?: { componentFilter?: ArmorComponent }
): TankSegmentHit | null {
  const filter = options?.componentFilter;
  if (filter !== 'hull') {
    const turretHit = intersectSegmentOBB(
      p0,
      p1,
      tank.pos,
      tank.turretHalfW,
      tank.turretHalfH,
      tank.turretAngle
    );
    if (turretHit) {
      return { ...turretHit, component: 'turret' };
    }
  }

  if (filter !== 'turret') {
    const hullHit = intersectSegmentOBB(p0, p1, tank.pos, tank.halfW, tank.halfH, tank.hullAngle);
    if (hullHit) {
      return { ...hullHit, component: 'hull' };
    }
  }

  return null;
}

export interface RectHit {
  t: number;
  hitPoint: Vec2;
  normal: Vec2;
}

export function intersectSegmentRect(p0: Vec2, p1: Vec2, rect: Obstacle): RectHit | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let tMin = 0;
  let tMax = 1;
  let normal: Vec2 = { x: 0, y: -1 };

  if (Math.abs(dx) < 1e-6) {
    if (p0.x < rect.x || p0.x > rect.x + rect.w) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (rect.x - p0.x) * inv;
    let t2 = (rect.x + rect.w - p0.x) * inv;
    let n: Vec2 = { x: -1, y: 0 };
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = { x: 1, y: 0 };
    }
    if (t1 > tMin) {
      tMin = t1;
      normal = n;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-6) {
    if (p0.y < rect.y || p0.y > rect.y + rect.h) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (rect.y - p0.y) * inv;
    let t2 = (rect.y + rect.h - p0.y) * inv;
    let n: Vec2 = { x: 0, y: -1 };
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = { x: 0, y: 1 };
    }
    if (t1 > tMin) {
      tMin = t1;
      normal = n;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin < 0 || tMin > 1) return null;
  return {
    t: tMin,
    hitPoint: { x: p0.x + dx * tMin, y: p0.y + dy * tMin },
    normal,
  };
}

export function resolveCircleRect(pos: Vec2, radius: number, rect: Obstacle): Vec2 {
  const closestX = Math.max(rect.x, Math.min(pos.x, rect.x + rect.w));
  const closestY = Math.max(rect.y, Math.min(pos.y, rect.y + rect.h));
  const dx = pos.x - closestX;
  const dy = pos.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return pos;

  if (distSq < 1e-6) {
    const left = pos.x - rect.x;
    const right = rect.x + rect.w - pos.x;
    const top = pos.y - rect.y;
    const bottom = rect.y + rect.h - pos.y;
    const minEdge = Math.min(left, right, top, bottom);
    if (minEdge === left) return { x: rect.x - radius, y: pos.y };
    if (minEdge === right) return { x: rect.x + rect.w + radius, y: pos.y };
    if (minEdge === top) return { x: pos.x, y: rect.y - radius };
    return { x: pos.x, y: rect.y + rect.h + radius };
  }

  const dist = Math.sqrt(distSq);
  const push = radius - dist;
  return {
    x: pos.x + (dx / dist) * push,
    y: pos.y + (dy / dist) * push,
  };
}

export function resolveCircleOBB(
  pos: Vec2,
  radius: number,
  center: Vec2,
  halfW: number,
  halfH: number,
  angle: number
): Vec2 {
  const local = rotate(sub(pos, center), -angle);
  const resolvedLocal = resolveCircleRect(local, radius, {
    x: -halfW,
    y: -halfH,
    w: halfW * 2,
    h: halfH * 2,
  });
  return add(center, rotate(resolvedLocal, angle));
}
