import type { TankBlueprintId, TankEntity } from '../types';
import { createScaledShell, SHELLS } from './shells';
import type { ArmorMaterial, ArmorPlate, ArmorZone, ShellSpec, ShellType } from './types';

export interface CustomPlateOverride {
  nominalMm?: number;
  slopeDeg?: number;
  material?: ArmorMaterial;
  spacedMm?: number;
  eraCharges?: number;
}

export interface CustomShellOverride {
  caliberMm?: number;
  velocityMps?: number;
  basePenMm?: number;
  penDropPer100m?: number;
  normalizationDeg?: number;
  ricochetStartDeg?: number;
  autoRicochetDeg?: number;
  damage?: number;
  spallFactor?: number;
  splashRadius?: number;
}

export interface CustomTankOverride {
  maxHp?: number;
  caliberMm?: number;
  reloadSec?: number;
  moveSpeed?: number;
  penBonusMm?: number;
  damageScale?: number;
  armor?: Partial<Record<ArmorZone, CustomPlateOverride>>;
  turretArmor?: Partial<Record<ArmorZone, CustomPlateOverride>>;
}

export interface CustomRulesConfig {
  name: string;
  shells?: Partial<Record<ShellType, CustomShellOverride>>;
  tanks?: Partial<Record<TankBlueprintId, CustomTankOverride>>;
}

const VALID_SHELL_TYPES: ShellType[] = ['AP', 'APCR', 'HEAT', 'HE'];
const VALID_ZONES: ArmorZone[] = ['front', 'left', 'right', 'rear'];
const VALID_MATERIALS: ArmorMaterial[] = ['RHA', 'CAST', 'COMPOSITE'];
const VALID_TANK_IDS: TankBlueprintId[] = [
  'player_mbt',
  'enemy_light',
  'enemy_medium',
  'enemy_heavy',
  'enemy_td',
];

function clampNum(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

function sanitizePlateOverride(raw: unknown): CustomPlateOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: CustomPlateOverride = {};
  const nom = clampNum(r.nominalMm, 5, 450);
  if (nom !== undefined) out.nominalMm = Math.round(nom);
  const slope = clampNum(r.slopeDeg, 0, 80);
  if (slope !== undefined) out.slopeDeg = Math.round(slope);
  if (typeof r.material === 'string' && VALID_MATERIALS.includes(r.material as ArmorMaterial)) {
    out.material = r.material as ArmorMaterial;
  }
  const spaced = clampNum(r.spacedMm, 0, 150);
  if (spaced !== undefined) out.spacedMm = Math.round(spaced);
  const era = clampNum(r.eraCharges, 0, 6);
  if (era !== undefined) out.eraCharges = Math.round(era);
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeCustomRules(raw: unknown): CustomRulesConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name =
    typeof r.name === 'string' && r.name.trim().length > 0
      ? r.name.trim().slice(0, 48)
      : 'Кастомный пресет';

  const config: CustomRulesConfig = { name };

  if (r.shells && typeof r.shells === 'object') {
    const rawShells = r.shells as Record<string, unknown>;
    const shells: Partial<Record<ShellType, CustomShellOverride>> = {};
    for (const st of VALID_SHELL_TYPES) {
      const s = rawShells[st];
      if (!s || typeof s !== 'object') continue;
      const so = s as Record<string, unknown>;
      const override: CustomShellOverride = {};
      const cal = clampNum(so.caliberMm, 20, 203);
      if (cal !== undefined) override.caliberMm = Math.round(cal);
      const vel = clampNum(so.velocityMps, 250, 2000);
      if (vel !== undefined) override.velocityMps = Math.round(vel);
      const pen = clampNum(so.basePenMm, 10, 500);
      if (pen !== undefined) override.basePenMm = Math.round(pen);
      const drop = clampNum(so.penDropPer100m, 0, 100);
      if (drop !== undefined) override.penDropPer100m = Math.round(drop);
      const norm = clampNum(so.normalizationDeg, 0, 20);
      if (norm !== undefined) override.normalizationDeg = Math.round(norm);
      const ricoS = clampNum(so.ricochetStartDeg, 30, 89);
      if (ricoS !== undefined) override.ricochetStartDeg = Math.round(ricoS);
      const ricoA = clampNum(so.autoRicochetDeg, 35, 90);
      if (ricoA !== undefined) override.autoRicochetDeg = Math.max(override.ricochetStartDeg ?? 35, Math.round(ricoA));
      const dmg = clampNum(so.damage, 20, 1000);
      if (dmg !== undefined) override.damage = Math.round(dmg);
      const spall = clampNum(so.spallFactor, 0, 1);
      if (spall !== undefined) override.spallFactor = Number(spall.toFixed(2));
      const splash = clampNum(so.splashRadius, 0, 140);
      if (splash !== undefined) override.splashRadius = Math.round(splash);
      if (Object.keys(override).length > 0) shells[st] = override;
    }
    if (Object.keys(shells).length > 0) config.shells = shells;
  }

  if (r.tanks && typeof r.tanks === 'object') {
    const rawTanks = r.tanks as Record<string, unknown>;
    const tanks: Partial<Record<TankBlueprintId, CustomTankOverride>> = {};
    for (const tid of VALID_TANK_IDS) {
      const t = rawTanks[tid];
      if (!t || typeof t !== 'object') continue;
      const to = t as Record<string, unknown>;
      const override: CustomTankOverride = {};
      const hp = clampNum(to.maxHp, 150, 4000);
      if (hp !== undefined) override.maxHp = Math.round(hp);
      const cal = clampNum(to.caliberMm, 20, 203);
      if (cal !== undefined) override.caliberMm = Math.round(cal);
      const rel = clampNum(to.reloadSec, 0.4, 12);
      if (rel !== undefined) override.reloadSec = Number(rel.toFixed(2));
      const spd = clampNum(to.moveSpeed, 30, 260);
      if (spd !== undefined) override.moveSpeed = Math.round(spd);
      const penB = clampNum(to.penBonusMm, -150, 250);
      if (penB !== undefined) override.penBonusMm = Math.round(penB);
      const dmgS = clampNum(to.damageScale, 0.2, 3);
      if (dmgS !== undefined) override.damageScale = Number(dmgS.toFixed(2));

      if (to.armor && typeof to.armor === 'object') {
        const arm: Partial<Record<ArmorZone, CustomPlateOverride>> = {};
        for (const z of VALID_ZONES) {
          const p = sanitizePlateOverride((to.armor as Record<string, unknown>)[z]);
          if (p) arm[z] = p;
        }
        if (Object.keys(arm).length > 0) override.armor = arm;
      }

      if (to.turretArmor && typeof to.turretArmor === 'object') {
        const tarm: Partial<Record<ArmorZone, CustomPlateOverride>> = {};
        for (const z of VALID_ZONES) {
          const p = sanitizePlateOverride((to.turretArmor as Record<string, unknown>)[z]);
          if (p) tarm[z] = p;
        }
        if (Object.keys(tarm).length > 0) override.turretArmor = tarm;
      }

      if (Object.keys(override).length > 0) tanks[tid] = override;
    }
    if (Object.keys(tanks).length > 0) config.tanks = tanks;
  }

  return config;
}

