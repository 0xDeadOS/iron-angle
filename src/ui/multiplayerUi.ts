import type { GameEngine } from '../game/engine';
import type { MultiplayerClient } from '../network/client';
import type { CustomRulesConfig } from '../shared/ballistics/customRules';
import { getMapById, type MapId } from '../shared/maps';
import type {
  MatchEndPayload,
  RoomStatePayload,
  RoomSummary,
  ServerMsg,
} from '../shared/protocol';
import { TANK_BLUEPRINTS } from '../shared/tanks';
import type { PlayerScoreRow, PvpMode, TankBlueprintId } from '../shared/types';
import type { HudController } from './hud';

export class MultiplayerUiController {
  private engine: GameEngine;
  private mpClient: MultiplayerClient;
  private getHud: () => HudController;

  public selectedMpTank: TankBlueprintId = 'player_mbt';
  public currentRoom: RoomStatePayload | null = null;
  public attachedCustomRules: CustomRulesConfig | null = null;

  private mpModal = document.getElementById('mp-modal')!;
  private mpEndModal = document.getElementById('mp-end-modal')!;
  private mpStatus = document.getElementById('mp-status')!;
  private browseView = document.getElementById('mp-browse-view')!;
  private roomView = document.getElementById('mp-room-view')!;
  private roomsList = document.getElementById('mp-rooms-list')!;
  private playersList = document.getElementById('mp-players-list')!;

  private callsignInput = document.getElementById('mp-callsign') as HTMLInputElement;
  private codeInput = document.getElementById('mp-code-input') as HTMLInputElement;
  private roomNameInput = document.getElementById('mp-room-name') as HTMLInputElement;
  private modeSelect = document.getElementById('mp-mode-select') as HTMLSelectElement;
  private mapSelect = document.getElementById('mp-map-select') as HTMLSelectElement;
  private maxPlayersSelect = document.getElementById('mp-max-players') as HTMLSelectElement;
  private isPublicCheck = document.getElementById('mp-is-public') as HTMLInputElement;
  private ffaRespawnCheck = document.getElementById('mp-ffa-respawn') as HTMLInputElement;
  private ffCheck = document.getElementById('mp-friendly-fire') as HTMLInputElement;
  private customRulesInfo = document.getElementById('mp-custom-rules-info')!;

  private roomTitle = document.getElementById('mp-room-title')!;
  private roomMeta = document.getElementById('mp-room-meta')!;
  private roomCode = document.getElementById('mp-room-code')!;
  private hostControls = document.getElementById('mp-host-controls')!;
  private roomModeSelect = document.getElementById('mp-room-mode') as HTMLSelectElement;
  private roomMapSelect = document.getElementById('mp-room-map') as HTMLSelectElement;
  private roomRespawnCheck = document.getElementById('mp-room-respawn') as HTMLInputElement;
  private roomFfCheck = document.getElementById('mp-room-ff') as HTMLInputElement;
  private teamActions = document.getElementById('mp-team-actions')!;

  private btnReady = document.getElementById('btn-mp-ready') as HTMLButtonElement;
  private btnStart = document.getElementById('btn-mp-start') as HTMLButtonElement;
  private btnRematch = document.getElementById('btn-mp-rematch') as HTMLButtonElement;
  private btnReturnLobby = document.getElementById('btn-mp-return-lobby') as HTMLButtonElement;
  private voteMapSelect = document.getElementById('mp-vote-map') as HTMLSelectElement;
  private mpRematchStatus = document.getElementById('mp-rematch-status')!;

  constructor(
    engine: GameEngine,
    mpClient: MultiplayerClient,
    getHud: () => HudController
  ) {
    this.engine = engine;
    this.mpClient = mpClient;
    this.getHud = getHud;
    this.bindEvents();
  }

