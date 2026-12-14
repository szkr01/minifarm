import * as THREE from 'three';
import type { TextureBundle } from '../textures';
import type { SharedLightingUniforms } from '../shaders/lightingChunk';
import type { FarmParticles } from './particles';
import type { FarmAudio } from '../audio';

const ITEM_VERT = /* glsl */ `
attribute vec3 color;
varying vec3 vColor;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vColor = color;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ITEM_FRAG = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform vec3 uLightDir;
uniform vec3 uDirColor;
uniform float uDirIntensity;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
uniform float uAmbientIntensity;
uniform vec3 uLanternPos;
uniform vec3 uLanternColor;
uniform float uLanternIntensity;
uniform vec3 uFurnacePos;
uniform vec3 uFurnaceColor;
uniform float uFurnaceIntensity;

void main() {
  vec3 N = normalize(vWorldNormal);
  float ndl = clamp((dot(N, uLightDir) + 0.35) / 1.35, 0.0, 1.0);
  vec3 direct = uDirColor * uDirIntensity * ndl * 0.72;

  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(uGroundAmbient, uSkyAmbient, hemi) * uAmbientIntensity * 1.15;

  float dL = length(uLanternPos - vWorldPos);
  vec3 pt = uLanternColor * uLanternIntensity / (1.0 + 0.42 * dL + 0.24 * dL * dL) * 0.65;
  float dF = length(uFurnacePos - vWorldPos);
  pt += uFurnaceColor * uFurnaceIntensity / (1.0 + 0.50 * dF + 0.30 * dF * dF) * 0.55;

  vec3 col = vColor * (ambient + direct + pt);
  gl_FragColor = vec4(col, 1.0);
}
`;

interface DroppedItem {
  mesh: THREE.Mesh;
  baseY: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  groundedAge: number;
  age: number;
  collectAt: number;
  collecting: boolean;
  collectProgress: number;
  startPos: THREE.Vector3;
  spinOffset: number;
}

const ITEM_HALF_H = 0.18;

/** Returns the true top surface Y of the 4x3 diorama at world (x, z) */
function getSurfaceY(x: number, z: number): number {
  const gx = Math.max(0, Math.min(3, Math.floor(x)));
  const gz = Math.max(0, Math.min(2, Math.floor(z)));

  // Oak Log pillar + Lantern at (3, 0)
  if (gx === 3 && gz === 0) return 3.0;
  // Furnace (2,0), Composter (3,1), Crafting Table (3,2)
  if ((gx === 2 && gz === 0) || (gx === 3 && gz === 1) || (gx === 3 && gz === 2)) return 2.0;
  // Water basin at (1,1) & (2,1)
  if ((gx === 1 || gx === 2) && gz === 1) return 14 / 16;
  // Moist farmland plots at (0,1), (0,2), (1,2), (2,2)
  if ((gx === 0 && (gz === 1 || gz === 2)) || (gz === 2 && (gx === 1 || gx === 2))) return 15 / 16;
  // Grass (0,0) & Sand (1,0)
  return 1.0;
}

/**
 * Genuine 3D pixel-extruded Minecraft dropped items shaded with the exact live world
 * shader lighting (crisp saturated vanilla colors, never washed out!).
 */
export class DroppedItemManager {
  public readonly root = new THREE.Group();
  private readonly items: DroppedItem[] = [];
  private readonly geoCache = new Map<string, THREE.BufferGeometry>();
  private readonly material: THREE.ShaderMaterial;
  private readonly textures: TextureBundle;
  private readonly particles: FarmParticles;
  private readonly audio: FarmAudio;

  constructor(
    textures: TextureBundle,
    shared: SharedLightingUniforms,
    particles: FarmParticles,
    audio: FarmAudio
  ) {
    this.textures = textures;
    this.particles = particles;
    this.audio = audio;
    this.material = new THREE.ShaderMaterial({
      vertexShader: ITEM_VERT,
      fragmentShader: ITEM_FRAG,
      uniforms: {
        uLightDir: shared.uLightDir,
        uDirColor: shared.uDirColor,
        uDirIntensity: shared.uDirIntensity,
        uSkyAmbient: shared.uSkyAmbient,
        uGroundAmbient: shared.uGroundAmbient,
        uAmbientIntensity: shared.uAmbientIntensity,
        uLanternPos: shared.uLanternPos,
        uLanternColor: shared.uLanternColor,
        uLanternIntensity: shared.uLanternIntensity,
        uFurnacePos: shared.uFurnacePos,
        uFurnaceColor: shared.uFurnaceColor,
        uFurnaceIntensity: shared.uFurnaceIntensity,
      },
    });
  }

