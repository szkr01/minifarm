import { assetUrl, resolveAssetBase } from './assets';

/**
 * Minecraft Sound Effects engine powered by Web Audio API.
 * All audio is loaded from `.ogg` files under `sounds/`.
 */

const SOUND_FILES = [
  'dig/grass1.ogg',
  'dig/grass2.ogg',
  'dig/grass3.ogg',
  'dig/grass4.ogg',
  'dig/gravel1.ogg',
  'dig/gravel2.ogg',
  'dig/gravel3.ogg',
  'dig/gravel4.ogg',
  'dig/sand1.ogg',
  'dig/sand2.ogg',
  'dig/sand3.ogg',
  'dig/sand4.ogg',
  'dig/wood1.ogg',
  'dig/wood2.ogg',
  'dig/wood3.ogg',
  'dig/wood4.ogg',
  'step/grass1.ogg',
  'step/grass2.ogg',
  'step/grass3.ogg',
  'step/grass4.ogg',
  'liquid/splash.ogg',
  'liquid/swim1.ogg',
  'liquid/swim2.ogg',
  'liquid/swim3.ogg',
  'liquid/swim4.ogg',
  'fire/ignite.ogg',
  'random/pop.ogg',
  'random/fizz.ogg',
  'random/click.ogg',
  'random/orb.ogg',
  'random/levelup.ogg',
] as const;

type SoundPath = (typeof SOUND_FILES)[number];

const DIG_GRASS: readonly SoundPath[] = [
  'dig/grass1.ogg',
  'dig/grass2.ogg',
  'dig/grass3.ogg',
  'dig/grass4.ogg',
];
const DIG_GRAVEL: readonly SoundPath[] = [
  'dig/gravel1.ogg',
  'dig/gravel2.ogg',
  'dig/gravel3.ogg',
  'dig/gravel4.ogg',
];
const DIG_SAND: readonly SoundPath[] = [
  'dig/sand1.ogg',
  'dig/sand2.ogg',
  'dig/sand3.ogg',
  'dig/sand4.ogg',
];
const DIG_WOOD: readonly SoundPath[] = [
  'dig/wood1.ogg',
  'dig/wood2.ogg',
  'dig/wood3.ogg',
  'dig/wood4.ogg',
];
const STEP_GRASS: readonly SoundPath[] = [
  'step/grass1.ogg',
  'step/grass2.ogg',
  'step/grass3.ogg',
  'step/grass4.ogg',
];
const LIQUID_SWIM: readonly SoundPath[] = [
  'liquid/swim1.ogg',
  'liquid/swim2.ogg',
  'liquid/swim3.ogg',
  'liquid/swim4.ogg',
];

function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export interface FarmAudioStatus {
  enabled: boolean;
  totalSounds: number;
  fetchedCount: number;
  decodedCount: number;
  playCount: number;
  lastSound: string | null;
}

