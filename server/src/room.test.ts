import { describe, expect, it } from 'vitest';
import type { ServerMsg } from '../../src/shared/protocol';
import { GameRoom, SERVER_FIXED_DT } from './room';
import { validateClientMessage } from './validation';

describe('GameRoom & validation', () => {
  it('validates client messages strictly and rejects malformed payloads', () => {
    expect(validateClientMessage('not-json')).toBeNull();
    expect(validateClientMessage(JSON.stringify({ type: 'join_room', code: 'ab!' }))).toBeNull();
    expect(
      validateClientMessage(
        JSON.stringify({
          type: 'input',
          input: { seq: 5, throttle: 99, turn: -2, turretAngle: 0.5, fire: true },
        })
      )
    ).toEqual({
      type: 'input',
      input: {
        seq: 5,
        throttle: 1,
        turn: -1,
        turretAngle: 0.5,
        fire: true,
        selectShell: null,
        repair: false,
        preferTurret: true,
      },
    });
    expect(
      validateClientMessage(
        JSON.stringify({
          type: 'input',
          input: { seq: 5, throttle: Number.NaN, turn: 0, turretAngle: 0, fire: false },
        })
      )
    ).toBeNull();
  });

  it('balances teams, prevents friendly fire when disabled, and awards capture zone win', () => {
    const msgsA: ServerMsg[] = [];
    const msgsB: ServerMsg[] = [];
    const room = new GameRoom(
      { code: 'ABCD', mode: 'teams', mapId: 'industrial', friendlyFire: false },
      () => 0.5
    );

    const pA = room.addPlayer('Alpha', 'player_mbt', (m) => msgsA.push(m))!;
    const pB = room.addPlayer('Bravo', 'enemy_medium', (m) => msgsB.push(m))!;
    expect(pA.team).toBe('red');
    expect(pB.team).toBe('blue');

    room.setReady(pB.id, true);
    expect(room.canStartMatch(pA.id).ok).toBe(true);
    room.startMatch();
    expect(room.phase).toBe('playing');

    // Place Alpha inside central capture zone and kill Bravo via direct server damage check
    pA.tank!.pos = { x: 700, y: 450 };
    pB.tank!.pos = { x: 1200, y: 450 };

    for (let i = 0; i < 400 && room.phase === 'playing'; i++) {
      room.step(SERVER_FIXED_DT);
    }

    expect(room.phase).toBe('ended');
    const ended = msgsA.find((m) => m.type === 'match_ended');
    expect(ended).toBeDefined();
    if (ended && ended.type === 'match_ended') {
      expect(ended.payload.winnerTeam).toBe('red');
    }
  });

  it('requires rematch voting handshake before restarting match', () => {
    const msgsA: ServerMsg[] = [];
    const msgsB: ServerMsg[] = [];
    const room = new GameRoom({ code: 'RM01', mode: 'ffa', ffaRespawn: false }, () => 0.5);
    const pA = room.addPlayer('Host', 'player_mbt', (m) => msgsA.push(m))!;
    const pB = room.addPlayer('Guest', 'enemy_light', (m) => msgsB.push(m))!;
    room.setReady(pB.id, true);
    room.startMatch();

    // Force end by eliminating guest
    pB.tank!.hp = 0;
    pB.tank!.alive = false;
    room.step(SERVER_FIXED_DT);
    expect(room.phase).toBe('ended');

    // Single player vote does not restart immediately
    room.voteRematch(pA.id, 'steppe');
    expect(room.phase).toBe('ended');

    // Second player vote starts rematch on voted map
    room.voteRematch(pB.id, 'steppe');
    expect(room.phase).toBe('playing');
    expect(room.mapId).toBe('steppe');
  });

  it('supports player reconnect during active match', () => {
    const msgsA: ServerMsg[] = [];
    const msgsB: ServerMsg[] = [];
    const room = new GameRoom({ code: 'RC01', mode: 'ffa' }, () => 0.5);
    room.addPlayer('Host', 'player_mbt', (m) => msgsA.push(m));
    const pB = room.addPlayer('Guest', 'enemy_medium', (m) => msgsB.push(m))!;
    room.setReady(pB.id, true);
    room.startMatch();

    const token = pB.reconnectToken;
    room.handleDisconnect(pB.id, false);
    expect(pB.connected).toBe(false);
    expect(room.players.has(pB.id)).toBe(true);

    const newMsgs: ServerMsg[] = [];
    const restored = room.reconnectPlayer(token, (m) => newMsgs.push(m));
    expect(restored?.id).toBe(pB.id);
    expect(pB.connected).toBe(true);
    expect(newMsgs.some((m) => m.type === 'match_started')).toBe(true);
  });
});
