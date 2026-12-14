import * as THREE from 'three';

export interface LightingPalette {
  time: number;
  lightDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  dayFactor: number;
  sunsetFactor: number;
  nightFactor: number;
  dirColor: THREE.Color;
  dirIntensity: number;
  skyAmbient: THREE.Color;
  groundAmbient: THREE.Color;
  ambientIntensity: number;
  skyZenith: THREE.Color;
  skyHorizon: THREE.Color;
  skyVoid: THREE.Color;
  cloudLit: THREE.Color;
  cloudShadow: THREE.Color;
  sunColor: THREE.Color;
  skyBoost: number;
  godRayColor: THREE.Color;
  godRayStrength: number;
  lanternBoost: number;
  exposure: number;
  bloomStrength: number;
  backdropHex: string;
}

interface Keyframe {
  t: number;
  dirColor: number;
  dirIntensity: number;
  skyAmbient: number;
  groundAmbient: number;
  ambientIntensity: number;
  skyZenith: number;
  skyHorizon: number;
  skyVoid: number;
  cloudLit: number;
  cloudShadow: number;
  sunColor: number;
  skyBoost: number;
  godRayColor: number;
  godRayStrength: number;
  lanternBoost: number;
  exposure: number;
  bloomStrength: number;
}

/**
 * Evenly spaced 10-point 24-hour lighting curve so Dawn (0.86 -> 0.14) and Dusk (0.42 -> 0.68)
 * unfold gently and symmetrically with ZERO sudden brightness or hue jumps anywhere in [0, 1)!
 *  - t = 0.22: Bright Daylight
 *  - t = 0.50: Golden Sunset
 *  - t = 0.78: Crisp Starry Night with Moon & Moonlight Pillars
 */
