import { GAME_CONFIG, type DifficultyId } from '../config';
import {
  DEG_TO_RAD,
  clamp,
  vec3Add,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type Vec3,
} from '../physics/math';

export type EnemyBehavior = 'patrol' | 'chase' | 'evade';

export interface EnemyJet {
  id: number;
  position: Vec3;
  velocity: Vec3;
  forward: Vec3;
  health: number;
  alive: boolean;
  behavior: EnemyBehavior;
  patrolCenter: Vec3;
  patrolAngle: number;
  patrolRadius: number;
  gunCooldown: number;
  missileCooldown: number;
  evadeTimer: number;
  flareCooldown: number;
}

export interface Projectile {
  id: number;
  owner: 'player' | 'enemy';
  position: Vec3;
  velocity: Vec3;
  distanceTraveled: number;
  damage: number;
  alive: boolean;
}

export interface Missile {
  id: number;
  owner: 'player' | 'enemy';
  position: Vec3;
  velocity: Vec3;
  targetId: number | 'player' | null;
  ageSec: number;
  damage: number;
  distractedByFlare: boolean;
  alive: boolean;
}

export interface Flare {
  id: number;
  owner: 'player' | 'enemy';
  position: Vec3;
  velocity: Vec3;
  ageSec: number;
  alive: boolean;
}

export interface CombatSnapshot {
  enemies: readonly EnemyJet[];
  projectiles: readonly Projectile[];
  missiles: readonly Missile[];
  flares: readonly Flare[];
  lockedTargetId: number | null;
  lockTargetId: number | null;
  lockProgress: number; // 0..1
  incomingMissileWarning: boolean;
  gunAmmo: number;
  missileStock: number;
  flareStock: number;
  difficulty: DifficultyId;
  score: number;
  kills: number;
}

export interface CombatStepEvents {
  playerDamageTaken: number;
  enemyKilledPositions: Vec3[];
  scoreAwarded: number;
  missileFiredByEnemy: boolean;
}

/**
 * Pure TypeScript combat, lock-on missile, flare decoy, and rule-based enemy AI manager.
 * Zero Three.js or DOM dependencies so every mechanic is unit-testable.
 */
export class CombatSystem {
  enemies: EnemyJet[] = [];
  projectiles: Projectile[] = [];
  missiles: Missile[] = [];
  flares: Flare[] = [];

  difficulty: DifficultyId = 'veteran';
  gunAmmo: number = GAME_CONFIG.combat.gunMaxAmmo;
  missileStock: number = GAME_CONFIG.combat.missileMaxStock;
  flareStock: number = GAME_CONFIG.combat.flareMaxStock;
  score = 0;
  kills = 0;

  lockTargetId: number | null = null;
  lockedTargetId: number | null = null;
  lockProgress = 0;

  private nextId = 1;
  private gunCooldown = 0;
  private flareCooldown = 0;

  private getDiff() {
    return GAME_CONFIG.combat.difficulties[this.difficulty];
  }

  setDifficulty(diff: DifficultyId): void {
    this.difficulty = diff;
  }

  resetWeapons(): void {
    this.gunAmmo = GAME_CONFIG.combat.gunMaxAmmo;
    this.missileStock = GAME_CONFIG.combat.missileMaxStock;
    this.flareStock = GAME_CONFIG.combat.flareMaxStock;
    this.gunCooldown = 0;
    this.flareCooldown = 0;
    this.lockTargetId = null;
    this.lockedTargetId = null;
    this.lockProgress = 0;
    this.projectiles = [];
    this.missiles = [];
    this.flares = [];
  }

