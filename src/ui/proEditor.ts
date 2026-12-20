import type { GameEngine } from '../game/engine';
import {
  BUILTIN_PRESETS,
  sanitizeCustomRules,
  type CustomPlateOverride,
  type CustomRulesConfig,
  type CustomShellOverride,
} from '../shared/ballistics/customRules';
import { SHELLS } from '../shared/ballistics/shells';
import type { ArmorComponent, ArmorMaterial, ArmorZone, ShellType } from '../shared/ballistics/types';
import { TANK_BLUEPRINTS } from '../shared/tanks';
import type { HudController } from './hud';
import type { MultiplayerUiController } from './multiplayerUi';

function cloneRules(rules: CustomRulesConfig): CustomRulesConfig {
  return JSON.parse(JSON.stringify(rules)) as CustomRulesConfig;
}

export class ProEditorController {
  private engine: GameEngine;
  private mpUi: MultiplayerUiController;
  private getHud: () => HudController;

  private draft: CustomRulesConfig;
  private selectedComponent: ArmorComponent = 'hull';
  private selectedZone: ArmorZone = 'front';
  private selectedShell: ShellType = 'AP';

  private modal = document.getElementById('pro-editor-modal')!;
  private presetSelect = document.getElementById('pro-preset-select') as HTMLSelectElement;
  private nameInput = document.getElementById('pro-rules-name') as HTMLInputElement;
  private compSelect = document.getElementById('pro-armor-comp') as HTMLSelectElement;
  private zoneSelect = document.getElementById('pro-armor-zone') as HTMLSelectElement;
  private armorNomInput = document.getElementById('pro-armor-nom') as HTMLInputElement;
  private armorSlopeInput = document.getElementById('pro-armor-slope') as HTMLInputElement;
  private armorMatSelect = document.getElementById('pro-armor-mat') as HTMLSelectElement;
  private armorSpacedInput = document.getElementById('pro-armor-spaced') as HTMLInputElement;
  private armorEraInput = document.getElementById('pro-armor-era') as HTMLInputElement;

  private shellSelect = document.getElementById('pro-shell-select') as HTMLSelectElement;
  private shellCalInput = document.getElementById('pro-shell-cal') as HTMLInputElement;
  private shellVelInput = document.getElementById('pro-shell-vel') as HTMLInputElement;
  private shellPenInput = document.getElementById('pro-shell-pen') as HTMLInputElement;
  private shellDropInput = document.getElementById('pro-shell-drop') as HTMLInputElement;
  private shellNormInput = document.getElementById('pro-shell-norm') as HTMLInputElement;
  private shellRicoStartInput = document.getElementById('pro-shell-rico-start') as HTMLInputElement;
  private shellRicoAutoInput = document.getElementById('pro-shell-rico-auto') as HTMLInputElement;
  private shellDmgInput = document.getElementById('pro-shell-dmg') as HTMLInputElement;

  private jsonArea = document.getElementById('pro-json-area') as HTMLTextAreaElement;
  private statusEl = document.getElementById('pro-status')!;

  constructor(
    engine: GameEngine,
    mpUi: MultiplayerUiController,
    getHud: () => HudController
  ) {
    this.engine = engine;
    this.mpUi = mpUi;
    this.getHud = getHud;
    this.draft = cloneRules(BUILTIN_PRESETS[0]);
    this.populatePresets();
    this.bindEvents();
  }

  public open(): void {
    this.draft = this.engine.customRules
      ? cloneRules(this.engine.customRules)
      : cloneRules(BUILTIN_PRESETS[0]);
    this.syncFieldsFromDraft();
    this.statusEl.textContent = '';
    this.modal.classList.remove('hidden');
  }

  public close(): void {
    this.modal.classList.add('hidden');
  }

  private populatePresets(): void {
    this.presetSelect.innerHTML = '';
    BUILTIN_PRESETS.forEach((preset, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = preset.name;
      this.presetSelect.appendChild(opt);
    });
  }

  private getTargetId() {
    return this.engine.sandboxTargetType;
  }

