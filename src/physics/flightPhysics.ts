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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createInitialJetState(params: PhysicsParams = GAME_CONFIG.physics): JetState {
  const init = params.initialState;
  const orientation = quatFromHeadingPitchRoll(init.headingDeg, init.pitchDeg, init.rollDeg);
  const forward = quatRotateVec3(orientation, LOCAL_FORWARD);
  const dryCommand = clamp(init.throttle / params.afterburnerThreshold, 0, 1);
  const abCommand =
    init.throttle > params.afterburnerThreshold
      ? clamp((init.throttle - params.afterburnerThreshold) / (1 - params.afterburnerThreshold), 0, 1)
      : 0;

  return {
    position: { ...init.position },
    velocity: vec3Scale(forward, init.speed),
    orientation,
    angularVelocity: { x: 0, y: 0, z: 0 },
    throttle: clamp(init.throttle, 0, 1),
    spool: dryCommand,
    afterburner: abCommand,
    gearDeployed: init.gearDeployed,
    gearTransition: init.gearDeployed ? 1 : 0,
    flapsDeployed: init.flapsDeployed,
    airbrakeDeployed: init.airbrakeDeployed,
    aoaLimiterEnabled: init.aoaLimiterEnabled,
    isStalling: false,
    stallWingSign: 1,
    buffetPhase: 0,
    onGround: false,
  };
}

export function getAirDensity(altitude: number, params: PhysicsParams = GAME_CONFIG.physics): number {
  const clampedAlt = Math.max(0, altitude);
  return params.seaLevelDensity * Math.exp(-clampedAlt / params.atmosphereScaleHeight);
}

export function getSpeedOfSound(altitude: number, params: PhysicsParams = GAME_CONFIG.physics): number {
  const tempK = Math.max(
    params.minTempK,
    params.seaLevelTempK - params.tempLapseRate * Math.max(0, altitude),
  );
  return Math.sqrt(params.gammaAir * params.gasConstantAir * tempK);
}

export function getMachNumber(
  speed: number,
  altitude: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): number {
  return speed / getSpeedOfSound(altitude, params);
}

/**
 * Find the peak AoA (deg) from the configured Cl lookup table.
 * No hard-coded critical AoA value is stored separately.
 */
export function getBaseCriticalAoaDeg(params: PhysicsParams = GAME_CONFIG.physics): number {
  let bestAoa = 0;
  let bestCl = -Infinity;
  for (const [aoaDeg, cl] of params.clTable) {
    if (aoaDeg > 0 && cl > bestCl) {
      bestCl = cl;
      bestAoa = aoaDeg;
    }
  }
  return bestAoa;
}

/**
 * Critical AoA (deg) derived from the peak of the Cl table and adjusted for Mach and flaps.
 */
export function computeCriticalAoaDeg(
  mach: number,
  flapsDeployed: boolean,
  params: PhysicsParams = GAME_CONFIG.physics,
): number {
  const basePeakDeg = getBaseCriticalAoaDeg(params);
  const machT = clamp(
    (mach - params.stallMachStart) / Math.max(0.01, params.stallMachEnd - params.stallMachStart),
    0,
    1,
  );
  const machShift = -machT * params.stallMachAoaDropDeg;
  const flapShift = flapsDeployed ? params.flapCriticalAoaBonusDeg : 0;
  return clamp(basePeakDeg + machShift + flapShift, 8, 30);
}

function interpolateClTable(aoaDeg: number, table: PhysicsParams['clTable']): number {
  const first = table[0];
  const last = table[table.length - 1];
  if (!first || !last) return 0;
  if (aoaDeg <= first[0]) return first[1];
  if (aoaDeg >= last[0]) return last[1];

  for (let i = 0; i < table.length - 1; i++) {
    const p0 = table[i];
    const p1 = table[i + 1];
    if (!p0 || !p1) continue;
    if (aoaDeg >= p0[0] && aoaDeg <= p1[0]) {
      const span = Math.max(1e-5, p1[0] - p0[0]);
      const t = (aoaDeg - p0[0]) / span;
      return p0[1] + (p1[1] - p0[1]) * t;
    }
  }
  return 0;
}

/**
 * Evaluate lift coefficient from the Cl table, scaling positive AoA so the
 * table peak always aligns with the Mach/flap-adjusted critical AoA.
 */
