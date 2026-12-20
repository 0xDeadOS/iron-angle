import { WebSocket } from 'ws';
import { createIronAngleServer } from '../server/src/index';
import type { MapId } from '../src/shared/maps';
import type { ClientMsg, ServerMsg } from '../src/shared/protocol';
import type { TankBlueprintId } from '../src/shared/types';

const ROOMS = Number(process.env.LOAD_ROOMS || 20);
const PLAYERS_PER_ROOM = Number(process.env.LOAD_PLAYERS_PER_ROOM || 5);
const MATCH_RUN_MS = Number(process.env.LOAD_DURATION_MS || 2500);

const TANKS: TankBlueprintId[] = [
  'player_mbt',
  'enemy_light',
  'enemy_medium',
  'enemy_heavy',
  'enemy_td',
];
const MAPS: MapId[] = ['industrial', 'pass', 'steppe'];

interface BotClient {
  ws: WebSocket;
  id: string;
  roomCode: string | null;
  playerId: string | null;
  snapshots: number;
  hits: number;
  fires: number;
  errors: number;
  seq: number;
}

function send(ws: WebSocket, msg: ClientMsg): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function connectBot(url: string, id: string): Promise<BotClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const bot: BotClient = {
      ws,
      id,
      roomCode: null,
      playerId: null,
      snapshots: 0,
      hits: 0,
      fires: 0,
      errors: 0,
      seq: 0,
    };

    ws.once('open', () => resolve(bot));
    ws.once('error', (err) => reject(err));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMsg;
      if (msg.type === 'room_joined') {
        bot.roomCode = msg.room.code;
        bot.playerId = msg.room.yourId;
      } else if (msg.type === 'snapshot') {
        bot.snapshots += 1;
      } else if (msg.type === 'fire_event') {
        bot.fires += 1;
      } else if (msg.type === 'hit_event') {
        bot.hits += 1;
      } else if (msg.type === 'error') {
        bot.errors += 1;
        console.error(`[${bot.id}] Server error:`, msg.message);
      }
    });
  });
}

function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) return resolve();
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Timeout waiting for condition in load test'));
      }
      setTimeout(check, 20);
    };
    check();
  });
}

async function main() {
  const totalClients = ROOMS * PLAYERS_PER_ROOM;
  console.log(
    `[LOAD TEST] Starting authoritative server for ${ROOMS} rooms × ${PLAYERS_PER_ROOM} players (${totalClients} clients)...`
  );

  const srv = createIronAngleServer({ port: 0, host: '127.0.0.1' });
  const port = await srv.start();
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const healthUrl = `http://127.0.0.1:${port}/health`;

  const bots = await Promise.all(
    Array.from({ length: totalClients }, (_, idx) => connectBot(wsUrl, `bot_${idx}`))
  );

  // 1. Hosts create 20 rooms
  const hosts: BotClient[] = [];
  for (let r = 0; r < ROOMS; r++) {
    const host = bots[r * PLAYERS_PER_ROOM];
    hosts.push(host);
    send(host.ws, {
      type: 'create_room',
      callsign: `Host_${r}`,
      blueprintId: TANKS[r % TANKS.length],
      name: `LoadRoom_${r}`,
      mode: r % 2 === 0 ? 'ffa' : 'teams',
      mapId: MAPS[r % MAPS.length],
      maxPlayers: PLAYERS_PER_ROOM,
      friendlyFire: false,
      ffaRespawn: true,
      isPublic: true,
    });
  }

  await waitFor(() => hosts.every((h) => h.roomCode !== null));

  // 2. Remaining players join & ready up
  for (let r = 0; r < ROOMS; r++) {
    const code = hosts[r].roomCode!;
    for (let p = 1; p < PLAYERS_PER_ROOM; p++) {
      const bot = bots[r * PLAYERS_PER_ROOM + p];
      send(bot.ws, {
        type: 'join_room',
        code,
        callsign: `P_${r}_${p}`,
        blueprintId: TANKS[(r + p) % TANKS.length],
      });
    }
  }

  await waitFor(() => bots.every((b) => b.roomCode !== null));

  for (let r = 0; r < ROOMS; r++) {
    for (let p = 1; p < PLAYERS_PER_ROOM; p++) {
      const bot = bots[r * PLAYERS_PER_ROOM + p];
      send(bot.ws, { type: 'set_ready', ready: true });
    }
  }

  await new Promise((r) => setTimeout(r, 150));

  for (const host of hosts) {
    send(host.ws, { type: 'start_match' });
  }

  await waitFor(() => bots.every((b) => b.snapshots > 0));

  // 3. Stream 25 Hz inputs from all 100 clients simultaneously
  const startedAt = Date.now();
  const inputTimer = setInterval(() => {
    const phase = (Date.now() - startedAt) / 1000;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      b.seq += 1;
      send(b.ws, {
        type: 'input',
        input: {
          seq: b.seq,
          throttle: 0.9,
          turn: Math.sin(phase + i) > 0 ? 0.6 : -0.6,
          turretAngle: (phase * 1.3 + i * 0.7) % Math.PI,
          fire: b.seq % 8 === 0,
          selectShell: null,
          repair: false,
          preferTurret: true,
        },
      });
    }
  }, 40);

  await new Promise((r) => setTimeout(r, MATCH_RUN_MS));
  clearInterval(inputTimer);

  // 4. Verify /health endpoint under load
  const healthRes = await fetch(healthUrl);
  const healthJson = (await healthRes.json()) as {
    status: string;
    rooms: number;
    clients: number;
    tickRate: number;
  };

  const totalSnapshots = bots.reduce((acc, b) => acc + b.snapshots, 0);
  const totalFires = bots.reduce((acc, b) => acc + b.fires, 0);
  const totalHits = bots.reduce((acc, b) => acc + b.hits, 0);
  const totalErrors = bots.reduce((acc, b) => acc + b.errors, 0);

  console.log(
    `[LOAD TEST] Health=${JSON.stringify(healthJson)} | Snapshots=${totalSnapshots} | FireEvents=${totalFires} | HitEvents=${totalHits} | Errors=${totalErrors}`
  );

  for (const b of bots) b.ws.close();
  await srv.close();

  if (
    healthJson.status !== 'ok' ||
    healthJson.rooms !== ROOMS ||
    healthJson.clients !== totalClients ||
    totalErrors > 0 ||
    totalSnapshots < totalClients * 10
  ) {
    throw new Error('Load test failed verification thresholds!');
  }

  console.log('[LOAD TEST] PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
