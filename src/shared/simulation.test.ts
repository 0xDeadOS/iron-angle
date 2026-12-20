import { describe, expect, it } from 'vitest';
import {
  applyRepairKit,
  applyShellSelection,
  createWreckFromTank,
  stepTankInput,
  stepTankStatusTimers,
} from './simulation';
import { createTank } from './tanks';

describe('simulation', () => {
  it('immobilizes tank when tracks are at 0 and auto-recovers after 4.5s', () => {
    const tank = createTank('player_mbt', { x: 400, y: 400 }, 0, true);
    tank.modules.tracks = 0;
    tank.trackRepairTimer = 4.5;

    stepTankInput(
      tank,
      { seq: 1, throttle: 1, turn: 1, turretAngle: 0.3, fire: false, selectShell: null, repair: false },
      0.5,
      1400,
      900,
      []
    );
    expect(tank.pos.x).toBe(400);
    expect(tank.hullAngle).toBe(0);
    // Turret still rotates while immobilized
    expect(tank.turretAngle).toBeGreaterThan(0);

    const stepRes = stepTankStatusTimers(tank, 4.6, true);
    expect(stepRes.trackRecovered).toBe(true);
    expect(tank.modules.tracks).toBe(40);
  });

  it('triggers 0.5x shell switch chambering reload in combat/MP when loaded', () => {
    const tank = createTank('player_mbt', { x: 400, y: 400 }, 0, true);
    expect(tank.reloadTimer).toBe(0);
    applyShellSelection(tank, 'HEAT', false);
    expect(tank.selectedShell).toBe('HEAT');
    expect(tank.reloadTimer).toBeCloseTo(tank.reloadSec * 0.5, 4);
    expect(tank.lastReloadDuration).toBeCloseTo(tank.reloadSec * 0.5, 4);
  });

  it('repair kit extinguishes fire, restores tracks and HP, and wrecks block tank movement', () => {
    const tank = createTank('player_mbt', { x: 400, y: 400 }, 0, true);
    tank.hp = 500;
    tank.fireTimer = 3.0;
    tank.trackRepairTimer = 4.0;
    tank.modules.engine = 0;
    tank.modules.tracks = 0;

    expect(applyRepairKit(tank, 14)).toBe(true);
    expect(tank.hp).toBe(700);
    expect(tank.fireTimer).toBe(0);
    expect(tank.trackRepairTimer).toBe(0);
    expect(tank.modules.tracks).toBe(100);

    const enemy = createTank('enemy_heavy', { x: 455, y: 400 }, Math.PI, false);
    const wreck = createWreckFromTank(enemy, 'wreck_1');
    for (let i = 0; i < 30; i++) {
      stepTankInput(
        tank,
        { seq: 2 + i, throttle: 1, turn: 0, turretAngle: 0, fire: false, selectShell: null, repair: false },
        1 / 30,
        1400,
        900,
        [],
        [wreck]
      );
    }
    expect(tank.pos.x).toBeLessThan(430);
  });
});