  private getBasePlate(): CustomPlateOverride {
    const tid = this.getTargetId();
    const bp = TANK_BLUEPRINTS[tid];
    const plate =
      this.selectedComponent === 'turret'
        ? bp.turretArmor[this.selectedZone]
        : bp.armor[this.selectedZone];
    const tOv = this.draft.tanks?.[tid];
    const existing =
      this.selectedComponent === 'turret'
        ? tOv?.turretArmor?.[this.selectedZone]
        : tOv?.armor?.[this.selectedZone];

    return {
      nominalMm: existing?.nominalMm ?? plate.nominalMm,
      slopeDeg: existing?.slopeDeg ?? plate.slopeDeg,
      material: existing?.material ?? plate.material,
      spacedMm: existing?.spacedMm ?? plate.spacedMm,
      eraCharges: existing?.eraCharges ?? plate.maxEraCharges,
    };
  }

  private getBaseShell(): Required<
    Pick<
      CustomShellOverride,
      | 'caliberMm'
      | 'velocityMps'
      | 'basePenMm'
      | 'penDropPer100m'
      | 'normalizationDeg'
      | 'ricochetStartDeg'
      | 'autoRicochetDeg'
      | 'damage'
    >
  > {
    const base = SHELLS[this.selectedShell];
    const ov = this.draft.shells?.[this.selectedShell];
    return {
      caliberMm: ov?.caliberMm ?? base.caliberMm,
      velocityMps: ov?.velocityMps ?? base.velocityMps,
      basePenMm: ov?.basePenMm ?? base.basePenMm,
      penDropPer100m: ov?.penDropPer100m ?? base.penDropPer100m,
      normalizationDeg: ov?.normalizationDeg ?? base.normalizationDeg,
      ricochetStartDeg: ov?.ricochetStartDeg ?? base.ricochetStartDeg,
      autoRicochetDeg: ov?.autoRicochetDeg ?? base.autoRicochetDeg,
      damage: ov?.damage ?? base.damage,
    };
  }

  private syncFieldsFromDraft(): void {
    this.nameInput.value = this.draft.name;
    this.compSelect.value = this.selectedComponent;
    this.zoneSelect.value = this.selectedZone;
    const plate = this.getBasePlate();
    this.armorNomInput.value = String(plate.nominalMm ?? 80);
    this.armorSlopeInput.value = String(plate.slopeDeg ?? 0);
    this.armorMatSelect.value = plate.material ?? 'RHA';
    this.armorSpacedInput.value = String(plate.spacedMm ?? 0);
    this.armorEraInput.value = String(plate.eraCharges ?? 0);

    this.shellSelect.value = this.selectedShell;
    const sh = this.getBaseShell();
    this.shellCalInput.value = String(sh.caliberMm);
    this.shellVelInput.value = String(sh.velocityMps);
    this.shellPenInput.value = String(sh.basePenMm);
    this.shellDropInput.value = String(sh.penDropPer100m);
    this.shellNormInput.value = String(sh.normalizationDeg);
    this.shellRicoStartInput.value = String(sh.ricochetStartDeg);
    this.shellRicoAutoInput.value = String(sh.autoRicochetDeg);
    this.shellDmgInput.value = String(sh.damage);

    this.jsonArea.value = JSON.stringify(this.draft, null, 2);
  }

  private writeArmorToDraft(): void {
    const tid = this.getTargetId();
    this.draft.name = this.nameInput.value.trim() || 'Своя конфигурация';
    if (!this.draft.tanks) this.draft.tanks = {};
    if (!this.draft.tanks[tid]) this.draft.tanks[tid] = {};
    const tankOv = this.draft.tanks[tid]!;
    const platePatch: CustomPlateOverride = {
      nominalMm: Number(this.armorNomInput.value),
      slopeDeg: Number(this.armorSlopeInput.value),
      material: this.armorMatSelect.value as ArmorMaterial,
      spacedMm: Number(this.armorSpacedInput.value),
      eraCharges: Number(this.armorEraInput.value),
    };
    if (this.selectedComponent === 'turret') {
      if (!tankOv.turretArmor) tankOv.turretArmor = {};
      tankOv.turretArmor[this.selectedZone] = platePatch;
    } else {
      if (!tankOv.armor) tankOv.armor = {};
      tankOv.armor[this.selectedZone] = platePatch;
    }
    this.draft = sanitizeCustomRules(this.draft) ?? { name: this.draft.name };
    this.jsonArea.value = JSON.stringify(this.draft, null, 2);
  }

