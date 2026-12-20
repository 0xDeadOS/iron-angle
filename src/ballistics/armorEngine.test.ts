import { describe, expect, it } from 'vitest';
import {
  computeEffectiveArmorMm,
  computeEffectivePenetration,
  evaluateArmorHit,
  previewAimShot,
} from './armorEngine';
import { SHELLS } from './shells';
import type { ArmorPlate, ModuleType } from './types';

const FULL_MODULES: Record<ModuleType, number> = {
  ammoRack: 100,
  engine: 100,
  gun: 100,
  tracks: 100,
};

function makePlate(overrides: Partial<ArmorPlate> = {}): ArmorPlate {
  return {
    zone: 'front',
    nominalMm: 100,
    slopeDeg: 0,
    material: 'RHA',
    spacedMm: 0,
    eraCharges: 0,
    maxEraCharges: 0,
    integrity: 1,
    ...overrides,
  };
}

// Deterministic rng returning 0.5 -> penVariance = 1.0
const midRng = () => 0.5;

describe('armorEngine', () => {
  it('penetrates flat 100mm RHA with AP at 0m', () => {
    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 0,
        impactAngleDeg: 0,
        plate: makePlate({ nominalMm: 100, slopeDeg: 0 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );

    expect(result.outcome).toBe('PENETRATION');
    expect(result.effectiveArmorMm).toBe(100);
    expect(result.hpDamage).toBeGreaterThan(0);
  });

  it('doubles effective thickness at 60° effective angle and blocks marginal shots', () => {
    const plate = makePlate({ nominalMm: 100, slopeDeg: 0 });
    // AP has 5° normalization, so impact at 65° -> 60° effective angle -> 200mm effective armor
    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 0,
        impactAngleDeg: 65,
        plate,
        targetModules: FULL_MODULES,
      },
      () => 0.99 // avoid ricochet roll between 60 and 70 deg? Wait: rng=0.99 gives chance 0.5 < 0.99 -> no ricochet
    );

    expect(result.effectiveAngleDeg).toBe(60);
    expect(result.effectiveArmorMm).toBe(200);
    expect(result.outcome).toBe('NON_PENETRATION');
    expect(result.hpDamage).toBe(0);
  });

  it('auto-ricochets AP at >= 70° and HEAT at >= 85°', () => {
    const apResult = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 100,
        impactAngleDeg: 72,
        plate: makePlate({ nominalMm: 100 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );
    expect(apResult.outcome).toBe('RICOCHET');
    expect(apResult.hpDamage).toBe(0);

    const heatNoAuto = evaluateArmorHit(
      {
        shell: SHELLS.HEAT,
        distanceMeters: 100,
        impactAngleDeg: 72,
        plate: makePlate({ nominalMm: 40 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );
    expect(heatNoAuto.outcome).not.toBe('RICOCHET');

    const heatAuto = evaluateArmorHit(
      {
        shell: SHELLS.HEAT,
        distanceMeters: 100,
        impactAngleDeg: 86,
        plate: makePlate({ nominalMm: 40 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );
    expect(heatAuto.outcome).toBe('RICOCHET');
  });

  it('applies 3x caliber overmatch to defeat auto-ricochet on thin angled armor', () => {
    // 105mm shell vs 30mm plate => 105 >= 3 * 30 = 90 => overmatch tier 3
    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 100,
        impactAngleDeg: 75,
        plate: makePlate({ nominalMm: 30, slopeDeg: 0 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );

    expect(result.overmatchTier).toBe(3);
    expect(result.outcome).toBe('PENETRATION');
    expect(result.normalizationAppliedDeg).toBe(10); // 5° * 2
  });

  it('APCR loses penetration over 400m while HEAT stays constant', () => {
    const apcrClose = computeEffectivePenetration(SHELLS.APCR, 0);
    const apcrFar = computeEffectivePenetration(SHELLS.APCR, 400);
    const heatClose = computeEffectivePenetration(SHELLS.HEAT, 0);
    const heatFar = computeEffectivePenetration(SHELLS.HEAT, 400);

    expect(apcrClose).toBe(230);
    expect(apcrFar).toBe(102);
    expect(heatClose).toBe(210);
    expect(heatFar).toBe(210);
  });

  it('ERA triggers and blocks HEAT penetration', () => {
    const plate = makePlate({ nominalMm: 120, slopeDeg: 0, eraCharges: 2, maxEraCharges: 2 });
    const result = evaluateArmorHit(
      {
        shell: SHELLS.HEAT,
        distanceMeters: 100,
        impactAngleDeg: 0,
        plate,
        targetModules: FULL_MODULES,
      },
      midRng
    );

    expect(result.eraTriggered).toBe(true);
    expect(result.outcome).toBe('ERA_BLOCKED');
    expect(result.rolledPenetrationMm).toBeLessThan(result.rawPenetrationMm);
    expect(result.hpDamage).toBe(0);
  });

  it('HE never ricochets and deals splash damage on non-penetration', () => {
    const result = evaluateArmorHit(
      {
        shell: SHELLS.HE,
        distanceMeters: 150,
        impactAngleDeg: 82,
        plate: makePlate({ nominalMm: 120, slopeDeg: 45 }),
        targetModules: FULL_MODULES,
      },
      midRng
    );

    expect(result.outcome).toBe('HE_SPLASH');
    expect(result.hpDamage).toBeGreaterThanOrEqual(15);
  });

  it('composite and spaced armor provide extra protection against HEAT', () => {
    const compPlate = makePlate({
      nominalMm: 100,
      slopeDeg: 0,
      material: 'COMPOSITE',
      spacedMm: 25,
    });

    const vsAP = computeEffectiveArmorMm(compPlate, SHELLS.AP, 0);
    const vsHEAT = computeEffectiveArmorMm(compPlate, SHELLS.HEAT, 0);

    expect(vsHEAT).toBeGreaterThan(vsAP * 1.4);
  });

  it('previewAimShot classifies verdicts accurately', () => {
    const plate = makePlate({ nominalMm: 100, slopeDeg: 0 });
    const penPreview = previewAimShot(SHELLS.AP, 50, 0, plate);
    expect(penPreview.verdict).toBe('PEN');

    const ricoPreview = previewAimShot(SHELLS.AP, 50, 75, plate);
    expect(ricoPreview.verdict).toBe('RICOCHET');

    const nonPenPreview = previewAimShot(SHELLS.AP, 50, 65, makePlate({ nominalMm: 120 }));
    expect(nonPenPreview.verdict).toBe('NON_PEN');
  });
});