export function computeLiftCoefficient(
  aoaDeg: number,
  mach: number,
  flapsDeployed: boolean,
  params: PhysicsParams = GAME_CONFIG.physics,
): { cl: number; criticalAoaDeg: number; stallDepth: number } {
  const basePeakDeg = getBaseCriticalAoaDeg(params);
  const criticalAoaDeg = computeCriticalAoaDeg(mach, flapsDeployed, params);

  const tableAoaDeg =
    aoaDeg > 0 ? aoaDeg * (basePeakDeg / Math.max(1, criticalAoaDeg)) : aoaDeg;
  let cl = interpolateClTable(tableAoaDeg, params.clTable);

  if (flapsDeployed) {
    // Taper flap bonus smoothly after deep stall
    const absAoa = Math.abs(aoaDeg);
    const fade = 1 - smoothstep(criticalAoaDeg, criticalAoaDeg + 18, absAoa) * 0.65;
    cl += params.flapClBonus * fade;
  }

  const excess = Math.abs(aoaDeg) - criticalAoaDeg;
  const stallDepth = excess > 0 ? smoothstep(0, params.stallFullDepthDeg, excess) : 0;

  return { cl, criticalAoaDeg, stallDepth };
}

/**
 * Smooth transonic wave drag rise near Mach 1.
 */
export function computeWaveDrag(mach: number, params: PhysicsParams = GAME_CONFIG.physics): number {
  if (mach <= params.waveDragMachStart) return 0;
  if (mach <= params.waveDragPeakMach) {
    const t = smoothstep(params.waveDragMachStart, params.waveDragPeakMach, mach);
    return t * params.waveDragPeak;
  }
  // Gentle decay after the transonic peak to a supersonic floor
  const x = (mach - params.waveDragPeakMach) * 2.4;
  const decay = Math.exp(-x * x);
  return (
    params.waveDragSupersonicFloor +
    (params.waveDragPeak - params.waveDragSupersonicFloor) * decay
  );
}

export function computeDragCoefficient(
  cl: number,
  mach: number,
  stallDepth: number,
  airbrakeDeployed: boolean,
  flapsDeployed: boolean,
  gearTransition: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): number {
  const induced = params.inducedDragK * cl * cl;
  const wave = computeWaveDrag(mach, params);
  const stall = params.stallDragExtra * stallDepth;
  const airbrake = airbrakeDeployed ? params.airbrakeCd : 0;
  const flaps = flapsDeployed ? params.flapCd : 0;
  const gear = params.gearCd * clamp(gearTransition, 0, 1);

  return params.cd0 + induced + wave + stall + airbrake + flaps + gear;
}

/**
 * Compute dry core thrust and separate afterburner thrust as a function of
 * spool, afterburner stage, Mach number, and altitude.
 */
export function computeEngineThrust(
  spool: number,
  afterburner: number,
  mach: number,
  altitude: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): { dryThrustN: number; afterburnerThrustN: number; totalThrustN: number } {
  const s = clamp(spool, 0, 1);
  const ab = clamp(afterburner, 0, 1);
  const densityRatio = getAirDensity(altitude, params) / params.seaLevelDensity;
  const altFactor = Math.pow(densityRatio, params.thrustAltitudeExponent);

  const dryMachFactor =
    mach <= 1
      ? 1 + params.dryMachGain * mach
      : Math.max(0.65, 1 + params.dryMachGain - params.dryMachDropAbove1 * (mach - 1));

  const abMachFactor =
    mach <= 1.15
      ? 1 + params.abMachGain * mach
      : Math.max(0.75, 1 + params.abMachGain * 1.15 - params.abMachDropAbove1 * (mach - 1.15));

  const dryFraction = params.idleThrustFraction + (1 - params.idleThrustFraction) * Math.pow(s, 1.25);
  const dryThrustN = params.maxDryThrust * dryFraction * altFactor * dryMachFactor;
  const afterburnerThrustN = params.maxAfterburnerThrust * ab * altFactor * abMachFactor;

  return {
    dryThrustN,
    afterburnerThrustN,
    totalThrustN: dryThrustN + afterburnerThrustN,
  };
}

/**
 * Update stall flag with hysteresis (AoA-only; no speed trigger).
 */
