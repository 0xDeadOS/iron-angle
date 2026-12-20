import type {
  AimPreview,
  AimVerdict,
  ArmorMaterial,
  ArmorPlate,
  ArmorZone,
  ImpactContext,
  ModuleType,
  PenetrationResult,
  ShellSpec,
} from './types';

export const MATERIAL_MULTIPLIERS: Record<ArmorMaterial, number> = {
  RHA: 1.0,
  CAST: 0.94,
  COMPOSITE: 1.05,
};

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function computeEffectivePenetration(shell: ShellSpec, distanceMeters: number): number {
  const dist = Math.max(0, distanceMeters);
  return Math.max(5, shell.basePenMm - (dist / 100) * shell.penDropPer100m);
}

/**
 * Combines horizontal impact angle (0..90) and vertical plate construction slope (0..90)
 * using 3D normal dot product: cos(total) = cos(h) * cos(s).
 */
export function combineAnglesDeg(horizontalDeg: number, slopeDeg: number): number {
  const h = clamp(Math.abs(horizontalDeg), 0, 89.9) * DEG_TO_RAD;
  const s = clamp(Math.abs(slopeDeg), 0, 89.9) * DEG_TO_RAD;
  const cosTotal = clamp(Math.cos(h) * Math.cos(s), 0.001, 1);
  return clamp(Math.acos(cosTotal) * RAD_TO_DEG, 0, 89.9);
}

export function computeOvermatchTier(shell: ShellSpec, nominalMm: number): 0 | 2 | 3 {
  if (shell.type !== 'AP' && shell.type !== 'APCR') return 0;
  if (nominalMm <= 0) return 3;
  if (shell.caliberMm >= 3 * nominalMm) return 3;
  if (shell.caliberMm >= 2 * nominalMm) return 2;
  return 0;
}

export function computeEffectiveArmorMm(
  plate: ArmorPlate,
  shell: ShellSpec,
  effectiveAngleDeg: number
): number {
  const baseMult = MATERIAL_MULTIPLIERS[plate.material];
  const integrity = clamp(plate.integrity, 0.65, 1.0);
  const cosEff = Math.max(0.08, Math.cos(clamp(effectiveAngleDeg, 0, 85.4) * DEG_TO_RAD));

  let armor = (plate.nominalMm * baseMult * integrity) / cosEff;

  if (shell.type === 'HEAT') {
    if (plate.material === 'COMPOSITE') {
      armor *= 1.45;
    }
    if (plate.spacedMm > 0) {
      armor += plate.spacedMm * 1.6;
    }
  } else if (plate.spacedMm > 0) {
    armor += plate.spacedMm * 0.35;
  }

  return Math.round(armor);
}

function pickModuleForZone(zone: ArmorZone, rng: () => number): ModuleType {
  const r = rng();
  if (zone === 'front') {
    return r < 0.65 ? 'gun' : 'ammoRack';
  }
  if (zone === 'rear') {
    return r < 0.72 ? 'engine' : 'ammoRack';
  }
  // left / right sides
  return r < 0.55 ? 'tracks' : 'ammoRack';
}

