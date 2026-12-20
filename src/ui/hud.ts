import { sound } from '../game/audio';
import type { GameEngine } from '../game/engine';
import { resolveTankShell } from '../shared/ballistics/customRules';
import { SHELL_ORDER, SHELLS } from '../shared/ballistics/shells';
import type { ModuleType, PenetrationOutcome } from '../shared/ballistics/types';
import {
  COMPONENT_NAMES_RU,
  MODULE_NAMES_RU,
  ZONE_NAMES_RU,
} from '../shared/ballistics/types';
import type { HitReport, TankBlueprintId, UpgradeOption } from '../shared/types';
import { renderHitCrossSection } from './crossSection';
import { renderScoreboardTable } from './multiplayerUi';

const OUTCOME_LABELS: Record<PenetrationOutcome, { text: string; cls: string }> = {
  PENETRATION: { text: 'ПРОБИТИЕ', cls: 'pen' },
  RICOCHET: { text: 'РИКОШЕТ', cls: 'rico' },
  NON_PENETRATION: { text: 'НЕПРОБИТИЕ', cls: 'nonpen' },
  HE_SPLASH: { text: 'ОСКОЛКИ', cls: 'splash' },
  ERA_BLOCKED: { text: 'БЛОК ДЗ', cls: 'era' },
};

export interface HudCallbacks {
  onEnterMultiplayer?: () => void;
  onLeaveMultiplayer?: () => void;
  onOpenProEditor?: () => void;
}

export class HudController {
  private engine: GameEngine;
  private callbacks: HudCallbacks;
  private shellCards = new Map<string, HTMLButtonElement>();
  private scoreboardOpen = false;

  constructor(engine: GameEngine, callbacks: HudCallbacks = {}) {
    this.engine = engine;
    this.callbacks = callbacks;
    this.buildShellCards();
    this.bindEvents();
    this.syncAll();
  }

