import * as THREE from 'three';

export interface SharedLightingUniforms {
  uTime: { value: number };
  uLightDir: { value: THREE.Vector3 };
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uLightMatrix: { value: THREE.Matrix4 };
  uShadowMap: { value: THREE.Texture | null };
  uShadowTexelSize: { value: THREE.Vector2 };
  uDirColor: { value: THREE.Color };
  uDirIntensity: { value: number };
  uSkyAmbient: { value: THREE.Color };
  uGroundAmbient: { value: THREE.Color };
  uAmbientIntensity: { value: number };
  uDayFactor: { value: number };
  uSunsetFactor: { value: number };
  uNightFactor: { value: number };
  uLanternPos: { value: THREE.Vector3 };
  uLanternColor: { value: THREE.Color };
  uLanternIntensity: { value: number };
  uFurnacePos: { value: THREE.Vector3 };
  uFurnaceColor: { value: THREE.Color };
  uFurnaceIntensity: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uSkyVoid: { value: THREE.Color };
  uCloudLit: { value: THREE.Color };
  uCloudShadow: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
}

export function createSharedLightingUniforms(): SharedLightingUniforms {
  return {
    uTime: { value: 0 },
    uLightDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.4).normalize() },
    uLightMatrix: { value: new THREE.Matrix4() },
    uShadowMap: { value: null },
    uShadowTexelSize: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
    uDirColor: { value: new THREE.Color(0xfff0d6) },
    uDirIntensity: { value: 2.3 },
    uSkyAmbient: { value: new THREE.Color(0xdce6f5) },
    uGroundAmbient: { value: new THREE.Color(0x9e826d) },
    uAmbientIntensity: { value: 0.45 },
    uDayFactor: { value: 1.0 },
    uSunsetFactor: { value: 0.0 },
    uNightFactor: { value: 0.0 },
    uLanternPos: { value: new THREE.Vector3(3.5, 3.3, 0.5) },
    uLanternColor: { value: new THREE.Color(0xffa434) },
    uLanternIntensity: { value: 3.25 },
    uFurnacePos: { value: new THREE.Vector3(2.5, 1.32, 1.08) },
    uFurnaceColor: { value: new THREE.Color(0xff6b22) },
    uFurnaceIntensity: { value: 0.0 },
    uSkyZenith: { value: new THREE.Color(0xd8d7e0) },
    uSkyHorizon: { value: new THREE.Color(0xf4ebe8) },
    uSkyVoid: { value: new THREE.Color(0xf0e4e1) },
    uCloudLit: { value: new THREE.Color(0xffffff) },
    uCloudShadow: { value: new THREE.Color(0xd2c4c0) },
    uSunColor: { value: new THREE.Color(0xfff8e7) },
  };
}

/**
 * Shared GLSL helpers for ALL 3D world shaders:
 * - 16-tap Vogel-disk soft PCF shadows with normal-offset bias
 * - Subtle BSL/Complementary moving cloud shadow dappled across the farm
 * - Warm dynamic Lantern & Furnace point lights with soft Minecraft block-light wrap
 * - True distance aerial perspective & atmospheric Mie-scattered fog (harmonizing 3D island with sky!)
 */
