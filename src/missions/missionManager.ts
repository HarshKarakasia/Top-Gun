import { GAME_CONFIG } from '../config';
import type { Vec3 } from '../physics/math';

export interface MissionWaypoint {
  x: number;
  y: number;
  z: number;
}

export interface MissionDefinition {
  id: string;
  name: string;
  waypointRadius: number;
  completionBonus: number;
  enemyCount: number;
  waypoints: readonly MissionWaypoint[];
}

export interface MissionStatus {
  missionIndex: number;
  id: string;
  name: string;
  waypointIndex: number;
  totalWaypoints: number;
  activeWaypoint: MissionWaypoint | null;
  distanceToWaypoint: number;
  elapsedSec: number;
  completed: boolean;
}

export interface MissionUpdateResult {
  waypointReached: boolean;
  missionCompleted: boolean;
  scoreAwarded: number;
  status: MissionStatus;
}

/**
 * Pure TypeScript waypoint mission manager (no Three.js or DOM dependency).
 */
export class MissionManager {
  private missionIndex = 0;
  private waypointIndex = 0;
  private elapsedSec = 0;
  private completed = false;
  private lastDistance = 0;

  getActiveMission(): MissionDefinition {
    const missions = GAME_CONFIG.missions;
    const idx = Math.max(0, Math.min(missions.length - 1, this.missionIndex));
    return missions[idx]!;
  }

  getActiveIndex(): number {
    return this.missionIndex;
  }

  startMission(index: number): void {
    const len = GAME_CONFIG.missions.length;
    this.missionIndex = ((index % len) + len) % len;
    this.waypointIndex = 0;
    this.elapsedSec = 0;
    this.completed = false;
    this.lastDistance = 0;
  }

  cycleMission(): MissionDefinition {
    this.startMission(this.missionIndex + 1);
    return this.getActiveMission();
  }

  resetCurrent(): void {
    this.startMission(this.missionIndex);
  }

  update(jetPos: Vec3, dt: number, scoreMultiplier = 1): MissionUpdateResult {
    const mission = this.getActiveMission();
    let waypointReached = false;
    let missionCompleted = false;
    let scoreAwarded = 0;

    if (!this.completed) {
      this.elapsedSec += Math.max(0, dt);
      const wp = mission.waypoints[this.waypointIndex];
      if (wp) {
        const dist = Math.hypot(jetPos.x - wp.x, jetPos.y - wp.y, jetPos.z - wp.z);
        this.lastDistance = dist;

        if (dist <= mission.waypointRadius) {
          waypointReached = true;
          scoreAwarded += Math.round(GAME_CONFIG.combat.waypointScore * scoreMultiplier);
          this.waypointIndex++;

          if (this.waypointIndex >= mission.waypoints.length) {
            this.completed = true;
            missionCompleted = true;
            scoreAwarded += Math.round(mission.completionBonus * scoreMultiplier);
          }
        }
      }
    }

    return {
      waypointReached,
      missionCompleted,
      scoreAwarded,
      status: this.getStatus(jetPos),
    };
  }

  getStatus(jetPos?: Vec3): MissionStatus {
    const mission = this.getActiveMission();
    const wp = this.completed ? null : (mission.waypoints[this.waypointIndex] ?? null);
    let dist = this.lastDistance;
    if (wp && jetPos) {
      dist = Math.hypot(jetPos.x - wp.x, jetPos.y - wp.y, jetPos.z - wp.z);
    }

    return {
      missionIndex: this.missionIndex,
      id: mission.id,
      name: mission.name,
      waypointIndex: Math.min(this.waypointIndex, mission.waypoints.length),
      totalWaypoints: mission.waypoints.length,
      activeWaypoint: wp,
      distanceToWaypoint: dist,
      elapsedSec: this.elapsedSec,
      completed: this.completed,
    };
  }
}
