import * as THREE from 'three';
import { assetUrl, resolveAssetBase } from './assets';

export interface TextureBundle {
  blocks: Map<string, THREE.Texture>;
  items: Map<string, THREE.Texture>;
  particles: Map<string, THREE.Texture>;
  /** Raw ImageData cache for extruded 3D dropped items & pixel break particles */
  itemImageData: Map<string, ImageData>;
  blockImageData: Map<string, ImageData>;
}

const BLOCK_NAMES = [
  'dirt',
  'farmland',
  'farmland_moist',
  'grass_block_top',
  'grass_block_side',
  'grass_block_side_overlay',
  'sand',
  'oak_log',
  'oak_log_top',
  'furnace_top',
  'furnace_side',
  'furnace_front',
  'furnace_front_on',
  'composter_top',
  'composter_side',
  'composter_bottom',
  'composter_compost',
  'composter_ready',
  'crafting_table_top',
  'crafting_table_front',
  'crafting_table_side',
  'lantern',
  'sunflower_bottom',
  'sunflower_top',
  'sunflower_front',
  'sunflower_back',
  'sugar_cane',
  'wheat_stage0',
  'wheat_stage1',
  'wheat_stage2',
  'wheat_stage3',
  'wheat_stage4',
  'wheat_stage5',
  'wheat_stage6',
  'wheat_stage7',
  'carrots_stage0',
  'carrots_stage1',
  'carrots_stage2',
  'carrots_stage3',
  'potatoes_stage0',
  'potatoes_stage1',
  'potatoes_stage2',
  'potatoes_stage3',
  'beetroots_stage0',
  'beetroots_stage1',
  'beetroots_stage2',
  'beetroots_stage3',
  'water_still',
];

const ITEM_NAMES = [
  'wheat',
  'wheat_seeds',
  'carrot',
  'golden_carrot',
  'potato',
  'baked_potato',
  'poisonous_potato',
  'beetroot',
  'beetroot_seeds',
  'sugar_cane',
  'sugar',
  'paper',
  'bread',
  'bone_meal',
  'cake',
  'pumpkin_pie',
];

const PARTICLE_NAMES = [
  'glint',
  'flame',
  'splash_0',
  'splash_1',
  'splash_2',
  'splash_3',
  'generic_0',
  'generic_1',
  'generic_2',
  'generic_3',
  'generic_4',
  'generic_5',
  'generic_6',
  'generic_7',
];

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error(`Failed to load image: ${url} (${String(err)})`));
    img.src = url;
  });
}

function makePixelTexture(source: HTMLImageElement | HTMLCanvasElement): THREE.Texture {
  const tex = new THREE.Texture(source);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function extractImageData(img: HTMLImageElement): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, img.width, img.height);
}

/**
 * Composites grayscale grass_block_top / grass_block_side_overlay / sugar_cane
 * with Plains biome foliage green.
 */
function tintCanvas(
  baseImg: HTMLImageElement,
  tintHex: number,
  overlayImg?: HTMLImageElement
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = baseImg.width;
  canvas.height = baseImg.height;
  const ctx = canvas.getContext('2d')!;
  const rT = ((tintHex >> 16) & 255) / 255;
  const gT = ((tintHex >> 8) & 255) / 255;
  const bT = (tintHex & 255) / 255;

  if (!overlayImg) {
    ctx.drawImage(baseImg, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 0) {
        px[i] = Math.round(px[i] * rT);
        px[i + 1] = Math.round(px[i + 1] * gT);
        px[i + 2] = Math.round(px[i + 2] * bT);
      }
    }
    ctx.putImageData(data, 0, 0);
  } else {
    // Draw dirt+grass base first, then multiply-tinted overlay on top
    ctx.drawImage(baseImg, 0, 0);
    const tmp = document.createElement('canvas');
    tmp.width = overlayImg.width;
    tmp.height = overlayImg.height;
    const tctx = tmp.getContext('2d')!;
    tctx.drawImage(overlayImg, 0, 0);
    const oData = tctx.getImageData(0, 0, tmp.width, tmp.height);
    const px = oData.data;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 0) {
        px[i] = Math.round(px[i] * rT);
        px[i + 1] = Math.round(px[i + 1] * gT);
        px[i + 2] = Math.round(px[i + 2] * bT);
      }
    }
    tctx.putImageData(oData, 0, 0);
    ctx.drawImage(tmp, 0, 0);
  }
  return canvas;
}

/** Slices a single 16x16 frame from vertical animated strip (e.g. lantern.png 16x48) */
function sliceFrame(img: HTMLImageElement, frameIndex: number, frameHeight = 16): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = frameHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, frameIndex * frameHeight, img.width, frameHeight, 0, 0, img.width, frameHeight);
  return canvas;
}

export async function loadVanillaTextures(assetBase?: string): Promise<TextureBundle> {
  const base = resolveAssetBase(assetBase);
  const blocks = new Map<string, THREE.Texture>();
  const items = new Map<string, THREE.Texture>();
  const particles = new Map<string, THREE.Texture>();
  const itemImageData = new Map<string, ImageData>();
  const blockImageData = new Map<string, ImageData>();

  const rawBlocks = new Map<string, HTMLImageElement>();

  await Promise.all([
    ...BLOCK_NAMES.map(async (name) => {
      const img = await loadImage(assetUrl(base, `textures/block/${name}.png`));
      rawBlocks.set(name, img);
      blockImageData.set(name, extractImageData(img));
      blocks.set(name, makePixelTexture(img));
    }),
    ...ITEM_NAMES.map(async (name) => {
      const img = await loadImage(assetUrl(base, `textures/item/${name}.png`));
      itemImageData.set(name, extractImageData(img));
      items.set(name, makePixelTexture(img));
    }),
    ...PARTICLE_NAMES.map(async (name) => {
      const img = await loadImage(assetUrl(base, `textures/particle/${name}.png`));
      particles.set(name, makePixelTexture(img));
    }),
  ]);

  // Biome tinting (Plains / Forest green)
  const grassTint = 0x7cbd4e;
  const sugarCaneTint = 0x91bd59;

  const grassTopImg = rawBlocks.get('grass_block_top')!;
  const grassSideImg = rawBlocks.get('grass_block_side')!;
  const grassOverlayImg = rawBlocks.get('grass_block_side_overlay')!;
  const sugarCaneImg = rawBlocks.get('sugar_cane')!;

  blocks.set('grass_block_top_tinted', makePixelTexture(tintCanvas(grassTopImg, grassTint)));
  blocks.set(
    'grass_block_side_tinted',
    makePixelTexture(tintCanvas(grassSideImg, grassTint, grassOverlayImg))
  );
  blocks.set('sugar_cane_tinted', makePixelTexture(tintCanvas(sugarCaneImg, sugarCaneTint)));

  // Animated 3-frame lantern textures (lantern_0, lantern_1, lantern_2)
  const lanternImg = rawBlocks.get('lantern')!;
  const frameCount = Math.max(1, Math.floor(lanternImg.height / 16));
  for (let i = 0; i < frameCount; i++) {
    blocks.set(`lantern_${i}`, makePixelTexture(sliceFrame(lanternImg, i, 16)));
  }

  return { blocks, items, particles, itemImageData, blockImageData };
}
