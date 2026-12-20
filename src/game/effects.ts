import { add, scale } from '../shared/geometry';
import type { FloatingText, Particle, Shockwave, Vec2 } from './types';

export class EffectsManager {
  public particles: Particle[] = [];
  public floatingTexts: FloatingText[] = [];
  public shockwaves: Shockwave[] = [];
  public screenShake = 0;

  public clear(): void {
    this.particles = [];
    this.floatingTexts = [];
    this.shockwaves = [];
    this.screenShake = 0;
  }

  public addShake(amount: number): void {
    this.screenShake = Math.max(this.screenShake, amount);
  }

  public spawnMuzzleFlash(pos: Vec2, angle: number): void {
    for (let i = 0; i < 8; i++) {
      const spread = (Math.random() - 0.5) * 0.55;
      const spd = 80 + Math.random() * 190;
      const vDir = {
        x: Math.cos(angle + spread),
        y: Math.sin(angle + spread),
      };
      this.particles.push({
        pos: { ...pos },
        vel: scale(vDir, spd),
        life: 0.14 + Math.random() * 0.12,
        maxLife: 0.26,
        size: 3 + Math.random() * 4,
        color: i % 2 === 0 ? '#fde68a' : '#f97316',
        glow: true,
      });
    }
  }

  public spawnSparks(pos: Vec2, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 220;
      this.particles.push({
        pos: { ...pos },
        vel: { x: Math.cos(a) * spd, y: Math.sin(a) * spd },
        life: 0.22 + Math.random() * 0.24,
        maxLife: 0.46,
        size: 2 + Math.random() * 2.5,
        color,
        glow: true,
      });
    }
  }

  public spawnExplosion(pos: Vec2, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 30 + Math.random() * 190;
      this.particles.push({
        pos: { ...pos },
        vel: { x: Math.cos(a) * spd, y: Math.sin(a) * spd },
        life: 0.28 + Math.random() * 0.42,
        maxLife: 0.7,
        size: 3 + Math.random() * 6,
        color: i % 3 === 0 ? '#fef08a' : i % 3 === 1 ? color : '#374151',
        glow: i % 3 !== 2,
      });
    }
  }

  public spawnFireEmber(pos: Vec2): void {
    const a = Math.random() * Math.PI * 2;
    const spd = 12 + Math.random() * 30;
    this.particles.push({
      pos: { x: pos.x + (Math.random() - 0.5) * 16, y: pos.y + (Math.random() - 0.5) * 16 },
      vel: { x: Math.cos(a) * spd, y: Math.sin(a) * spd - 18 },
      life: 0.25 + Math.random() * 0.25,
      maxLife: 0.5,
      size: 3 + Math.random() * 3.5,
      color: Math.random() < 0.55 ? '#fb923c' : '#fde047',
      glow: true,
    });
  }

  public spawnShockwave(pos: Vec2, maxRadius: number, color = '#fb923c'): void {
    this.shockwaves.push({
      pos: { ...pos },
      radius: 6,
      maxRadius,
      life: 0.32,
      maxLife: 0.32,
      color,
    });
  }

  public spawnText(pos: Vec2, text: string, color: string, subText?: string): void {
    this.floatingTexts.push({
      pos: { ...pos },
      vel: { x: (Math.random() - 0.5) * 18, y: -42 },
      text,
      subText,
      color,
      life: 1.25,
      maxLife: 1.25,
    });
  }

  public update(dt: number): void {
    this.screenShake = Math.max(0, this.screenShake - dt * 18);

    this.particles = this.particles.filter((p) => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.pos = add(p.pos, scale(p.vel, dt));
      p.vel = scale(p.vel, 0.92);
      return true;
    });

    this.floatingTexts = this.floatingTexts.filter((f) => {
      f.life -= dt;
      if (f.life <= 0) return false;
      f.pos = add(f.pos, scale(f.vel, dt));
      return true;
    });

    this.shockwaves = this.shockwaves.filter((sw) => {
      sw.life -= dt;
      if (sw.life <= 0) return false;
      const progress = 1 - sw.life / sw.maxLife;
      sw.radius = 6 + (sw.maxRadius - 6) * (1 - Math.pow(1 - progress, 2));
      return true;
    });
  }
}
