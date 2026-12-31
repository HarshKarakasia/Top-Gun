import * as THREE from 'three';
import type { CombatSnapshot } from '../ai/enemyAI';
import type { MissionDefinition, MissionStatus } from '../missions/missionManager';
import type { Vec3 } from '../physics/math';

interface Explosion {
  mesh: THREE.Mesh;
  worldPos: Vec3;
  ageSec: number;
}

export class MissionVisuals {
  readonly group = new THREE.Group();

  private readonly activeRingMat: THREE.MeshBasicMaterial;
  private readonly upcomingRingMat: THREE.MeshBasicMaterial;
  private readonly ringGeo: THREE.TorusGeometry;
  private readonly enemyMeshes = new Map<number, THREE.Group>();
  private readonly enemyGeoPool: THREE.BufferGeometry[] = [];
  private readonly enemyMatDark: THREE.MeshStandardMaterial;
  private readonly enemyMatRed: THREE.MeshStandardMaterial;

  private readonly tracerGeo: THREE.CylinderGeometry;
  private readonly playerTracerMat: THREE.MeshBasicMaterial;
  private readonly enemyTracerMat: THREE.MeshBasicMaterial;
  private readonly tracerPool: THREE.Mesh[] = [];

  private readonly missileGeo: THREE.ConeGeometry;
  private readonly missilePlayerMat: THREE.MeshBasicMaterial;
  private readonly missileEnemyMat: THREE.MeshBasicMaterial;
  private readonly missilePool: THREE.Mesh[] = [];

  private readonly flareGeo: THREE.SphereGeometry;
  private readonly flareMat: THREE.MeshBasicMaterial;
  private readonly flarePool: THREE.Mesh[] = [];

  private readonly explosionGeo: THREE.SphereGeometry;
  private readonly explosions: Explosion[] = [];

  private readonly ringGroup = new THREE.Group();
  private lastMissionId = '';
  private ringMeshes: THREE.Mesh[] = [];

  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.name = 'mission-and-combat';
    this.group.add(this.ringGroup);
    scene.add(this.group);

    this.ringGeo = new THREE.TorusGeometry(1, 0.045, 10, 40);
    this.activeRingMat = new THREE.MeshBasicMaterial({
      color: 0x3bf0ff,
      transparent: true,
      opacity: 0.85,
    });
    this.upcomingRingMat = new THREE.MeshBasicMaterial({
      color: 0x62ffb2,
      transparent: true,
      opacity: 0.28,
    });

    this.enemyMatDark = new THREE.MeshStandardMaterial({
      color: 0x2c333d,
      metalness: 0.6,
      roughness: 0.4,
    });
    this.enemyMatRed = new THREE.MeshStandardMaterial({
      color: 0xd93829,
      metalness: 0.35,
      roughness: 0.45,
    });

    this.tracerGeo = new THREE.CylinderGeometry(0.18, 0.18, 12, 6);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.playerTracerMat = new THREE.MeshBasicMaterial({ color: 0xfff08a });
    this.enemyTracerMat = new THREE.MeshBasicMaterial({ color: 0xff5a3c });

    this.missileGeo = new THREE.ConeGeometry(0.45, 5.2, 8);
    this.missileGeo.rotateX(-Math.PI / 2);
    this.missilePlayerMat = new THREE.MeshBasicMaterial({ color: 0xd8f8ff });
    this.missileEnemyMat = new THREE.MeshBasicMaterial({ color: 0xff453a });

