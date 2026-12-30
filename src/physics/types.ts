import type { Quat, Vec3 } from './math';

/** 0 = up, 1 = takeoff, 2 = landing */
export type FlapMode = 0 | 1 | 2;

export type CameraMode = 'chase' | 'cockpit';

export interface FlightControls {
  /** -1 = nose down (W), +1 = nose up (S) */
  pitch: number;
  /** -1 = roll left (A), +1 = roll right (D) */
  roll: number;
  /** -1 = yaw left (Q), +1 = yaw right (E) */
  yaw: number;
  /** -1 = decrease (Ctrl), 0 = hold, +1 = increase (Shift) */
  throttleDelta: number;
  /** Hold wheel brake (B) */
  wheelBrake?: boolean;
}

export interface WheelContactTelemetry {
  inContact: boolean;
  compression: number; // 0..1
  normalForceN: number;
}

export interface JetState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  /** Local-space angular velocity (rad/s): x=pitch(+up), y=yaw(+left), z=roll(+left) */
  angularVelocity: Vec3;
  /** Pilot throttle lever position 0..1 */
  throttle: number;
  /** Engine core spool state 0..1 (lags behind throttle) */
  spool: number;
  /** Separate afterburner stage intensity 0..1 */
  afterburner: number;
  /** Landing gear commanded state */
  gearDeployed: boolean;
  /** Landing gear visual/drag extension 0 (retracted) .. 1 (deployed) */
  gearTransition: number;
  /** Flaps detent: 0=up, 1=takeoff, 2=landing */
  flapsMode: FlapMode;
  /** Actual animated flap extension 0..1 (drives lift & drag) */
  flapsTransition: number;
  /** Back-compat boolean: true whenever flapsTransition > 0.1 or flapsMode > 0 */
  flapsDeployed: boolean;
  /** Airbrake commanded state */
  airbrakeDeployed: boolean;
  /** Actual animated airbrake extension 0..1 (drives drag) */
  airbrakeTransition: number;
  /** Smoothed animated control surface deflections (-1..1) */
  aileronDeflection: number;
  elevatorDeflection: number;
  rudderDeflection: number;
  /** Wheel brakes held (B) */
  wheelBrakeActive: boolean;
  /** Parking brake toggled (P) */
  parkingBrakeActive: boolean;
  /** Fly-by-wire limiter (+9g / -3g + AoA protection) */
  aoaLimiterEnabled: boolean;
  /** Stateful stall flag with hysteresis */
  isStalling: boolean;
  /** Wing-drop side (-1 left, +1 right) chosen on stall entry */
  stallWingSign: number;
  /** Running phase (rad) for aerodynamic buffet */
  buffetPhase: number;
  /** Structural health 0..100 */
  health: number;
  /** True when crashed / hard-landing destroyed */
  crashed: boolean;
  /** Reason for last damage/crash if any */
  lastDamageEvent: string;
  /** Wheel contact status */
  onGround: boolean;
  noseWheelContact: boolean;
  leftWheelContact: boolean;
  rightWheelContact: boolean;
}

export interface FlightTelemetry {
  speed: number; // m/s
  mach: number;
  altitude: number; // m above ground plane
  verticalSpeed: number; // m/s
  headingDeg: number; // 0..360
  pitchDeg: number; // -90..+90
  rollDeg: number; // -180..+180
  aoaDeg: number; // degrees
  criticalAoaDeg: number; // peak of Cl table adjusted for Mach & flaps
  stallWarningAoaDeg: number; // criticalAoaDeg - warning margin
  sideslipDeg: number; // degrees
  throttle: number; // 0..1
  spool: number; // 0..1
  afterburner: number; // 0..1
  gLoad: number;
  stallWarning: boolean;
  isStalling: boolean;
  stallSeverity: number; // 0..1
  cl: number;
  cd: number;
  dynamicPressure: number; // Pa
  liftN: number; // N
  dragN: number; // N
  dryThrustN: number; // N
  afterburnerThrustN: number; // N
  thrustN: number; // N (total)
  gearDeployed: boolean;
  gearTransition: number;
  flapsMode: FlapMode;
  flapsTransition: number;
  flapsDeployed: boolean;
  airbrakeDeployed: boolean;
  airbrakeTransition: number;
  aileronDeflection: number;
  elevatorDeflection: number;
  rudderDeflection: number;
  wheelBrakeActive: boolean;
  parkingBrakeActive: boolean;
  antiSkidActive: boolean;
  aoaLimiterEnabled: boolean;
  onGround: boolean;
  health: number;
  crashed: boolean;
  lastDamageEvent: string;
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
