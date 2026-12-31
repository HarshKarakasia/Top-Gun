import { GAME_CONFIG } from '../config';
import type { WorldSurface } from '../physics/types';
import type { QualityLevel } from '../settings/graphicsSettings';
import { createTerrainSampler } from './terrainMath';

export interface ErodedHeightmap extends WorldSurface {
  resolution: number;
  worldSize: number;
  halfSize: number;
  cellSize: number;
  heights: Float32Array;
  moisture: Float32Array;
  erosionEnabled: boolean;
  generationMs: number;
  getGroundHeight(x: number, z: number): number;
  getMoisture(x: number, z: number): number;
  isOverWater(x: number, z: number): boolean;
}

const mapCache = new Map<string, ErodedHeightmap>();

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function qualityToParams(quality: QualityLevel): { resolution: number; droplets: number } {
  if (quality === 'low') return { resolution: 160, droplets: 0 };
  if (quality === 'high') return { resolution: 320, droplets: 48_000 };
  return { resolution: 224, droplets: 24_000 };
}

function getRunwayMask(x: number, z: number): number {
  const blend = GAME_CONFIG.world.runwayBlendMargin;
  let mask = 1;
  for (const af of GAME_CONFIG.airfields) {
    const halfW = af.width * 0.5 + 85;
    const halfL = af.length * 0.5 + 140;
    const dx = Math.max(0, Math.abs(x - af.x) - halfW);
    const dz = Math.max(0, Math.abs(z - af.z) - halfL);
    const dist = Math.hypot(dx, dz);
    if (dist <= 0) return 0;
    if (dist < blend) {
      const t = dist / blend;
      const smooth = t * t * (3 - 2 * t);
      if (smooth < mask) mask = smooth;
    }
  }
  return mask;
}

/**
 * Generates (or returns cached) fixed-size heightmap with optional seeded
 * particle-based hydraulic erosion and flow-accumulated moisture map.
 * Keeps all 3 airfields strictly flat.
 */