export function evaluateArmorHit(
  ctx: ImpactContext,
  rng: () => number = Math.random
): PenetrationResult {
  const { shell, distanceMeters, impactAngleDeg, plate } = ctx;
  const horizontalAngleDeg = clamp(Math.abs(impactAngleDeg), 0, 89.9);
  const totalImpactAngleDeg = combineAnglesDeg(horizontalAngleDeg, plate.slopeDeg);
  const overmatchTier = computeOvermatchTier(shell, plate.nominalMm);

  const rawPenetrationMm = Math.round(computeEffectivePenetration(shell, distanceMeters));

  // Normalization with overmatch bonus
  let normMultiplier = 1;
  if (overmatchTier === 3) normMultiplier = 2.0;
  else if (overmatchTier === 2) normMultiplier = 1.5;

  const normalizationAppliedDeg = Math.min(
    totalImpactAngleDeg,
    shell.normalizationDeg * normMultiplier
  );
  const effectiveAngleDeg = Math.max(0, totalImpactAngleDeg - normalizationAppliedDeg);

  // 1. Ricochet check (skipped for HE and 3x caliber overmatch)
  if (shell.type !== 'HE' && overmatchTier < 3) {
    if (totalImpactAngleDeg >= shell.autoRicochetDeg) {
      return {
        outcome: 'RICOCHET',
        zone: plate.zone,
        nominalArmorMm: plate.nominalMm,
        plateSlopeDeg: plate.slopeDeg,
        horizontalAngleDeg: Math.round(horizontalAngleDeg),
        totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
        normalizationAppliedDeg: Math.round(normalizationAppliedDeg),
        effectiveAngleDeg: Math.round(effectiveAngleDeg),
        effectiveArmorMm: computeEffectiveArmorMm(plate, shell, effectiveAngleDeg),
        rawPenetrationMm,
        rolledPenetrationMm: rawPenetrationMm,
        overmatchTier,
        eraTriggered: false,
        hpDamage: 0,
        moduleDamaged: null,
        moduleDamageAmount: 0,
        ricochetAngleDeg: Math.round(totalImpactAngleDeg),
      };
    }

    if (totalImpactAngleDeg > shell.ricochetStartDeg) {
      const span = Math.max(1, shell.autoRicochetDeg - shell.ricochetStartDeg);
      const ricochetChance = (totalImpactAngleDeg - shell.ricochetStartDeg) / span;
      if (rng() < ricochetChance) {
        return {
          outcome: 'RICOCHET',
          zone: plate.zone,
          nominalArmorMm: plate.nominalMm,
          plateSlopeDeg: plate.slopeDeg,
          horizontalAngleDeg: Math.round(horizontalAngleDeg),
          totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
          normalizationAppliedDeg: Math.round(normalizationAppliedDeg),
          effectiveAngleDeg: Math.round(effectiveAngleDeg),
          effectiveArmorMm: computeEffectiveArmorMm(plate, shell, effectiveAngleDeg),
          rawPenetrationMm,
          rolledPenetrationMm: rawPenetrationMm,
          overmatchTier,
          eraTriggered: false,
          hpDamage: 0,
          moduleDamaged: null,
          moduleDamageAmount: 0,
          ricochetAngleDeg: Math.round(totalImpactAngleDeg),
        };
      }
    }
  }

  // 2. Effective armor calculation
  const effectiveArmorMm = computeEffectiveArmorMm(plate, shell, effectiveAngleDeg);

  // 3. ERA check
  let eraTriggered = false;
  let penAfterEra = rawPenetrationMm;
  if (plate.eraCharges > 0) {
    eraTriggered = true;
    if (shell.type === 'HEAT') {
      penAfterEra = rawPenetrationMm * 0.45; // -55% penetration vs ERA
    } else if (shell.type === 'AP' || shell.type === 'APCR') {
      penAfterEra = rawPenetrationMm * 0.78; // -22% penetration vs ERA
    }
    // HE triggers ERA too but still evaluates splash normally
  }

  // 4. Penetration roll (±8%)
  const penVariance = 0.92 + rng() * 0.16;
  const rolledPenetrationMm = Math.round(penAfterEra * penVariance);
  const rolledRawNoEra = Math.round(rawPenetrationMm * penVariance);

  // 5. Penetration check
  if (rolledPenetrationMm >= effectiveArmorMm) {
    const dmgVariance = 0.94 + rng() * 0.12;
    const hpDamage = Math.round(shell.damage * dmgVariance);
    let moduleDamaged: ModuleType | null = null;
    let moduleDamageAmount = 0;

    if (rng() < 0.35 + shell.spallFactor * 0.45) {
      moduleDamaged = pickModuleForZone(plate.zone, rng);
      moduleDamageAmount = Math.round(24 + rng() * 22);
    }

    return {
      outcome: 'PENETRATION',
      zone: plate.zone,
      nominalArmorMm: plate.nominalMm,
      plateSlopeDeg: plate.slopeDeg,
      horizontalAngleDeg: Math.round(horizontalAngleDeg),
      totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
      normalizationAppliedDeg: Math.round(normalizationAppliedDeg),
      effectiveAngleDeg: Math.round(effectiveAngleDeg),
      effectiveArmorMm,
      rawPenetrationMm,
      rolledPenetrationMm,
      overmatchTier,
      eraTriggered,
      hpDamage,
      moduleDamaged,
      moduleDamageAmount,
      ricochetAngleDeg: null,
    };
  }

  // 6. HE Splash on non-penetration
  if (shell.type === 'HE') {
    const hpDamage = Math.max(
      15,
      Math.round(shell.damage * 0.45 * clamp(1 - plate.nominalMm / 260, 0.15, 1))
    );
    let moduleDamaged: ModuleType | null = null;
    let moduleDamageAmount = 0;
    if (rng() < 0.65) {
      moduleDamaged = rng() < 0.55 ? 'tracks' : 'gun';
      moduleDamageAmount = Math.round(18 + rng() * 18);
    }

    return {
      outcome: 'HE_SPLASH',
      zone: plate.zone,
      nominalArmorMm: plate.nominalMm,
      plateSlopeDeg: plate.slopeDeg,
      horizontalAngleDeg: Math.round(horizontalAngleDeg),
      totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
      normalizationAppliedDeg: 0,
      effectiveAngleDeg: Math.round(effectiveAngleDeg),
      effectiveArmorMm,
      rawPenetrationMm,
      rolledPenetrationMm,
      overmatchTier: 0,
      eraTriggered,
      hpDamage,
      moduleDamaged,
      moduleDamageAmount,
      ricochetAngleDeg: null,
    };
  }

  // 7. ERA blocked vs standard non-penetration
  const eraCausedBlock = eraTriggered && shell.type === 'HEAT' && rolledRawNoEra >= effectiveArmorMm;
  return {
    outcome: eraCausedBlock ? 'ERA_BLOCKED' : 'NON_PENETRATION',
    zone: plate.zone,
    nominalArmorMm: plate.nominalMm,
    plateSlopeDeg: plate.slopeDeg,
    horizontalAngleDeg: Math.round(horizontalAngleDeg),
    totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
    normalizationAppliedDeg: Math.round(normalizationAppliedDeg),
    effectiveAngleDeg: Math.round(effectiveAngleDeg),
    effectiveArmorMm,
    rawPenetrationMm,
    rolledPenetrationMm,
    overmatchTier,
    eraTriggered,
    hpDamage: 0,
    moduleDamaged: null,
    moduleDamageAmount: 0,
    ricochetAngleDeg: null,
  };
}

