export type CropType = 'wheat' | 'carrots' | 'potatoes' | 'beetroots';

export type TimePreset = 'dawn' | 'morning' | 'day' | 'afternoon' | 'sunset' | 'night';

export type TimeInput = number | TimePreset;

export const TIME_PRESETS: Readonly<Record<TimePreset, number>> = {
  dawn: 0.0,
  morning: 0.1,
  day: 0.22,
  afternoon: 0.38,
  sunset: 0.5,
  night: 0.78,
};

/** Parses a numeric time `[0, 1)` or named preset (`day`, `sunset`, `night`, etc.) */
export function parseTimeInput(value: TimeInput | string | null | undefined, fallback = 0.22): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (key in TIME_PRESETS) {
      return TIME_PRESETS[key as TimePreset];
    }
    if (key.length > 0) {
      const parsed = Number(key);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

export interface CropSpec {
  type: CropType;
  maxStage: number;
  texturePrefix: string;
  matureDrops: Array<{ item: string; min: number; max: number; chance?: number }>;
  particleColor: number;
}

export const CROP_SPECS: Record<CropType, CropSpec> = {
  wheat: {
    type: 'wheat',
    maxStage: 7,
    texturePrefix: 'wheat_stage',
    matureDrops: [
      { item: 'wheat', min: 1, max: 1 },
      { item: 'wheat_seeds', min: 1, max: 3 },
    ],
    particleColor: 0xc9b44a,
  },
  carrots: {
    type: 'carrots',
    maxStage: 3,
    texturePrefix: 'carrots_stage',
    matureDrops: [{ item: 'carrot', min: 2, max: 4 }],
    particleColor: 0xe37c22,
  },
  potatoes: {
    type: 'potatoes',
    maxStage: 3,
    texturePrefix: 'potatoes_stage',
    matureDrops: [
      { item: 'potato', min: 2, max: 4 },
      { item: 'poisonous_potato', min: 1, max: 1, chance: 0.04 },
    ],
    particleColor: 0xc9a35b,
  },
  beetroots: {
    type: 'beetroots',
    maxStage: 3,
    texturePrefix: 'beetroots_stage',
    matureDrops: [
      { item: 'beetroot', min: 1, max: 1 },
      { item: 'beetroot_seeds', min: 1, max: 3 },
    ],
    particleColor: 0xa4272c,
  },
};

export const CROP_TYPES: CropType[] = ['wheat', 'carrots', 'potatoes', 'beetroots'];

export interface FarmlandPlotState {
  id: string;
  gx: number;
  gz: number;
  crop: CropType | null;
  stage: number;
  moisture: number;
  animTimer: number;
  animKind: 'none' | 'plant' | 'grow' | 'wobble';
}

export type InteractiveKind =
  | 'farmland'
  | 'sugarcane'
  | 'furnace'
  | 'composter'
  | 'crafting_table'
  | 'lantern'
  | 'sunflower'
  | 'water';

export interface InteractiveHit {
  kind: InteractiveKind;
  plotIndex?: number;
  gx: number;
  gz: number;
  point: { x: number; y: number; z: number };
}

export interface MiniFarmOptions {
  /** Initial time of day: number in [0, 1) or preset (`dawn`, `morning`, `day`, `afternoon`, `sunset`, `night`) */
  initialTime?: TimeInput;
  /** Full day/night cycle duration in seconds (`0` to freeze time; default: `165`) */
  cycleDuration?: number;
  /** Enable Minecraft sound effects (default: `true`) */
  sound?: boolean;
  /** Optional custom base URL for `textures/` and `sounds/` (auto-detected by default) */
  assetBase?: string;
  /** Viewport sizing mode: `'square'` (default) or `'fill'` to match container aspect ratio */
  aspectMode?: 'square' | 'fill';
  /** Disable internal requestAnimationFrame loop so host can drive frames via `step(nowMs)` */
  externalLoop?: boolean;
}