export function applyPlateOverride(plate: ArmorPlate, override?: CustomPlateOverride): void {
  if (!override) return;
  if (override.nominalMm !== undefined) plate.nominalMm = override.nominalMm;
  if (override.slopeDeg !== undefined) plate.slopeDeg = override.slopeDeg;
  if (override.material !== undefined) plate.material = override.material;
  if (override.spacedMm !== undefined) plate.spacedMm = override.spacedMm;
  if (override.eraCharges !== undefined) {
    plate.maxEraCharges = override.eraCharges;
    plate.eraCharges = override.eraCharges;
  }
}

export function applyCustomRulesToTank(tank: TankEntity, rules?: CustomRulesConfig | null): void {
  const override = rules?.tanks?.[tank.blueprintId];
  if (!override) return;
  if (override.maxHp !== undefined) {
    tank.maxHp = override.maxHp;
    tank.hp = override.maxHp;
  }
  if (override.caliberMm !== undefined) tank.caliberMm = override.caliberMm;
  if (override.reloadSec !== undefined) {
    tank.reloadSec = override.reloadSec;
    tank.lastReloadDuration = override.reloadSec;
  }
  if (override.moveSpeed !== undefined) tank.moveSpeed = override.moveSpeed;
  if (override.penBonusMm !== undefined) tank.penBonusMm = override.penBonusMm;
  if (override.damageScale !== undefined) tank.damageScale = override.damageScale;

  if (override.armor) {
    for (const z of VALID_ZONES) {
      applyPlateOverride(tank.armor[z], override.armor[z]);
    }
  }
  if (override.turretArmor) {
    for (const z of VALID_ZONES) {
      applyPlateOverride(tank.turretArmor[z], override.turretArmor[z]);
    }
  }
}

export function resolveTankShell(
  tank: TankEntity,
  shellType: ShellType,
  rules?: CustomRulesConfig | null
): ShellSpec {
  const base = SHELLS[shellType];
  const sOverride = rules?.shells?.[shellType];
  const mergedBase: ShellSpec = sOverride ? { ...base, ...sOverride } : base;
  const caliber = sOverride?.caliberMm ?? tank.caliberMm;
  return createScaledShell(mergedBase, tank.penBonusMm, tank.damageScale, caliber);
}

export const BUILTIN_PRESETS: CustomRulesConfig[] = [
  {
    name: 'Стандарт PvP',
  },
  {
    name: 'Тяжёлый бункер (броня +35%)',
    tanks: {
      player_mbt: {
        maxHp: 1200,
        armor: { front: { nominalMm: 150, slopeDeg: 58, eraCharges: 4 } },
        turretArmor: { front: { nominalMm: 200, eraCharges: 3 } },
      },
      enemy_heavy: {
        maxHp: 1650,
        armor: { front: { nominalMm: 195, eraCharges: 4 } },
        turretArmor: { front: { nominalMm: 245, eraCharges: 3 } },
      },
    },
  },
  {
    name: 'Противокумулятивный щит (ДЗ + Композит)',
    tanks: {
      player_mbt: {
        armor: {
          front: { material: 'COMPOSITE', eraCharges: 4, spacedMm: 15 },
          left: { spacedMm: 25, eraCharges: 1 },
          right: { spacedMm: 25, eraCharges: 1 },
        },
      },
      enemy_medium: {
        armor: {
          front: { material: 'COMPOSITE', eraCharges: 3, spacedMm: 10 },
        },
      },
    },
  },
  {
    name: 'Стеклянные пушки (урон ×1.6, HP ×0.7)',
    tanks: {
      player_mbt: { maxHp: 660, damageScale: 1.6 },
      enemy_light: { maxHp: 450, damageScale: 1.2 },
      enemy_medium: { maxHp: 615, damageScale: 1.45 },
      enemy_heavy: { maxHp: 870, damageScale: 2.0 },
      enemy_td: { maxHp: 615, damageScale: 2.2 },
    },
  },
];
