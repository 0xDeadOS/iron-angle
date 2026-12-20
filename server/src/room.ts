import { randomBytes } from 'node:crypto';
import {
  applyCustomRulesToTank,
  resolveTankShell,
  type CustomRulesConfig,
} from '../../src/shared/ballistics/customRules';
import {
  evaluateArmorHit,
  evaluateHeSplash,
} from '../../src/shared/ballistics/armorEngine';
import { createScaledShell } from '../../src/shared/ballistics/shells';
import type {
  ArmorComponent,
  ModuleType,
  PenetrationResult,
  ShellSpec,
} from '../../src/shared/ballistics/types';
import { MODULE_NAMES_RU } from '../../src/shared/ballistics/types';
import {
  add,
  getZoneFacingPoint,
  intersectSegmentOBB,
  intersectSegmentRect,
  len,
  normalize,
  reflect,
  scale,
  sub,
} from '../../src/shared/geometry';
import { getMapById, METERS_PER_UNIT, type MapId } from '../../src/shared/maps';
import type {
  MatchEndPayload,
  RoomMemberInfo,
  RoomStatePayload,
  RoomSummary,
  ServerMsg,
} from '../../src/shared/protocol';
import {
  createWreckFromTank,
  findTankProjectileHit,
  getTankReloadMultiplier,
  resolveTankOverlaps,
  stepTankInput,
  stepTankStatusTimers,
} from '../../src/shared/simulation';
import { createTank } from '../../src/shared/tanks';
import type {
  ControlZoneState,
  HitReport,
  KillFeedItem,
  PlayerInput,
  PlayerScoreRow,
  Projectile,
  PvpMode,
  SnapshotProjectile,
  SnapshotTank,
  TankBlueprintId,
  TankEntity,
  TeamId,
  Vec2,
  WorldSnapshot,
  WreckEntity,
} from '../../src/shared/types';

export const SERVER_TICK_RATE = 30;
export const SERVER_FIXED_DT = 1 / SERVER_TICK_RATE;
const RECONNECT_GRACE_MS = 35_000;
const MAX_WRECKS = 10;

export interface RoomPlayer {
  id: string;
  reconnectToken: string;
  callsign: string;
  blueprintId: TankBlueprintId;
  team: TeamId;
  ready: boolean;
  connected: boolean;
  disconnectedAtMs: number | null;
  tank: TankEntity | null;
  pendingInput: PlayerInput | null;
  lastProcessedSeq: number;
  respawnTimer: number;
  kills: number;
  deaths: number;
  damageDealt: number;
  lastAttackerId: string | null;
  lastAttackerShell: { shortRu: string; caliberMm: number } | null;
  rematchVoted: boolean;
  mapVote: MapId | null;
  send: (msg: ServerMsg) => void;
}

export interface CreateRoomOptions {
  code: string;
  name?: string;
  mode?: PvpMode;
  mapId?: MapId;
  maxPlayers?: number;
  friendlyFire?: boolean;
  ffaRespawn?: boolean;
  isPublic?: boolean;
  customRules?: CustomRulesConfig | null;
}

export class GameRoom {
  public readonly code: string;
  public name: string;
  public mode: PvpMode;
  public mapId: MapId;
  public maxPlayers: number;
  public friendlyFire: boolean;
  public ffaRespawn: boolean;
  public isPublic: boolean;
  public customRules: CustomRulesConfig | null;
  public phase: 'lobby' | 'playing' | 'ended' = 'lobby';
  public hostId = '';
  public players = new Map<string, RoomPlayer>();
  public lastActivityMs = Date.now();

  private projectiles: Projectile[] = [];
  private wrecks: WreckEntity[] = [];
  private controlZone: ControlZoneState | null = null;
  private matchTimeLeftSec = 240;
  private scoreLimit = 10;
  private tick = 0;
  private playerSeq = 1;
  private projSeq = 1;
  private wreckSeq = 1;
  private reportSeq = 1;
  private killSeq = 1;
  private rng: () => number;

  constructor(opts: CreateRoomOptions, rng: () => number = Math.random) {
    this.code = opts.code;
    this.name = opts.name || 'Тактический бой';
    this.mode = opts.mode || 'ffa';
    this.mapId = opts.mapId || 'industrial';
    this.maxPlayers = Math.max(2, Math.min(10, opts.maxPlayers ?? 8));
    this.friendlyFire = opts.friendlyFire ?? false;
    this.ffaRespawn = opts.ffaRespawn ?? true;
    this.isPublic = opts.isPublic ?? true;
    this.customRules = opts.customRules ?? null;
    this.rng = rng;
  }

  public get connectedCount(): number {
    let c = 0;
    for (const p of this.players.values()) {
      if (p.connected) c += 1;
    }
    return c;
  }

  public getSummary(): RoomSummary {
    return {
      code: this.code,
      name: this.name,
      mode: this.mode,
      mapId: this.mapId,
      playerCount: this.players.size,
      maxPlayers: this.maxPlayers,
      phase: this.phase,
      friendlyFire: this.friendlyFire,
      ffaRespawn: this.ffaRespawn,
      hasCustomRules: Boolean(this.customRules),
    };
  }

