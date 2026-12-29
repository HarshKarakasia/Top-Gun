import type { Quat, Vec3 } from './math';

export interface FlightControls {
  /** -1 = nose down (W), +1 = nose up (S) */
  pitch: number;
  /** -1 = roll left (A), +1 = roll right (D) */
  roll: number;
  /** -1 = yaw left (Q), +1 = yaw right (E) */
  yaw: number;
  /** -1 = decrease (Ctrl), 0 = hold, +1 = increase (Shift) */
  throttleDelta: number;
}

export interface JetState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  /** Local-space angular velocity (rad/s): x=pitch(+up), y=yaw(+left), z=roll(+left) */
  angularVelocity: Vec3;
  /** 0..1 */
  throttle: number;
  /** Ground contact flag (used more extensively from Milestone 2/3) */
  onGround: boolean;
}

export interface FlightTelemetry {
  speed: number; // m/s
  altitude: number; // m above sea level / ground plane
  verticalSpeed: number; // m/s
  headingDeg: number; // 0..360 (0=N, 90=E, 180=S, 270=W)
  pitchDeg: number; // -90..+90 (+ = nose up)
  rollDeg: number; // -180..+180 (+ = right wing down)
  aoaDeg: number; // angle of attack in degrees (+ = nose above velocity)
  sideslipDeg: number; // beta in degrees
  throttle: number; // 0..1
  gLoad: number; // felt normal G load (1.0 in level flight)
  stallWarning: boolean;
  isStalling: boolean;
  stallSeverity: number; // 0..1
  dynamicPressure: number; // Pa
  liftN: number; // N
  dragN: number; // N
  thrustN: number; // N
}

export interface FlightPhysicsResult {
  state: JetState;
  telemetry: FlightTelemetry;
}

export interface WorldSurface {
  getGroundHeight(x: number, z: number): number;
}

export const FLAT_WORLD_SURFACE: WorldSurface = {
  getGroundHeight: () => 0,
};
