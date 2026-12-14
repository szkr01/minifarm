import * as THREE from 'three';
import type { SharedLightingUniforms } from './lightingChunk';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

/**
 * Showpiece Procedural Atmospheric Sky:
 * - Day / Sunset: Clean creamy luminous sky, sculpted 3D Worley cumulus clouds receding along
 *   the TRUE horizon (dir.y == 0), golden sunset Mie scattering & visible sun disk.
 * - Night:
 *   - Deep velvety royal-indigo twilight gradient (#1d2f47 -> #101d31 -> #0a1324)
 *   - 3-tier twinkling starfield (pinpoint stars + multi-color bright stars with 4-point optical glints)
 *   - Subtle diagonal Milky Way galactic band with dark cosmic dust lanes & micro-star shimmer
 *   - Soft slowly undulating ethereal Aurora Borealis curtains behind the clouds
 *   - Occasional graceful shooting stars streaking across the upper night sky
 *   - Moonlit silver-rimmed cumulus clouds letting stars & aurora peek cleanly between puffs!
 */
const FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uDayFactor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyVoid;
uniform vec3 uCloudLit;
uniform vec3 uCloudShadow;
uniform vec3 uSunColor;

vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = r * p * 2.04 + vec2(5.1, 9.7);
    a *= 0.5;
  }
  return v;
}

float worleyPuff(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float minDist = 1.5;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + (0.18 + 0.64 * o) - f;
      float d = dot(r, r);
      minDist = min(minDist, d);
    }
  }
  return clamp(1.0 - sqrt(minDist) * 1.05, 0.0, 1.0);
}

float cumulusDensity(vec2 uv, float heightFrac) {
  vec2 drift = vec2(uTime * 0.04, uTime * 0.014);
  vec2 p = uv + drift;

  float cluster = vnoise(p * 0.42 + vec2(4.2, 1.9));
  float puffLarge = worleyPuff(p * 0.88);
  float puffMed = worleyPuff(p * 1.90 + vec2(7.3, -3.1));
  float ruffle = vnoise(p * 3.8 - drift * 0.5);

  float shape = puffLarge * 0.52 + puffMed * 0.30 + cluster * 0.34 + ruffle * 0.14;

  float flatBottom = smoothstep(0.0, 0.14, heightFrac);
  float roundedDome = 1.0 - smoothstep(0.32, 1.0, heightFrac) * 0.48;
  // Slightly more open gaps at night so the Milky Way, stars & aurora shine grandly between clouds!
  float nightGap = uNightFactor * 0.06;
  float threshold = mix(0.47, 0.66, heightFrac) + nightGap;

  float d = smoothstep(threshold, threshold + 0.16, shape * roundedDome);
  return d * flatBottom;
}

/** 3-tier jewel-like starfield with warm/cool spectral tints & subtle 4-point diffraction spikes */
vec3 computeStarfield(vec3 dir, float y) {
  vec3 stars = vec3(0.0);
  float hMask = smoothstep(0.004, 0.065, y);
  if (hMask <= 0.001) return stars;

  // Tier 1: Rich field of fine twinkling pinpoint stars
  {
    vec3 grid = dir * 210.0;
    vec3 cell = floor(grid);
    vec3 f = fract(grid) - 0.5;
    float rnd = hash31(cell);
    if (rnd > 0.968) {
      vec3 jit = vec3(hash31(cell + 1.1), hash31(cell + 2.3), hash31(cell + 3.7)) - 0.5;
      float d = length(f - jit * 0.55);
      float s = smoothstep(0.22, 0.02, d);
      float tw = 0.58 + 0.42 * sin(uTime * (1.8 + rnd * 5.2) + rnd * 170.0);
      vec3 tint = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.92, 0.78), fract(rnd * 73.1));
      stars += tint * s * tw * 0.82;
    }
  }

  // Tier 2: Brighter hero stars with soft bloom halo & subtle 4-point cross sparkle
  {
    vec3 grid = dir * 88.0;
    vec3 cell = floor(grid);
    vec3 f = fract(grid) - 0.5;
    float rnd = hash31(cell + 41.7);
    if (rnd > 0.976) {
      vec3 jit = vec3(hash31(cell + 5.1), hash31(cell + 8.3), hash31(cell + 12.7)) - 0.5;
      vec3 rel = f - jit * 0.45;
      float d = length(rel);
      float core = smoothstep(0.18, 0.01, d);
      float halo = exp(-d * 9.5) * 0.42;
      // Subtle 4-point optical diffraction cross aligned in view space
      float crossSpike = exp(-abs(rel.x) * 26.0 - abs(rel.y) * 5.5) + exp(-abs(rel.y) * 26.0 - abs(rel.x) * 5.5);
      float tw = 0.68 + 0.32 * sin(uTime * (2.6 + rnd * 4.5) + rnd * 93.0);
      vec3 tint = mix(vec3(0.76, 0.90, 1.0), vec3(1.0, 0.90, 0.72), fract(rnd * 131.7));
      // Occasional faint sapphire or rose giant star
      if (fract(rnd * 51.3) > 0.8) tint = vec3(0.68, 0.84, 1.0);
      stars += tint * (core * 1.45 + halo + crossSpike * 0.24) * tw;
    }
  }

  return stars * hMask;
}