  private writeShellToDraft(): void {
    this.draft.name = this.nameInput.value.trim() || 'Своя конфигурация';
    if (!this.draft.shells) this.draft.shells = {};
    this.draft.shells[this.selectedShell] = {
      caliberMm: Number(this.shellCalInput.value),
      velocityMps: Number(this.shellVelInput.value),
      basePenMm: Number(this.shellPenInput.value),
      penDropPer100m: Number(this.shellDropInput.value),
      normalizationDeg: Number(this.shellNormInput.value),
      ricochetStartDeg: Number(this.shellRicoStartInput.value),
      autoRicochetDeg: Number(this.shellRicoAutoInput.value),
      damage: Number(this.shellDmgInput.value),
    };
    this.draft = sanitizeCustomRules(this.draft) ?? { name: this.draft.name };
    this.jsonArea.value = JSON.stringify(this.draft, null, 2);
  }

  private bindEvents(): void {
    document.getElementById('btn-pro-close')!.addEventListener('click', () => this.close());

    this.presetSelect.addEventListener('change', () => {
      const idx = Number(this.presetSelect.value);
      const preset = BUILTIN_PRESETS[idx];
      if (preset) {
        this.draft = cloneRules(preset);
        this.syncFieldsFromDraft();
        this.statusEl.textContent = `Загружен пресет «${preset.name}»`;
      }
    });

    this.compSelect.addEventListener('change', () => {
      this.selectedComponent = this.compSelect.value as ArmorComponent;
      this.syncFieldsFromDraft();
    });
    this.zoneSelect.addEventListener('change', () => {
      this.selectedZone = this.zoneSelect.value as ArmorZone;
      this.syncFieldsFromDraft();
    });
    this.shellSelect.addEventListener('change', () => {
      this.selectedShell = this.shellSelect.value as ShellType;
      this.syncFieldsFromDraft();
    });

    [
      this.nameInput,
      this.armorNomInput,
      this.armorSlopeInput,
      this.armorMatSelect,
      this.armorSpacedInput,
      this.armorEraInput,
    ].forEach((el) => el.addEventListener('change', () => this.writeArmorToDraft()));

    [
      this.shellCalInput,
      this.shellVelInput,
      this.shellPenInput,
      this.shellDropInput,
      this.shellNormInput,
      this.shellRicoStartInput,
      this.shellRicoAutoInput,
      this.shellDmgInput,
    ].forEach((el) => el.addEventListener('change', () => this.writeShellToDraft()));

    document.getElementById('btn-pro-apply')!.addEventListener('click', () => {
      this.writeArmorToDraft();
      this.writeShellToDraft();
      this.engine.setCustomRules(cloneRules(this.draft));
      this.getHud().syncAll();
      this.statusEl.textContent = 'Применено на Полигоне!';
    });

    document.getElementById('btn-pro-reset')!.addEventListener('click', () => {
      this.draft = cloneRules(BUILTIN_PRESETS[0]);
      this.engine.setCustomRules(null);
      this.mpUi.setCustomRulesForRoom(null);
      this.syncFieldsFromDraft();
      this.getHud().syncAll();
      this.statusEl.textContent = 'Восстановлены стандартные ТТХ';
    });

    document.getElementById('btn-pro-export')!.addEventListener('click', () => {
      this.writeArmorToDraft();
      this.writeShellToDraft();
      const json = JSON.stringify(this.draft, null, 2);
      this.jsonArea.value = json;
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(json);
      }
      this.statusEl.textContent = 'JSON скопирован в буфер обмена';
    });

    document.getElementById('btn-pro-import')!.addEventListener('click', () => {
      try {
        const parsed = JSON.parse(this.jsonArea.value);
        const sanitized = sanitizeCustomRules(parsed);
        if (!sanitized) {
          this.statusEl.textContent = 'Некорректная структура JSON';
          return;
        }
        this.draft = sanitized;
        this.syncFieldsFromDraft();
        this.engine.setCustomRules(cloneRules(this.draft));
        this.getHud().syncAll();
        this.statusEl.textContent = `Импортировано: ${this.draft.name}`;
      } catch {
        this.statusEl.textContent = 'Ошибка формата JSON';
      }
    });

    document.getElementById('btn-pro-attach-mp')!.addEventListener('click', () => {
      this.writeArmorToDraft();
      this.writeShellToDraft();
      this.mpUi.setCustomRulesForRoom(cloneRules(this.draft));
      this.statusEl.textContent = 'Прикреплено для приватной комнаты (снимите «Открытая»)';
    });
  }
}
