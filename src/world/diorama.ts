import * as THREE from 'three';
import type { TextureBundle } from '../textures';
import type { SharedLightingUniforms } from '../shaders/lightingChunk';
import { createBlockMaterial } from '../shaders/blockShader';
import { createFoliageMaterial, type FoliageMaterialPair } from '../shaders/foliageShader';
import { createWaterMaterial } from '../shaders/waterShader';
import {
  VoxelMeshBuilder,
  computeFaceAO,
  buildCropGeometry,
  buildCrossGeometry,
  buildSunflowerHeadGeometry,
  buildLanternGeometry,
  buildComposterGeometries,
  buildSelectionBoxGeometry,
  type FaceDir,
} from './voxelGeometry';
import { CROP_SPECS, type FarmlandPlotState, type InteractiveHit, type InteractiveKind } from '../types';

export interface CropVisualSlot {
  plot: FarmlandPlotState;
  mesh: THREE.Mesh;
  matPair: FoliageMaterialPair;
  hitbox: THREE.Mesh;
}

export interface HitboxMeta {
  kind: InteractiveKind;
  plotIndex?: number;
  gx: number;
  gz: number;
  boxPos: [number, number, number];
  boxSize: [number, number, number];
}

/**
 * Builds and manages the 4x3 floating Minecraft farm diorama:
 *
 *         -Z (Back)
 *   (0,0)        (1,0)       (2,0)        (3,0)
 *  Grass+Sunf   Sand+Cane   Dirt+Furn   Dirt+Logx2+Lantern
 *
 *   (0,1)        (1,1)       (2,1)        (3,1)
 *  Farm+Carrot   Water       Water       Dirt+Composter
 *
 *   (0,2)        (1,2)       (2,2)        (3,2)
 *  Farm+Sprout  Farm+Wheat  Farm+Wheat7  Dirt+CraftingTable
 *         +Z (Front)
 */
export class FarmDiorama {
  public readonly root = new THREE.Group();
  public readonly occluderMeshes: THREE.Mesh[] = [];
  public readonly shadowCasters: Array<{ mesh: THREE.Mesh; depthMat?: THREE.ShaderMaterial }> = [];
  public readonly hitboxes: THREE.Mesh[] = [];

  public readonly plots: FarmlandPlotState[] = [];
  public readonly cropSlots: CropVisualSlot[] = [];

  public readonly waterMaterial: THREE.ShaderMaterial;
  private rippleIndex = 0;

  // Dynamic interactive props
  public sugarCaneHeight = 1; // 0..3
  private sugarCaneMeshes: THREE.Mesh[] = [];
  private sugarCaneMatPairs: FoliageMaterialPair[] = [];
  private sugarCaneHitbox!: THREE.Mesh;
  private sugarCaneWobble = 0;

  public composterLevel = 0; // 0..8
  private composterFillMesh!: THREE.Mesh;
  private composterFillMat!: THREE.ShaderMaterial;
  private composterGroup = new THREE.Group();
  private composterBounce = 0;

  public furnaceLit = false;
  private furnaceFrontMat!: THREE.ShaderMaterial;

  public lanternOn = true;
  private lanternMat!: THREE.ShaderMaterial;
  private lanternFrameTimer = 0;
  private lanternFrame = 0;
  private lanternGroup = new THREE.Group();
  private lanternBounce = 0;

  private craftingTableGroup = new THREE.Group();
  private craftingBounce = 0;

  private sunflowerMatPairs: FoliageMaterialPair[] = [];
  private sunflowerWobble = 0;

  // Subtle vanilla Minecraft hover wireframe outline
  private selectionWireframe: THREE.LineSegments;
  private selectionMat: THREE.LineBasicMaterial;
  private selectionTargetOpacity = 0;
  private currentHoverKey = '';

  private readonly textures: TextureBundle;
  private readonly shared: SharedLightingUniforms;
  private readonly cropGeo: THREE.BufferGeometry;

  constructor(textures: TextureBundle, shared: SharedLightingUniforms) {
    this.textures = textures;
    this.shared = shared;
    this.cropGeo = buildCropGeometry();
    this.waterMaterial = createWaterMaterial(
      shared,
      textures.blocks.get('dirt')!,
      textures.blocks.get('sand')!
    );

    // Build static solid voxel foundation & props with automatic Minecraft smooth-lighting AO
    this.buildStaticVoxels();
    this.buildComposter();
    this.buildCraftingTable();
    this.buildLantern();
    this.buildWater();
    this.buildSunflower();
    this.buildSugarCane();
    this.buildInitialFarmlandCrops();

    // Subtle Minecraft-style hover selection box (invisible when cursor is away!)
    this.selectionMat = new THREE.LineBasicMaterial({
      color: 0x101014,
      transparent: true,
      opacity: 0,
      depthTest: true,
      depthWrite: false,
    });
    this.selectionWireframe = new THREE.LineSegments(
      buildSelectionBoxGeometry(1, 1, 1),
      this.selectionMat
    );
    this.selectionWireframe.visible = false;
    this.selectionWireframe.renderOrder = 25;
    this.root.add(this.selectionWireframe);
  }