export function previewAimShot(
  shell: ShellSpec,
  distanceMeters: number,
  horizontalAngleDeg: number,
  plate: ArmorPlate
): AimPreview {
  const hAngle = clamp(Math.abs(horizontalAngleDeg), 0, 89.9);
  const totalImpactAngleDeg = combineAnglesDeg(hAngle, plate.slopeDeg);
  const overmatchTier = computeOvermatchTier(shell, plate.nominalMm);
  const normMult = overmatchTier === 3 ? 2 : overmatchTier === 2 ? 1.5 : 1;
  const effAngle = Math.max(0, totalImpactAngleDeg - shell.normalizationDeg * normMult);
  const effectiveArmorMm = computeEffectiveArmorMm(plate, shell, effAngle);
  const eraActive = plate.eraCharges > 0;

  let expectedPenMm = computeEffectivePenetration(shell, distanceMeters);
  if (eraActive) {
    if (shell.type === 'HEAT') expectedPenMm *= 0.45;
    else if (shell.type === 'AP' || shell.type === 'APCR') expectedPenMm *= 0.78;
  }
  expectedPenMm = Math.round(expectedPenMm);

  const willAutoRicochet =
    shell.type !== 'HE' && overmatchTier < 3 && totalImpactAngleDeg >= shell.autoRicochetDeg;

  let verdict: AimVerdict;
  if (willAutoRicochet) {
    verdict = 'RICOCHET';
  } else if (expectedPenMm >= effectiveArmorMm * 1.08) {
    verdict = 'PEN';
  } else if (expectedPenMm >= effectiveArmorMm * 0.92) {
    verdict = 'BORDERLINE';
  } else if (shell.type === 'HE') {
    verdict = 'SPLASH';
  } else {
    verdict = 'NON_PEN';
  }

  return {
    zone: plate.zone,
    distanceMeters: Math.round(distanceMeters),
    horizontalAngleDeg: Math.round(hAngle),
    totalImpactAngleDeg: Math.round(totalImpactAngleDeg),
    effectiveArmorMm,
    expectedPenMm,
    overmatchTier,
    willAutoRicochet,
    eraActive,
    verdict,
  };
}
