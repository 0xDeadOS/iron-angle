import './style.css';
import { GameEngine } from './game/engine';
import { GameRenderer } from './game/renderer';
import { MultiplayerClient } from './network/client';
import { HudController } from './ui/hud';
import { MultiplayerUiController } from './ui/multiplayerUi';
import { ProEditorController } from './ui/proEditor';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) throw new Error('Canvas #game-canvas not found');

const renderer = new GameRenderer(canvas);
renderer.resize();

const uiRefs: {
  hud: HudController | null;
  mpUi: MultiplayerUiController | null;
} = {
  hud: null,
  mpUi: null,
};

const mpClient = new MultiplayerClient(
  (msg) => uiRefs.mpUi?.handleServerMessage(msg),
  (status) => {
    if (status === 'connecting') uiRefs.mpUi?.setStatus('Подключение к серверу...');
    else if (status === 'disconnected') uiRefs.mpUi?.setStatus('Отключено от сервера', 'err');
  }
);

const engine = new GameEngine({
  onHitReport: (report) => uiRefs.hud?.showHitReport(report),
  onWaveClear: (wave, options) => uiRefs.hud?.showWaveClear(wave, options),
  onGameOver: (wave, kills) => uiRefs.hud?.showGameOver(wave, kills),
  onStateChange: () => uiRefs.hud?.syncAll(),
  onMpInput: (input) => mpClient.sendInput(input),
});

const mpUi = new MultiplayerUiController(engine, mpClient, () => uiRefs.hud!);
const proEditor = new ProEditorController(engine, mpUi, () => uiRefs.hud!);
const hud = new HudController(engine, {
  onEnterMultiplayer: () => mpUi.openLobby(),
  onLeaveMultiplayer: () => mpUi.leaveRoom(),
  onOpenProEditor: () => proEditor.open(),
});

uiRefs.mpUi = mpUi;
uiRefs.hud = hud;

window.addEventListener('resize', () => renderer.resize());

window.addEventListener('keydown', (e) => {
  if (mpUi.isInputFocused()) return;
  if (e.code === 'Tab' && engine.mode === 'multiplayer') {
    e.preventDefault();
    hud.setScoreboardOpen(true);
    return;
  }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
  engine.setKey(e.code, true);
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Tab' && engine.mode === 'multiplayer') {
    e.preventDefault();
    hud.setScoreboardOpen(false);
    return;
  }
  engine.setKey(e.code, false);
});

window.addEventListener('blur', () => {
  engine.clearKeys();
  hud.setScoreboardOpen(false);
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