  private registerSolid(mesh: THREE.Mesh): void {
    this.shadowCasters.push({ mesh });
    this.occluderMeshes.push(mesh);
  }

  private registerHitbox(meta: HitboxMeta): THREE.Mesh {
    const [w, h, d] = meta.boxSize;
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(meta.boxPos[0] + w * 0.5, meta.boxPos[1] + h * 0.5, meta.boxPos[2] + d * 0.5);
    mesh.userData.hitMeta = meta;
    this.root.add(mesh);
    this.hitboxes.push(mesh);
    return mesh;
  }

  /** Builds the 4x3 base island, Oak Log pillar (2 blocks tall), and Furnace with baked smooth AO */
  private buildStaticVoxels(): void {
    // Define exact solid occupancy grid for authentic vertex Ambient Occlusion
    const solidSet = new Set<string>();
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const setSolid = (x: number, y: number, z: number) => solidSet.add(key(x, y, z));
    const isSolid = (x: number, y: number, z: number) => solidSet.has(key(x, y, z));

    // Layer y = 0: all 12 cells except Water at (1,1) and (2,1)
    for (let x = 0; x < 4; x++) {
      for (let z = 0; z < 3; z++) {
        if ((x === 1 || x === 2) && z === 1) continue; // water basin
        setSolid(x, 0, z);
      }
    }
    // Layer y = 1: Furnace (2,0), Oak Log (3,0), Composter (3,1), Crafting Table (3,2)
    setSolid(2, 1, 0);
    setSolid(3, 1, 0);
    setSolid(3, 1, 1);
    setSolid(3, 1, 2);
    // Layer y = 2: Oak Log upper block (3,0)
    setSolid(3, 2, 0);

    // Group faces by material key so we keep draw calls ultra-low & super fast!
    const builders = new Map<string, VoxelMeshBuilder>();
    const getB = (name: string) => {
      let b = builders.get(name);
      if (!b) {
        b = new VoxelMeshBuilder();
        builders.set(name, b);
      }
      return b;
    };

    // Keep track of which blocks are strictly static for face culling (exclude bouncing Composter & Crafting Table
    // so their subtle click squash-and-stretch never reveals a culled interior face on the Oak Log behind them!)
    const staticCullSet = new Set<string>();
    for (let x = 0; x < 4; x++) {
      for (let z = 0; z < 3; z++) {
        if ((x === 1 || x === 2) && z === 1) continue;
        staticCullSet.add(key(x, 0, z));
      }
    }
    staticCullSet.add(key(2, 1, 0)); // Furnace
    staticCullSet.add(key(3, 1, 0)); // Oak Log bottom
    staticCullSet.add(key(3, 2, 0)); // Oak Log top
    const isStaticCulled = (x: number, y: number, z: number) => staticCullSet.has(key(x, y, z));

    const addFullBlock = (
      x: number,
      y: number,
      z: number,
      faces: Partial<Record<FaceDir, string>>,
      height = 1.0,
      sideUvTopPx = 0
    ) => {
      const dirs: Array<{ d: FaceDir; nx: number; ny: number; nz: number }> = [
        { d: 'px', nx: 1, ny: 0, nz: 0 },
        { d: 'nx', nx: -1, ny: 0, nz: 0 },
        { d: 'py', nx: 0, ny: 1, nz: 0 },
        { d: 'ny', nx: 0, ny: -1, nz: 0 },
        { d: 'pz', nx: 0, ny: 0, nz: 1 },
        { d: 'nz', nx: 0, ny: 0, nz: -1 },
      ];

      for (const { d, nx, ny, nz } of dirs) {
        const texName = faces[d];
        if (!texName) continue;
        // Cull interior faces only against strictly static full-height neighbors
        const neighborIsStatic = isStaticCulled(x + nx, y + ny, z + nz);
        const neighborIsFarmland =
          y + ny === 0 &&
          ((x + nx === 0 && (z + nz === 1 || z + nz === 2)) ||
            (z + nz === 2 && (x + nx === 1 || x + nx === 2)));

        if (neighborIsStatic && d !== 'py' && !(height === 1.0 && neighborIsFarmland)) {
          continue;
        }
        if (neighborIsStatic && d === 'py' && height === 1.0) {
          continue;
        }

        const ao = computeFaceAO(isSolid, x, y, z, d);
        const uvPx: [number, number, number, number] =
          d === 'py' || d === 'ny' ? [0, 0, 16, 16] : [0, sideUvTopPx, 16, 16];
        getB(texName).addBoxFace(d, x, y, z, x + 1, y + height, z + 1, uvPx, ao);
      }
    };

    // --- Layer y = 0 ---
    // (0,0): Grass Block (supports Sunflower)
    addFullBlock(0, 0, 0, {
      py: 'grass_block_top_tinted',
      ny: 'dirt',
      px: 'grass_block_side_tinted',
      nx: 'grass_block_side_tinted',
      pz: 'grass_block_side_tinted',
      nz: 'grass_block_side_tinted',
    });

    // (1,0): Sand (supports Sugar Cane)
    addFullBlock(1, 0, 0, {
      py: 'sand',
      ny: 'sand',
      px: 'sand',
      nx: 'sand',
      pz: 'sand',
      nz: 'sand',
    });

    // Dirt foundation blocks under Furnace (2,0), Oak Log (3,0), Composter (3,1), Crafting Table (3,2)
    for (const [x, z] of [
      [2, 0],
      [3, 0],
      [3, 1],
      [3, 2],
    ]) {
      addFullBlock(x, 0, z, {
        py: 'dirt',
        ny: 'dirt',
        px: 'dirt',
        nx: 'dirt',
        pz: 'dirt',
        nz: 'dirt',
      });
    }

    // 4 Moist Farmland plots (15/16 tall!): (0,1), (0,2), (1,2), (2,2)
    for (const [x, z] of [
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ]) {
      addFullBlock(
        x,
        0,
        z,
        {
          py: 'farmland_moist',
          ny: 'dirt',
          px: 'dirt',
          nx: 'dirt',
          pz: 'dirt',
          nz: 'dirt',
        },
        15 / 16,
        1
      );
    }

    // Underwater basin floor at (1,1) and (2,1) so water refracts a real wet dirt bed!
    for (const x of [1, 2]) {
      getB('dirt').addBoxFace('py', x, 0, 1, x + 1, 0.08, 2, [0, 0, 16, 16], [0.55, 0.55, 0.55, 0.55]);
      getB('dirt').addBoxFace('ny', x, 0, 1, x + 1, 0.08, 2, [0, 0, 16, 16]);
    }

    // --- Layer y = 1 & y = 2: Oak Log Pillar at (3, 0) ---
    for (const y of [1, 2]) {
      addFullBlock(3, y, 0, {
        py: 'oak_log_top',
        ny: 'oak_log_top',
        px: 'oak_log',
        nx: 'oak_log',
        pz: 'oak_log',
        nz: 'oak_log',
      });
    }

    // --- Layer y = 1: Furnace at (2, 0) (body sides/top static; front face swappable!) ---
    addFullBlock(2, 1, 0, {
      py: 'furnace_top',
      ny: 'furnace_top',
      px: 'furnace_side',
      nx: 'furnace_side',
      nz: 'furnace_side',
    });

    // Build all batched static meshes with per-material earthy/stone/wood roughness!
    for (const [texName, builder] of builders.entries()) {
      const tex = this.textures.blocks.get(texName);
      if (!tex) continue;
      const isFarmlandTop = texName === 'farmland_moist';
      const isDirtOrSand =
        texName === 'dirt' ||
        texName === 'sand' ||
        texName === 'grass_block_top_tinted' ||
        texName === 'grass_block_side_tinted';
      const isStone = texName.startsWith('furnace_');

      const mat = createBlockMaterial({
        map: tex,
        shared: this.shared,
        // Pure matte flat-normal soil/dirt/sand/grass (ZERO bump artifacts, ZERO side glare!)
        specStrength: isStone ? 0.10 : 0.0,
        roughness: isFarmlandTop ? 0.96 : isDirtOrSand ? 0.92 : isStone ? 0.76 : 0.84,
        bumpStrength: isFarmlandTop || isDirtOrSand ? 0.0 : isStone ? 0.14 : 0.12,
        soilMode: isFarmlandTop,
      });
      const mesh = new THREE.Mesh(builder.build(), mat);
      this.root.add(mesh);
      this.registerSolid(mesh);
    }

    // Furnace interactive front face (+Z facing water) with dynamic unlit / lit fire glow!
    const furnaceFrontB = new VoxelMeshBuilder();
    const frontAo = computeFaceAO(isSolid, 2, 1, 0, 'pz');
    furnaceFrontB.addBoxFace('pz', 2, 1, 0, 3, 2, 1, [0, 0, 16, 16], frontAo);
    this.furnaceFrontMat = createBlockMaterial({
      map: this.textures.blocks.get('furnace_front')!,
      shared: this.shared,
      specStrength: 0.10,
      roughness: 0.76,
      bumpStrength: 0.14,
      emissiveMode: 2,
      emissiveStrength: 0.0,
    });
    const furnaceFrontMesh = new THREE.Mesh(furnaceFrontB.build(), this.furnaceFrontMat);
    this.root.add(furnaceFrontMesh);
    this.registerSolid(furnaceFrontMesh);

    this.registerHitbox({
      kind: 'furnace',
      gx: 2,
      gz: 0,
      boxPos: [2, 1, 0],
      boxSize: [1, 1, 1],
    });
  }