  public isInputFocused(): boolean {
    const active = document.activeElement;
    return (
      active === this.codeInput ||
      active === this.callsignInput ||
      active === this.roomNameInput ||
      (active instanceof HTMLInputElement && active.type !== 'range' && active.type !== 'checkbox') ||
      active instanceof HTMLTextAreaElement
    );
  }

  public setCustomRulesForRoom(rules: CustomRulesConfig | null): void {
    this.attachedCustomRules = rules;
    if (rules) {
      this.customRulesInfo.classList.remove('hidden');
      this.customRulesInfo.textContent = `Кастом-правила: ${rules.name} (приватные комнаты)`;
    } else {
      this.customRulesInfo.classList.add('hidden');
      this.customRulesInfo.textContent = '';
    }
  }

  public setStatus(text: string, cls: '' | 'ok' | 'err' = ''): void {
    this.mpStatus.textContent = text;
    this.mpStatus.className = `mp-status ${cls}`.trim();
  }

  public openLobby(): void {
    this.mpEndModal.classList.add('hidden');
    this.mpModal.classList.remove('hidden');
    if (this.currentRoom) {
      this.renderRoomView(this.currentRoom);
    } else {
      this.browseView.classList.remove('hidden');
      this.roomView.classList.add('hidden');
      void this.mpClient.listRooms().catch((err) => {
        this.setStatus(err instanceof Error ? err.message : 'Сервер недоступен', 'err');
      });
    }
  }

  public hideAllModals(): void {
    this.mpModal.classList.add('hidden');
    this.mpEndModal.classList.add('hidden');
  }

  public leaveRoom(): void {
    this.mpClient.leave();
    this.currentRoom = null;
    this.browseView.classList.remove('hidden');
    this.roomView.classList.add('hidden');
    this.setStatus('Не подключено');
    this.hideAllModals();
  }

  public handleServerMessage(msg: ServerMsg): void {
    switch (msg.type) {
      case 'room_list':
        this.renderRoomsList(msg.rooms);
        break;
      case 'room_joined':
      case 'room_state':
        this.currentRoom = msg.room;
        if (msg.room.phase === 'lobby') {
          this.mpEndModal.classList.add('hidden');
          if (this.engine.mode === 'multiplayer') {
            this.mpModal.classList.remove('hidden');
          }
          this.renderRoomView(msg.room);
        } else if (msg.room.phase === 'ended') {
          this.updateRematchStatus(msg.room);
        }
        break;
      case 'match_started':
        this.currentRoom = msg.room;
        this.hideAllModals();
        this.engine.startAuthoritativeMatch(msg.room, msg.snapshot);
        this.getHud().syncAll();
        break;
      case 'snapshot':
        this.engine.applyServerSnapshot(msg.snapshot);
        break;
      case 'fire_event':
        this.engine.handleServerFireEvent(msg.payload);
        break;
      case 'hit_event':
        this.engine.handleServerHitEvent(msg.payload);
        break;
      case 'splash_wave':
        this.engine.handleServerSplashWave(msg.payload.pos, msg.payload.radius);
        break;
      case 'kill_event':
        this.engine.handleServerKillEvent(msg.payload);
        break;
      case 'match_ended':
        this.engine.endAuthoritativeMatch();
        this.showMatchEnd(msg.payload);
        break;
      case 'error':
        this.setStatus(msg.message, 'err');
        break;
    }
  }