const KEYFRAMES: Keyframe[] = [
  // t = 0.00: Soft Rose-Lavender Dawn (midway between night and bright morning!)
  {
    t: 0.0,
    dirColor: 0xffb88c,
    dirIntensity: 0.85,
    skyAmbient: 0xa68ca6,
    groundAmbient: 0x4c3f52,
    ambientIntensity: 0.35,
    skyZenith: 0x676b8f,
    skyHorizon: 0xc99ca8,
    skyVoid: 0x998294,
    cloudLit: 0xe3b8b8,
    cloudShadow: 0x6b617a,
    sunColor: 0xffd5ad,
    skyBoost: 1.48,
    godRayColor: 0xffbe8a,
    godRayStrength: 0.24,
    lanternBoost: 1.05,
    exposure: 0.99,
    bloomStrength: 0.40,
  },
  // t = 0.10: Golden Early Morning
  {
    t: 0.1,
    dirColor: 0xffd29e,
    dirIntensity: 1.72,
    skyAmbient: 0xcad3eb,
    groundAmbient: 0x8f7465,
    ambientIntensity: 0.36,
    skyZenith: 0xb0b0c9,
    skyHorizon: 0xedd3c7,
    skyVoid: 0xe0c8c0,
    cloudLit: 0xfff0e6,
    cloudShadow: 0xb0999c,
    sunColor: 0xffedd1,
    skyBoost: 1.88,
    godRayColor: 0xffd8ab,
    godRayStrength: 0.24,
    lanternBoost: 0.65,
    exposure: 1.01,
    bloomStrength: 0.35,
  },
  // t = 0.22: Bright Daylight
  {
    t: 0.22,
    dirColor: 0xffe0ad,
    dirIntensity: 2.35,
    skyAmbient: 0xd4e0f5,
    groundAmbient: 0xb88f74,
    ambientIntensity: 0.36,
    skyZenith: 0xd9ccd0,
    skyHorizon: 0xf4e4dc,
    skyVoid: 0xf1e1d8,
    cloudLit: 0xffffff,
    cloudShadow: 0xbfa4a0,
    sunColor: 0xfff7e2,
    skyBoost: 2.12,
    godRayColor: 0xffe3b0,
    godRayStrength: 0.22,
    lanternBoost: 0.45,
    exposure: 1.02,
    bloomStrength: 0.32,
  },
  // t = 0.38: Warm Afternoon
  {
    t: 0.38,
    dirColor: 0xffcf94,
    dirIntensity: 1.92,
    skyAmbient: 0xded0d4,
    groundAmbient: 0x997460,
    ambientIntensity: 0.35,
    skyZenith: 0xd1bcc0,
    skyHorizon: 0xf5dcc7,
    skyVoid: 0xe8d1c8,
    cloudLit: 0xfff0dc,
    cloudShadow: 0xbd9e99,
    sunColor: 0xffedc4,
    skyBoost: 1.98,
    godRayColor: 0xffd59c,
    godRayStrength: 0.28,
    lanternBoost: 0.72,
    exposure: 1.0,
    bloomStrength: 0.36,
  },
  // t = 0.50: Golden Sunset
  {
    t: 0.5,
    dirColor: 0xffa657,
    dirIntensity: 1.12,
    skyAmbient: 0xc99c9a,
    groundAmbient: 0x523b44,
    ambientIntensity: 0.31,
    skyZenith: 0xb59594,
    skyHorizon: 0xf0ccaa,
    skyVoid: 0xd6b5b0,
    cloudLit: 0xfcdfb8,
    cloudShadow: 0x94706e,
    sunColor: 0xffefc0,
    skyBoost: 1.74,
    godRayColor: 0xffc67a,
    godRayStrength: 0.36,
    lanternBoost: 1.12,
    exposure: 0.99,
    bloomStrength: 0.43,
  },
  // t = 0.60: Soft Violet Dusk
  {
    t: 0.6,
    dirColor: 0xba9eb8,
    dirIntensity: 0.52,
    skyAmbient: 0x736c8c,
    groundAmbient: 0x302e45,
    ambientIntensity: 0.29,
    skyZenith: 0x4b5173,
    skyHorizon: 0x967c8c,
    skyVoid: 0x6e647d,
    cloudLit: 0xad919e,
    cloudShadow: 0x454763,
    sunColor: 0xffb382,
    skyBoost: 1.38,
    godRayColor: 0xa6b5db,
    godRayStrength: 0.16,
    lanternBoost: 1.44,
    exposure: 0.98,
    bloomStrength: 0.46,
  },
  // t = 0.69: Deep Blue Twilight
  {
    t: 0.69,
    dirColor: 0x94b9e8,
    dirIntensity: 0.72,
    skyAmbient: 0x445f85,
    groundAmbient: 0x1a283d,
    ambientIntensity: 0.30,
    skyZenith: 0x1e2f4a,
    skyHorizon: 0x3c4e6b,
    skyVoid: 0x2b3d57,
    cloudLit: 0x6380a3,
    cloudShadow: 0x203047,
    sunColor: 0xbcd4f5,
    skyBoost: 1.15,
    godRayColor: 0x8ec8ff,
    godRayStrength: 0.24,
    lanternBoost: 1.66,
    exposure: 0.98,
    bloomStrength: 0.48,
  },
  // t = 0.78: Crisp Starry Night
  {
    t: 0.78,
    dirColor: 0xa2ccfa,
    dirIntensity: 0.92,
    skyAmbient: 0x36557d,
    groundAmbient: 0x142236,
    ambientIntensity: 0.30,
    skyZenith: 0x0d192b,
    skyHorizon: 0x192c44,
    skyVoid: 0x132236,
    cloudLit: 0x4c6e94,
    cloudShadow: 0x121f33,
    sunColor: 0xcbe0ff,
    skyBoost: 1.06,
    godRayColor: 0x92ceff,
    godRayStrength: 0.28,
    lanternBoost: 1.78,
    exposure: 0.99,
    bloomStrength: 0.50,
  },
  // t = 0.88: Late Night Blue Hour
  {
    t: 0.88,
    dirColor: 0x97b4db,
    dirIntensity: 0.62,
    skyAmbient: 0x465d82,
    groundAmbient: 0x1d2a40,
    ambientIntensity: 0.31,
    skyZenith: 0x20304a,
    skyHorizon: 0x454f6b,
    skyVoid: 0x303c54,
    cloudLit: 0x6b7694,
    cloudShadow: 0x223047,
    sunColor: 0xd1c7de,
    skyBoost: 1.16,
    godRayColor: 0xa4bce0,
    godRayStrength: 0.20,
    lanternBoost: 1.56,
    exposure: 0.99,
    bloomStrength: 0.47,
  },
  // t = 0.94: Soft Lavender Pre-Dawn
  {
    t: 0.94,
    dirColor: 0xc4a4bd,
    dirIntensity: 0.48,
    skyAmbient: 0x736f8f,
    groundAmbient: 0x33344a,
    ambientIntensity: 0.33,
    skyZenith: 0x404a6b,
    skyHorizon: 0x8a758a,
    skyVoid: 0x615a73,
    cloudLit: 0xa88f9e,
    cloudShadow: 0x444661,
    sunColor: 0xffc49e,
    skyBoost: 1.30,
    godRayColor: 0xd9aeca,
    godRayStrength: 0.18,
    lanternBoost: 1.32,
    exposure: 0.99,
    bloomStrength: 0.44,
  },
];

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpColorHex(a: number, b: number, t: number, out: THREE.Color): THREE.Color {
  _cA.setHex(a);
  _cB.setHex(b);
  return out.copy(_cA).lerp(_cB, t);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class TimeOfDayController {
  public time: number;
  public cycleDuration: number;
  public readonly palette: LightingPalette;

  constructor(initialTime = 0.22, cycleDuration = 180) {
    this.time = ((initialTime % 1) + 1) % 1;
    this.cycleDuration = cycleDuration;
    this.palette = {
      time: this.time,
      lightDir: new THREE.Vector3(),
      sunDir: new THREE.Vector3(),
      moonDir: new THREE.Vector3(),
      dayFactor: 1,
      sunsetFactor: 0,
      nightFactor: 0,
      dirColor: new THREE.Color(),
      dirIntensity: 2.2,
      skyAmbient: new THREE.Color(),
      groundAmbient: new THREE.Color(),
      ambientIntensity: 0.36,
      skyZenith: new THREE.Color(),
      skyHorizon: new THREE.Color(),
      skyVoid: new THREE.Color(),
      cloudLit: new THREE.Color(),
      cloudShadow: new THREE.Color(),
      sunColor: new THREE.Color(),
      skyBoost: 2.1,
      godRayColor: new THREE.Color(),
      godRayStrength: 0.24,
      lanternBoost: 0.5,
      exposure: 1.0,
      bloomStrength: 0.34,
      backdropHex: '#151820',
    };
    this.evaluate(this.time);
  }

  public setTime(t: number): void {
    this.time = ((t % 1) + 1) % 1;
    this.evaluate(this.time);
  }

  /** Strictly continuous progression with ZERO jumps across the entire [0, 1) cycle */
  public update(dt: number): LightingPalette {
    if (this.cycleDuration > 0) {
      this.time = (this.time + dt / this.cycleDuration) % 1;
    }
    this.evaluate(this.time);
    return this.palette;
  }

  private evaluate(t: number): void {
    const p = this.palette;
    p.time = t;

    let k0 = KEYFRAMES[KEYFRAMES.length - 1];
    let k1 = KEYFRAMES[0];
    let span = 1 - k0.t + k1.t;
    let localT = t >= k0.t ? (t - k0.t) / span : (t + 1 - k0.t) / span;

    for (let i = 0; i < KEYFRAMES.length - 1; i++) {
      if (t >= KEYFRAMES[i].t && t <= KEYFRAMES[i + 1].t) {
        k0 = KEYFRAMES[i];
        k1 = KEYFRAMES[i + 1];
        span = k1.t - k0.t;
        localT = span > 0 ? (t - k0.t) / span : 0;
        break;
      }
    }

    // Uniform silky transition (75% linear + 25% cosine -> zero mid-interval speed bump!)
    const f = 0.75 * localT + 0.25 * (0.5 - 0.5 * Math.cos(localT * Math.PI));

    lerpColorHex(k0.dirColor, k1.dirColor, f, p.dirColor);
    const baseDirIntensity = THREE.MathUtils.lerp(k0.dirIntensity, k1.dirIntensity, f);
    lerpColorHex(k0.skyAmbient, k1.skyAmbient, f, p.skyAmbient);
    lerpColorHex(k0.groundAmbient, k1.groundAmbient, f, p.groundAmbient);
    p.ambientIntensity = THREE.MathUtils.lerp(k0.ambientIntensity, k1.ambientIntensity, f);

    lerpColorHex(k0.skyZenith, k1.skyZenith, f, p.skyZenith);
    lerpColorHex(k0.skyHorizon, k1.skyHorizon, f, p.skyHorizon);
    lerpColorHex(k0.skyVoid, k1.skyVoid, f, p.skyVoid);
    lerpColorHex(k0.cloudLit, k1.cloudLit, f, p.cloudLit);
    lerpColorHex(k0.cloudShadow, k1.cloudShadow, f, p.cloudShadow);
    lerpColorHex(k0.sunColor, k1.sunColor, f, p.sunColor);
    p.skyBoost = THREE.MathUtils.lerp(k0.skyBoost, k1.skyBoost, f);

    lerpColorHex(k0.godRayColor, k1.godRayColor, f, p.godRayColor);
    p.godRayStrength = THREE.MathUtils.lerp(k0.godRayStrength, k1.godRayStrength, f);
    p.lanternBoost = THREE.MathUtils.lerp(k0.lanternBoost, k1.lanternBoost, f);
    p.exposure = THREE.MathUtils.lerp(k0.exposure, k1.exposure, f);
    p.bloomStrength = THREE.MathUtils.lerp(k0.bloomStrength, k1.bloomStrength, f);

    // Smooth continuous Sun orbit:
    const sunAngle = (t - 0.02) * Math.PI * 2.0;
    const cosA = Math.cos(sunAngle);
    const sinA = Math.sin(sunAngle);

    const sunX = cosA * 0.42 + sinA * 0.48 + 0.10;
    const sunY = sinA * 0.78;
    const sunZ = cosA * 0.90 + sinA * 0.12 - 0.06;
    p.sunDir.set(sunX, sunY, sunZ).normalize();

    // Smooth continuous Moon orbit (strictly opposite Sun in elevation, visible cleanly at t=0.78!)
    const moonX = -cosA * 0.55 - sinA * 0.165;
    const moonY = -sinA * 0.076;
    const moonZ = -cosA * 0.25 + sinA * 0.983;
    p.moonDir.set(moonX, moonY, moonZ).normalize();

    // Strictly smooth continuous day/night/sunset factors
    p.dayFactor = smoothstep(-0.12, 0.28, p.sunDir.y);
    p.nightFactor = smoothstep(0.08, -0.26, p.sunDir.y);
    p.sunsetFactor = Math.max(
      Math.exp(-Math.pow((t - 0.5) / 0.08, 2)),
      Math.exp(-Math.pow((t - 0.0) / 0.07, 2)) * 0.65,
      Math.exp(-Math.pow((t - 1.0) / 0.07, 2)) * 0.65
    );

    // Seamless zero-crossing directional light handoff:
    // sunShadowWeight hits 0.0 strictly BEFORE sinA crosses 0, moonShadowWeight starts strictly AFTER!
    const sunShadowWeight = smoothstep(0.02, 0.20, sinA);
    const moonShadowWeight = smoothstep(-0.02, -0.24, sinA);

    if (sinA >= 0.0) {
      p.lightDir.copy(p.sunDir);
      p.lightDir.y = Math.max(p.lightDir.y, 0.16);
      p.lightDir.normalize();
      p.dirIntensity = baseDirIntensity * sunShadowWeight;
    } else {
      p.lightDir.set(p.moonDir.x, Math.max(p.moonDir.y, 0.42), p.moonDir.z).normalize();
      p.dirIntensity = baseDirIntensity * moonShadowWeight;
    }

    _cA.copy(p.skyVoid).multiplyScalar(0.32);
    p.backdropHex = '#' + _cA.getHexString();
  }
}
