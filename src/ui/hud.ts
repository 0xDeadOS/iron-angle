import { SHELL_ORDER, SHELLS, createScaledShell } from '../ballistics/shells';
import { MODULE_NAMES_RU, ZONE_NAMES_RU } from '../ballistics/types';
import type { ModuleType, PenetrationOutcome } from '../ballistics/types';
import { sound } from '../game/audio';
import type { GameEngine } from '../game/engine';
import type { HitReport, TankBlueprintId, UpgradeOption } from '../game/types';

const OUTCOME_LABELS: Record<PenetrationOutcome, { text: string; cls: string }> = {
  PENETRATION: { text: 'ПРОБИТИЕ', cls: 'pen' },
  RICOCHET: { text: 'РИКОШЕТ', cls: 'rico' },
  NON_PENETRATION: { text: 'НЕПРОБИТИЕ', cls: 'nonpen' },
  HE_SPLASH: { text: 'ОСКОЛКИ', cls: 'splash' },
  ERA_BLOCKED: { text: 'БЛОК ДЗ', cls: 'era' },
};

export class HudController {
  private engine: GameEngine;
  private shellCards = new Map<string, HTMLButtonElement>();

  constructor(engine: GameEngine) {
    this.engine = engine;
    this.buildShellCards();
    this.bindEvents();
    this.syncAll();
  }

