import { describe, expect, it } from 'vitest';
import { createTank } from '../tanks';
import {
  applyCustomRulesToTank,
  BUILTIN_PRESETS,
  resolveTankShell,
  sanitizeCustomRules,
} from './customRules';

describe('customRules', () => {
  it('sanitizes out-of-range values and clamps angles safely', () => {
    const clean = sanitizeCustomRules({
      name: '   Broken Test   ',
      tanks: {
        enemy_medium: {
          armor: {
            front: { nominalMm: 9999, slopeDeg: -20, material: 'COMPOSITE', eraCharges: 50 },
          },
        },
      },
      shells: {
        AP: { caliberMm: 500, basePenMm: 9999, autoRicochetDeg: 95, ricochetStartDeg: 94 },
      },
    });

    expect(clean).not.toBeNull();
    expect(clean!.name).toBe('Broken Test');
    expect(clean!.tanks?.enemy_medium?.armor?.front?.nominalMm).toBe(450);
    expect(clean!.tanks?.enemy_medium?.armor?.front?.slopeDeg).toBe(0);
    expect(clean!.tanks?.enemy_medium?.armor?.front?.eraCharges).toBe(6);
    expect(clean!.shells?.AP?.caliberMm).toBe(203);
    expect(clean!.shells?.AP?.autoRicochetDeg).toBe(90);
    expect(clean!.shells?.AP?.ricochetStartDeg).toBe(89);
  });

  it('applies custom target armor and shell overrides cleanly', () => {
    const tank = createTank('player_mbt', { x: 500, y: 400 }, 0, false);
    const rules = BUILTIN_PRESETS[1];
    applyCustomRulesToTank(tank, rules);

    expect(tank.maxHp).toBe(1200);
    expect(tank.armor.front.maxEraCharges).toBe(4);
    expect(tank.armor.front.nominalMm).toBe(150);

    const customRules = {
      name: 'HEAT Test',
      shells: { HEAT: { basePenMm: 295 } },
    };
    const heat = resolveTankShell(tank, 'HEAT', customRules);
    expect(heat.basePenMm).toBe(295);
    expect(heat.caliberMm).toBe(tank.caliberMm);
  });
});
