import { previewAimShot } from '../shared/ballistics/armorEngine';
import { resolveTankShell } from '../shared/ballistics/customRules';
import { getTankInternalModulesWorld } from '../shared/ballistics/spallCone';
import {
  COMPONENT_NAMES_RU,
  ZONE_NAMES_RU,
  type AimVerdict,
  type ArmorZone,
} from '../shared/ballistics/types';
import { len, rotate, sub } from '../shared/geometry';
import { METERS_PER_UNIT } from '../shared/maps';
import type { ControlZoneState, TankEntity, WreckEntity } from '../shared/types';
import type { GameEngine } from './engine';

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
  private lastWorldW = 1400;
  private lastWorldH = 900;
  public viewport: ViewportTransform = { scale: 1, offsetX: 0, offsetY: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context not supported');
    this.ctx = ctx;
  }

  public resize(worldW = this.lastWorldW, worldH = this.lastWorldH): void {
    this.lastWorldW = worldW;
    this.lastWorldH = worldH;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const scaleX = w / worldW;
    const scaleY = h / worldH;
    const s = Math.min(scaleX, scaleY);
    this.viewport = {
      scale: s,
      offsetX: (w - worldW * s) / 2,
      offsetY: (h - worldH * s) / 2,
    };
  }

  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: (clientX - this.viewport.offsetX) / this.viewport.scale,
      y: (clientY - this.viewport.offsetY) / this.viewport.scale,
    };
  }

  public render(engine: GameEngine): void {
    if (engine.worldWidth !== this.lastWorldW || engine.worldHeight !== this.lastWorldH) {
      this.resize(engine.worldWidth, engine.worldHeight);
    }

    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const worldW = engine.worldWidth;
    const worldH = engine.worldHeight;

    ctx.fillStyle = '#070b10';
    ctx.fillRect(0, 0, w, h);

    const shakeX = (Math.random() - 0.5) * engine.screenShake * 1.4;
    const shakeY = (Math.random() - 0.5) * engine.screenShake * 1.4;

    ctx.save();
    ctx.translate(this.viewport.offsetX + shakeX, this.viewport.offsetY + shakeY);
    ctx.scale(this.viewport.scale, this.viewport.scale);

    // Arena floor
    ctx.fillStyle = engine.mode === 'sandbox' ? '#0c151e' : '#0f161e';
    ctx.fillRect(0, 0, worldW, worldH);

    // Tactical grid (100 units = 40 meters)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= worldW; x += 100) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, worldH);
    }
    for (let y = 0; y <= worldH; y += 100) {
      ctx.moveTo(0, y);
      ctx.lineTo(worldW, y);
    }
    ctx.stroke();

    // Sandbox markers
    if (engine.mode === 'sandbox') {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.font = '12px monospace';
      for (let x = 200; x <= worldW - 200; x += 200) {
        ctx.fillText(`${Math.round(x * 0.4)}м`, x + 6, worldH - 16);
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(930, worldH / 2, 72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Control Zone (Team mode)
    if (engine.controlZone) {
      this.drawControlZone(engine.controlZone);
    }

    // Arena border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, worldW - 3, worldH - 3);

    // Obstacles
    for (const obs of engine.obstacles) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(obs.x + 4, obs.y + 4, obs.w - 8, 6);
    }

    // Destroyed tank wrecks (tactical cover)
    for (const wreck of engine.wrecks) {
      this.drawWreck(wreck);
    }

    // Aim ray & TD traverse arc
    if (engine.player.alive) {
      this.drawTraverseSector(engine.player);
      if (engine.aimRay) {
        this.drawAimRay(engine);
      }
    }

    // Tanks
    for (const e of engine.enemies) {
      if (e.alive) {
        this.drawTank(e, engine.mode === 'multiplayer', engine.player.team, engine.xrayEnabled);
        if (engine.heatmapEnabled && engine.player.alive) {
          this.drawArmorHeatmap(e, engine);
        }
        if (engine.xrayEnabled) {
          this.drawTankXrayModules(e);
        }
      }
    }
    if (engine.player.alive) {
      this.drawTank(engine.player, engine.mode === 'multiplayer', engine.player.team, engine.xrayEnabled);
      if (engine.xrayEnabled) {
        this.drawTankXrayModules(engine.player);
      }
    }

    // Internal Spall Cone flash / X-ray overlay
    if (engine.lastSpallViz && (engine.lastSpallViz.ttl > 0 || engine.xrayEnabled)) {
      const alpha = engine.xrayEnabled ? 0.92 : Math.min(1, engine.lastSpallViz.ttl / 1.0);
      ctx.save();
      ctx.globalAlpha = alpha;
      for (const ray of engine.lastSpallViz.rays) {
        ctx.strokeStyle = ray.isCore ? '#facc15' : '#fb923c';
        ctx.lineWidth = ray.isCore ? 2.4 : 1.3;
        ctx.beginPath();
        ctx.moveTo(ray.from.x, ray.from.y);
        ctx.lineTo(ray.to.x, ray.to.y);
        ctx.stroke();
        if (ray.hitModule) {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(ray.to.x, ray.to.y, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // HE Shockwaves
    for (const sw of engine.effects.shockwaves) {
      const alpha = Math.max(0, sw.life / sw.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha * 0.8;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sw.pos.x, sw.pos.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = sw.color;
      ctx.globalAlpha = alpha * 0.14;
      ctx.fill();
      ctx.restore();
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
    for (const p of engine.effects.particles) {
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
    for (const f of engine.effects.floatingTexts) {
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

    // Reticle reload & dispersion indicator around mouse aim point
    if (engine.player.alive) {
      this.drawCrosshairReticle(engine);
    }

    ctx.restore();
  }

  private drawControlZone(zone: ControlZoneState): void {
    const ctx = this.ctx;
    const isRed = zone.progress > 0;
    const absPct = Math.min(100, Math.round(Math.abs(zone.progress)));
    const teamColor = zone.contested
      ? '#facc15'
      : isRed
        ? '#f87171'
        : zone.progress < 0
          ? '#38bdf8'
          : '#94a3b8';

    ctx.save();
    ctx.fillStyle = zone.contested
      ? 'rgba(250, 204, 21, 0.08)'
      : isRed
        ? 'rgba(248, 113, 113, 0.08)'
        : zone.progress < 0
          ? 'rgba(56, 189, 248, 0.08)'
          : 'rgba(148, 163, 184, 0.05)';
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (absPct > 0) {
      ctx.strokeStyle = teamColor;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(
        zone.x,
        zone.y,
        zone.radius + 3,
        -Math.PI / 2,
        -Math.PI / 2 + (Math.PI * 2 * absPct) / 100
      );
      ctx.stroke();
    }

    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = teamColor;
    const label = zone.contested
      ? `ЗОНА · СПОР (${absPct}%)`
      : absPct > 0
        ? `ЗАХВАТ ${isRed ? 'КРАСНЫЕ' : 'СИНИЕ'} ${absPct}%`
        : 'КОНТРОЛЬНАЯ ЗОНА';
    ctx.fillText(label, zone.x, zone.y - zone.radius - 8);
    ctx.restore();
  }

  private drawWreck(w: WreckEntity): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(w.pos.x, w.pos.y);

    ctx.save();
    ctx.rotate(w.hullAngle);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(-w.halfW + 3, -w.halfH + 4, w.halfW * 2, w.halfH * 2);

    ctx.fillStyle = '#11161c';
    ctx.fillRect(-w.halfW - 1, -w.halfH - 2, w.halfW * 2 + 2, 7);
    ctx.fillRect(-w.halfW - 1, w.halfH - 5, w.halfW * 2 + 2, 7);

    ctx.fillStyle = '#1f252e';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.fillRect(-w.halfW, -w.halfH, w.halfW * 2, w.halfH * 2);
    ctx.strokeRect(-w.halfW, -w.halfH, w.halfW * 2, w.halfH * 2);

    // Scorch mark
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(w.halfW, w.halfH) * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.rotate(w.turretAngle);
    ctx.fillStyle = '#11161c';
    ctx.fillRect(6, -3, w.barrelLength - 6, 6);
    ctx.fillStyle = '#252c37';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-w.turretHalfW, -w.turretHalfH, w.turretHalfW * 2, w.turretHalfH * 2, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawTraverseSector(player: TankEntity): void {
    const limit = player.turretTraverseLimitRad;
    if (limit === undefined) return;
    const ctx = this.ctx;
    const sectorLen = 210;
    const a1 = player.hullAngle - limit;
    const a2 = player.hullAngle + limit;

    ctx.save();
    ctx.fillStyle = 'rgba(181, 178, 107, 0.06)';
    ctx.beginPath();
    ctx.moveTo(player.pos.x, player.pos.y);
    ctx.arc(player.pos.x, player.pos.y, sectorLen, a1, a2);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(181, 178, 107, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(player.pos.x, player.pos.y);
    ctx.lineTo(player.pos.x + Math.cos(a1) * sectorLen, player.pos.y + Math.sin(a1) * sectorLen);
    ctx.moveTo(player.pos.x, player.pos.y);
    ctx.lineTo(player.pos.x + Math.cos(a2) * sectorLen, player.pos.y + Math.sin(a2) * sectorLen);
    ctx.stroke();
    ctx.setLineDash([]);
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
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ray.hitPoint.x, ray.hitPoint.y, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ray.hitPoint.x, ray.hitPoint.y);
      ctx.lineTo(ray.hitPoint.x + ray.normal.x * 26, ray.hitPoint.y + ray.normal.y * 26);
      ctx.stroke();

      const p = ray.preview;
      const compLabel = `${COMPONENT_NAMES_RU[p.component]} · ${ZONE_NAMES_RU[p.zone]}`;
      const line1 = `${VERDICT_SHORT[p.verdict]} · ${p.totalImpactAngleDeg}°`;
      const line2 = `${compLabel} · ${p.caliberMm}мм`;
      const line3 = `${p.expectedPenMm} / ${p.effectiveArmorMm}мм${p.eraActive ? ' · ДЗ' : ''}${p.overmatchTier === 3 ? ' · 3×К' : ''}`;

      const boxW = 178;
      const boxH = 50;
      const lx = Math.min(engine.worldWidth - boxW - 12, Math.max(12, ray.hitPoint.x + 14));
      const ly = Math.max(54, ray.hitPoint.y - 32);

      ctx.fillStyle = 'rgba(10, 15, 22, 0.9)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(lx, ly - 16, boxW, boxH);
      ctx.strokeRect(lx, ly - 16, boxW, boxH);

      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(line1, lx + 7, ly - 2);

      ctx.font = '10px system-ui, sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(line2, lx + 7, ly + 12);

      ctx.font = '11px monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(line3, lx + 7, ly + 26);
    }

    ctx.restore();
  }

  private drawTank(
    t: TankEntity,
    isMp: boolean,
    localTeam?: TankEntity['team'],
    xray = false
  ): void {
    const ctx = this.ctx;

    ctx.save();
    ctx.translate(t.pos.x, t.pos.y);

    // Spawn protection ring
    if ((t.spawnProtectTimer ?? 0) > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(t.halfW, t.halfH) + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Team tint ring in multiplayer Teams mode
    const teamAccent =
      isMp && t.team === 'red'
        ? '#f87171'
        : isMp && t.team === 'blue'
          ? '#38bdf8'
          : t.accentColor;

    // Hull
    ctx.save();
    ctx.rotate(t.hullAngle);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(-t.halfW + 3, -t.halfH + 4, t.halfW * 2, t.halfH * 2);

    ctx.fillStyle = t.trackRepairTimer > 0 ? '#854d0e' : '#181c22';
    ctx.fillRect(-t.halfW - 1, -t.halfH - 2, t.halfW * 2 + 2, 7);
    ctx.fillRect(-t.halfW - 1, t.halfH - 5, t.halfW * 2 + 2, 7);

    ctx.fillStyle = xray
      ? 'rgba(15, 23, 42, 0.35)'
      : t.hitFlashTimer > 0
        ? '#f8fafc'
        : t.color;
    ctx.strokeStyle = teamAccent;
    ctx.lineWidth = t.isPlayer ? 2.2 : 1.8;
    ctx.fillRect(-t.halfW, -t.halfH, t.halfW * 2, t.halfH * 2);
    ctx.strokeRect(-t.halfW, -t.halfH, t.halfW * 2, t.halfH * 2);

    if (!xray) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(t.halfW - 10, -t.halfH + 2, 9, t.halfH * 2 - 4);

      ctx.fillStyle = t.fireTimer > 0 ? 'rgba(249, 115, 22, 0.65)' : 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(-t.halfW + 3, -t.halfH + 5, 11, t.halfH * 2 - 10);
    }

    if (t.armor.left.spacedMm > 0) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.fillRect(-t.halfW + 4, -t.halfH - 3, t.halfW * 2 - 8, 2.5);
      ctx.fillRect(-t.halfW + 4, t.halfH + 0.5, t.halfW * 2 - 8, 2.5);
    }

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
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(rx + 6, -3.5, t.barrelLength - 4, 7);
    ctx.fillStyle = teamAccent;
    ctx.fillRect(rx + 8, -2.2, t.barrelLength - 8, 4.4);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rx + t.barrelLength - 2, -4, 5, 8);

    ctx.fillStyle = xray
      ? 'rgba(30, 41, 59, 0.28)'
      : t.hitFlashTimer > 0
        ? '#ffffff'
        : t.color;
    ctx.strokeStyle = teamAccent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(
      -t.turretHalfW,
      -t.turretHalfH,
      t.turretHalfW * 2,
      t.turretHalfH * 2,
      t.turretTraverseLimitRad !== undefined ? 4 : 7
    );
    ctx.fill();
    ctx.stroke();

    const tMaxEra = t.turretArmor.front.maxEraCharges;
    const tCurEra = t.turretArmor.front.eraCharges;
    if (tMaxEra > 0) {
      const span = t.turretHalfH * 1.3;
      const brickH = Math.min(6, span / tMaxEra - 2);
      for (let i = 0; i < tMaxEra; i++) {
        const by = -span / 2 + i * (span / tMaxEra) + 1;
        ctx.fillStyle = i < tCurEra ? '#e2e8f0' : 'rgba(30, 41, 59, 0.7)';
        ctx.strokeStyle = i < tCurEra ? '#38bdf8' : '#475569';
        ctx.lineWidth = 0.8;
        ctx.fillRect(t.turretHalfW - 1.5, by, 4, brickH);
        ctx.strokeRect(t.turretHalfW - 1.5, by, 4, brickH);
      }
    }

    if (!xray) {
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.beginPath();
      ctx.arc(-4, -3, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Floating HP bar
    const bw = 58;
    const by = -t.halfH - 22;
    const ratio = Math.max(0, t.hp / t.maxHp);
    ctx.fillStyle = 'rgba(10, 15, 22, 0.85)';
    ctx.fillRect(-bw / 2, by, bw, 6);

    let barColor = t.isPlayer ? '#34d399' : '#f87171';
    if (isMp && (t.team === 'red' || t.team === 'blue')) {
      barColor = t.isPlayer
        ? '#34d399'
        : t.team === localTeam
          ? '#38bdf8'
          : '#f87171';
    }
    ctx.fillStyle = barColor;
    ctx.fillRect(-bw / 2 + 1, by + 1, (bw - 2) * ratio, 4);

    // Label
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = t.isPlayer ? '#a7f3d0' : 'rgba(226, 232, 240, 0.9)';
    const statusIcon = `${t.fireTimer > 0 ? '🔥' : ''}${t.trackRepairTimer > 0 ? '🔧' : ''}`;
    const nameLabel = isMp && t.callsign ? `${t.callsign} (${t.shortRu})` : `${t.shortRu} ${t.caliberMm}мм`;
    ctx.fillText(`${nameLabel}${statusIcon ? ` ${statusIcon}` : ''}`, 0, by - 4);

    ctx.restore();
  }

  private drawTankXrayModules(t: TankEntity): void {
    const ctx = this.ctx;
    const boxes = getTankInternalModulesWorld(t);
    for (const box of boxes) {
      const hp = t.modules[box.module];
      const col = hp >= 70 ? '#4ade80' : hp >= 35 ? '#facc15' : '#ef4444';
      ctx.save();
      ctx.translate(box.center.x, box.center.y);
      ctx.rotate(box.angle);
      ctx.fillStyle = hp <= 0 ? 'rgba(239, 68, 68, 0.45)' : 'rgba(15, 23, 42, 0.72)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.fillRect(-box.halfW, -box.halfH, box.halfW * 2, box.halfH * 2);
      ctx.strokeRect(-box.halfW, -box.halfH, box.halfW * 2, box.halfH * 2);

      ctx.font = 'bold 7.5px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = col;
      ctx.fillText(box.label, 0, 0);
      ctx.restore();
    }
  }

  private drawArmorHeatmap(t: TankEntity, engine: GameEngine): void {
    const ctx = this.ctx;
    const shell = resolveTankShell(engine.player, engine.player.selectedShell, engine.customRules);
    const toTarget = sub(t.pos, engine.player.pos);
    const distMeters = len(toTarget) * METERS_PER_UNIT;
    const incomingDir = {
      x: toTarget.x / (len(toTarget) || 1),
      y: toTarget.y / (len(toTarget) || 1),
    };

    const zones: Array<{ zone: ArmorZone; localNormal: { x: number; y: number } }> = [
      { zone: 'front', localNormal: { x: 1, y: 0 } },
      { zone: 'rear', localNormal: { x: -1, y: 0 } },
      { zone: 'left', localNormal: { x: 0, y: -1 } },
      { zone: 'right', localNormal: { x: 0, y: 1 } },
    ];

    const drawComponentPlates = (
      angle: number,
      hw: number,
      hh: number,
      armorMap: TankEntity['armor'],
      component: 'hull' | 'turret',
      lineWidth: number
    ) => {
      ctx.save();
      ctx.translate(t.pos.x, t.pos.y);
      ctx.rotate(angle);
      for (const z of zones) {
        const worldNorm = rotate(z.localNormal, angle);
        const dot = worldNorm.x * -incomingDir.x + worldNorm.y * -incomingDir.y;
        const hAngleDeg = Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI);
        if (dot <= 0.05) continue;

        const plate = armorMap[z.zone];
        const prev = previewAimShot(shell, distMeters, hAngleDeg, plate, component);
        const col = VERDICT_COLORS[prev.verdict];
        ctx.strokeStyle = col;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        if (z.zone === 'front') {
          ctx.moveTo(hw, -hh);
          ctx.lineTo(hw, hh);
        } else if (z.zone === 'rear') {
          ctx.moveTo(-hw, -hh);
          ctx.lineTo(-hw, hh);
        } else if (z.zone === 'left') {
          ctx.moveTo(-hw, -hh);
          ctx.lineTo(hw, -hh);
        } else {
          ctx.moveTo(-hw, hh);
          ctx.lineTo(hw, hh);
        }
        ctx.stroke();

        if (component === 'hull') {
          const tx = z.localNormal.x * (hw + 14);
          const ty = z.localNormal.y * (hh + 12);
          ctx.save();
          ctx.translate(tx, ty);
          ctx.rotate(-angle);
          ctx.font = 'bold 9px monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = col;
          ctx.fillText(`${prev.effectiveArmorMm}`, 0, 3);
          ctx.restore();
        }
      }
      ctx.restore();
    };

    drawComponentPlates(t.hullAngle, t.halfW, t.halfH, t.armor, 'hull', 4);
    drawComponentPlates(t.turretAngle, t.turretHalfW, t.turretHalfH, t.turretArmor, 'turret', 3);
  }

  private drawCrosshairReticle(engine: GameEngine): void {
    const ctx = this.ctx;
    const p = engine.player;
    const m = engine.mouseWorld;
    const reloadMax = p.lastReloadDuration || p.reloadSec;
    const reloadPct =
      reloadMax > 0 ? Math.max(0, Math.min(1, 1 - p.reloadTimer / reloadMax)) : 1;

    const distToMouse = Math.max(60, len(sub(m, p.pos)));
    const spreadRad = p.modules.gun <= 0 ? (4.5 * Math.PI) / 180 : (0.55 * Math.PI) / 180;
    const dispRadius = Math.max(8, Math.min(46, Math.tan(spreadRad) * distToMouse));

    const verdictColor = engine.aimRay?.preview
      ? VERDICT_COLORS[engine.aimRay.preview.verdict]
      : reloadPct >= 1
        ? '#e2e8f0'
        : '#facc15';

    ctx.save();
    ctx.translate(m.x, m.y);

    // Dispersion circle
    ctx.strokeStyle = p.modules.gun <= 0 ? 'rgba(250, 204, 21, 0.7)' : 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, dispRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Reload progress ring
    const ringR = Math.max(14, dispRadius + 4);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = reloadPct >= 1 ? '#4ade80' : '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * reloadPct);
    ctx.stroke();

    // Precision crosshair ticks
    ctx.strokeStyle = verdictColor;
    ctx.lineWidth = 1.5;
    const tIn = 4;
    const tOut = 9;
    ctx.beginPath();
    ctx.moveTo(-tOut, 0);
    ctx.lineTo(-tIn, 0);
    ctx.moveTo(tIn, 0);
    ctx.lineTo(tOut, 0);
    ctx.moveTo(0, -tOut);
    ctx.lineTo(0, -tIn);
    ctx.moveTo(0, tIn);
    ctx.lineTo(0, tOut);
    ctx.stroke();

    ctx.restore();
  }
}
