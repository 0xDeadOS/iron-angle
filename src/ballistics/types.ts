export type ShellType = 'AP' | 'APCR' | 'HEAT' | 'HE';

export type ArmorMaterial = 'RHA' | 'CAST' | 'COMPOSITE';

export type ArmorZone = 'front' | 'left' | 'right' | 'rear';

export type ModuleType = 'ammoRack' | 'engine' | 'gun' | 'tracks';

export interface ArmorPlate {
  zone: ArmorZone;
  nominalMm: number;
  slopeDeg: number;
  material: ArmorMaterial;
  spacedMm: number;
  eraCharges: number;
  maxEraCharges: number;
  /** Degrades slightly from repeated hits (0.65 .. 1.0) */
  integrity: number;
}

export interface ShellSpec {
  type: ShellType;
  nameRu: string;
  shortRu: string;
  caliberMm: number;
  velocityMps: number;
  basePenMm: number;
  penDropPer100m: number;
  normalizationDeg: number;
  ricochetStartDeg: number;
  autoRicochetDeg: number;
  damage: number;
  spallFactor: number;
  splashRadius: number;
  color: string;
  descriptionRu: string;
}

export type PenetrationOutcome =
  | 'PENETRATION'
  | 'RICOCHET'
  | 'NON_PENETRATION'
  | 'HE_SPLASH'
  | 'ERA_BLOCKED';

export interface ImpactContext {
  shell: ShellSpec;
  distanceMeters: number;
  /** Horizontal angle between incoming shot direction and plate outward normal (0 = head-on, 90 = parallel) */
  impactAngleDeg: number;
  plate: ArmorPlate;
  targetModules: Record<ModuleType, number>;
}

export interface PenetrationResult {
  outcome: PenetrationOutcome;
  zone: ArmorZone;
  nominalArmorMm: number;
  plateSlopeDeg: number;
  horizontalAngleDeg: number;
  totalImpactAngleDeg: number;
  normalizationAppliedDeg: number;
  effectiveAngleDeg: number;
  effectiveArmorMm: number;
  rawPenetrationMm: number;
  rolledPenetrationMm: number;
  overmatchTier: 0 | 2 | 3;
  eraTriggered: boolean;
  hpDamage: number;
  moduleDamaged: ModuleType | null;
  moduleDamageAmount: number;
  ricochetAngleDeg: number | null;
}

export type AimVerdict = 'PEN' | 'BORDERLINE' | 'NON_PEN' | 'RICOCHET' | 'SPLASH';

export interface AimPreview {
  zone: ArmorZone;
  distanceMeters: number;
  horizontalAngleDeg: number;
  totalImpactAngleDeg: number;
  effectiveArmorMm: number;
  expectedPenMm: number;
  overmatchTier: 0 | 2 | 3;
  willAutoRicochet: boolean;
  eraActive: boolean;
  verdict: AimVerdict;
}

export const ZONE_NAMES_RU: Record<ArmorZone, string> = {
  front: 'Лоб',
  left: 'Левый борт',
  right: 'Правый борт',
  rear: 'Корма',
};

export const MATERIAL_NAMES_RU: Record<ArmorMaterial, string> = {
  RHA: 'Катаная сталь',
  CAST: 'Литая броня',
  COMPOSITE: 'Композит',
};

export const MODULE_NAMES_RU: Record<ModuleType, string> = {
  ammoRack: 'Боеукладка',
  engine: 'Двигатель',
  gun: 'Орудие',
  tracks: 'Гусеницы',
};
