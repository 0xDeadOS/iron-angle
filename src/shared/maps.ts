import type { Obstacle, Vec2 } from './types';

export const WORLD_WIDTH = 1400;
export const WORLD_HEIGHT = 900;
/** 1 world unit = 0.4 meters -> combat distances span ~50m to ~650m */
export const METERS_PER_UNIT = 0.4;

export type MapId = 'industrial' | 'pass' | 'steppe';

export interface SpawnPoint {
  pos: Vec2;
  angle: number;
}

export interface ControlZoneDef {
  x: number;
  y: number;
  radius: number;
}

export interface GameMapDef {
  id: MapId;
  nameRu: string;
  descRu: string;
  width: number;
  height: number;
  obstacles: Obstacle[];
  controlZone: ControlZoneDef;
  teamSpawns: {
    red: SpawnPoint[];
    blue: SpawnPoint[];
  };
  ffaSpawns: SpawnPoint[];
}

export const COMBAT_OBSTACLES: Obstacle[] = [
  { x: 340, y: 200, w: 110, h: 48 },
  { x: 950, y: 200, w: 110, h: 48 },
  { x: 340, y: 652, w: 110, h: 48 },
  { x: 950, y: 652, w: 110, h: 48 },
  { x: 660, y: 380, w: 80, h: 140 },
];

export const SANDBOX_OBSTACLES: Obstacle[] = [];

export const DUEL_SPAWNS: [SpawnPoint, SpawnPoint] = [
  { pos: { x: 180, y: WORLD_HEIGHT / 2 }, angle: 0 },
  { pos: { x: WORLD_WIDTH - 180, y: WORLD_HEIGHT / 2 }, angle: Math.PI },
];

export const PVE_ENEMY_SPAWNS: Vec2[] = [
  { x: WORLD_WIDTH - 190, y: 170 },
  { x: WORLD_WIDTH - 180, y: WORLD_HEIGHT / 2 },
  { x: WORLD_WIDTH - 190, y: WORLD_HEIGHT - 170 },
  { x: WORLD_WIDTH - 340, y: 150 },
];

