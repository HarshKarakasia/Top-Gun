import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import { createPresetSettings } from '../settings/graphicsSettings';
import { buildErodedHeightmap } from './erosion';

describe('Milestone 5 Stage 1: Erosion, Heightmap Cache & Graphics Settings', () => {
  it('generates a deterministic eroded heightmap and returns the cached instance on repeat calls', () => {
    const hm1 = buildErodedHeightmap('low', false, GAME_CONFIG.world.seed);
    const hm2 = buildErodedHeightmap('low', false, GAME_CONFIG.world.seed);
    expect(hm1).toBe(hm2); // cached instance

    const eroded = buildErodedHeightmap('medium', true, GAME_CONFIG.world.seed);
    expect(eroded.erosionEnabled).toBe(true);
    expect(eroded.resolution).toBeGreaterThan(hm1.resolution);
    expect(eroded.generationMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps all 3 airfield runways strictly flat after hydraulic erosion', () => {
    const eroded = buildErodedHeightmap('medium', true, GAME_CONFIG.world.seed);
    for (const af of GAME_CONFIG.airfields) {
      const center = eroded.getGroundHeight(af.x, af.z);
      const north = eroded.getGroundHeight(af.x, af.z - af.length * 0.35);
      const south = eroded.getGroundHeight(af.x, af.z + af.length * 0.35);
      expect(center).toBeCloseTo(af.elevation, 1);
      expect(north).toBeCloseTo(af.elevation, 1);
      expect(south).toBeCloseTo(af.elevation, 1);
    }
  });

  it('samples valid moisture values [0, 1] and provides Low/Medium/High presets', () => {
    const hm = buildErodedHeightmap('medium', true, GAME_CONFIG.world.seed);
    const m = hm.getMoisture(0, -1500);
    expect(m).toBeGreaterThanOrEqual(0);
    expect(m).toBeLessThanOrEqual(1);

    const low = createPresetSettings('low');
    const high = createPresetSettings('high');
    expect(low.erosionEnabled).toBe(false);
    expect(high.erosionEnabled).toBe(true);
    expect(high.godRaysEnabled).toBe(true);
  });
});