  public buildRoomStateFor(playerId: string): RoomStatePayload {
    const members: RoomMemberInfo[] = [];
    const readyIds: string[] = [];
    const mapVotes: Partial<Record<MapId, number>> = {};

    for (const p of this.players.values()) {
      members.push({
        id: p.id,
        callsign: p.callsign,
        blueprintId: p.blueprintId,
        team: p.team,
        ready: p.ready,
        connected: p.connected,
        kills: p.kills,
        deaths: p.deaths,
        damageDealt: p.damageDealt,
      });
      if (p.rematchVoted) readyIds.push(p.id);
      if (p.mapVote) {
        mapVotes[p.mapVote] = (mapVotes[p.mapVote] ?? 0) + 1;
      }
    }

    return {
      code: this.code,
      name: this.name,
      hostId: this.hostId,
      yourId: playerId,
      mode: this.mode,
      mapId: this.mapId,
      maxPlayers: this.maxPlayers,
      friendlyFire: this.friendlyFire,
      ffaRespawn: this.ffaRespawn,
      isPublic: this.isPublic,
      phase: this.phase,
      players: members,
      customRules: this.customRules,
      rematchVotes: {
        readyIds,
        totalCount: this.connectedCount,
      },
      mapVotes,
    };
  }

  public broadcastRoomState(): void {
    for (const p of this.players.values()) {
      if (p.connected) {
        p.send({ type: 'room_state', room: this.buildRoomStateFor(p.id) });
      }
    }
  }

