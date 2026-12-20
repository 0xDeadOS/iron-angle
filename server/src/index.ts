import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerMsg } from '../../src/shared/protocol';
import { TokenBucketRateLimiter } from './rateLimit';
import { SERVER_FIXED_DT, SERVER_TICK_RATE } from './room';
import { RoomManager } from './roomManager';
import { validateClientMessage } from './validation';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

interface ClientSession {
  ws: WebSocket;
  isAlive: boolean;
  roomCode: string | null;
  playerId: string | null;
  msgLimiter: TokenBucketRateLimiter;
  roomCreateLimiter: TokenBucketRateLimiter;
}

export interface ServerConfig {
  port?: number;
  host?: string;
  distDir?: string;
  allowedOrigins?: string[];
  heartbeatMs?: number;
}

function sendJson(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export function createIronAngleServer(config: ServerConfig = {}) {
  const port = config.port ?? Number(process.env.PORT || 3001);
  const host = config.host ?? process.env.HOST ?? '0.0.0.0';
  const heartbeatMs = config.heartbeatMs ?? 12_000;
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = config.allowedOrigins ?? envOrigins;
  const maxRooms = Number(process.env.MAX_ROOMS || 100);

  const distCandidates = [
    config.distDir,
    process.env.DIST_DIR,
    resolve(process.cwd(), 'dist'),
    resolve(fileURLToPath(new URL('../dist', import.meta.url))),
    resolve(fileURLToPath(new URL('../../dist', import.meta.url))),
  ].filter((p): p is string => Boolean(p));

  const distDir =
    distCandidates.find((dir) => existsSync(join(dir, 'index.html'))) ??
    distCandidates[0];
  const hasDist = existsSync(join(distDir, 'index.html'));

  const roomManager = new RoomManager();
  const sessions = new Map<WebSocket, ClientSession>();
  const startedAtMs = Date.now();

  function isOriginAllowed(originHeader: string | undefined): boolean {
    if (allowedOrigins.length === 0) return true;
    if (!originHeader) return true;
    return allowedOrigins.includes(originHeader);
  }

  function serveStatic(req: IncomingMessage, res: ServerResponse): void {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname === '/health') {
      const payload = JSON.stringify({
        status: 'ok',
        uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
        rooms: roomManager.rooms.size,
        clients: sessions.size,
        tickRate: SERVER_TICK_RATE,
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(payload);
      return;
    }

    if (!hasDist) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('IRON ANGLE WebSocket server running. Build frontend with npm run build.');
      return;
    }

    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/index.html';
    const candidate = resolve(distDir, `.${relPath}`);

    if (!candidate.startsWith(distDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let targetFile = candidate;
    if (!existsSync(targetFile) || statSync(targetFile).isDirectory()) {
      targetFile = join(distDir, 'index.html');
    }

    const ext = extname(targetFile);
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl =
      ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';

    const body = readFileSync(targetFile);
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }

  const httpServer = createServer(serveStatic);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isOriginAllowed(req.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  function broadcastLobbyLists(): void {
    const rooms = roomManager.listPublicRooms();
    for (const s of sessions.values()) {
      if (!s.roomCode) {
        sendJson(s.ws, { type: 'room_list', rooms });
      }
    }
  }

  function detachSessionFromRoom(session: ClientSession, immediate = false): void {
    if (!session.roomCode || !session.playerId) return;
    const room = roomManager.getRoom(session.roomCode);
    const prevPlayerId = session.playerId;
    const prevCode = session.roomCode;
    session.roomCode = null;
    session.playerId = null;

    if (room) {
      room.handleDisconnect(prevPlayerId, immediate);
      if (room.players.size === 0) {
        roomManager.rooms.delete(prevCode);
      }
      broadcastLobbyLists();
    }
  }

  wss.on('connection', (ws) => {
    const session: ClientSession = {
      ws,
      isAlive: true,
      roomCode: null,
      playerId: null,
      msgLimiter: new TokenBucketRateLimiter(120, 75),
      roomCreateLimiter: new TokenBucketRateLimiter(4, 0.25),
    };
    sessions.set(ws, session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    // Send initial public room list on connect
    roomManager.broadcastRoomListTo((msg) => sendJson(ws, msg));

    ws.on('message', (raw) => {
      if (!session.msgLimiter.consume(1)) {
        sendJson(ws, { type: 'error', message: 'Слишком высокая частота сообщений' });
        return;
      }

      const msg = validateClientMessage(raw.toString());
      if (!msg) {
        sendJson(ws, { type: 'error', message: 'Некорректное сообщение протокола' });
        return;
      }

      if (msg.type === 'list_rooms') {
        roomManager.broadcastRoomListTo((m) => sendJson(ws, m));
        return;
      }

      if (msg.type === 'create_room') {
        if (!session.roomCreateLimiter.consume(1)) {
          sendJson(ws, { type: 'error', message: 'Подождите перед созданием новой комнаты' });
          return;
        }
        if (roomManager.rooms.size >= maxRooms) {
          sendJson(ws, { type: 'error', message: 'Сервер перегружен: достигнут лимит комнат' });
          return;
        }
        detachSessionFromRoom(session, true);
        const room = roomManager.createRoom({
          name: msg.name,
          mode: msg.mode,
          mapId: msg.mapId,
          maxPlayers: msg.maxPlayers,
          friendlyFire: msg.friendlyFire,
          ffaRespawn: msg.ffaRespawn,
          isPublic: msg.isPublic,
          customRules: msg.customRules ?? null,
        });
        const player = room.addPlayer(msg.callsign, msg.blueprintId, (out) => sendJson(ws, out));
        if (player) {
          session.roomCode = room.code;
          session.playerId = player.id;
        }
        broadcastLobbyLists();
        return;
      }

      if (msg.type === 'join_room') {
        const room = roomManager.getRoom(msg.code);
        if (!room) {
          sendJson(ws, { type: 'error', message: 'Комната не найдена' });
          return;
        }
        if (room.players.size >= room.maxPlayers) {
          sendJson(ws, { type: 'error', message: 'Комната заполнена' });
          return;
        }
        detachSessionFromRoom(session, true);
        const player = room.addPlayer(msg.callsign, msg.blueprintId, (out) => sendJson(ws, out));
        if (!player) {
          sendJson(ws, { type: 'error', message: 'Не удалось войти в комнату' });
          return;
        }
        session.roomCode = room.code;
        session.playerId = player.id;
        broadcastLobbyLists();
        return;
      }

      if (msg.type === 'reconnect') {
        const room = roomManager.getRoom(msg.code);
        if (!room) {
          sendJson(ws, { type: 'error', message: 'Матч для переподключения не найден' });
          return;
        }
        const player = room.reconnectPlayer(msg.token, (out) => sendJson(ws, out));
        if (!player) {
          sendJson(ws, { type: 'error', message: 'Сессия истекла' });
          return;
        }
        session.roomCode = room.code;
        session.playerId = player.id;
        return;
      }

      if (msg.type === 'leave') {
        detachSessionFromRoom(session, true);
        roomManager.broadcastRoomListTo((m) => sendJson(ws, m));
        return;
      }

      // Room-scoped commands
      if (!session.roomCode || !session.playerId) return;
      const room = roomManager.getRoom(session.roomCode);
      if (!room) return;

      switch (msg.type) {
        case 'update_room':
          room.updateSettings(session.playerId, msg);
          broadcastLobbyLists();
          break;
        case 'select_tank':
          room.selectTank(session.playerId, msg.blueprintId);
          break;
        case 'select_team':
          room.selectTeam(session.playerId, msg.team);
          break;
        case 'autobalance':
          if (room.hostId === session.playerId && room.phase !== 'playing') {
            room.autoBalanceTeams();
            room.broadcastRoomState();
          }
          break;
        case 'set_ready':
          room.setReady(session.playerId, msg.ready);
          break;
        case 'start_match': {
          const check = room.canStartMatch(session.playerId);
          if (!check.ok) {
            sendJson(ws, { type: 'error', message: check.reason || 'Нельзя начать матч' });
            return;
          }
          room.startMatch();
          broadcastLobbyLists();
          break;
        }
        case 'input':
          room.queueInput(session.playerId, msg.input);
          break;
        case 'vote_rematch':
          room.voteRematch(session.playerId, msg.mapId);
          break;
        case 'return_to_lobby':
          room.returnToLobby(session.playerId);
          broadcastLobbyLists();
          break;
      }
    });

    ws.on('close', () => {
      sessions.delete(ws);
      detachSessionFromRoom(session, false);
    });
  });

  // Authoritative 30 Hz physics tick loop
  const tickInterval = setInterval(() => {
    roomManager.stepAll(SERVER_FIXED_DT);
  }, Math.round(1000 / SERVER_TICK_RATE));

  // WebSocket heartbeat
  const heartbeatInterval = setInterval(() => {
    for (const [ws, session] of sessions.entries()) {
      if (!session.isAlive) {
        ws.terminate();
        sessions.delete(ws);
        detachSessionFromRoom(session, false);
        continue;
      }
      session.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);

  function start(): Promise<number> {
    return new Promise((resolveStart) => {
      httpServer.listen(port, host, () => {
        const addr = httpServer.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolveStart(boundPort);
      });
    });
  }

  function close(): Promise<void> {
    clearInterval(tickInterval);
    clearInterval(heartbeatInterval);
    for (const ws of sessions.keys()) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    sessions.clear();
    return new Promise((resolveClose) => {
      wss.close(() => {
        httpServer.close(() => resolveClose());
      });
    });
  }

  return { httpServer, wss, roomManager, start, close };
}

const isEntrypoint =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const srv = createIronAngleServer();
  void srv.start().then((boundPort) => {
    console.log(
      `[IRON ANGLE] Authoritative HTTP+WS server listening on http://0.0.0.0:${boundPort} (${SERVER_TICK_RATE} Hz)`
    );
  });

  const handleShutdown = () => {
    void srv.close().then(() => process.exit(0));
  };
  process.on('SIGINT', handleShutdown);
  process.on('SIGTERM', handleShutdown);
}
