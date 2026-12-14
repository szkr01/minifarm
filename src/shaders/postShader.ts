import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** 1) Soft HDR Bloom Prefilter (lower threshold + soft knee for dreamy BSL/Complementary highlight halation!) */
const PREFILTER_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uInput;
uniform float uThreshold;
uniform float uSoftKnee;

void main() {
  vec3 c = texture2D(uInput, vUv).rgb;
  // Cap extreme sky brightness slightly in prefilter so lantern/sunflower/highlights bloom richly without blinding washout
  vec3 clamped = min(c, vec3(4.5));
  float br = max(clamped.r, max(clamped.g, clamped.b));
  float knee = uThreshold * uSoftKnee;
  float soft = br - uThreshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = soft * soft / max(4.0 * knee + 0.00001, 0.00001);
  float contrib = max(soft, br - uThreshold) / max(br, 0.00001);
  gl_FragColor = vec4(clamped * contrib, 1.0);
}
`;

/** 2) Dual-Kawase Downsample Blur */
const DOWNSAMPLE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uInput;
uniform vec2 uTexelSize;

void main() {
  vec2 hp = uTexelSize * 0.5;
  vec3 sum = texture2D(uInput, vUv).rgb * 4.0;
  sum += texture2D(uInput, vUv - hp).rgb;
  sum += texture2D(uInput, vUv + hp).rgb;
  sum += texture2D(uInput, vUv + vec2(hp.x, -hp.y)).rgb;
  sum += texture2D(uInput, vUv - vec2(hp.x, -hp.y)).rgb;
  gl_FragColor = vec4(sum / 8.0, 1.0);
}
`;

/** 3) Dual-Kawase Upsample Blur */
const UPSAMPLE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uInput;
uniform sampler2D uBase;
uniform vec2 uTexelSize;
uniform float uBlend;

void main() {
  vec2 hp = uTexelSize * 0.5;
  vec3 sum = vec3(0.0);
  sum += texture2D(uInput, vUv + vec2(-hp.x * 2.0, 0.0)).rgb;
  sum += texture2D(uInput, vUv + vec2(-hp.x, hp.y)).rgb * 2.0;
  sum += texture2D(uInput, vUv + vec2(0.0, hp.y * 2.0)).rgb;
  sum += texture2D(uInput, vUv + vec2(hp.x, hp.y)).rgb * 2.0;
  sum += texture2D(uInput, vUv + vec2(hp.x * 2.0, 0.0)).rgb;
  sum += texture2D(uInput, vUv + vec2(hp.x, -hp.y)).rgb * 2.0;
  sum += texture2D(uInput, vUv + vec2(0.0, -hp.y * 2.0)).rgb;
  sum += texture2D(uInput, vUv + vec2(-hp.x, -hp.y)).rgb * 2.0;
  vec3 up = sum / 12.0;
  vec3 base = texture2D(uBase, vUv).rgb;
  gl_FragColor = vec4(base + up * uBlend, 1.0);
}
`;

/**
 * 4) BSL / Complementary Warm Filmic Composite:
 *    - Clean creamy pastel sky highlights (NO dingy gray compression & NO dirty corner vignette in day/sunset!)
 *    - Velvety warm sunlit contrast + rich deep shadows
 *    - Silky bloom halo on lantern, sunflower, bright edges, and volumetric god rays
 */
const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uSceneMap;
uniform sampler2D uBloomMap;
uniform sampler2D uGodRayMap;
uniform float uBloomStrength;
uniform float uGodRayStrength;
uniform float uExposure;
uniform float uDayFactor;
uniform float uSunsetFactor;
uniform float uNightFactor;

vec3 bslFilmic(vec3 x) {
  // Smooth cinematic curve with generous clean white rolloff (preserves luminous pastel skies!)
  vec3 a = x * (x + 0.0245786) - 0.000090537;
  vec3 b = x * (0.983729 * x + 0.4329510) + 0.238081;
  return clamp(a / b, 0.0, 1.0);
}

float ditherHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) - 0.5;
}

void main() {
  vec3 hdr = texture2D(uSceneMap, vUv).rgb;
  vec3 bloom = texture2D(uBloomMap, vUv).rgb;
  vec3 godRays = texture2D(uGodRayMap, vUv).rgb;

  vec3 col = hdr + bloom * uBloomStrength + godRays * uGodRayStrength;
  col *= uExposure;

  // BSL/Complementary warm-pastel color balance
  vec3 dayGrade = vec3(1.03, 0.99, 0.96);
  vec3 sunsetGrade = vec3(1.07, 0.97, 0.91);
  vec3 nightGrade = vec3(0.94, 0.99, 1.06);
  vec3 grade = mix(dayGrade, sunsetGrade, uSunsetFactor);
  grade = mix(grade, nightGrade, uNightFactor);
  col *= grade;

  // Smooth filmic tone mapping (high headroom so bright sky stays clean creamy pastel, not gray!)
  col = bslFilmic(col * 1.15);

  // Lush saturation lift for vibrant greens & warm golden wheat
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, mix(1.12, 1.06, uNightFactor));

  // Only a whisper of vignette at night (ZERO murky gray corners during day/sunset!)
  vec2 centered = vUv - 0.5;
  float vigAmt = mix(0.03, 0.18, uNightFactor);
  col *= clamp(1.0 - dot(centered, centered) * vigAmt, 0.85, 1.0);

  // Linear -> sRGB + blue-noise-like dither
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  col += ditherHash(gl_FragCoord.xy) / 255.0;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export function createBloomPrefilterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: PREFILTER_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uInput: { value: null },
      uThreshold: { value: 0.65 },
      uSoftKnee: { value: 0.72 },
    },
  });
}

export function createDownsampleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: DOWNSAMPLE_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uInput: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    },
  });
}

export function createUpsampleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: UPSAMPLE_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uInput: { value: null },
      uBase: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
      uBlend: { value: 0.74 },
    },
  });
}

export function createCompositeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSceneMap: { value: null },
      uBloomMap: { value: null },
      uGodRayMap: { value: null },
      uBloomStrength: { value: 0.45 },
      uGodRayStrength: { value: 0.45 },
      uExposure: { value: 1.0 },
      uDayFactor: { value: 1.0 },
      uSunsetFactor: { value: 0.0 },
      uNightFactor: { value: 0.0 },
    },
  });
}
