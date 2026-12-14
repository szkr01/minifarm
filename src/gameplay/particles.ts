import * as THREE from 'three';
import type { TextureBundle } from '../textures';
import type { SharedLightingUniforms } from '../shaders/lightingChunk';

/**
 * Custom billboard particle shader supporting:
 * - Exact vanilla Minecraft 4x4 texel UV sub-cropping (uUvRect = vec4(u0, v0, du, dv))
 * - Crisp alpha cutout on textured crop/block shards
 * - World-matched lighting (directional + hemisphere + warm lantern/furnace glow) so break
 *   particles integrate naturally into the shaded diorama instead of floating as flat neon blocks!
 */
const PARTICLE_VERT = /* glsl */ `
uniform float uSize;
uniform vec4 uUvRect;

varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
  vUv = uUvRect.xy + uv * uUvRect.zw;
  vec4 worldCenter = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vWorldPos = worldCenter.xyz;

  // Camera-facing billboard quad in view space
  vec4 mvCenter = viewMatrix * worldCenter;
  mvCenter.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vWorldPos;

uniform sampler2D uMap;
uniform vec3 uTint;
uniform float uOpacity;
uniform float uUseLighting;
uniform float uAlphaCutout;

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
  vec4 texel = texture2D(uMap, vUv);
  if (texel.a < uAlphaCutout) discard;

  vec3 col = texel.rgb * uTint;

  if (uUseLighting > 0.5) {
    vec3 light = mix(uGroundAmbient, uSkyAmbient, 0.65) * uAmbientIntensity * 1.15;
    light += uDirColor * uDirIntensity * 0.58;

    float dL = length(uLanternPos - vWorldPos);
    light += uLanternColor * uLanternIntensity / (1.0 + 0.45 * dL + 0.25 * dL * dL) * 0.55;

    float dF = length(uFurnacePos - vWorldPos);
    light += uFurnaceColor * uFurnaceIntensity / (1.0 + 0.55 * dF + 0.35 * dF * dF) * 0.5;

    col *= light;
  }

  gl_FragColor = vec4(col, texel.a * uOpacity);
}
`;

interface Particle {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  age: number;
  maxAge: number;
  baseScale: number;
  baseOpacity: number;
  bounceY: number | null;
  shrinkOut: boolean;
  smokeFrames: boolean;
}

/**
 * Authentic Minecraft TerrainParticle & Effect Particle system:
 * - Real 4x4 texel UV-cropped block/crop break shards with alpha-test & world shading!
 * - Vanilla glint.png happy_villager green sparkles
 * - Vanilla splash_0..3.png water droplets
 * - Vanilla flame.png + generic_0..7.png rising furnace smoke
 */
export class FarmParticles {
  public readonly root = new THREE.Group();
  private readonly particles: Particle[] = [];
  private readonly textures: TextureBundle;
  private readonly shared: SharedLightingUniforms;
  private readonly quadGeo: THREE.PlaneGeometry;

  constructor(textures: TextureBundle, shared: SharedLightingUniforms) {
    this.textures = textures;
    this.shared = shared;
    this.quadGeo = new THREE.PlaneGeometry(1, 1);
    this.root.renderOrder = 22;
  }