/** Ethereal Milky Way diagonal band + cosmic dust rifts across the upper night sky */
vec3 computeMilkyWay(vec3 dir, float y) {
  float hMask = smoothstep(0.006, 0.09, y);
  if (hMask <= 0.001) return vec3(0.0);

  // Diagonal celestial coordinates sweeping gracefully behind the Lantern & upper-left sky
  float az = atan(dir.x, -dir.z);
  vec2 galUv = vec2(az * 1.6 + y * 2.8, y * 4.6 - az * 0.95);
  float band = exp(-pow((galUv.y - 0.32) * 2.2, 2.0));

  float clouds = fbm2(galUv * 2.4 + vec2(1.7, 3.2));
  float dustLane = fbm2(galUv * 4.8 - vec2(4.1, 2.3));
  float rift = smoothstep(0.38, 0.68, dustLane);

  // Delicate dusty sapphire-indigo + silver-violet nebula core
  vec3 outerGlow = vec3(0.14, 0.24, 0.42);
  vec3 coreGlow = vec3(0.32, 0.42, 0.62);
  vec3 warmDust = vec3(0.34, 0.28, 0.44);
  vec3 milky = mix(outerGlow, coreGlow, smoothstep(0.35, 0.78, clouds));
  milky = mix(milky, warmDust, smoothstep(0.55, 0.85, clouds) * 0.38);

  // Fine unresolved micro-star shimmer embedded inside the Milky Way band
  float microStars = smoothstep(0.78, 0.97, vnoise(galUv * 42.0)) * 0.55;
  milky += vec3(0.72, 0.82, 1.0) * microStars;

  return milky * band * (0.35 + 0.65 * clouds) * (1.0 - rift * 0.52) * 0.72 * hMask;
}

/** Graceful undulating Aurora Borealis curtains (serene teal-emerald fading into sapphire-violet!) */
vec3 computeAurora(vec3 dir, float y) {
  float hMask = smoothstep(0.012, 0.068, y) * smoothstep(0.24, 0.08, y);
  if (hMask <= 0.001) return vec3(0.0);

  vec2 p = dir.xz / max(y + 0.14, 0.14);
  float t = uTime * 0.18;

  // Two flowing folded curtains swaying slowly in the upper sky
  float wave1 = sin(p.x * 2.1 + t * 1.1 + fbm2(p * 0.9 + t * 0.2) * 3.0);
  float curtain1 = exp(-abs(wave1) * 3.8);

  float wave2 = sin(p.x * 1.6 - p.y * 0.8 - t * 0.85 + fbm2(p * 1.3 - t * 0.18 + 4.2) * 2.6);
  float curtain2 = exp(-abs(wave2) * 4.4) * 0.75;

  // Vertical luminous ray striations inside the aurora curtain
  float rays = 0.55 + 0.45 * vnoise(vec2(p.x * 9.5 + t * 0.8, y * 5.0 - t * 0.5));
  float verticalGrad = smoothstep(0.015, 0.15, y);

  vec3 emerald = vec3(0.14, 0.95, 0.66);
  vec3 cyan = vec3(0.18, 0.72, 1.0);
  vec3 violet = vec3(0.52, 0.30, 0.92);
  vec3 aurCol = mix(emerald, cyan, smoothstep(0.0, 0.55, verticalGrad));
  aurCol = mix(aurCol, violet, smoothstep(0.45, 1.0, verticalGrad) * 0.72);

  float intensity = (curtain1 + curtain2) * rays * hMask * 0.42;
  return aurCol * intensity;
}