  /** Builds hollow Composter at (3, 1, y=1) with animated organic fill level 0..8 */
  private buildComposter(): void {
    this.composterGroup.position.set(3.5, 1.0, 1.5);
    const inner = new THREE.Group();
    inner.position.set(-0.5, 0, -0.5);
    this.composterGroup.add(inner);

    const geos = buildComposterGeometries();
    const sideMat = createBlockMaterial({
      map: this.textures.blocks.get('composter_side')!,
      shared: this.shared,
      bumpStrength: 0.10,
    });
    const topMat = createBlockMaterial({
      map: this.textures.blocks.get('composter_top')!,
      shared: this.shared,
      bumpStrength: 0.08,
    });
    const botMat = createBlockMaterial({
      map: this.textures.blocks.get('composter_bottom')!,
      shared: this.shared,
      bumpStrength: 0.08,
    });

    for (const [geo, mat] of [
      [geos.side, sideMat],
      [geos.top, topMat],
      [geos.bottom, botMat],
    ] as const) {
      const m = new THREE.Mesh(geo, mat);
      inner.add(m);
      this.registerSolid(m);
    }

    // Dynamic inner compost plane (levels 1..8)
    const fillB = new VoxelMeshBuilder();
    const s = 1 / 16;
    fillB.addBoxFace('py', 2 * s, 0, 2 * s, 14 * s, 0, 14 * s, [2, 2, 14, 14], [0.75, 0.75, 0.75, 0.75]);
    this.composterFillMat = createBlockMaterial({
      map: this.textures.blocks.get('composter_compost')!,
      shared: this.shared,
      specStrength: 0.0,
      roughness: 0.96,
      bumpStrength: 0.0,
      soilMode: true,
    });
    this.composterFillMesh = new THREE.Mesh(fillB.build(), this.composterFillMat);
    this.composterFillMesh.visible = false;
    inner.add(this.composterFillMesh);

    this.root.add(this.composterGroup);

    this.registerHitbox({
      kind: 'composter',
      gx: 3,
      gz: 1,
      boxPos: [3, 1, 1],
      boxSize: [1, 1, 1],
    });
  }

