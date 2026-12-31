import { createTerrainSampler } from './terrainMath';

export interface TerrainWorkerRequest {
  id: number;
  cx: number;
  cz: number;
  lod: 0 | 1 | 2;
  chunkSize: number;
  seed: number;
}

export interface TerrainWorkerResponse {
  id: number;
  cx: number;
  cz: number;
  lod: 0 | 1 | 2;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

let cachedSeed = -1;
let sampler = createTerrainSampler(1337);

function segmentsForLod(lod: 0 | 1 | 2): number {
  if (lod === 0) return 36;
  if (lod === 1) return 18;
  return 9;
}

self.onmessage = (event: MessageEvent<TerrainWorkerRequest>): void => {
  const { id, cx, cz, lod, chunkSize, seed } = event.data;

  if (seed !== cachedSeed) {
    cachedSeed = seed;
    sampler = createTerrainSampler(seed);
  }

  const segs = segmentsForLod(lod);
  const gridVerts = (segs + 1) * (segs + 1);
  // Add skirt vertices along the 4 edges to hide any LOD seam cracks
  const skirtVerts = (segs + 1) * 4;
  const totalVerts = gridVerts + skirtVerts;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  const mainTris = segs * segs * 2;
  const skirtTris = segs * 4 * 2;
  const indices = new Uint32Array((mainTris + skirtTris) * 3);

  const originX = cx * chunkSize;
  const originZ = cz * chunkSize;
  const step = chunkSize / segs;
  const eps = Math.max(4, step * 0.5);

  // Main surface grid (positions are chunk-local for maximum float precision!)
  let vi = 0;
  for (let iz = 0; iz <= segs; iz++) {
    const localZ = iz * step - chunkSize * 0.5;
    const worldZ = originZ + localZ;
    for (let ix = 0; ix <= segs; ix++) {
      const localX = ix * step - chunkSize * 0.5;
      const worldX = originX + localX;
      const h = sampler.getGroundHeight(worldX, worldZ);

      positions[vi * 3] = localX;
      positions[vi * 3 + 1] = h;
      positions[vi * 3 + 2] = localZ;

      // Analytical central-difference normal for seamless cross-chunk shading
      const hL = sampler.getGroundHeight(worldX - eps, worldZ);
      const hR = sampler.getGroundHeight(worldX + eps, worldZ);
      const hD = sampler.getGroundHeight(worldX, worldZ - eps);
      const hU = sampler.getGroundHeight(worldX, worldZ + eps);
      let nx = hL - hR;
      let ny = 2 * eps;
      let nz = hD - hU;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      normals[vi * 3] = nx;
      normals[vi * 3 + 1] = ny;
      normals[vi * 3 + 2] = nz;

      const [cr, cg, cb] = sampler.getSurfaceColor(worldX, worldZ, h);
      // Slight rock darkening on steep cliffs
      const slopeShade = ny < 0.72 ? 0.85 : 1.0;
      colors[vi * 3] = cr * slopeShade;
      colors[vi * 3 + 1] = cg * slopeShade;
      colors[vi * 3 + 2] = cb * slopeShade;
      vi++;
    }
  }

  let ii = 0;
  const row = segs + 1;
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  // Drop skirts along all 4 boundaries to eliminate LOD seam cracks
  const skirtDrop = 65;
  const addSkirt = (getEdgeIdx: (i: number) => number, flip: boolean): void => {
    const startSkirt = vi;
    for (let i = 0; i <= segs; i++) {
      const e = getEdgeIdx(i);
      positions[vi * 3] = positions[e * 3]!;
      positions[vi * 3 + 1] = positions[e * 3 + 1]! - skirtDrop;
      positions[vi * 3 + 2] = positions[e * 3 + 2]!;
      normals[vi * 3] = normals[e * 3]!;
      normals[vi * 3 + 1] = normals[e * 3 + 1]!;
      normals[vi * 3 + 2] = normals[e * 3 + 2]!;
      colors[vi * 3] = colors[e * 3]!;
      colors[vi * 3 + 1] = colors[e * 3 + 1]!;
      colors[vi * 3 + 2] = colors[e * 3 + 2]!;
      vi++;
    }
    for (let i = 0; i < segs; i++) {
      const e0 = getEdgeIdx(i);
      const e1 = getEdgeIdx(i + 1);
      const s0 = startSkirt + i;
      const s1 = startSkirt + i + 1;
      if (flip) {
        indices[ii++] = e0;
        indices[ii++] = e1;
        indices[ii++] = s0;
        indices[ii++] = e1;
        indices[ii++] = s1;
        indices[ii++] = s0;
      } else {
        indices[ii++] = e0;
        indices[ii++] = s0;
        indices[ii++] = e1;
        indices[ii++] = e1;
        indices[ii++] = s0;
        indices[ii++] = s1;
      }
    }
  };

  addSkirt((i) => i, true); // North edge (-Z)
  addSkirt((i) => segs * row + i, false); // South edge (+Z)
  addSkirt((i) => i * row, false); // West edge (-X)
  addSkirt((i) => i * row + segs, true); // East edge (+X)

  const response: TerrainWorkerResponse = {
    id,
    cx,
    cz,
    lod,
    positions,
    normals,
    colors,
    indices,
  };

  self.postMessage(response, [
    positions.buffer,
    normals.buffer,
    colors.buffer,
    indices.buffer,
  ] as never);
};