export const PVP_MAPS: Record<MapId, GameMapDef> = {
  industrial: {
    id: 'industrial',
    nameRu: 'Промзона',
    descRu: 'Средние дистанции · цеха и перекрёстный огонь',
    width: 1400,
    height: 900,
    obstacles: [
      { x: 340, y: 185, w: 115, h: 52 },
      { x: 945, y: 185, w: 115, h: 52 },
      { x: 340, y: 663, w: 115, h: 52 },
      { x: 945, y: 663, w: 115, h: 52 },
      { x: 520, y: 365, w: 56, h: 170 },
      { x: 824, y: 365, w: 56, h: 170 },
    ],
    controlZone: { x: 700, y: 450, radius: 100 },
    teamSpawns: {
      red: [
        { pos: { x: 140, y: 450 }, angle: 0 },
        { pos: { x: 150, y: 260 }, angle: 0 },
        { pos: { x: 150, y: 640 }, angle: 0 },
        { pos: { x: 220, y: 140 }, angle: 0.2 },
        { pos: { x: 220, y: 760 }, angle: -0.2 },
      ],
      blue: [
        { pos: { x: 1260, y: 450 }, angle: Math.PI },
        { pos: { x: 1250, y: 260 }, angle: Math.PI },
        { pos: { x: 1250, y: 640 }, angle: Math.PI },
        { pos: { x: 1180, y: 140 }, angle: Math.PI - 0.2 },
        { pos: { x: 1180, y: 760 }, angle: -Math.PI + 0.2 },
      ],
    },
    ffaSpawns: [
      { pos: { x: 140, y: 140 }, angle: 0.5 },
      { pos: { x: 1260, y: 140 }, angle: Math.PI - 0.5 },
      { pos: { x: 1260, y: 760 }, angle: -Math.PI + 0.5 },
      { pos: { x: 140, y: 760 }, angle: -0.5 },
      { pos: { x: 700, y: 110 }, angle: Math.PI / 2 },
      { pos: { x: 700, y: 790 }, angle: -Math.PI / 2 },
      { pos: { x: 140, y: 450 }, angle: 0 },
      { pos: { x: 1260, y: 450 }, angle: Math.PI },
      { pos: { x: 430, y: 80 }, angle: Math.PI / 2 },
      { pos: { x: 970, y: 820 }, angle: -Math.PI / 2 },
    ],
  },
  pass: {
    id: 'pass',
    nameRu: 'Перевал',
    descRu: 'Ближний бой · горные укрытия и углы рикошета',
    width: 1400,
    height: 900,
    obstacles: [
      { x: 290, y: 390, w: 125, h: 120 },
      { x: 985, y: 390, w: 125, h: 120 },
      { x: 540, y: 125, w: 120, h: 80 },
      { x: 740, y: 695, w: 120, h: 80 },
      { x: 575, y: 545, w: 68, h: 72 },
      { x: 757, y: 283, w: 68, h: 72 },
    ],
    controlZone: { x: 700, y: 450, radius: 95 },
    teamSpawns: {
      red: [
        { pos: { x: 140, y: 240 }, angle: 0.15 },
        { pos: { x: 140, y: 660 }, angle: -0.15 },
        { pos: { x: 120, y: 450 }, angle: 0 },
        { pos: { x: 240, y: 110 }, angle: 0.3 },
        { pos: { x: 240, y: 790 }, angle: -0.3 },
      ],
      blue: [
        { pos: { x: 1260, y: 240 }, angle: Math.PI - 0.15 },
        { pos: { x: 1260, y: 660 }, angle: -Math.PI + 0.15 },
        { pos: { x: 1280, y: 450 }, angle: Math.PI },
        { pos: { x: 1160, y: 110 }, angle: Math.PI - 0.3 },
        { pos: { x: 1160, y: 790 }, angle: -Math.PI + 0.3 },
      ],
    },
    ffaSpawns: [
      { pos: { x: 130, y: 130 }, angle: 0.5 },
      { pos: { x: 1270, y: 130 }, angle: Math.PI - 0.5 },
      { pos: { x: 1270, y: 770 }, angle: -Math.PI + 0.5 },
      { pos: { x: 130, y: 770 }, angle: -0.5 },
      { pos: { x: 740, y: 110 }, angle: Math.PI / 2 },
      { pos: { x: 660, y: 790 }, angle: -Math.PI / 2 },
      { pos: { x: 130, y: 450 }, angle: 0 },
      { pos: { x: 1270, y: 450 }, angle: Math.PI },
      { pos: { x: 420, y: 150 }, angle: 0.7 },
      { pos: { x: 980, y: 750 }, angle: -2.4 },
    ],
  },
  steppe: {
    id: 'steppe',
    nameRu: 'Открытый фронт',
    descRu: 'Дальние дистанции · 600м прострелы, БП против КС',
    width: 1600,
    height: 1000,
    obstacles: [
      { x: 430, y: 230, w: 92, h: 38 },
      { x: 1078, y: 732, w: 92, h: 38 },
      { x: 430, y: 732, w: 92, h: 38 },
      { x: 1078, y: 230, w: 92, h: 38 },
      { x: 765, y: 335, w: 70, h: 36 },
      { x: 765, y: 629, w: 70, h: 36 },
    ],
    controlZone: { x: 800, y: 500, radius: 110 },
    teamSpawns: {
      red: [
        { pos: { x: 140, y: 500 }, angle: 0 },
        { pos: { x: 160, y: 280 }, angle: 0 },
        { pos: { x: 160, y: 720 }, angle: 0 },
        { pos: { x: 240, y: 130 }, angle: 0.2 },
        { pos: { x: 240, y: 870 }, angle: -0.2 },
      ],
      blue: [
        { pos: { x: 1460, y: 500 }, angle: Math.PI },
        { pos: { x: 1440, y: 280 }, angle: Math.PI },
        { pos: { x: 1440, y: 720 }, angle: Math.PI },
        { pos: { x: 1360, y: 130 }, angle: Math.PI - 0.2 },
        { pos: { x: 1360, y: 870 }, angle: -Math.PI + 0.2 },
      ],
    },
    ffaSpawns: [
      { pos: { x: 150, y: 140 }, angle: 0.45 },
      { pos: { x: 1450, y: 140 }, angle: Math.PI - 0.45 },
      { pos: { x: 1450, y: 860 }, angle: -Math.PI + 0.45 },
      { pos: { x: 150, y: 860 }, angle: -0.45 },
      { pos: { x: 800, y: 110 }, angle: Math.PI / 2 },
      { pos: { x: 800, y: 890 }, angle: -Math.PI / 2 },
      { pos: { x: 140, y: 500 }, angle: 0 },
      { pos: { x: 1460, y: 500 }, angle: Math.PI },
      { pos: { x: 520, y: 100 }, angle: Math.PI / 2 },
      { pos: { x: 1080, y: 900 }, angle: -Math.PI / 2 },
    ],
  },
};

export const MAP_ORDER: MapId[] = ['industrial', 'pass', 'steppe'];

export function getMapById(mapId: MapId): GameMapDef {
  return PVP_MAPS[mapId] ?? PVP_MAPS.industrial;
}
