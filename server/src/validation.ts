import { sanitizeCustomRules } from '../../src/shared/ballistics/customRules';
import type { ShellType } from '../../src/shared/ballistics/types';
import { MAP_ORDER, type MapId } from '../../src/shared/maps';
import type { ClientMsg } from '../../src/shared/protocol';
import { ALL_TANK_IDS } from '../../src/shared/tanks';
import type { PlayerInput, PvpMode, TankBlueprintId, TeamId } from '../../src/shared/types';

const VALID_SHELLS = new Set<ShellType>(['AP', 'APCR', 'HEAT', 'HE']);
const VALID_TANKS = new Set<TankBlueprintId>(ALL_TANK_IDS);
const VALID_MAPS = new Set<MapId>(MAP_ORDER);
const VALID_MODES = new Set<PvpMode>(['ffa', 'teams']);
const VALID_TEAMS = new Set<TeamId>(['red', 'blue', 'ffa']);

export function sanitizeCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return 'Танкист';
  const cleaned = raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 18);
  return cleaned.length > 0 ? cleaned : 'Танкист';
}

export function sanitizeRoomName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Тактический бой';
  const cleaned = raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 32);
  return cleaned.length > 0 ? cleaned : 'Тактический бой';
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function parseTankId(raw: unknown, fallback: TankBlueprintId = 'player_mbt'): TankBlueprintId {
  return typeof raw === 'string' && VALID_TANKS.has(raw as TankBlueprintId)
    ? (raw as TankBlueprintId)
    : fallback;
}

function parseMapId(raw: unknown, fallback: MapId = 'industrial'): MapId {
  return typeof raw === 'string' && VALID_MAPS.has(raw as MapId) ? (raw as MapId) : fallback;
}

function parseMode(raw: unknown, fallback: PvpMode = 'ffa'): PvpMode {
  return typeof raw === 'string' && VALID_MODES.has(raw as PvpMode) ? (raw as PvpMode) : fallback;
}

function parsePlayerInput(raw: unknown): PlayerInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isFiniteNum(r.seq) || r.seq < 0 || r.seq > 1e9) return null;
  if (!isFiniteNum(r.throttle) || !isFiniteNum(r.turn) || !isFiniteNum(r.turretAngle)) return null;

  let selectShell: ShellType | null = null;
  if (r.selectShell !== null && r.selectShell !== undefined) {
    if (typeof r.selectShell !== 'string' || !VALID_SHELLS.has(r.selectShell as ShellType)) {
      return null;
    }
    selectShell = r.selectShell as ShellType;
  }

  return {
    seq: Math.floor(r.seq),
    throttle: Math.max(-1, Math.min(1, r.throttle)),
    turn: Math.max(-1, Math.min(1, r.turn)),
    turretAngle: r.turretAngle,
    fire: Boolean(r.fire),
    selectShell,
    repair: Boolean(r.repair),
    preferTurret: typeof r.preferTurret === 'boolean' ? r.preferTurret : true,
  };
}

export function validateClientMessage(rawText: string): ClientMsg | null {
  if (rawText.length > 32_768) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const m = parsed as Record<string, unknown>;
  if (typeof m.type !== 'string') return null;

  switch (m.type) {
    case 'list_rooms':
    case 'autobalance':
    case 'start_match':
    case 'return_to_lobby':
    case 'leave':
      return { type: m.type };

    case 'create_room': {
      const maxPlayers = isFiniteNum(m.maxPlayers)
        ? Math.max(2, Math.min(10, Math.round(m.maxPlayers)))
        : 8;
      const customRules =
        m.customRules !== undefined && m.customRules !== null
          ? sanitizeCustomRules(m.customRules)
          : null;
      return {
        type: 'create_room',
        callsign: sanitizeCallsign(m.callsign),
        blueprintId: parseTankId(m.blueprintId),
        name: sanitizeRoomName(m.name),
        mode: parseMode(m.mode, 'ffa'),
        mapId: parseMapId(m.mapId, 'industrial'),
        maxPlayers,
        friendlyFire: typeof m.friendlyFire === 'boolean' ? m.friendlyFire : false,
        ffaRespawn: typeof m.ffaRespawn === 'boolean' ? m.ffaRespawn : true,
        isPublic: typeof m.isPublic === 'boolean' ? m.isPublic : true,
        customRules,
      };
    }

    case 'join_room': {
      if (typeof m.code !== 'string') return null;
      const code = m.code.trim().toUpperCase().slice(0, 6);
      if (!/^[A-Z0-9]{4}$/.test(code)) return null;
      return {
        type: 'join_room',
        code,
        callsign: sanitizeCallsign(m.callsign),
        blueprintId: parseTankId(m.blueprintId),
      };
    }

    case 'reconnect': {
      if (typeof m.code !== 'string' || typeof m.token !== 'string') return null;
      const code = m.code.trim().toUpperCase();
      const token = m.token.trim();
      if (!/^[A-Z0-9]{4}$/.test(code) || token.length < 8 || token.length > 64) return null;
      return { type: 'reconnect', code, token };
    }

    case 'update_room': {
      const msg: ClientMsg = { type: 'update_room' };
      if (m.name !== undefined) msg.name = sanitizeRoomName(m.name);
      if (m.mode !== undefined) msg.mode = parseMode(m.mode);
      if (m.mapId !== undefined) msg.mapId = parseMapId(m.mapId);
      if (isFiniteNum(m.maxPlayers)) {
        msg.maxPlayers = Math.max(2, Math.min(10, Math.round(m.maxPlayers)));
      }
      if (typeof m.friendlyFire === 'boolean') msg.friendlyFire = m.friendlyFire;
      if (typeof m.ffaRespawn === 'boolean') msg.ffaRespawn = m.ffaRespawn;
      if (typeof m.isPublic === 'boolean') msg.isPublic = m.isPublic;
      if (m.customRules !== undefined) {
        msg.customRules = m.customRules === null ? null : sanitizeCustomRules(m.customRules);
      }
      return msg;
    }

    case 'select_tank':
      return { type: 'select_tank', blueprintId: parseTankId(m.blueprintId) };

    case 'select_team': {
      if (typeof m.team !== 'string' || !VALID_TEAMS.has(m.team as TeamId)) return null;
      return { type: 'select_team', team: m.team as TeamId };
    }

    case 'set_ready':
      return { type: 'set_ready', ready: Boolean(m.ready) };

    case 'input': {
      const input = parsePlayerInput(m.input);
      if (!input) return null;
      return { type: 'input', input };
    }

    case 'vote_rematch': {
      const mapId = m.mapId !== undefined ? parseMapId(m.mapId) : undefined;
      return { type: 'vote_rematch', mapId };
    }

    default:
      return null;
  }
}
