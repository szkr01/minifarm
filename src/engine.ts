import * as THREE from 'three';
import { loadVanillaTextures } from './textures';
import { TimeOfDayController } from './timeOfDay';
import { createSharedLightingUniforms } from './shaders/lightingChunk';
import { createSkyMaterial } from './shaders/skyShader';
import {
  createOccluderMaterial,
  createGodRayEmitterMaterial,
  createGodRayBlurMaterial,
  createLightShaftMaterial,
  createMoonPillarMaterial,
  createLanternAuraMaterial,
} from './shaders/godRaysShader';
import { createDustMotes } from './shaders/dustShader';
import {
  createBloomPrefilterMaterial,
  createDownsampleMaterial,
  createUpsampleMaterial,
  createCompositeMaterial,
} from './shaders/postShader';
import { FarmDiorama, type HitboxMeta } from './world/diorama';
import { FarmParticles } from './gameplay/particles';
import { DroppedItemManager } from './gameplay/droppedItems';
import { FarmingController } from './gameplay/farming';
import { FarmAudio, type FarmAudioStatus } from './audio';
import { parseTimeInput, type InteractiveHit, type MiniFarmOptions, type TimeInput } from './types';

export interface MiniFarmInstance {
  canvas: HTMLCanvasElement;
  step: (nowMs?: number) => void;
  resize: (pixelWidth?: number, pixelHeight?: number) => void;
  destroy: () => void;
  setTime: (t: TimeInput) => void;
  setSound: (enabled: boolean) => void;
  setCameraOffset: (yawRad: number, pitchRad: number, zoom?: number) => void;
  resetCamera: () => void;
  getState: () => {
    time: number;
    camera: { yaw: number; pitch: number; zoom: number };
    plots: Array<{ crop: string | null; stage: number }>;
    sugarCaneHeight: number;
    composterLevel: number;
    furnaceLit: boolean;
    lanternOn: boolean;
    audio: FarmAudioStatus;
  };
}

const SHADOW_SIZE = 2048;

