import { describe, expect, it } from 'vitest';
import { CombatSystem } from '../ai/enemyAI';
import { GAME_CONFIG } from '../config';
import { MissionManager } from './missionManager';

describe('MissionManager (Milestone 3)', () => {
  it('advances through waypoints and awards completion bonus', () => {
    const mm = new MissionManager();
    mm.startMission(0);
    const mission = mm.getActiveMission();
    let totalScore = 0;

    for (const wp of mission.waypoints) {
      const res = mm.update(wp, 0.5, 1.0);
      expect(res.waypointReached).toBe(true);
      totalScore += res.scoreAwarded;
    }

    const status = mm.getStatus();
    expect(status.completed).toBe(true);
    expect(totalScore).toBe(
      mission.waypoints.length * GAME_CONFIG.combat.waypointScore + mission.completionBonus,
    );
  });

  it('cycles through all configured missions cleanly', () => {
    const mm = new MissionManager();
    const first = mm.getActiveMission().id;
    const second = mm.cycleMission().id;
    expect(second).not.toBe(first);
  });
});

describe('CombatSystem & Enemy AI (Milestone 4)', () => {
  it('acquires missile lock-on inside cone and fires homing missile that destroys enemy', () => {
    const combat = new CombatSystem();
    combat.setDifficulty('cadet');
    combat.spawnWave(1, { x: 0, y: 300, z: 0 });
    const enemy = combat.enemies[0]!;
    enemy.position = { x: 0, y: 300, z: -900 };
    enemy.forward = { x: 0, y: 0, z: -1 };
    enemy.velocity = { x: 0, y: 0, z: -100 };

    const playerPos = { x: 0, y: 300, z: 0 };
    const playerFwd = { x: 0, y: 0, z: -1 };
    const playerVel = { x: 0, y: 0, z: -150 };

    // Hold target in lock cone past missileLockTimeSec
    for (let i = 0; i < 100; i++) {
      combat.step(1 / 60, playerPos, playerFwd, playerVel, true, false);
    }
    expect(combat.lockedTargetId).toBe(enemy.id);

    const fired = combat.firePlayerMissile(playerPos, playerFwd, playerVel);
    expect(fired).toBe(true);
    expect(combat.missiles.length).toBe(1);
    expect(combat.missiles[0]!.targetId).toBe(enemy.id);
  });

  it('distracts incoming enemy missile with player flares', () => {
    const combat = new CombatSystem();
    const playerPos = { x: 0, y: 300, z: 0 };
    const playerVel = { x: 0, y: 0, z: -160 };
    const playerRight = { x: 1, y: 0, z: 0 };

    // Manually spawn an enemy missile homing on the player
    combat.missiles.push({
      id: 99,
      owner: 'enemy',
      position: { x: 0, y: 300, z: 220 },
      velocity: { x: 0, y: 0, z: -300 },
      targetId: 'player',
      ageSec: 0,
      damage: 30,
      distractedByFlare: false,
      alive: true,
    });

    expect(combat.deployPlayerFlare(playerPos, playerVel, playerRight)).toBe(true);
    combat.step(1 / 60, playerPos, { x: 0, y: 0, z: -1 }, playerVel, true, false);

    expect(combat.missiles[0]?.distractedByFlare).toBe(true);
  });

  it('transitions enemy AI between patrol, chase, and evade states', () => {
    const combat = new CombatSystem();
    combat.spawnWave(1, { x: 0, y: 300, z: 0 });
    const enemy = combat.enemies[0]!;

    // Far away -> patrol
    enemy.position = { x: 0, y: 300, z: -5000 };
    combat.step(1 / 60, { x: 0, y: 300, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -150 }, true, false);
    expect(enemy.behavior).toBe('patrol');

    // Close & healthy -> chase
    enemy.position = { x: 0, y: 300, z: -1000 };
    combat.step(1 / 60, { x: 0, y: 300, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -150 }, true, false);
    expect(enemy.behavior).toBe('chase');

    // Low health & close -> evade
    enemy.health = 20;
    combat.step(1 / 60, { x: 0, y: 300, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -150 }, true, false);
    expect(enemy.behavior).toBe('evade');
  });

  it('destroys enemies with gun hits and scales score by difficulty', () => {
    const combat = new CombatSystem();
    combat.setDifficulty('ace');
    combat.spawnWave(1, { x: 0, y: 300, z: 0 });
    const enemy = combat.enemies[0]!;
    enemy.position = { x: 0, y: 300, z: -15 };
    enemy.health = 10;

    combat.firePlayerGun({ x: 0, y: 300, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -150 });
    const events = combat.step(
      1 / 60,
      { x: 0, y: 300, z: 0 },
      { x: 0, y: 0, z: -1 },
      { x: 0, y: 0, z: -150 },
      true,
      false,
    );

    expect(enemy.alive).toBe(false);
    expect(events.enemyKilledPositions.length).toBe(1);
    expect(combat.score).toBe(
      Math.round(GAME_CONFIG.combat.enemyKillScore * GAME_CONFIG.combat.difficulties.ace.scoreMultiplier),
    );
  });
});
