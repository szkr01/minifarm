import * as THREE from 'three';

export type FaceDir = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

interface QuadSpec {
  /** 4 vertices in CCW order looking from outside the face: [BL, BR, TR, TL] */
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  normal: [number, number, number];
  /** [u0, v0, u1, v1] in Minecraft 0..16 pixel coordinates (v0 = top, v1 = bottom) */
  uvPx: [number, number, number, number];
  /** Per-corner AO values [BL, BR, TR, TL] */
  ao?: [number, number, number, number];
  /** Per-corner wind sway weights [BL, BR, TR, TL] */
  sway?: [number, number, number, number];
  /** Force diagonal split along (1,3) instead of (0,2) so back-faces share the exact fold edge */
  forceFlipDiagonal?: boolean;
}

export class VoxelMeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private aos: number[] = [];
  private sways: number[] = [];
  private indices: number[] = [];

  public addQuad(q: QuadSpec): void {
    const base = this.positions.length / 3;
    const [u0p, v0p, u1p, v1p] = q.uvPx;
    const u0 = u0p / 16;
    const u1 = u1p / 16;
    // Flip V: Minecraft v0=0 is top -> Three.js v=1
    const vTop = 1 - v0p / 16;
    const vBot = 1 - v1p / 16;

    const uvCorners: [number, number][] = [
      [u0, vBot], // BL
      [u1, vBot], // BR
      [u1, vTop], // TR
      [u0, vTop], // TL
    ];

    const ao = q.ao ?? [1, 1, 1, 1];
    const sway = q.sway ?? [0, 0, 0, 0];

    for (let i = 0; i < 4; i++) {
      const c = q.corners[i];
      this.positions.push(c[0], c[1], c[2]);
      this.normals.push(q.normal[0], q.normal[1], q.normal[2]);
      this.uvs.push(uvCorners[i][0], uvCorners[i][1]);
      this.aos.push(ao[i]);
      this.sways.push(sway[i]);
    }

    // Flip quad diagonal based on explicit override or Minecraft smooth-lighting AO anisotropy fix!
    if (q.forceFlipDiagonal || ao[0] + ao[2] < ao[1] + ao[3]) {
      this.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base + 0);
    } else {
      this.indices.push(base + 0, base + 1, base + 2, base + 0, base + 2, base + 3);
    }
  }

  /** Add a single axis-aligned box face in world units (x0..x1, y0..y1, z0..z1) */
  public addBoxFace(
    dir: FaceDir,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    uvPx: [number, number, number, number],
    ao: [number, number, number, number] = [1, 1, 1, 1]
  ): void {
    switch (dir) {
      case 'pz': // +Z (South)
        this.addQuad({
          corners: [
            [x0, y0, z1],
            [x1, y0, z1],
            [x1, y1, z1],
            [x0, y1, z1],
          ],
          normal: [0, 0, 1],
          uvPx,
          ao,
        });
        break;
      case 'nz': // -Z (North)
        this.addQuad({
          corners: [
            [x1, y0, z0],
            [x0, y0, z0],
            [x0, y1, z0],
            [x1, y1, z0],
          ],
          normal: [0, 0, -1],
          uvPx,
          ao,
        });
        break;
      case 'px': // +X (East)
        this.addQuad({
          corners: [
            [x1, y0, z1],
            [x1, y0, z0],
            [x1, y1, z0],
            [x1, y1, z1],
          ],
          normal: [1, 0, 0],
          uvPx,
          ao,
        });
        break;
      case 'nx': // -X (West)
        this.addQuad({
          corners: [
            [x0, y0, z0],
            [x0, y0, z1],
            [x0, y1, z1],
            [x0, y1, z0],
          ],
          normal: [-1, 0, 0],
          uvPx,
          ao,
        });
        break;
      case 'py': // +Y (Up)
        this.addQuad({
          corners: [
            [x0, y1, z1],
            [x1, y1, z1],
            [x1, y1, z0],
            [x0, y1, z0],
          ],
          normal: [0, 1, 0],
          uvPx,
          ao,
        });
        break;
      case 'ny': // -Y (Down)
        this.addQuad({
          corners: [
            [x0, y0, z0],
            [x1, y0, z0],
            [x1, y0, z1],
            [x0, y0, z1],
          ],
          normal: [0, -1, 0],
          uvPx,
          ao,
        });
        break;
    }
  }

  public build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('aAo', new THREE.Float32BufferAttribute(this.aos, 1));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sways, 1));
    geo.setIndex(this.indices);
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Computes standard Minecraft smooth-lighting vertex AO for 4 corners [BL, BR, TR, TL] of a face */
export function computeFaceAO(
  isSolid: (x: number, y: number, z: number) => boolean,
  bx: number,
  by: number,
  bz: number,
  dir: FaceDir
): [number, number, number, number] {
  const vertexAO = (s1: boolean, s2: boolean, c: boolean): number => {
    if (s1 && s2) return 0.56;
    const occ = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (c ? 1 : 0);
    return 1.0 - occ * 0.145;
  };

  // Face normal (n) and two tangent basis axes matching [BL, BR, TR, TL] order in addBoxFace!
  let n: [number, number, number];
  let u: [number, number, number]; // BL -> BR
  let v: [number, number, number]; // BL -> TL

  switch (dir) {
    case 'pz':
      n = [0, 0, 1];
      u = [1, 0, 0];
      v = [0, 1, 0];
      break;
    case 'nz':
      n = [0, 0, -1];
      u = [-1, 0, 0];
      v = [0, 1, 0];
      break;
    case 'px':
      n = [1, 0, 0];
      u = [0, 0, -1];
      v = [0, 1, 0];
      break;
    case 'nx':
      n = [-1, 0, 0];
      u = [0, 0, 1];
      v = [0, 1, 0];
      break;
    case 'py':
      n = [0, 1, 0];
      u = [1, 0, 0];
      v = [0, 0, -1];
      break;
    case 'ny':
      n = [0, -1, 0];
      u = [1, 0, 0];
      v = [0, 0, 1];
      break;
  }

  const signs: [number, number][] = [
    [-1, -1], // BL
    [1, -1], // BR
    [1, 1], // TR
    [-1, 1], // TL
  ];

  const out: [number, number, number, number] = [1, 1, 1, 1];
  for (let i = 0; i < 4; i++) {
    const [su, sv] = signs[i];
    const s1 = isSolid(bx + n[0] + u[0] * su, by + n[1] + u[1] * su, bz + n[2] + u[2] * su);
    const s2 = isSolid(bx + n[0] + v[0] * sv, by + n[1] + v[1] * sv, bz + n[2] + v[2] * sv);
    const c = isSolid(
      bx + n[0] + u[0] * su + v[0] * sv,
      by + n[1] + u[1] * su + v[1] * sv,
      bz + n[2] + u[2] * su + v[2] * sv
    );
    out[i] = vertexAO(s1, s2, c);
  }
  return out;
}