  /** Builds Crafting Table at (3, 2, y=1) with exact vanilla crafting_table.json face layout */
  private buildCraftingTable(): void {
    this.craftingTableGroup.position.set(3.5, 1.0, 2.5);
    const inner = new THREE.Group();
    inner.position.set(-0.5, 0, -0.5);
    this.craftingTableGroup.add(inner);

    const topB = new VoxelMeshBuilder();
    topB.addBoxFace('py', 0, 0, 0, 1, 1, 1, [0, 0, 16, 16], [1, 1, 1, 0.85]);

    const frontB = new VoxelMeshBuilder();
    // west (-X facing golden wheat) & north (-Z) -> crafting_table_front
    frontB.addBoxFace('nx', 0, 0, 0, 1, 1, 1, [0, 0, 16, 16], [0.72, 0.82, 1.0, 0.85]);
    frontB.addBoxFace('nz', 0, 0, 0, 1, 1, 1, [0, 0, 16, 16]);

    const sideB = new VoxelMeshBuilder();
    // south (+Z facing front-right) & east (+X) -> crafting_table_side
    sideB.addBoxFace('pz', 0, 0, 0, 1, 1, 1, [0, 0, 16, 16], [0.85, 0.85, 1.0, 1.0]);
    sideB.addBoxFace('px', 0, 0, 0, 1, 1, 1, [0, 0, 16, 16], [0.85, 0.85, 1.0, 1.0]);

    const pairs: Array<[THREE.BufferGeometry, string]> = [
      [topB.build(), 'crafting_table_top'],
      [frontB.build(), 'crafting_table_front'],
      [sideB.build(), 'crafting_table_side'],
    ];

    for (const [geo, name] of pairs) {
      const mat = createBlockMaterial({
        map: this.textures.blocks.get(name)!,
        shared: this.shared,
        bumpStrength: 0.10,
      });
      const m = new THREE.Mesh(geo, mat);
      inner.add(m);
      this.registerSolid(m);
    }

    this.root.add(this.craftingTableGroup);

    this.registerHitbox({
      kind: 'crafting_table',
      gx: 3,
      gz: 2,
      boxPos: [3, 1, 2],
      boxSize: [1, 1, 1],
    });
  }

