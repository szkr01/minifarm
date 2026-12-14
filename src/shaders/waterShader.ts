import * as THREE from 'three';
import { LIGHTING_GLSL_COMMON, type SharedLightingUniforms } from './lightingChunk';

const VERT = /* glsl */ `
uniform float uTime;
uniform vec4 uRipples[4];

varying vec2 vUv;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);

  // Subtle 3D physical surface undulation (clamped cleanly near walls so water stays sealed to trough!)
  float edgeX = min(wp.x - 1.0, 3.0 - wp.x);
  float edgeZ = min(wp.z - 1.0, 2.0 - wp.z);
  float edgeMask = smoothstep(0.0, 0.16, min(edgeX, edgeZ));

  float disp = sin(wp.x * 6.5 + wp.z * 3.5 + uTime * 1.8) * 0.009
             + sin(wp.x * 3.8 - wp.z * 7.2 + uTime * 2.2) * 0.007;

  // Interactive physical click wave lift!
  for (int i = 0; i < 4; i++) {
    float strength = uRipples[i].w;
    if (strength > 0.001) {
      float age = uTime - uRipples[i].z;
      if (age > 0.0 && age < 2.4) {
        float dist = length(wp.xz - uRipples[i].xy);
        float front = age * 1.45;
        float env = exp(-abs(dist - front) * 5.2) * exp(-age * 1.45) * strength;
        disp += sin((dist - front) * 24.0) * env * 0.028;
      }
    }
  }

  wp.y += disp * edgeMask;
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * Showpiece BSL / Complementary / SEUS-inspired Minecraft Water Shader:
 * - True Snell's Law ray-refracted underwater trough (analytically hits submerged dirt floor
 *   & sand/dirt basin walls, sampling pixel-crisp vanilla dirt.png & sand.png distorted by ripples!)
 * - Animated dual-layer Voronoi underwater light caustics dancing on the submerged floor & walls
 * - Physical Beer-Lambert depth absorption (crystal-clear turquoise edges -> deep sapphire-teal basin)
 * - Rich Schlick Fresnel reflecting live sky, cumulus clouds, night stars, aurora shimmer,
 *   sun/moon glints, glowing Lantern light column, and lit Furnace fire shimmer!
 * - Interactive concentric click ripples + glistening shoreline meniscus foam!
 */
const FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vWorldPos;

uniform sampler2D uDirtMap;
uniform sampler2D uSandMap;
uniform vec4 uRipples[4];
uniform vec3 uCloudLit;
uniform vec3 uCloudShadow;

${LIGHTING_GLSL_COMMON}

vec2 hash22W(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

/** Crisp bright animated Voronoi water caustic filaments! */
float causticPattern(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22W(n + g);
      o = 0.5 + 0.42 * sin(t * 1.35 + 6.2831 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float edge = sqrt(d2) - sqrt(d1);
  return pow(clamp(1.0 - edge * 2.35, 0.0, 1.0), 3.2);
}

float waterCaustics(vec2 p, float t) {
  float c1 = causticPattern(p * 3.1 + vec2(t * 0.22, -t * 0.14), t);
  float c2 = causticPattern(p * 4.4 - vec2(t * 0.17, t * 0.21) + 3.7, t * 1.15);
  return clamp((c1 * 0.65 + c2 * 0.55) * 1.35, 0.0, 1.5);
}

float waveHeight(vec2 p, float t) {
  // Multi-scale domain-warped Gerstner-like wavelets + silky capillary micro-ripples
  vec2 warp = vec2(
    vnoiseL(p * 2.6 + vec2(t * 0.24, -t * 0.18)),
    vnoiseL(p * 2.6 + vec2(-t * 0.21, t * 0.25) + 7.1)
  );
  vec2 q = p + (warp - 0.5) * 0.42;

  float w = 0.0;
  w += sin(q.x * 7.8 + q.y * 4.2 + t * 1.65) * 0.32;
  w += sin(q.x * 4.4 - q.y * 8.6 + t * 2.05) * 0.26;
  w += sin(q.x * 13.5 + q.y * 9.2 - t * 2.65) * 0.12;
  w += (vnoiseL(q * 6.2 + vec2(t * 0.50, t * 0.30)) - 0.5) * 0.48;
  w += (vnoiseL(q * 13.0 - vec2(t * 0.38, -t * 0.58)) - 0.5) * 0.22;

  // Interactive concentric expanding click ripples with wave-packet dispersion
  for (int i = 0; i < 4; i++) {
    float strength = uRipples[i].w;
    if (strength > 0.001) {
      float age = t - uRipples[i].z;
      if (age > 0.0 && age < 2.4) {
        float dist = length(p - uRipples[i].xy);
        float front = age * 1.45;
        float env = exp(-abs(dist - front) * 4.8) * exp(-age * 1.35) * strength;
        float secondary = exp(-abs(dist - front * 0.65) * 6.5) * exp(-age * 1.6) * strength * 0.5;
        w += (sin((dist - front) * 28.0) * env + sin((dist - front * 0.65) * 34.0) * secondary) * 1.65;
      }
    }
  }
  return w;
}

/** Live Sky + Cloud + Star + Aurora Reflection on water mirror */
vec3 sampleWaterReflection(vec3 R) {
  float y = max(R.y, 0.02);
  // Keep reflection rich & jewel-like (normalized down slightly from HDR sky)
  vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(clamp(y, 0.0, 1.0), 0.55)) * mix(0.46, 0.72, uNightFactor);

  // Reflected drifting clouds
  vec2 cuv = R.xz / (y + 0.16) * 1.15 + vec2(uTime * 0.03, uTime * 0.01);
  float c = vnoiseL(cuv * 1.5) * 0.65 + vnoiseL(cuv * 3.2) * 0.35;
  float mask = smoothstep(0.46, 0.72, c) * smoothstep(0.02, 0.22, y);
  sky = mix(sky, mix(uCloudShadow, uCloudLit, 0.75) * mix(0.50, 0.85, uNightFactor), mask * 0.78);

  // Reflected twinkling stars & ethereal emerald-cyan aurora shimmer on night water!
  if (uNightFactor > 0.05) {
    vec2 starCell = floor(R.xz * 26.0 / (y + 0.25));
    float sr = hash21L(starCell);
    if (sr > 0.945) {
      float tw = 0.55 + 0.45 * sin(uTime * 3.5 + sr * 90.0);
      sky += vec3(0.82, 0.92, 1.0) * smoothstep(0.945, 0.995, sr) * tw * 1.1 * uNightFactor;
    }
    float aurWave = exp(-abs(sin(R.x * 4.5 + uTime * 0.35 + vnoiseL(R.xz * 2.5) * 2.2)) * 3.5);
    sky += vec3(0.12, 0.68, 0.58) * aurWave * 0.28 * uNightFactor;
  }

  float sunDot = max(dot(R, uSunDir), 0.0);
  sky += uSunColor * pow(sunDot, 14.0) * (0.40 * uDayFactor + 0.85 * uSunsetFactor);
  return sky;
}

/**
 * Analytically traces the Snell-refracted ray inside the 2x1 water trough (x:[1,3], z:[1,2], y:[0.08, 0.875])
 * to render the actual submerged vanilla dirt floor, sand wall, and dancing underwater caustics!
 */
vec3 computeRefractedUnderwater(vec3 surfPos, vec3 refrDir, float shadow) {
  float tMin = 100.0;
  int hitFace = 0; // 0 = floor, 1 = -X(dirt), 2 = +X(dirt), 3 = -Z(sand/dirt), 4 = +Z(dirt)

  // Floor at y = 0.08
  if (refrDir.y < -1e-4) {
    float tFloor = (0.08 - surfPos.y) / refrDir.y;
    if (tFloor > 0.0 && tFloor < tMin) { tMin = tFloor; hitFace = 0; }
  }
  // West wall x = 1.0
  if (refrDir.x < -1e-4) {
    float tx0 = (1.0 - surfPos.x) / refrDir.x;
    if (tx0 > 0.0 && tx0 < tMin) { tMin = tx0; hitFace = 1; }
  }
  // East wall x = 3.0
  if (refrDir.x > 1e-4) {
    float tx1 = (3.0 - surfPos.x) / refrDir.x;
    if (tx1 > 0.0 && tx1 < tMin) { tMin = tx1; hitFace = 2; }
  }
  // North wall z = 1.0 (Sand at x in [1,2], Dirt under Furnace at x in [2,3]!)
  if (refrDir.z < -1e-4) {
    float tz0 = (1.0 - surfPos.z) / refrDir.z;
    if (tz0 > 0.0 && tz0 < tMin) { tMin = tz0; hitFace = 3; }
  }
  // South wall z = 2.0
  if (refrDir.z > 1e-4) {
    float tz1 = (2.0 - surfPos.z) / refrDir.z;
    if (tz1 > 0.0 && tz1 < tMin) { tMin = tz1; hitFace = 4; }
  }

  vec3 hitPos = surfPos + refrDir * tMin;
  vec2 texUv;
  vec3 wallNormal = vec3(0.0, 1.0, 0.0);
  bool isSand = false;

  if (hitFace == 0) {
    texUv = fract(hitPos.xz);
    wallNormal = vec3(0.0, 1.0, 0.0);
  } else if (hitFace == 1) {
    texUv = vec2(fract(hitPos.z), clamp(hitPos.y, 0.0, 1.0));
    wallNormal = vec3(1.0, 0.0, 0.0);
  } else if (hitFace == 2) {
    texUv = vec2(fract(1.0 - hitPos.z), clamp(hitPos.y, 0.0, 1.0));
    wallNormal = vec3(-1.0, 0.0, 0.0);
  } else if (hitFace == 3) {
    texUv = vec2(fract(hitPos.x), clamp(hitPos.y, 0.0, 1.0));
    wallNormal = vec3(0.0, 0.0, 1.0);
    isSand = hitPos.x < 2.0;
  } else {
    texUv = vec2(fract(1.0 - hitPos.x), clamp(hitPos.y, 0.0, 1.0));
    wallNormal = vec3(0.0, 0.0, -1.0);
  }

  vec3 bedAlbedo = isSand ? texture2D(uSandMap, texUv).rgb : texture2D(uDirtMap, texUv).rgb;
  // Wet submerged dirt/sand is slightly darker & richer than dry blocks
  bedAlbedo *= isSand ? 0.84 : 0.72;

  // Underwater ambient + direct light + subtle damped lantern & furnace underwater spill (no radioactive glow!)
  float ndl = max(dot(wallNormal, uLightDir), 0.0);
  vec3 bedLight = mix(uGroundAmbient, uSkyAmbient, 0.5) * uAmbientIntensity * 0.68;
  bedLight += uDirColor * uDirIntensity * (0.28 + 0.72 * ndl) * shadow * 0.85;
  bedLight += computePointLight(hitPos, wallNormal, uLanternPos, uLanternColor, uLanternIntensity, 0.65) * 0.22;
  bedLight += computePointLight(hitPos, wallNormal, uFurnacePos, uFurnaceColor, uFurnaceIntensity, 0.6) * 0.45;

  // Animated dancing underwater caustics (continuous downward projection -> ZERO jump at dusk/dawn!)
  vec2 caustUv = hitPos.xz - vec2(0.16, 0.10) * hitPos.y;
  float caust = waterCaustics(caustUv, uTime);
  vec3 caustLight = uDirColor * uDirIntensity * shadow * (0.85 * uDayFactor + 0.65 * uSunsetFactor + 0.52 * uNightFactor);
  caustLight += uLanternColor * uLanternIntensity * 0.08;
  caustLight += uFurnaceColor * uFurnaceIntensity * 0.20;
  bedLight += caustLight * caust * (hitFace == 0 ? 1.1 : 0.65);

  vec3 refractedCol = bedAlbedo * bedLight;

  // Physical Beer-Lambert optical depth absorption: crystal turquoise-clear edges -> jewel sapphire-teal basin!
  float opticalDepth = clamp(tMin * 1.38, 0.0, 2.4);
  vec3 absorbDay = vec3(1.65, 0.48, 0.22);
  vec3 absorbSunset = vec3(1.38, 0.54, 0.30);
  vec3 absorbNight = vec3(1.52, 0.62, 0.28);
  vec3 absorb = mix(absorbDay, absorbSunset, uSunsetFactor);
  absorb = mix(absorb, absorbNight, uNightFactor);
  vec3 transmittance = exp(-opticalDepth * absorb);

  vec3 scatterDay = vec3(0.028, 0.24, 0.38) * (uAmbientIntensity * 1.05 + uDirIntensity * 0.34 * shadow);
  vec3 scatterSunset = vec3(0.045, 0.14, 0.28) * (uAmbientIntensity + uDirIntensity * 0.24);
  vec3 scatterNight = vec3(0.012, 0.058, 0.13) * (uAmbientIntensity + 0.24);
  vec3 volScatter = mix(scatterDay, scatterSunset, uSunsetFactor);
  volScatter = mix(volScatter, scatterNight, uNightFactor);
  volScatter += uFurnaceColor * uFurnaceIntensity * 0.014;

  return refractedCol * transmittance + volScatter * (1.0 - transmittance);
}

void main() {
  vec2 p = vWorldPos.xz;
  float eps = 0.018;
  float hC = waveHeight(p, uTime);
  float hX = waveHeight(p + vec2(eps, 0.0), uTime);
  float hZ = waveHeight(p + vec2(0.0, eps), uTime);

  // Expressive crisp wave normals for glossy liquid refraction & sparkle!
  vec3 N = normalize(vec3((hC - hX) * 0.11 / eps * 0.16, 1.0, (hC - hZ) * 0.11 / eps * 0.16));
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 R = reflect(-V, N);
  vec3 refrDir = refract(-V, N, 1.0 / 1.333);

  float shadow = sampleSoftShadow(vWorldPos, vec3(0.0, 1.0, 0.0), 1.0);

  // 1) Ray-refracted underwater dirt/sand trough + shimmering animated caustics + Beer-Lambert depth!
  vec3 underwater = computeRefractedUnderwater(vWorldPos, refrDir, shadow);

  // 2) Schlick Fresnel physical reflection (clear top-down view into caustics, mirror-like at grazing angles!)
  float cosTheta = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = mix(0.08, 0.92, pow(1.0 - cosTheta, 3.6));

  vec3 skyRefl = sampleWaterReflection(R);

  // Crisp glossy wave-crest highlight ribbons (signature Complementary/BSL water look!)
  float slopeMag = length(N.xz);
  float waveRibbon = smoothstep(0.055, 0.20, slopeMag) * smoothstep(0.04, 0.45, hC);
  vec3 streakTint = mix(vec3(0.62, 0.84, 1.0), uCloudLit * 0.65, 0.42);
  vec3 rippleHighlight = streakTint * waveRibbon * (0.42 * uDayFactor + 0.34 * uSunsetFactor + 0.22 * uNightFactor);

  // Subtle shoreline contact foam / crystalline meniscus rim
  float edgeX = min(vWorldPos.x - 1.0, 3.0 - vWorldPos.x);
  float edgeZ = min(vWorldPos.z - 1.0, 2.0 - vWorldPos.z);
  float shoreDist = min(edgeX, edgeZ);
  float foamNoise = vnoiseL(p * 14.0 + vec2(uTime * 0.4, -uTime * 0.3));
  float shoreFoam = (1.0 - smoothstep(0.0, 0.075, shoreDist)) * smoothstep(0.35, 0.78, foamNoise + hC * 0.35);

  vec3 col = mix(underwater, skyRefl, fresnel * 0.78) + rippleHighlight;

  // 3) Crisp Sun / Moon micro-glint sparkles on wavelet peaks
  vec3 H = normalize(uLightDir + V);
  float sunSpec = pow(max(dot(N, H), 0.0), 190.0) * shadow * uDirIntensity;
  float sunGlintBroad = pow(max(dot(N, H), 0.0), 42.0) * shadow * uDirIntensity * 0.14;
  col += uDirColor * (sunSpec * 1.65 + sunGlintBroad);

  // 4) Realistic crisp broken specular glints from Lantern & Lit Furnace on dark glassy ripples!
  //    (Physically Fresnel-weighted, sharp wave-facet reflections — NEVER a giant opaque yellow puddle!)
  vec3 toLantern = uLanternPos - vWorldPos;
  float lDist = length(toLantern);
  vec3 lDir = toLantern / max(lDist, 0.001);
  vec3 HL = normalize(lDir + V);
  // Subtle geometric line-of-sight softness near the Furnace/Composter corner (x ~ 2.5..3, z ~ 1.0..1.35)
  float lVis = smoothstep(0.0, 0.45, length(vWorldPos.xz - vec2(2.85, 1.12)));
  float lSpecCrisp = pow(max(dot(N, HL), 0.0), 165.0) / (1.0 + 0.38 * lDist * lDist);
  float lSpecSubtle = pow(max(dot(N, HL), 0.0), 38.0) / (1.0 + 0.55 * lDist * lDist);
  vec3 lanternRefl = uLanternColor * (lSpecCrisp * 1.45 + lSpecSubtle * 0.14) * uLanternIntensity * (0.35 + 0.65 * fresnel) * lVis;
  col += min(lanternRefl, vec3(1.4));

  if (uFurnaceIntensity > 0.01) {
    vec3 toFurn = uFurnacePos - vWorldPos;
    float fDist = length(toFurn);
    vec3 fDir = toFurn / max(fDist, 0.001);
    vec3 HF = normalize(fDir + V);
    float fSpecCrisp = pow(max(dot(N, HF), 0.0), 110.0) / (1.0 + 0.48 * fDist * fDist);
    float fSpecSoft = pow(max(dot(N, HF), 0.0), 26.0) / (1.0 + 0.65 * fDist * fDist);
    vec3 furnRefl = uFurnaceColor * (fSpecCrisp * 1.35 + fSpecSoft * 0.22) * uFurnaceIntensity * (0.4 + 0.6 * fresnel);
    col += min(furnRefl, vec3(1.5));
  }

  // Soft shoreline meniscus shimmer
  vec3 foamCol = mix(vec3(0.75, 0.90, 0.98), uLanternColor, 0.22 * uNightFactor);
  col += foamCol * shoreFoam * (0.26 * uDayFactor + 0.22 * uSunsetFactor + 0.16 * uNightFactor);

  col = applyAerialFog(col, vWorldPos);
  gl_FragColor = vec4(col, 0.98);
}
`;

export function createWaterMaterial(
  shared: SharedLightingUniforms,
  dirtTex: THREE.Texture,
  sandTex: THREE.Texture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...shared,
      uDirtMap: { value: dirtTex },
      uSandMap: { value: sandTex },
      uCloudLit: shared.uCloudLit,
      uCloudShadow: shared.uCloudShadow,
      uRipples: {
        value: [
          new THREE.Vector4(0, 0, -100, 0),
          new THREE.Vector4(0, 0, -100, 0),
          new THREE.Vector4(0, 0, -100, 0),
          new THREE.Vector4(0, 0, -100, 0),
        ],
      },
    },
  });
}