  private spawn(opts: {
    tex: THREE.Texture;
    tint?: number;
    uvRect?: [number, number, number, number];
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    gravity?: number;
    drag?: number;
    scale: number;
    maxAge: number;
    bounceY?: number | null;
    blending?: THREE.Blending;
    opacity?: number;
    useLighting?: boolean;
    alphaCutout?: number;
    shrinkOut?: boolean;
    smokeFrames?: boolean;
  }): void {
    if (this.particles.length > 650) {
      const oldest = this.particles.shift()!;
      this.root.remove(oldest.mesh);
      oldest.mat.dispose();
    }

    const tintCol = new THREE.Color(opts.tint ?? 0xffffff).convertSRGBToLinear();
    const uv = opts.uvRect ?? [0, 0, 1, 1];
    const baseOpacity = opts.opacity ?? 1.0;

    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: opts.blending ?? THREE.NormalBlending,
      uniforms: {
        uMap: { value: opts.tex },
        uTint: { value: tintCol },
        uSize: { value: opts.scale },
        uUvRect: { value: new THREE.Vector4(uv[0], uv[1], uv[2], uv[3]) },
        uOpacity: { value: baseOpacity },
        uUseLighting: { value: opts.useLighting ? 1.0 : 0.0 },
        uAlphaCutout: { value: opts.alphaCutout ?? 0.05 },
        uDirColor: this.shared.uDirColor,
        uDirIntensity: this.shared.uDirIntensity,
        uSkyAmbient: this.shared.uSkyAmbient,
        uGroundAmbient: this.shared.uGroundAmbient,
        uAmbientIntensity: this.shared.uAmbientIntensity,
        uLanternPos: this.shared.uLanternPos,
        uLanternColor: this.shared.uLanternColor,
        uLanternIntensity: this.shared.uLanternIntensity,
        uFurnacePos: this.shared.uFurnacePos,
        uFurnaceColor: this.shared.uFurnaceColor,
        uFurnaceIntensity: this.shared.uFurnaceIntensity,
      },
    });

    const mesh = new THREE.Mesh(this.quadGeo, mat);
    mesh.position.set(opts.x, opts.y, opts.z);
    mesh.frustumCulled = false;
    this.root.add(mesh);

    this.particles.push({
      mesh,
      mat,
      vx: opts.vx,
      vy: opts.vy,
      vz: opts.vz,
      gravity: opts.gravity ?? -9.8,
      drag: opts.drag ?? 0.96,
      age: 0,
      maxAge: opts.maxAge,
      baseScale: opts.scale,
      baseOpacity,
      bounceY: opts.bounceY ?? null,
      shrinkOut: opts.shrinkOut ?? false,
      smokeFrames: opts.smokeFrames ?? false,
    });
  }

  /**
   * Authentic Minecraft TerrainParticle: picks random opaque 4x4 texel sub-crops directly
   * from the vanilla block/crop texture!
   */
  public spawnBlockBreak(texName: string, cx: number, cy: number, cz: number, count = 16): void {
    const resolvedName = texName === 'sugar_cane' ? 'sugar_cane_tinted' : texName;
    const tex = this.textures.blocks.get(resolvedName) ?? this.textures.blocks.get('dirt')!;
    const rawKey = texName === 'sugar_cane_tinted' ? 'sugar_cane' : texName;
    const imgData = this.textures.blockImageData.get(rawKey);

    // Find valid 4x4 pixel blocks that actually contain opaque pixels (crucial for thin crops!)
    const validRects: Array<[number, number, number, number]> = [];
    if (imgData) {
      const { data, width, height } = imgData;
      for (let py = 0; py <= height - 4; py += 1) {
        for (let px = 0; px <= width - 4; px += 1) {
          let opaqueCount = 0;
          for (let dy = 0; dy < 4; dy++) {
            for (let dx = 0; dx < 4; dx++) {
              if (data[((py + dy) * width + (px + dx)) * 4 + 3] > 140) opaqueCount++;
            }
          }
          if (opaqueCount >= 5) {
            // Convert image top-down py to Three.js bottom-up v
            const u0 = px / width;
            const v0 = 1 - (py + 4) / height;
            validRects.push([u0, v0, 4 / width, 4 / height]);
          }
        }
      }
    }

    for (let i = 0; i < count; i++) {
      const uvRect: [number, number, number, number] =
        validRects.length > 0
          ? validRects[Math.floor(Math.random() * validRects.length)]
          : [Math.random() * 0.75, Math.random() * 0.75, 0.25, 0.25];

      const ox = (Math.random() - 0.5) * 0.68;
      const oy = Math.random() * 0.48;
      const oz = (Math.random() - 0.5) * 0.68;

      // Authentic vanilla TerrainParticle scale (~0.08..0.14 world units) & snappy Minecraft gravity arc
      this.spawn({
        tex,
        uvRect,
        x: cx + ox,
        y: cy + oy,
        z: cz + oz,
        vx: ox * 2.2 + (Math.random() - 0.5) * 1.15,
        vy: 1.45 + Math.random() * 1.95,
        vz: oz * 2.2 + (Math.random() - 0.5) * 1.15,
        gravity: -11.5,
        drag: 0.96,
        scale: 0.085 + Math.random() * 0.055,
        maxAge: 0.48 + Math.random() * 0.34,
        bounceY: 0.96,
        useLighting: true,
        alphaCutout: 0.45,
        shrinkOut: false,
      });
    }
  }

  /** Authentic vanilla happy_villager green bone-meal / composter sparkles */
  public spawnHappyVillager(cx: number, cy: number, cz: number, count = 9): void {
    const tex = this.textures.particles.get('glint')!;
    for (let i = 0; i < count; i++) {
      this.spawn({
        tex,
        tint: 0x55ee55,
        x: cx + (Math.random() - 0.5) * 0.82,
        y: cy + Math.random() * 0.62,
        z: cz + (Math.random() - 0.5) * 0.82,
        vx: (Math.random() - 0.5) * 0.3,
        vy: 0.5 + Math.random() * 0.5,
        vz: (Math.random() - 0.5) * 0.3,
        gravity: -0.3,
        drag: 0.95,
        scale: 0.13 + Math.random() * 0.05,
        maxAge: 0.55 + Math.random() * 0.32,
        opacity: 0.95,
        useLighting: false,
        alphaCutout: 0.1,
        shrinkOut: true,
      });
    }
  }

  /** Crisp aqua water splash droplets + sparkling spray mist when clicking the water pool */
  public spawnWaterSplash(wx: number, wy: number, wz: number, count = 22): void {
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(Math.random() * 4);
      const tex = this.textures.particles.get(`splash_${idx}`)!;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.4 + Math.random() * 1.05;
      this.spawn({
        tex,
        tint: i % 3 === 0 ? 0xc8eeff : 0x7acbff,
        x: wx + (Math.random() - 0.5) * 0.16,
        y: wy + 0.04,
        z: wz + (Math.random() - 0.5) * 0.16,
        vx: Math.cos(angle) * speed,
        vy: 1.55 + Math.random() * 1.85,
        vz: Math.sin(angle) * speed,
        gravity: -8.6,
        drag: 0.97,
        scale: 0.095 + Math.random() * 0.065,
        maxAge: 0.45 + Math.random() * 0.32,
        opacity: 0.92,
        useLighting: true,
        alphaCutout: 0.15,
        shrinkOut: true,
      });
    }
    // Bright sparkling spray glints catching sunlight/lantern light!
    const glint = this.textures.particles.get('glint')!;
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawn({
        tex: glint,
        tint: 0xd9f4ff,
        x: wx + (Math.random() - 0.5) * 0.25,
        y: wy + 0.08,
        z: wz + (Math.random() - 0.5) * 0.25,
        vx: Math.cos(a) * (0.25 + Math.random() * 0.55),
        vy: 0.9 + Math.random() * 0.95,
        vz: Math.sin(a) * (0.25 + Math.random() * 0.55),
        gravity: -2.4,
        drag: 0.94,
        scale: 0.085 + Math.random() * 0.045,
        maxAge: 0.48 + Math.random() * 0.25,
        blending: THREE.AdditiveBlending,
        opacity: 0.9,
        useLighting: false,
        alphaCutout: 0.1,
        shrinkOut: true,
      });
    }
  }

  /** Cozy rising lantern ember floating gently into the dusk/night air */
  public spawnLanternEmber(): void {
    const flameTex = this.textures.particles.get('flame')!;
    const a = Math.random() * Math.PI * 2;
    this.spawn({
      tex: flameTex,
      tint: Math.random() < 0.5 ? 0xffcc55 : 0xff9933,
      x: 3.5 + Math.cos(a) * 0.22,
      y: 3.22 + Math.random() * 0.22,
      z: 0.5 + Math.sin(a) * 0.22,
      vx: (Math.random() - 0.5) * 0.22,
      vy: 0.38 + Math.random() * 0.32,
      vz: (Math.random() - 0.5) * 0.22,
      gravity: 0.05,
      drag: 0.97,
      scale: 0.065 + Math.random() * 0.04,
      maxAge: 0.95 + Math.random() * 0.65,
      blending: THREE.AdditiveBlending,
      opacity: 0.92,
      useLighting: false,
      alphaCutout: 0.1,
      shrinkOut: true,
    });
  }

  /** Lazy golden pollen drifting off the Sunflower petals in the breeze */
  public spawnSunflowerPollen(): void {
    const tex = this.textures.particles.get('glint')!;
    this.spawn({
      tex,
      tint: 0xffe866,
      x: 0.42 + (Math.random() - 0.5) * 0.42,
      y: 2.38 + (Math.random() - 0.5) * 0.35,
      z: 0.58 + (Math.random() - 0.5) * 0.35,
      vx: 0.16 + Math.random() * 0.24,
      vy: 0.12 + Math.random() * 0.22,
      vz: (Math.random() - 0.5) * 0.22,
      gravity: -0.18,
      drag: 0.98,
      scale: 0.075 + Math.random() * 0.04,
      maxAge: 1.2 + Math.random() * 0.7,
      blending: THREE.AdditiveBlending,
      opacity: 0.85,
      useLighting: false,
      alphaCutout: 0.1,
      shrinkOut: true,
    });
  }

  /** Tiny sparkling water mist shimmer rising off the pool */
  public spawnWaterMistGlint(): void {
    const tex = this.textures.particles.get('glint')!;
    this.spawn({
      tex,
      tint: 0xb8ebff,
      x: 1.15 + Math.random() * 1.7,
      y: 14 / 16 + 0.04,
      z: 1.15 + Math.random() * 0.7,
      vx: (Math.random() - 0.5) * 0.14,
      vy: 0.28 + Math.random() * 0.25,
      vz: (Math.random() - 0.5) * 0.14,
      gravity: -0.05,
      drag: 0.97,
      scale: 0.065 + Math.random() * 0.035,
      maxAge: 0.85 + Math.random() * 0.5,
      blending: THREE.AdditiveBlending,
      opacity: 0.75,
      useLighting: false,
      alphaCutout: 0.1,
      shrinkOut: true,
    });
  }

  /** Rising warm flame, embers & curling smoke from the lit Furnace */
  public spawnFurnaceEmber(): void {
    const flameTex = this.textures.particles.get('flame')!;
    const smokeTex = this.textures.particles.get('generic_7')!;
    const x = 2.5 + (Math.random() - 0.5) * 0.44;
    const y = 1.18 + Math.random() * 0.2;
    const z = 1.05;

    this.spawn({
      tex: smokeTex,
      tint: 0x736b66,
      x,
      y: y + 0.08,
      z,
      vx: (Math.random() - 0.5) * 0.14,
      vy: 0.52 + Math.random() * 0.32,
      vz: 0.16 + Math.random() * 0.12,
      gravity: 0.09,
      drag: 0.98,
      scale: 0.16 + Math.random() * 0.07,
      maxAge: 1.05 + Math.random() * 0.5,
      opacity: 0.58,
      useLighting: true,
      alphaCutout: 0.08,
      smokeFrames: true,
    });

    for (let k = 0; k < 2; k++) {
      this.spawn({
        tex: flameTex,
        tint: k === 0 ? 0xffb84d : 0xff7722,
        x: x + (Math.random() - 0.5) * 0.22,
        y,
        z: z + 0.02,
        vx: (Math.random() - 0.5) * 0.22,
        vy: 0.40 + Math.random() * 0.34,
        vz: 0.20 + Math.random() * 0.18,
        gravity: -0.2,
        drag: 0.96,
        scale: 0.09 + Math.random() * 0.055,
        maxAge: 0.52 + Math.random() * 0.3,
        blending: THREE.AdditiveBlending,
        opacity: 0.96,
        useLighting: false,
        alphaCutout: 0.1,
        shrinkOut: true,
      });
    }
  }

  /** Golden pollen burst when clicking the Sunflower or Lantern embers */
  public spawnGoldenSparkles(cx: number, cy: number, cz: number, count = 10, color = 0xffe066): void {
    const tex = this.textures.particles.get('glint')!;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.25 + Math.random() * 0.6;
      this.spawn({
        tex,
        tint: color,
        x: cx + (Math.random() - 0.5) * 0.35,
        y: cy + (Math.random() - 0.5) * 0.35,
        z: cz + (Math.random() - 0.5) * 0.35,
        vx: Math.cos(a) * spd,
        vy: 0.42 + Math.random() * 0.7,
        vz: Math.sin(a) * spd,
        gravity: -0.8,
        drag: 0.95,
        scale: 0.1 + Math.random() * 0.05,
        maxAge: 0.62 + Math.random() * 0.4,
        blending: THREE.AdditiveBlending,
        opacity: 0.95,
        useLighting: false,
        alphaCutout: 0.1,
        shrinkOut: true,
      });
    }
  }

  /** Tiny crisp puff when a dropped item is collected */
  public spawnPickupPop(x: number, y: number, z: number): void {
    const tex = this.textures.particles.get('glint')!;
    for (let i = 0; i < 4; i++) {
      this.spawn({
        tex,
        tint: 0xffffff,
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 0.75,
        vy: 0.55 + Math.random() * 0.55,
        vz: (Math.random() - 0.5) * 0.75,
        gravity: -1.1,
        drag: 0.92,
        scale: 0.09,
        maxAge: 0.26 + Math.random() * 0.12,
        blending: THREE.AdditiveBlending,
        opacity: 0.82,
        useLighting: false,
        alphaCutout: 0.1,
        shrinkOut: true,
      });
    }
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.root.remove(p.mesh);
        p.mat.dispose();
        this.particles.splice(i, 1);
        continue;
      }

      p.vy += p.gravity * dt;
      const damp = Math.pow(p.drag, dt * 60);
      p.vx *= damp;
      p.vz *= damp;

      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;

      if (p.bounceY !== null && p.mesh.position.y < p.bounceY) {
        p.mesh.position.y = p.bounceY;
        p.vy = Math.abs(p.vy) * 0.28;
        p.vx *= 0.55;
        p.vz *= 0.55;
      }

      const life = p.age / p.maxAge;
      if (p.smokeFrames) {
        const frame = Math.max(0, Math.min(7, Math.floor((1 - life) * 7.99)));
        const t = this.textures.particles.get(`generic_${frame}`);
        if (t) p.mat.uniforms.uMap.value = t;
        p.mat.uniforms.uOpacity.value = (1 - life) * p.baseOpacity;
        p.mat.uniforms.uSize.value = p.baseScale * (0.85 + life * 0.65);
      } else {
        const fade = life > 0.72 ? 1 - (life - 0.72) / 0.28 : 1;
        p.mat.uniforms.uOpacity.value = fade * p.baseOpacity;
        if (p.shrinkOut) {
          p.mat.uniforms.uSize.value = p.baseScale * (0.35 + 0.65 * (1 - life * 0.65));
        }
      }
    }
  }
}