    this.flareGeo = new THREE.SphereGeometry(2.6, 8, 8);
    this.flareMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.95,
    });

    this.explosionGeo = new THREE.SphereGeometry(1, 14, 10);
  }

  private createEnemyJetMesh(): THREE.Group {
    const g = new THREE.Group();

    const bodyGeo = new THREE.ConeGeometry(1.15, 11, 12);
    bodyGeo.rotateX(-Math.PI / 2);
    this.enemyGeoPool.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, this.enemyMatDark);
    body.scale.set(1.2, 0.62, 1);
    g.add(body);

    const wingGeo = new THREE.BoxGeometry(10.8, 0.22, 3.2);
    this.enemyGeoPool.push(wingGeo);
    const wings = new THREE.Mesh(wingGeo, this.enemyMatDark);
    wings.position.set(0, 0, 1.2);
    g.add(wings);

    const tipGeo = new THREE.BoxGeometry(1.2, 0.26, 2.2);
    this.enemyGeoPool.push(tipGeo);
    for (const side of [-1, 1]) {
      const tip = new THREE.Mesh(tipGeo, this.enemyMatRed);
      tip.position.set(side * 5.2, 0, 1.4);
      g.add(tip);
    }

    const finGeo = new THREE.BoxGeometry(0.2, 2.2, 2.1);
    this.enemyGeoPool.push(finGeo);
    const fin = new THREE.Mesh(finGeo, this.enemyMatRed);
    fin.position.set(0, 1.0, 3.6);
    g.add(fin);

    // Glowing red aggressor marker diamond for easy visual contrast
    const glowGeo = new THREE.SphereGeometry(0.55, 8, 8);
    this.enemyGeoPool.push(glowGeo);
    const glow = new THREE.Mesh(glowGeo, this.missileEnemyMat);
    glow.position.set(0, 0, 5.8);
    g.add(glow);

    return g;
  }

  spawnExplosion(worldPos: Vec3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffa638,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(this.explosionGeo, mat);
    this.group.add(mesh);
    this.explosions.push({ mesh, worldPos: { ...worldPos }, ageSec: 0 });
  }

  private ensurePoolSize(
    pool: THREE.Mesh[],
    count: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ): void {
    while (pool.length < count) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      this.group.add(m);
      pool.push(m);
    }
  }

  update(
    mission: MissionDefinition,
    missionStatus: MissionStatus,
    combat: CombatSnapshot,
    originOffset: Vec3,
    timeSec: number,
    dt: number,
  ): void {
    // 1. Waypoint gate rings
    if (this.lastMissionId !== mission.id) {
      this.lastMissionId = mission.id;
      for (const m of this.ringMeshes) this.ringGroup.remove(m);
      this.ringMeshes = [];
      for (let i = 0; i < mission.waypoints.length; i++) {
        const ring = new THREE.Mesh(this.ringGeo, this.upcomingRingMat);
        ring.scale.setScalar(mission.waypointRadius * 0.72);
        this.ringGroup.add(ring);
        this.ringMeshes.push(ring);
      }
    }

    for (let i = 0; i < mission.waypoints.length; i++) {
      const wp = mission.waypoints[i]!;
      const mesh = this.ringMeshes[i];
      if (!mesh) continue;

      if (missionStatus.completed || i < missionStatus.waypointIndex) {
        mesh.visible = false;
      } else {
        mesh.visible = true;
        mesh.position.set(wp.x - originOffset.x, wp.y - originOffset.y, wp.z - originOffset.z);
        const isActive = i === missionStatus.waypointIndex;
        mesh.material = isActive ? this.activeRingMat : this.upcomingRingMat;
        const pulse = isActive ? 1 + Math.sin(timeSec * 4.5) * 0.06 : 1;
        mesh.scale.setScalar(mission.waypointRadius * 0.72 * pulse);
        mesh.rotation.y = timeSec * (isActive ? 0.45 : 0.12);
      }
    }

    // 2. Enemy jets
    const aliveIds = new Set<number>();
    for (const enemy of combat.enemies) {
      if (!enemy.alive) continue;
      aliveIds.add(enemy.id);
      let mesh = this.enemyMeshes.get(enemy.id);
      if (!mesh) {
        mesh = this.createEnemyJetMesh();
        this.group.add(mesh);
        this.enemyMeshes.set(enemy.id, mesh);
      }
      mesh.position.set(
        enemy.position.x - originOffset.x,
        enemy.position.y - originOffset.y,
        enemy.position.z - originOffset.z,
      );
      this.tmpFwd.set(enemy.forward.x, enemy.forward.y, enemy.forward.z).normalize();
      this.tmpLook.copy(mesh.position).add(this.tmpFwd);
      mesh.lookAt(this.tmpLook);
      // Three.js lookAt points +Z toward target, jet nose is -Z -> rotate 180 deg around Y
      mesh.rotateY(Math.PI);
    }

    for (const [id, mesh] of this.enemyMeshes) {
      if (!aliveIds.has(id)) {
        this.group.remove(mesh);
        this.enemyMeshes.delete(id);
      }
    }

    // 3. Gun tracers
    this.ensurePoolSize(
      this.tracerPool,
      combat.projectiles.length,
      this.tracerGeo,
      this.playerTracerMat,
    );
    for (let i = 0; i < this.tracerPool.length; i++) {
      const m = this.tracerPool[i]!;
      const p = combat.projectiles[i];
      if (!p) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.material = p.owner === 'player' ? this.playerTracerMat : this.enemyTracerMat;
      m.position.set(
        p.position.x - originOffset.x,
        p.position.y - originOffset.y,
        p.position.z - originOffset.z,
      );
      this.tmpLook.copy(m.position).add(new THREE.Vector3(p.velocity.x, p.velocity.y, p.velocity.z));
      m.lookAt(this.tmpLook);
    }

    // 4. Homing missiles
    this.ensurePoolSize(
      this.missilePool,
      combat.missiles.length,
      this.missileGeo,
      this.missilePlayerMat,
    );
    for (let i = 0; i < this.missilePool.length; i++) {
      const m = this.missilePool[i]!;
      const missile = combat.missiles[i];
      if (!missile) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.material = missile.owner === 'player' ? this.missilePlayerMat : this.missileEnemyMat;
      m.position.set(
        missile.position.x - originOffset.x,
        missile.position.y - originOffset.y,
        missile.position.z - originOffset.z,
      );
      this.tmpLook
        .copy(m.position)
        .add(new THREE.Vector3(missile.velocity.x, missile.velocity.y, missile.velocity.z));
      m.lookAt(this.tmpLook);
      m.rotateY(Math.PI);
    }

    // 5. Flares
    this.ensurePoolSize(this.flarePool, combat.flares.length, this.flareGeo, this.flareMat);
    for (let i = 0; i < this.flarePool.length; i++) {
      const m = this.flarePool[i]!;
      const f = combat.flares[i];
      if (!f) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(
        f.position.x - originOffset.x,
        f.position.y - originOffset.y,
        f.position.z - originOffset.z,
      );
      const shrink = 1 - Math.min(1, f.ageSec / 3.6) * 0.65;
      m.scale.setScalar(shrink);
    }

    // 6. Explosions
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i]!;
      exp.ageSec += dt;
      if (exp.ageSec >= 1.1) {
        this.group.remove(exp.mesh);
        (exp.mesh.material as THREE.Material).dispose();
        this.explosions.splice(i, 1);
        continue;
      }
      const t = exp.ageSec / 1.1;
      exp.mesh.position.set(
        exp.worldPos.x - originOffset.x,
        exp.worldPos.y - originOffset.y,
        exp.worldPos.z - originOffset.z,
      );
      exp.mesh.scale.setScalar(12 + t * 55);
      (exp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t);
    }
  }

  dispose(): void {
    this.ringGeo.dispose();
    this.activeRingMat.dispose();
    this.upcomingRingMat.dispose();
    for (const g of this.enemyGeoPool) g.dispose();
    this.enemyMatDark.dispose();
    this.enemyMatRed.dispose();
    this.tracerGeo.dispose();
    this.playerTracerMat.dispose();
    this.enemyTracerMat.dispose();
    this.missileGeo.dispose();
    this.missilePlayerMat.dispose();
    this.missileEnemyMat.dispose();
    this.flareGeo.dispose();
    this.flareMat.dispose();
    this.explosionGeo.dispose();
    for (const exp of this.explosions) (exp.mesh.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}
