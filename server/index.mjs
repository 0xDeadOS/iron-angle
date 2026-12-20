import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 3001);
const wss = new WebSocketServer({ port: PORT });

/** @type {Map<string, { host: { ws: WebSocket, blueprintId: string } | null, guest: { ws: WebSocket, blueprintId: string } | null }>} */
const rooms = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateCode() : code;
}

function send(ws, msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function removeClientFromRoom(ws) {
  if (!ws._roomCode) return;
  const code = ws._roomCode;
  const room = rooms.get(code);
  ws._roomCode = null;
  if (!room) return;

  if (room.host?.ws === ws) {
    room.host = null;
    if (room.guest) send(room.guest.ws, { type: 'peer_left' });
  } else if (room.guest?.ws === ws) {
    room.guest = null;
    if (room.host) send(room.host.ws, { type: 'peer_left' });
  }

  if (!room.host && !room.guest) {
    rooms.delete(code);
  }
}

wss.on('connection', (ws) => {
  ws._roomCode = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'create_room') {
      removeClientFromRoom(ws);
      const code = generateCode();
      const blueprintId = msg.blueprintId || 'player_mbt';
      rooms.set(code, { host: { ws, blueprintId }, guest: null });
      ws._roomCode = code;
      send(ws, { type: 'room_created', code, side: 0 });
      return;
    }

    if (msg.type === 'join_room') {
      removeClientFromRoom(ws);
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || !room.host) {
        send(ws, { type: 'error', message: 'Комната не найдена' });
        return;
      }
      if (room.guest) {
        send(ws, { type: 'error', message: 'Комната уже заполнена' });
        return;
      }
      const blueprintId = msg.blueprintId || 'player_mbt';
      room.guest = { ws, blueprintId };
      ws._roomCode = code;
      send(ws, { type: 'room_joined', code, side: 1, peerBlueprint: room.host.blueprintId });
      send(room.host.ws, { type: 'peer_joined', peerBlueprint: blueprintId });
      return;
    }

    if (msg.type === 'leave') {
      removeClientFromRoom(ws);
      return;
    }

    // Relay messages to the other player in the room
    const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
    if (!room) return;
    const peer = room.host?.ws === ws ? room.guest?.ws : room.host?.ws;
    if (peer) {
      send(peer, msg);
    }
  });

  ws.on('close', () => {
    removeClientFromRoom(ws);
  });
});

console.log(`[IRON ANGLE] WebSocket server listening on ws://localhost:${PORT}`);