/** Exact vanilla Minecraft # hash-grid crop geometry (crop.json) anchored at y = -1/16..15/16 */
export function buildCropGeometry(): THREE.BufferGeometry {
  const b = new VoxelMeshBuilder();
  const y0 = -1 / 16;
  const y1 = 15 / 16;
  const p4 = 4 / 16;
  const p12 = 12 / 16;
  const ao: [number, number, number, number] = [0.68, 0.68, 1.0, 1.0];
  const sway: [number, number, number, number] = [0.0, 0.0, 0.85, 0.85];

  // x = 4/16
  b.addQuad({
    corners: [
      [p4, y0, 0],
      [p4, y0, 1],
      [p4, y1, 1],
      [p4, y1, 0],
    ],
    normal: [-1, 0, 0],
    uvPx: [0, 0, 16, 16],
    ao,
    sway,
  });
  // x = 12/16
  b.addQuad({
    corners: [
      [p12, y0, 1],
      [p12, y0, 0],
      [p12, y1, 0],
      [p12, y1, 1],
    ],
    normal: [1, 0, 0],
    uvPx: [0, 0, 16, 16],
    ao,
    sway,
  });
  // z = 4/16
  b.addQuad({
    corners: [
      [1, y0, p4],
      [0, y0, p4],
      [0, y1, p4],
      [1, y1, p4],
    ],
    normal: [0, 0, -1],
    uvPx: [0, 0, 16, 16],
    ao,
    sway,
  });
  // z = 12/16
  b.addQuad({
    corners: [
      [0, y0, p12],
      [1, y0, p12],
      [1, y1, p12],
      [0, y1, p12],
    ],
    normal: [0, 0, 1],
    uvPx: [0, 0, 16, 16],
    ao,
    sway,
  });

  return b.build();
}

