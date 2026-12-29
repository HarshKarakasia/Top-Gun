import { GAME_CONFIG } from '../config';
import {
  DEG_TO_RAD,
  RAD_TO_DEG,
  clamp,
  expApproach,
  integrateOrientation,
  normalizeHeadingDeg,
  quatFromHeadingPitchRoll,
  quatInverseRotateVec3,
  quatRotateVec3,
  vec3Add,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type Vec3,
} from './math';
import {
  FLAT_WORLD_SURFACE,
  type FlightControls,
  type FlightPhysicsResult,
  type FlightTelemetry,
  type JetState,
  type WorldSurface,
} from './types';

export type PhysicsParams = typeof GAME_CONFIG.physics;

const LOCAL_FORWARD: Vec3 = { x: 0, y: 0, z: -1 };
const LOCAL_UP: Vec3 = { x: 0, y: 1, z: 0 };
const LOCAL_RIGHT: Vec3 = { x: 1, y: 0, z: 0 };

export function createInitialJetState(params: PhysicsParams = GAME_CONFIG.physics): JetState {
  const init = params.initialState;
  const orientation = quatFromHeadingPitchRoll(init.headingDeg, init.pitchDeg, init.rollDeg);
  const forward = quatRotateVec3(orientation, LOCAL_FORWARD);

  return {
    position: { ...init.position },
    velocity: vec3Scale(forward, init.speed),
    orientation,
    angularVelocity: { x: 0, y: 0, z: 0 },
    throttle: clamp(init.throttle, 0, 1),
    onGround: false,
  };
}

export function getAirDensity(altitude: number, params: PhysicsParams = GAME_CONFIG.physics): number {
  const clampedAlt = Math.max(0, altitude);
  return params.seaLevelDensity * Math.exp(-clampedAlt / params.atmosphereScaleHeight);
}

/**
 * Compute lift coefficient Cl and stall factor (0 = clean, 1 = deep stall)
 * as a function of angle of attack (radians).
 */
export function computeLiftAndStall(
  aoaRad: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): { cl: number; stallFactor: number } {
  const zeroLiftRad = params.zeroLiftAoaDeg * DEG_TO_RAD;
  const criticalRad = params.criticalAoaDeg * DEG_TO_RAD;
  const stallFullRad = params.stallFullAoaDeg * DEG_TO_RAD;

  const rawCl = params.liftSlope * (aoaRad - zeroLiftRad);
  const clampedCl = clamp(rawCl, params.clMin, params.clMax);

  const absAoa = Math.abs(aoaRad);
  let stallFactor = 0;
  if (absAoa > criticalRad) {
    stallFactor = clamp((absAoa - criticalRad) / Math.max(0.01, stallFullRad - criticalRad), 0, 1);
    // Smoothstep easing for forgiving stall transition
    stallFactor = stallFactor * stallFactor * (3 - 2 * stallFactor);
  }

  const dropMultiplier = 1 - stallFactor * params.stallLiftDropFactor;
  return {
    cl: clampedCl * dropMultiplier,
    stallFactor,
  };
}

export function computeThrustN(throttle: number, params: PhysicsParams = GAME_CONFIG.physics): number {
  const t = clamp(throttle, 0, 1);
  const shaped = Math.pow(t, params.throttleExponent);
  return params.maxThrust * (params.idleThrustFraction + (1 - params.idleThrustFraction) * shaped);
}

export function computeAttitude(orientation: JetState['orientation']): {
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
} {
  const forward = quatRotateVec3(orientation, LOCAL_FORWARD);
  const up = quatRotateVec3(orientation, LOCAL_UP);
  const right = quatRotateVec3(orientation, LOCAL_RIGHT);

  const headingDeg = normalizeHeadingDeg(Math.atan2(forward.x, -forward.z) * RAD_TO_DEG);
  const pitchDeg = Math.asin(clamp(forward.y, -1, 1)) * RAD_TO_DEG;

  // Roll relative to world horizon; safe near vertical pitch
  let rollDeg = 0;
  const horizontalLen = Math.hypot(right.x, right.z);
  if (horizontalLen > 1e-4 || Math.abs(up.y) > 1e-4) {
    rollDeg = Math.atan2(-right.y, up.y) * RAD_TO_DEG;
  }

  return { headingDeg, pitchDeg, rollDeg };
}

