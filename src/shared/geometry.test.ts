import { describe, expect, it } from 'vitest';
import {
  clampTurretToLimit,
  intersectSegmentTank,
  lerpAngleRad,
  type TankHitboxShape,
} from './geometry';

const SAMPLE_TANK: TankHitboxShape = {
  pos: { x: 500, y: 400 },
  halfW: 34,
  halfH: 21,
  hullAngle: 0,
  turretHalfW: 16,
  turretHalfH: 13,
  turretAngle: 0,
};

describe('geometry', () => {
  it('lerpAngleRad interpolates along the shortest arc across ±π', () => {
    const a = Math.PI - 0.1;
    const b = -Math.PI + 0.1;
    const mid = lerpAngleRad(a, b, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(1e-5);

    const quarter = lerpAngleRad(a, b, 0.25);
    expect(quarter).toBeGreaterThan(Math.PI - 0.1);
  });

  it('intersectSegmentTank separates hull hits from turret hits with independent angles', () => {
    // Shot far off centerline hits outer hull track/side without intersecting turret
    const hullHit = intersectSegmentTank(
      { x: 350, y: 418 },
      { x: 600, y: 418 },
      SAMPLE_TANK
    );
    expect(hullHit).not.toBeNull();
    expect(hullHit!.component).toBe('hull');
    expect(hullHit!.zone).toBe('rear'); // moving +X into -X face of hull at hullAngle=0

    // Shot down centerline crosses turret OBB
    const turretHit = intersectSegmentTank(
      { x: 350, y: 400 },
      { x: 600, y: 400 },
      SAMPLE_TANK
    );
    expect(turretHit).not.toBeNull();
    expect(turretHit!.component).toBe('turret');

    // Angled turret vs straight hull changes turret impact angle & zone
    const angledTurretTank: TankHitboxShape = {
      ...SAMPLE_TANK,
      hullAngle: 0,
      turretAngle: Math.PI / 4, // turret rotated 45°
    };
    const angledHit = intersectSegmentTank(
      { x: 350, y: 400 },
      { x: 600, y: 400 },
      angledTurretTank
    );
    expect(angledHit).not.toBeNull();
    expect(angledHit!.component).toBe('turret');
    expect(Math.round(angledHit!.impactAngleDeg)).toBe(45);

    // Explicit hull componentFilter ignores turret even on centerline
    const forcedHull = intersectSegmentTank(
      { x: 350, y: 400 },
      { x: 600, y: 400 },
      angledTurretTank,
      { componentFilter: 'hull' }
    );
    expect(forcedHull).not.toBeNull();
    expect(forcedHull!.component).toBe('hull');
    expect(Math.round(forcedHull!.impactAngleDeg)).toBe(0);
  });

  it('clampTurretToLimit constrains TD gun arc within ±limit', () => {
    const limit = 0.38; // ±22°
    expect(clampTurretToLimit(0, 0.2, limit)).toBeCloseTo(0.2, 5);
    expect(clampTurretToLimit(0, 1.2, limit)).toBeCloseTo(limit, 5);
    expect(clampTurretToLimit(0, -1.5, limit)).toBeCloseTo(-limit, 5);

    // Wrapping across ±π
    const clampedWrap = clampTurretToLimit(Math.PI - 0.1, -Math.PI + 0.1, limit);
    expect(clampedWrap).toBeCloseTo(-Math.PI + 0.1, 5);
  });
});