  public broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) {
      if (p.connected) {
        p.send(msg);
      }
    }
  }

  public addPlayer(
    callsign: string,
    blueprintId: TankBlueprintId,
    send: (msg: ServerMsg) => void
  ): RoomPlayer | null {
    if (this.players.size >= this.maxPlayers) return null;
    this.lastActivityMs = Date.now();

    const id = `p${this.playerSeq++}`;
    const reconnectToken = randomBytes(12).toString('hex');
    const team = this.pickTeamForJoin();
    const isHost = this.players.size === 0 || !this.players.has(this.hostId);
    if (isHost) this.hostId = id;

    const player: RoomPlayer = {
      id,
      reconnectToken,
      callsign,
      blueprintId,
      team,
      ready: isHost,
      connected: true,
      disconnectedAtMs: null,
      tank: null,
      pendingInput: null,
      lastProcessedSeq: 0,
      respawnTimer: 0,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      lastAttackerId: null,
      lastAttackerShell: null,
      rematchVoted: false,
      mapVote: null,
      send,
    };

    this.players.set(id, player);

    // Late join during active FFA respawn match spawns them right in
    if (this.phase === 'playing') {
      this.spawnPlayerTank(player, true);
    }

    player.send({
      type: 'room_joined',
      room: this.buildRoomStateFor(player.id),
      reconnectToken,
    });
    this.broadcastRoomState();
    return player;
  }

  public reconnectPlayer(
    token: string,
    send: (msg: ServerMsg) => void
  ): RoomPlayer | null {
    for (const p of this.players.values()) {
      if (p.reconnectToken === token) {
        this.lastActivityMs = Date.now();
        p.connected = true;
        p.disconnectedAtMs = null;
        p.send = send;
        p.send({
          type: 'room_joined',
          room: this.buildRoomStateFor(p.id),
          reconnectToken: p.reconnectToken,
        });
        if (this.phase === 'playing') {
          p.send({
            type: 'match_started',
            room: this.buildRoomStateFor(p.id),
            snapshot: this.buildSnapshot(),
          });
        }
        this.broadcastRoomState();
        return p;
      }
    }
    return null;
  }

  public handleDisconnect(playerId: string, immediate = false): void {
    const p = this.players.get(playerId);
    if (!p) return;
    this.lastActivityMs = Date.now();

    if (!immediate && this.phase === 'playing') {
      p.connected = false;
      p.disconnectedAtMs = Date.now();
      p.send = () => {};
      if (this.hostId === playerId) {
        this.reassignHost();
      }
      this.broadcastRoomState();
      return;
    }

    this.removePlayer(playerId);
  }

  public removePlayer(playerId: string): void {
    const existed = this.players.delete(playerId);
    if (!existed) return;
    this.lastActivityMs = Date.now();

    if (this.hostId === playerId) {
      this.reassignHost();
    }

    if (this.players.size === 0) return;

    if (this.phase === 'playing') {
      this.checkWinConditions();
    } else if (this.phase === 'ended') {
      this.evaluateRematchVotes();
    }

    this.broadcastRoomState();
  }

  public pruneDisconnected(nowMs = Date.now()): void {
    const toRemove: string[] = [];
    for (const p of this.players.values()) {
      if (!p.connected && p.disconnectedAtMs && nowMs - p.disconnectedAtMs >= RECONNECT_GRACE_MS) {
        toRemove.push(p.id);
      }
    }
    for (const id of toRemove) {
      this.removePlayer(id);
    }
  }

  private reassignHost(): void {
    for (const p of this.players.values()) {
      if (p.connected) {
        this.hostId = p.id;
        return;
      }
    }
    const first = this.players.values().next().value;
    this.hostId = first ? first.id : '';
  }

  private pickTeamForJoin(): TeamId {
    if (this.mode === 'ffa') return 'ffa';
    let red = 0;
    let blue = 0;
    for (const p of this.players.values()) {
      if (p.team === 'red') red += 1;
      else if (p.team === 'blue') blue += 1;
    }
    return red <= blue ? 'red' : 'blue';
  }

  public autoBalanceTeams(): void {
    if (this.mode === 'ffa') {
      for (const p of this.players.values()) p.team = 'ffa';
      return;
    }
    let idx = 0;
    for (const p of this.players.values()) {
      p.team = idx % 2 === 0 ? 'red' : 'blue';
      idx += 1;
    }
  }

  public updateSettings(
    requesterId: string,
    patch: {
      name?: string;
      mode?: PvpMode;
      mapId?: MapId;
      maxPlayers?: number;
      friendlyFire?: boolean;
      ffaRespawn?: boolean;
      isPublic?: boolean;
      customRules?: CustomRulesConfig | null;
    }
  ): boolean {
    if (requesterId !== this.hostId || this.phase === 'playing') return false;
    this.lastActivityMs = Date.now();

    if (patch.name !== undefined) this.name = patch.name;
    if (patch.mapId !== undefined) this.mapId = patch.mapId;
    if (patch.maxPlayers !== undefined) {
      this.maxPlayers = Math.max(this.players.size, Math.max(2, Math.min(10, patch.maxPlayers)));
    }
    if (patch.friendlyFire !== undefined) this.friendlyFire = patch.friendlyFire;
    if (patch.ffaRespawn !== undefined) this.ffaRespawn = patch.ffaRespawn;
    if (patch.isPublic !== undefined) this.isPublic = patch.isPublic;
    if (patch.customRules !== undefined) this.customRules = patch.customRules;

    if (patch.mode !== undefined && patch.mode !== this.mode) {
      this.mode = patch.mode;
      this.autoBalanceTeams();
    }

    this.broadcastRoomState();
    return true;
  }

  public selectTank(playerId: string, blueprintId: TankBlueprintId): void {
    const p = this.players.get(playerId);
    if (!p || this.phase === 'playing') return;
    this.lastActivityMs = Date.now();
    p.blueprintId = blueprintId;
    this.broadcastRoomState();
  }

  public selectTeam(playerId: string, team: TeamId): void {
    const p = this.players.get(playerId);
    if (!p || this.phase === 'playing' || this.mode !== 'teams') return;
    if (team !== 'red' && team !== 'blue') return;
    this.lastActivityMs = Date.now();
    p.team = team;
    this.broadcastRoomState();
  }

  public setReady(playerId: string, ready: boolean): void {
    const p = this.players.get(playerId);
    if (!p || this.phase === 'playing') return;
    this.lastActivityMs = Date.now();
    p.ready = ready;
    this.broadcastRoomState();
  }

  public canStartMatch(requesterId: string): { ok: boolean; reason?: string } {
    if (requesterId !== this.hostId) {
      return { ok: false, reason: 'Только хост может запустить бой' };
    }
    if (this.players.size < 2) {
      return { ok: false, reason: 'Нужно минимум 2 игрока' };
    }
    if (this.mode === 'teams') {
      let red = 0;
      let blue = 0;
      for (const p of this.players.values()) {
        if (p.team === 'red') red += 1;
        else if (p.team === 'blue') blue += 1;
      }
      if (red === 0 || blue === 0) {
        return { ok: false, reason: 'В обеих командах должен быть хотя бы 1 игрок' };
      }
    }
    for (const p of this.players.values()) {
      if (p.id !== this.hostId && p.connected && !p.ready) {
        return { ok: false, reason: 'Не все игроки подтвердили готовность' };
      }
    }
    return { ok: true };
  }

  public startMatch(): void {
    this.lastActivityMs = Date.now();
    this.phase = 'playing';
    this.projectiles = [];
    this.wrecks = [];
    this.tick = 0;
    this.matchTimeLeftSec = 240;

    const map = getMapById(this.mapId);
    this.controlZone =
      this.mode === 'teams'
        ? {
            x: map.controlZone.x,
            y: map.controlZone.y,
            radius: map.controlZone.radius,
            progress: 0,
            capturingTeam: null,
            contested: false,
          }
        : null;

    let ffaIdx = 0;
    let redIdx = 0;
    let blueIdx = 0;

    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.damageDealt = 0;
      p.lastAttackerId = null;
      p.lastAttackerShell = null;
      p.pendingInput = null;
      p.lastProcessedSeq = 0;
      p.respawnTimer = 0;
      p.rematchVoted = false;
      p.mapVote = null;

      let sp;
      if (this.mode === 'teams') {
        if (p.team === 'blue') {
          sp = map.teamSpawns.blue[blueIdx % map.teamSpawns.blue.length];
          blueIdx += 1;
        } else {
          p.team = 'red';
          sp = map.teamSpawns.red[redIdx % map.teamSpawns.red.length];
          redIdx += 1;
        }
      } else {
        p.team = 'ffa';
        sp = map.ffaSpawns[ffaIdx % map.ffaSpawns.length];
        ffaIdx += 1;
      }

      const tank = createTank(p.blueprintId, sp.pos, sp.angle, false, p.id);
      tank.team = p.team;
      tank.callsign = p.callsign;
      tank.repairCooldown = 0;
      tank.spawnProtectTimer = 1.5;
      applyCustomRulesToTank(tank, this.customRules);
      p.tank = tank;
    }

    const snap = this.buildSnapshot();
    for (const p of this.players.values()) {
      if (p.connected) {
        p.send({
          type: 'match_started',
          room: this.buildRoomStateFor(p.id),
          snapshot: snap,
        });
      }
    }
  }

  private spawnPlayerTank(p: RoomPlayer, withProtection: boolean): void {
    const map = getMapById(this.mapId);
    const candidates =
      this.mode === 'teams'
        ? p.team === 'blue'
          ? map.teamSpawns.blue
          : map.teamSpawns.red
        : map.ffaSpawns;

    // Pick spawn furthest from any alive enemy tank
    let bestSpawn = candidates[0];
    let bestMinDist = -1;
    for (const sp of candidates) {
      let minDist = Infinity;
      for (const other of this.players.values()) {
        if (other.id === p.id || !other.tank || !other.tank.alive) continue;
        if (this.mode === 'teams' && other.team === p.team) continue;
        const d = len(sub(other.tank.pos, sp.pos));
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSpawn = sp;
      }
    }

    const tank = createTank(p.blueprintId, bestSpawn.pos, bestSpawn.angle, false, p.id);
    tank.team = p.team;
    tank.callsign = p.callsign;
    tank.repairCooldown = 0;
    tank.spawnProtectTimer = withProtection ? 2.2 : 0;
    applyCustomRulesToTank(tank, this.customRules);
    p.tank = tank;
    p.lastAttackerId = null;
    p.lastAttackerShell = null;
    p.respawnTimer = 0;
  }

  public queueInput(playerId: string, input: PlayerInput): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'playing') return;
    if (input.seq < p.lastProcessedSeq) return;
    this.lastActivityMs = Date.now();
    p.pendingInput = input;
  }

  public voteRematch(playerId: string, mapId?: MapId): void {
    const p = this.players.get(playerId);
    if (!p || this.phase !== 'ended') return;
    this.lastActivityMs = Date.now();
    p.rematchVoted = true;
    if (mapId) p.mapVote = mapId;
    this.evaluateRematchVotes();
  }

  public returnToLobby(requesterId: string): void {
    if (requesterId !== this.hostId || this.phase === 'playing') return;
    this.lastActivityMs = Date.now();
    this.phase = 'lobby';
    for (const p of this.players.values()) {
      p.rematchVoted = false;
      p.mapVote = null;
      p.ready = p.id === this.hostId;
      p.tank = null;
    }
    this.broadcastRoomState();
  }

  private evaluateRematchVotes(): void {
    if (this.phase !== 'ended') return;
    const connected = Array.from(this.players.values()).filter((p) => p.connected);
    if (connected.length < 2) {
      this.broadcastRoomState();
      return;
    }

    const voted = connected.filter((p) => p.rematchVoted).length;
    const required =
      connected.length <= 2 ? connected.length : Math.ceil(connected.length * 0.65);

    if (voted >= required) {
      // Apply most-voted map if any
      const voteCounts = new Map<MapId, number>();
      for (const p of connected) {
        if (p.mapVote) {
          voteCounts.set(p.mapVote, (voteCounts.get(p.mapVote) ?? 0) + 1);
        }
      }
      let topMap: MapId | null = null;
      let topCount = 0;
      for (const [m, c] of voteCounts.entries()) {
        if (c > topCount) {
          topCount = c;
          topMap = m;
        }
      }
      if (topMap) this.mapId = topMap;
      this.startMatch();
    } else {
      this.broadcastRoomState();
    }
  }

  public step(dt = SERVER_FIXED_DT): void {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.matchTimeLeftSec = Math.max(0, this.matchTimeLeftSec - dt);
    const map = getMapById(this.mapId);

    // 1. Update player tanks & respawns
    const aliveTanks: TankEntity[] = [];
    for (const p of this.players.values()) {
      if (!p.tank) continue;
      if (!p.tank.alive) {
        if (this.mode === 'ffa' && this.ffaRespawn && p.connected) {
          p.respawnTimer = Math.max(0, p.respawnTimer - dt);
          if (p.respawnTimer === 0) {
            this.spawnPlayerTank(p, true);
          }
        }
        continue;
      }

      const { diedFromFire } = stepTankStatusTimers(p.tank, dt, true);
      if (diedFromFire) {
        this.handleTankKilled(p, p.lastAttackerId, p.lastAttackerShell?.shortRu ?? 'ПОЖАР', p.lastAttackerShell?.caliberMm ?? 0, false, true);
        continue;
      }

      if (p.pendingInput) {
        const input = p.pendingInput;
        p.lastProcessedSeq = Math.max(p.lastProcessedSeq, input.seq);
        stepTankInput(
          p.tank,
          input,
          dt,
          map.width,
          map.height,
          map.obstacles,
          this.wrecks,
          false
        );

        if (input.fire && p.tank.reloadTimer <= 0) {
          this.fireServerProjectile(p, input.preferTurret ?? true);
        }
      }

      if (p.tank.alive) {
        aliveTanks.push(p.tank);
      }
    }

    // 2. Separate overlapping alive tanks
    resolveTankOverlaps(aliveTanks, map.width, map.height, map.obstacles, this.wrecks);

    // 3. Step projectiles & ballistics
    this.stepServerProjectiles(dt, map.width, map.height, map.obstacles);

    // 4. Control Zone Capture (Teams mode)
    if (this.mode === 'teams' && this.controlZone) {
      let redIn = 0;
      let blueIn = 0;
      for (const p of this.players.values()) {
        if (!p.tank || !p.tank.alive) continue;
        const d = len(sub(p.tank.pos, { x: this.controlZone.x, y: this.controlZone.y }));
        if (d <= this.controlZone.radius) {
          if (p.team === 'red') redIn += 1;
          else if (p.team === 'blue') blueIn += 1;
        }
      }
      if (redIn > 0 && blueIn === 0) {
        this.controlZone.contested = false;
        this.controlZone.capturingTeam = 'red';
        this.controlZone.progress = Math.min(
          100,
          this.controlZone.progress + Math.min(3, redIn) * 8.5 * dt
        );
      } else if (blueIn > 0 && redIn === 0) {
        this.controlZone.contested = false;
        this.controlZone.capturingTeam = 'blue';
        this.controlZone.progress = Math.max(
          -100,
          this.controlZone.progress - Math.min(3, blueIn) * 8.5 * dt
        );
      } else if (redIn > 0 && blueIn > 0) {
        this.controlZone.contested = true;
        this.controlZone.capturingTeam = null;
      } else {
        this.controlZone.contested = false;
        this.controlZone.capturingTeam = null;
        if (this.controlZone.progress > 0) {
          this.controlZone.progress = Math.max(0, this.controlZone.progress - 2.5 * dt);
        } else if (this.controlZone.progress < 0) {
          this.controlZone.progress = Math.min(0, this.controlZone.progress + 2.5 * dt);
        }
      }
    }

    // 5. Check win conditions & broadcast snapshot
    this.checkWinConditions();
    this.broadcast({ type: 'snapshot', snapshot: this.buildSnapshot() });
  }

  private fireServerProjectile(player: RoomPlayer, preferTurret: boolean): void {
    const tank = player.tank;
    if (!tank || !tank.alive) return;

    const shell = resolveTankShell(tank, tank.selectedShell, this.customRules);
    let shotAngle = tank.turretAngle;
    if (tank.modules.gun <= 0) {
      shotAngle += (this.rng() - 0.5) * 9 * (Math.PI / 180);
    }

    const dir = { x: Math.cos(shotAngle), y: Math.sin(shotAngle) };
    const muzzle = add(
      tank.pos,
      scale({ x: Math.cos(tank.turretAngle), y: Math.sin(tank.turretAngle) }, tank.barrelLength + 4)
    );
    const speedUnits = shell.velocityMps * 0.92;

    this.projectiles.push({
      id: `sproj_${this.projSeq++}`,
      ownerId: player.id,
      ownerTeam: player.team,
      isPlayer: false,
      shell,
      pos: { ...muzzle },
      prevPos: { ...muzzle },
      vel: scale(dir, speedUnits),
      distanceTraveledUnits: 0,
      remainingLifeSec: 2.2,
      isRicochet: false,
      bounceCount: 0,
      preferTurret,
    });

    const reloadDur = tank.reloadSec * getTankReloadMultiplier(tank);
    tank.reloadTimer = reloadDur;
    tank.lastReloadDuration = reloadDur;
    tank.recoilOffset = 8;

    this.broadcast({
      type: 'fire_event',
      payload: {
        tankId: tank.id,
        origin: muzzle,
        angle: tank.turretAngle,
        shellType: tank.selectedShell,
        caliberMm: shell.caliberMm,
      },
    });
  }

  private stepServerProjectiles(
    dt: number,
    worldWidth: number,
    worldHeight: number,
    obstacles: ReturnType<typeof getMapById>['obstacles']
  ): void {
    const aliveProjectiles: Projectile[] = [];

    for (const pr of this.projectiles) {
      pr.prevPos = { ...pr.pos };
      pr.pos = add(pr.pos, scale(pr.vel, dt));
      pr.distanceTraveledUnits += len(sub(pr.pos, pr.prevPos));
      pr.remainingLifeSec -= dt;

      if (
        pr.remainingLifeSec <= 0 ||
        pr.pos.x < -20 ||
        pr.pos.x > worldWidth + 20 ||
        pr.pos.y < -20 ||
        pr.pos.y > worldHeight + 20
      ) {
        continue;
      }

      // Obstacles
      let solidHit: { t: number; hitPoint: Vec2 } | null = null;
      for (const obs of obstacles) {
        const hit = intersectSegmentRect(pr.prevPos, pr.pos, obs);
        if (hit && (!solidHit || hit.t < solidHit.t)) solidHit = hit;
      }
      // Wrecks act as cover
      for (const wreck of this.wrecks) {
        const hit = intersectSegmentOBB(
          pr.prevPos,
          pr.pos,
          wreck.pos,
          wreck.halfW,
          wreck.halfH,
          wreck.hullAngle
        );
        if (hit && (!solidHit || hit.t < solidHit.t)) solidHit = hit;
      }

      // Candidate tanks
      let closestPlayer: RoomPlayer | null = null;
      let closestHit: ReturnType<typeof findTankProjectileHit> = null;

      for (const p of this.players.values()) {
        const t = p.tank;
        if (!t || !t.alive) continue;
        if (p.id === pr.ownerId && pr.bounceCount === 0) continue;
        if (
          this.mode === 'teams' &&
          !this.friendlyFire &&
          p.team === pr.ownerTeam &&
          p.id !== pr.ownerId
        ) {
          continue;
        }
        const h = findTankProjectileHit(pr.prevPos, pr.pos, pr.vel, pr.preferTurret, t);
        if (h && (!closestHit || h.t < closestHit.t)) {
          closestHit = h;
          closestPlayer = p;
        }
      }

      if (solidHit && (!closestHit || solidHit.t < closestHit.t)) {
        if (pr.shell.type === 'HE' && pr.shell.splashRadius > 0) {
          this.applyServerHeSplashAround(solidHit.hitPoint, pr.shell, pr.ownerId, pr.ownerTeam ?? 'ffa', null);
        }
        continue;
      }

      if (closestPlayer && closestPlayer.tank && closestHit) {
        const targetTank = closestPlayer.tank;
        // Skip damage if spawn protection active
        if ((targetTank.spawnProtectTimer ?? 0) > 0) {
          continue;
        }

        const distanceMeters = pr.distanceTraveledUnits * METERS_PER_UNIT;
        const component: ArmorComponent = closestHit.component;
        const plate =
          component === 'turret'
            ? targetTank.turretArmor[closestHit.zone]
            : targetTank.armor[closestHit.zone];

        const result = evaluateArmorHit(
          {
            shell: pr.shell,
            distanceMeters,
            impactAngleDeg: closestHit.impactAngleDeg,
            plate,
            targetModules: targetTank.modules,
            component,
            spall: {
              entryPos: closestHit.hitPoint,
              shotDir: normalize(pr.vel),
              tank: targetTank,
            },
          },
          this.rng
        );

        const prevModules = { ...targetTank.modules };
        this.applyArmorAndDamage(closestPlayer, pr.ownerId, pr.shell, plate, result);

        const critText = this.applyCriticalModuleEffects(
          closestPlayer,
          prevModules,
          pr.ownerId,
          pr.shell
        );

        const shooter = this.players.get(pr.ownerId);
        const report: HitReport = {
          id: `srep_${this.reportSeq++}`,
          timestamp: Date.now(),
          shooterName: shooter?.callsign ?? 'Игрок',
          targetName: closestPlayer.callsign,
          isPlayerShot: false,
          caliberMm: pr.shell.caliberMm,
          shellShortRu: pr.shell.shortRu,
          shellNameRu: pr.shell.nameRu,
          distanceMeters: Math.round(distanceMeters),
          result,
        };

        this.broadcast({
          type: 'hit_event',
          payload: {
            shooterId: pr.ownerId,
            targetId: closestPlayer.id,
            hitPoint: closestHit.hitPoint,
            report,
            criticalText: critText ?? undefined,
          },
        });

        if (result.outcome === 'RICOCHET' && pr.bounceCount < 1) {
          const refl = reflect(normalize(pr.vel), closestHit.outwardNormalWorld);
          const speed = len(pr.vel) * 0.55;
          pr.pos = add(closestHit.hitPoint, scale(refl, 6));
          pr.vel = scale(refl, speed);
          pr.shell = createScaledShell(pr.shell, -pr.shell.basePenMm * 0.55, 0.5, pr.shell.caliberMm);
          pr.isRicochet = true;
          pr.bounceCount += 1;
          pr.remainingLifeSec = Math.min(pr.remainingLifeSec, 0.9);
          aliveProjectiles.push(pr);
        }

        if (pr.shell.type === 'HE' && pr.shell.splashRadius > 0) {
          this.applyServerHeSplashAround(
            closestHit.hitPoint,
            pr.shell,
            pr.ownerId,
            pr.ownerTeam ?? 'ffa',
            closestPlayer.id
          );
        }

        if (targetTank.hp <= 0 && targetTank.alive) {
          this.handleTankKilled(
            closestPlayer,
            pr.ownerId,
            pr.shell.shortRu,
            pr.shell.caliberMm,
            critText === 'ДЕТОНАЦИЯ БК!',
            false
          );
        }
        continue;
      }

      aliveProjectiles.push(pr);
    }

    this.projectiles = aliveProjectiles;
  }

  private applyArmorAndDamage(
    targetPlayer: RoomPlayer,
    shooterId: string,
    shell: ShellSpec,
    plate: TankEntity['armor']['front'],
    result: PenetrationResult
  ): void {
    const targetTank = targetPlayer.tank!;
    if (result.eraTriggered && plate.eraCharges > 0) {
      plate.eraCharges = Math.max(0, plate.eraCharges - 1);
    }
    if (result.outcome === 'HE_SPLASH') {
      plate.integrity = Math.max(0.68, plate.integrity - 0.05);
    } else if (result.outcome === 'NON_PENETRATION') {
      plate.integrity = Math.max(0.75, plate.integrity - 0.015);
    } else if (result.outcome === 'PENETRATION') {
      plate.integrity = Math.max(0.7, plate.integrity - 0.03);
    }

    if (result.hpDamage > 0) {
      const dealt = Math.min(targetTank.hp, result.hpDamage);
      targetTank.hp = Math.max(0, targetTank.hp - result.hpDamage);
      targetTank.hitFlashTimer = 0.14;
      targetPlayer.lastAttackerId = shooterId;
      targetPlayer.lastAttackerShell = { shortRu: shell.shortRu, caliberMm: shell.caliberMm };
      const shooter = this.players.get(shooterId);
      if (shooter && shooter.id !== targetPlayer.id) {
        shooter.damageDealt += dealt;
      }
    }

    if (result.moduleHits && result.moduleHits.length > 0) {
      for (const mh of result.moduleHits) {
        targetTank.modules[mh.module] = Math.max(
          0,
          targetTank.modules[mh.module] - mh.damage
        );
      }
    } else if (result.moduleDamaged && result.moduleDamageAmount > 0) {
      targetTank.modules[result.moduleDamaged] = Math.max(
        0,
        targetTank.modules[result.moduleDamaged] - result.moduleDamageAmount
      );
    }
  }

  private applyCriticalModuleEffects(
    targetPlayer: RoomPlayer,
    prevModules: Record<ModuleType, number>,
    shooterId: string,
    shell: ShellSpec
  ): string | null {
    const tank = targetPlayer.tank!;
    let critLabel: string | null = null;

    if (prevModules.tracks > 0 && tank.modules.tracks <= 0) {
      tank.trackRepairTimer = 4.5;
      critLabel = 'ГУСЕНИЦА СБИТА!';
    }
    if (prevModules.engine > 0 && tank.modules.engine <= 0) {
      tank.fireTimer = 4.0;
      critLabel = 'ПОЖАР ДВИГАТЕЛЯ!';
    }
    if (prevModules.gun > 0 && tank.modules.gun <= 0) {
      critLabel = 'ОРУДИЕ ПОВРЕЖДЕНО!';
    }
    if (prevModules.ammoRack > 0 && tank.modules.ammoRack <= 0 && tank.alive) {
      const lowHpInstant = tank.hp < tank.maxHp * 0.35;
      const bonusDmg = Math.round(tank.maxHp * 0.4);
      const dealt = lowHpInstant ? tank.hp : Math.min(tank.hp, bonusDmg);
      tank.hp = lowHpInstant ? 0 : Math.max(0, tank.hp - bonusDmg);
      const shooter = this.players.get(shooterId);
      if (shooter && shooter.id !== targetPlayer.id) {
        shooter.damageDealt += dealt;
      }
      targetPlayer.lastAttackerId = shooterId;
      targetPlayer.lastAttackerShell = { shortRu: shell.shortRu, caliberMm: shell.caliberMm };
      critLabel = 'ДЕТОНАЦИЯ БК!';
    }
    return critLabel;
  }

  private applyServerHeSplashAround(
    epicenter: Vec2,
    shell: ShellSpec,
    ownerId: string,
    ownerTeam: TeamId,
    excludePlayerId: string | null
  ): void {
    this.broadcast({
      type: 'splash_wave',
      payload: { pos: epicenter, radius: shell.splashRadius },
    });

    const shooter = this.players.get(ownerId);

    for (const p of this.players.values()) {
      const tank = p.tank;
      if (!tank || !tank.alive || p.id === excludePlayerId) continue;
      if ((tank.spawnProtectTimer ?? 0) > 0) continue;
      if (
        this.mode === 'teams' &&
        !this.friendlyFire &&
        p.team === ownerTeam &&
        p.id !== ownerId
      ) {
        continue;
      }

      const centerDist = len(sub(tank.pos, epicenter));
      const approxHullRadius = (tank.halfW + tank.halfH) * 0.42;
      const effectiveDist = Math.max(0, centerDist - approxHullRadius);
      if (effectiveDist > shell.splashRadius) continue;

      const zone = getZoneFacingPoint(epicenter, tank.pos, tank.hullAngle);
      const plate = tank.armor[zone];
      const result = evaluateHeSplash(shell, effectiveDist, plate, this.rng, 'hull', tank.modules);
      if (result.hpDamage <= 0) continue;

      const prevModules = { ...tank.modules };
      this.applyArmorAndDamage(p, ownerId, shell, plate, result);
      const critText = this.applyCriticalModuleEffects(p, prevModules, ownerId, shell);

      const report: HitReport = {
        id: `srep_${this.reportSeq++}`,
        timestamp: Date.now(),
        shooterName: shooter?.callsign ?? 'Игрок',
        targetName: p.callsign,
        isPlayerShot: false,
        caliberMm: shell.caliberMm,
        shellShortRu: shell.shortRu,
        shellNameRu: shell.nameRu,
        distanceMeters: Math.round(effectiveDist * METERS_PER_UNIT),
        result,
      };

      this.broadcast({
        type: 'hit_event',
        payload: {
          shooterId: ownerId,
          targetId: p.id,
          hitPoint: { ...tank.pos },
          report,
          criticalText:
            critText ??
            (result.moduleDamaged ? MODULE_NAMES_RU[result.moduleDamaged] : undefined),
        },
      });

      if (tank.hp <= 0 && tank.alive) {
        this.handleTankKilled(
          p,
          ownerId,
          shell.shortRu,
          shell.caliberMm,
          critText === 'ДЕТОНАЦИЯ БК!',
          false
        );
      }
    }
  }

  private handleTankKilled(
    victim: RoomPlayer,
    killerId: string | null,
    shellShortRu: string,
    caliberMm: number,
    isAmmoRack: boolean,
    isFire: boolean
  ): void {
    const tank = victim.tank;
    if (!tank || !tank.alive) return;
    tank.alive = false;
    victim.deaths += 1;
    if (this.mode === 'ffa' && this.ffaRespawn) {
      victim.respawnTimer = 4.0;
    }

    // Leave tank wreck on the field as tactical cover
    this.wrecks.push(createWreckFromTank(tank, `wreck_${this.wreckSeq++}`));
    if (this.wrecks.length > MAX_WRECKS) {
      this.wrecks.shift();
    }

    const killer = killerId ? this.players.get(killerId) : null;
    if (killer && killer.id !== victim.id) {
      if (this.mode === 'teams' && killer.team === victim.team) {
        killer.kills = Math.max(0, killer.kills - 1);
      } else {
        killer.kills += 1;
      }
    }

    const item: KillFeedItem = {
      id: `kf_${this.killSeq++}`,
      timestamp: Date.now(),
      killerId: killer?.id ?? victim.id,
      killerName: killer?.callsign ?? victim.callsign,
      killerTeam: killer?.team ?? victim.team,
      victimId: victim.id,
      victimName: victim.callsign,
      victimTeam: victim.team,
      shellShortRu,
      caliberMm,
      isAmmoRack,
      isFire,
    };

    this.broadcast({ type: 'kill_event', payload: item });
  }

  private checkWinConditions(): void {
    if (this.phase !== 'playing') return;

    if (this.mode === 'teams') {
      if (this.controlZone && this.controlZone.progress >= 100) {
        this.endMatch('red', null, 'Команда Красных', 'Захват контрольной зоны!');
        return;
      }
      if (this.controlZone && this.controlZone.progress <= -100) {
        this.endMatch('blue', null, 'Команда Синих', 'Захват контрольной зоны!');
        return;
      }

      let redAlive = 0;
      let blueAlive = 0;
      let redKills = 0;
      let blueKills = 0;
      let redDmg = 0;
      let blueDmg = 0;

      for (const p of this.players.values()) {
        if (p.team === 'red') {
          if (p.tank?.alive) redAlive += 1;
          redKills += p.kills;
          redDmg += p.damageDealt;
        } else if (p.team === 'blue') {
          if (p.tank?.alive) blueAlive += 1;
          blueKills += p.kills;
          blueDmg += p.damageDealt;
        }
      }

      if (redAlive === 0 && blueAlive > 0) {
        this.endMatch('blue', null, 'Команда Синих', 'Все танки Красных уничтожены');
        return;
      }
      if (blueAlive === 0 && redAlive > 0) {
        this.endMatch('red', null, 'Команда Красных', 'Все танки Синих уничтожены');
        return;
      }
      if (redAlive === 0 && blueAlive === 0) {
        this.endMatch(null, null, 'Ничья', 'Взаимное уничтожение');
        return;
      }
      if (this.matchTimeLeftSec <= 0) {
        if (redAlive !== blueAlive) {
          const w = redAlive > blueAlive ? 'red' : 'blue';
          this.endMatch(w, null, w === 'red' ? 'Команда Красных' : 'Команда Синих', 'Время вышло · перевес по живым');
        } else if (redKills !== blueKills || redDmg !== blueDmg) {
          const w = redKills > blueKills || (redKills === blueKills && redDmg > blueDmg) ? 'red' : 'blue';
          this.endMatch(w, null, w === 'red' ? 'Команда Красных' : 'Команда Синих', 'Время вышло · перевес по урону');
        } else {
          this.endMatch(null, null, 'Ничья', 'Время вышло');
        }
      }
      return;
    }

    // FFA mode
    const list = Array.from(this.players.values());
    const sorted = [...list].sort(
      (a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt || a.deaths - b.deaths
    );

    if (this.ffaRespawn) {
      const top = sorted[0];
      if (top && top.kills >= this.scoreLimit) {
        this.endMatch('ffa', top.id, top.callsign, `Достигнут лимит ${this.scoreLimit} фрагов`);
        return;
      }
      if (this.matchTimeLeftSec <= 0 && top) {
        this.endMatch('ffa', top.id, top.callsign, 'Время матча вышло');
      }
    } else {
      const alive = list.filter((p) => p.tank?.alive);
      if (alive.length === 1 && list.length >= 2) {
        this.endMatch('ffa', alive[0].id, alive[0].callsign, 'Последний выживший');
        return;
      }
      if (alive.length === 0) {
        this.endMatch(null, null, sorted[0]?.callsign ?? 'Ничья', 'Бой окончен');
        return;
      }
      if (this.matchTimeLeftSec <= 0 && sorted[0]) {
        this.endMatch('ffa', sorted[0].id, sorted[0].callsign, 'Время матча вышло');
      }
    }
  }

  private endMatch(
    winnerTeam: TeamId | null,
    winnerId: string | null,
    winnerName: string,
    reason: string
  ): void {
    this.phase = 'ended';
    for (const p of this.players.values()) {
      p.rematchVoted = false;
      p.mapVote = null;
    }
    const payload: MatchEndPayload = {
      winnerTeam,
      winnerId,
      winnerName,
      reason,
      scoreboard: this.buildScoreboard(),
    };
    this.broadcast({ type: 'match_ended', payload });
    this.broadcastRoomState();
  }

  private buildScoreboard(): PlayerScoreRow[] {
    return Array.from(this.players.values())
      .map((p) => ({
        id: p.id,
        callsign: p.callsign,
        blueprintId: p.blueprintId,
        team: p.team,
        kills: p.kills,
        deaths: p.deaths,
        damageDealt: p.damageDealt,
        alive: Boolean(p.tank?.alive),
        connected: p.connected,
      }))
      .sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt || a.deaths - b.deaths);
  }

  public buildSnapshot(): WorldSnapshot {
    const tanks: SnapshotTank[] = [];
    let redKills = 0;
    let blueKills = 0;

    for (const p of this.players.values()) {
      if (p.team === 'red') redKills += p.kills;
      else if (p.team === 'blue') blueKills += p.kills;
      if (!p.tank) continue;
      const t = p.tank;
      tanks.push({
        id: p.id,
        callsign: p.callsign,
        blueprintId: t.blueprintId,
        team: p.team,
        x: Number(t.pos.x.toFixed(2)),
        y: Number(t.pos.y.toFixed(2)),
        hullAngle: Number(t.hullAngle.toFixed(4)),
        turretAngle: Number(t.turretAngle.toFixed(4)),
        hp: Math.ceil(t.hp),
        maxHp: t.maxHp,
        selectedShell: t.selectedShell,
        reloadTimer: Number(t.reloadTimer.toFixed(3)),
        lastReloadDuration: Number(t.lastReloadDuration.toFixed(3)),
        repairCooldown: Number((t.repairCooldown ?? 0).toFixed(2)),
        trackRepairTimer: Number(t.trackRepairTimer.toFixed(2)),
        fireTimer: Number(t.fireTimer.toFixed(2)),
        spawnProtectTimer: Number((t.spawnProtectTimer ?? 0).toFixed(2)),
        respawnTimer: Number(p.respawnTimer.toFixed(2)),
        alive: t.alive,
        lastProcessedSeq: p.lastProcessedSeq,
        modules: { ...t.modules },
        armorIntegrity: {
          front: Number(t.armor.front.integrity.toFixed(3)),
          left: Number(t.armor.left.integrity.toFixed(3)),
          right: Number(t.armor.right.integrity.toFixed(3)),
          rear: Number(t.armor.rear.integrity.toFixed(3)),
        },
        turretArmorIntegrity: {
          front: Number(t.turretArmor.front.integrity.toFixed(3)),
          left: Number(t.turretArmor.left.integrity.toFixed(3)),
          right: Number(t.turretArmor.right.integrity.toFixed(3)),
          rear: Number(t.turretArmor.rear.integrity.toFixed(3)),
        },
        hullFrontEra: t.armor.front.eraCharges,
        turretFrontEra: t.turretArmor.front.eraCharges,
      });
    }

    const projectiles: SnapshotProjectile[] = this.projectiles.map((pr) => ({
      id: pr.id,
      ownerId: pr.ownerId,
      shellType: pr.shell.type,
      caliberMm: pr.shell.caliberMm,
      color: pr.isRicochet ? '#38bdf8' : pr.shell.color,
      x: Number(pr.pos.x.toFixed(1)),
      y: Number(pr.pos.y.toFixed(1)),
      vx: Number(pr.vel.x.toFixed(1)),
      vy: Number(pr.vel.y.toFixed(1)),
      isRicochet: pr.isRicochet,
    }));

    return {
      tick: this.tick,
      serverTime: Date.now(),
      matchTimeLeftSec: Math.ceil(this.matchTimeLeftSec),
      teamScores: { red: redKills, blue: blueKills },
      controlZone: this.controlZone ? { ...this.controlZone } : null,
      tanks,
      projectiles,
      wrecks: this.wrecks.map((w) => ({ ...w, pos: { ...w.pos } })),
      scoreboard: this.buildScoreboard(),
    };
  }
}