  spawnWave(baseCount: number, center: Vec3): void {
    const diff = this.getDiff();
    const total = Math.max(1, baseCount + diff.enemyCountBonus);
    this.enemies = [];

    for (let i = 0; i < total; i++) {
      const angle = (i / total) * Math.PI * 2;
      const radius = 1_100 + (i % 2) * 550;
      const px = center.x + Math.cos(angle) * radius;
      const pz = center.z + Math.sin(angle) * radius - 900;
      const py = center.y + 80 + (i % 3) * 90;
      const forward = vec3Normalize({ x: -Math.sin(angle), y: 0, z: Math.cos(angle) });
      const speed = GAME_CONFIG.combat.enemyPatrolSpeed * diff.enemySpeedScale;

      this.enemies.push({
        id: this.nextId++,
        position: { x: px, y: py, z: pz },
        velocity: vec3Scale(forward, speed),
        forward,
        health: GAME_CONFIG.combat.enemyMaxHealth,
        alive: true,
        behavior: 'patrol',
        patrolCenter: { x: center.x, y: py, z: center.z - 1_200 },
        patrolAngle: angle,
        patrolRadius: radius,
        gunCooldown: 1.5 + i * 0.4,
        missileCooldown: 6.0 + i * 2.5,
        evadeTimer: 0,
        flareCooldown: 0,
      });
    }
  }

  addScore(points: number): void {
    this.score += Math.round(points);
  }

  firePlayerGun(jetPos: Vec3, jetForward: Vec3, jetVel: Vec3): boolean {
    if (this.gunCooldown > 0 || this.gunAmmo <= 0) return false;
    const cfg = GAME_CONFIG.combat;
    this.gunCooldown = cfg.gunFireInterval;
    this.gunAmmo--;

    const dir = vec3Normalize(jetForward);
    this.projectiles.push({
      id: this.nextId++,
      owner: 'player',
      position: vec3Add(jetPos, vec3Scale(dir, 9)),
      velocity: vec3Add(jetVel, vec3Scale(dir, cfg.gunMuzzleSpeed)),
      distanceTraveled: 0,
      damage: cfg.gunDamage,
      alive: true,
    });
    return true;
  }

  firePlayerMissile(jetPos: Vec3, jetForward: Vec3, jetVel: Vec3): boolean {
    if (this.missileStock <= 0) return false;
    const cfg = GAME_CONFIG.combat;
    this.missileStock--;

    const dir = vec3Normalize(jetForward);
    const launchSpeed = Math.max(cfg.missileSpeed, vec3Length(jetVel) + 120);
    this.missiles.push({
      id: this.nextId++,
      owner: 'player',
      position: vec3Add(jetPos, vec3Scale(dir, 8)),
      velocity: vec3Scale(dir, launchSpeed),
      targetId: this.lockedTargetId,
      ageSec: 0,
      damage: cfg.missileDamage,
      distractedByFlare: false,
      alive: true,
    });
    return true;
  }

  deployPlayerFlare(jetPos: Vec3, jetVel: Vec3, jetRight: Vec3): boolean {
    if (this.flareCooldown > 0 || this.flareStock <= 0) return false;
    const cfg = GAME_CONFIG.combat;
    this.flareCooldown = cfg.flareCooldownSec;
    this.flareStock--;

    for (const side of [-1, 1]) {
      const eject = vec3Add(vec3Scale(jetRight, side * 18), { x: 0, y: -10, z: 0 });
      this.flares.push({
        id: this.nextId++,
        owner: 'player',
        position: vec3Add(jetPos, vec3Scale(jetRight, side * 2)),
        velocity: vec3Add(vec3Scale(jetVel, 0.45), eject),
        ageSec: 0,
        alive: true,
      });
    }
    return true;
  }

  private steerVector(current: Vec3, desired: Vec3, maxTurnRad: number): Vec3 {
    const curN = vec3Normalize(current);
    const desN = vec3Normalize(desired);
    const dot = clamp(vec3Dot(curN, desN), -1, 1);
    const angle = Math.acos(dot);
    if (angle < 1e-4) return desN;
    const t = clamp(maxTurnRad / angle, 0, 1);
    return vec3Normalize({
      x: curN.x + (desN.x - curN.x) * t,
      y: curN.y + (desN.y - curN.y) * t,
      z: curN.z + (desN.z - curN.z) * t,
    });
  }

