import * as THREE from 'three';

/**
 * 1) Occlusion pre-pass material:
 *    - Sky emitter renders bright radial light source around sun/moon
 *    - Scene blocks render pure black to carve volumetric light shafts!
 */
const OCCLUDE_VERT = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const OCCLUDE_FRAG = /* glsl */ `
precision mediump float;
void main() {
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
}
`;

export function createOccluderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: OCCLUDE_VERT,
    fragmentShader: OCCLUDE_FRAG,
    side: THREE.DoubleSide,
  });
}

/** Full-screen sky emitter rendered behind occluders for screen-space volumetric god rays */
const EMITTER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const EMITTER_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform vec2 uSunScreenPos;
uniform float uTime;
uniform float uSunVisibility;
uniform float uIsMoon;
uniform vec3 uGodRayColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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

void main() {
  if (uSunVisibility <= 0.0005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 d = vUv - uSunScreenPos;
  float dist = length(d);

  // Crisp directional volumetric ray-shaft spokes radiating DIRECTLY out of the Moon / Sun orb!
  // Zero foggy broad blob — sharp distinct pillars & clean dark sky between them!
  float angle = atan(d.y, d.x);
  float rayNoise1 = vnoise(vec2(angle * 7.5 + uTime * 0.025, 1.3));
  float rayNoise2 = vnoise(vec2(angle * 16.0 - uTime * 0.018, 4.7));
  float spokes = pow(smoothstep(0.32, 0.88, rayNoise1 * 0.68 + rayNoise2 * 0.32), mix(1.4, 2.2, uIsMoon));

  // Focus pillars cleanly downward toward the farm (below the moon/sun) so beams pour onto the island!
  float downDir = smoothstep(0.35, -0.35, normalize(d + vec2(1e-5)).y);
  float radialFalloff = exp(-dist * mix(2.2, 1.85, uIsMoon));
  float tightCore = exp(-dist * 10.5) * 0.85;

  float energy = tightCore + radialFalloff * spokes * (0.28 + 0.92 * downDir) * 0.95;
  vec3 col = uGodRayColor * energy * uSunVisibility;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createGodRayEmitterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: EMITTER_VERT,
    fragmentShader: EMITTER_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSunScreenPos: { value: new THREE.Vector2(0.22, 0.92) },
      uTime: { value: 0 },
      uSunVisibility: { value: 0.0 },
      uIsMoon: { value: 0.0 },
      uGodRayColor: { value: new THREE.Color(0xffd29e) },
    },
  });
}

/**
 * 2) Screen-space Radial Volumetric Blur Pass (36 samples + interleaved noise jitter)
 */
const RADIAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const RADIAL_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uOcclusionMap;
uniform vec2 uSunScreenPos;
uniform float uDensity;
uniform float uWeight;
uniform float uDecay;
uniform float uExposure;

float ign(vec2 p) {
  vec3 m = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(m.z * fract(dot(p, m.xy)));
}

