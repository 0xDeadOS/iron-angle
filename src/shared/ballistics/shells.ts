import type { ShellSpec, ShellType } from './types';

export const SHELLS: Record<ShellType, ShellSpec> = {
  AP: {
    type: 'AP',
    nameRu: 'Бронебойный',
    shortRu: 'ББ',
    caliberMm: 105,
    velocityMps: 950,
    basePenMm: 175,
    penDropPer100m: 14,
    normalizationDeg: 5,
    ricochetStartDeg: 60,
    autoRicochetDeg: 70,
    damage: 240,
    spallFactor: 0.45,
    splashRadius: 0,
    color: '#fbbf24',
    descriptionRu: 'Нормализация 5°, хороший урон',
  },
  APCR: {
    type: 'APCR',
    nameRu: 'Подкалиберный',
    shortRu: 'БП',
    caliberMm: 105,
    velocityMps: 1320,
    basePenMm: 230,
    penDropPer100m: 32,
    normalizationDeg: 2,
    ricochetStartDeg: 60,
    autoRicochetDeg: 70,
    damage: 175,
    spallFactor: 0.25,
    splashRadius: 0,
    color: '#38bdf8',
    descriptionRu: 'Макс. пробитие вблизи, спад на дистанции',
  },
  HEAT: {
    type: 'HEAT',
    nameRu: 'Кумулятивный',
    shortRu: 'КС',
    caliberMm: 105,
    velocityMps: 800,
    basePenMm: 210,
    penDropPer100m: 0,
    normalizationDeg: 0,
    ricochetStartDeg: 78,
    autoRicochetDeg: 85,
    damage: 210,
    spallFactor: 0.3,
    splashRadius: 0,
    color: '#fb923c',
    descriptionRu: 'Без спада, слаб против ДЗ и композита',
  },
  HE: {
    type: 'HE',
    nameRu: 'Осколочно-фугасный',
    shortRu: 'ОФ',
    caliberMm: 105,
    velocityMps: 720,
    basePenMm: 52,
    penDropPer100m: 0,
    normalizationDeg: 0,
    ricochetStartDeg: 90,
    autoRicochetDeg: 90,
    damage: 340,
    spallFactor: 0.85,
    splashRadius: 55,
    color: '#f87171',
    descriptionRu: 'Без рикошета, сплеш-урон по броне и модулям',
  },
};

export const SHELL_ORDER: ShellType[] = ['AP', 'APCR', 'HEAT', 'HE'];

export function createScaledShell(
  base: ShellSpec,
  penBonusMm = 0,
  damageScale = 1,
  caliberMm?: number
): ShellSpec {
  const effectiveCaliber = caliberMm ?? base.caliberMm;
  const splashScale = base.splashRadius > 0 ? effectiveCaliber / 105 : 1;
  return {
    ...base,
    caliberMm: Math.max(20, Math.round(effectiveCaliber)),
    basePenMm: Math.max(10, Math.round(base.basePenMm + penBonusMm)),
    damage: Math.max(10, Math.round(base.damage * damageScale)),
    splashRadius: base.splashRadius > 0 ? Math.max(20, Math.round(base.splashRadius * splashScale)) : 0,
  };
}