  step(
    dt: number,
    playerPos: Vec3,
    playerForward: Vec3,
    playerVel: Vec3,
    playerAlive: boolean,
    firingGun: boolean,
  ): CombatStepEvents {
    const safeDt = Math.max(0, dt);
    const cfg = GAME_CONFIG.combat;
    const diff = this.getDiff();

    this.gunCooldown = Math.max(0, this.gunCooldown - safeDt);
    this.flareCooldown = Math.max(0, this.flareCooldown - safeDt);

    if (playerAlive && firingGun) {
      this.firePlayerGun(playerPos, playerForward, playerVel);
    }

    const events: CombatStepEvents = {
      playerDamageTaken: 0,
      enemyKilledPositions: [],
      scoreAwarded: 0,
      missileFiredByEnemy: false,
    };

    // 1. Update player missile lock-on cone
    let bestTarget: EnemyJet | null = null;
    let bestScore = Infinity;
    const fwdN = vec3Normalize(playerForward);
    const coneCos = Math.cos(cfg.missileLockConeDeg * DEG_TO_RAD);

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const toEnemy = vec3Sub(enemy.position, playerPos);
      const dist = vec3Length(toEnemy);
      if (dist > cfg.missileLockRange || dist < 10) continue;
      const align = vec3Dot(fwdN, vec3Scale(toEnemy, 1 / dist));
      if (align >= coneCos && dist < bestScore) {
        bestScore = dist;
        bestTarget = enemy;
      }
    }

    if (bestTarget && playerAlive) {
      if (this.lockTargetId === bestTarget.id) {
        this.lockProgress = clamp(this.lockProgress + safeDt / cfg.missileLockTimeSec, 0, 1);
      } else {
        this.lockTargetId = bestTarget.id;
        this.lockProgress = safeDt / cfg.missileLockTimeSec;
      }
      this.lockedTargetId = this.lockProgress >= 1 ? bestTarget.id : null;
    } else {
      this.lockTargetId = null;
      this.lockedTargetId = null;
      this.lockProgress = 0;
    }

    // 2. Update rule-based enemy AI (patrol / chase / evade)
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      enemy.gunCooldown = Math.max(0, enemy.gunCooldown - safeDt);
      enemy.missileCooldown = Math.max(0, enemy.missileCooldown - safeDt);
      enemy.flareCooldown = Math.max(0, enemy.flareCooldown - safeDt);
      enemy.evadeTimer = Math.max(0, enemy.evadeTimer - safeDt);

      const toPlayer = vec3Sub(playerPos, enemy.position);
      const distToPlayer = vec3Length(toPlayer);

      const threatenedByMissile = this.missiles.some(
        (m) => m.alive && m.owner === 'player' && m.targetId === enemy.id,
      );

      if (threatenedByMissile || (enemy.health <= cfg.enemyEvadeHealth && distToPlayer < 1_400)) {
        enemy.behavior = 'evade';
        enemy.evadeTimer = Math.max(enemy.evadeTimer, 2.2);
        if (threatenedByMissile && enemy.flareCooldown <= 0) {
          enemy.flareCooldown = 4.0;
          this.flares.push({
            id: this.nextId++,
            owner: 'enemy',
            position: { ...enemy.position },
            velocity: vec3Add(vec3Scale(enemy.velocity, 0.4), { x: 0, y: -14, z: 0 }),
            ageSec: 0,
            alive: true,
          });
        }
      } else if (enemy.evadeTimer > 0) {
        enemy.behavior = 'evade';
      } else if (playerAlive && distToPlayer <= cfg.enemyDetectRange) {
        enemy.behavior = 'chase';
      } else {
        enemy.behavior = 'patrol';
      }