  private getEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element: #${id}`);
    return el as T;
  }

  private buildShellCards(): void {
    const container = this.getEl('shell-selector');
    container.innerHTML = '';

    SHELL_ORDER.forEach((type, idx) => {
      const s = SHELLS[type];
      const btn = document.createElement('button');
      btn.className = 'shell-card';
      btn.dataset.shell = type;
      btn.innerHTML = `
        <div class="shell-top">
          <span class="shell-key">${idx + 1}</span>
          <span class="shell-short" style="color:${s.color}">${s.shortRu}</span>
        </div>
        <div class="shell-pen">${s.basePenMm}мм</div>
        <div class="shell-desc">${s.velocityMps} м/с</div>
      `;
      btn.title = `${s.nameRu} — ${s.descriptionRu}`;
      btn.addEventListener('click', () => {
        this.engine.selectShell(type);
      });
      container.appendChild(btn);
      this.shellCards.set(type, btn);
    });
  }

  private bindEvents(): void {
    this.getEl('btn-mode-combat').addEventListener('click', () => {
      this.getEl('mp-modal').classList.add('hidden');
      this.engine.setMode('combat');
      this.syncAll();
    });
    this.getEl('btn-mode-sandbox').addEventListener('click', () => {
      this.getEl('mp-modal').classList.add('hidden');
      this.engine.setMode('sandbox');
      this.syncAll();
    });
    this.getEl('btn-mode-mp').addEventListener('click', () => {
      this.engine.setMode('multiplayer');
      this.getEl('mp-modal').classList.remove('hidden');
      this.syncAll();
    });

    this.getEl('btn-mute').addEventListener('click', () => {
      const muted = sound.toggleMute();
      this.getEl('btn-mute').textContent = muted ? '🔇' : '🔊';
    });

    const helpModal = this.getEl('help-modal');
    this.getEl('btn-help').addEventListener('click', () => helpModal.classList.remove('hidden'));
    this.getEl('btn-close-help').addEventListener('click', () => helpModal.classList.add('hidden'));

    this.getEl('btn-repair').addEventListener('click', () => this.engine.useRepairKit());

    // Sandbox controls
    document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.target as TankBlueprintId;
        this.engine.setSandboxTargetType(id);
        document.querySelectorAll('.btn-chip[data-target]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    const slider = this.getEl<HTMLInputElement>('sandbox-angle-slider');
    slider.addEventListener('input', () => {
      this.engine.setSandboxTargetAngleDeg(Number(slider.value));
      this.getEl('sandbox-angle-val').textContent = `${slider.value}°`;
    });

    this.getEl('btn-sandbox-reset').addEventListener('click', () => {
      this.engine.resetSandboxTarget();
    });

    this.getEl('btn-sandbox-fire').addEventListener('click', () => {
      const on = this.engine.toggleSandboxFire();
      this.getEl('btn-sandbox-fire').textContent = `Ответный огонь: ${on ? 'ВКЛ' : 'ВЫКЛ'}`;
    });

    this.getEl('btn-restart').addEventListener('click', () => {
      this.getEl('gameover-modal').classList.add('hidden');
      this.engine.startCombat();
      this.syncAll();
    });

    this.getEl('btn-go-sandbox').addEventListener('click', () => {
      this.getEl('gameover-modal').classList.add('hidden');
      this.engine.setMode('sandbox');
      this.syncAll();
    });
  }

  public syncAll(): void {
    const isSandbox = this.engine.mode === 'sandbox';
    const isMp = this.engine.mode === 'multiplayer';
    this.getEl('btn-mode-combat').classList.toggle('active', !isSandbox && !isMp);
    this.getEl('btn-mode-sandbox').classList.toggle('active', isSandbox);
    this.getEl('btn-mode-mp').classList.toggle('active', isMp);
    this.getEl('combat-stats').classList.toggle('hidden', isSandbox || isMp);
    this.getEl('sandbox-controls').classList.toggle('hidden', !isSandbox);
    this.syncDynamic();
  }

  public syncDynamic(): void {
    const p = this.engine.player;

    // Top stats
    this.getEl('stat-wave').textContent = String(this.engine.wave);
    this.getEl('stat-kills').textContent = String(this.engine.kills);
    this.getEl('stat-enemies').textContent = String(this.engine.enemies.filter((e) => e.alive).length);

    // Player HP & armor
    this.getEl('player-name').textContent = p.nameRu;
    this.getEl('player-hp-text').textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
    const hpFill = this.getEl('player-hp-fill');
    hpFill.style.width = `${hpPct}%`;
    hpFill.style.background = hpPct > 50 ? '#34d399' : hpPct > 25 ? '#facc15' : '#ef4444';

    this.getEl('armor-front-val').textContent =
      `${p.armor.front.nominalMm}мм ${p.armor.front.slopeDeg}° · ДЗ ${p.armor.front.eraCharges}/${p.armor.front.maxEraCharges}`;
    this.getEl('armor-side-val').textContent = `${p.armor.left.nominalMm}мм ${p.armor.left.slopeDeg}°`;
    this.getEl('armor-rear-val').textContent = `${p.armor.rear.nominalMm}мм ${p.armor.rear.slopeDeg}°`;

    // Modules
    (['ammoRack', 'engine', 'gun', 'tracks'] as ModuleType[]).forEach((mod) => {
      const val = Math.round(p.modules[mod]);
      const el = this.getEl(`mod-${mod}`);
      el.classList.remove('ok', 'warn', 'crit');
      el.classList.add(val >= 70 ? 'ok' : val >= 40 ? 'warn' : 'crit');
      const small = el.querySelector('small');
      if (small) small.textContent = `${val}%`;
    });

    // Repair cooldown
    const cd = this.engine.repairCooldown;
    const repairBtn = this.getEl<HTMLButtonElement>('btn-repair');
    repairBtn.disabled = cd > 0;
    this.getEl('repair-cd').textContent = cd > 0 ? `${cd.toFixed(1)}с` : 'Готов';

    // Shell cards
    SHELL_ORDER.forEach((type) => {
      const btn = this.shellCards.get(type);
      if (!btn) return;
      btn.classList.toggle('active', p.selectedShell === type);
      const scaled = createScaledShell(SHELLS[type], p.penBonusMm, p.damageScale);
      const penEl = btn.querySelector('.shell-pen');
      if (penEl) penEl.textContent = `${scaled.basePenMm}мм`;
    });

    // Reload bar
    const reloadMax = p.reloadSec;
    const reloadLeft = p.reloadTimer;
    const pct = reloadMax > 0 ? Math.max(0, Math.min(100, (1 - reloadLeft / reloadMax) * 100)) : 100;
    this.getEl('reload-fill').style.width = `${pct}%`;
    this.getEl('reload-text').textContent = reloadLeft > 0.05 ? `${reloadLeft.toFixed(2)} с` : 'Готов';

    // Sync sandbox angle slider if user rotates with Q/E
    if (this.engine.mode === 'sandbox') {
      const deg = this.engine.getSandboxTargetAngleDeg();
      this.getEl('sandbox-angle-val').textContent = `${deg}°`;
      const slider = this.getEl<HTMLInputElement>('sandbox-angle-slider');
      if (document.activeElement !== slider) {
        slider.value = String(deg);
      }
    }
  }

  public showHitReport(report: HitReport): void {
    this.getEl('inspector-empty').classList.add('hidden');
    this.getEl('inspector-content').classList.remove('hidden');

    const r = report.result;
    const badgeInfo = OUTCOME_LABELS[r.outcome];
    const badge = this.getEl('insp-outcome');
    badge.textContent = badgeInfo.text;
    badge.className = `outcome-badge ${badgeInfo.cls}`;

    this.getEl('insp-damage').textContent = r.hpDamage > 0 ? `-${r.hpDamage} HP` : '0 HP';
    this.getEl('insp-target').textContent = report.targetName;
    this.getEl('insp-zone').textContent = ZONE_NAMES_RU[r.zone];
    this.getEl('insp-shell').textContent = report.shellShortRu;
    this.getEl('insp-dist').textContent = `${report.distanceMeters} м`;

    this.getEl('insp-hangle').textContent = `${r.horizontalAngleDeg}°`;
    this.getEl('insp-slope').textContent = `${r.plateSlopeDeg}°`;
    this.getEl('insp-total-angle').textContent = `${r.totalImpactAngleDeg}°`;
    this.getEl('insp-norm').textContent = r.normalizationAppliedDeg > 0 ? `-${r.normalizationAppliedDeg}°` : '0°';
    this.getEl('insp-nominal').textContent = `${r.nominalArmorMm} мм`;
    this.getEl('insp-effective').textContent = `${r.effectiveArmorMm} мм`;

    this.getEl('insp-pen-val').textContent = `${r.rolledPenetrationMm} мм`;
    this.getEl('insp-eff-val').textContent = `${r.effectiveArmorMm} мм`;

    const maxScale = Math.max(260, r.rolledPenetrationMm * 1.15, r.effectiveArmorMm * 1.15);
    const penPct = Math.min(100, (r.rolledPenetrationMm / maxScale) * 100);
    const effPct = Math.min(100, (r.effectiveArmorMm / maxScale) * 100);
    const bar = this.getEl('insp-pen-bar');
    bar.style.width = `${penPct}%`;
    bar.style.background =
      r.outcome === 'PENETRATION'
        ? '#4ade80'
        : r.outcome === 'RICOCHET'
          ? '#38bdf8'
          : r.outcome === 'HE_SPLASH'
            ? '#fb923c'
            : '#f87171';
    this.getEl('insp-armor-marker').style.left = `${effPct}%`;

    const tags = this.getEl('insp-tags');
    tags.innerHTML = '';
    const addTag = (text: string, cls: string) => {
      const span = document.createElement('span');
      span.className = `tag ${cls}`;
      span.textContent = text;
      tags.appendChild(span);
    };
    if (r.overmatchTier === 3) addTag('Правило 3 калибров (нет рикошета)', 'cyan');
    else if (r.overmatchTier === 2) addTag('Правило 2 калибров (+норм.)', 'blue');
    if (r.eraTriggered) addTag('Динамическая защита сработала', 'white');
    if (r.outcome === 'RICOCHET') addTag(`Рикошет при ${r.ricochetAngleDeg}°`, 'cyan');

    const modEl = this.getEl('insp-module');
    if (r.moduleDamaged) {
      modEl.classList.remove('hidden');
      modEl.textContent = `Повреждён модуль: ${MODULE_NAMES_RU[r.moduleDamaged]} (-${r.moduleDamageAmount}%)`;
    } else {
      modEl.classList.add('hidden');
    }
  }

  public showWaveClear(wave: number, options: UpgradeOption[]): void {
    const modal = this.getEl('wave-modal');
    this.getEl('wave-modal-title').textContent = `Волна ${wave} зачищена!`;
    const container = this.getEl('upgrade-cards');
    container.innerHTML = '';

    for (const opt of options) {
      const card = document.createElement('button');
      card.className = 'upgrade-card';
      card.innerHTML = `
        <div class="up-icon">${opt.icon}</div>
        <div class="up-title">${opt.titleRu}</div>
        <div class="up-desc">${opt.descRu}</div>
      `;
      card.addEventListener('click', () => {
        modal.classList.add('hidden');
        this.engine.applyUpgrade(opt);
        this.syncAll();
      });
      container.appendChild(card);
    }

    modal.classList.remove('hidden');
  }

  public showGameOver(wave: number, kills: number): void {
    this.getEl('gameover-stats').textContent = `Волна ${wave} · Уничтожено машин: ${kills}`;
    this.getEl('gameover-modal').classList.remove('hidden');
  }
}
