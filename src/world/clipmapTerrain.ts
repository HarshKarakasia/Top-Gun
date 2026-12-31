import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import type { GraphicsSettings, QualityLevel } from '../settings/graphicsSettings';
import { buildErodedHeightmap, type ErodedHeightmap } from './erosion';
import { createTerrainTextureSet, type TerrainTextureSet } from './terrainTextures';

function clipmapConfigForQuality(quality: QualityLevel): {
  levels: number;
  ringGridSize: number;
  baseCellSize: number;
} {
  if (quality === 'low') return { levels: 5, ringGridSize: 48, baseCellSize: 32 };
  if (quality === 'high') return { levels: 6, ringGridSize: 80, baseCellSize: 18 };
  return { levels: 6, ringGridSize: 64, baseCellSize: 22 };
}

/**
 * Create a solid grid (level 0) or hollow square clipmap ring (level > 0)
 * of size (ringGridSize * ringGridSize) cells in normalized unit cell coordinates.
 */
function createClipmapRingGeometry(gridSize: number, isHollow: boolean): THREE.BufferGeometry {
  const half = gridSize / 2;
  const innerHalf = gridSize / 4;
  const row = gridSize + 1;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= gridSize; iz++) {
    const z = iz - half;
    for (let ix = 0; ix <= gridSize; ix++) {
      const x = ix - half;
      positions.push(x, 0, z);
    }
  }

  for (let iz = 0; iz < gridSize; iz++) {
    const z0 = iz - half;
    for (let ix = 0; ix < gridSize; ix++) {
      const x0 = ix - half;
      if (isHollow && x0 >= -innerHalf && x0 < innerHalf && z0 >= -innerHalf && z0 < innerHalf) {
        continue;
      }
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

function buildHeightMoistureTexture(hm: ErodedHeightmap): THREE.DataTexture {
  const n = hm.resolution;
  // R = height (m), G = moisture (0..1), B = 0, A = 1
  const data = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = hm.heights[i]!;
    data[i * 4 + 1] = hm.moisture[i]!;
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 1;
  }

  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  // NearestFilter + manual bilinear in GLSL guarantees identical behavior on all WebGL GPUs
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class ClipmapTerrain {
  readonly group = new THREE.Group();
  heightmap: ErodedHeightmap;

  private readonly rings: { mesh: THREE.Mesh; cellSize: number; material: THREE.ShaderMaterial }[] =
    [];
  private readonly textures: TerrainTextureSet;
  private heightTex: THREE.DataTexture;
  private readonly waterMesh: THREE.Mesh;
  private readonly runwayGroup = new THREE.Group();
  private readonly disposables: { dispose: () => void }[] = [];

  private settings: GraphicsSettings;
  private lastFrameCostMs = 0;

  constructor(scene: THREE.Scene, settings: GraphicsSettings) {
    this.group.name = 'clipmap-open-world';
    this.settings = { ...settings };
    scene.add(this.group);

    this.heightmap = buildErodedHeightmap(
      settings.terrainQuality,
      settings.erosionEnabled,
      GAME_CONFIG.world.seed,
    );
    this.heightTex = buildHeightMoistureTexture(this.heightmap);
    this.textures = createTerrainTextureSet(256);

    // Wide ocean water plane
    const waterSize = 26_000;
    const waterGeo = new THREE.PlaneGeometry(waterSize, waterSize, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x165b82,
      metalness: 0.25,
      roughness: 0.16,
      transparent: true,
      opacity: 0.88,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.name = 'ocean-water';
    this.waterMesh.position.y = GAME_CONFIG.world.waterLevel;
    this.group.add(this.waterMesh);
    this.disposables.push(waterGeo, waterMat);

    // Build all 3 paved airfields
    this.buildRunways();
    this.group.add(this.runwayGroup);

    // Build nested geometry clipmap rings
    this.rebuildRings();
  }

  private buildRunways(): void {
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf4f4ec });
    const lightGeo = new THREE.SphereGeometry(0.55, 6, 6);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffe08a });
    const asphaltMat = new THREE.MeshStandardMaterial({
      color: 0x2f343a,
      roughness: 0.85,
      metalness: 0.05,
    });
    const dashGeo = new THREE.PlaneGeometry(1.8, 36);
    dashGeo.rotateX(-Math.PI / 2);
    const barGeo = new THREE.PlaneGeometry(2.6, 26);
    barGeo.rotateX(-Math.PI / 2);
    this.disposables.push(stripeMat, lightGeo, edgeMat, asphaltMat, dashGeo, barGeo);

    for (const af of GAME_CONFIG.airfields) {
      const afGroup = new THREE.Group();
      afGroup.position.set(af.x, af.elevation + 0.16, af.z);

      const asphaltGeo = new THREE.PlaneGeometry(af.width, af.length);
      asphaltGeo.rotateX(-Math.PI / 2);
      this.disposables.push(asphaltGeo);
      afGroup.add(new THREE.Mesh(asphaltGeo, asphaltMat));

      for (let z = -af.length * 0.44; z <= af.length * 0.44; z += 72) {
        const dash = new THREE.Mesh(dashGeo, stripeMat);
        dash.position.set(0, 0.08, z);
        afGroup.add(dash);
      }

      for (const end of [-1, 1]) {
        const endZ = end * (af.length * 0.48);
        for (let x = -af.width * 0.36; x <= af.width * 0.36; x += 6.2) {
          if (Math.abs(x) < 2) continue;
          const bar = new THREE.Mesh(barGeo, stripeMat);
          bar.position.set(x, 0.09, endZ);
          afGroup.add(bar);
        }
      }

      for (let z = -af.length * 0.48; z <= af.length * 0.48; z += 110) {
        for (const side of [-1, 1]) {
          const l = new THREE.Mesh(lightGeo, edgeMat);
          l.position.set(side * (af.width * 0.52), 0.5, z);
          afGroup.add(l);
        }
      }

      this.runwayGroup.add(afGroup);
    }
  }

  private createRingMaterial(cellSize: number, ringGridSize: number): THREE.ShaderMaterial {
    const sunDir = new THREE.Vector3(
      GAME_CONFIG.world.sunDirection.x,
      GAME_CONFIG.world.sunDirection.y,
      GAME_CONFIG.world.sunDirection.z,
    ).normalize();

    return new THREE.ShaderMaterial({
      uniforms: {
        uHeightMap: { value: this.heightTex },
        uMapSize: { value: this.heightmap.worldSize },
        uMapRes: { value: this.heightmap.resolution },
        uRingCenterWorld: { value: new THREE.Vector2(0, 0) },
        uOriginOffset: { value: new THREE.Vector3(0, 0, 0) },
        uCellSize: { value: cellSize },
        uRingHalfExtent: { value: (ringGridSize * 0.5) * cellSize },
        uSunDir: { value: sunDir },
        uFogColor: { value: new THREE.Color(0xd4e5f3) },
        uFogNear: { value: GAME_CONFIG.world.fogNear },
        uFogFar: { value: GAME_CONFIG.world.fogFar },
        uWaterLevel: { value: GAME_CONFIG.world.waterLevel },
        uSplatting: { value: this.settings.splattingEnabled ? 1.0 : 0.0 },
        uGrassTex: { value: this.textures.grass },
        uRockTex: { value: this.textures.rock },
        uSandTex: { value: this.textures.sand },
        uSnowTex: { value: this.textures.snow },
      },
      vertexShader: /* glsl */ `
        uniform sampler2D uHeightMap;
        uniform float uMapSize;
        uniform float uMapRes;
        uniform vec2 uRingCenterWorld;
        uniform vec3 uOriginOffset;
        uniform float uCellSize;
        uniform float uRingHalfExtent;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vMoisture;
        varying float vDist;

        vec2 sampleHM(vec2 worldXZ) {
          vec2 uv = (worldXZ + uMapSize * 0.5) / uMapSize;
          uv = clamp(uv, vec2(0.0), vec2(0.9999));
          vec2 g = uv * (uMapRes - 1.0);
          vec2 i0 = floor(g);
          vec2 f = g - i0;
          vec2 t00 = (i0 + vec2(0.5, 0.5)) / uMapRes;
          vec2 t10 = (i0 + vec2(1.5, 0.5)) / uMapRes;
          vec2 t01 = (i0 + vec2(0.5, 1.5)) / uMapRes;
          vec2 t11 = (i0 + vec2(1.5, 1.5)) / uMapRes;
          vec2 a = texture2D(uHeightMap, t00).rg;
          vec2 b = texture2D(uHeightMap, t10).rg;
          vec2 c = texture2D(uHeightMap, t01).rg;
          vec2 d = texture2D(uHeightMap, t11).rg;
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        void main() {
          vec2 worldXZ = uRingCenterWorld + position.xz * uCellSize;
          vec2 hm = sampleHM(worldXZ);
          float h = hm.x;

          // Compute seamless central-difference normal
          float eps = max(24.0, uCellSize * 0.65);
          float hL = sampleHM(worldXZ - vec2(eps, 0.0)).x;
          float hR = sampleHM(worldXZ + vec2(eps, 0.0)).x;
          float hD = sampleHM(worldXZ - vec2(0.0, eps)).x;
          float hU = sampleHM(worldXZ + vec2(0.0, eps)).x;
          vNormal = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));

          vec3 worldPos = vec3(worldXZ.x, h, worldXZ.y);
          vWorldPos = worldPos;
          vMoisture = hm.y;

          vec3 renderPos = worldPos - uOriginOffset;
          vec4 mvPosition = modelViewMatrix * vec4(renderPos, 1.0);
          vDist = -mvPosition.z;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform float uWaterLevel;
        uniform float uSplatting;
        uniform sampler2D uGrassTex;
        uniform sampler2D uRockTex;
        uniform sampler2D uSandTex;
        uniform sampler2D uSnowTex;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vMoisture;
        varying float vDist;

        // Dual-scale anti-tiling sample (rotated second octave breaks up grid repeat)
        vec3 sampleAntiTile(sampler2D tex, vec2 uv) {
          vec3 c1 = texture2D(tex, uv).rgb;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 c2 = texture2D(tex, rot * (uv * 0.37) + vec2(0.41, 0.19)).rgb;
          return mix(c1, c2, 0.42);
        }

        // Triplanar mapping on steep cliff slopes to eliminate vertical stretching
        vec3 sampleTriplanarRock(vec3 wp, vec3 n) {
          vec3 blend = abs(n);
          blend = pow(blend, vec3(3.0));
          blend /= max(0.0001, blend.x + blend.y + blend.z);
          float s = 0.008;
          vec3 rx = sampleAntiTile(uRockTex, wp.zy * s);
          vec3 ry = sampleAntiTile(uRockTex, wp.xz * s);
          vec3 rz = sampleAntiTile(uRockTex, wp.xy * s);
          return rx * blend.x + ry * blend.y + rz * blend.z;
        }

        void main() {
          vec3 n = normalize(vNormal);
          float h = vWorldPos.y;
          float slope = 1.0 - clamp(n.y, 0.0, 1.0);

          vec3 albedo;
          if (uSplatting > 0.5) {
            vec2 uv = vWorldPos.xz * 0.0085;
            vec3 sandCol = sampleAntiTile(uSandTex, uv);
            vec3 grassCol = sampleAntiTile(uGrassTex, uv);
            vec3 snowCol = sampleAntiTile(uSnowTex, uv * 0.85);
            vec3 rockCol = sampleTriplanarRock(vWorldPos, n);

            // Height, slope & moisture splatting weights
            float sandW = 1.0 - smoothstep(uWaterLevel - 2.0, uWaterLevel + 24.0, h);
            float moistureLush = mix(0.76, 1.16, clamp(vMoisture, 0.0, 1.0));
            grassCol *= vec3(0.95, moistureLush, 0.92);

            float rockSlopeW = smoothstep(0.18, 0.46, slope);
            float rockAltW = smoothstep(290.0, 500.0, h);
            float rockW = clamp(max(rockSlopeW, rockAltW * 0.85), 0.0, 1.0);

            float snowAltW = smoothstep(460.0, 620.0, h);
            float snowFlatW = 1.0 - smoothstep(0.32, 0.62, slope);
            float snowW = clamp(snowAltW * snowFlatW, 0.0, 1.0);

            albedo = mix(grassCol, sandCol, sandW);
            albedo = mix(albedo, rockCol, rockW);
            albedo = mix(albedo, snowCol, snowW);
          } else {
            // Simple height-based fallback when texture splatting is toggled OFF
            if (h < uWaterLevel + 8.0) albedo = vec3(0.74, 0.69, 0.54);
            else if (h < 220.0) albedo = vec3(0.31, 0.46, 0.25);
            else if (h < 460.0) albedo = vec3(0.45, 0.44, 0.42);
            else albedo = vec3(0.9, 0.92, 0.95);
          }

          // Directional sun + sky hemisphere lighting
          float ndl = max(dot(n, normalize(uSunDir)), 0.0);
          vec3 hemi = mix(vec3(0.30, 0.34, 0.30), vec3(0.62, 0.72, 0.82), n.y * 0.5 + 0.5);
          vec3 lit = albedo * (hemi * 0.68 + vec3(1.0, 0.95, 0.86) * ndl * 0.92);

          // Atmospheric distance fog
          float fogFactor = smoothstep(uFogNear, uFogFar, vDist);
          vec3 finalCol = mix(lit, uFogColor, fogFactor);
          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
    });
  }

  private rebuildRings(): void {
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.material.dispose();
    }
    this.rings.length = 0;

    const { levels, ringGridSize, baseCellSize } = clipmapConfigForQuality(
      this.settings.terrainQuality,
    );
    const activeLevels = this.settings.clipmapEnabled ? levels : 1;

    const solidGeo = createClipmapRingGeometry(ringGridSize, false);
    const hollowGeo = activeLevels > 1 ? createClipmapRingGeometry(ringGridSize, true) : solidGeo;

    for (let i = 0; i < activeLevels; i++) {
      const cellSize = this.settings.clipmapEnabled
        ? baseCellSize * Math.pow(2, i)
        : baseCellSize * 6;
      const mat = this.createRingMaterial(cellSize, ringGridSize);
      const geo = i === 0 ? solidGeo : hollowGeo;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `clipmap-ring-${i}`;
      mesh.frustumCulled = false; // vertex shader displaces vertices in world space
      this.group.add(mesh);
      this.rings.push({ mesh, cellSize, material: mat });
    }
  }

  applySettings(next: GraphicsSettings): void {
    const needsHeightmap =
      next.terrainQuality !== this.settings.terrainQuality ||
      next.erosionEnabled !== this.settings.erosionEnabled;
    const needsRings =
      needsHeightmap || next.clipmapEnabled !== this.settings.clipmapEnabled;

    this.settings = { ...next };

    if (needsHeightmap) {
      this.heightmap = buildErodedHeightmap(
        next.terrainQuality,
        next.erosionEnabled,
        GAME_CONFIG.world.seed,
      );
      this.heightTex.dispose();
      this.heightTex = buildHeightMoistureTexture(this.heightmap);
    }

    if (needsRings) {
      this.rebuildRings();
    } else {
      for (const r of this.rings) {
        r.material.uniforms['uSplatting']!.value = next.splattingEnabled ? 1.0 : 0.0;
      }
    }
  }

  getFrameCostMs(): number {
    return this.lastFrameCostMs;
  }

  getRingCount(): number {
    return this.rings.length;
  }

  update(
    jetWorldPos: { x: number; y: number; z: number },
    originOffset: { x: number; y: number; z: number },
  ): void {
    const t0 = performance.now();

    // Snap each clipmap ring to a multiple of 2*cellSize to prevent vertex swimming!
    for (const r of this.rings) {
      const snap = r.cellSize * 2;
      const cx = Math.round(jetWorldPos.x / snap) * snap;
      const cz = Math.round(jetWorldPos.z / snap) * snap;
      r.material.uniforms['uRingCenterWorld']!.value.set(cx, cz);
      r.material.uniforms['uOriginOffset']!.value.set(
        originOffset.x,
        originOffset.y,
        originOffset.z,
      );
    }

    this.waterMesh.position.set(
      Math.round(jetWorldPos.x / 1000) * 1000 - originOffset.x,
      GAME_CONFIG.world.waterLevel - originOffset.y,
      Math.round(jetWorldPos.z / 1000) * 1000 - originOffset.z,
    );
    this.runwayGroup.position.set(-originOffset.x, -originOffset.y, -originOffset.z);

    this.lastFrameCostMs = performance.now() - t0;
  }

  dispose(): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      if (!disposedGeos.has(r.mesh.geometry)) {
        disposedGeos.add(r.mesh.geometry);
        r.mesh.geometry.dispose();
      }
      r.material.dispose();
    }
    this.rings.length = 0;
    this.heightTex.dispose();
    this.textures.dispose();
    for (const d of this.disposables) d.dispose();
    this.group.removeFromParent();
  }
}