export const LIGHTING_GLSL_COMMON = /* glsl */ `
uniform float uTime;
uniform vec3 uLightDir;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform mat4 uLightMatrix;
uniform sampler2D uShadowMap;
uniform vec2 uShadowTexelSize;
uniform vec3 uDirColor;
uniform float uDirIntensity;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
uniform float uAmbientIntensity;
uniform float uDayFactor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform vec3 uLanternPos;
uniform vec3 uLanternColor;
uniform float uLanternIntensity;
uniform vec3 uFurnacePos;
uniform vec3 uFurnaceColor;
uniform float uFurnaceIntensity;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyVoid;
uniform vec3 uSunColor;

float interleavedGradientNoise(vec2 p) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(p, magic.xy)));
}

float hash21L(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float vnoiseL(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21L(i), hash21L(i + vec2(1.0, 0.0)), u.x),
    mix(hash21L(i + vec2(0.0, 1.0)), hash21L(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

/** Gentle drifting cloud shadow modulation (signature BSL/Complementary shader realism!) */
float sampleCloudShadow(vec3 worldPos) {
  vec2 proj = worldPos.xz - uLightDir.xz * (worldPos.y / max(uLightDir.y, 0.25));
  vec2 uv = proj * 0.24 + vec2(uTime * 0.025, uTime * 0.01);
  float c = vnoiseL(uv) * 0.68 + vnoiseL(uv * 2.1 + 3.7) * 0.32;
  float shadowAmt = smoothstep(0.54, 0.82, c) * (0.38 * uDayFactor + 0.22 * uSunsetFactor);
  return 1.0 - shadowAmt;
}

float sampleSoftShadow(vec3 worldPos, vec3 worldNormal, float biasScale) {
  vec3 biasedPos = worldPos + worldNormal * (0.020 * biasScale) + uLightDir * (0.014 * biasScale);
  vec4 lsPos = uLightMatrix * vec4(biasedPos, 1.0);
  vec3 proj = lsPos.xyz / lsPos.w;
  proj = proj * 0.5 + 0.5;

  if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z > 1.0) {
    return 1.0;
  }

  float currentDepth = proj.z;
  float ndotl = max(dot(worldNormal, uLightDir), 0.0);
  float depthBias = mix(0.0018, 0.0005, ndotl) * biasScale;

  float rot = interleavedGradientNoise(gl_FragCoord.xy) * 6.2831853;
  float s = sin(rot);
  float c = cos(rot);
  mat2 rotMat = mat2(c, -s, s, c);

  float radius = mix(2.4, 4.4, uSunsetFactor) * uShadowTexelSize.x;
  float sum = 0.0;
  const float GOLDEN_ANGLE = 2.39996323;
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 16.0);
    float theta = fi * GOLDEN_ANGLE;
    vec2 offset = rotMat * (vec2(cos(theta), sin(theta)) * r * radius);
    float shadowDepth = texture2D(uShadowMap, proj.xy + offset).r;
    sum += (currentDepth - depthBias <= shadowDepth) ? 1.0 : 0.0;
  }
  return (sum / 16.0) * sampleCloudShadow(worldPos);
}

vec3 computePointLight(vec3 worldPos, vec3 N, vec3 lightPos, vec3 lightCol, float intensity, float wrap) {
  if (intensity <= 0.001) return vec3(0.0);
  vec3 toL = lightPos - worldPos;
  float dist = length(toL);
  vec3 L = toL / max(dist, 0.0001);
  float ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float atten = 1.0 / (1.0 + 0.26 * dist + 0.14 * dist * dist);
  float rangeFade = clamp(1.0 - dist / 8.8, 0.0, 1.0);
  return lightCol * intensity * ndl * atten * rangeFade * rangeFade;
}

/**
 * True BSL / Complementary atmospheric aerial fog & Mie sun inscattering on 3D geometry:
 * - Softly veils distant / sun-backlit edges of the floating island into the live sky atmosphere
 *   so the island sits physically inside the foggy void instead of looking pasted-on!
 */
vec3 applyAerialFog(vec3 color, vec3 worldPos) {
  vec3 toFrag = worldPos - cameraPosition;
  float dist = length(toFrag);
  vec3 rayDir = toFrag / max(dist, 0.0001);

  float sunDot = max(dot(rayDir, uSunDir), 0.0);
  float moonDot = max(dot(rayDir, uMoonDir), 0.0);

  // Subtle atmospheric aerial perspective + whisper of low floating-island mist
  float fogDensity = mix(0.028, 0.052, uSunsetFactor) + 0.016 * uNightFactor;
  float distFog = 1.0 - exp(-max(dist - 2.2, 0.0) * fogDensity);
  float lowMist =
    exp(-max(worldPos.y - 0.15, 0.0) * 1.45) *
    smoothstep(2.0, 4.6, dist) *
    mix(0.045, 0.065, clamp(uSunsetFactor + uNightFactor * 0.5, 0.0, 1.0));
  float fogAmt = clamp(distFog + lowMist, 0.0, 0.24);

  vec3 fogCol = mix(uSkyVoid, uSkyHorizon, 0.60);
  fogCol += uSunColor * pow(sunDot, 3.2) * uSunsetFactor * 0.34;
  fogCol += vec3(0.30, 0.50, 0.80) * pow(moonDot, 3.0) * uNightFactor * 0.16;

  return mix(color, fogCol, fogAmt);
}
`;