export class FarmAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rawCache = new Map<SoundPath, ArrayBuffer>();
  private fetchPromises = new Map<SoundPath, Promise<ArrayBuffer | null>>();
  private decodedCache = new Map<SoundPath, AudioBuffer>();
  private decodePromises = new Map<SoundPath, Promise<AudioBuffer | null>>();
  private decodingAll = false;
  private playCount = 0;
  private lastSound: string | null = null;
  private readonly assetBase: string;
  public enabled: boolean;

  constructor(enabled = true, assetBase?: string) {
    this.enabled = enabled;
    this.assetBase = resolveAssetBase(assetBase);
    if (this.enabled) {
      this.prefetchAll();
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.enabled) {
      this.prefetchAll();
    }
  }

  /** Background-fetches all vanilla `.ogg` bytes on startup so the first click plays with zero latency */
  private prefetchAll(): void {
    for (const rel of SOUND_FILES) {
      void this.fetchRaw(rel);
    }
  }

  private fetchRaw(rel: SoundPath): Promise<ArrayBuffer | null> {
    const cached = this.rawCache.get(rel);
    if (cached) return Promise.resolve(cached);
    const existing = this.fetchPromises.get(rel);
    if (existing) return existing;

    const promise = fetch(assetUrl(this.assetBase, `sounds/${rel}`))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        this.rawCache.set(rel, buf);
        return buf;
      })
      .catch(() => null);

    this.fetchPromises.set(rel, promise);
    return promise;
  }

  /**
   * Ensures an unlocked AudioContext.
   * Pass `fromUserGesture = false` for ambient/auto-growth sounds so we never trigger
   * browser autoplay warnings before the first user click.
   */
  private ensureContext(fromUserGesture: boolean): AudioContext | null {
    if (!this.enabled) return null;

    if (!this.ctx) {
      if (!fromUserGesture) return null;
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;

      this.ctx = new Ctx();
      const master = this.ctx.createGain();
      master.gain.value = 0.85;
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.12;
      master.connect(compressor).connect(this.ctx.destination);
      this.masterGain = master;
    }

    if (this.ctx.state === 'suspended') {
      if (!fromUserGesture) return null;
      void this.ctx.resume();
    }

    if (!this.decodingAll) {
      this.decodingAll = true;
      for (const rel of SOUND_FILES) {
        void this.ensureDecoded(rel, this.ctx);
      }
    }

    return this.ctx;
  }

  /** Call on pointerdown to unlock Web Audio & warm up all decoded Minecraft sound buffers */
  public unlock(): void {
    this.ensureContext(true);
  }

  private ensureDecoded(rel: SoundPath, ctx: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.decodedCache.get(rel);
    if (cached) return Promise.resolve(cached);
    const pending = this.decodePromises.get(rel);
    if (pending) return pending;

    const promise = this.fetchRaw(rel)
      .then((raw) => {
        if (!raw || !this.ctx) return null;
        return ctx.decodeAudioData(raw.slice(0));
      })
      .then((decoded) => {
        if (decoded) {
          this.decodedCache.set(rel, decoded);
        }
        return decoded;
      })
      .catch(() => null);

    this.decodePromises.set(rel, promise);
    return promise;
  }

  private playSample(
    rel: SoundPath,
    volume: number,
    pitch: number,
    delaySec = 0,
    fromUserGesture = true
  ): void {
    const ctx = this.ensureContext(fromUserGesture);
    if (!ctx || !this.masterGain) return;

    const startBuffer = (buffer: AudioBuffer) => {
      if (!this.ctx || !this.masterGain || this.ctx.state === 'closed') return;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = Math.max(0.4, Math.min(2.6, pitch));

      const gain = this.ctx.createGain();
      gain.gain.value = volume;

      src.connect(gain).connect(this.masterGain);
      const startTime = this.ctx.currentTime + Math.max(0, delaySec);
      src.start(startTime);
      this.playCount++;
      this.lastSound = rel;
    };

    const cached = this.decodedCache.get(rel);
    if (cached) {
      startBuffer(cached);
      return;
    }

    void this.ensureDecoded(rel, ctx).then((decoded) => {
      if (decoded) {
        startBuffer(decoded);
      }
    });
  }

  /** Vanilla Minecraft grass/crop harvest break (`dig/grass1..4.ogg`) */
  public playCropBreak(mature = true): void {
    const sample = pickRandom(DIG_GRASS);
    const volume = mature ? 0.44 : 0.36;
    const pitch = mature ? randRange(0.90, 1.08) : randRange(0.98, 1.16);
    this.playSample(sample, volume, pitch, 0, true);
  }

  /** Soft vanilla grass rustle when nudging an immature crop or sunflower (`step/grass1..4.ogg`) */
  public playFoliageRustle(): void {
    const sample = pickRandom(STEP_GRASS);
    // `step/grass` assets peak around -22 dB in vanilla, so boost gain cleanly
    this.playSample(sample, 0.92, randRange(0.95, 1.16), 0, true);
  }

  /** Vanilla planting sound: soil/farmland (`dig/gravel1..4.ogg`) or sand (`dig/sand1..4.ogg`) */
  public playPlant(surface: 'soil' | 'sand' = 'soil'): void {
    if (surface === 'sand') {
      // `dig/sand` assets peak around -21 dB in vanilla, so boost gain cleanly
      this.playSample(pickRandom(DIG_SAND), 0.92, randRange(0.96, 1.14), 0, true);
    } else {
      this.playSample(pickRandom(DIG_GRAVEL), 0.32, randRange(1.04, 1.22), 0, true);
    }
  }

  /** Iconic Minecraft item pickup pop (`random/pop.ogg`) */
  public playItemPop(): void {
    // Vanilla-inspired high triangular-spread pop pitch
    const pitch = 1.60 + (Math.random() - Math.random()) * 0.42;
    this.playSample('random/pop.ogg', 0.28, pitch, 0, false);
  }

  /** Gentle Minecraft `random/pop.ogg` when any plant (crop or sugar cane) grows a stage */
  public playGrowPop(mature = false, delaySec = 0, fromUserGesture = false): void {
    const volume = mature ? 0.28 : 0.22;
    const pitch = mature ? randRange(1.38, 1.62) : randRange(1.14, 1.40);
    this.playSample('random/pop.ogg', volume, pitch, delaySec, fromUserGesture);
  }

  /** Vanilla Minecraft water ripple & splash (`liquid/swim1..4.ogg` + `liquid/splash.ogg`) */
  public playSplash(): void {
    if (Math.random() < 0.72) {
      this.playSample(pickRandom(LIQUID_SWIM), 0.34, randRange(0.92, 1.16), 0, true);
    } else {
      this.playSample('liquid/splash.ogg', 0.24, randRange(1.00, 1.20), 0, true);
    }
  }

  /** Vanilla Minecraft Composter sounds: fill (dirt `dig/gravel`), ready (`random/orb`), harvest (`random/levelup`) */
  public playComposter(mode: 'fill' | 'ready' | 'harvest' | boolean = false): void {
    const resolved = mode === true ? 'harvest' : mode === false ? 'fill' : mode;
    if (resolved === 'harvest') {
      this.playSample('random/levelup.ogg', 0.28, randRange(0.98, 1.05), 0, true);
    } else if (resolved === 'ready') {
      this.playSample('random/orb.ogg', 0.28, randRange(1.05, 1.22), 0, true);
    } else {
      // Vanilla Minecraft dirt sound (`dig/gravel1..4` at earthy pitch ~0.85)
      this.playSample(pickRandom(DIG_GRAVEL), 0.36, randRange(0.78, 0.92), 0, true);
    }
  }

  /** Vanilla sparkle chime for Bone Meal (`random/orb.ogg`) */
  public playBoneMeal(): void {
    this.playSample('random/orb.ogg', 0.24, randRange(0.94, 1.22), 0, true);
  }

  /** Clean single vanilla Oak wood sound for Crafting Table (`dig/wood1..4.ogg`) */
  public playWoodKnock(): void {
    this.playSample(pickRandom(DIG_WOOD), 0.40, randRange(0.95, 1.10), 0, true);
  }

  /** Vanilla Furnace ignition (`fire/ignite.ogg`) or extinguish (`random/fizz.ogg`) */
  public playFurnace(lit: boolean, fromUserGesture = true): void {
    if (lit) {
      this.playSample('fire/ignite.ogg', 0.42, randRange(0.92, 1.08), 0, fromUserGesture);
    } else {
      this.playSample('random/fizz.ogg', 0.24, randRange(1.45, 1.85), 0, fromUserGesture);
    }
  }

  /** Vanilla Lantern toggle (`random/click.ogg` + `fire/ignite.ogg` / `random/fizz.ogg`) */
  public playLantern(on: boolean): void {
    if (on) {
      this.playSample('random/click.ogg', 0.22, randRange(1.14, 1.24), 0, true);
      this.playSample('fire/ignite.ogg', 0.26, randRange(1.25, 1.38), 0.02, true);
    } else {
      this.playSample('random/click.ogg', 0.22, randRange(0.72, 0.82), 0, true);
      this.playSample('random/fizz.ogg', 0.14, randRange(1.85, 2.15), 0.02, true);
    }
  }

  public getStatus(): FarmAudioStatus {
    return {
      enabled: this.enabled,
      totalSounds: SOUND_FILES.length,
      fetchedCount: this.rawCache.size,
      decodedCount: this.decodedCache.size,
      playCount: this.playCount,
      lastSound: this.lastSound,
    };
  }

  public destroy(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.masterGain = null;
  }
}