void main() {
  const int SAMPLES = 36;
  vec2 delta = (vUv - uSunScreenPos) * (uDensity / float(SAMPLES));
  // Clamp max step length so rays stay silky smooth even when sun is off-screen
  float maxStep = 0.022;
  float stepLen = length(delta);
  if (stepLen > maxStep) {
    delta *= maxStep / stepLen;
  }

  float jitter = ign(gl_FragCoord.xy);
  vec2 coord = vUv - delta * jitter;

  vec3 accum = vec3(0.0);
  float illumDecay = 1.0;

  for (int i = 0; i < SAMPLES; i++) {
    coord -= delta;
    vec2 clamped = clamp(coord, vec2(0.002), vec2(0.998));
    vec3 s = texture2D(uOcclusionMap, clamped).rgb;
    accum += s * illumDecay * uWeight;
    illumDecay *= uDecay;
  }

  gl_FragColor = vec4(accum * uExposure, 1.0);
}
`;

export function createGodRayBlurMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: RADIAL_VERT,
    fragmentShader: RADIAL_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uOcclusionMap: { value: null },
      uSunScreenPos: { value: new THREE.Vector2(0.22, 0.92) },
      uDensity: { value: 0.96 },
      uWeight: { value: 0.062 },
      uDecay: { value: 0.962 },
      uExposure: { value: 0.72 },
    },
  });
}

/**
 * 3) 3D Diagonal Volumetric Light Shafts gently crossing the diorama
 */
const SHAFT_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHAFT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform float uTime;
uniform vec3 uColor;
uniform float uStrength;
uniform float uSeed;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 41.3);
  return fract(p.x * p.y);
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

void main() {
  // Soft beam envelope along length (vUv.y) and width (vUv.x)
  float across = sin(vUv.x * 3.14159265);
  across = pow(max(across, 0.0), 1.8);
  float along = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.15, vUv.y);

  // Subtle multi-strand atmospheric shaft striations slowly drifting like sunlit haze
  float streak1 = vnoise(vec2(vUv.x * 6.0 + uSeed * 7.3 + uTime * 0.05, vUv.y * 1.4 - uTime * 0.08));
  float streak2 = vnoise(vec2(vUv.x * 13.0 - uTime * 0.03 + uSeed * 3.1, vUv.y * 2.2));
  float bands = 0.45 + 0.55 * smoothstep(0.25, 0.85, streak1 * 0.7 + streak2 * 0.3);

  // View-angle fade so grazing planes never look like flat cards
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFade = pow(abs(dot(normalize(vWorldNormal), V)), 0.8);

  float alpha = across * along * bands * viewFade * uStrength;
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;

/**
 * 4) Tall Volumetric Pillars of Moonlight descending from the starry sky onto the island
 *    - Smooth cylindrical cross-section falloff (reads as genuine 3D volumetric columns, never flat cards)
 *    - Animated ethereal curtain striations + soft silver-cyan mist scatter
 */
const MOON_PILLAR_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOON_PILLAR_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform float uTime;
uniform vec3 uColor;
uniform float uStrength;
uniform float uSeed;

float hash21M(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 41.3);
  return fract(p.x * p.y);
}

float vnoiseM(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21M(i), hash21M(i + vec2(1.0, 0.0)), u.x),
    mix(hash21M(i + vec2(0.0, 1.0)), hash21M(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  // Smooth volumetric cylinder profile across width (bright crisp core, silky edges)
  float xSin = max(sin(vUv.x * 3.14159265), 0.0);
  float across = pow(xSin, 2.2) * 0.72 + pow(xSin, 6.0) * 0.45;

  // Descending pillar envelope: luminous entering from upper night sky, softly pooling onto the farm!
  float bottomPool = smoothstep(0.0, 0.24, vUv.y);
  float topFade = smoothstep(1.0, 0.52, vUv.y);
  float along = bottomPool * (0.45 + 0.55 * topFade);

  // Delicate shimmering vertical moonlight filaments slowly drifting downward like stardust mist
  float ray1 = vnoiseM(vec2(vUv.x * 7.5 + uSeed * 5.3 + uTime * 0.04, vUv.y * 1.1 + uTime * 0.06));
  float ray2 = vnoiseM(vec2(vUv.x * 16.0 - uTime * 0.03 + uSeed * 2.7, vUv.y * 1.8 + uTime * 0.09));
  float filaments = 0.55 + 0.45 * smoothstep(0.22, 0.85, ray1 * 0.65 + ray2 * 0.35);

  // Gentle breathing pulse
  float breath = 0.90 + 0.10 * sin(uTime * 0.75 + uSeed * 4.1);

  // View-angle fade so grazing cards stay seamlessly volumetric
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFade = pow(abs(dot(normalize(vWorldNormal), V)), 0.75);

  // Subtle vertical tint: luminous silver-white core, icy sapphire-cyan misty edges
  vec3 col = mix(uColor, vec3(0.86, 0.95, 1.0), pow(xSin, 4.0) * 0.48);

  float alpha = across * along * filaments * breath * viewFade * uStrength;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export function createMoonPillarMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: MOON_PILLAR_VERT,
    fragmentShader: MOON_PILLAR_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x7cbcff) },
      uStrength: { value: 0.0 },
      uSeed: { value: seed },
    },
  });
}

/**
 * 5) Soft volumetric warm-orange Lantern Glow Aura billboard sprite
 */
const AURA_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mvCenter.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const AURA_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uColor;
uniform float uStrength;
void main() {
  vec2 d = (vUv - 0.5) * 2.0;
  float r = length(d);
  if (r > 1.0) discard;
  float halo = exp(-r * r * 5.2) * (1.0 - r);
  float core = exp(-r * r * 18.0) * 0.45;
  vec3 col = mix(uColor, vec3(1.0, 0.85, 0.42), core);
  float a = (halo + core) * uStrength;
  gl_FragColor = vec4(col * a, a);
}
`;

export function createLanternAuraMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: AURA_VERT,
    fragmentShader: AURA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSize: { value: 1.85 },
      uColor: { value: new THREE.Color(0xff6b14) },
      uStrength: { value: 0.45 },
    },
  });
}

export function createLightShaftMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SHAFT_VERT,
    fragmentShader: SHAFT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xffe0b2) },
      uStrength: { value: 0.08 },
      uSeed: { value: seed },
    },
  });
}