  /** Builds standing Lantern on top of Oak Log at (3, 0, y=3) */
  private buildLantern(): void {
    this.lanternGroup.position.set(3.5, 3.0, 0.5);
    const geo = buildLanternGeometry();
    geo.translate(-0.5, 0, -0.5);

    this.lanternMat = createBlockMaterial({
      map: this.textures.blocks.get('lantern_0')!,
      shared: this.shared,
      alphaTest: 0.45,
      specStrength: 0.28,
      roughness: 0.48,
      bumpStrength: 0.25,
      emissiveMode: 1,
      emissiveStrength: 1.0,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, this.lanternMat);
    this.lanternGroup.add(mesh);
    this.root.add(this.lanternGroup);
    this.registerSolid(mesh);

    this.registerHitbox({
      kind: 'lantern',
      gx: 3,
      gz: 0,
      boxPos: [3 + 4 / 16, 3, 4 / 16],
      boxSize: [8 / 16, 12 / 16, 8 / 16],
    });
  }

  /** Builds subdivided 2x1 animated reflective & ray-refracted Water trough at (1,1) and (2,1), height 14/16 */
  private buildWater(): void {
    const geo = new THREE.PlaneGeometry(2.0, 1.0, 36, 18);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this.waterMaterial);
    mesh.position.set(2.0, 14 / 16, 1.5);
    mesh.renderOrder = 10;
    this.root.add(mesh);

    this.registerHitbox({
      kind: 'water',
      gx: 1,
      gz: 1,
      boxPos: [1, 0, 1],
      boxSize: [2, 14 / 16, 1],
    });
  }

  /** Builds exact 2-block tall vanilla Sunflower at (0, 0, y=1..3) with subtle vanilla XZ plant offset */
  private buildSunflower(): void {
    const group = new THREE.Group();
    group.position.set(-0.08, 1, 0.04);

    // Bottom stem (y = 0..1)
    const botPair = createFoliageMaterial({
      map: this.textures.blocks.get('sunflower_bottom')!,
      shared: this.shared,
      translucency: 0.72,
    });
    const botMesh = new THREE.Mesh(buildCrossGeometry(0, 16, [0, 0, 16, 16], 0.0, 0.55, 0.68, 0.95), botPair.main);
    group.add(botMesh);
    this.shadowCasters.push({ mesh: botMesh, depthMat: botPair.depth });
    this.sunflowerMatPairs.push(botPair);

    // Upper stem (full [0,0,16,16] so upper leaves behind the flower head are never clipped!)
    const topPair = createFoliageMaterial({
      map: this.textures.blocks.get('sunflower_top')!,
      shared: this.shared,
      translucency: 0.72,
    });
    const topMesh = new THREE.Mesh(buildCrossGeometry(16, 32, [0, 0, 16, 16], 0.55, 1.15, 0.95, 1.0), topPair.main);
    group.add(topMesh);
    this.shadowCasters.push({ mesh: topMesh, depthMat: topPair.depth });
    this.sunflowerMatPairs.push(topPair);

    // Radiant golden Sunflower front disk (single-sided FrontSide so back plane can NEVER poke through!)
    const frontPair = createFoliageMaterial({
      map: this.textures.blocks.get('sunflower_front')!,
      shared: this.shared,
      translucency: 0.95,
      glowBoost: 0.52,
      side: THREE.FrontSide,
    });
    const frontMesh = new THREE.Mesh(buildSunflowerHeadGeometry(true), frontPair.main);
    group.add(frontMesh);
    this.shadowCasters.push({ mesh: frontMesh, depthMat: frontPair.depth });
    this.sunflowerMatPairs.push(frontPair);

    // Back green petals (single-sided FrontSide on exact matching plane & diagonal)
    const backPair = createFoliageMaterial({
      map: this.textures.blocks.get('sunflower_back')!,
      shared: this.shared,
      translucency: 0.78,
      side: THREE.FrontSide,
    });
    const backMesh = new THREE.Mesh(buildSunflowerHeadGeometry(false), backPair.main);
    group.add(backMesh);
    this.sunflowerMatPairs.push(backPair);

    this.root.add(group);

    this.registerHitbox({
      kind: 'sunflower',
      gx: 0,
      gz: 0,
      boxPos: [0.1, 1.0, 0.1],
      boxSize: [0.8, 1.95, 0.8],
    });
  }