/** Exact vanilla Minecraft X-cross geometry (tinted_cross.json) used for Sugar Cane & Sunflower stems */
export function buildCrossGeometry(
  yMinPx = 0,
  yMaxPx = 16,
  uvPx: [number, number, number, number] = [0, 0, 16, 16],
  swayBottom = 0.0,
  swayTop = 0.9,
  aoBottom = 0.72,
  aoTop = 1.0
): THREE.BufferGeometry {
  const b = new VoxelMeshBuilder();
  const y0 = yMinPx / 16;
  const y1 = yMaxPx / 16;
  // Vanilla cross diagonals span [0.8..15.2] rotated 45deg with rescale -> exact corners at ~[0.15, 0.85]
  const c0 = 0.1464;
  const c1 = 0.8536;
  const ao: [number, number, number, number] = [aoBottom, aoBottom, aoTop, aoTop];
  const sway: [number, number, number, number] = [swayBottom, swayBottom, swayTop, swayTop];

  b.addQuad({
    corners: [
      [c0, y0, c0],
      [c1, y0, c1],
      [c1, y1, c1],
      [c0, y1, c0],
    ],
    normal: [0.7071, 0, -0.7071],
    uvPx,
    ao,
    sway,
  });

  b.addQuad({
    corners: [
      [c0, y0, c1],
      [c1, y0, c0],
      [c1, y1, c0],
      [c0, y1, c1],
    ],
    normal: [0.7071, 0, 0.7071],
    uvPx,
    ao,
    sway,
  });

  return b.build();
}

/**
 * Exact vanilla Minecraft Sunflower head (sunflower_top.json rotated to face +Z East-in-scene):
 * - Plane at z = 9.6/16, x in [1..15]/16, y in [-1..15]/16
 * - Rotated -22.5 deg around X about (8, 8, 8) with vanilla "rescale": true (1 / cos(22.5°))
 * - Tilted upward & facing cleanly toward the viewer (+Z)
 */