  private renderRoomsList(rooms: RoomSummary[]): void {
    this.roomsList.innerHTML = '';
    if (rooms.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty';
      empty.textContent = 'Нет активных открытых комнат — создайте свою!';
      this.roomsList.appendChild(empty);
      return;
    }

    for (const r of rooms) {
      const row = document.createElement('div');
      row.className = 'mp-room-item';

      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = r.name;
      const sub = document.createElement('div');
      sub.className = 'mp-room-item-sub';
      const mapName = getMapById(r.mapId).nameRu;
      const modeLabel = r.mode === 'teams' ? 'Команды' : 'FFA';
      const phaseLabel = r.phase === 'playing' ? 'В бою' : 'Лобби';
      sub.textContent = `${modeLabel} · ${mapName} · ${r.playerCount}/${r.maxPlayers} · ${phaseLabel}${r.hasCustomRules ? ' · Кастом' : ''}`;
      info.append(title, sub);

      const btn = document.createElement('button');
      btn.className = 'btn-chip active';
      btn.textContent = 'Войти';
      btn.disabled = r.playerCount >= r.maxPlayers;
      btn.addEventListener('click', () => {
        void this.joinByCode(r.code);
      });

      row.append(info, btn);
      this.roomsList.appendChild(row);
    }
  }

  private renderRoomView(room: RoomStatePayload): void {
    this.browseView.classList.add('hidden');
    this.roomView.classList.remove('hidden');

    const mapName = getMapById(room.mapId).nameRu;
    const modeLabel = room.mode === 'teams' ? 'Команды' : 'FFA (Все против всех)';
    this.roomTitle.textContent = room.name;
    this.roomMeta.textContent = `${modeLabel} · ${mapName} · ${room.players.length}/${room.maxPlayers}${room.customRules ? ` · Правила: ${room.customRules.name}` : ''}`;
    this.roomCode.textContent = room.code;
    this.setStatus('В комнате', 'ok');

    const isHost = room.hostId === room.yourId;
    this.hostControls.classList.toggle('hidden', !isHost);
    this.btnStart.classList.toggle('hidden', !isHost);
    this.teamActions.classList.toggle('hidden', room.mode !== 'teams');

    if (isHost) {
      this.roomModeSelect.value = room.mode;
      this.roomMapSelect.value = room.mapId;
      this.roomRespawnCheck.checked = room.ffaRespawn;
      this.roomFfCheck.checked = room.friendlyFire;
    }

    const me = room.players.find((p) => p.id === room.yourId);
    this.btnReady.classList.toggle('hidden', isHost);
    if (me) {
      this.btnReady.textContent = me.ready ? 'Отменить готовность' : 'Готов';
    }

    this.playersList.innerHTML = '';
    for (const p of room.players) {
      const row = document.createElement('div');
      row.className = `mp-player-row ${p.team === 'red' ? 'red' : p.team === 'blue' ? 'blue' : ''}`.trim();

      const left = document.createElement('div');
      const bp = TANK_BLUEPRINTS[p.blueprintId];
      const nameSpan = document.createElement('strong');
      nameSpan.textContent = `${p.id === room.hostId ? '★ ' : ''}${p.callsign}`;
      const tankSpan = document.createElement('span');
      tankSpan.className = 'mp-room-item-sub';
      tankSpan.textContent = ` · ${bp.nameRu} (${bp.caliberMm}мм)`;
      left.append(nameSpan, tankSpan);

      const badges = document.createElement('div');
      badges.className = 'mp-player-badges';
      if (room.mode === 'teams') {
        const teamBadge = document.createElement('span');
        teamBadge.textContent = p.team === 'red' ? 'Красные' : 'Синие';
        teamBadge.style.color = p.team === 'red' ? 'var(--red)' : 'var(--accent)';
        badges.appendChild(teamBadge);
      }
      const readyBadge = document.createElement('span');
      readyBadge.className = p.ready ? 'badge-ready' : 'badge-wait';
      readyBadge.textContent = !p.connected ? 'Офлайн' : p.ready ? '✓ Готов' : 'Ожидает';
      badges.appendChild(readyBadge);

      row.append(left, badges);
      this.playersList.appendChild(row);
    }
  }