/** Occasional graceful needle-sharp shooting star gliding across the upper night sky every ~7.5s */
vec3 computeShootingStar(vec2 uv) {
  if (uv.y < 0.84) return vec3(0.0);
  float period = 7.5;
  float idx = floor(uTime / period);
  float localT = fract(uTime / period);
  if (localT > 0.12) return vec3(0.0);

  float prog = localT / 0.12;
  float fadeLife = sin(prog * 3.14159);
  float sx = 0.16 + hash21(vec2(idx, 1.7)) * 0.66;
  float sy = 0.91 + hash21(vec2(idx, 3.9)) * 0.07;
  vec2 start = vec2(sx, sy);
  float dirSign = hash21(vec2(idx, 7.1)) > 0.5 ? 1.0 : -1.0;
  vec2 vel = normalize(vec2(dirSign * 0.94, -0.32));

  vec2 head = start + vel * (prog * 0.20);
  vec2 toP = uv - head;
  float along = dot(toP, -vel);
  float perp = abs(dot(toP, vec2(-vel.y, vel.x)));

  float tailLen = 0.075 * fadeLife;
  if (along < -0.003 || along > tailLen) return vec3(0.0);

  // Needle-thin tapering streak (width narrows cleanly toward the tail tip — zero wedge!)
  float tFrac = clamp(along / max(tailLen, 0.001), 0.0, 1.0);
  float width = mix(0.0014, 0.00025, tFrac);
  float line = exp(-(perp * perp) / max(width * width, 1e-8));
  float tailFade = pow(1.0 - tFrac, 1.6) * smoothstep(-0.002, 0.001, along);
  float headStar = exp(-length(toP) * 280.0);

  return vec3(0.86, 0.95, 1.0) * (line * tailFade * 1.85 + headStar * 2.1) * fadeLife;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 viewPos = uInvProj * vec4(ndc, 1.0, 1.0);
  vec3 viewDir = normalize(viewPos.xyz / viewPos.w);
  vec3 dir = normalize((uInvView * vec4(viewDir, 0.0)).xyz);

  float y = dir.y;

  // 1) Clean luminous atmospheric sky dome + lower void fog gradient
  vec3 skyCol;
  if (y >= 0.0) {
    float h = pow(clamp(y * 3.4, 0.0, 1.0), 0.7);
    skyCol = mix(uSkyHorizon, uSkyZenith, h);
  } else {
    float down = pow(clamp(-y, 0.0, 1.0), 0.55);
    skyCol = mix(uSkyHorizon, uSkyVoid, smoothstep(0.0, 0.45, down));
  }

  // Subtle soft atmospheric horizon mist band (keeps sky & stars crisp while adding gentle depth)
  float horizMist = exp(-abs(y - 0.004) * 10.5);
  skyCol = mix(skyCol, uSkyHorizon, horizMist * (0.14 * uDayFactor + 0.18 * uSunsetFactor));
  if (uNightFactor > 0.0001) {
    float nightHoriz = exp(-abs(y - 0.005) * 12.0);
    skyCol += vec3(0.055, 0.105, 0.20) * nightHoriz * uNightFactor;
  }

  // 2) Directional solar scattering & sunset horizontal glow
  float sunDot = max(dot(dir, uSunDir), 0.0);
  vec2 dirXZ = normalize(dir.xz + vec2(1e-5));
  vec2 sunXZ = normalize(uSunDir.xz + vec2(1e-5));
  float sunAzimuth = max(dot(dirXZ, sunXZ), 0.0);

  float sunsetGlow = pow(sunAzimuth, 2.2) * uSunsetFactor;
  skyCol += uSunColor * sunsetGlow * (0.34 * exp(-abs(y - 0.02) * 2.8) + 0.14 * smoothstep(0.18, -0.55, y));

  float sunVisible = smoothstep(0.0, 0.07, uSunDir.y);
  float sunCore = smoothstep(0.9970, 0.9992, sunDot) * 2.4;
  float sunHalo = pow(sunDot, 22.0) * (0.20 * uDayFactor + 0.55 * uSunsetFactor) + pow(sunDot, 130.0) * 1.15;
  float aboveHorizon = smoothstep(-0.04, 0.03, y);
  skyCol += uSunColor * (sunCore + sunHalo) * sunVisible * aboveHorizon;

  // 3) Night Sky Showpiece: Crisp Full Moon + Milky Way + Aurora Borealis + 3-tier Stars + Shooting Stars!
  if (uNightFactor > 0.0001) {
    float moonDot = max(dot(dir, uMoonDir), 0.0);
    float moonVisible = smoothstep(0.0, 0.04, uMoonDir.y);
    // Crisp glowing Full Moon disk (clean tight silver halo, NO foggy washout across the sky!)
    float moonDisk = smoothstep(0.9984, 0.9991, moonDot);
    float maria = 0.80 + 0.20 * vnoise((dir.xy - uMoonDir.xy) * 58.0);
    vec3 moonOrb = vec3(0.90, 0.96, 1.0) * moonDisk * maria * 3.0;
    vec3 moonHalo = vec3(0.45, 0.72, 1.0) * (pow(moonDot, 28.0) * 0.16 + pow(moonDot, 180.0) * 0.72);
    vec3 moonGlow = (moonOrb + moonHalo) * moonVisible * aboveHorizon;

    vec3 milky = computeMilkyWay(dir, y);
    vec3 aurora = computeAurora(dir, y);
    vec3 stars = computeStarfield(dir, y);
    vec3 meteor = computeShootingStar(vUv);

    skyCol += (moonGlow + milky + aurora + stars + meteor) * uNightFactor;
  }

  // 4) Crisp Sculpted 3D Volumetric Cumulus Clouds receding cleanly to the horizon
  if (y > 0.005) {
    float horizFade = smoothstep(0.006, mix(0.038, 0.068, uNightFactor), y);
    vec3 cloudAccum = vec3(0.0);
    float transmittance = 1.0;

    const int STEPS = 8;
    // Strictly continuous cloud self-shadow vector (smoothly blends sun -> moon by uNightFactor, ZERO snap!)
    vec2 sunStepUv = uSunDir.xz / max(abs(uSunDir.y) + 0.5, 0.5) * 0.30;
    vec2 moonStepUv = uMoonDir.xz / max(abs(uMoonDir.y) + 0.5, 0.5) * 0.30;
    vec2 lightStepUv = mix(sunStepUv, moonStepUv, uNightFactor);
    float moonDotC = max(dot(dir, uMoonDir), 0.0);

    for (int i = 0; i < STEPS; i++) {
      float frac = (float(i) + 0.5) / float(STEPS);
      float slabH = mix(0.68, 1.24, frac);
      vec2 cloudUv = dir.xz * (slabH / max(y, 0.022)) * 0.52;

      float dens = cumulusDensity(cloudUv, frac);
      if (dens > 0.004) {
        float shadowDens = cumulusDensity(cloudUv + lightStepUv, clamp(frac + 0.28, 0.0, 1.0));
        float lightTrans = exp(-shadowDens * 1.95);
        float heightShade = smoothstep(0.04, 0.82, frac);
        float litFactor = clamp(lightTrans * 0.45 + heightShade * 0.60, 0.0, 1.0);

        vec3 cCol = mix(uCloudShadow, uCloudLit, litFactor);
        float silver = pow(sunDot, 5.0) * (0.24 * uDayFactor + 0.62 * uSunsetFactor) * (1.0 - dens * 0.42);
        cCol += uSunColor * silver;
        if (uNightFactor > 0.0001) {
          float moonSilver = (0.25 + 0.75 * pow(moonDotC, 4.0)) * (1.0 - dens * 0.5) * heightShade;
          cCol += vec3(0.28, 0.48, 0.78) * moonSilver * 0.48 * uNightFactor;
          cCol += vec3(0.05, 0.20, 0.22) * (1.0 - heightShade) * 0.24 * uNightFactor;
        }

        float stepAlpha = (1.0 - exp(-dens * mix(0.92, 0.68, uNightFactor))) * horizFade;
        cloudAccum += transmittance * cCol * stepAlpha;
        transmittance *= (1.0 - stepAlpha);
        if (transmittance < 0.02) break;
      }
    }

    float aerialK = mix(0.034, 0.058, uNightFactor);
    float aerialDist = exp(-aerialK / max(y, 0.015));
    float cloudOpacity = 1.0 - transmittance;
    vec3 foggedCloud = mix(uSkyHorizon * cloudOpacity, cloudAccum, 0.16 + 0.84 * aerialDist);
    skyCol = skyCol * transmittance + foggedCloud;
  }

  gl_FragColor = vec4(skyCol, 1.0);
}
`;

export function createSkyMaterial(shared: SharedLightingUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uInvProj: { value: new THREE.Matrix4() },
      uInvView: { value: new THREE.Matrix4() },
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uMoonDir: shared.uMoonDir,
      uDayFactor: shared.uDayFactor,
      uSunsetFactor: shared.uSunsetFactor,
      uNightFactor: shared.uNightFactor,
      uSkyZenith: shared.uSkyZenith,
      uSkyHorizon: shared.uSkyHorizon,
      uSkyVoid: shared.uSkyVoid,
      uCloudLit: shared.uCloudLit,
      uCloudShadow: shared.uCloudShadow,
      uSunColor: shared.uSunColor,
    },
  });
}
