import * as THREE from 'three';
import { LIGHTING_GLSL_COMMON, type SharedLightingUniforms } from './lightingChunk';

const WIND_GLSL = /* glsl */ `
vec3 computeWindOffset(vec3 worldPos, float weight, float time, float wobbleAmt) {
  if (weight <= 0.001) return vec3(0.0);
  float phase = worldPos.x * 1.4 + worldPos.z * 1.15 + worldPos.y * 0.7;
  float gust = sin(time * 1.45 + phase) * 0.65 + sin(time * 2.85 + phase * 1.9) * 0.35;
  float gustZ = cos(time * 1.25 + phase * 0.85) * 0.6 + sin(time * 2.3 + phase * 1.6) * 0.4;
  float sway = 0.032 * weight;
  vec3 off = vec3(gust * sway, -abs(gust) * sway * 0.14, gustZ * sway * 0.75);
  if (wobbleAmt > 0.001) {
    float w = sin(time * 22.0) * wobbleAmt * weight;
    off.x += w * 0.075;
    off.z += cos(time * 19.0) * wobbleAmt * weight * 0.055;
  }
  return off;
}
`;

const VERT = /* glsl */ `
attribute float aSway;
attribute float aAo;

uniform float uTime;
uniform float uWobble;
uniform float uGrowScale;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAo;
varying float vSway;

${WIND_GLSL}

void main() {
  vUv = uv;
  vAo = aAo;
  vSway = aSway;

  vec3 localPos = position;
  localPos.y *= uGrowScale;
  localPos.xz = (localPos.xz - 0.5) * mix(1.0, uGrowScale, 0.45) + 0.5;

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  wp.xyz += computeWindOffset(wp.xyz, aSway, uTime, uWobble);

  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAo;
varying float vSway;

uniform sampler2D uMap;
uniform float uTranslucency;
uniform float uGlowBoost;

${LIGHTING_GLSL_COMMON}

void main() {
  vec4 texel = texture2D(uMap, vUv);
  if (texel.a < 0.45) {
    discard;
  }

  vec3 albedo = texel.rgb;
  vec3 srgbSample = pow(max(texel.rgb, vec3(0.0)), vec3(1.0 / 2.2));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 faceN = gl_FrontFacing ? normalize(vWorldNormal) : -normalize(vWorldNormal);
  vec3 N = normalize(mix(faceN, vec3(0.0, 1.0, 0.0), 0.58));

  float shadow = sampleSoftShadow(vWorldPos, vec3(0.0, 1.0, 0.0), 1.35);

  // Rich BSL foliage shading: strong sunlit tops, crisp shaded base, lush backlit SSS translucency!
  float ndotl = clamp((dot(N, uLightDir) + 0.32) / 1.32, 0.0, 1.0);
  float backScatter = pow(clamp(dot(-V, uLightDir), 0.0, 1.0), 2.1) * uTranslucency;
  vec3 sss = albedo * uDirColor * uDirIntensity * (backScatter * (0.45 + 0.55 * shadow)) * (0.65 + 0.50 * vSway);

  vec3 direct = uDirColor * uDirIntensity * ndotl * mix(0.24, 1.0, shadow);

  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(uGroundAmbient, uSkyAmbient, hemi) * uAmbientIntensity * vAo * 1.08;

  vec3 pointLights = computePointLight(vWorldPos, N, uLanternPos, uLanternColor, uLanternIntensity, 0.85);
  float distL = length(uLanternPos - vWorldPos);
  float omniL = 1.0 / (1.0 + 0.36 * distL + 0.19 * distL * distL);
  pointLights += uLanternColor * uLanternIntensity * omniL * 0.36;
  pointLights += computePointLight(vWorldPos, N, uFurnacePos, uFurnaceColor, uFurnaceIntensity, 0.65);

  // Subtle cool silvery moonlight edge gleam on foliage at night!
  vec3 moonGleam = albedo * vec3(0.42, 0.70, 1.0) * (0.25 + 0.75 * shadow) * uNightFactor * 0.24 * (0.4 + 0.6 * vSway);
  vec3 color = albedo * (ambient + direct + pointLights) + sss + moonGleam;

  // Sunflower warm golden glow preserving crisp yellow petals and ochre center
  if (uGlowBoost > 0.001) {
    float yellowMask = smoothstep(0.50, 0.86, srgbSample.r) * smoothstep(0.42, 0.80, srgbSample.g) * (1.0 - smoothstep(0.32, 0.62, srgbSample.b));
    float centerWarm = smoothstep(0.26, 0.65, srgbSample.r) * (1.0 - yellowMask);
    float timeGlow = mix(0.85, 1.35, clamp(uSunsetFactor + uNightFactor, 0.0, 1.0));
    vec3 sunGlow = vec3(1.18, 0.86, 0.06) * yellowMask + vec3(0.88, 0.50, 0.05) * centerWarm * 0.52;
    color += sunGlow * uGlowBoost * timeGlow;
  }

  color = applyAerialFog(color, vWorldPos);
  gl_FragColor = vec4(color, 1.0);
}
`;

const DEPTH_VERT = /* glsl */ `
attribute float aSway;

uniform float uTime;
uniform float uWobble;
uniform float uGrowScale;

varying vec2 vUv;

${WIND_GLSL}

void main() {
  vUv = uv;
  vec3 localPos = position;
  localPos.y *= uGrowScale;
  localPos.xz = (localPos.xz - 0.5) * mix(1.0, uGrowScale, 0.45) + 0.5;

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  wp.xyz += computeWindOffset(wp.xyz, aSway, uTime, uWobble);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DEPTH_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uMap;
void main() {
  if (texture2D(uMap, vUv).a < 0.45) discard;
  gl_FragColor = vec4(1.0);
}
`;

export interface FoliageMaterialParams {
  map: THREE.Texture;
  shared: SharedLightingUniforms;
  translucency?: number;
  glowBoost?: number;
  side?: THREE.Side;
}

export interface FoliageMaterialPair {
  main: THREE.ShaderMaterial;
  depth: THREE.ShaderMaterial;
}

export function createFoliageMaterial(params: FoliageMaterialParams): FoliageMaterialPair {
  const uMap = { value: params.map };
  const uWobble = { value: 0.0 };
  const uGrowScale = { value: 1.0 };

  const main = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: params.side ?? THREE.DoubleSide,
    uniforms: {
      ...params.shared,
      uMap,
      uWobble,
      uGrowScale,
      uTranslucency: { value: params.translucency ?? 0.78 },
      uGlowBoost: { value: params.glowBoost ?? 0.0 },
    },
  });

  const depth = new THREE.ShaderMaterial({
    vertexShader: DEPTH_VERT,
    fragmentShader: DEPTH_FRAG,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: params.shared.uTime,
      uMap,
      uWobble,
      uGrowScale,
    },
  });

  return { main, depth };
}
