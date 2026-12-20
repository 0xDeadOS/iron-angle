import { describe, expect, it } from 'vitest';
import { createTank } from '../tanks';
import { evaluateArmorHit } from './armorEngine';
import { SHELLS } from './shells';
import { getTankInternalModulesWorld, traceSpallCone } from './spallCone';

describe('spallCone & internal module hitboxes', () => {
  it('traces hull front penetration into hull ammoRack', () => {
    const tank = createTank('enemy_medium', { x: 500, y: 400 }, 0, false);
    const entryPos = { x: 500 + tank.halfW - 1, y: 400 };
    const trace = traceSpallCone(entryPos, { x: -1, y: 0 }, SHELLS.AP, 120, tank, () => 0.5, 'hull');

    expect(trace.coneSpreadDeg).toBe(18);
    expect(trace.rays).toHaveLength(7);
    expect(trace.moduleHits.some((m) => m.module === 'ammoRack')).toBe(true);
  });

  it('traces turret front penetration into gun breech', () => {
    const tank = createTank('player_mbt', { x: 500, y: 400 }, 0, false);
    const entryPos = { x: 500 + tank.turretHalfW - 1, y: 400 };
    const trace = traceSpallCone(entryPos, { x: -1, y: 0 }, SHELLS.APCR, 140, tank, () => 0.5, 'turret');

    expect(trace.coneSpreadDeg).toBe(13);
    expect(trace.moduleHits.some((m) => m.module === 'gun')).toBe(true);
  });

  it('traces rear hull penetration into engine and records spallRays in evaluateArmorHit', () => {
    const tank = createTank('enemy_heavy', { x: 600, y: 400 }, 0, false);
    const entryPos = { x: 600 - tank.halfW + 1, y: 400 };
    const result = evaluateArmorHit(
      {
        shell: SHELLS.AP,
        distanceMeters: 120,
        impactAngleDeg: 0,
        plate: tank.armor.rear,
        targetModules: tank.modules,
        component: 'hull',
        spall: {
          entryPos,
          shotDir: { x: 1, y: 0 },
          tank,
        },
      },
      () => 0.5
    );

    expect(result.outcome).toBe('PENETRATION');
    expect(result.spallRays?.length).toBe(7);
    expect(result.moduleHits?.some((m) => m.module === 'engine')).toBe(true);
    expect(getTankInternalModulesWorld(tank).length).toBe(6);
  });
});