  private showMatchEnd(summary: MatchEndPayload): void {
    const title = document.getElementById('mp-end-title')!;
    const sub = document.getElementById('mp-end-sub')!;
    const isWin =
      (summary.winnerId && summary.winnerId === this.engine.localPlayerId) ||
      (summary.winnerTeam &&
        summary.winnerTeam !== 'ffa' &&
        summary.winnerTeam === this.engine.player.team);

    title.textContent =
      summary.winnerTeam === null && summary.winnerId === null
        ? 'Ничья'
        : isWin
          ? `Победа — ${summary.winnerName}!`
          : `Победил(а): ${summary.winnerName}`;
    title.className = isWin ? 'modal-title' : 'modal-title danger';
    sub.textContent = summary.reason;

    const endBoard = document.getElementById('mp-end-scoreboard')!;
    renderScoreboardTable(endBoard, summary.scoreboard, this.engine.localPlayerId);

    this.voteMapSelect.value = this.engine.currentMapId;
    this.btnRematch.disabled = false;
    this.btnRematch.textContent = 'Реванш';
    const isHost = this.currentRoom?.hostId === this.currentRoom?.yourId;
    this.btnReturnLobby.classList.toggle('hidden', !isHost);
    this.mpRematchStatus.textContent = '';
    this.mpEndModal.classList.remove('hidden');
  }

  private updateRematchStatus(room: RoomStatePayload): void {
    const voted = room.rematchVotes.readyIds.length;
    const total = room.rematchVotes.totalCount;
    const mapSummary = Object.entries(room.mapVotes)
      .map(([m, c]) => `${getMapById(m as MapId).nameRu}: ${c}`)
      .join(', ');
    this.mpRematchStatus.textContent = `Голоса за реванш: ${voted}/${total}${mapSummary ? ` (${mapSummary})` : ''}`;
  }