export function updateStallState(
  prevIsStalling: boolean,
  aoaDeg: number,
  criticalAoaDeg: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): boolean {
  const absAoa = Math.abs(aoaDeg);
  if (!prevIsStalling) {
    return absAoa > criticalAoaDeg;
  }
  return absAoa >= criticalAoaDeg - params.stallHysteresisDeg;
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
  const aoaDeg = aoaRad * RAD_TO_DEG;

  const groundHeight = surface.getGroundHeight(state.position.x, state.position.z);
  const altitude = state.position.y - groundHeight;
  const mach = getMachNumber(speed, state.position.y, params);

  const { cl, criticalAoaDeg, stallDepth } = computeLiftCoefficient(
    aoaDeg,
    mach,
    state.flapsDeployed,
    params,
  );
  const stallWarningAoaDeg = criticalAoaDeg - params.stallWarningMarginDeg;
  const absAoaDeg = Math.abs(aoaDeg);

  const isStalling = state.isStalling;
  const stallWarning = !isStalling && absAoaDeg >= stallWarningAoaDeg;
  const warningProgress = clamp(
    (absAoaDeg - stallWarningAoaDeg) / Math.max(0.1, params.stallWarningMarginDeg),
    0,
    1,
  );
  const stallSeverity = isStalling ? Math.max(0.35, stallDepth) : warningProgress * 0.35;

  const density = getAirDensity(state.position.y, params);
  const q = 0.5 * density * speed * speed;
  const liftN = q * params.wingArea * cl;
  const cd = computeDragCoefficient(
    cl,
    mach,
    stallDepth,
    state.airbrakeDeployed,
    state.flapsDeployed,
    state.gearTransition,
    params,
  );
  const dragN = q * params.wingArea * cd;
  const thrust = computeEngineThrust(state.spool, state.afterburner, mach, state.position.y, params);

  const { headingDeg, pitchDeg, rollDeg } = computeAttitude(state.orientation);
  const weight = params.mass * params.gravity;
  const gLoad = weight > 0 ? liftN / weight : 1;

  return {
    speed,
    mach,
    altitude,
    verticalSpeed: state.velocity.y,
    headingDeg,
    pitchDeg,
    rollDeg,
    aoaDeg,
    criticalAoaDeg,
    stallWarningAoaDeg,
    sideslipDeg: sideslipRad * RAD_TO_DEG,
    throttle: state.throttle,
    spool: state.spool,
    afterburner: state.afterburner,
    gLoad,
    stallWarning,
    isStalling,
    stallSeverity,
    cl,
    cd,
    dynamicPressure: q,
    liftN,
    dragN,
    dryThrustN: thrust.dryThrustN,
    afterburnerThrustN: thrust.afterburnerThrustN,
    thrustN: thrust.totalThrustN,
    gearDeployed: state.gearDeployed,
    gearTransition: state.gearTransition,
    flapsDeployed: state.flapsDeployed,
    airbrakeDeployed: state.airbrakeDeployed,
    aoaLimiterEnabled: state.aoaLimiterEnabled,
  };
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
  const pitchInputRaw = clamp(controls.pitch, -1, 1);
  const rollInput = clamp(controls.roll, -1, 1);
  const yawInput = clamp(controls.yaw, -1, 1);
  const throttleDelta = clamp(controls.throttleDelta, -1, 1);

  // Throttle & engine spool / afterburner dynamics
  const throttle = clamp(currentState.throttle + throttleDelta * params.throttleRate * safeDt, 0, 1);
  const dryCommand = clamp(throttle / params.afterburnerThreshold, 0, 1);
  const spoolRate = dryCommand >= currentState.spool ? params.spoolUpRate : params.spoolDownRate;
  const spool = expApproach(currentState.spool, dryCommand, spoolRate, safeDt);

  const abCommand =
    throttle > params.afterburnerThreshold && spool >= params.abMinSpool
      ? clamp((throttle - params.afterburnerThreshold) / (1 - params.afterburnerThreshold), 0, 1)
      : 0;
  const afterburner = expApproach(currentState.afterburner, abCommand, params.afterburnerRate, safeDt);

  // Smooth landing gear extension/retraction
  const gearTarget = currentState.gearDeployed ? 1 : 0;
  const gearStep = params.gearTransitionRate * safeDt;
  const gearTransition =
    Math.abs(gearTarget - currentState.gearTransition) <= gearStep
      ? gearTarget
      : currentState.gearTransition + Math.sign(gearTarget - currentState.gearTransition) * gearStep;

  const up = quatRotateVec3(currentState.orientation, LOCAL_UP);
  const right = quatRotateVec3(currentState.orientation, LOCAL_RIGHT);
  const vLocal = quatInverseRotateVec3(currentState.orientation, currentState.velocity);
  const speed = vec3Length(currentState.velocity);
  const forwardSpeed = -vLocal.z;

  const aoaRad =
    speed > params.minAirspeedForAero ? Math.atan2(-vLocal.y, Math.max(0.1, forwardSpeed)) : 0;
  const sideslipRad =
    speed > params.minAirspeedForAero ? Math.atan2(vLocal.x, Math.max(0.1, forwardSpeed)) : 0;
  const aoaDeg = aoaRad * RAD_TO_DEG;

  const mach = getMachNumber(speed, currentState.position.y, params);
  const { cl, criticalAoaDeg, stallDepth } = computeLiftCoefficient(
    aoaDeg,
    mach,
    currentState.flapsDeployed,
    params,
  );

  // Stall state machine with hysteresis (strictly AoA-driven)
  const isStalling = updateStallState(currentState.isStalling, aoaDeg, criticalAoaDeg, params);
  const stallWingSign =
    !currentState.isStalling && isStalling
      ? rollInput !== 0
        ? Math.sign(rollInput)
        : vLocal.x >= 0
          ? 1
          : -1
      : currentState.stallWingSign;

  const stallActiveStrength = isStalling ? Math.max(0.25, stallDepth) : 0;
  const buffetPhase = currentState.buffetPhase + safeDt * (26 + stallActiveStrength * 18);

  // Optional AoA limiter softens pitch-up input before reaching critical AoA
  let pitchInput = pitchInputRaw;
  if (currentState.aoaLimiterEnabled && pitchInput > 0) {
    const limitStart = criticalAoaDeg - params.aoaLimiterMarginDeg - 3.0;
    const limitFull = criticalAoaDeg - params.aoaLimiterMarginDeg;
    const limiterFactor = 1 - smoothstep(limitStart, limitFull, aoaDeg);
    pitchInput *= limiterFactor;
  }

  // Dynamic pressure & moment scaling
  const density = getAirDensity(currentState.position.y, params);
  const q = 0.5 * density * speed * speed;
  const qRatio = q / Math.max(1, params.refDynamicPressure);
  const qMomentScale = clamp(qRatio, params.minMomentQFactor, params.maxMomentQFactor);
  const qDampScale = clamp(Math.sqrt(Math.max(0.04, qRatio)), 0.45, 1.8);
  const stallControlScale = 1 - stallActiveStrength * params.stallControlLoss;

  // --- Moments (local frame: x=pitch +up, y=yaw +left, z=roll +left) ---
  const trimAoaRad = params.pitchTrimAoaDeg * DEG_TO_RAD;
  const { rollDeg } = computeAttitude(currentState.orientation);

  // Pitch moment: control + static stability (Cm_alpha) + damping (Cmq) + stall nose drop & buffet
  const pitchControl = pitchInput * params.pitchControlMoment * qMomentScale * stallControlScale;
  const pitchStability = -(aoaRad - trimAoaRad) * params.pitchStabilityMoment * qMomentScale * (1 - stallDepth * 0.5);
  const pitchDamping = -currentState.angularVelocity.x * params.pitchDampingMoment * qDampScale;
  const pitchStall =
    -stallActiveStrength * params.stallNoseDropMoment +
    stallActiveStrength * Math.sin(buffetPhase * 1.37) * params.stallBuffetPitchMoment;
  const pitchMoment = pitchControl + pitchStability + pitchDamping + pitchStall;

  // Roll moment: control + dihedral (Cl_beta) + damping (Clp) + mild wings-level + stall wing drop & buffet
  const rollControl = -rollInput * params.rollControlMoment * qMomentScale * stallControlScale;
  const rollDihedral = sideslipRad * params.rollDihedralMoment * qMomentScale;
  const rollDamping = -currentState.angularVelocity.z * params.rollDampingMoment * qDampScale;
  const mildLevel =
    Math.abs(rollInput) < 0.05 &&
    Math.abs(rollDeg) < params.gentleRollLevelMaxBankDeg &&
    up.y > 0.5 &&
    !isStalling
      ? rollDeg * DEG_TO_RAD * params.gentleRollLevelMoment
      : 0;
  const rollStall =
    stallActiveStrength * stallWingSign * params.stallWingDropMoment +
    stallActiveStrength * Math.cos(buffetPhase * 1.91) * params.stallBuffetRollMoment;
  const rollMoment = rollControl + rollDihedral + rollDamping + mildLevel + rollStall;

  // Yaw moment: control + weathervane stability (Cn_beta) + damping (Cnr) + gentle coordinated turn
  const yawControl = -yawInput * params.yawControlMoment * qMomentScale * stallControlScale;
  const yawStability = -sideslipRad * params.yawStabilityMoment * qMomentScale;
  const yawDamping = -currentState.angularVelocity.y * params.yawDampingMoment * qDampScale;
  const coordinatedYaw =
    Math.abs(yawInput) < 0.05 && Math.abs(up.y) > 0.1
      ? -clamp(-right.y, -1, 1) * params.coordinatedTurnYawMoment * clamp(qMomentScale, 0.35, 1.0)
      : 0;
  const yawMoment = yawControl + yawStability + yawDamping + coordinatedYaw;

  // Integrate angular velocity from moments / inertia
  const angularVelocity: Vec3 = {
    x: clamp(
      currentState.angularVelocity.x + (pitchMoment / params.inertiaPitch) * safeDt,
      -params.maxAngularRate,
      params.maxAngularRate,
    ),
    y: clamp(
      currentState.angularVelocity.y + (yawMoment / params.inertiaYaw) * safeDt,
      -params.maxAngularRate,
      params.maxAngularRate,
    ),
    z: clamp(
      currentState.angularVelocity.z + (rollMoment / params.inertiaRoll) * safeDt,
      -params.maxAngularRate,
      params.maxAngularRate,
    ),
  };

  const orientation = integrateOrientation(currentState.orientation, angularVelocity, safeDt);

  const newForward = quatRotateVec3(orientation, LOCAL_FORWARD);
  const newUp = quatRotateVec3(orientation, LOCAL_UP);
  const newRight = quatRotateVec3(orientation, LOCAL_RIGHT);

  // --- Forces ---
  const thrust = computeEngineThrust(spool, afterburner, mach, currentState.position.y, params);
  const thrustForce = vec3Scale(newForward, thrust.totalThrustN);
  const gravityForce: Vec3 = { x: 0, y: -params.mass * params.gravity, z: 0 };

  let liftForce: Vec3 = { x: 0, y: 0, z: 0 };
  let dragForce: Vec3 = { x: 0, y: 0, z: 0 };
  let sideForce: Vec3 = { x: 0, y: 0, z: 0 };

  if (speed > params.minAirspeedForAero) {
    const vHat = vec3Normalize(currentState.velocity);

    const upPerp = vec3Sub(newUp, vec3Scale(vHat, vec3Dot(newUp, vHat)));
    const upPerpLen = vec3Length(upPerp);
    const liftDir = upPerpLen > 1e-4 ? vec3Scale(upPerp, 1 / upPerpLen) : newUp;

    const liftMag = q * params.wingArea * cl;
    liftForce = vec3Scale(liftDir, liftMag);

    const cd = computeDragCoefficient(
      cl,
      mach,
      stallDepth,
      currentState.airbrakeDeployed,
      currentState.flapsDeployed,
      gearTransition,
      params,
    );
    const dragMag = q * params.wingArea * cd;
    dragForce = vec3Scale(vHat, -dragMag);

    const sideMag = -vLocal.x * density * params.wingArea * params.sideDragFactor * Math.max(12, speed * 0.2);
    const sideAero = -sideslipRad * q * params.wingArea * params.sideLiftSlope;
    sideForce = vec3Scale(newRight, sideMag + sideAero);
  }

  const totalForce = vec3Add(
    vec3Add(thrustForce, gravityForce),
    vec3Add(vec3Add(liftForce, dragForce), sideForce),
  );
  const accel = vec3Scale(totalForce, 1 / params.mass);

  let velocity = vec3Add(currentState.velocity, vec3Scale(accel, safeDt));
  const newSpeed = vec3Length(velocity);
  if (newSpeed > params.maxSpeed) {
    velocity = vec3Scale(velocity, params.maxSpeed / newSpeed);
  }

  let position = vec3Add(currentState.position, vec3Scale(velocity, safeDt));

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
    spool,
    afterburner,
    gearDeployed: currentState.gearDeployed,
    gearTransition,
    flapsDeployed: currentState.flapsDeployed,
    airbrakeDeployed: currentState.airbrakeDeployed,
    aoaLimiterEnabled: currentState.aoaLimiterEnabled,
    isStalling,
    stallWingSign,
    buffetPhase,
    onGround,
  };

  return {
    state: nextState,
    telemetry: computeTelemetry(nextState, params, surface),
  };
}