  /** Builds growable Sugar Cane (height 0..3) on Sand at (1, 0) */
  private buildSugarCane(): void {
    const tex = this.textures.blocks.get('sugar_cane_tinted')!;
    for (let h = 0; h < 3; h++) {
      const swayBot = h * 0.45;
      const swayTop = (h + 1) * 0.48;
      const geo = buildCrossGeometry(0, 16, [0, 0, 16, 16], swayBot, swayTop, h === 0 ? 0.72 : 0.95, 1.0);
      const pair = createFoliageMaterial({
        map: tex,
        shared: this.shared,
        translucency: 0.78,
      });
      const mesh = new THREE.Mesh(geo, pair.main);
      mesh.position.set(1, 1 + h, 0);
      mesh.visible = h < this.sugarCaneHeight;
      this.root.add(mesh);
      this.shadowCasters.push({ mesh, depthMat: pair.depth });
      this.sugarCaneMeshes.push(mesh);
      this.sugarCaneMatPairs.push(pair);
    }

    this.sugarCaneHitbox = this.registerHitbox({
      kind: 'sugarcane',
      gx: 1,
      gz: 0,
      boxPos: [1, 1, 0],
      boxSize: [1, 1, 1],
    });
    this.syncSugarCaneHitbox();
  }

  public setSugarCaneHeight(height: number): void {
    this.sugarCaneHeight = Math.max(0, Math.min(3, height));
    for (let i = 0; i < 3; i++) {
      this.sugarCaneMeshes[i].visible = i < this.sugarCaneHeight;
    }
    this.syncSugarCaneHitbox();
  }

  private syncSugarCaneHitbox(): void {
    const h = Math.max(1, this.sugarCaneHeight);
    const meta = this.sugarCaneHitbox.userData.hitMeta as HitboxMeta;
    if (this.sugarCaneHeight === 0) {
      // Allow clicking Sand block top to replant sugar cane
      meta.boxPos = [1, 0, 0];
      meta.boxSize = [1, 1, 1];
      this.sugarCaneHitbox.scale.set(1, 1, 1);
      this.sugarCaneHitbox.position.set(1.5, 0.5, 0.5);
    } else {
      meta.boxPos = [1, 1, 0];
      meta.boxSize = [1, h, 1];
      this.sugarCaneHitbox.scale.set(1, h, 1);
      this.sugarCaneHitbox.position.set(1.5, 1 + h * 0.5, 0.5);
    }
  }

  public triggerSugarCaneWobble(): void {
    this.sugarCaneWobble = 1.0;
  }

  /** Initializes the 4 farmland plots with varied initial growth stages */
  private buildInitialFarmlandCrops(): void {
    const initialPlots: Array<{ gx: number; gz: number; crop: FarmlandPlotState['crop']; stage: number }> = [
      { gx: 0, gz: 1, crop: 'carrots', stage: 3 },
      { gx: 0, gz: 2, crop: 'wheat', stage: 0 },
      { gx: 1, gz: 2, crop: 'wheat', stage: 4 },
      { gx: 2, gz: 2, crop: 'wheat', stage: 7 },
    ];

    initialPlots.forEach((init, index) => {
      const plot: FarmlandPlotState = {
        id: `plot_${init.gx}_${init.gz}`,
        gx: init.gx,
        gz: init.gz,
        crop: init.crop,
        stage: init.stage,
        moisture: 7,
        animTimer: 0,
        animKind: 'none',
      };
      this.plots.push(plot);

      const tex = this.getCropTexture(plot);
      const pair = createFoliageMaterial({
        map: tex,
        shared: this.shared,
        translucency: 0.78,
      });

      const mesh = new THREE.Mesh(this.cropGeo, pair.main);
      mesh.position.set(init.gx, 1.0, init.gz);
      mesh.visible = plot.crop !== null;
      this.root.add(mesh);
      this.shadowCasters.push({ mesh, depthMat: pair.depth });

      // Farmland + crop hitbox covers the farmland block + crop height above it
      const hitbox = this.registerHitbox({
        kind: 'farmland',
        plotIndex: index,
        gx: init.gx,
        gz: init.gz,
        boxPos: [init.gx, 0, init.gz],
        boxSize: [1, 1.55, 1],
      });

      this.cropSlots.push({ plot, mesh, matPair: pair, hitbox });
      this.syncCropVisual(index);
    });
  }

