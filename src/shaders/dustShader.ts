import * as THREE from 'three';

const VERT = /* glsl */ `
attribute float aSeed;
attribute float aSize;
attribute float aSpeed;

uniform float uTime;
uniform float uPixelRatio;
uniform float uDayFactor;
uniform float uSunsetFactor;
uniform float uNightFactor;

varying float vAlpha;
varying float vFirefly;
varying float vPollen;

void main() {
  vec3 pos = position;
  float t = uTime * aSpeed + aSeed * 37.2;

  // Organic buoyant drift in gentle breeze around the floating island
  pos.x += sin(t * 0.62 + aSeed * 11.0) * 0.34 + cos(t * 0.25) * 0.16;
  pos.y += sin(t * 0.48 + aSeed * 19.0) * 0.24 + fract(uTime * 0.016 * aSpeed + aSeed) * 0.55 - 0.27;
  pos.z += cos(t * 0.54 + aSeed * 7.3) * 0.32;

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPos;

  float shimmer = 0.45 + 0.55 * sin(uTime * (1.4 + aSeed * 2.4) + aSeed * 43.0);
  float fireflyPulse = pow(max(sin(uTime * (1.0 + aSeed * 1.6) + aSeed * 29.0), 0.0), 2.2);

  // ~42% become lush glowing fireflies hovering around crops/sunflower/lantern at dusk & night!
  float nightAndDusk = clamp(uNightFactor + uSunsetFactor * 0.45, 0.0, 1.0);
  float isFirefly = step(0.58, aSeed) * nightAndDusk;
  vFirefly = isFirefly;
  vPollen = step(0.62, fract(aSeed * 17.3));

  // Rich sunlit dust motes & golden pollen during day/sunset; glowing fireflies + faint mist dust at night
  float baseAlpha = mix(0.46, 0.72, uSunsetFactor) * (1.0 - uNightFactor * 0.68);
  vAlpha = mix(baseAlpha * shimmer, 0.95 * (0.22 + 0.78 * fireflyPulse), isFirefly);

  float sizeScale = mix(1.0, 1.55, isFirefly);
  float distScale = 17.5 / max(-mvPos.z, 1.0);
  gl_PointSize = clamp(aSize * sizeScale * distScale * uPixelRatio, 1.8, 13.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;

uniform vec3 uSunColor;
uniform float uSunsetFactor;
uniform float uNightFactor;

varying float vAlpha;
varying float vFirefly;
varying float vPollen;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float soft = pow(1.0 - r, 2.1);
  float core = smoothstep(0.44, 0.0, r);

  // Sunlit cream dust + golden sunflower/wheat pollen in day/sunset; magical warm golden-lime fireflies at night!
  vec3 dustCol = mix(vec3(1.0, 0.96, 0.86), vec3(1.0, 0.86, 0.42), vPollen * 0.65);
  dustCol = mix(dustCol, vec3(1.0, 0.80, 0.46), uSunsetFactor * 0.7);
  dustCol = mix(dustCol, vec3(0.62, 0.82, 1.0), uNightFactor * (1.0 - vFirefly));

  vec3 fireflyCol = mix(vec3(1.75, 1.52, 0.48), vec3(1.35, 1.85, 0.65), vPollen * 0.55);

  vec3 col = mix(dustCol * (1.0 + 0.55 * uSunsetFactor), fireflyCol, vFirefly);
  float alpha = (soft * 0.66 + core * 0.58) * vAlpha;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export function createDustMotes(count = 220): THREE.Points {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);

  let s = 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let i = 0; i < count; i++) {
    // Rich cluster right around the floating farm, crops, sunflower, water & glowing lantern!
    positions[i * 3 + 0] = -0.15 + rand() * 4.35;
    positions[i * 3 + 1] = 0.95 + rand() * 2.95;
    positions[i * 3 + 2] = -0.15 + rand() * 3.35;
    seeds[i] = rand();
    sizes[i] = 1.55 + rand() * 2.55;
    speeds[i] = 0.34 + rand() * 0.62;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uDayFactor: { value: 1.0 },
      uSunsetFactor: { value: 0.0 },
      uNightFactor: { value: 0.0 },
      uSunColor: { value: new THREE.Color(0xfff4d4) },
    },
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 30;
  return pts;
}
