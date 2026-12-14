import { CROP_SPECS, CROP_TYPES, type CropType, type InteractiveHit } from '../types';
import type { FarmDiorama } from '../world/diorama';
import type { FarmParticles } from './particles';
import type { DroppedItemManager } from './droppedItems';
import type { FarmAudio } from '../audio';
import type { TimeOfDayController } from '../timeOfDay';

const CRAFTABLE_TREATS = [
  'bread',
  'golden_carrot',
  'baked_potato',
  'sugar',
  'paper',
  'cake',
  'pumpkin_pie',
];

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/**
 * Authentic Minecraft farming behavior engine:
 * - Random block-tick growth (checks moisture & Minecraft light level >= 9!)
 * - Left-click farmland: harvest mature crops or plant a random vanilla crop on empty soil
 * - Right-click farmland: bone-meal growth boost
 * - Sugar Cane natural growth (1 -> 2 -> 3) & top-stalk harvesting
 * - Functional Composter (levels 0..8 -> bone-meal wave across farm)
 * - Functional Furnace (smelts with warm flickering firelight, smoke & baked potato drop)
 * - Interactive Crafting Table, Lantern toggle, Sunflower wobble, and Water splash ripples
 */
export class FarmingController {
  private readonly diorama: FarmDiorama;
  private readonly particles: FarmParticles;
  private readonly drops: DroppedItemManager;
  private readonly audio: FarmAudio;
  private readonly timeCtrl: TimeOfDayController;

  private tickAccum = 0;
  private furnaceSmokeTimer = 0;
  private furnaceBurnRemaining = 0;
  private lanternEmberTimer = 0;
  private sunflowerPollenTimer = 0;
  private waterMistTimer = 0;
  private matureTwinkleTimer = 0;
  private lastPlantedCrop: CropType | null = null;
  private craftIndex = 0;

  constructor(
    diorama: FarmDiorama,
    particles: FarmParticles,
    drops: DroppedItemManager,
    audio: FarmAudio,
    timeCtrl: TimeOfDayController
  ) {
    this.diorama = diorama;
    this.particles = particles;
    this.drops = drops;
    this.audio = audio;
    this.timeCtrl = timeCtrl;
  }

  /** Computes authentic Minecraft light level (0..15) at a farmland plot (gx, gz) */
  private computePlotLightLevel(gx: number, gz: number): number {
    const pal = this.timeCtrl.palette;
    // Sky light: 15 in day, ~4 at full night
    const skyLight = 4 + pal.dayFactor * 11;

    // Lantern at (3, 3, 0): light level 15 with Manhattan attenuation
    let blockLight = 0;
    if (this.diorama.lanternOn) {
      const distLantern = Math.abs(gx - 3) + Math.abs(gz - 0) + 2; // vertical diff = 2
      blockLight = Math.max(blockLight, 15 - distLantern);
    }
    // Lit Furnace at (2, 1, 0): light level 13 with Manhattan attenuation
    if (this.diorama.furnaceLit) {
      const distFurnace = Math.abs(gx - 2) + Math.abs(gz - 0);
      blockLight = Math.max(blockLight, 13 - distFurnace);
    }
    return Math.max(skyLight, blockLight);
  }