  private getCropTexture(plot: FarmlandPlotState): THREE.Texture {
    if (!plot.crop) {
      return this.textures.blocks.get('wheat_stage0')!;
    }
    const spec = CROP_SPECS[plot.crop];
    const stage = Math.max(0, Math.min(spec.maxStage, plot.stage));
    return this.textures.blocks.get(`${spec.texturePrefix}${stage}`)!;
  }

  public syncCropVisual(plotIndex: number): void {
    const slot = this.cropSlots[plotIndex];
    const { plot, mesh, matPair, hitbox } = slot;
    const meta = hitbox.userData.hitMeta as HitboxMeta;

    if (!plot.crop) {
      mesh.visible = false;
      meta.boxPos = [plot.gx, 0, plot.gz];
      meta.boxSize = [1, 15 / 16, 1];
      hitbox.scale.set(1, (15 / 16) / 1.55, 1);
      hitbox.position.set(plot.gx + 0.5, (15 / 16) * 0.5, plot.gz + 0.5);
    } else {
      mesh.visible = true;
      const tex = this.getCropTexture(plot);
      matPair.main.uniforms.uMap.value = tex;
      matPair.depth.uniforms.uMap.value = tex;

      const spec = CROP_SPECS[plot.crop];
      const frac = plot.stage / Math.max(1, spec.maxStage);
      const cropH = 0.14 + frac * 0.52;
      meta.boxPos = [plot.gx, 15 / 16, plot.gz];
      meta.boxSize = [1, cropH, 1];
      hitbox.scale.set(1, (15 / 16 + cropH) / 1.55, 1);
      hitbox.position.set(plot.gx + 0.5, (15 / 16 + cropH) * 0.5, plot.gz + 0.5);
    }
  }

  public setComposterLevel(level: number): void {
    this.composterLevel = Math.max(0, Math.min(8, level));
    this.composterBounce = 1.0;
    if (this.composterLevel === 0) {
      this.composterFillMesh.visible = false;
      return;
    }
    this.composterFillMesh.visible = true;
    // Exact vanilla composter heights: levels 1..7 -> 3,5,7,9,11,13,15 px; level 8 -> 15 px ready!
    const px = this.composterLevel >= 7 ? 15 : 1 + this.composterLevel * 2;
    this.composterFillMesh.position.y = px / 16;
    const texName = this.composterLevel >= 8 ? 'composter_ready' : 'composter_compost';
    this.composterFillMat.uniforms.uMap.value = this.textures.blocks.get(texName)!;
  }

  public setFurnaceLit(lit: boolean): void {
    this.furnaceLit = lit;
    this.furnaceFrontMat.uniforms.uMap.value = this.textures.blocks.get(
      lit ? 'furnace_front_on' : 'furnace_front'
    )!;
    this.furnaceFrontMat.uniforms.uEmissiveStrength.value = lit ? 1.05 : 0.0;
  }

  public setLanternOn(on: boolean): void {
    this.lanternOn = on;
    this.lanternBounce = 1.0;
    this.lanternMat.uniforms.uEmissiveStrength.value = on ? 1.0 : 0.0;
  }

  public triggerCraftingBounce(): void {
    this.craftingBounce = 1.0;
  }

  public triggerSunflowerWobble(): void {
    this.sunflowerWobble = 1.0;
  }

  public addWaterRipple(wx: number, wz: number, nowSec: number, strength = 1.0): void {
    const arr = this.waterMaterial.uniforms.uRipples.value as THREE.Vector4[];
    arr[this.rippleIndex].set(wx, wz, nowSec, strength);
    this.rippleIndex = (this.rippleIndex + 1) % arr.length;
  }

  /** Updates the subtle Minecraft wireframe selection outline on hover */
  public setHoveredHit(hit: InteractiveHit | null): void {
    if (!hit) {
      this.selectionTargetOpacity = 0;
      this.currentHoverKey = '';
      return;
    }
    // Find corresponding hitbox metadata for exact block outline
    let meta: HitboxMeta | null = null;
    for (const hb of this.hitboxes) {
      const m = hb.userData.hitMeta as HitboxMeta;
      if (m.kind === hit.kind && m.plotIndex === hit.plotIndex) {
        meta = m;
        break;
      }
    }
    if (!meta) {
      this.selectionTargetOpacity = 0;
      return;
    }
    const k = `${meta.kind}_${meta.plotIndex ?? -1}_${meta.boxPos.join(',')}_${meta.boxSize.join(',')}`;
    if (k !== this.currentHoverKey) {
      this.currentHoverKey = k;
      this.selectionWireframe.geometry.dispose();
      this.selectionWireframe.geometry = buildSelectionBoxGeometry(
        meta.boxSize[0],
        meta.boxSize[1],
        meta.boxSize[2]
      );
      this.selectionWireframe.position.set(meta.boxPos[0], meta.boxPos[1], meta.boxPos[2]);
    }
    this.selectionTargetOpacity = 0.28;
  }

