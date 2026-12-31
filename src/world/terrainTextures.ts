import * as THREE from 'three';

export interface TerrainTextureSet {
  grass: THREE.CanvasTexture;
  rock: THREE.CanvasTexture;
  sand: THREE.CanvasTexture;
  snow: THREE.CanvasTexture;
  dispose(): void;
}

function makeSeeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function buildSeamlessNoiseTexture(
  size: number,
  seed: number,
  baseRgb: [number, number, number],
  varRgb: [number, number, number],
  streakX = 1,
  streakY = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const rng = makeSeeded(seed);

    // Tileable value grid for smooth organic detail with zero edge seams
    const gridN = 16;
    const grid = new Float32Array(gridN * gridN);
    for (let i = 0; i < grid.length; i++) grid[i] = rng();

    const sampleTile = (u: number, v: number, freq: number): number => {
      const fx = ((u * freq) % gridN + gridN) % gridN;
      const fy = ((v * freq) % gridN + gridN) % gridN;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = (x0 + 1) % gridN;
      const y1 = (y0 + 1) % gridN;
      const tx = fx - x0;
      const ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const a = grid[y0 * gridN + x0]!;
      const b = grid[y0 * gridN + x1]!;
      const c = grid[y1 * gridN + x0]!;
      const d = grid[y1 * gridN + x1]!;
      return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
    };

    for (let y = 0; y < size; y++) {
      const v = (y / size) * streakY;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * streakX;
        const n1 = sampleTile(u, v, 4);
        const n2 = sampleTile(u + 3.1, v + 1.7, 8);
        const n3 = sampleTile(u + 7.4, v + 5.3, 16);
        const fine = (rng() - 0.5) * 0.14;
        const n = n1 * 0.52 + n2 * 0.31 + n3 * 0.17 + fine;

        const i = (y * size + x) * 4;
        data[i] = Math.max(0, Math.min(255, Math.round(baseRgb[0] + (n - 0.5) * varRgb[0])));
        data[i + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + (n - 0.5) * varRgb[1])));
        data[i + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + (n - 0.5) * varRgb[2])));
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export function createTerrainTextureSet(size = 256): TerrainTextureSet {
  const grass = buildSeamlessNoiseTexture(size, 101, [74, 118, 60], [42, 56, 30], 1, 1);
  const rock = buildSeamlessNoiseTexture(size, 202, [118, 114, 108], [62, 58, 52], 1, 2);
  const sand = buildSeamlessNoiseTexture(size, 303, [196, 182, 142], [38, 34, 28], 2, 1);
  const snow = buildSeamlessNoiseTexture(size, 404, [235, 240, 246], [28, 28, 24], 1, 1);

  return {
    grass,
    rock,
    sand,
    snow,
    dispose(): void {
      grass.dispose();
      rock.dispose();
      sand.dispose();
      snow.dispose();
    },
  };
}
