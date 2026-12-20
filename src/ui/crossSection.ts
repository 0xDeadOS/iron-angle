import { MODULE_NAMES_RU } from '../shared/ballistics/types';
import type { HitReport } from '../shared/types';

export function renderHitCrossSection(canvas: HTMLCanvasElement, report: HitReport): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const r = report.result;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#070d14';
  ctx.fillRect(0, 0, w, h);

  // Blueprint grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < w; x += 18) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 0; y < h; y += 18) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  const cx = Math.round(w * 0.44);
  const cy = Math.round(h * 0.54);

  // Armor plate tilted by slopeDeg (visual tilt clamped to keep clean layout)
  const tiltRad = (Math.min(72, Math.max(0, r.plateSlopeDeg)) * Math.PI) / 180;
  const plateThick = Math.max(8, Math.min(24, Math.round(r.nominalArmorMm / 10)));
  const plateLen = 78;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);

  // Main armor plate
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.4;
  ctx.fillRect(-plateThick / 2, -plateLen / 2, plateThick, plateLen);
  ctx.strokeRect(-plateThick / 2, -plateLen / 2, plateThick, plateLen);

  // ERA tile on front face
  if (r.eraTriggered) {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.fillRect(-plateThick / 2 - 7, -15, 5, 30);
    ctx.strokeRect(-plateThick / 2 - 7, -15, 5, 30);
  }

  // Outward plate normal
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.4)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(-plateThick / 2, 0);
  ctx.lineTo(-plateThick / 2 - 44, 0);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Incoming projectile path from left
  const impactX = cx - (plateThick / 2) * Math.cos(tiltRad);
  const impactY = cy - (plateThick / 2) * Math.sin(tiltRad);
  const incAngleRad = (Math.min(78, r.horizontalAngleDeg) * Math.PI) / 180;
  const inDist = 74;
  const startX = impactX - Math.cos(incAngleRad * 0.65) * inDist;
  const startY = impactY - Math.sin(incAngleRad * 0.65) * inDist;

  const outcomeColor =
    r.outcome === 'PENETRATION'
      ? '#4ade80'
      : r.outcome === 'RICOCHET'
        ? '#38bdf8'
        : r.outcome === 'HE_SPLASH'
          ? '#fb923c'
          : '#f87171';

  ctx.strokeStyle = outcomeColor;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(impactX, impactY);
  ctx.stroke();

  if (r.outcome === 'PENETRATION') {
    const exitX = cx + (plateThick / 2) * Math.cos(tiltRad);
    const exitY = cy + (plateThick / 2) * Math.sin(tiltRad);
    const spreadRad = ((r.spallConeAngleDeg ?? 20) * Math.PI) / 180;
    const postAngle = incAngleRad * 0.35;
    const coneLen = 88;

    // Shaded spall cone
    ctx.fillStyle = 'rgba(251, 146, 60, 0.22)';
    ctx.beginPath();
    ctx.moveTo(exitX, exitY);
    ctx.lineTo(
      exitX + Math.cos(postAngle - spreadRad) * coneLen,
      exitY + Math.sin(postAngle - spreadRad) * coneLen
    );
    ctx.lineTo(
      exitX + Math.cos(postAngle + spreadRad) * coneLen,
      exitY + Math.sin(postAngle + spreadRad) * coneLen
    );
    ctx.closePath();
    ctx.fill();

    // Spall rays
    const offsets = [-0.9, -0.45, 0, 0.45, 0.9];
    for (const off of offsets) {
      ctx.strokeStyle = off === 0 ? '#facc15' : '#fb923c';
      ctx.lineWidth = off === 0 ? 2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(exitX, exitY);
      ctx.lineTo(
        exitX + Math.cos(postAngle + off * spreadRad) * (coneLen * (off === 0 ? 1 : 0.85)),
        exitY + Math.sin(postAngle + off * spreadRad) * (coneLen * (off === 0 ? 1 : 0.85))
      );
      ctx.stroke();
    }

    // Internal hit module badge(s) inside spall zone
    const hitMods = r.moduleHits && r.moduleHits.length > 0
      ? r.moduleHits
      : r.moduleDamaged
        ? [{ module: r.moduleDamaged, damage: r.moduleDamageAmount }]
        : [];
    hitMods.slice(0, 2).forEach((mh, idx) => {
      const mx = w - 58;
      const my = 28 + idx * 34;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.2)';
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.2;
      ctx.fillRect(mx - 26, my - 11, 76, 22);
      ctx.strokeRect(mx - 26, my - 11, 76, 22);
      ctx.font = 'bold 9.5px system-ui, sans-serif';
      ctx.fillStyle = '#fca5a5';
      ctx.textAlign = 'center';
      ctx.fillText(`${MODULE_NAMES_RU[mh.module].slice(0, 6)} -${mh.damage}%`, mx + 12, my + 3);
    });
  } else if (r.outcome === 'RICOCHET') {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(impactX, impactY);
    ctx.lineTo(impactX + 26, impactY - 46);
    ctx.stroke();
  } else {
    ctx.fillStyle = outcomeColor;
    ctx.beginPath();
    ctx.arc(impactX, impactY, r.outcome === 'HE_SPLASH' ? 12 : 5, 0, Math.PI * 2);
    ctx.globalAlpha = 0.45;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Labels
  ctx.font = 'bold 9.5px monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.fillText(`${r.nominalArmorMm}мм @ ${r.plateSlopeDeg}°`, 6, 13);
  ctx.fillText(`Σ ${r.totalImpactAngleDeg}° → ${r.effectiveArmorMm}мм`, 6, h - 6);
}