export function computeTelemetry(
  state: JetState,
  params: PhysicsParams = GAME_CONFIG.physics,
  surface: WorldSurface = FLAT_WORLD_SURFACE,
): FlightTelemetry {
  const vLocal = quatInverseRotateVec3(state.orientation, state.velocity);
  const speed = vec3Length(state.velocity);
  const forwardSpeed = -vLocal.z;
  const aoaRad =
    speed > params.minAirspeedForAero ? Math.atan2(-vLocal.y, Math.max(0.1, forwardSpeed)) : 0;
  const sideslipRad =
    speed > params.minAirspeedForAero ? Math.atan2(vLocal.x, Math.max(0.1, forwardSpeed)) : 0;

  const { cl, stallFactor } = computeLiftAndStall(aoaRad, params);
  const density = getAirDensity(state.position.y, params);
  const q = 0.5 * density * speed * speed;
  const liftN = q * params.wingArea * cl;
  const cd = computeDragCoefficient(cl, stallFactor, speed, params);
  const dragN = q * params.wingArea * cd;
  const thrustN = computeThrustN(state.throttle, params);

  const { headingDeg, pitchDeg, rollDeg } = computeAttitude(state.orientation);

  const groundHeight = surface.getGroundHeight(state.position.x, state.position.z);
  const altitude = state.position.y - groundHeight;
  const absAoaDeg = Math.abs(aoaRad * RAD_TO_DEG);

  const airborne = !state.onGround && altitude > params.minGroundClearance + 1.5;
  const speedStallSeverity = airborne
    ? clamp((params.stallWarningSpeed - speed) / Math.max(1, params.stallWarningSpeed - params.stallSpeed), 0, 1)
    : 0;
  const aoaStallSeverity = airborne
    ? clamp(
        (absAoaDeg - params.stallWarningAoaDeg) /
          Math.max(1, params.criticalAoaDeg - params.stallWarningAoaDeg),
        0,
        1,
      )
    : 0;

  const stallSeverity = Math.max(stallFactor, speedStallSeverity, aoaStallSeverity);
  const stallWarning =
    airborne && (absAoaDeg >= params.stallWarningAoaDeg || speed <= params.stallWarningSpeed);
  const isStalling =
    airborne && (absAoaDeg >= params.criticalAoaDeg || speed <= params.stallSpeed);

  const weight = params.mass * params.gravity;
  const gLoad = weight > 0 ? liftN / weight : 1;

  return {
    speed,
    altitude,
    verticalSpeed: state.velocity.y,
    headingDeg,
    pitchDeg,
    rollDeg,
    aoaDeg: aoaRad * RAD_TO_DEG,
    sideslipDeg: sideslipRad * RAD_TO_DEG,
    throttle: state.throttle,
    gLoad,
    stallWarning,
    isStalling,
    stallSeverity,
    dynamicPressure: q,
    liftN,
    dragN,
    thrustN,
  };
}

function computeDragCoefficient(
  cl: number,
  stallFactor: number,
  speed: number,
  params: PhysicsParams,
): number {
  let cd = params.cd0 + params.inducedDragK * cl * cl + params.stallDragExtra * stallFactor;
  if (speed > params.highSpeedDragStart) {
    const excess = speed - params.highSpeedDragStart;
    cd += params.highSpeedDragFactor * excess * excess;
  }
  return cd;
}

/**
 * Pure fixed-timestep flight simulation step.
 * Does not mutate `currentState` or touch rendering / DOM.
 */