  private getEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element: #${id}`);
    return el as T;
  }

  public setScoreboardOpen(open: boolean): void {
    if (this.engine.mode !== 'multiplayer') open = false;
    this.scoreboardOpen = open;
    const modal = this.getEl('scoreboard-modal');
    modal.classList.toggle('hidden', !open);
    if (open) {
      renderScoreboardTable(
        this.getEl('scoreboard-body'),
        this.engine.scoreboard,
        this.engine.localPlayerId
      );
    }
  }

  public toggleScoreboard(): void {
    this.setScoreboardOpen(!this.scoreboardOpen);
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
      this.callbacks.onLeaveMultiplayer?.();
      this.setScoreboardOpen(false);
      this.engine.setMode('combat');
      this.syncAll();
    });
    this.getEl('btn-mode-sandbox').addEventListener('click', () => {
      this.callbacks.onLeaveMultiplayer?.();
      this.setScoreboardOpen(false);
      this.engine.setMode('sandbox');
      this.syncAll();
    });
    this.getEl('btn-mode-mp').addEventListener('click', () => {
      this.engine.setMode('multiplayer');
      this.callbacks.onEnterMultiplayer?.();
      this.syncAll();
    });

    this.getEl('btn-mute').addEventListener('click', () => {
      const muted = sound.toggleMute();
      this.getEl('btn-mute').textContent = muted ? '🔇' : '🔊';
    });

    const helpModal = this.getEl('help-modal');
    this.getEl('btn-help').addEventListener('click', () => helpModal.classList.remove('hidden'));
    this.getEl('btn-close-help').addEventListener('click', () => helpModal.classList.add('hidden'));

    this.getEl('btn-scoreboard').addEventListener('click', () => this.toggleScoreboard());
    this.getEl('btn-close-scoreboard').addEventListener('click', () => this.setScoreboardOpen(false));

    this.getEl('btn-repair').addEventListener('click', () => this.engine.useRepairKit());

    document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-sb-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.sbPlayer as TankBlueprintId;
        this.engine.setSandboxPlayerType(id);
        document
          .querySelectorAll('.btn-chip[data-sb-player]')
          .forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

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

    this.getEl('btn-sandbox-xray').addEventListener('click', () => {
      this.engine.toggleXray();
      this.syncDynamic();
    });

    this.getEl('btn-sandbox-heatmap').addEventListener('click', () => {
      this.engine.toggleHeatmap();
      this.syncDynamic();
    });

    this.getEl('btn-sandbox-pro').addEventListener('click', () => {
      this.callbacks.onOpenProEditor?.();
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
    this.getEl('mp-stats').classList.toggle('hidden', !isMp);
    this.getEl('sandbox-controls').classList.toggle('hidden', !isSandbox);
    this.getEl('kill-feed').classList.toggle('hidden', !isMp || this.engine.killFeed.length === 0);
    this.renderHitHistory();
    this.renderKillFeed();
    this.syncDynamic();
  }

  private renderKillFeed(): void {
    const el = this.getEl('kill-feed');
    if (this.engine.mode !== 'multiplayer' || this.engine.killFeed.length === 0) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }

    el.classList.remove('hidden');
    el.innerHTML = '';
    for (const k of this.engine.killFeed) {
      const row = document.createElement('div');
      row.className = 'kill-item';
      const killer = document.createElement('strong');
      killer.textContent = k.killerName;
      killer.style.color =
        k.killerTeam === 'red' ? '#f87171' : k.killerTeam === 'blue' ? '#38bdf8' : '#e2e8f0';

      const mid = document.createElement('span');
      mid.style.color = '#94a3b8';
      const weapon = k.caliberMm > 0 ? `[${k.shellShortRu} ${k.caliberMm}мм]` : '[ПОЖАР]';
      mid.textContent = `${weapon}${k.isAmmoRack ? ' 💥БК' : ''}`;

      const victim = document.createElement('strong');
      victim.textContent = k.victimName;
      victim.style.color =
        k.victimTeam === 'red' ? '#f87171' : k.victimTeam === 'blue' ? '#38bdf8' : '#e2e8f0';

      row.append(killer, mid, victim);
      el.appendChild(row);
    }
  }

  public syncDynamic(): void {
    const p = this.engine.player;

    this.getEl('stat-wave').textContent = String(this.engine.wave);
    this.getEl('stat-kills').textContent = String(this.engine.kills);
    this.getEl('stat-enemies').textContent = String(
      this.engine.enemies.filter((e) => e.alive).length
    );

    if (this.engine.mode === 'multiplayer') {
      const totalSec = Math.max(0, Math.floor(this.engine.matchTimeLeftSec));
      const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const ss = String(totalSec % 60).padStart(2, '0');
      this.getEl('mp-stat-time').textContent = `${mm}:${ss}`;

      if (this.engine.pvpMode === 'teams') {
        this.getEl('mp-stat-score-label').textContent = 'Кр : Син';
        this.getEl('mp-stat-score').textContent =
          `${this.engine.teamScores.red} : ${this.engine.teamScores.blue}`;
      } else {
        this.getEl('mp-stat-score-label').textContent = 'Лидер';
        const leader = this.engine.scoreboard[0];
        this.getEl('mp-stat-score').textContent = leader
          ? `${leader.callsign} (${leader.kills})`
          : '0';
      }

      const respawnBanner = this.getEl('mp-respawn-banner');
      if (!p.alive && this.engine.respawnTimer > 0) {
        respawnBanner.classList.remove('hidden');
        this.getEl('mp-respawn-sec').textContent = this.engine.respawnTimer.toFixed(1);
      } else {
        respawnBanner.classList.add('hidden');
      }

      if (this.scoreboardOpen) {
        renderScoreboardTable(
          this.getEl('scoreboard-body'),
          this.engine.scoreboard,
          this.engine.localPlayerId
        );
      }
    } else {
      this.getEl('mp-respawn-banner').classList.add('hidden');
    }

    this.getEl('player-name').textContent = `${p.nameRu} · ${p.caliberMm}мм`;
    this.getEl('player-hp-text').textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
    const hpFill = this.getEl('player-hp-fill');
    hpFill.style.width = `${hpPct}%`;
    hpFill.style.background = hpPct > 50 ? '#34d399' : hpPct > 25 ? '#facc15' : '#ef4444';

    const flagsEl = this.getEl('player-status-flags');
    const flags: string[] = [];
    if (p.fireTimer > 0) {
      flags.push(`<span class="status-pill fire">🔥 Пожар ${p.fireTimer.toFixed(1)}с</span>`);
    }
    if (p.trackRepairTimer > 0) {
      flags.push(`<span class="status-pill track">🔧 Гусеница ${p.trackRepairTimer.toFixed(1)}с</span>`);
    }
    if (p.modules.gun <= 0) {
      flags.push(`<span class="status-pill gun">⚠ Орудие ±4.5°</span>`);
    }
    if (flags.length > 0) {
      flagsEl.classList.remove('hidden');
      flagsEl.innerHTML = flags.join('');
    } else {
      flagsEl.classList.add('hidden');
      flagsEl.innerHTML = '';
    }

    this.getEl('armor-front-val').textContent =
      `${p.armor.front.nominalMm}/${p.turretArmor.front.nominalMm}мм · ДЗ ${p.armor.front.eraCharges}/${p.armor.front.maxEraCharges}`;
    this.getEl('armor-side-val').textContent =
      `${p.armor.left.nominalMm}/${p.turretArmor.left.nominalMm}мм`;
    this.getEl('armor-rear-val').textContent =
      `${p.armor.rear.nominalMm}/${p.turretArmor.rear.nominalMm}мм`;

    (['ammoRack', 'engine', 'gun', 'tracks'] as ModuleType[]).forEach((mod) => {
      const val = Math.round(p.modules[mod]);
      const el = this.getEl(`mod-${mod}`);
      el.classList.remove('ok', 'warn', 'crit');
      el.classList.add(val >= 70 ? 'ok' : val >= 40 ? 'warn' : 'crit');
      const small = el.querySelector('small');
      if (small) small.textContent = `${val}%`;
    });

    const cd = this.engine.repairCooldown;
    const repairBtn = this.getEl<HTMLButtonElement>('btn-repair');
    repairBtn.disabled = cd > 0 || !p.alive;
    this.getEl('repair-cd').textContent = cd > 0 ? `${cd.toFixed(1)}с` : 'Готов';

    const rules =
      this.engine.mode === 'sandbox' || this.engine.mode === 'multiplayer'
        ? this.engine.customRules
        : null;

    SHELL_ORDER.forEach((type) => {
      const btn = this.shellCards.get(type);
      if (!btn) return;
      btn.classList.toggle('active', p.selectedShell === type);
      const scaled = resolveTankShell(p, type, rules);
      const penEl = btn.querySelector('.shell-pen');
      const descEl = btn.querySelector('.shell-desc');
      if (penEl) penEl.textContent = `${scaled.basePenMm}мм`;
      if (descEl) descEl.textContent = `${scaled.caliberMm}мм · ${scaled.velocityMps} м/с`;
    });

    const reloadMax = p.lastReloadDuration || p.reloadSec;
    const reloadLeft = p.reloadTimer;
    const pct =
      reloadMax > 0 ? Math.max(0, Math.min(100, (1 - reloadLeft / reloadMax) * 100)) : 100;
    this.getEl('reload-fill').style.width = `${pct}%`;
    this.getEl('reload-text').textContent =
      reloadLeft > 0.05 ? `${reloadLeft.toFixed(2)} с` : 'Готов';

    if (this.engine.mode === 'sandbox') {
      const deg = this.engine.getSandboxTargetAngleDeg();
      this.getEl('sandbox-angle-val').textContent = `${deg}°`;
      const slider = this.getEl<HTMLInputElement>('sandbox-angle-slider');
      if (document.activeElement !== slider) {
        slider.value = String(deg);
      }
      this.getEl('btn-sandbox-xray').textContent = `[X] X-ray: ${this.engine.xrayEnabled ? 'ВКЛ' : 'ВЫКЛ'}`;
      this.getEl('btn-sandbox-heatmap').textContent = `[H] Теплокарта: ${this.engine.heatmapEnabled ? 'ВКЛ' : 'ВЫКЛ'}`;
    }
  }

  private renderHitHistory(): void {
    const historyEl = this.getEl('insp-history');
    const items = this.engine.hitHistory.slice(0, 15);
    if (items.length === 0) {
      historyEl.classList.add('hidden');
      historyEl.innerHTML = '';
      return;
    }

    historyEl.classList.remove('hidden');
    historyEl.innerHTML = '';
    for (const item of items) {
      const badge = OUTCOME_LABELS[item.result.outcome];
      const btn = document.createElement('button');
      const isSelected = this.engine.lastReport?.id === item.id;
      btn.className = `history-pill ${badge.cls} ${isSelected ? 'active' : ''}`.trim();
      const dir = item.isPlayerShot ? '→' : '←';
      const dmg = item.result.hpDamage > 0 ? `-${item.result.hpDamage}` : badge.text.slice(0, 4);
      btn.textContent = `${dir} ${item.shellShortRu} ${dmg}`;
      btn.title = `${item.shooterName} → ${item.targetName} (${COMPONENT_NAMES_RU[item.result.component]} · ${ZONE_NAMES_RU[item.result.zone]})`;
      btn.addEventListener('click', () => this.engine.selectHitReport(item.id));
      historyEl.appendChild(btn);
    }
  }

  public showHitReport(report: HitReport): void {
    this.getEl('inspector-empty').classList.add('hidden');
    this.getEl('inspector-content').classList.remove('hidden');
    this.renderHitHistory();

    const r = report.result;
    const badgeInfo = OUTCOME_LABELS[r.outcome];
    const badge = this.getEl('insp-outcome');
    badge.textContent = badgeInfo.text;
    badge.className = `outcome-badge ${badgeInfo.cls}`;

    this.getEl('insp-damage').textContent = r.hpDamage > 0 ? `-${r.hpDamage} HP` : '0 HP';
    this.getEl('insp-target').textContent = report.targetName;
    this.getEl('insp-component').textContent = COMPONENT_NAMES_RU[r.component];
    this.getEl('insp-zone').textContent = ZONE_NAMES_RU[r.zone];
    this.getEl('insp-shell').textContent = `${report.shellShortRu} ${report.caliberMm}мм`;
    this.getEl('insp-dist').textContent = `${report.distanceMeters} м`;

    renderHitCrossSection(this.getEl<HTMLCanvasElement>('insp-cross-section'), report);

    this.getEl('insp-hangle').textContent = `${r.horizontalAngleDeg}°`;
    this.getEl('insp-slope').textContent = `${r.plateSlopeDeg}°`;
    this.getEl('insp-total-angle').textContent = `${r.totalImpactAngleDeg}°`;
    this.getEl('insp-norm').textContent =
      r.normalizationAppliedDeg > 0 ? `-${r.normalizationAppliedDeg}°` : '0°';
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
    if (r.moduleHits && r.moduleHits.length > 0) {
      modEl.classList.remove('hidden');
      const parts = r.moduleHits.map((m) => `${MODULE_NAMES_RU[m.module]} (-${m.damage}%)`);
      modEl.textContent = `Конус осколков (${r.spallConeAngleDeg ?? 18}°): ${parts.join(', ')}`;
    } else if (r.moduleDamaged) {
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
