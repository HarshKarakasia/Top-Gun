import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import { createTerrainSampler, type TerrainSampler } from './terrainMath';
import type { TerrainWorkerRequest, TerrainWorkerResponse } from './terrainWorker';

interface ActiveChunk {
  cx: number;
  cz: number;
  lod: 0 | 1 | 2;
  mesh: THREE.Mesh;
}

export class TerrainManager {
  readonly group = new THREE.Group();
  readonly sampler: TerrainSampler;

  private readonly worker: Worker;
  private readonly terrainMat: THREE.MeshLambertMaterial;
  private readonly waterMesh: THREE.Mesh;
  private readonly waterGeo: THREE.PlaneGeometry;
  private readonly waterMat: THREE.MeshPhongMaterial;
  private readonly runwayGroup = new THREE.Group();
  private readonly activeChunks = new Map<string, ActiveChunk>();
  private readonly pendingKeys = new Map<string, 0 | 1 | 2>();
  private readonly uploadQueue: TerrainWorkerResponse[] = [];
  private readonly disposables: { dispose: () => void }[] = [];

  private nextRequestId = 1;
  private lastCenterCx = Number.NaN;
  private lastCenterCz = Number.NaN;

  constructor(scene: THREE.Scene) {
    this.group.name = 'open-world-terrain';
    scene.add(this.group);

    this.sampler = createTerrainSampler(GAME_CONFIG.world.seed);

    this.terrainMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
    });
    this.disposables.push(this.terrainMat);

    // Wide ocean / water plane at sea level y = 0 (tracks floating origin)
    const waterSize = GAME_CONFIG.world.chunkSize * (GAME_CONFIG.world.viewRadiusChunks * 2 + 4);
    this.waterGeo = new THREE.PlaneGeometry(waterSize, waterSize, 1, 1);
    this.waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshPhongMaterial({
      color: 0x185c82,
      specular: 0x7ec0e8,
      shininess: 68,
      transparent: true,
      opacity: 0.88,
    });
    this.waterMesh = new THREE.Mesh(this.waterGeo, this.waterMat);
    this.waterMesh.name = 'ocean-water';
    this.waterMesh.position.y = GAME_CONFIG.world.waterLevel;
    this.group.add(this.waterMesh);
    this.disposables.push(this.waterGeo, this.waterMat);

    // Flat paved runway strip at origin for takeoff & landing
    this.buildRunway();
    this.group.add(this.runwayGroup);

    // Web Worker for background chunk mesh generation
    this.worker = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<TerrainWorkerResponse>): void => {
      this.uploadQueue.push(event.data);
    };
  }

  private buildRunway(): void {
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf4f4ec });
    const lightGeo = new THREE.SphereGeometry(0.55, 6, 6);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffe08a });
    const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x2f343a });
    const dashGeo = new THREE.PlaneGeometry(1.8, 36);
    dashGeo.rotateX(-Math.PI / 2);
    const barGeo = new THREE.PlaneGeometry(2.6, 26);
    barGeo.rotateX(-Math.PI / 2);
    this.disposables.push(stripeMat, lightGeo, edgeMat, asphaltMat, dashGeo, barGeo);

    for (const af of GAME_CONFIG.airfields) {
      const afGroup = new THREE.Group();
      const y = af.elevation + 0.15;
      afGroup.position.set(af.x, y, af.z);

      const asphaltGeo = new THREE.PlaneGeometry(af.width, af.length);
      asphaltGeo.rotateX(-Math.PI / 2);
      this.disposables.push(asphaltGeo);
      afGroup.add(new THREE.Mesh(asphaltGeo, asphaltMat));

      // Centerline dashes
      for (let z = -af.length * 0.44; z <= af.length * 0.44; z += 72) {
        const dash = new THREE.Mesh(dashGeo, stripeMat);
        dash.position.set(0, 0.08, z);
        afGroup.add(dash);
      }

      // Threshold piano keys
      for (const end of [-1, 1]) {
        const endZ = end * (af.length * 0.48);
        for (let x = -af.width * 0.36; x <= af.width * 0.36; x += 6.2) {
          if (Math.abs(x) < 2) continue;
          const bar = new THREE.Mesh(barGeo, stripeMat);
          bar.position.set(x, 0.09, endZ);
          afGroup.add(bar);
        }
      }

      // Edge lights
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

  private chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private desiredLod(distChunks: number): 0 | 1 | 2 {
    const cfg = GAME_CONFIG.world;
    if (distChunks <= cfg.lod0RadiusChunks) return 0;
    if (distChunks <= cfg.lod1RadiusChunks) return 1;
    return 2;
  }

  getActiveChunkCount(): number {
    return this.activeChunks.size;
  }

  update(
    jetWorldPos: { x: number; y: number; z: number },
    originOffset: { x: number; y: number; z: number },
  ): void {
    const cfg = GAME_CONFIG.world;
    const chunkSize = cfg.chunkSize;
    const centerCx = Math.round(jetWorldPos.x / chunkSize);
    const centerCz = Math.round(jetWorldPos.z / chunkSize);

    // Keep water & runway aligned in floating-origin render space
    this.waterMesh.position.set(
      Math.round(jetWorldPos.x / chunkSize) * chunkSize - originOffset.x,
      cfg.waterLevel - originOffset.y,
      Math.round(jetWorldPos.z / chunkSize) * chunkSize - originOffset.z,
    );
    this.runwayGroup.position.set(-originOffset.x, -originOffset.y, -originOffset.z);

    // Schedule chunk loads / unloads whenever jet moves into a new chunk
    if (centerCx !== this.lastCenterCx || centerCz !== this.lastCenterCz) {
      this.lastCenterCx = centerCx;
      this.lastCenterCz = centerCz;
      const radius = cfg.viewRadiusChunks;

      // Unload distant chunks
      for (const [key, chunk] of this.activeChunks) {
        const dist = Math.max(Math.abs(chunk.cx - centerCx), Math.abs(chunk.cz - centerCz));
        if (dist > radius + 1) {
          this.group.remove(chunk.mesh);
          chunk.mesh.geometry.dispose();
          this.activeChunks.delete(key);
        }
      }

      // Request missing or LOD-changed chunks (closest first)
      const requests: { cx: number; cz: number; lod: 0 | 1 | 2; dist: number }[] = [];
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dz));
          const cx = centerCx + dx;
          const cz = centerCz + dz;
          const lod = this.desiredLod(dist);
          const key = this.chunkKey(cx, cz);
          const existing = this.activeChunks.get(key);
          const pendingLod = this.pendingKeys.get(key);

          if (existing && existing.lod === lod) continue;
          if (pendingLod !== undefined && pendingLod === lod) continue;
          requests.push({ cx, cz, lod, dist });
        }
      }

      requests.sort((a, b) => a.dist - b.dist);
      for (const req of requests) {
        const key = this.chunkKey(req.cx, req.cz);
        this.pendingKeys.set(key, req.lod);
        const msg: TerrainWorkerRequest = {
          id: this.nextRequestId++,
          cx: req.cx,
          cz: req.cz,
          lod: req.lod,
          chunkSize,
          seed: cfg.seed,
        };
        this.worker.postMessage(msg);
      }
    }

    // Reposition active chunks relative to floating origin
    for (const chunk of this.activeChunks.values()) {
      chunk.mesh.position.set(
        chunk.cx * chunkSize - originOffset.x,
        -originOffset.y,
        chunk.cz * chunkSize - originOffset.z,
      );
    }

    // Throttle GPU buffer uploads (max 4 chunks per frame) to avoid frame spikes!
    let uploaded = 0;
    while (this.uploadQueue.length > 0 && uploaded < 4) {
      const data = this.uploadQueue.shift();
      if (!data) break;
      const key = this.chunkKey(data.cx, data.cz);
      const pendingLod = this.pendingKeys.get(key);
      if (pendingLod === data.lod) this.pendingKeys.delete(key);

      const dist = Math.max(Math.abs(data.cx - centerCx), Math.abs(data.cz - centerCz));
      if (dist > cfg.viewRadiusChunks + 1) continue;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
      geo.computeBoundingSphere();

      const old = this.activeChunks.get(key);
      if (old) {
        this.group.remove(old.mesh);
        old.mesh.geometry.dispose();
      }

      const mesh = new THREE.Mesh(geo, this.terrainMat);
      mesh.position.set(
        data.cx * chunkSize - originOffset.x,
        -originOffset.y,
        data.cz * chunkSize - originOffset.z,
      );
      this.group.add(mesh);
      this.activeChunks.set(key, { cx: data.cx, cz: data.cz, lod: data.lod, mesh });
      uploaded++;
    }
  }

  dispose(): void {
    this.worker.terminate();
    for (const chunk of this.activeChunks.values()) {
      this.group.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
    this.activeChunks.clear();
    for (const d of this.disposables) d.dispose();
    this.group.removeFromParent();
  }
}