export function buildSunflowerHeadGeometry(isFront: boolean): THREE.BufferGeometry {
  const b = new VoxelMeshBuilder();
  const angle = (-22.5 * Math.PI) / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const rescale = 1.0 / Math.cos((22.5 * Math.PI) / 180);
  const oy = 0.5;
  const oz = 0.5;

  // Front & back share the exact plane & diagonal split (rendered with FrontSide culling -> zero bleed-through!)
  const zLocal = 9.6 / 16;

  // Subtle +8 deg yaw toward +X for natural angled foreshortening
  const yaw = (8 * Math.PI) / 180;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  const transform = (x: number, y: number, z: number): [number, number, number] => {
    const dy = (y - oy) * rescale;
    const dz = (z - oz) * rescale;
    const ry = dy * cosA - dz * sinA + oy;
    const rz = dy * sinA + dz * cosA + oz;

    // Gentle yaw around center (0.5, 0.5)
    const lx = x - 0.5;
    const lz = rz - 0.5;
    const fx = lx * cy + lz * sy + 0.5;
    const fz = -lx * sy + lz * cy + 0.5;

    // Upper block sits at y = +1.0 above bottom stem
    return [fx, ry + 1.06, fz];
  };

  const x0 = 0 / 16;
  const x1 = 16 / 16;
  const y0 = -1 / 16;
  const y1 = 15 / 16;

  const bl = transform(x0, y0, zLocal);
  const br = transform(x1, y0, zLocal);
  const tr = transform(x1, y1, zLocal);
  const tl = transform(x0, y1, zLocal);

  const ny = -sinA; // +0.3827 (tilted upward!)
  const nz = cosA * cy;
  const nx = cosA * sy;

  if (isFront) {
    b.addQuad({
      corners: [bl, br, tr, tl],
      normal: [nx, ny, nz],
      uvPx: [0, 0, 16, 16],
      ao: [0.96, 0.96, 1.0, 1.0],
      sway: [0.85, 0.85, 1.4, 1.4],
    });
  } else {
    b.addQuad({
      corners: [br, bl, tl, tr],
      normal: [-nx, -ny, -nz],
      uvPx: [16, 0, 0, 16],
      ao: [0.88, 0.88, 0.96, 0.96],
      sway: [0.85, 0.85, 1.4, 1.4],
      forceFlipDiagonal: true,
    });
  }
  return b.build();
}

/** Exact vanilla Minecraft standing Lantern (template_lantern.json) */
export function buildLanternGeometry(): THREE.BufferGeometry {
  const b = new VoxelMeshBuilder();
  const s = 1 / 16;

  // 1) Main glass+iron body: [5, 0, 5] -> [11, 7, 11]
  b.addBoxFace('ny', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 9, 6, 15], [0.75, 0.75, 0.75, 0.75]);
  b.addBoxFace('py', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 9, 6, 15]);
  b.addBoxFace('nz', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 2, 6, 9]);
  b.addBoxFace('pz', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 2, 6, 9]);
  b.addBoxFace('nx', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 2, 6, 9]);
  b.addBoxFace('px', 5 * s, 0, 5 * s, 11 * s, 7 * s, 11 * s, [0, 2, 6, 9]);

  // 2) Top iron cap: [6, 7, 6] -> [10, 9, 10]
  b.addBoxFace('py', 6 * s, 7 * s, 6 * s, 10 * s, 9 * s, 10 * s, [1, 10, 5, 14]);
  b.addBoxFace('nz', 6 * s, 7 * s, 6 * s, 10 * s, 9 * s, 10 * s, [1, 0, 5, 2]);
  b.addBoxFace('pz', 6 * s, 7 * s, 6 * s, 10 * s, 9 * s, 10 * s, [1, 0, 5, 2]);
  b.addBoxFace('nx', 6 * s, 7 * s, 6 * s, 10 * s, 9 * s, 10 * s, [1, 0, 5, 2]);
  b.addBoxFace('px', 6 * s, 7 * s, 6 * s, 10 * s, 9 * s, 10 * s, [1, 0, 5, 2]);

  // 3) Top chain loop: 2 crossed quads rotated 45 deg around (0.5, 0.5, 0.5)
  const r = 1.5 * s * Math.SQRT1_2;
  const cx = 0.5;
  const cz = 0.5;
  const y0 = 9 * s;
  const y1 = 11 * s;

  b.addQuad({
    corners: [
      [cx - r, y0, cz - r],
      [cx + r, y0, cz + r],
      [cx + r, y1, cz + r],
      [cx - r, y1, cz - r],
    ],
    normal: [0.7071, 0, -0.7071],
    uvPx: [11, 1, 14, 3],
  });
  b.addQuad({
    corners: [
      [cx - r, y0, cz + r],
      [cx + r, y0, cz - r],
      [cx + r, y1, cz - r],
      [cx - r, y1, cz + r],
    ],
    normal: [0.7071, 0, 0.7071],
    uvPx: [11, 10, 14, 12],
  });

  return b.build();
}

/**
 * Exact vanilla Minecraft Composter hollow box (composter.json), split by texture group
 * so side, top rim, and inside bottom each get exact pixel-aligned textures & inner cavity AO!
 */