export function buildErodedHeightmap(
  quality: QualityLevel = 'medium',
  erosionEnabled = true,
  seed: number = GAME_CONFIG.world.seed,
): ErodedHeightmap {
  const { resolution, droplets } = qualityToParams(quality);
  const effectiveErosion = erosionEnabled && droplets > 0;
  const cacheKey = `${seed}:${resolution}:${effectiveErosion ? 1 : 0}`;
  const cached = mapCache.get(cacheKey);
  if (cached) return cached;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const worldSize = 14_400; // meters covered by cached heightmap
  const halfSize = worldSize * 0.5;
  const cellSize = worldSize / (resolution - 1);

  const sampler = createTerrainSampler(seed);
  const heights = new Float32Array(resolution * resolution);
  const moisture = new Float32Array(resolution * resolution);
  const runwayMask = new Float32Array(resolution * resolution);

  for (let iz = 0; iz < resolution; iz++) {
    const wz = -halfSize + iz * cellSize;
    for (let ix = 0; ix < resolution; ix++) {
      const wx = -halfSize + ix * cellSize;
      const idx = iz * resolution + ix;
      const h = sampler.getGroundHeight(wx, wz);
      heights[idx] = h;
      runwayMask[idx] = getRunwayMask(wx, wz);
      // Baseline moisture higher near water/low valleys, drier on high peaks
      const valleyWet = Math.max(0, Math.min(1, 1 - (h - GAME_CONFIG.world.waterLevel) / 420));
      moisture[idx] = 0.22 + valleyWet * 0.5;
    }
  }

  // Particle-based hydraulic erosion pass (seeded & runway-protected)
  if (effectiveErosion) {
    const rng = createSeededRandom(seed ^ 0x51a7c3);
    const maxSteps = 26;
    const inertia = 0.22;
    const capacityFactor = 4.2;
    const erodeSpeed = 0.28;
    const depositSpeed = 0.24;
    const evaporateSpeed = 0.035;
    const gravity = 4.0;

    for (let d = 0; d < droplets; d++) {
      let px = 1 + rng() * (resolution - 3);
      let pz = 1 + rng() * (resolution - 3);
      let dirX = 0;
      let dirZ = 0;
      let speed = 1.0;
      let water = 1.0;
      let sediment = 0;

      for (let s = 0; s < maxSteps; s++) {
        const ix = Math.floor(px);
        const iz = Math.floor(pz);
        if (ix < 1 || iz < 1 || ix >= resolution - 2 || iz >= resolution - 2) break;

        const u = px - ix;
        const v = pz - iz;
        const idx00 = iz * resolution + ix;
        const h00 = heights[idx00]!;
        const h10 = heights[idx00 + 1]!;
        const h01 = heights[idx00 + resolution]!;
        const h11 = heights[idx00 + resolution + 1]!;

        // Height & gradient
        const gradX = (h10 - h00) * (1 - v) + (h11 - h01) * v;
        const gradZ = (h01 - h00) * (1 - u) + (h11 - h10) * u;
        const oldH =
          (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;

        // Protect sea floor & airfields
        const mask = runwayMask[idx00]!;
        if (oldH <= GAME_CONFIG.world.waterLevel + 1 || mask <= 0.05) break;

        dirX = dirX * inertia - gradX * (1 - inertia);
        dirZ = dirZ * inertia - gradZ * (1 - inertia);
        const len = Math.hypot(dirX, dirZ);
        if (len < 1e-5) break;
        dirX /= len;
        dirZ /= len;

        const nx = px + dirX;
        const nz = pz + dirZ;
        if (nx < 1 || nz < 1 || nx >= resolution - 2 || nz >= resolution - 2) break;

        const nix = Math.floor(nx);
        const niz = Math.floor(nz);
        const nu = nx - nix;
        const nv = nz - niz;
        const nIdx = niz * resolution + nix;
        const newH =
          (heights[nIdx]! * (1 - nu) + heights[nIdx + 1]! * nu) * (1 - nv) +
          (heights[nIdx + resolution]! * (1 - nu) + heights[nIdx + resolution + 1]! * nu) * nv;

        const deltaH = newH - oldH;
        const capacity = Math.max(-deltaH, 0.35) * speed * water * capacityFactor;

        if (sediment > capacity || deltaH > 0) {
          const deposit =
            deltaH > 0
              ? Math.min(deltaH, sediment)
              : (sediment - capacity) * depositSpeed;
          const amount = deposit * mask;
          sediment -= amount;
          heights[idx00] = h00 + amount * (1 - u) * (1 - v);
          heights[idx00 + 1] = h10 + amount * u * (1 - v);
          heights[idx00 + resolution] = h01 + amount * (1 - u) * v;
          heights[idx00 + resolution + 1] = h11 + amount * u * v;
        } else {
          const erode = Math.min((capacity - sediment) * erodeSpeed, -deltaH * 0.65);
          const amount = erode * mask;
          sediment += amount;
          heights[idx00] = h00 - amount * (1 - u) * (1 - v);
          heights[idx00 + 1] = h10 - amount * u * (1 - v);
          heights[idx00 + resolution] = h01 - amount * (1 - u) * v;
          heights[idx00 + resolution + 1] = h11 - amount * u * v;
        }

        // Accumulate moisture along eroded flow paths
        moisture[idx00] = Math.min(1, moisture[idx00]! + 0.025 * water);

        speed = Math.sqrt(Math.max(0.1, speed * speed + Math.max(0, -deltaH) * gravity));
        water *= 1 - evaporateSpeed;
        px = nx;
        pz = nz;
      }
    }
  }

  // Re-enforce strict flatness on every airfield runway after erosion
  for (const af of GAME_CONFIG.airfields) {
    const minIx = Math.max(0, Math.floor((af.x - af.width + halfSize - 70) / cellSize));
    const maxIx = Math.min(resolution - 1, Math.ceil((af.x + af.width + halfSize + 70) / cellSize));
    const minIz = Math.max(0, Math.floor((af.z - af.length * 0.5 + halfSize - 100) / cellSize));
    const maxIz = Math.min(resolution - 1, Math.ceil((af.z + af.length * 0.5 + halfSize + 100) / cellSize));
    const halfW = af.width * 0.5 + 65;
    const halfL = af.length * 0.5 + 120;

    for (let iz = minIz; iz <= maxIz; iz++) {
      const wz = -halfSize + iz * cellSize;
      for (let ix = minIx; ix <= maxIx; ix++) {
        const wx = -halfSize + ix * cellSize;
        if (Math.abs(wx - af.x) <= halfW && Math.abs(wz - af.z) <= halfL) {
          heights[iz * resolution + ix] = af.elevation;
        }
      }
    }
  }

  const sampleBilinear = (grid: Float32Array, wx: number, wz: number): number => {
    const gx = (wx + halfSize) / cellSize;
    const gz = (wz + halfSize) / cellSize;
    const clampedX = Math.max(0, Math.min(resolution - 1.001, gx));
    const clampedZ = Math.max(0, Math.min(resolution - 1.001, gz));
    const ix = Math.floor(clampedX);
    const iz = Math.floor(clampedZ);
    const u = clampedX - ix;
    const v = clampedZ - iz;
    const idx = iz * resolution + ix;
    const a = grid[idx]!;
    const b = grid[idx + 1]!;
    const c = grid[idx + resolution]!;
    const d = grid[idx + resolution + 1]!;
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };

  const getGroundHeight = (wx: number, wz: number): number => {
    if (Math.abs(wx) > halfSize - cellSize || Math.abs(wz) > halfSize - cellSize) {
      return sampler.getGroundHeight(wx, wz);
    }
    return sampleBilinear(heights, wx, wz);
  };

  const getMoisture = (wx: number, wz: number): number => {
    if (Math.abs(wx) > halfSize - cellSize || Math.abs(wz) > halfSize - cellSize) {
      return 0.35;
    }
    return sampleBilinear(moisture, wx, wz);
  };

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const result: ErodedHeightmap = {
    resolution,
    worldSize,
    halfSize,
    cellSize,
    heights,
    moisture,
    erosionEnabled: effectiveErosion,
    generationMs: t1 - t0,
    getGroundHeight,
    getMoisture,
    isOverWater: (wx, wz) => getGroundHeight(wx, wz) < GAME_CONFIG.world.waterLevel,
  };

  mapCache.set(cacheKey, result);
  return result;
}