  private async joinByCode(code: string): Promise<void> {
    try {
      this.setStatus('Подключение к комнате...');
      const callsign = this.callsignInput.value.trim() || 'Танкист';
      await this.mpClient.joinRoom(code, callsign, this.selectedMpTank);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : 'Ошибка подключения', 'err');
    }
  }

  private bindEvents(): void {
    document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-mp-tank]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedMpTank = btn.dataset.mpTank as TankBlueprintId;
        document.querySelectorAll('.btn-chip[data-mp-tank]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (this.currentRoom) {
          this.mpClient.selectTank(this.selectedMpTank);
        }
      });
    });

    document.getElementById('btn-mp-refresh')!.addEventListener('click', () => {
      void this.mpClient.listRooms().catch((err) => {
        this.setStatus(err instanceof Error ? err.message : 'Ошибка подключения', 'err');
      });
    });

    document.getElementById('btn-mp-create')!.addEventListener('click', async () => {
      try {
        this.setStatus('Создание комнаты...');
        await this.mpClient.createRoom({
          callsign: this.callsignInput.value.trim() || 'Танкист',
          blueprintId: this.selectedMpTank,
          name: this.roomNameInput.value.trim() || 'Тактический полигон',
          mode: this.modeSelect.value as PvpMode,
          mapId: this.mapSelect.value as MapId,
          maxPlayers: Number(this.maxPlayersSelect.value) || 8,
          isPublic: this.isPublicCheck.checked,
          ffaRespawn: this.ffaRespawnCheck.checked,
          friendlyFire: this.ffCheck.checked,
          customRules: !this.isPublicCheck.checked ? this.attachedCustomRules : null,
        });
      } catch (err) {
        this.setStatus(err instanceof Error ? err.message : 'Ошибка подключения', 'err');
      }
    });

    document.getElementById('btn-mp-join')!.addEventListener('click', () => {
      const code = this.codeInput.value.trim().toUpperCase();
      if (code.length !== 4) {
        this.setStatus('Введите 4-значный код комнаты', 'err');
        return;
      }
      void this.joinByCode(code);
    });

    document.getElementById('btn-mp-copy')!.addEventListener('click', () => {
      const code = this.roomCode.textContent || '';
      if (code && navigator.clipboard) {
        void navigator.clipboard.writeText(code);
        this.setStatus(`Код ${code} скопирован`, 'ok');
      }
    });

    // Host live room settings
    this.roomModeSelect.addEventListener('change', () => {
      this.mpClient.updateRoom({ mode: this.roomModeSelect.value as PvpMode });
    });
    this.roomMapSelect.addEventListener('change', () => {
      this.mpClient.updateRoom({ mapId: this.roomMapSelect.value as MapId });
    });
    this.roomRespawnCheck.addEventListener('change', () => {
      this.mpClient.updateRoom({ ffaRespawn: this.roomRespawnCheck.checked });
    });
    this.roomFfCheck.addEventListener('change', () => {
      this.mpClient.updateRoom({ friendlyFire: this.roomFfCheck.checked });
    });
    document.getElementById('btn-mp-autobalance')!.addEventListener('click', () => {
      this.mpClient.autobalance();
    });

    document.getElementById('btn-team-red')!.addEventListener('click', () => {
      this.mpClient.selectTeam('red');
    });
    document.getElementById('btn-team-blue')!.addEventListener('click', () => {
      this.mpClient.selectTeam('blue');
    });

    this.btnReady.addEventListener('click', () => {
      const me = this.currentRoom?.players.find((p) => p.id === this.currentRoom?.yourId);
      this.mpClient.setReady(!me?.ready);
    });

    this.btnStart.addEventListener('click', () => {
      this.mpClient.startMatch();
    });

    document.getElementById('btn-mp-leave-room')!.addEventListener('click', () => {
      this.mpClient.leave();
      this.currentRoom = null;
      this.browseView.classList.remove('hidden');
      this.roomView.classList.add('hidden');
      void this.mpClient.listRooms().catch(() => {});
    });

    document.getElementById('btn-mp-close')!.addEventListener('click', () => {
      this.leaveRoom();
      this.engine.setMode('combat');
      this.getHud().syncAll();
    });

    this.btnRematch.addEventListener('click', () => {
      this.btnRematch.disabled = true;
      this.btnRematch.textContent = 'Голос учтён';
      this.mpClient.voteRematch(this.voteMapSelect.value as MapId);
    });

    this.btnReturnLobby.addEventListener('click', () => {
      this.mpEndModal.classList.add('hidden');
      this.mpClient.returnToLobby();
    });

    document.getElementById('btn-mp-leave')!.addEventListener('click', () => {
      this.leaveRoom();
      this.engine.setMode('combat');
      this.getHud().syncAll();
    });
  }
}

export function renderScoreboardTable(
  container: HTMLElement,
  rows: PlayerScoreRow[],
  localId: string | null
): void {
  container.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'score-row head';
  head.innerHTML =
    '<span>Игрок</span><span>Техника</span><span>Команда</span><span>Фраги</span><span>Смерти</span><span>Урон</span>';
  container.appendChild(head);

  for (const r of rows) {
    const row = document.createElement('div');
    const cls = [
      'score-row',
      r.team === 'red' ? 'red' : r.team === 'blue' ? 'blue' : '',
      r.id === localId ? 'me' : '',
    ]
      .filter(Boolean)
      .join(' ');
    row.className = cls;

    const c1 = document.createElement('strong');
    c1.textContent = `${r.callsign}${r.alive ? '' : ' ☠'}`;
    const c2 = document.createElement('span');
    c2.textContent = TANK_BLUEPRINTS[r.blueprintId].shortRu;
    const c3 = document.createElement('span');
    c3.textContent = r.team === 'red' ? 'Красные' : r.team === 'blue' ? 'Синие' : 'FFA';
    const c4 = document.createElement('strong');
    c4.textContent = String(r.kills);
    const c5 = document.createElement('span');
    c5.textContent = String(r.deaths);
    const c6 = document.createElement('span');
    c6.textContent = String(r.damageDealt);

    row.append(c1, c2, c3, c4, c5, c6);
    container.appendChild(row);
  }
}
