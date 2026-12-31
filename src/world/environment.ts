import * as THREE from 'three';
import { GAME_CONFIG } from '../config';

export interface Environment {
  update(jetRenderPos: THREE.Vector3, originOffset: { x: number; y: number; z: number }): void;
  dispose(): void;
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

function createCloudLayer(): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'clouds';

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({
    color: 0xf4f8fc,
    transparent: true,
    opacity: 0.68,
  });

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
      const w = 160 + rand() * 240;
      const h = 30 + rand() * 38;
      const d = 120 + rand() * 190;
      puff.scale.set(w, h, d);
      puff.position.set((rand() - 0.5) * 200, (rand() - 0.5) * 20, (rand() - 0.5) * 160);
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

  const hemiLight = new THREE.HemisphereLight(0xd9edff, 0x4b5c49, 1.0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4dc, 1.65);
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

  const clouds = createCloudLayer();
  scene.add(clouds.group);

  return {
    update(jetRenderPos: THREE.Vector3, originOffset: { x: number; y: number; z: number }): void {
      sky.mesh.position.copy(jetRenderPos);
      clouds.group.position.set(-originOffset.x, -originOffset.y, -originOffset.z);
    },
    dispose(): void {
      sky.dispose();
      clouds.dispose();
    },
  };
}