      let desiredDir: Vec3;
      let targetSpeed: number;
      if (enemy.behavior === 'evade') {
        const away = vec3Normalize(vec3Sub(enemy.position, playerPos));
        const perp = vec3Normalize({ x: -away.z, y: 0.28, z: away.x });
        desiredDir = vec3Normalize(vec3Add(away, perp));
        targetSpeed = cfg.enemyEvadeSpeed * diff.enemySpeedScale;
      } else if (enemy.behavior === 'chase') {
        // Lead target slightly for believable pursuit
        const leadPos = vec3Add(playerPos, vec3Scale(playerVel, Math.min(1.2, distToPlayer / 450)));
        desiredDir = vec3Normalize(vec3Sub(leadPos, enemy.position));
        targetSpeed = cfg.enemyChaseSpeed * diff.enemySpeedScale;

        // Fire guns or missile when lined up
        const align = vec3Dot(enemy.forward, vec3Normalize(toPlayer));
        if (distToPlayer < cfg.enemyFireRange && align > 0.92 && enemy.gunCooldown <= 0) {
          enemy.gunCooldown = cfg.enemyGunIntervalSec;
          const jitter = Math.sin(enemy.id * 11 + this.nextId * 3.1) * diff.enemyAccuracyDeg * DEG_TO_RAD;
          const shotDir = vec3Normalize({
            x: enemy.forward.x + jitter * 0.5,
            y: enemy.forward.y + jitter * 0.35,
            z: enemy.forward.z - jitter * 0.4,
          });
          this.projectiles.push({
            id: this.nextId++,
            owner: 'enemy',
            position: vec3Add(enemy.position, vec3Scale(shotDir, 10)),
            velocity: vec3Add(enemy.velocity, vec3Scale(shotDir, 620)),
            distanceTraveled: 0,
            damage: 6 * diff.enemyDamageScale,
            alive: true,
          });
        }
        if (distToPlayer < 1_850 && distToPlayer > 420 && align > 0.94 && enemy.missileCooldown <= 0) {
          enemy.missileCooldown = cfg.enemyMissileIntervalSec / Math.max(0.7, diff.enemySpeedScale);
          events.missileFiredByEnemy = true;
          this.missiles.push({
            id: this.nextId++,
            owner: 'enemy',
            position: vec3Add(enemy.position, vec3Scale(enemy.forward, 10)),
            velocity: vec3Scale(enemy.forward, 340 * diff.enemySpeedScale),
            targetId: 'player',
            ageSec: 0,
            damage: 32 * diff.enemyDamageScale,
            distractedByFlare: false,
            alive: true,
          });
        }
      } else {
        enemy.patrolAngle += safeDt * 0.14;
        const targetPos: Vec3 = {
          x: enemy.patrolCenter.x + Math.cos(enemy.patrolAngle) * enemy.patrolRadius,
          y: enemy.patrolCenter.y,
          z: enemy.patrolCenter.z + Math.sin(enemy.patrolAngle) * enemy.patrolRadius,
        };
        desiredDir = vec3Normalize(vec3Sub(targetPos, enemy.position));
        targetSpeed = cfg.enemyPatrolSpeed * diff.enemySpeedScale;
      }

      // Keep enemies safely above terrain floor (~160m+)
      if (enemy.position.y < 140) {
        desiredDir = vec3Normalize({ x: desiredDir.x, y: 0.45, z: desiredDir.z });
      }