  private pickRandomCrop(): CropType {
    // Weighted slightly so repeated planting always feels fresh and varied
    const candidates = CROP_TYPES.filter((c) => c !== this.lastPlantedCrop || Math.random() < 0.25);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)] ?? CROP_TYPES[0];
    this.lastPlantedCrop = chosen;
    return chosen;
  }

  public update(dt: number): void {
    // 1) Random tick growth accumulator (~every 0.65s evaluate a gentle organic random tick)
    this.tickAccum += dt;
    while (this.tickAccum >= 0.65) {
      this.tickAccum -= 0.65;
      this.runRandomTick();
    }

    // 2) Lit furnace smoke, flames & gentle auto-smelt timer
    if (this.diorama.furnaceLit) {
      this.furnaceSmokeTimer += dt;
      if (this.furnaceSmokeTimer >= 0.13) {
        this.furnaceSmokeTimer = 0;
        this.particles.spawnFurnaceEmber();
      }
      this.furnaceBurnRemaining -= dt;
      if (this.furnaceBurnRemaining <= 0) {
        this.drops.spawnDrop('baked_potato', 2.5, 1.45, 1.15, 1.45);
        this.particles.spawnGoldenSparkles(2.5, 1.5, 1.1, 14, 0xffaa44);
        this.diorama.setFurnaceLit(false);
        this.audio.playFurnace(false, false);
      }
    }

    // 3) Lively ambient farm micro-particles (lantern embers, sunflower pollen, water shimmer, mature crop glints!)
    if (this.diorama.lanternOn) {
      const interval = this.timeCtrl.palette.nightFactor > 0.35 ? 0.34 : 0.65;
      this.lanternEmberTimer += dt;
      if (this.lanternEmberTimer >= interval) {
        this.lanternEmberTimer = 0;
        this.particles.spawnLanternEmber();
      }
    }

    this.sunflowerPollenTimer += dt;
    if (this.sunflowerPollenTimer >= 0.55) {
      this.sunflowerPollenTimer = 0;
      this.particles.spawnSunflowerPollen();
    }

    this.waterMistTimer += dt;
    if (this.waterMistTimer >= 0.85) {
      this.waterMistTimer = 0;
      this.particles.spawnWaterMistGlint();
    }

    this.matureTwinkleTimer += dt;
    if (this.matureTwinkleTimer >= 0.72) {
      this.matureTwinkleTimer = 0;
      const maturePlots = this.diorama.plots.filter(
        (p) => p.crop !== null && p.stage >= CROP_SPECS[p.crop].maxStage
      );
      if (maturePlots.length > 0) {
        const pick = maturePlots[Math.floor(Math.random() * maturePlots.length)];
        this.particles.spawnGoldenSparkles(
          pick.gx + 0.5,
          1.28,
          pick.gz + 0.5,
          2,
          pick.crop === 'wheat' ? 0xffe46b : 0x8ef576
        );
      }
    }
  }

  private runRandomTick(): void {
    // Farmland crop random ticks
    for (let i = 0; i < this.diorama.plots.length; i++) {
      const plot = this.diorama.plots[i];
      if (!plot.crop) continue;
      const spec = CROP_SPECS[plot.crop];
      if (plot.stage >= spec.maxStage) continue;

      // Authentic Minecraft rule: crops require light level >= 9 to grow!
      const light = this.computePlotLightLevel(plot.gx, plot.gz);
      if (light < 9) continue;

      // Moisture & light speed factor (fast enough to watch peacefully in a web toy!)
      const moistureBonus = plot.moisture >= 7 ? 1.35 : 0.65;
      const lightBonus = light >= 13 ? 1.0 : 0.68;
      // Wheat has 8 visual stages; 4-stage crops (carrot/potato/beetroot) take ~2 ticks per stage just like MC!
      const stageChance = (spec.maxStage === 7 ? 0.085 : 0.045) * moistureBonus * lightBonus;

      if (Math.random() < stageChance) {
        this.advanceCrop(i, 1, false, 0, false);
      }
    }

    // Sugar Cane random tick growth (1 -> 2 -> 3 blocks tall, adjacent to water!)
    if (this.diorama.sugarCaneHeight >= 1 && this.diorama.sugarCaneHeight < 3) {
      if (Math.random() < 0.032) {
        this.growSugarCane(false, 0, false);
      }
    }
  }

  private growSugarCane(withSparkles: boolean, popDelay = 0, fromUserGesture = false): boolean {
    if (this.diorama.sugarCaneHeight < 1 || this.diorama.sugarCaneHeight >= 3) return false;
    const nextH = this.diorama.sugarCaneHeight + 1;
    const isMax = nextH >= 3;
    this.diorama.setSugarCaneHeight(nextH);
    this.diorama.triggerSugarCaneWobble();
    this.particles.spawnHappyVillager(1.5, 0.85 + nextH, 0.5, withSparkles ? 10 : 5);
    if (isMax) {
      this.particles.spawnGoldenSparkles(1.5, 0.92 + nextH, 0.5, 5, 0x99e865);
    }
    this.audio.playGrowPop(isMax, popDelay, fromUserGesture);
    return true;
  }

  private advanceCrop(
    plotIndex: number,
    steps: number,
    withSparkles: boolean,
    popDelay = 0,
    fromUserGesture = false
  ): boolean {
    const plot = this.diorama.plots[plotIndex];
    if (!plot.crop) return false;
    const spec = CROP_SPECS[plot.crop];
    if (plot.stage >= spec.maxStage) return false;

    const prev = plot.stage;
    plot.stage = Math.min(spec.maxStage, plot.stage + steps);
    if (plot.stage === prev) return false;

    const isMature = plot.stage >= spec.maxStage;
    plot.animKind = 'grow';
    plot.animTimer = 0.35;
    this.diorama.syncCropVisual(plotIndex);

    // Every plant growth stage emits gentle growth sparkles + a crisp Minecraft `pop` sound!
    const count = withSparkles ? 14 : isMature ? 10 : 5;
    this.particles.spawnHappyVillager(plot.gx + 0.5, 1.15, plot.gz + 0.5, count);
    if (isMature) {
      this.particles.spawnGoldenSparkles(plot.gx + 0.5, 1.25, plot.gz + 0.5, 6, spec.particleColor);
    }
    this.audio.playGrowPop(isMature, popDelay, fromUserGesture);
    return true;
  }

  public handlePrimaryClick(hit: InteractiveHit | null, nowSec: number): void {
    // Clicking empty sky intentionally does nothing so time flows continuously without accidental jumps!
    if (!hit) return;

    switch (hit.kind) {
      case 'farmland':
        if (hit.plotIndex !== undefined) {
          this.interactFarmland(hit.plotIndex);
        }
        break;
      case 'sugarcane':
        this.interactSugarCane();
        break;
      case 'composter':
        this.interactComposter();
        break;
      case 'furnace':
        this.interactFurnace();
        break;
      case 'crafting_table':
        this.interactCraftingTable();
        break;
      case 'lantern':
        this.interactLantern();
        break;
      case 'sunflower':
        this.interactSunflower();
        break;
      case 'water':
        this.interactWater(hit.point.x, hit.point.z, nowSec);
        break;
    }
  }

  /** Optional right-click Minecraft Bone Meal shortcut on growing crops & sugar cane! */
  public handleSecondaryClick(hit: InteractiveHit | null): void {
    if (!hit) return;
    if (hit.kind === 'farmland' && hit.plotIndex !== undefined) {
      const plot = this.diorama.plots[hit.plotIndex];
      if (plot.crop) {
        const spec = CROP_SPECS[plot.crop];
        if (plot.stage < spec.maxStage) {
          const boost = spec.maxStage === 7 ? randInt(2, 3) : randInt(1, 2);
          this.advanceCrop(hit.plotIndex, boost, true, 0.05, true);
          this.audio.playBoneMeal();
        }
      }
    } else if (hit.kind === 'sugarcane' && this.diorama.sugarCaneHeight >= 1 && this.diorama.sugarCaneHeight < 3) {
      this.growSugarCane(true, 0.05, true);
      this.audio.playBoneMeal();
    }
  }

  private interactFarmland(plotIndex: number): void {
    const plot = this.diorama.plots[plotIndex];
    const cx = plot.gx + 0.5;
    const cz = plot.gz + 0.5;

    if (!plot.crop) {
      // Empty farmland -> plant a random vanilla crop at stage 0!
      plot.crop = this.pickRandomCrop();
      plot.stage = 0;
      plot.animKind = 'plant';
      plot.animTimer = 0.35;
      this.diorama.syncCropVisual(plotIndex);
      this.particles.spawnBlockBreak('farmland_moist', cx, 0.96, cz, 14);
      this.particles.spawnHappyVillager(cx, 1.08, cz, 6);
      this.audio.playPlant('soil');
      return;
    }

    // Farmland crops can ONLY be harvested once fully grown!
    const spec = CROP_SPECS[plot.crop];
    const isMature = plot.stage >= spec.maxStage;
    if (!isMature) {
      plot.animKind = 'wobble';
      plot.animTimer = 0.35;
      this.audio.playFoliageRustle();
      return;
    }

    // Harvest mature crop with abundant authentic shards + soil clods + harvest sparkles!
    const texName = `${spec.texturePrefix}${plot.stage}`;

    this.particles.spawnBlockBreak(texName, cx, 1.05, cz, 32);
    this.particles.spawnBlockBreak('farmland_moist', cx, 0.96, cz, 8);
    this.particles.spawnGoldenSparkles(cx, 1.25, cz, 14, spec.particleColor);
    this.audio.playCropBreak(true);

    for (const drop of spec.matureDrops) {
      if (drop.chance !== undefined && Math.random() > drop.chance) continue;
      const qty = randInt(drop.min, drop.max);
      for (let k = 0; k < qty; k++) {
        this.drops.spawnDrop(drop.item, cx, 1.25, cz, 1.15 + k * 0.12);
      }
    }
    // Subtle farm synergy: mature harvests occasionally toss an organic scrap into the Composter!
    if (this.diorama.composterLevel < 8 && Math.random() < 0.35) {
      this.diorama.setComposterLevel(this.diorama.composterLevel + 1);
      this.particles.spawnHappyVillager(3.5, 2.05, 1.5, 8);
    }

    plot.crop = null;
    plot.stage = 0;
    plot.animKind = 'none';
    plot.animTimer = 0;
    this.diorama.syncCropVisual(plotIndex);
  }

  private interactSugarCane(): void {
    const h = this.diorama.sugarCaneHeight;
    if (h === 0) {
      this.diorama.setSugarCaneHeight(1);
      this.diorama.triggerSugarCaneWobble();
      this.particles.spawnBlockBreak('sand', 1.5, 1.02, 0.5, 14);
      this.particles.spawnHappyVillager(1.5, 1.3, 0.5, 7);
      this.audio.playPlant('sand');
      return;
    }

    if (h > 1) {
      const harvested = h - 1;
      for (let level = 1; level < h; level++) {
        this.particles.spawnBlockBreak('sugar_cane', 1.5, 1.2 + level, 0.5, 22);
      }
      this.particles.spawnGoldenSparkles(1.5, 1.8, 0.5, 10, 0x99e865);
      for (let k = 0; k < harvested; k++) {
        this.drops.spawnDrop('sugar_cane', 1.5, 1.8 + k * 0.4, 0.5, 1.1 + k * 0.12);
      }
      this.diorama.setSugarCaneHeight(1);
      this.diorama.triggerSugarCaneWobble();
      this.audio.playCropBreak(true);
    } else {
      this.particles.spawnBlockBreak('sugar_cane', 1.5, 1.35, 0.5, 22);
      this.drops.spawnDrop('sugar_cane', 1.5, 1.45, 0.5, 1.0);
      this.diorama.setSugarCaneHeight(0);
      this.audio.playCropBreak(false);
    }
  }

  private interactComposter(): void {
    if (this.diorama.composterLevel < 8) {
      const next = this.diorama.composterLevel + 1;
      this.diorama.setComposterLevel(next);
      this.particles.spawnBlockBreak('composter_compost', 3.5, 1.85, 1.5, 12);
      this.particles.spawnHappyVillager(3.5, 2.05, 1.5, next === 8 ? 22 : 12);
      this.audio.playComposter(next === 8 ? 'ready' : 'fill');
    } else {
      this.diorama.setComposterLevel(0);
      this.drops.spawnDrop('bone_meal', 3.5, 2.25, 1.5, 1.2);
      this.particles.spawnGoldenSparkles(3.5, 2.15, 1.5, 18, 0xf2ffe6);
      this.audio.playComposter('harvest');

      let popStep = 0;
      this.diorama.plots.forEach((plot, idx) => {
        if (plot.crop) {
          const spec = CROP_SPECS[plot.crop];
          const boost = spec.maxStage === 7 ? randInt(2, 3) : randInt(1, 2);
          if (this.advanceCrop(idx, boost, true, 0.06 + popStep * 0.06, true)) {
            popStep++;
          }
        }
      });
      if (this.diorama.sugarCaneHeight >= 1 && this.diorama.sugarCaneHeight < 3) {
        this.growSugarCane(true, 0.06 + popStep * 0.06, true);
      }
    }
  }

  private interactFurnace(): void {
    const nextLit = !this.diorama.furnaceLit;
    this.diorama.setFurnaceLit(nextLit);
    this.audio.playFurnace(nextLit);
    if (nextLit) {
      this.furnaceBurnRemaining = 32;
      this.particles.spawnFurnaceEmber();
      this.particles.spawnFurnaceEmber();
      this.particles.spawnGoldenSparkles(2.5, 1.35, 1.08, 16, 0xff8833);
    } else {
      this.furnaceBurnRemaining = 0;
      this.particles.spawnFurnaceEmber();
    }
  }

  private interactCraftingTable(): void {
    this.diorama.triggerCraftingBounce();
    this.audio.playWoodKnock();
    const treat = CRAFTABLE_TREATS[this.craftIndex % CRAFTABLE_TREATS.length];
    this.craftIndex++;
    this.drops.spawnDrop(treat, 3.5, 2.22, 2.5, 1.25);
    this.particles.spawnBlockBreak('crafting_table_top', 3.5, 2.05, 2.5, 14);
    this.particles.spawnGoldenSparkles(3.5, 2.15, 2.5, 16, 0xfff0b5);
  }

  private interactLantern(): void {
    const nextOn = !this.diorama.lanternOn;
    this.diorama.setLanternOn(nextOn);
    this.audio.playLantern(nextOn);
    if (nextOn) {
      this.particles.spawnGoldenSparkles(3.5, 3.35, 0.5, 24, 0xffcc66);
      for (let i = 0; i < 6; i++) this.particles.spawnLanternEmber();
    }
  }

  private interactSunflower(): void {
    this.diorama.triggerSunflowerWobble();
    this.audio.playFoliageRustle();
    this.particles.spawnGoldenSparkles(0.42, 2.45, 0.58, 26, 0xffe44d);
  }

  private interactWater(wx: number, wz: number, nowSec: number): void {
    const clampedX = Math.max(1.08, Math.min(2.92, wx));
    const clampedZ = Math.max(1.08, Math.min(1.92, wz));
    this.diorama.addWaterRipple(clampedX, clampedZ, nowSec, 1.0);
    this.particles.spawnWaterSplash(clampedX, 14 / 16, clampedZ, 24);
    this.audio.playSplash();
  }
}
