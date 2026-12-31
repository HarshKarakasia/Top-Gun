import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import type { FlightTelemetry } from '../physics/types';
import { createTerrainSampler } from '../world/terrainMath';
import { ChaseCamera } from './chaseCamera';

const ZERO_ORBIT = {
  orbitYawDelta: 0,
  orbitPitchDelta: 0,
  zoomDelta: 0,
  mouseDragX: 0,
  mouseDragY: 0,
  preset: null,
} as const;

describe('ChaseCamera zero-lag distance', () => {
  it('maintains identical distance to the jet at both low and high speeds', () => {
    const cam = new ChaseCamera(16 / 9);
    const identityQuat = { x: 0, y: 0, z: 0, w: 1 };

    const slowTel = { speed: 60, isStalling: false, stallWarning: false, stallSeverity: 0 } as FlightTelemetry;
    const fastTel = { speed: 360, isStalling: false, stallWarning: false, stallSeverity: 0 } as FlightTelemetry;

    // Low speed step
    const slowPos = { x: 0, y: 260, z: -10 };
    cam.update(slowPos, identityQuat, slowTel, ZERO_ORBIT, 1 / 60, 1);
    const slowDist = Math.hypot(
      cam.camera.position.x - slowPos.x,
      cam.camera.position.y - slowPos.y,
      cam.camera.position.z - slowPos.z,
    );

    // High speed step (jumping 60m in a single tick shouldn't introduce lag!)
    const fastPos = { x: 0, y: 260, z: -500 };
    cam.update(fastPos, identityQuat, fastTel, ZERO_ORBIT, 1 / 60, 2);
    const fastDist = Math.hypot(
      cam.camera.position.x - fastPos.x,
      cam.camera.position.y - fastPos.y,
      cam.camera.position.z - fastPos.z,
    );

    // Exact rigid offset (allowing tiny high-speed buffet shake < 0.1m)
    expect(slowDist).toBeCloseTo(GAME_CONFIG.camera.followDistance, 3);
    expect(fastDist).toBeCloseTo(GAME_CONFIG.camera.followDistance, 1);
    expect(fastDist).toBeCloseTo(slowDist, 1);
  });
});

describe('TerrainSampler (Milestone 2)', () => {
  it('keeps the runway area flat at configured elevation and generates varied terrain outside it', () => {
    const sampler = createTerrainSampler(GAME_CONFIG.world.seed);
    const expected = GAME_CONFIG.world.runwayElevation;

    expect(sampler.getGroundHeight(0, 0)).toBeCloseTo(expected, 4);
    expect(sampler.getGroundHeight(0, -600)).toBeCloseTo(expected, 4);
    expect(sampler.getGroundHeight(20, 100)).toBeCloseTo(expected, 4);

    // Sample a wide ring around the map to confirm mountains, valleys, and water exist
    let minH = Infinity;
    let maxH = -Infinity;
    for (let z = -6000; z <= 6000; z += 400) {
      for (let x = -6000; x <= 6000; x += 400) {
        const h = sampler.getGroundHeight(x, z);
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    expect(maxH).toBeGreaterThan(250); // mountains exist
    expect(minH).toBeLessThan(GAME_CONFIG.world.waterLevel); // water basins exist
  });
});