      enemy.forward = this.steerVector(enemy.forward, desiredDir, 1.35 * safeDt);
      enemy.velocity = vec3Scale(enemy.forward, targetSpeed);
      enemy.position = vec3Add(enemy.position, vec3Scale(enemy.velocity, safeDt));
    }

    // 3. Update flares
    for (const flare of this.flares) {
      if (!flare.alive) continue;
      flare.ageSec += safeDt;
      if (flare.ageSec >= cfg.flareLifeSec) {
        flare.alive = false;
        continue;
      }
      flare.velocity = vec3Add(vec3Scale(flare.velocity, 1 - 0.55 * safeDt), {
        x: 0,
        y: -9.81 * 0.45 * safeDt,
        z: 0,
      });
      flare.position = vec3Add(flare.position, vec3Scale(flare.velocity, safeDt));
    }

    // 4. Update projectiles & hit detection
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      const stepVec = vec3Scale(p.velocity, safeDt);
      p.position = vec3Add(p.position, stepVec);
      p.distanceTraveled += vec3Length(stepVec);
      if (p.distanceTraveled > cfg.gunRange) {
        p.alive = false;
        continue;
      }

      if (p.owner === 'player') {
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          const dist = vec3Length(vec3Sub(p.position, enemy.position));
          if (dist <= cfg.gunHitRadius) {
            p.alive = false;
            enemy.health -= p.damage;
            if (enemy.health <= 0) {
              this.destroyEnemy(enemy, events, diff.scoreMultiplier);
            }
            break;
          }
        }
      } else if (playerAlive) {
        const dist = vec3Length(vec3Sub(p.position, playerPos));
        if (dist <= cfg.gunHitRadius) {
          p.alive = false;
          events.playerDamageTaken += p.damage;
        }
      }
    }

    // 5. Update homing missiles (with flare distraction!)
    for (const m of this.missiles) {
      if (!m.alive) continue;
      m.ageSec += safeDt;
      if (m.ageSec >= cfg.missileLifeSec) {
        m.alive = false;
        continue;
      }

      let targetPos: Vec3 | null = null;

      // Check flare distraction for opposing missiles
      const opposingFlareOwner = m.owner === 'player' ? 'enemy' : 'player';
      let nearestFlare: Flare | null = null;
      let nearestFlareDist: number = cfg.flareAttractRadius;
      for (const f of this.flares) {
        if (!f.alive || f.owner !== opposingFlareOwner) continue;
        const d = vec3Length(vec3Sub(f.position, m.position));
        if (d < nearestFlareDist) {
          nearestFlareDist = d;
          nearestFlare = f;
        }
      }

      if (nearestFlare) {
        targetPos = nearestFlare.position;
        m.distractedByFlare = true;
      } else if (m.targetId === 'player' && playerAlive) {
        targetPos = playerPos;
      } else if (typeof m.targetId === 'number') {
        const enemy = this.enemies.find((e) => e.id === m.targetId && e.alive);
        if (enemy) targetPos = enemy.position;
      }

      const speed = vec3Length(m.velocity);
      if (targetPos) {
        const desiredDir = vec3Normalize(vec3Sub(targetPos, m.position));
        const steered = this.steerVector(m.velocity, desiredDir, cfg.missileTurnRate * safeDt);
        m.velocity = vec3Scale(steered, speed);
      }

      m.position = vec3Add(m.position, vec3Scale(m.velocity, safeDt));

      // Hit checks
      if (nearestFlare && nearestFlareDist <= 28) {
        m.alive = false;
        nearestFlare.alive = false;
        continue;
      }

      if (m.owner === 'player') {
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          if (vec3Length(vec3Sub(m.position, enemy.position)) <= cfg.missileHitRadius) {
            m.alive = false;
            enemy.health -= m.damage;
            if (enemy.health <= 0) {
              this.destroyEnemy(enemy, events, diff.scoreMultiplier);
            }
            break;
          }
        }
      } else if (playerAlive && vec3Length(vec3Sub(m.position, playerPos)) <= cfg.missileHitRadius) {
        m.alive = false;
        events.playerDamageTaken += m.damage;
      }
    }

    // Prune dead objects
    this.projectiles = this.projectiles.filter((p) => p.alive);
    this.missiles = this.missiles.filter((m) => m.alive);
    this.flares = this.flares.filter((f) => f.alive);

    return events;
  }

  private destroyEnemy(enemy: EnemyJet, events: CombatStepEvents, multiplier: number): void {
    enemy.alive = false;
    enemy.health = 0;
    this.kills++;
    const pts = Math.round(GAME_CONFIG.combat.enemyKillScore * multiplier);
    this.score += pts;
    events.scoreAwarded += pts;
    events.enemyKilledPositions.push({ ...enemy.position });
  }

  getSnapshot(): CombatSnapshot {
    const incomingMissileWarning = this.missiles.some(
      (m) => m.alive && m.owner === 'enemy' && m.targetId === 'player' && !m.distractedByFlare,
    );
    return {
      enemies: this.enemies,
      projectiles: this.projectiles,
      missiles: this.missiles,
      flares: this.flares,
      lockedTargetId: this.lockedTargetId,
      lockTargetId: this.lockTargetId,
      lockProgress: this.lockProgress,
      incomingMissileWarning,
      gunAmmo: this.gunAmmo,
      missileStock: this.missileStock,
      flareStock: this.flareStock,
      difficulty: this.difficulty,
      score: this.score,
      kills: this.kills,
    };
  }
}
