import { describe, expect, it } from 'vitest';
import {
  computeEffectiveArmorMm,
  computeEffectivePenetration,
  evaluateArmorHit,
  evaluateHeSplash,
  previewAimShot,
} from './armorEngine';
import { createScaledShell, SHELLS } from './shells';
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
    expect(result.component).toBe('hull');
    expect(result.effectiveArmorMm).toBe(100);
    expect(result.hpDamage).toBeGreaterThan(0);
  });

  it('doubles effective thickness at 60° effective angle and blocks marginal shots', () => {
    const plate = makePlate({ nominalMm: 100, slopeDeg: 0 });
    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 0,
        impactAngleDeg: 65,
        plate,
        targetModules: FULL_MODULES,
      },
      () => 0.99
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
    expect(result.normalizationAppliedDeg).toBe(10);
  });

  it('differentiates 76mm vs 130mm guns on 2x/3x caliber overmatch against 40mm armor', () => {
    const plate40 = makePlate({ nominalMm: 40, slopeDeg: 0 });
    const shell76 = createScaledShell(SHELLS.AP, -15, 0.72, 76);
    const shell130 = createScaledShell(SHELLS.AP, 32, 1.45, 130);

    // 76mm vs 40mm -> 76 < 80 -> tier 0 -> auto-ricochet at 74°
    const res76 = evaluateArmorHit(
      {
        shell: shell76,
        distanceMeters: 100,
        impactAngleDeg: 74,
        plate: plate40,
        targetModules: FULL_MODULES,
      },
      midRng
    );
    expect(res76.overmatchTier).toBe(0);
    expect(res76.outcome).toBe('RICOCHET');

    // 130mm vs 40mm -> 130 >= 120 -> tier 3 -> no ricochet, penetrates!
    const res130 = evaluateArmorHit(
      {
        shell: shell130,
        distanceMeters: 100,
        impactAngleDeg: 74,
        plate: plate40,
        targetModules: FULL_MODULES,
      },
      midRng
    );
    expect(res130.overmatchTier).toBe(3);
    expect(res130.outcome).toBe('PENETRATION');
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

  it('evaluateHeSplash scales damage by distance and ignores targets outside splashRadius', () => {
    const plate = makePlate({ zone: 'left', nominalMm: 60, slopeDeg: 10 });
    const closeSplash = evaluateHeSplash(SHELLS.HE, 8, plate, midRng, 'hull', FULL_MODULES);
    const farSplash = evaluateHeSplash(SHELLS.HE, 45, plate, midRng, 'hull', FULL_MODULES);
    const outOfRange = evaluateHeSplash(
      SHELLS.HE,
      SHELLS.HE.splashRadius + 5,
      plate,
      midRng,
      'hull',
      FULL_MODULES
    );

    expect(closeSplash.outcome).toBe('HE_SPLASH');
    expect(farSplash.outcome).toBe('HE_SPLASH');
    expect(closeSplash.hpDamage).toBeGreaterThan(farSplash.hpDamage);
    expect(outOfRange.outcome).toBe('NON_PENETRATION');
    expect(outOfRange.hpDamage).toBe(0);
  });

  it('skips destroyed targetModules (0%) and selects an intact module or null', () => {
    const brokenGunAndTracks: Record<ModuleType, number> = {
      ammoRack: 100,
      engine: 100,
      gun: 0,
      tracks: 0,
    };

    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 50,
        impactAngleDeg: 0,
        plate: makePlate({ zone: 'front', nominalMm: 80 }),
        targetModules: brokenGunAndTracks,
        component: 'turret',
      },
      () => 0.1 // would normally roll 'gun' on turret front, but gun is 0
    );

    expect(result.component).toBe('turret');
    expect(result.outcome).toBe('PENETRATION');
    expect(result.moduleDamaged).toBe('ammoRack');

    const allBroken: Record<ModuleType, number> = {
      ammoRack: 0,
      engine: 0,
      gun: 0,
      tracks: 0,
    };
    const noModResult = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 50,
        impactAngleDeg: 0,
        plate: makePlate({ zone: 'front', nominalMm: 80 }),
        targetModules: allBroken,
      },
      () => 0.1
    );
    expect(noModResult.moduleDamaged).toBeNull();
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

  it('previewAimShot classifies verdicts and propagates component & caliber', () => {
    const plate = makePlate({ nominalMm: 100, slopeDeg: 0 });
    const penPreview = previewAimShot(SHELLS.AP, 50, 0, plate, 'turret');
    expect(penPreview.verdict).toBe('PEN');
    expect(penPreview.component).toBe('turret');
    expect(penPreview.caliberMm).toBe(105);

    const ricoPreview = previewAimShot(SHELLS.AP, 50, 75, plate);
    expect(ricoPreview.verdict).toBe('RICOCHET');

    const nonPenPreview = previewAimShot(SHELLS.AP, 50, 65, makePlate({ nominalMm: 120 }));
    expect(nonPenPreview.verdict).toBe('NON_PEN');
  });
});