  /** Per-frame animation update: animated lantern frames, crop pop/wobble, tactile prop bounces */
  public update(dt: number): void {
    // 1) Vanilla 3-frame animated lantern texture (frametime = 8 ticks = 0.4s)
    if (this.lanternOn) {
      this.lanternFrameTimer += dt;
      if (this.lanternFrameTimer >= 0.4) {
        this.lanternFrameTimer -= 0.4;
        this.lanternFrame = (this.lanternFrame + 1) % 3;
        const tex = this.textures.blocks.get(`lantern_${this.lanternFrame}`);
        if (tex) this.lanternMat.uniforms.uMap.value = tex;
      }
    }

    // 2) Farmland crop animations (plant spring-in, grow pop, harvest/bone-meal wobble)
    for (const slot of this.cropSlots) {
      const { plot, matPair } = slot;
      if (plot.animTimer > 0) {
        plot.animTimer = Math.max(0, plot.animTimer - dt);
        const p = 1 - plot.animTimer / 0.35;
        if (plot.animKind === 'plant') {
          const s = 0.3 + 0.7 * (1 - Math.pow(1 - p, 3)) + Math.sin(p * Math.PI) * 0.14;
          matPair.main.uniforms.uGrowScale.value = s;
          matPair.depth.uniforms.uGrowScale.value = s;
          matPair.main.uniforms.uWobble.value = (1 - p) * 0.45;
          matPair.depth.uniforms.uWobble.value = (1 - p) * 0.45;
        } else if (plot.animKind === 'grow') {
          const s = 1.0 + Math.sin(p * Math.PI) * 0.16;
          matPair.main.uniforms.uGrowScale.value = s;
          matPair.depth.uniforms.uGrowScale.value = s;
          matPair.main.uniforms.uWobble.value = (1 - p) * 0.55;
          matPair.depth.uniforms.uWobble.value = (1 - p) * 0.55;
        } else {
          matPair.main.uniforms.uGrowScale.value = 1.0;
          matPair.depth.uniforms.uGrowScale.value = 1.0;
          matPair.main.uniforms.uWobble.value = (1 - p) * 0.8;
          matPair.depth.uniforms.uWobble.value = (1 - p) * 0.8;
        }
      } else {
        matPair.main.uniforms.uGrowScale.value = 1.0;
        matPair.depth.uniforms.uGrowScale.value = 1.0;
        matPair.main.uniforms.uWobble.value = 0.0;
        matPair.depth.uniforms.uWobble.value = 0.0;
      }
    }

    // 3) Sunflower & Sugar Cane click wobbles
    if (this.sunflowerWobble > 0) {
      this.sunflowerWobble = Math.max(0, this.sunflowerWobble - dt * 1.9);
      for (const p of this.sunflowerMatPairs) {
        p.main.uniforms.uWobble.value = this.sunflowerWobble;
        p.depth.uniforms.uWobble.value = this.sunflowerWobble;
      }
    }
    if (this.sugarCaneWobble > 0) {
      this.sugarCaneWobble = Math.max(0, this.sugarCaneWobble - dt * 2.1);
      for (const p of this.sugarCaneMatPairs) {
        p.main.uniforms.uWobble.value = this.sugarCaneWobble;
        p.depth.uniforms.uWobble.value = this.sugarCaneWobble;
      }
    }

    // 4) Tactile micro-squash-and-stretch on Composter / Crafting Table / Lantern when clicked
    const applyBounce = (obj: THREE.Object3D, val: number) => {
      if (val > 0.001) {
        const s = Math.sin(val * Math.PI) * 0.065;
        obj.scale.set(1 + s * 0.5, 1 - s, 1 + s * 0.5);
      } else {
        obj.scale.set(1, 1, 1);
      }
    };
    this.composterBounce = Math.max(0, this.composterBounce - dt * 4.5);
    this.craftingBounce = Math.max(0, this.craftingBounce - dt * 4.5);
    this.lanternBounce = Math.max(0, this.lanternBounce - dt * 4.5);

    applyBounce(this.composterGroup, this.composterBounce);
    applyBounce(this.craftingTableGroup, this.craftingBounce);
    applyBounce(this.lanternGroup, this.lanternBounce);

    // 5) Smooth hover outline fade
    const cur = this.selectionMat.opacity;
    const next = cur + (this.selectionTargetOpacity - cur) * Math.min(1, dt * 16);
    this.selectionMat.opacity = next;
    this.selectionWireframe.visible = next > 0.01;
  }
}
