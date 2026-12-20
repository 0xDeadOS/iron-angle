import { intersectSegmentOBB, rotate } from '../geometry';
import type { Vec2 } from '../types';
import type { ArmorComponent, ModuleHitDetail, ModuleType, ShellSpec } from './types';

export interface TankGeometryLike {
  pos: Vec2;
  hullAngle: number;
  turretAngle: number;
  halfW: number;
  halfH: number;
  turretHalfW: number;
  turretHalfH: number;
  modules: Record<ModuleType, number>;
}

export interface InternalModuleBox {
  id: string;
  module: ModuleType;
  label: string;
  component: ArmorComponent;
  center: Vec2;
  angle: number;
  halfW: number;
  halfH: number;
}

export interface SpallRay {
  from: Vec2;
  to: Vec2;
  isCore: boolean;
  hitModule: ModuleType | null;
}

export interface SpallTraceResult {
  coneSpreadDeg: number;
  coneLength: number;
  rays: SpallRay[];
  moduleHits: ModuleHitDetail[];
}

export function getTankInternalModulesWorld(tank: TankGeometryLike): InternalModuleBox[] {
  const hullBoxes: Array<{
    id: string;
    module: ModuleType;
    label: string;
    cx: number;
    cy: number;
    hw: number;
    hh: number;
  }> = [
    {
      id: 'track_l',
      module: 'tracks',
      label: 'ГУС',
      cx: 0,
      cy: -tank.halfH * 0.84,
      hw: tank.halfW * 0.92,
      hh: tank.halfH * 0.18,
    },
    {
      id: 'track_r',
      module: 'tracks',
      label: 'ГУС',
      cx: 0,
      cy: tank.halfH * 0.84,
      hw: tank.halfW * 0.92,
      hh: tank.halfH * 0.18,
    },
    {
      id: 'engine_hull',
      module: 'engine',
      label: 'ДВ',
      cx: -tank.halfW * 0.56,
      cy: 0,
      hw: tank.halfW * 0.34,
      hh: tank.halfH * 0.5,
    },
    {
      id: 'ammo_hull',
      module: 'ammoRack',
      label: 'БК',
      cx: tank.halfW * 0.12,
      cy: 0,
      hw: tank.halfW * 0.24,
      hh: tank.halfH * 0.42,
    },
  ];

  const turretBoxes: Array<{
    id: string;
    module: ModuleType;
    label: string;
    cx: number;
    cy: number;
    hw: number;
    hh: number;
  }> = [
    {
      id: 'gun_breech',
      module: 'gun',
      label: 'ОР',
      cx: tank.turretHalfW * 0.42,
      cy: 0,
      hw: tank.turretHalfW * 0.46,
      hh: tank.turretHalfH * 0.36,
    },
    {
      id: 'ammo_turret',
      module: 'ammoRack',
      label: 'БК',
      cx: -tank.turretHalfW * 0.44,
      cy: 0,
      hw: tank.turretHalfW * 0.36,
      hh: tank.turretHalfH * 0.46,
    },
  ];

  const result: InternalModuleBox[] = [];

  for (const b of hullBoxes) {
    const offset = rotate({ x: b.cx, y: b.cy }, tank.hullAngle);
    result.push({
      id: b.id,
      module: b.module,
      label: b.label,
      component: 'hull',
      center: { x: tank.pos.x + offset.x, y: tank.pos.y + offset.y },
      angle: tank.hullAngle,
      halfW: b.hw,
      halfH: b.hh,
    });
  }

  for (const b of turretBoxes) {
    const offset = rotate({ x: b.cx, y: b.cy }, tank.turretAngle);
    result.push({
      id: b.id,
      module: b.module,
      label: b.label,
      component: 'turret',
      center: { x: tank.pos.x + offset.x, y: tank.pos.y + offset.y },
      angle: tank.turretAngle,
      halfW: b.hw,
      halfH: b.hh,
    });
  }

  return result;
}

export function getSpallConeSpreadDeg(shell: ShellSpec): number {
  switch (shell.type) {
    case 'APCR':
      return 13;
    case 'AP':
      return 18;
    case 'HEAT':
      return 24;
    case 'HE':
      return 34;
  }
}

export function traceSpallCone(
  entryPos: Vec2,
  shotDir: Vec2,
  shell: ShellSpec,
  residualPenMm: number,
  tank: TankGeometryLike,
  rng: () => number = Math.random,
  component?: ArmorComponent
): SpallTraceResult {
  const dirLen = Math.hypot(shotDir.x, shotDir.y) || 1;
  const baseDir = { x: shotDir.x / dirLen, y: shotDir.y / dirLen };

  const coneSpreadDeg = getSpallConeSpreadDeg(shell);
  const spreadRad = (coneSpreadDeg * Math.PI) / 180;
  const penRatio = Math.max(0.25, Math.min(1.15, residualPenMm / 160));
  const coneLength = 22 + penRatio * tank.halfW * 1.55;

  const allBoxes = getTankInternalModulesWorld(tank);
  const boxes =
    component === 'hull'
      ? allBoxes.filter((b) => b.component === 'hull')
      : component === 'turret'
        ? allBoxes.filter((b) => b.component === 'turret' || b.id === 'ammo_hull')
        : allBoxes;
  const rayOffsets = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1];

  const rays: SpallRay[] = [];
  const damageTotals = new Map<ModuleType, number>();

  for (const mult of rayOffsets) {
    const isCore = mult === 0;
    const angle = mult * spreadRad;
    const dir = rotate(baseDir, angle);
    const rayLen = isCore ? coneLength : coneLength * (0.72 + (1 - Math.abs(mult)) * 0.25);
    const end = {
      x: entryPos.x + dir.x * rayLen,
      y: entryPos.y + dir.y * rayLen,
    };

    let bestHit: { module: ModuleType; t: number; point: Vec2 } | null = null;
    for (const box of boxes) {
      if (tank.modules[box.module] <= 0) continue;
      const hit = intersectSegmentOBB(entryPos, end, box.center, box.halfW, box.halfH, box.angle);
      if (hit && (!bestHit || hit.t < bestHit.t)) {
        bestHit = { module: box.module, t: hit.t, point: hit.hitPoint };
      }
    }

    if (bestHit) {
      rays.push({
        from: entryPos,
        to: bestHit.point,
        isCore,
        hitModule: bestHit.module,
      });
      const baseFragDmg = isCore
        ? 22 + shell.spallFactor * 16 + rng() * 10
        : 6 + shell.spallFactor * 7 + rng() * 5;
      damageTotals.set(
        bestHit.module,
        (damageTotals.get(bestHit.module) ?? 0) + baseFragDmg
      );
    } else {
      rays.push({
        from: entryPos,
        to: end,
        isCore,
        hitModule: null,
      });
    }
  }

  const moduleHits: ModuleHitDetail[] = Array.from(damageTotals.entries())
    .map(([module, raw]) => ({
      module,
      damage: Math.min(85, Math.max(10, Math.round(raw))),
    }))
    .sort((a, b) => b.damage - a.damage);

  return {
    coneSpreadDeg,
    coneLength,
    rays,
    moduleHits,
  };
}