export async function createMiniFarm(
  container: HTMLElement,
  options: MiniFarmOptions = {}
): Promise<MiniFarmInstance> {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  container.appendChild(renderer.domElement);

  // Detect HDR HalfFloat render target support (standard in WebGL2)
  const gl = renderer.getContext();
  const supportsHalfFloat =
    renderer.capabilities.isWebGL2 &&
    (Boolean(gl.getExtension('EXT_color_buffer_float')) ||
      Boolean(gl.getExtension('EXT_color_buffer_half_float')));
  const hdrType = supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

  // Oblique fixed camera with bounded smooth orbit, zoom, and subtle hover parallax
  const camera = new THREE.PerspectiveCamera(90.2, 1, 0.1, 80);
  const pivot = new THREE.Vector3(1.92, 1.32, 1.50);
  const baseCamPos = new THREE.Vector3(0.312, 3.174, 4.138);
  const baseTargetPos = new THREE.Vector3(1.715, 1.298, 1.958);
  const relCam = baseCamPos.clone().sub(pivot);
  const relTarget = baseTargetPos.clone().sub(pivot);
  const baseRadius = relCam.length();
  const baseAzimuth = Math.atan2(relCam.x, relCam.z);
  const baseElevation = Math.asin(relCam.y / baseRadius);

  const MAX_YAW = 0.52; // ~±30° horizontal peek
  const MIN_PITCH = -0.20; // ~-11.5° lower peek toward horizon
  const MAX_PITCH = 0.28; // ~+16° higher top-down peek
  const MIN_ZOOM = 0.84;
  const MAX_ZOOM = 1.18;

  let targetYaw = 0;
  let targetPitch = 0;
  let targetZoom = 1.0;
  let currentYaw = 0;
  let currentPitch = 0;
  let currentZoom = 1.0;
  let hoverYawTarget = 0;
  let hoverPitchTarget = 0;
  let hoverYaw = 0;
  let hoverPitch = 0;

  const cameraTarget = new THREE.Vector3();
  const applyCameraPose = () => {
    const yaw = currentYaw + hoverYaw;
    const pitch = currentPitch + hoverPitch;
    const az = baseAzimuth + yaw;
    const el = THREE.MathUtils.clamp(baseElevation + pitch, 0.24, 0.98);
    const r = baseRadius * currentZoom;

    camera.position.set(
      pivot.x + r * Math.cos(el) * Math.sin(az),
      pivot.y + r * Math.sin(el),
      pivot.z + r * Math.cos(el) * Math.cos(az)
    );
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    cameraTarget.set(
      pivot.x + relTarget.x * cy + relTarget.z * sy,
      pivot.y + relTarget.y,
      pivot.z - relTarget.x * sy + relTarget.z * cy
    );
    camera.lookAt(cameraTarget);
    camera.updateMatrixWorld(true);
  };

  applyCameraPose();
  camera.updateProjectionMatrix();

  // Load block, item, and particle textures
  const textures = await loadVanillaTextures(options.assetBase);
  const shared = createSharedLightingUniforms();
  const initialTime = parseTimeInput(options.initialTime, 0.22);
  const timeCtrl = new TimeOfDayController(initialTime, options.cycleDuration ?? 165);
  const audio = new FarmAudio(options.sound ?? true, options.assetBase);

  // Main scene & sub-systems
  const scene = new THREE.Scene();
  const diorama = new FarmDiorama(textures, shared);
  const particles = new FarmParticles(textures, shared);
  const droppedItems = new DroppedItemManager(textures, shared, particles, audio);
  const farming = new FarmingController(diorama, particles, droppedItems, audio, timeCtrl);

  scene.add(diorama.root);
  scene.add(particles.root);
  scene.add(droppedItems.root);

  // Fullscreen procedural sky dome (volumetric clouds, stars, sun/moon, sunset scattering)
  const fsGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const skyScene = new THREE.Scene();
  const skyMat = createSkyMaterial(shared);
  skyScene.add(new THREE.Mesh(fsGeo, skyMat));

  // 3D diagonal volumetric sun shafts for day and sunset
  const shaftsGroup = new THREE.Group();
  const shaftMats: THREE.ShaderMaterial[] = [];
  const shaftSpecs = [
    { pos: [0.85, 2.35, 0.75], w: 1.85, h: 4.4, rotY: 0.45, seed: 1.1 },
    { pos: [2.15, 2.55, 1.25], w: 2.15, h: 4.6, rotY: 0.35, seed: 2.7 },
    { pos: [3.05, 2.85, 0.85], w: 1.75, h: 4.3, rotY: 0.55, seed: 4.3 },
    { pos: [1.55, 2.05, 1.85], w: 1.9, h: 4.0, rotY: 0.42, seed: 6.1 },
  ];
  for (const s of shaftSpecs) {
    const geo = new THREE.PlaneGeometry(s.w, s.h);
    const mat = createLightShaftMaterial(s.seed);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(s.pos[0], s.pos[1], s.pos[2]);
    mesh.rotation.y = s.rotY;
    mesh.renderOrder = 26;
    shaftsGroup.add(mesh);
    shaftMats.push(mat);
  }
  scene.add(shaftsGroup);

  // 3D volumetric pillars of moonlight aligned toward the live moon direction
  const moonPillarsGroup = new THREE.Group();
  const moonPillarMats: THREE.ShaderMaterial[] = [];
  const moonPillarTargets = [
    { target: new THREE.Vector3(0.55, 1.65, 0.65), w: 1.05, h: 6.8, seed: 1.3 }, // Sunflower & Carrots
    { target: new THREE.Vector3(1.85, 1.15, 1.45), w: 1.45, h: 7.4, seed: 2.9 }, // Water trough & center farm!
    { target: new THREE.Vector3(2.45, 1.35, 2.05), w: 1.10, h: 6.6, seed: 4.7 }, // Golden Wheat & front crops
  ];
  for (const p of moonPillarTargets) {
    const holder = new THREE.Group();
    const geo = new THREE.PlaneGeometry(p.w, p.h);
    // Anchor bottom of beam near target so extending along +Y points straight back to the Moon!
    geo.translate(0, p.h * 0.44, 0);
    for (const ang of [0.25, 1.45]) {
      const mat = createMoonPillarMaterial(p.seed + ang);
      const m = new THREE.Mesh(geo, mat);
      m.rotation.y = ang;
      m.renderOrder = 27;
      holder.add(m);
      moonPillarMats.push(mat);
    }
    holder.position.copy(p.target);
    moonPillarsGroup.add(holder);
  }
  scene.add(moonPillarsGroup);

  // Soft warm-orange Volumetric Lantern Aura halo right around the glowing Lantern!
  const lanternAuraMat = createLanternAuraMaterial();
  const lanternAuraMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), lanternAuraMat);
  lanternAuraMesh.position.set(3.5, 3.30, 0.5);
  lanternAuraMesh.renderOrder = 28;
  lanternAuraMesh.frustumCulled = false;
  scene.add(lanternAuraMesh);

  // Rich ambient floating dust motes / pollen (day & sunset) + fireflies (dusk & night)
  const dustMotes = createDustMotes(220);
  scene.add(dustMotes);

  // --- Shadow Map Render Target (2048x2048 DepthTexture) ---
  const shadowRT = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
  });
  shadowRT.depthTexture = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE);
  shadowRT.depthTexture.type = THREE.UnsignedIntType;
  shadowRT.depthTexture.format = THREE.DepthFormat;
  shadowRT.depthTexture.minFilter = THREE.NearestFilter;
  shadowRT.depthTexture.magFilter = THREE.NearestFilter;
  shared.uShadowMap.value = shadowRT.depthTexture;

  const shadowCamera = new THREE.OrthographicCamera(-4.2, 4.2, 4.2, -4.2, 0.5, 22);
  const shadowCenter = new THREE.Vector3(2.0, 1.35, 1.45);
  const solidDepthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.FrontSide });

  // --- God Ray & Post-Processing Pipeline (HDR + Dual-Kawase Bloom + Screen-Space God Rays) ---
  const occluderMat = createOccluderMaterial();
  const godRayEmitterScene = new THREE.Scene();
  const godRayEmitterMat = createGodRayEmitterMaterial();
  godRayEmitterScene.add(new THREE.Mesh(fsGeo, godRayEmitterMat));

  const godRayBlurScene = new THREE.Scene();
  const godRayBlurMat = createGodRayBlurMaterial();
  godRayBlurScene.add(new THREE.Mesh(fsGeo, godRayBlurMat));

  const prefilterScene = new THREE.Scene();
  const prefilterMat = createBloomPrefilterMaterial();
  prefilterScene.add(new THREE.Mesh(fsGeo, prefilterMat));

  const downScene = new THREE.Scene();
  const downMat = createDownsampleMaterial();
  downScene.add(new THREE.Mesh(fsGeo, downMat));

  const upScene = new THREE.Scene();
  const upMat = createUpsampleMaterial();
  upScene.add(new THREE.Mesh(fsGeo, upMat));

  const compositeScene = new THREE.Scene();
  const compositeMat = createCompositeMaterial();
  compositeScene.add(new THREE.Mesh(fsGeo, compositeMat));

  const makeRT = (w: number, h: number, depth = false) =>
    new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      type: hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: depth,
      stencilBuffer: false,
    });

  let hdrRT = makeRT(512, 512, true);
  let godRayOccRT = makeRT(256, 256, true);
  let godRayBlurRT = makeRT(256, 256, false);
  let bloom0 = makeRT(256, 256, false);
  let bloom1 = makeRT(128, 128, false);
  let bloom2 = makeRT(64, 64, false);
  let bloom3 = makeRT(32, 32, false);
  let bloomUp2 = makeRT(64, 64, false);
  let bloomUp1 = makeRT(128, 128, false);
  let bloomUp0 = makeRT(256, 256, false);

  const aspectMode = options.aspectMode ?? 'square';
  const externalLoop = options.externalLoop ?? false;
  const BASE_FOV = 90.2;

  if (aspectMode === 'fill') {
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
  }

  let lastPw = 0;
  let lastPh = 0;

  const resize = (explicitPixelWidth?: number, explicitPixelHeight?: number) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let pw: number;
    let ph: number;

    if (
      explicitPixelWidth !== undefined &&
      explicitPixelHeight !== undefined &&
      explicitPixelWidth > 0 &&
      explicitPixelHeight > 0
    ) {
      pw = Math.max(2, Math.round(explicitPixelWidth));
      ph = Math.max(2, Math.round(explicitPixelHeight));
      renderer.setPixelRatio(1);
      renderer.setSize(pw, ph, false);
    } else if (aspectMode === 'fill') {
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(2, Math.floor(rect.width || 512));
      const cssH = Math.max(2, Math.floor(rect.height || 512));
      renderer.setPixelRatio(dpr);
      renderer.setSize(cssW, cssH, false);
      pw = Math.max(2, Math.floor(cssW * dpr));
      ph = Math.max(2, Math.floor(cssH * dpr));
    } else {
      const rect = container.getBoundingClientRect();
      const cssSize = Math.max(128, Math.floor(Math.min(rect.width, rect.height) || 512));
      renderer.setPixelRatio(dpr);
      renderer.setSize(cssSize, cssSize, false);
      pw = Math.max(2, Math.floor(cssSize * dpr));
      ph = pw;
    }

    if (pw === lastPw && ph === lastPh) {
      return;
    }
    lastPw = pw;
    lastPh = ph;

    const aspect = pw / ph;
    camera.aspect = aspect;
    camera.fov =
      aspectMode === 'fill' && aspect < 1
        ? Math.min(
            108,
            (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(BASE_FOV * 0.5)) / Math.max(0.68, aspect)) * 180) /
              Math.PI
          )
        : BASE_FOV;
    camera.updateProjectionMatrix();

    const disposeAll = [
      hdrRT,
      godRayOccRT,
      godRayBlurRT,
      bloom0,
      bloom1,
      bloom2,
      bloom3,
      bloomUp2,
      bloomUp1,
      bloomUp0,
    ];
    for (const rt of disposeAll) rt.dispose();

    hdrRT = makeRT(pw, ph, true);
    const w2 = Math.max(2, pw >> 1);
    const h2 = Math.max(2, ph >> 1);
    const w4 = Math.max(2, pw >> 2);
    const h4 = Math.max(2, ph >> 2);
    const w8 = Math.max(2, pw >> 3);
    const h8 = Math.max(2, ph >> 3);
    const w16 = Math.max(2, pw >> 4);
    const h16 = Math.max(2, ph >> 4);

    godRayOccRT = makeRT(w2, h2, true);
    godRayBlurRT = makeRT(w2, h2, false);
    bloom0 = makeRT(w2, h2, false);
    bloom1 = makeRT(w4, h4, false);
    bloom2 = makeRT(w8, h8, false);
    bloom3 = makeRT(w16, h16, false);
    bloomUp2 = makeRT(w8, h8, false);
    bloomUp1 = makeRT(w4, h4, false);
    bloomUp0 = makeRT(w2, h2, false);

    (dustMotes.material as THREE.ShaderMaterial).uniforms.uPixelRatio.value = dpr;
  };

  resize();
  const resizeObserver = externalLoop ? null : new ResizeObserver(() => resize());
  resizeObserver?.observe(container);

  // --- Pointer Raycasting, Tactile Click & Smooth Bounded Camera Drag/Zoom ---
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();

  const pickHit = (clientX: number, clientY: number): InteractiveHit | null => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(diorama.hitboxes, false);
    if (hits.length === 0) return null;
    const first = hits[0];
    const meta = first.object.userData.hitMeta as HitboxMeta;
    return {
      kind: meta.kind,
      plotIndex: meta.plotIndex,
      gx: meta.gx,
      gz: meta.gz,
      point: { x: first.point.x, y: first.point.y, z: first.point.z },
    };
  };

  let pointerActive = false;
  let activePointerId = -1;
  let downButton = 0;
  let downX = 0;
  let downY = 0;
  let lastDragX = 0;
  let lastDragY = 0;
  let isDragging = false;
  const DRAG_THRESHOLD_PX = 6;

  const onPointerMove = (e: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      // Gentle living parallax when hovering over the diorama
      hoverYawTarget = -THREE.MathUtils.clamp(nx, -1, 1) * 0.048;
      hoverPitchTarget = THREE.MathUtils.clamp(ny, -1, 1) * 0.028;
    }

    if (pointerActive && e.pointerId === activePointerId) {
      const totalDx = e.clientX - downX;
      const totalDy = e.clientY - downY;
      if (!isDragging && Math.hypot(totalDx, totalDy) >= DRAG_THRESHOLD_PX) {
        isDragging = true;
        diorama.setHoveredHit(null);
        renderer.domElement.style.cursor = 'grabbing';
        try {
          renderer.domElement.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if synthetic event has no active pointer capture
        }
      }
      if (isDragging) {
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
        const scale = 1.45 / Math.max(rect.width, 240);
        targetYaw = THREE.MathUtils.clamp(targetYaw - dx * scale, -MAX_YAW, MAX_YAW);
        targetPitch = THREE.MathUtils.clamp(targetPitch + dy * scale * 0.85, MIN_PITCH, MAX_PITCH);
        return;
      }
    }

    const hit = pickHit(e.clientX, e.clientY);
    diorama.setHoveredHit(hit);
    renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
  };

  const onPointerLeave = () => {
    hoverYawTarget = 0;
    hoverPitchTarget = 0;
    if (!isDragging) {
      diorama.setHoveredHit(null);
      renderer.domElement.style.cursor = 'default';
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return;
    audio.unlock();
    pointerActive = true;
    activePointerId = e.pointerId;
    downButton = e.button;
    downX = e.clientX;
    downY = e.clientY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    isDragging = false;
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!pointerActive || e.pointerId !== activePointerId) return;
    const wasDragging = isDragging;
    pointerActive = false;
    isDragging = false;
    activePointerId = -1;
    try {
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }

    if (!wasDragging) {
      const hit = pickHit(e.clientX, e.clientY);
      if (downButton === 0) {
        farming.handlePrimaryClick(hit, elapsed);
      } else if (downButton === 2) {
        farming.handleSecondaryClick(hit);
      }
    }

    const nextHit = pickHit(e.clientX, e.clientY);
    diorama.setHoveredHit(nextHit);
    renderer.domElement.style.cursor = nextHit ? 'pointer' : 'grab';
  };

  const onPointerCancel = () => {
    pointerActive = false;
    isDragging = false;
    activePointerId = -1;
    diorama.setHoveredHit(null);
    renderer.domElement.style.cursor = 'default';
  };

  const onDoubleClick = (e: MouseEvent) => {
    // Double-clicking open sky smoothly glides camera back to the default viewpoint
    if (!pickHit(e.clientX, e.clientY)) {
      targetYaw = 0;
      targetPitch = 0;
      targetZoom = 1.0;
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.00075;
    targetZoom = THREE.MathUtils.clamp(targetZoom + delta, MIN_ZOOM, MAX_ZOOM);
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerCancel);
  renderer.domElement.addEventListener('dblclick', onDoubleClick);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
  renderer.domElement.addEventListener('contextmenu', onContextMenu);

  // Reusable scratch objects (zero per-frame GC churn)
  const tmpVec3 = new THREE.Vector3();
  const tmpSunWorld = new THREE.Vector3();
  const tmpLightMatrix = new THREE.Matrix4();
  const upVec = new THREE.Vector3(0, 1, 0);
  const shaftQuat = new THREE.Quaternion();
  const savedMats: Array<THREE.Material | THREE.Material[]> = [];

  let elapsed = 0;
  let lastNow = performance.now();
  let rafId = 0;
  let destroyed = false;

  const renderShadowPass = () => {
    shadowCamera.position.copy(shadowCenter).addScaledVector(shared.uLightDir.value, 10.5);
    shadowCamera.lookAt(shadowCenter);
    shadowCamera.updateMatrixWorld(true);
    tmpLightMatrix.multiplyMatrices(shadowCamera.projectionMatrix, shadowCamera.matrixWorldInverse);
    shared.uLightMatrix.value.copy(tmpLightMatrix);

    // Build caster lookup set and hide EVERY non-caster object in scene so shadowRT.depthTexture
    // is NEVER simultaneously bound as a sampler while writing to shadowRT (zero WebGL feedback loops!)
    const casterMeshes = new Set(diorama.shadowCasters.map((c) => c.mesh));
    const hiddenTemporarily: THREE.Object3D[] = [];

    particles.root.visible = false;
    droppedItems.root.visible = false;
    shaftsGroup.visible = false;
    moonPillarsGroup.visible = false;
    lanternAuraMesh.visible = false;
    dustMotes.visible = false;

    diorama.root.traverse((obj) => {
      if (obj === diorama.root) return;
      if ((obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) && obj.visible) {
        if (!casterMeshes.has(obj as THREE.Mesh)) {
          hiddenTemporarily.push(obj);
          obj.visible = false;
        }
      }
    });

    // Swap materials on all shadow casters (solid blocks vs alpha-tested wind-swaying foliage)
    savedMats.length = 0;
    for (let i = 0; i < diorama.shadowCasters.length; i++) {
      const c = diorama.shadowCasters[i];
      savedMats.push(c.mesh.material);
      c.mesh.material = c.depthMat ?? solidDepthMat;
    }

    renderer.setRenderTarget(shadowRT);
    renderer.clearDepth();
    renderer.render(scene, shadowCamera);

    // Restore materials & visibility
    for (let i = 0; i < diorama.shadowCasters.length; i++) {
      diorama.shadowCasters[i].mesh.material = savedMats[i];
    }
    for (const obj of hiddenTemporarily) obj.visible = true;
    particles.root.visible = true;
    droppedItems.root.visible = true;
    shaftsGroup.visible = true;
    moonPillarsGroup.visible = true;
    lanternAuraMesh.visible = diorama.lanternOn;
    dustMotes.visible = true;
  };

  const renderGodRayPass = () => {
    const pal = timeCtrl.palette;
    const camForward = tmpVec3.set(0, 0, -1).applyQuaternion(camera.quaternion);

    // Strictly continuous visibility for Sun and Moon (BOTH hit exact 0.0 before handing off -> ZERO snap/jump!)
    const sunFacing = camForward.dot(pal.sunDir);
    const sunVis =
      THREE.MathUtils.smoothstep(pal.sunDir.y, 0.005, 0.12) *
      THREE.MathUtils.smoothstep(sunFacing, 0.06, 0.52) *
      (1 - pal.nightFactor);

    const moonFacing = camForward.dot(pal.moonDir);
    const moonVis =
      THREE.MathUtils.smoothstep(pal.moonDir.y, 0.005, 0.055) *
      THREE.MathUtils.smoothstep(moonFacing, 0.06, 0.52) *
      pal.nightFactor;

    const useMoon = moonVis > sunVis;
    const vis = useMoon ? moonVis : sunVis;
    const activeDir = useMoon ? pal.moonDir : pal.sunDir;

    // Fast path: when neither Sun nor Moon is in front of camera above horizon, clear cleanly to black!
    if (vis <= 0.001) {
      renderer.setRenderTarget(godRayBlurRT);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      return;
    }

    // Exact 2D screen projection of the live Sun / Moon orb (ZERO teleporting or arbitrary clamping!)
    tmpSunWorld.copy(camera.position).addScaledVector(activeDir, 50);
    tmpSunWorld.project(camera);
    const sunU = tmpSunWorld.x * 0.5 + 0.5;
    const sunV = tmpSunWorld.y * 0.5 + 0.5;

    godRayEmitterMat.uniforms.uSunScreenPos.value.set(sunU, sunV);
    godRayEmitterMat.uniforms.uTime.value = elapsed;
    godRayEmitterMat.uniforms.uSunVisibility.value = vis;
    godRayEmitterMat.uniforms.uIsMoon.value = useMoon ? 1.0 : 0.0;
    godRayEmitterMat.uniforms.uGodRayColor.value.copy(pal.godRayColor).convertSRGBToLinear();

    // Render sky emitter + pure-black diorama occluders into half-res target
    renderer.setRenderTarget(godRayOccRT);
    renderer.clear(true, true, false);
    renderer.render(godRayEmitterScene, orthoCam);

    // Temporarily render occluder meshes in black to carve real volumetric shafts
    particles.root.visible = false;
    droppedItems.root.visible = false;
    shaftsGroup.visible = false;
    moonPillarsGroup.visible = false;
    lanternAuraMesh.visible = false;
    dustMotes.visible = false;
    const prevMats: Array<THREE.Material | THREE.Material[]> = [];
    for (const m of diorama.occluderMeshes) {
      prevMats.push(m.material);
      m.material = occluderMat;
    }
    const nonOccluders: THREE.Object3D[] = [];
    diorama.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.visible && !diorama.occluderMeshes.includes(obj)) {
        nonOccluders.push(obj);
        obj.visible = false;
      }
      if (obj instanceof THREE.LineSegments && obj.visible) {
        nonOccluders.push(obj);
        obj.visible = false;
      }
    });

    renderer.render(scene, camera);

    // Restore
    for (let i = 0; i < diorama.occluderMeshes.length; i++) {
      diorama.occluderMeshes[i].material = prevMats[i];
    }
    for (const o of nonOccluders) o.visible = true;
    particles.root.visible = true;
    droppedItems.root.visible = true;
    shaftsGroup.visible = true;
    moonPillarsGroup.visible = true;
    lanternAuraMesh.visible = diorama.lanternOn;
    dustMotes.visible = true;

    // 36-tap radial volumetric light scatter pass
    godRayBlurMat.uniforms.uOcclusionMap.value = godRayOccRT.texture;
    godRayBlurMat.uniforms.uSunScreenPos.value.set(sunU, sunV);
    renderer.setRenderTarget(godRayBlurRT);
    renderer.render(godRayBlurScene, orthoCam);
  };

  const renderBloomPasses = () => {
    // 1) Prefilter bright emissives (lantern glass, sunflower glow, sunset sky, fireflies)
    prefilterMat.uniforms.uInput.value = hdrRT.texture;
    renderer.setRenderTarget(bloom0);
    renderer.render(prefilterScene, orthoCam);

    // 2) Dual-Kawase Downsample chain (1/2 -> 1/4 -> 1/8 -> 1/16)
    const downPairs: Array<[THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]> = [
      [bloom0, bloom1],
      [bloom1, bloom2],
      [bloom2, bloom3],
    ];
    for (const [src, dst] of downPairs) {
      downMat.uniforms.uInput.value = src.texture;
      downMat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
      renderer.setRenderTarget(dst);
      renderer.render(downScene, orthoCam);
    }

    // 3) Dual-Kawase Upsample chain (1/16 -> 1/8 -> 1/4 -> 1/2)
    const upPairs: Array<[THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, number]> = [
      [bloom3, bloom2, bloomUp2, 0.78],
      [bloomUp2, bloom1, bloomUp1, 0.72],
      [bloomUp1, bloom0, bloomUp0, 0.64],
    ];
    for (const [src, base, dst, blend] of upPairs) {
      upMat.uniforms.uInput.value = src.texture;
      upMat.uniforms.uBase.value = base.texture;
      upMat.uniforms.uTexelSize.value.set(1 / src.width, 1 / src.height);
      upMat.uniforms.uBlend.value = blend;
      renderer.setRenderTarget(dst);
      renderer.render(upScene, orthoCam);
    }
  };

  const syncUniforms = () => {
    const pal = timeCtrl.palette;

    shared.uTime.value = elapsed;
    shared.uLightDir.value.copy(pal.lightDir);
    shared.uSunDir.value.copy(pal.sunDir);
    shared.uMoonDir.value.copy(pal.moonDir);

    // Convert Three sRGB-hex colors into linear space for physically consistent HDR lighting!
    shared.uDirColor.value.copy(pal.dirColor).convertSRGBToLinear();
    shared.uDirIntensity.value = pal.dirIntensity;
    shared.uSkyAmbient.value.copy(pal.skyAmbient).convertSRGBToLinear();
    shared.uGroundAmbient.value.copy(pal.groundAmbient).convertSRGBToLinear();
    shared.uAmbientIntensity.value = pal.ambientIntensity;

    shared.uDayFactor.value = pal.dayFactor;
    shared.uSunsetFactor.value = pal.sunsetFactor;
    shared.uNightFactor.value = pal.nightFactor;

    // Apply HDR skyBoost to sky/cloud/fog colors so daytime skies tone-map to clean airy pastel cream (never dingy gray!)
    const sb = pal.skyBoost;
    shared.uSkyZenith.value.copy(pal.skyZenith).convertSRGBToLinear().multiplyScalar(sb);
    shared.uSkyHorizon.value.copy(pal.skyHorizon).convertSRGBToLinear().multiplyScalar(sb);
    shared.uSkyVoid.value.copy(pal.skyVoid).convertSRGBToLinear().multiplyScalar(sb);
    shared.uCloudLit.value.copy(pal.cloudLit).convertSRGBToLinear().multiplyScalar(sb * 1.48);
    shared.uCloudShadow.value.copy(pal.cloudShadow).convertSRGBToLinear().multiplyScalar(sb * 0.62);
    shared.uSunColor.value.copy(pal.sunColor).convertSRGBToLinear().multiplyScalar(sb * 0.95);

    // Pure warm golden-orange lantern light in LINEAR space: (1.0, 0.52, 0.05) -> stays rich cozy orange
    // even when blended with cool silvery-blue moonlight (NEVER turns pink/magenta!)
    const lanternFlicker = 0.93 + 0.07 * Math.sin(elapsed * 6.8) * Math.sin(elapsed * 10.3 + 0.9);
    shared.uLanternColor.value.setRGB(1.0, 0.52, 0.05);
    shared.uLanternIntensity.value = diorama.lanternOn ? 3.15 * pal.lanternBoost * lanternFlicker : 0.0;

    // Volumetric warm orange-gold halo right around the glowing Lantern
    lanternAuraMesh.visible = diorama.lanternOn;
    lanternAuraMat.uniforms.uColor.value.setRGB(1.0, 0.46, 0.05);
    lanternAuraMat.uniforms.uSize.value = 1.65 + 0.50 * pal.nightFactor + 0.25 * pal.sunsetFactor;
    lanternAuraMat.uniforms.uStrength.value =
      (0.20 * pal.dayFactor + 0.42 * pal.sunsetFactor + 0.65 * pal.nightFactor) * lanternFlicker;

    const furnaceFlicker = 0.86 + 0.14 * Math.sin(elapsed * 13.1) * Math.cos(elapsed * 8.4);
    shared.uFurnaceIntensity.value = diorama.furnaceLit ? 2.95 * furnaceFlicker : 0.0;

    // Sky inverse matrices
    skyMat.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
    skyMat.uniforms.uInvView.value.copy(camera.matrixWorld);

    // 3D diagonal volumetric sun shafts aligned to sunDir
    const sunShaftStrength =
      THREE.MathUtils.smoothstep(pal.sunDir.y, 0.03, 0.20) * (0.06 * pal.dayFactor + 0.14 * pal.sunsetFactor);
    shaftsGroup.visible = sunShaftStrength > 0.002;
    if (shaftsGroup.visible) {
      tmpVec3.copy(pal.sunDir).normalize();
      shaftQuat.setFromUnitVectors(upVec, tmpVec3);
      const shaftColor = pal.godRayColor.clone().convertSRGBToLinear();
      for (let i = 0; i < shaftsGroup.children.length; i++) {
        const m = shaftsGroup.children[i];
        m.quaternion.copy(shaftQuat);
        m.rotateY(shaftSpecs[i].rotY);
        shaftMats[i].uniforms.uTime.value = elapsed;
        shaftMats[i].uniforms.uColor.value.copy(shaftColor);
        shaftMats[i].uniforms.uStrength.value = sunShaftStrength;
      }
    }

    // 3D volumetric moonlight pillars aligned toward the moon orb
    const moonPillarActive =
      THREE.MathUtils.smoothstep(pal.nightFactor, 0.20, 0.78) *
      THREE.MathUtils.smoothstep(pal.moonDir.y, 0.015, 0.06);
    moonPillarsGroup.visible = moonPillarActive > 0.002;
    if (moonPillarsGroup.visible) {
      const moonBeamCol = new THREE.Color(0x88ccff).convertSRGBToLinear();
      // Sky anchor point directly along pal.moonDir from camera so pillars visually converge right onto the Moon orb!
      tmpSunWorld.copy(camera.position).addScaledVector(pal.moonDir, 24.0);
      for (let i = 0; i < moonPillarsGroup.children.length; i++) {
        const holder = moonPillarsGroup.children[i];
        tmpVec3.copy(tmpSunWorld).sub(holder.position).normalize();
        shaftQuat.setFromUnitVectors(upVec, tmpVec3);
        holder.quaternion.copy(shaftQuat);
      }
      for (let i = 0; i < moonPillarMats.length; i++) {
        moonPillarMats[i].uniforms.uTime.value = elapsed;
        moonPillarMats[i].uniforms.uColor.value.copy(moonBeamCol);
        moonPillarMats[i].uniforms.uStrength.value = moonPillarActive * 0.24;
      }
    }

    // Floating Dust Motes / Fireflies uniforms
    const dustMat = dustMotes.material as THREE.ShaderMaterial;
    dustMat.uniforms.uTime.value = elapsed;
    dustMat.uniforms.uDayFactor.value = pal.dayFactor;
    dustMat.uniforms.uSunsetFactor.value = pal.sunsetFactor;
    dustMat.uniforms.uNightFactor.value = pal.nightFactor;
    dustMat.uniforms.uSunColor.value.copy(shared.uSunColor.value);

    // Final composite tone-mapping parameters
    compositeMat.uniforms.uExposure.value = pal.exposure;
    compositeMat.uniforms.uBloomStrength.value = pal.bloomStrength;
    compositeMat.uniforms.uGodRayStrength.value = pal.godRayStrength;
    compositeMat.uniforms.uDayFactor.value = pal.dayFactor;
    compositeMat.uniforms.uSunsetFactor.value = pal.sunsetFactor;
    compositeMat.uniforms.uNightFactor.value = pal.nightFactor;
  };

  const renderFrame = (dt: number) => {
    elapsed += dt;

    // Silky spring-damped bounded camera movement + subtle hover parallax
    const camEase = 1 - Math.exp(-dt * 9.5);
    const hoverEase = 1 - Math.exp(-dt * 5.0);
    currentYaw += (targetYaw - currentYaw) * camEase;
    currentPitch += (targetPitch - currentPitch) * camEase;
    currentZoom += (targetZoom - currentZoom) * camEase;
    hoverYaw += (hoverYawTarget - hoverYaw) * hoverEase;
    hoverPitch += (hoverPitchTarget - hoverPitch) * hoverEase;
    applyCameraPose();

    timeCtrl.update(dt);
    farming.update(dt);
    diorama.update(dt);
    particles.update(dt);
    droppedItems.update(dt, camera.position);
    syncUniforms();

    // Pass 1: 2048x2048 soft shadow depth pass
    renderShadowPass();

    // Pass 2: Half-res volumetric screen-space god rays
    renderGodRayPass();

    // Pass 3: HDR Scene (procedural sky + 3D diorama + water + shafts + dust + particles + items)
    renderer.setRenderTarget(hdrRT);
    renderer.clear(true, true, false);
    renderer.render(skyScene, orthoCam);
    renderer.render(scene, camera);

    // Pass 4: Dual-Kawase HDR Bloom pyramid
    renderBloomPasses();

    // Pass 5: Final Filmic Composite to screen canvas
    compositeMat.uniforms.uSceneMap.value = hdrRT.texture;
    compositeMat.uniforms.uBloomMap.value = bloomUp0.texture;
    compositeMat.uniforms.uGodRayMap.value = godRayBlurRT.texture;
    renderer.setRenderTarget(null);
    renderer.render(compositeScene, orthoCam);
  };

  const step = (now = performance.now()) => {
    if (destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    renderFrame(dt);
  };

  const loop = (now: number) => {
    if (destroyed) return;
    step(now);
    rafId = requestAnimationFrame(loop);
  };

  // Render first frame immediately so there is zero blank flash
  renderFrame(0.016);
  if (!externalLoop) {
    rafId = requestAnimationFrame(loop);
  }

  return {
    canvas: renderer.domElement,
    step,
    resize,
    destroy: () => {
      destroyed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      shadowRT.dispose();
      hdrRT.dispose();
      godRayOccRT.dispose();
      godRayBlurRT.dispose();
      bloom0.dispose();
      bloom1.dispose();
      bloom2.dispose();
      bloom3.dispose();
      bloomUp2.dispose();
      bloomUp1.dispose();
      bloomUp0.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      audio.destroy();
    },
    setTime: (t: TimeInput) => {
      timeCtrl.setTime(parseTimeInput(t, timeCtrl.time));
      renderFrame(0.001);
    },
    setSound: (enabled: boolean) => {
      audio.setEnabled(enabled);
    },
    setCameraOffset: (yawRad: number, pitchRad: number, zoom = 1.0) => {
      targetYaw = THREE.MathUtils.clamp(yawRad, -MAX_YAW, MAX_YAW);
      targetPitch = THREE.MathUtils.clamp(pitchRad, MIN_PITCH, MAX_PITCH);
      targetZoom = THREE.MathUtils.clamp(zoom, MIN_ZOOM, MAX_ZOOM);
      currentYaw = targetYaw;
      currentPitch = targetPitch;
      currentZoom = targetZoom;
      hoverYaw = 0;
      hoverPitch = 0;
      hoverYawTarget = 0;
      hoverPitchTarget = 0;
      applyCameraPose();
      renderFrame(0.001);
    },
    resetCamera: () => {
      targetYaw = 0;
      targetPitch = 0;
      targetZoom = 1.0;
    },
    getState: () => ({
      time: timeCtrl.time,
      camera: { yaw: currentYaw, pitch: currentPitch, zoom: currentZoom },
      plots: diorama.plots.map((p) => ({ crop: p.crop, stage: p.stage })),
      sugarCaneHeight: diorama.sugarCaneHeight,
      composterLevel: diorama.composterLevel,
      furnaceLit: diorama.furnaceLit,
      lanternOn: diorama.lanternOn,
      audio: audio.getStatus(),
    }),
  };
}
