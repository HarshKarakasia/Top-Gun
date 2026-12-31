import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { GAME_CONFIG } from '../config';
import type { WorldSurface } from '../physics/types';

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

export interface TerrainSampler extends WorldSurface {
  getGroundHeight(x: number, z: number): number;
  getSurfaceColor(x: number, z: number, height: number): [number, number, number];
  isOverWater(x: number, z: number): boolean;
}

export function createTerrainSampler(seed: number = GAME_CONFIG.world.seed): TerrainSampler {
  const cfg = GAME_CONFIG.world;
  const rng = createSeededRandom(seed);
  const noiseBase: NoiseFunction2D = createNoise2D(rng);
  const noiseRidge: NoiseFunction2D = createNoise2D(rng);
  const noiseDetail: NoiseFunction2D = createNoise2D(rng);

  const halfW = cfg.runwayHalfWidth + 60; // extra flat apron around runway
  const minZ = -cfg.runwayLength * 0.72 - 120;
  const maxZ = cfg.runwayLength * 0.28 + 120;
  const blend = cfg.runwayBlendMargin;

  const sampleRawHeight = (x: number, z: number): number => {
    // Low-frequency continental mask (valleys, bays & mountain ranges)
    const continent = noiseBase(x * 0.00018, z * 0.00018);
    // Ridged mountain noise for dramatic peaks & canyons
    const r1 = 1 - Math.abs(noiseRidge(x * 0.00042, z * 0.00042));
    const r2 = 1 - Math.abs(noiseRidge(x * 0.00095 + 17.3, z * 0.00095 - 11.7));
    const ridge = r1 * r1 * 0.72 + r2 * r2 * 0.28;
    // Gentle fine hills
    const detail = noiseDetail(x * 0.0021, z * 0.0021) * 18;

    const baseElevation = continent * 260 + 25;
    const mountainMask = smoothstep01((continent + 0.12) / 0.72);
    const mountains = ridge * mountainMask * 680;

    let h = baseElevation + mountains + detail;
    // Deepen ocean basins smoothly below sea level
    if (h < cfg.waterLevel) {
      h = cfg.waterLevel - Math.pow(cfg.waterLevel - h, 0.88) * 1.1;
    }
    return h;
  };

  const getRunwayBlend = (x: number, z: number): number => {
    const dx = Math.max(0, Math.abs(x) - halfW);
    const dz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0) return 1;
    if (dist >= blend) return 0;
    return 1 - smoothstep01(dist / blend);
  };

  const getGroundHeight = (x: number, z: number): number => {
    const w = getRunwayBlend(x, z);
    if (w >= 1) return cfg.runwayElevation;
    const raw = sampleRawHeight(x, z);
    if (w <= 0) return raw;
    return raw + (cfg.runwayElevation - raw) * w;
  };

  const getSurfaceColor = (_x: number, _z: number, h: number): [number, number, number] => {
    // Rich natural biome palette (sand -> lush valley -> alpine pine -> granite -> snow)
    if (h < cfg.waterLevel - 8) return [0.18, 0.27, 0.30]; // deep seabed
    if (h < cfg.waterLevel + 6) return [0.76, 0.71, 0.56]; // beach / sandbar
    if (h < 120) {
      const t = smoothstep01((h - 6) / 114);
      return [0.32 + t * 0.04, 0.48 - t * 0.06, 0.27 - t * 0.04]; // valley meadow
    }
    if (h < 340) {
      const t = smoothstep01((h - 120) / 220);
      return [0.27 + t * 0.14, 0.38 - t * 0.04, 0.23 + t * 0.12]; // forested slopes
    }
    if (h < 560) {
      const t = smoothstep01((h - 340) / 220);
      return [0.44 + t * 0.10, 0.43 + t * 0.09, 0.42 + t * 0.09]; // alpine rock
    }
    const t = smoothstep01((h - 560) / 140);
    return [0.54 + t * 0.38, 0.53 + t * 0.39, 0.52 + t * 0.42]; // snow peaks
  };

  const isOverWater = (x: number, z: number): boolean => getGroundHeight(x, z) < cfg.waterLevel;

  return {
    getGroundHeight,
    getSurfaceColor,
    isOverWater,
  };
}
