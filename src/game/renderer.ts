import type { AimVerdict } from '../ballistics/types';
import { WORLD_HEIGHT, WORLD_WIDTH, type GameEngine } from './engine';
import type { TankEntity } from './types';

const VERDICT_COLORS: Record<AimVerdict, string> = {
  PEN: '#4ade80',
  BORDERLINE: '#facc15',
  NON_PEN: '#f87171',
  RICOCHET: '#38bdf8',
  SPLASH: '#fb923c',
};

const VERDICT_SHORT: Record<AimVerdict, string> = {
  PEN: 'ПРОБИТИЕ',
  BORDERLINE: '50/50',
  NON_PEN: 'НЕПРОБИТИЕ',
  RICOCHET: 'РИКОШЕТ',
  SPLASH: 'ОСКОЛКИ',
};

export interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  public viewport: ViewportTransform = { scale: 1, offsetX: 0, offsetY: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context not supported');
    this.ctx = ctx;
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const scaleX = w / WORLD_WIDTH;
    const scaleY = h / WORLD_HEIGHT;
    const s = Math.min(scaleX, scaleY);
    this.viewport = {
      scale: s,
      offsetX: (w - WORLD_WIDTH * s) / 2,
      offsetY: (h - WORLD_HEIGHT * s) / 2,
    };
  }

  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: (clientX - this.viewport.offsetX) / this.viewport.scale,
      y: (clientY - this.viewport.offsetY) / this.viewport.scale,
    };
  }

  public render(engine: GameEngine): void {
    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;

    // Outer background
    ctx.fillStyle = '#070b10';
    ctx.fillRect(0, 0, w, h);

    const shakeX = (Math.random() - 0.5) * engine.screenShake * 1.4;
    const shakeY = (Math.random() - 0.5) * engine.screenShake * 1.4;

    ctx.save();
    ctx.translate(this.viewport.offsetX + shakeX, this.viewport.offsetY + shakeY);
    ctx.scale(this.viewport.scale, this.viewport.scale);

    // Arena floor
    ctx.fillStyle = engine.mode === 'sandbox' ? '#0c151e' : '#0f161e';
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // Tactical grid (100 units = 40 meters)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= WORLD_WIDTH; x += 100) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, WORLD_HEIGHT);
    }
    for (let y = 0; y <= WORLD_HEIGHT; y += 100) {
      ctx.moveTo(0, y);
      ctx.lineTo(WORLD_WIDTH, y);
    }
    ctx.stroke();

    // Sandbox distance markers
    if (engine.mode === 'sandbox') {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.font = '12px monospace';
      for (let x = 200; x <= WORLD_WIDTH - 200; x += 200) {
        ctx.fillText(`${Math.round(x * 0.4)}м`, x + 6, WORLD_HEIGHT - 16);
      }
      // Target zone circle
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(930, WORLD_HEIGHT / 2, 72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Arena border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, WORLD_WIDTH - 3, WORLD_HEIGHT - 3);

    // Obstacles
    for (const obs of engine.obstacles) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

      // Subtle concrete stripes
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(obs.x + 4, obs.y + 4, obs.w - 8, 6);
    }

    // Aim ray behind tank turrets
    if (engine.aimRay && engine.player.alive) {
      this.drawAimRay(engine);
    }

    // Tanks
    for (const e of engine.enemies) {
      if (e.alive) this.drawTank(e);
    }
    if (engine.player.alive) {
      this.drawTank(engine.player);
    }

    // Projectiles
    for (const pr of engine.projectiles) {
      ctx.save();
      ctx.strokeStyle = pr.isRicochet ? '#38bdf8' : pr.shell.color;
      ctx.lineWidth = pr.isRicochet ? 2.5 : 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pr.prevPos.x, pr.prevPos.y);
      ctx.lineTo(pr.pos.x, pr.pos.y);
      ctx.stroke();

      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(pr.pos.x, pr.pos.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Particles
    for (const p of engine.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.glow) {
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 8;
      }
      ctx.beginPath();
      ctx.arc(p.pos.x, p.pos.y, p.size * (0.6 + alpha * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating battle text
    for (const f of engine.floatingTexts) {
      const alpha = Math.max(0, Math.min(1, (f.life / f.maxLife) * 1.4));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillStyle = '#000';
      ctx.fillText(f.text, f.pos.x + 1, f.pos.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.pos.x, f.pos.y);
      if (f.subText) {
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(f.subText, f.pos.x, f.pos.y + 14);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private drawAimRay(engine: GameEngine): void {
    const ray = engine.aimRay;
    if (!ray) return;
    const ctx = this.ctx;
    const color = ray.preview ? VERDICT_COLORS[ray.preview.verdict] : 'rgba(148, 163, 184, 0.35)';

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = ray.preview ? 2 : 1.25;
    ctx.setLineDash([7, 6]);
    ctx.globalAlpha = ray.preview ? 0.85 : 0.45;
    ctx.beginPath();
    ctx.moveTo(ray.origin.x, ray.origin.y);
    ctx.lineTo(ray.hitPoint.x, ray.hitPoint.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    if (ray.preview && ray.normal) {
      // Impact point dot
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ray.hitPoint.x, ray.hitPoint.y, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Outward plate normal vector
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ray.hitPoint.x, ray.hitPoint.y);
      ctx.lineTo(ray.hitPoint.x + ray.normal.x * 26, ray.hitPoint.y + ray.normal.y * 26);
      ctx.stroke();

      // Compact live telemetry label
      const p = ray.preview;
      const line1 = `${VERDICT_SHORT[p.verdict]} · ${p.totalImpactAngleDeg}°`;
      const line2 = `${p.expectedPenMm} / ${p.effectiveArmorMm}мм${p.eraActive ? ' · ДЗ' : ''}${p.overmatchTier === 3 ? ' · 3×К' : ''}`;
      const lx = Math.min(WORLD_WIDTH - 150, Math.max(12, ray.hitPoint.x + 14));
      const ly = Math.max(36, ray.hitPoint.y - 24);

      ctx.fillStyle = 'rgba(10, 15, 22, 0.88)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(lx, ly - 16, 146, 36);
      ctx.strokeRect(lx, ly - 16, 146, 36);

      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(line1, lx + 7, ly - 2);

      ctx.font = '11px monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(line2, lx + 7, ly + 13);
    }

    ctx.restore();
  }

  private drawTank(t: TankEntity): void {
    const ctx = this.ctx;

    ctx.save();
    ctx.translate(t.pos.x, t.pos.y);

    // Shadow
    ctx.save();
    ctx.rotate(t.hullAngle);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(-t.halfW + 3, -t.halfH + 4, t.halfW * 2, t.halfH * 2);

    // Tracks
    ctx.fillStyle = '#181c22';
    ctx.fillRect(-t.halfW - 1, -t.halfH - 2, t.halfW * 2 + 2, 7);
    ctx.fillRect(-t.halfW - 1, t.halfH - 5, t.halfW * 2 + 2, 7);

    // Main Hull
    ctx.fillStyle = t.hitFlashTimer > 0 ? '#f8fafc' : t.color;
    ctx.strokeStyle = t.accentColor;
    ctx.lineWidth = 1.8;
    ctx.fillRect(-t.halfW, -t.halfH, t.halfW * 2, t.halfH * 2);
    ctx.strokeRect(-t.halfW, -t.halfH, t.halfW * 2, t.halfH * 2);

    // Front glacis bevel indicator
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(t.halfW - 10, -t.halfH + 2, 9, t.halfH * 2 - 4);

    // Rear engine deck grille
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(-t.halfW + 3, -t.halfH + 5, 11, t.halfH * 2 - 10);

    // Side spaced skirts indicator
    if (t.armor.left.spacedMm > 0) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.fillRect(-t.halfW + 4, -t.halfH - 3, t.halfW * 2 - 8, 2.5);
      ctx.fillRect(-t.halfW + 4, t.halfH + 0.5, t.halfW * 2 - 8, 2.5);
    }

    // ERA bricks on front plate (visually disappear as spent!)
    const maxEra = t.armor.front.maxEraCharges;
    const curEra = t.armor.front.eraCharges;
    if (maxEra > 0) {
      const span = t.halfH * 1.5;
      const brickH = Math.min(8, span / maxEra - 2);
      for (let i = 0; i < maxEra; i++) {
        const by = -span / 2 + i * (span / maxEra) + 1;
        ctx.fillStyle = i < curEra ? '#e2e8f0' : 'rgba(30, 41, 59, 0.7)';
        ctx.strokeStyle = i < curEra ? '#38bdf8' : '#475569';
        ctx.lineWidth = 1;
        ctx.fillRect(t.halfW - 2, by, 5, brickH);
        ctx.strokeRect(t.halfW - 2, by, 5, brickH);
      }
    }

    ctx.restore();

    // Turret & Barrel
    ctx.save();
    ctx.rotate(t.turretAngle);
    const rx = -t.recoilOffset;
    // Barrel
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(rx + 6, -3.5, t.barrelLength - 4, 7);
    ctx.fillStyle = t.accentColor;
    ctx.fillRect(rx + 8, -2.2, t.barrelLength - 8, 4.4);
    // Muzzle brake
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rx + t.barrelLength - 2, -4, 5, 8);

    // Turret dome
    ctx.fillStyle = t.hitFlashTimer > 0 ? '#ffffff' : t.color;
    ctx.strokeStyle = t.accentColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, t.turretRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hatch
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.arc(-4, -3, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Floating HP bar
    const bw = 54;
    const by = -t.halfH - 22;
    const ratio = Math.max(0, t.hp / t.maxHp);
    ctx.fillStyle = 'rgba(10, 15, 22, 0.85)';
    ctx.fillRect(-bw / 2, by, bw, 6);
    ctx.fillStyle = t.isPlayer ? '#34d399' : '#f87171';
    ctx.fillRect(-bw / 2 + 1, by + 1, (bw - 2) * ratio, 4);

    // Label
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
    ctx.fillText(t.shortRu, 0, by - 4);

    ctx.restore();
  }
}
