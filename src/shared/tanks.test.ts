import { describe, expect, it } from 'vitest';
import type { ArmorPlate, ArmorZone } from './ballistics/types';
import { ALL_TANK_IDS, createTank, TANK_BLUEPRINTS } from './tanks';

const ZONES: ArmorZone[] = ['front', 'left', 'right', 'rear'];

function assertValidPlate(plate: ArmorPlate, expectedZone: ArmorZone) {
  expect(plate.zone).toBe(expectedZone);
  expect(plate.nominalMm).toBeGreaterThan(0);
  expect(plate.slopeDeg).toBeGreaterThanOrEqual(0);
  expect(plate.slopeDeg).toBeLessThan(85);
  expect(plate.eraCharges).toBe(plate.maxEraCharges);
  expect(plate.integrity).toBe(1);
}

describe('tanks', () => {
  it('defines valid hull and turret armor plates and distinct calibers for all 5 classes', () => {
    const calibers = new Set<number>();

    for (const id of ALL_TANK_IDS) {
      const bp = TANK_BLUEPRINTS[id];
      expect(bp.maxHp).toBeGreaterThan(300);
      expect(bp.turretHalfW).toBeGreaterThan(0);
      expect(bp.turretHalfH).toBeGreaterThan(0);
      expect(bp.turretHalfW).toBeLessThan(bp.halfW);
      expect(bp.turretHalfH).toBeLessThan(bp.halfH);
      calibers.add(bp.caliberMm);

      for (const z of ZONES) {
        assertValidPlate(bp.armor[z], z);
        assertValidPlate(bp.turretArmor[z], z);
      }

      const instance = createTank(id, { x: 100, y: 100 }, 0, true);
      expect(instance.caliberMm).toBe(bp.caliberMm);
      expect(instance.lastReloadDuration).toBe(bp.reloadSec);
      expect(instance.trackRepairTimer).toBe(0);
      expect(instance.fireTimer).toBe(0);
    }

    expect(calibers).toEqual(new Set([76, 100, 105, 122, 130]));
  });

  it('configures limited traverse arc (±22°) on TD «Молот» and 360° on turreted tanks', () => {
    expect(TANK_BLUEPRINTS.enemy_td.turretTraverseLimitRad).toBeCloseTo(0.38, 2);
    expect(TANK_BLUEPRINTS.player_mbt.turretTraverseLimitRad).toBeUndefined();
    expect(TANK_BLUEPRINTS.enemy_light.turretTraverseLimitRad).toBeUndefined();
    expect(TANK_BLUEPRINTS.enemy_medium.turretTraverseLimitRad).toBeUndefined();
    expect(TANK_BLUEPRINTS.enemy_heavy.turretTraverseLimitRad).toBeUndefined();
  });
});
