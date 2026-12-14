import * as THREE from 'three';
import { LIGHTING_GLSL_COMMON, type SharedLightingUniforms } from './lightingChunk';

const VERT = /* glsl */ `
attribute float aAo;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vAo;

void main() {
  vUv = uv;
  vAo = aAo;
  vec4 wp = modelMatrix * vec4(position, 1.0);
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

uniform sampler2D uMap;
uniform float uAlphaTest;
uniform float uSpecStrength;
uniform float uRoughness;
uniform float uBumpStrength;
uniform float uSoilMode; // 1.0 on tilled farmland -> crisp matte loamy furrow depth, zero gloss
/** 0 = standard block, 1 = lantern (warm emissive glass), 2 = lit furnace (warm fire core) */
uniform int uEmissiveMode;
uniform float uEmissiveStrength;

${LIGHTING_GLSL_COMMON}

/** Oren-Nayar rough diffuse model: authentic matte earthy soil, dirt, sand, and stone! */
float orenNayarDiffuse(vec3 N, vec3 L, vec3 V, float roughness) {
  float ndl = max(dot(N, L), 0.0);
  if (ndl <= 0.0) return 0.0;
  float ndv = max(dot(N, V), 0.0);
  float sigma2 = roughness * roughness;
  float A = 1.0 - 0.5 * (sigma2 / (sigma2 + 0.33));
  float B = 0.45 * (sigma2 / (sigma2 + 0.09));

  vec3 lPerp = L - N * ndl;
  vec3 vPerp = V - N * ndv;
  float lenL = length(lPerp);
  float lenV = length(vPerp);
  float cosPhi = (lenL > 1e-4 && lenV > 1e-4) ? max(dot(lPerp, vPerp) / (lenL * lenV), 0.0) : 0.0;

  float sinAlpha = sqrt(max(1.0 - min(ndl, ndv) * min(ndl, ndv), 0.0));
  float tanBeta = sqrt(max(1.0 - max(ndl, ndv) * max(ndl, ndv), 0.0)) / max(max(ndl, ndv), 0.05);
  return ndl * (A + B * cosPhi * sinAlpha * tanBeta);
}

void main() {
  vec4 texel = texture2D(uMap, vUv);
  if (uAlphaTest > 0.0 && texel.a < uAlphaTest) {
    discard;
  }

  vec3 albedo = texel.rgb;
  vec3 srgbSample = pow(max(texel.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  float pixelLum = dot(srgbSample, vec3(0.299, 0.587, 0.114));

  vec3 geomN = normalize(vWorldNormal);
  vec3 N = geomN;
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Subtle pixel relief ONLY on wood/stone (strictly 0 on dirt, farmland, sand, grass so soil sides stay clean & flat!)
  if (uBumpStrength > 0.001) {
    vec2 stepUv = vec2(1.0 / 16.0);
    vec3 tX = pow(max(texture2D(uMap, clamp(vUv + vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb, vec3(0.0)), vec3(1.0 / 2.2));
    vec3 tY = pow(max(texture2D(uMap, clamp(vUv + vec2(0.0, stepUv.y), 0.0, 1.0)).rgb, vec3(0.0)), vec3(1.0 / 2.2));
    float hX = dot(tX, vec3(0.299, 0.587, 0.114));
    float hY = dot(tY, vec3(0.299, 0.587, 0.114));
    vec3 dp1 = dFdx(vWorldPos);
    vec3 dp2 = dFdy(vWorldPos);
    vec2 duv1 = dFdx(vUv);
    vec2 duv2 = dFdy(vUv);
    float det = duv1.x * duv2.y - duv1.y * duv2.x;
    if (abs(det) > 1e-6) {
      vec3 T = normalize((dp1 * duv2.y - dp2 * duv1.y) / det);
      vec3 B = normalize((-dp1 * duv2.x + dp2 * duv1.x) / det);
      N = normalize(N - (T * (hX - pixelLum) + B * (hY - pixelLum)) * uBumpStrength);
    }
  }

  // Earthy tilled-soil furrow contrast strictly on moist farmland top
  if (uSoilMode > 0.5) {
    float microCavity = mix(0.76, 1.12, smoothstep(0.14, 0.44, pixelLum));
    albedo *= vec3(1.10, 1.02, 0.92) * microCavity;
  }

  // 16-tap Vogel-disk soft PCF shadow + subtle moving cloud shadow
  float shadow = sampleSoftShadow(vWorldPos, geomN, 1.0);

  // Clean matte Oren-Nayar directional Sun / Moon lighting
  float diff = orenNayarDiffuse(N, uLightDir, V, uRoughness);
  float mcShade = geomN.y > 0.5 ? 1.0 : (geomN.y < -0.5 ? 0.62 : (abs(geomN.z) > 0.5 ? 0.92 : 0.78));
  vec3 direct = uDirColor * uDirIntensity * diff * shadow;

  // Baked voxel AO + hemisphere Sky/Ground ambient
  float hemi = geomN.y * 0.5 + 0.5;
  float aoPower = mix(0.62, 1.0, vAo);
  vec3 ambient = mix(uGroundAmbient, uSkyAmbient, hemi) * uAmbientIntensity * mcShade * aoPower;

  // Gentle warm sunlight fill bounce during daytime
  vec3 bounce = uDirColor * uDirIntensity * 0.055 * vAo * (0.4 + 0.6 * hemi) * uDayFactor;

  // Bright warm golden-orange Lantern & Lit Furnace point lights
  vec3 lanternLight = computePointLight(vWorldPos, N, uLanternPos, uLanternColor, uLanternIntensity, 0.85);
  float distL = length(uLanternPos - vWorldPos);
  float omniL = 1.0 / (1.0 + 0.34 * distL + 0.18 * distL * distL);
  float rangeL = clamp(1.0 - distL / 8.5, 0.0, 1.0);
  lanternLight += uLanternColor * uLanternIntensity * omniL * rangeL * rangeL * 0.42 * vAo;

  vec3 furnaceLight = computePointLight(vWorldPos, N, uFurnacePos, uFurnaceColor, uFurnaceIntensity, 0.55);
  float distF = length(uFurnacePos - vWorldPos);
  float omniF = 1.0 / (1.0 + 0.52 * distF + 0.34 * distF * distF);
  float rangeF = clamp(1.0 - distF / 5.8, 0.0, 1.0);
  furnaceLight += uFurnaceColor * uFurnaceIntensity * omniF * rangeF * rangeF * 0.28 * vAo;

  vec3 pointLights = lanternLight + furnaceLight;

  // Specular ONLY on stone/metal (uSpecStrength > 0 — strictly ZERO on dirt, farmland, sand, grass, wood!)
  vec3 spec = vec3(0.0);
  if (uSpecStrength > 0.001) {
    vec3 H = normalize(uLightDir + V);
    float specPow = mix(18.0, 48.0, 1.0 - uRoughness);
    float specAmt = pow(max(dot(N, H), 0.0), specPow) * shadow * uSpecStrength;
    spec += uDirColor * specAmt * 0.22 * uDirIntensity;

    if (uLanternIntensity > 0.01) {
      vec3 toL = normalize(uLanternPos - vWorldPos);
      vec3 HL = normalize(toL + V);
      float lSpec = pow(max(dot(N, HL), 0.0), 30.0) / (1.0 + 0.45 * distL * distL);
      spec += uLanternColor * lSpec * uLanternIntensity * uSpecStrength * 0.32;
    }
  }

  // Zero fake grazing Fresnel rim glare on matte dirt/soil side walls!
  // Only a whisper of upward-facing moonlight sheen on top surfaces at night.
  vec3 topMoonTint = vec3(0.0);
  if (uNightFactor > 0.02 && geomN.y > 0.5) {
    topMoonTint = albedo * vec3(0.18, 0.32, 0.52) * shadow * uNightFactor * 0.22 * vAo;
  }

  vec3 color = albedo * (ambient + bounce + direct + pointLights) + spec + topMoonTint;

  // Selective HDR emissive glow for Lantern glass (luminous golden-orange!) & Lit Furnace fire
  if (uEmissiveMode == 1 && uEmissiveStrength > 0.001) {
    float lum = pixelLum;
    float warmth = clamp((srgbSample.r - srgbSample.b) * 1.9, 0.0, 1.0);
    float glassMask = smoothstep(0.38, 0.68, lum) * smoothstep(0.05, 0.30, warmth);
    float flicker = 0.94 + 0.06 * sin(uTime * 7.3) * sin(uTime * 11.1 + 1.2);
    // Warm amber-orange outer panes to luminous golden-yellow core (ZERO red/pink!)
    vec3 glowCol = mix(vec3(1.0, 0.50, 0.06), vec3(1.0, 0.88, 0.42), smoothstep(0.50, 0.96, lum));
    color = mix(color, glowCol * (4.5 * uEmissiveStrength * flicker), glassMask);
  } else if (uEmissiveMode == 2 && uEmissiveStrength > 0.001) {
    float warmth = clamp((srgbSample.r - srgbSample.b) * 2.2, 0.0, 1.0);
    float fireMask = smoothstep(0.36, 0.66, srgbSample.r) * smoothstep(0.20, 0.52, warmth);
    float flicker = 0.88 + 0.12 * sin(uTime * 13.7) * cos(uTime * 7.9);
    vec3 fireCol = mix(vec3(1.0, 0.40, 0.05), vec3(1.0, 0.88, 0.36), smoothstep(0.50, 0.92, srgbSample.g));
    color = mix(color, fireCol * (2.9 * uEmissiveStrength * flicker), fireMask);
  }

  color = applyAerialFog(color, vWorldPos);
  gl_FragColor = vec4(color, 1.0);
}
`;

export interface BlockMaterialParams {
  map: THREE.Texture;
  shared: SharedLightingUniforms;
  alphaTest?: number;
  specStrength?: number;
  roughness?: number;
  bumpStrength?: number;
  soilMode?: boolean;
  emissiveMode?: 0 | 1 | 2;
  emissiveStrength?: number;
  side?: THREE.Side;
}

export function createBlockMaterial(params: BlockMaterialParams): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: params.side ?? THREE.FrontSide,
    uniforms: {
      ...params.shared,
      uMap: { value: params.map },
      uAlphaTest: { value: params.alphaTest ?? 0.0 },
      uSpecStrength: { value: params.specStrength ?? 0.0 },
      uRoughness: { value: params.roughness ?? 0.85 },
      uBumpStrength: { value: params.bumpStrength ?? 0.0 },
      uSoilMode: { value: params.soilMode ? 1.0 : 0.0 },
      uEmissiveMode: { value: params.emissiveMode ?? 0 },
      uEmissiveStrength: { value: params.emissiveStrength ?? 1.0 },
    },
  });
}