export function buildComposterGeometries(): {
  side: THREE.BufferGeometry;
  top: THREE.BufferGeometry;
  bottom: THREE.BufferGeometry;
} {
  const side = new VoxelMeshBuilder();
  const top = new VoxelMeshBuilder();
  const bottom = new VoxelMeshBuilder();
  const s = 1 / 16;

  // Inner bottom floor [2..14, 2, 2..14] (with cozy dark inner cavity AO)
  bottom.addBoxFace('py', 2 * s, 0, 2 * s, 14 * s, 2 * s, 14 * s, [2, 2, 14, 14], [0.58, 0.58, 0.58, 0.58]);
  bottom.addBoxFace('ny', 0, 0, 0, 1, 2 * s, 1, [0, 0, 16, 16]);

  // 4 outer faces (with gentle ground contact AO at bottom)
  const outerAo: [number, number, number, number] = [0.78, 0.78, 1.0, 1.0];
  side.addBoxFace('nx', 0, 0, 0, 2 * s, 1, 1, [0, 0, 16, 16], outerAo);
  side.addBoxFace('px', 14 * s, 0, 0, 1, 1, 1, [0, 0, 16, 16], outerAo);
  side.addBoxFace('nz', 0, 0, 0, 1, 1, 2 * s, [0, 0, 16, 16], outerAo);
  side.addBoxFace('pz', 0, 0, 14 * s, 1, 1, 1, [0, 0, 16, 16], outerAo);

  // 4 inner cavity walls (darker at the bottom of the hollow cavity!)
  const innerAo: [number, number, number, number] = [0.56, 0.56, 0.92, 0.92];
  side.addBoxFace('px', 0, 2 * s, 2 * s, 2 * s, 1, 14 * s, [2, 0, 14, 14], innerAo);
  side.addBoxFace('nx', 14 * s, 2 * s, 2 * s, 1, 1, 14 * s, [2, 0, 14, 14], innerAo);
  side.addBoxFace('pz', 2 * s, 2 * s, 0, 14 * s, 1, 2 * s, [2, 0, 14, 14], innerAo);
  side.addBoxFace('nz', 2 * s, 2 * s, 14 * s, 14 * s, 1, 1, [2, 0, 14, 14], innerAo);

  // 4 top rim strips using composter_top.png
  top.addBoxFace('py', 0, 0, 0, 2 * s, 1, 1, [0, 0, 2, 16]);
  top.addBoxFace('py', 14 * s, 0, 0, 1, 1, 1, [14, 0, 16, 16]);
  top.addBoxFace('py', 2 * s, 0, 0, 14 * s, 1, 2 * s, [2, 0, 14, 2]);
  top.addBoxFace('py', 2 * s, 0, 14 * s, 14 * s, 1, 1, [2, 14, 14, 16]);

  return {
    side: side.build(),
    top: top.build(),
    bottom: bottom.build(),
  };
}

/** Subtle vanilla-style wireframe selection box around hovered block */
export function buildSelectionBoxGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const eps = 0.004;
  const x0 = -eps;
  const y0 = -eps;
  const z0 = -eps;
  const x1 = w + eps;
  const y1 = h + eps;
  const z1 = d + eps;

  const verts = new Float32Array([
    // Bottom ring
    x0, y0, z0, x1, y0, z0,
    x1, y0, z0, x1, y0, z1,
    x1, y0, z1, x0, y0, z1,
    x0, y0, z1, x0, y0, z0,
    // Top ring
    x0, y1, z0, x1, y1, z0,
    x1, y1, z0, x1, y1, z1,
    x1, y1, z1, x0, y1, z1,
    x0, y1, z1, x0, y1, z0,
    // Vertical edges
    x0, y0, z0, x0, y1, z0,
    x1, y0, z0, x1, y1, z0,
    x1, y0, z1, x1, y1, z1,
    x0, y0, z1, x0, y1, z1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  return geo;
}