export function stepFlightPhysics(
  currentState: JetState,
  controls: FlightControls,
  dt: number,
  params: PhysicsParams = GAME_CONFIG.physics,
  surface: WorldSurface = FLAT_WORLD_SURFACE,
): FlightPhysicsResult {
  const safeDt = Math.max(0, dt);
  const pitchInput = clamp(controls.pitch, -1, 1);
  const rollInput = clamp(controls.roll, -1, 1);
  const yawInput = clamp(controls.yaw, -1, 1);
  const throttleDelta = clamp(controls.throttleDelta, -1, 1);

  const throttle = clamp(currentState.throttle + throttleDelta * params.throttleRate * safeDt, 0, 1);

  const forward = quatRotateVec3(currentState.orientation, LOCAL_FORWARD);
  const up = quatRotateVec3(currentState.orientation, LOCAL_UP);
  const right = quatRotateVec3(currentState.orientation, LOCAL_RIGHT);

  const vLocal = quatInverseRotateVec3(currentState.orientation, currentState.velocity);
  const speed = vec3Length(currentState.velocity);
  const forwardSpeed = -vLocal.z;

  const aoaRad =
    speed > params.minAirspeedForAero ? Math.atan2(-vLocal.y, Math.max(0.1, forwardSpeed)) : 0;
  const sideslipRad =
    speed > params.minAirspeedForAero ? Math.atan2(vLocal.x, Math.max(0.1, forwardSpeed)) : 0;

  const { cl, stallFactor } = computeLiftAndStall(aoaRad, params);

  const groundHeight = surface.getGroundHeight(currentState.position.x, currentState.position.z);
  const altitude = currentState.position.y - groundHeight;
  const isAirborne = altitude > params.minGroundClearance + 1.5;

  const speedStall =
    isAirborne && speed < params.stallSpeed
      ? clamp((params.stallSpeed - speed) / Math.max(1, params.stallSpeed * 0.45), 0, 1)
      : 0;
  const combinedStall = Math.max(stallFactor, speedStall);

  // Control authority scales smoothly with speed (forgiving at low speed)
  const authority = clamp(
    speed / Math.max(1, params.controlRefSpeed),
    params.minControlAuthority,
    1.15,
  );

  // Attitude helper for subtle arcade stability
  const { rollDeg } = computeAttitude(currentState.orientation);

  // Desired local angular rates (right-hand rule: +x pitch up, +y yaw left, +z roll left)
  let targetPitchRate = pitchInput * params.pitchRateMax * authority;
  let targetRollRate = -rollInput * params.rollRateMax * authority;
  let targetYawRate = -yawInput * params.yawRateMax * authority;

  // Gentle nose-drop torque when stalled so the jet recovers naturally
  if (combinedStall > 0.01 && forward.y > -0.7) {
    targetPitchRate -= combinedStall * params.stallNoseDropRate;
  }

  // Subtle weathervane AoA damping when player releases pitch
  if (Math.abs(pitchInput) < 0.05 && speed > params.minAirspeedForAero) {
    targetPitchRate -= clamp(aoaRad, -0.4, 0.4) * params.weathervanePitchGain;
  }

  // Subtle coordinated turn assist so banking turns cleanly without excessive yaw input
  if (Math.abs(yawInput) < 0.05 && speed > params.stallSpeed * 0.7 && Math.abs(up.y) > 0.1) {
    const bankSin = clamp(-right.y, -1, 1);
    targetYawRate -= bankSin * params.coordinatedTurnGain * clamp(authority, 0.4, 1.0);
  }

  // Very mild self-level only when nearly wings-level and not rolling (preserves inverted flight)
  if (
    Math.abs(rollInput) < 0.05 &&
    Math.abs(rollDeg) < params.gentleRollLevelMaxBankDeg &&
    up.y > 0.5
  ) {
    targetRollRate += rollDeg * DEG_TO_RAD * params.gentleRollLevelGain;
  }

  const angularVelocity: Vec3 = {
    x: expApproach(currentState.angularVelocity.x, targetPitchRate, params.pitchResponse, safeDt),
    y: expApproach(currentState.angularVelocity.y, targetYawRate, params.yawResponse, safeDt),
    z: expApproach(currentState.angularVelocity.z, targetRollRate, params.rollResponse, safeDt),
  };

  const orientation = integrateOrientation(currentState.orientation, angularVelocity, safeDt);

  // Recompute basis after integrating rotation for cleaner force projection
  const newForward = quatRotateVec3(orientation, LOCAL_FORWARD);
  const newUp = quatRotateVec3(orientation, LOCAL_UP);
  const newRight = quatRotateVec3(orientation, LOCAL_RIGHT);

  // Aerodynamic forces
  const density = getAirDensity(currentState.position.y, params);
  const q = 0.5 * density * speed * speed;

  const thrustN = computeThrustN(throttle, params);
  const thrustForce = vec3Scale(newForward, thrustN);

  const gravityForce: Vec3 = { x: 0, y: -params.mass * params.gravity, z: 0 };

  let liftForce: Vec3 = { x: 0, y: 0, z: 0 };
  let dragForce: Vec3 = { x: 0, y: 0, z: 0 };
  let sideForce: Vec3 = { x: 0, y: 0, z: 0 };

  if (speed > params.minAirspeedForAero) {
    const vHat = vec3Normalize(currentState.velocity);

    // Lift direction: jet's up vector projected perpendicular to velocity
    const upPerp = vec3Sub(newUp, vec3Scale(vHat, vec3Dot(newUp, vHat)));
    const upPerpLen = vec3Length(upPerp);
    const liftDir = upPerpLen > 1e-4 ? vec3Scale(upPerp, 1 / upPerpLen) : newUp;

    const liftMag = q * params.wingArea * cl;
    liftForce = vec3Scale(liftDir, liftMag);

    const cd = computeDragCoefficient(cl, stallFactor, speed, params);
    const dragMag = q * params.wingArea * cd;
    dragForce = vec3Scale(vHat, -dragMag);

    // Lateral keel / fuselage force kills unnatural sideways drift
    const sideMag = -vLocal.x * density * params.wingArea * params.sideDragFactor * Math.max(12, speed * 0.2);
    const sideAero = -sideslipRad * q * params.wingArea * params.sideLiftSlope;
    sideForce = vec3Scale(newRight, sideMag + sideAero);
  }

  const totalForce = vec3Add(vec3Add(thrustForce, gravityForce), vec3Add(vec3Add(liftForce, dragForce), sideForce));
  const accel = vec3Scale(totalForce, 1 / params.mass);

  let velocity = vec3Add(currentState.velocity, vec3Scale(accel, safeDt));
  const newSpeed = vec3Length(velocity);
  if (newSpeed > params.maxSpeed) {
    velocity = vec3Scale(velocity, params.maxSpeed / newSpeed);
  }

  let position = vec3Add(currentState.position, vec3Scale(velocity, safeDt));

  // Milestone 1 safety floor so the jet skims smoothly above flat ground instead of vanishing below
  const newGroundHeight = surface.getGroundHeight(position.x, position.z);
  const floorY = newGroundHeight + params.minGroundClearance;
  let onGround = false;
  if (position.y <= floorY) {
    position = { x: position.x, y: floorY, z: position.z };
    if (velocity.y < 0) {
      velocity = { x: velocity.x, y: 0, z: velocity.z };
    }
    onGround = true;
  }

  const nextState: JetState = {
    position,
    velocity,
    orientation,
    angularVelocity,
    throttle,
    onGround,
  };

  return {
    state: nextState,
    telemetry: computeTelemetry(nextState, params, surface),
  };
}
