import * as THREE from 'three';
import { GAME_CONFIG } from '../config';

export interface Environment {
  update(jetPosition: THREE.Vector3): void;
  dispose(): void;
}

/**
 * Creates a crisp tiled canvas texture for Milestone 1's flat ground so
 * speed, altitude, and drift read clearly even before procedural terrain arrives.
 */
function createGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Soft sage-olive airfield plains base
    ctx.fillStyle = '#5c7258';
    ctx.fillRect(0, 0, size, size);

    // Subtle tonal checker so movement feels natural
    ctx.fillStyle = '#566b52';
    ctx.fillRect(0, 0, size / 2, size / 2);
    ctx.fillRect(size / 2, size / 2, size / 2, size / 2);

    // Secondary grid lines
    ctx.strokeStyle = 'rgba(220, 232, 210, 0.12)';
    ctx.lineWidth = 2;
    const step = size / 4;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i * step);
      ctx.lineTo(size, i * step);
      ctx.stroke();
    }

    // Major border line
    ctx.strokeStyle = 'rgba(235, 245, 226, 0.24)';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  const repeats = GAME_CONFIG.world.groundSize / (GAME_CONFIG.world.groundGridSpacing * 2);
  tex.repeat.set(repeats, repeats);
  tex.anisotropy = 8;
  return tex;
}

function createSkyDome(): { mesh: THREE.Mesh; dispose: () => void } {
  const skyGeo = new THREE.SphereGeometry(GAME_CONFIG.world.skyRadius, 32, 20);
  const sunDir = new THREE.Vector3(
    GAME_CONFIG.world.sunDirection.x,
    GAME_CONFIG.world.sunDirection.y,
    GAME_CONFIG.world.sunDirection.z,
  ).normalize();

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(0x1f5f9e) },
      uMidColor: { value: new THREE.Color(0x63a4d8) },
      uHorizonColor: { value: new THREE.Color(0xd7e8f5) },
      uGroundColor: { value: new THREE.Color(0x88a2b2) },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(0xfff4d4) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.22, h);
          float t2 = smoothstep(0.18, 0.88, h);
          col = mix(uHorizonColor, uMidColor, t1);
          col = mix(col, uTopColor, t2);
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.25, h));
        }

        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        // Soft atmospheric sun glow + crisp solar disc
        col += uSunColor * pow(sunAmt, 14.0) * 0.26;
        col += uSunColor * smoothstep(0.9985, 0.9996, sunAmt) * 0.9;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'sky-dome';
  return {
    mesh,
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}

/**
 * High-altitude reference cloud puffs so pitch/roll/speed read effortlessly in the sky.
 */
function createCloudLayer(): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'clouds';

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({
    color: 0xf4f8fc,
    transparent: true,
    opacity: 0.72,
  });

  // Deterministic pseudo-random placement so scenes look consistent across reloads
  let seed = 4219;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  const { cloudCount, cloudAltitudeMin, cloudAltitudeMax, cloudSpread } = GAME_CONFIG.world;
  for (let i = 0; i < cloudCount; i++) {
    const cluster = new THREE.Group();
    cluster.position.set(
      (rand() - 0.5) * cloudSpread * 2,
      cloudAltitudeMin + rand() * (cloudAltitudeMax - cloudAltitudeMin),
      (rand() - 0.5) * cloudSpread * 2,
    );

    const puffs = 3 + Math.floor(rand() * 3);
    for (let p = 0; p < puffs; p++) {
      const puff = new THREE.Mesh(geo, mat);
      const w = 130 + rand() * 190;
      const h = 28 + rand() * 34;
      const d = 100 + rand() * 160;
      puff.scale.set(w, h, d);
      puff.position.set((rand() - 0.5) * 180, (rand() - 0.5) * 18, (rand() - 0.5) * 140);
      cluster.add(puff);
    }

    group.add(cluster);
  }

  return {
    group,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

export function createEnvironment(scene: THREE.Scene): Environment {
  scene.background = new THREE.Color(0xcde2f2);
  scene.fog = new THREE.Fog(0xd4e5f3, GAME_CONFIG.world.fogNear, GAME_CONFIG.world.fogFar);

  const hemiLight = new THREE.HemisphereLight(0xd9edff, 0x51664a, 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4dc, 1.55);
  sunLight.position
    .set(
      GAME_CONFIG.world.sunDirection.x,
      GAME_CONFIG.world.sunDirection.y,
      GAME_CONFIG.world.sunDirection.z,
    )
    .normalize()
    .multiplyScalar(400);
  scene.add(sunLight);

  const sky = createSkyDome();
  scene.add(sky.mesh);

  const groundTex = createGroundTexture();
  const groundGeo = new THREE.PlaneGeometry(
    GAME_CONFIG.world.groundSize,
    GAME_CONFIG.world.groundSize,
  );
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshLambertMaterial({
    map: groundTex,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.name = 'flat-ground';
  ground.position.y = 0;
  scene.add(ground);

  // Subtle North-pointing runway-like reference strip at origin for takeoff/orientation feel
  const stripGeo = new THREE.PlaneGeometry(42, 1600);
  stripGeo.rotateX(-Math.PI / 2);
  const stripMat = new THREE.MeshLambertMaterial({ color: 0x3b4046 });
  const strip = new THREE.Mesh(stripGeo, stripMat);
  strip.position.set(0, 0.15, -450);
  scene.add(strip);

  const centerLineGeo = new THREE.PlaneGeometry(2.4, 1520);
  centerLineGeo.rotateX(-Math.PI / 2);
  const centerLineMat = new THREE.MeshBasicMaterial({ color: 0xf4f4ec });
  const centerLine = new THREE.Mesh(centerLineGeo, centerLineMat);
  centerLine.position.set(0, 0.25, -450);
  scene.add(centerLine);

  const clouds = createCloudLayer();
  scene.add(clouds.group);

  const gridSnap = GAME_CONFIG.world.groundGridSpacing * 2;

  return {
    update(jetPosition: THREE.Vector3): void {
      sky.mesh.position.copy(jetPosition);
      // Snap ground plane in grid multiples so infinite horizon stays seamless with zero swimming
      ground.position.x = Math.round(jetPosition.x / gridSnap) * gridSnap;
      ground.position.z = Math.round(jetPosition.z / gridSnap) * gridSnap;
    },
    dispose(): void {
      sky.dispose();
      groundTex.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      stripGeo.dispose();
      stripMat.dispose();
      centerLineGeo.dispose();
      centerLineMat.dispose();
      clouds.dispose();
    },
  };
}
