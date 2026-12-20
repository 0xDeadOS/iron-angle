import './style.css';
import { GameEngine } from './game/engine';
import { GameRenderer } from './game/renderer';
import type { TankBlueprintId } from './game/types';
import { MultiplayerClient } from './network/client';
import type { ServerMsg } from './network/protocol';
import { HudController } from './ui/hud';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) throw new Error('Canvas #game-canvas not found');

const renderer = new GameRenderer(canvas);
renderer.resize();

let hud: HudController;
let selectedMpTank: TankBlueprintId = 'player_mbt';
let peerBlueprint: TankBlueprintId = 'player_mbt';

const mpModal = document.getElementById('mp-modal')!;
const mpEndModal = document.getElementById('mp-end-modal')!;
const mpStatus = document.getElementById('mp-status')!;
const mpRoomBox = document.getElementById('mp-room-box')!;
const mpRoomCode = document.getElementById('mp-room-code')!;
const mpCodeInput = document.getElementById('mp-code-input') as HTMLInputElement;

function setMpStatus(text: string, cls: '' | 'ok' | 'err' = ''): void {
  mpStatus.textContent = text;
  mpStatus.className = `mp-status ${cls}`.trim();
}

const mpClient = new MultiplayerClient(
  (msg: ServerMsg) => {
    if (msg.type === 'room_created') {
      mpRoomBox.classList.remove('hidden');
      mpRoomCode.textContent = msg.code;
      setMpStatus('Ожидание соперника...', 'ok');
    } else if (msg.type === 'room_joined') {
      peerBlueprint = msg.peerBlueprint;
      mpRoomBox.classList.remove('hidden');
      mpRoomCode.textContent = msg.code;
      mpModal.classList.add('hidden');
      engine.startMultiplayerMatch(1, selectedMpTank, peerBlueprint);
    } else if (msg.type === 'peer_joined') {
      peerBlueprint = msg.peerBlueprint;
      mpModal.classList.add('hidden');
      engine.startMultiplayerMatch(0, selectedMpTank, peerBlueprint);
    } else if (msg.type === 'peer_left') {
      engine.clearRemoteOpponent();
      mpEndModal.classList.add('hidden');
      mpModal.classList.remove('hidden');
      setMpStatus('Соперник отключился. Ожидание нового игрока...', 'err');
    } else if (msg.type === 'error') {
      setMpStatus(msg.message, 'err');
    } else if (msg.type === 'state') {
      engine.applyRemoteState(msg.state);
    } else if (msg.type === 'fire') {
      engine.spawnRemoteFire(msg.payload);
    } else if (msg.type === 'hit') {
      engine.applyRemoteHit(msg.payload);
    } else if (msg.type === 'rematch') {
      mpEndModal.classList.add('hidden');
      const side = mpClient.side ?? 0;
      engine.startMultiplayerMatch(side, selectedMpTank, peerBlueprint);
    }
  },
  (status) => {
    if (status === 'connecting') setMpStatus('Подключение к серверу...');
    else if (status === 'disconnected') setMpStatus('Отключено от сервера', 'err');
  }
);

const engine = new GameEngine({
  onHitReport: (report) => hud?.showHitReport(report),
  onWaveClear: (wave, options) => hud?.showWaveClear(wave, options),
  onGameOver: (wave, kills) => hud?.showGameOver(wave, kills),
  onStateChange: () => hud?.syncAll(),
  onMpState: (state) => mpClient.sendState(state),
  onMpFire: (payload) => mpClient.sendFire(payload),
  onMpHit: (payload) => mpClient.sendHit(payload),
  onMpMatchEnd: (won) => {
    const title = document.getElementById('mp-end-title')!;
    const sub = document.getElementById('mp-end-sub')!;
    title.textContent = won ? 'Победа!' : 'Поражение';
    title.className = won ? 'modal-title' : 'modal-title danger';
    sub.textContent = won ? 'Машина соперника уничтожена' : 'Ваша машина уничтожена';
    mpEndModal.classList.remove('hidden');
  },
});

hud = new HudController(engine);

// Multiplayer lobby bindings
document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-mp-tank]').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedMpTank = btn.dataset.mpTank as TankBlueprintId;
    document.querySelectorAll('.btn-chip[data-mp-tank]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

document.getElementById('btn-mp-create')!.addEventListener('click', async () => {
  try {
    setMpStatus('Создание комнаты...');
    await mpClient.createRoom(selectedMpTank);
  } catch (err) {
    setMpStatus(err instanceof Error ? err.message : 'Ошибка подключения', 'err');
  }
});

document.getElementById('btn-mp-join')!.addEventListener('click', async () => {
  const code = mpCodeInput.value.trim().toUpperCase();
  if (code.length !== 4) {
    setMpStatus('Введите 4-значный код комнаты', 'err');
    return;
  }
  try {
    setMpStatus('Вход в комнату...');
    await mpClient.joinRoom(code, selectedMpTank);
  } catch (err) {
    setMpStatus(err instanceof Error ? err.message : 'Ошибка подключения', 'err');
  }
});

document.getElementById('btn-mp-copy')!.addEventListener('click', () => {
  const code = mpRoomCode.textContent || '';
  if (code && navigator.clipboard) {
    void navigator.clipboard.writeText(code);
    setMpStatus(`Код ${code} скопирован`, 'ok');
  }
});

document.getElementById('btn-mp-close')!.addEventListener('click', () => {
  mpClient.leave();
  mpModal.classList.add('hidden');
  engine.setMode('combat');
  hud.syncAll();
});

document.getElementById('btn-mp-rematch')!.addEventListener('click', () => {
  mpEndModal.classList.add('hidden');
  mpClient.sendRematch();
  const side = mpClient.side ?? 0;
  engine.startMultiplayerMatch(side, selectedMpTank, peerBlueprint);
});

document.getElementById('btn-mp-leave')!.addEventListener('click', () => {
  mpEndModal.classList.add('hidden');
  mpClient.leave();
  engine.setMode('combat');
  hud.syncAll();
});

window.addEventListener('resize', () => renderer.resize());

window.addEventListener('keydown', (e) => {
  if (document.activeElement === mpCodeInput) return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
  engine.setKey(e.code, true);
});

window.addEventListener('keyup', (e) => {
  engine.setKey(e.code, false);
});

window.addEventListener('blur', () => {
  engine.clearKeys();
});

canvas.addEventListener('mousemove', (e) => {
  engine.setMouseWorld(renderer.screenToWorld(e.clientX, e.clientY));
});

canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0) {
    engine.setMouseWorld(renderer.screenToWorld(e.clientX, e.clientY));
    engine.setMouseDown(true);
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) {
    engine.setMouseDown(false);
  }
});

let lastTime = performance.now();
let hudTick = 0;

function loop(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  engine.update(dt);
  renderer.render(engine);

  hudTick += dt;
  if (hudTick >= 0.08) {
    hudTick = 0;
    hud.syncDynamic();
  }

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