  private getOrBuildItemGeometry(itemName: string): THREE.BufferGeometry {
    const cached = this.geoCache.get(itemName);
    if (cached) return cached;

    const img = this.textures.itemImageData.get(itemName);
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    if (!img) {
      const fallback = new THREE.BoxGeometry(0.24, 0.24, 0.04);
      this.geoCache.set(itemName, fallback);
      return fallback;
    }

    const { width, height, data } = img;
    const size = 0.32;
    const px = size / width;
    const depth = px * 1.1;
    const halfD = depth * 0.5;

    const isOpaque = (x: number, y: number): boolean => {
      if (x < 0 || x >= width || y < 0 || y >= height) return false;
      return data[(y * width + x) * 4 + 3] > 128;
    };

    const pushQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number],
      n: [number, number, number],
      r: number,
      g: number,
      bl: number,
      shade = 1.0
    ) => {
      const base = positions.length / 3;
      const sr = Math.pow(r / 255, 2.2) * shade;
      const sg = Math.pow(g / 255, 2.2) * shade;
      const sb = Math.pow(bl / 255, 2.2) * shade;
      for (const v of [a, b, c, d]) {
        positions.push(v[0], v[1], v[2]);
        normals.push(n[0], n[1], n[2]);
        colors.push(sr, sg, sb);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!isOpaque(x, y)) continue;
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const x0 = (x - width * 0.5) * px;
        const x1 = x0 + px;
        const y1 = (height * 0.5 - y) * px;
        const y0 = y1 - px;

        pushQuad([x0, y0, halfD], [x1, y0, halfD], [x1, y1, halfD], [x0, y1, halfD], [0, 0, 1], r, g, b, 1.0);
        pushQuad([x1, y0, -halfD], [x0, y0, -halfD], [x0, y1, -halfD], [x1, y1, -halfD], [0, 0, -1], r, g, b, 0.92);

        if (!isOpaque(x - 1, y)) {
          pushQuad([x0, y0, -halfD], [x0, y0, halfD], [x0, y1, halfD], [x0, y1, -halfD], [-1, 0, 0], r, g, b, 0.78);
        }
        if (!isOpaque(x + 1, y)) {
          pushQuad([x1, y0, halfD], [x1, y0, -halfD], [x1, y1, -halfD], [x1, y1, halfD], [1, 0, 0], r, g, b, 0.82);
        }
        if (!isOpaque(x, y - 1)) {
          pushQuad([x0, y1, halfD], [x1, y1, halfD], [x1, y1, -halfD], [x0, y1, -halfD], [0, 1, 0], r, g, b, 0.95);
        }
        if (!isOpaque(x, y + 1)) {
          pushQuad([x0, y0, -halfD], [x1, y0, -halfD], [x1, y0, halfD], [x0, y0, halfD], [0, -1, 0], r, g, b, 0.68);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeBoundingSphere();

    this.geoCache.set(itemName, geo);
    return geo;
  }

  public spawnDrop(
    itemName: string,
    x: number,
    y: number,
    z: number,
    collectDelay = 1.25
  ): void {
    if (this.items.length > 36) {
      const oldest = this.items.shift()!;
      this.root.remove(oldest.mesh);
    }

    const geo = this.getOrBuildItemGeometry(itemName);
    const mesh = new THREE.Mesh(geo, this.material);
    const minStartY = getSurfaceY(x, z) + ITEM_HALF_H;
    const startY = Math.max(y, minStartY);
    mesh.position.set(x, startY, z);
    mesh.renderOrder = 18;
    this.root.add(mesh);

    const angle = Math.random() * Math.PI * 2;
    const hSpeed = 0.36 + Math.random() * 0.48;
    this.items.push({
      mesh,
      baseY: startY,
      vx: Math.cos(angle) * hSpeed,
      vy: 2.35 + Math.random() * 0.7,
      vz: Math.sin(angle) * hSpeed,
      grounded: false,
      groundedAge: 0,
      age: 0,
      collectAt: collectDelay + Math.random() * 0.25,
      collecting: false,
      collectProgress: 0,
      startPos: new THREE.Vector3(),
      spinOffset: Math.random() * Math.PI * 2,
    });
  }

  public update(dt: number, cameraPos: THREE.Vector3): void {
    const step = Math.min(dt, 0.05);

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      item.age += step;
      item.mesh.rotation.y = item.spinOffset + item.age * 2.05;

      if (!item.collecting) {
        // Horizontal movement with gentle solid-block side collision so items never clip into walls
        let nextX = item.mesh.position.x + item.vx * step;
        let nextZ = item.mesh.position.z + item.vz * step;

        if (nextX < 0.22) {
          nextX = 0.22;
          item.vx = Math.abs(item.vx) * 0.35;
        } else if (nextX > 3.78) {
          nextX = 3.78;
          item.vx = -Math.abs(item.vx) * 0.35;
        }
        if (nextZ < 0.22) {
          nextZ = 0.22;
          item.vz = Math.abs(item.vz) * 0.35;
        } else if (nextZ > 2.78) {
          nextZ = 2.78;
          item.vz = -Math.abs(item.vz) * 0.35;
        }

        // Check side collision (with item radius pad) against taller neighboring blocks
        const pad = 0.14;
        const itemBottom = item.baseY - ITEM_HALF_H + 0.08;
        if (item.vx !== 0) {
          const probeX = nextX + Math.sign(item.vx) * pad;
          if (getSurfaceY(probeX, item.mesh.position.z) > itemBottom) {
            nextX = item.mesh.position.x;
            item.vx = -item.vx * 0.35;
          }
        }
        if (item.vz !== 0) {
          const probeZ = nextZ + Math.sign(item.vz) * pad;
          if (getSurfaceY(nextX, probeZ) > itemBottom) {
            nextZ = item.mesh.position.z;
            item.vz = -item.vz * 0.35;
          }
        }

        item.mesh.position.x = nextX;
        item.mesh.position.z = nextZ;

        const floorY = getSurfaceY(nextX, nextZ) + ITEM_HALF_H;

        // If a grounded item slides off a ledge onto a lower block, resume smooth falling
        if (item.grounded && item.baseY > floorY + 0.02) {
          item.grounded = false;
          item.groundedAge = 0;
        }

        if (!item.grounded) {
          // Authentic crisp Minecraft item gravity arc (14.5 m/s^2)
          item.vy -= 14.5 * step;
          item.baseY += item.vy * step;
          const airDrag = Math.pow(0.985, step * 60);
          item.vx *= airDrag;
          item.vz *= airDrag;

          if (item.baseY <= floorY) {
            item.baseY = floorY;
            if (Math.abs(item.vy) > 1.35) {
              // Single subtle soft bounce, then settle cleanly with zero jitter
              item.vy = Math.abs(item.vy) * 0.22;
            } else {
              item.vy = 0;
              item.grounded = true;
              item.groundedAge = 0;
            }
          }
          item.mesh.position.y = item.baseY;
        } else {
          // Smooth grounded friction + strictly non-negative C1-continuous floating bob (ZERO jitter!)
          const groundDrag = Math.pow(0.76, step * 60);
          item.vx *= groundDrag;
          item.vz *= groundDrag;
          if (Math.abs(item.vx) < 0.005) item.vx = 0;
          if (Math.abs(item.vz) < 0.005) item.vz = 0;

          item.groundedAge += step;
          const ramp = Math.min(1, item.groundedAge / 0.22);
          const smoothRamp = ramp * ramp * (3 - 2 * ramp);
          const bob = (0.5 - 0.5 * Math.cos(item.groundedAge * 3.2)) * 0.06 * smoothRamp;
          item.mesh.position.y = item.baseY + bob;
        }

        if (item.age >= item.collectAt) {
          item.collecting = true;
          item.collectProgress = 0;
          item.startPos.copy(item.mesh.position);
        }
      } else {
        item.collectProgress += step / 0.24;
        const t = Math.min(1, item.collectProgress);
        const ease = t * t * (3 - 2 * t);
        const targetX = THREE.MathUtils.lerp(item.startPos.x, cameraPos.x, 0.22);
        const targetY = item.startPos.y + 0.52;
        const targetZ = THREE.MathUtils.lerp(item.startPos.z, cameraPos.z, 0.22);

        item.mesh.position.set(
          THREE.MathUtils.lerp(item.startPos.x, targetX, ease),
          THREE.MathUtils.lerp(item.startPos.y, targetY, ease),
          THREE.MathUtils.lerp(item.startPos.z, targetZ, ease)
        );
        const sc = Math.max(0.01, 1 - ease * 0.85);
        item.mesh.scale.set(sc, sc, sc);

        if (t >= 1) {
          this.particles.spawnPickupPop(item.mesh.position.x, item.mesh.position.y, item.mesh.position.z);
          this.audio.playItemPop();
          this.root.remove(item.mesh);
          this.items.splice(i, 1);
        }
      }
    }
  }
}
