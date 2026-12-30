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
  type FlapMode,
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

function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function toFlapFraction(flaps: boolean | number): number {
  if (typeof flaps === 'boolean') return flaps ? 1 : 0;
  return clamp(flaps, 0, 1);
}

function toAirbrakeFraction(airbrake: boolean | number): number {
  if (typeof airbrake === 'boolean') return airbrake ? 1 : 0;
  return clamp(airbrake, 0, 1);
}

export function getFlapTarget(mode: FlapMode, params: PhysicsParams = GAME_CONFIG.physics): number {
  if (mode === 1) return params.flapTakeoffPosition;
  if (mode === 2) return params.flapLandingPosition;
  return 0;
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
  const flapsFraction = getFlapTarget(init.flapsMode, params);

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
    flapsMode: init.flapsMode,
    flapsTransition: flapsFraction,
    flapsDeployed: init.flapsMode > 0,
    airbrakeDeployed: init.airbrakeDeployed,
    airbrakeTransition: init.airbrakeDeployed ? 1 : 0,
    aileronDeflection: 0,
    elevatorDeflection: 0,
    rudderDeflection: 0,
    wheelBrakeActive: false,
    parkingBrakeActive: false,
    aoaLimiterEnabled: init.aoaLimiterEnabled,
    isStalling: false,
    stallWingSign: 1,
    buffetPhase: 0,
    health: params.landingDamage.maxHealth,
    crashed: false,
    lastDamageEvent: '',
    onGround: false,
    noseWheelContact: false,
    leftWheelContact: false,
    rightWheelContact: false,
  };
}

/**
 * Convenience helper for spawning the jet stationary and level on all three wheels.
 */
export function createGroundJetState(
  groundY = 0,
  params: PhysicsParams = GAME_CONFIG.physics,
): JetState {
  const base = createInitialJetState(params);
  const wc = params.wheelContacts;
  // Static sag under weight shared across 3 springs
  const staticSag = (params.mass * params.gravity) / (3 * wc.springK);
  const restHeight = Math.abs(wc.leftMain.y) - staticSag;
  return {
    ...base,
    position: { x: 0, y: groundY + restHeight, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    throttle: 0,
    spool: 0,
    afterburner: 0,
    gearDeployed: true,
    gearTransition: 1,
    onGround: true,
    noseWheelContact: true,
    leftWheelContact: true,
    rightWheelContact: true,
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
 * Critical AoA (deg) derived from the peak of the Cl table and adjusted for Mach and flap extension.
 */
export function computeCriticalAoaDeg(
  mach: number,
  flaps: boolean | number,
  params: PhysicsParams = GAME_CONFIG.physics,
): number {
  const basePeakDeg = getBaseCriticalAoaDeg(params);
  const machT = clamp(
    (mach - params.stallMachStart) / Math.max(0.01, params.stallMachEnd - params.stallMachStart),
    0,
    1,
  );
  const machShift = -machT * params.stallMachAoaDropDeg;
  const flapShift = toFlapFraction(flaps) * params.flapCriticalAoaBonusDeg;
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
 * Evaluate lift coefficient from the Cl table, scaled by animated flap position (0..1).
 */
export function computeLiftCoefficient(
  aoaDeg: number,
  mach: number,
  flaps: boolean | number,
  params: PhysicsParams = GAME_CONFIG.physics,
): { cl: number; criticalAoaDeg: number; stallDepth: number } {
  const flapFrac = toFlapFraction(flaps);
  const basePeakDeg = getBaseCriticalAoaDeg(params);
  const criticalAoaDeg = computeCriticalAoaDeg(mach, flapFrac, params);

  const tableAoaDeg =
    aoaDeg > 0 ? aoaDeg * (basePeakDeg / Math.max(1, criticalAoaDeg)) : aoaDeg;
  let cl = interpolateClTable(tableAoaDeg, params.clTable);

  if (flapFrac > 0.001) {
    const absAoa = Math.abs(aoaDeg);
    const fade = 1 - smoothstep(criticalAoaDeg, criticalAoaDeg + 18, absAoa) * 0.65;
    cl += params.flapClBonus * flapFrac * fade;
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
  airbrake: boolean | number,
  flaps: boolean | number,
  gearTransition: number,
  params: PhysicsParams = GAME_CONFIG.physics,
): number {
  const induced = params.inducedDragK * cl * cl;
  const wave = computeWaveDrag(mach, params);
  const stall = params.stallDragExtra * stallDepth;
  const brakeDrag = params.airbrakeCd * toAirbrakeFraction(airbrake);
  const flapDrag = params.flapCd * toFlapFraction(flaps);
  const gearDrag = params.gearCd * clamp(gearTransition, 0, 1);

  return params.cd0 + induced + wave + stall + brakeDrag + flapDrag + gearDrag;
}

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

function approachLinear(current: number, target: number, rate: number, dt: number): number {
  const step = rate * dt;
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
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
    state.flapsTransition,
    params,
  );
  const stallWarningAoaDeg = criticalAoaDeg - params.stallWarningMarginDeg;
  const absAoaDeg = Math.abs(aoaDeg);

  const isStalling = state.isStalling && !state.onGround;
  const stallWarning = !state.onGround && !isStalling && absAoaDeg >= stallWarningAoaDeg;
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
    state.airbrakeTransition,
    state.flapsTransition,
    state.gearTransition,
    params,
  );
  const dragN = q * params.wingArea * cd;
  const thrust = computeEngineThrust(state.spool, state.afterburner, mach, state.position.y, params);

  const { headingDeg, pitchDeg, rollDeg } = computeAttitude(state.orientation);
  const weight = params.mass * params.gravity;
  const gLoad = state.onGround ? 1.0 : weight > 0 ? liftN / weight : 1;

  const braking = state.wheelBrakeActive || state.parkingBrakeActive;
  const antiSkidActive =
    state.onGround && braking && speed > params.wheelContacts.antiSkidSlipSpeed;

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
    thrustN: state.crashed ? 0 : thrust.totalThrustN,
    gearDeployed: state.gearDeployed,
    gearTransition: state.gearTransition,
    flapsMode: state.flapsMode,
    flapsTransition: state.flapsTransition,
    flapsDeployed: state.flapsTransition > 0.05 || state.flapsMode > 0,
    airbrakeDeployed: state.airbrakeDeployed,
    airbrakeTransition: state.airbrakeTransition,
    aileronDeflection: state.aileronDeflection,
    elevatorDeflection: state.elevatorDeflection,
    rudderDeflection: state.rudderDeflection,
    wheelBrakeActive: state.wheelBrakeActive,
    parkingBrakeActive: state.parkingBrakeActive,
    antiSkidActive,
    aoaLimiterEnabled: state.aoaLimiterEnabled,
    onGround: state.onGround,
    health: state.health,
    crashed: state.crashed,
    lastDamageEvent: state.lastDamageEvent,
  };
}

interface WheelForceOutput {
  forceWorld: Vec3;
  momentLocal: Vec3;
  inContact: boolean;
}

function computeWheelContactForce(
  state: JetState,
  offsetLocal: Vec3,
  isMainWheel: boolean,
  steerAngleRad: number,
  braking: boolean,
  timePhase: number,
  params: PhysicsParams,
  surface: WorldSurface,
): WheelForceOutput {
  const wc = params.wheelContacts;
  const rWorld = quatRotateVec3(state.orientation, offsetLocal);
  const wheelWorldPos = vec3Add(state.position, rWorld);
  const groundY = surface.getGroundHeight(wheelWorldPos.x, wheelWorldPos.z);
  const penetration = groundY - wheelWorldPos.y;

  if (penetration <= 0 || state.gearTransition < params.gearMinContactFraction) {
    return {
      forceWorld: { x: 0, y: 0, z: 0 },
      momentLocal: { x: 0, y: 0, z: 0 },
      inContact: false,
    };
  }

  const compression = Math.min(wc.restLength * 1.45, penetration);
  const omegaWorld = quatRotateVec3(state.orientation, state.angularVelocity);
  const wheelVelWorld = vec3Add(state.velocity, vec3Cross(omegaWorld, rWorld));

  // Spring-damper normal force (upward only)
  const normalForce = Math.max(0, compression * wc.springK - wheelVelWorld.y * wc.damperC);
  if (normalForce <= 0) {
    return {
      forceWorld: { x: 0, y: 0, z: 0 },
      momentLocal: { x: 0, y: 0, z: 0 },
      inContact: true,
    };
  }

  // Project jet forward/right onto ground plane for tyre friction frame
  const jetForward = quatRotateVec3(state.orientation, LOCAL_FORWARD);
  const flatFwd = vec3Normalize({ x: jetForward.x, y: 0, z: jetForward.z });
  const baseFwd = vec3Length(flatFwd) > 0.01 ? flatFwd : { x: 0, y: 0, z: -1 };
  const baseRight = { x: -baseFwd.z, y: 0, z: baseFwd.x };

  // Apply nose-wheel steering rotation around world +Y
  const cs = Math.cos(steerAngleRad);
  const sn = Math.sin(steerAngleRad);
  const wheelFwd: Vec3 = {
    x: baseFwd.x * cs + baseRight.x * sn,
    y: 0,
    z: baseFwd.z * cs + baseRight.z * sn,
  };
  const wheelRight: Vec3 = {
    x: -wheelFwd.z,
    y: 0,
    z: wheelFwd.x,
  };

  const vLong = vec3Dot(wheelVelWorld, wheelFwd);
  const vLat = vec3Dot(wheelVelWorld, wheelRight);

  // Rolling resistance + main-wheel braking with anti-skid modulation
  let longForce = 0;
  if (Math.abs(vLong) > 0.02) {
    const rollRes = wc.rollingResistanceMu * normalForce;
    let brakeForce = 0;
    if (isMainWheel && braking) {
      const antiSkid =
        Math.abs(vLong) > wc.antiSkidSlipSpeed
          ? wc.antiSkidEfficiency * (0.94 + 0.06 * Math.sin(timePhase * 2.1))
          : 1.0;
      brakeForce = wc.brakeMaxMu * normalForce * antiSkid;
    }
    const maxStop = Math.abs(vLong) * params.mass * 12;
    longForce = -Math.sign(vLong) * Math.min(rollRes + brakeForce, maxStop);
  }

  // Tyre lateral grip resisting sideways sliding
  const maxLat = wc.lateralGripMu * normalForce;
  const loadScale = normalForce / Math.max(1, (params.mass * params.gravity) / 3);
  const rawLat = -vLat * wc.lateralGripStiffness * Math.max(0.25, loadScale);
  const latForce = clamp(rawLat, -maxLat, maxLat);

  const forceWorld: Vec3 = {
    x: wheelFwd.x * longForce + wheelRight.x * latForce,
    y: normalForce,
    z: wheelFwd.z * longForce + wheelRight.z * latForce,
  };

  const forceLocal = quatInverseRotateVec3(state.orientation, forceWorld);
  const momentLocal = vec3Cross(offsetLocal, forceLocal);

  return { forceWorld, momentLocal, inContact: true };
}

/**
 * Pure fixed-timestep flight & ground simulation step.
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
  const crashed = currentState.crashed;

  const pitchInputRaw = crashed ? 0 : clamp(controls.pitch, -1, 1);
  const rollInput = crashed ? 0 : clamp(controls.roll, -1, 1);
  const yawInput = crashed ? 0 : clamp(controls.yaw, -1, 1);
  const throttleDelta = crashed ? -1 : clamp(controls.throttleDelta, -1, 1);
  const wheelBrakeActive = !crashed && Boolean(controls.wheelBrake);
  const parkingBrakeActive = currentState.parkingBrakeActive;

  // Throttle & engine spool / afterburner dynamics
  const throttle = crashed
    ? 0
    : clamp(currentState.throttle + throttleDelta * params.throttleRate * safeDt, 0, 1);
  const dryCommand = clamp(throttle / params.afterburnerThreshold, 0, 1);
  const spoolRate = dryCommand >= currentState.spool ? params.spoolUpRate : params.spoolDownRate;
  const spool = expApproach(currentState.spool, dryCommand, spoolRate, safeDt);

  const abCommand =
    !crashed && throttle > params.afterburnerThreshold && spool >= params.abMinSpool
      ? clamp((throttle - params.afterburnerThreshold) / (1 - params.afterburnerThreshold), 0, 1)
      : 0;
  const afterburner = expApproach(currentState.afterburner, abCommand, params.afterburnerRate, safeDt);

  // Smooth animated transitions (drive both visuals and aero forces!)
  const gearTransition = approachLinear(
    currentState.gearTransition,
    currentState.gearDeployed ? 1 : 0,
    params.gearTransitionRate,
    safeDt,
  );
  const flapsTransition = approachLinear(
    currentState.flapsTransition,
    getFlapTarget(currentState.flapsMode, params),
    params.flapTransitionRate,
    safeDt,
  );
  const airbrakeTransition = approachLinear(
    currentState.airbrakeTransition,
    currentState.airbrakeDeployed ? 1 : 0,
    params.airbrakeTransitionRate,
    safeDt,
  );

  // Smooth animated control surface deflections (-1..1)
  const aileronDeflection = expApproach(
    currentState.aileronDeflection,
    rollInput,
    params.surfaceResponseRate,
    safeDt,
  );
  const elevatorDeflection = expApproach(
    currentState.elevatorDeflection,
    pitchInputRaw,
    params.surfaceResponseRate,
    safeDt,
  );
  const rudderDeflection = expApproach(
    currentState.rudderDeflection,
    yawInput,
    params.surfaceResponseRate,
    safeDt,
  );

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
    flapsTransition,
    params,
  );

  // Stall state machine with hysteresis (AoA-only, suppressed while resting on ground)
  const isStalling = currentState.onGround
    ? false
    : updateStallState(currentState.isStalling, aoaDeg, criticalAoaDeg, params);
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

  // Dynamic pressure & load factor for FBW G-limiter
  const density = getAirDensity(currentState.position.y, params);
  const q = 0.5 * density * speed * speed;
  const weight = params.mass * params.gravity;
  const currentG = weight > 0 ? (q * params.wingArea * cl) / weight : 1;

  // Fly-by-wire limiter (+9g / -3g + AoA protection, toggleable with L)
  let pitchInput = pitchInputRaw;
  if (currentState.aoaLimiterEnabled && !currentState.onGround) {
    if (pitchInput > 0) {
      const aoaStart = criticalAoaDeg - params.aoaLimiterMarginDeg - 3.0;
      const aoaFull = criticalAoaDeg - params.aoaLimiterMarginDeg;
      const aoaScale = 1 - smoothstep(aoaStart, aoaFull, aoaDeg);
      const gScale =
        1 - smoothstep(params.fbwMaxPositiveG - params.fbwGLimitBandG, params.fbwMaxPositiveG, currentG);
      pitchInput *= Math.min(aoaScale, gScale);
    } else if (pitchInput < 0) {
      const negGScale =
        1 -
        smoothstep(
          Math.abs(params.fbwMaxNegativeG) - params.fbwGLimitBandG,
          Math.abs(params.fbwMaxNegativeG),
          -currentG,
        );
      pitchInput *= negGScale;
    }
  }

  const qRatio = q / Math.max(1, params.refDynamicPressure);
  const qMomentScale = clamp(qRatio, params.minMomentQFactor, params.maxMomentQFactor);
  const qDampScale = clamp(Math.sqrt(Math.max(0.04, qRatio)), 0.45, 1.8);
  const stallControlScale = 1 - stallActiveStrength * params.stallControlLoss;

  // --- Aero Moments (pure quaternion rigid-body, no Euler pitch clamp) ---
  const trimAoaRad = params.pitchTrimAoaDeg * DEG_TO_RAD;
  const { pitchDeg, rollDeg } = computeAttitude(currentState.orientation);

  const pitchControl = pitchInput * params.pitchControlMoment * qMomentScale * stallControlScale;
  const pitchStability = currentState.onGround
    ? 0
    : -(aoaRad - trimAoaRad) * params.pitchStabilityMoment * qMomentScale * (1 - stallDepth * 0.55);
  const pitchDamping = -currentState.angularVelocity.x * params.pitchDampingMoment * qDampScale;
  const pitchStall =
    -stallActiveStrength * params.stallNoseDropMoment +
    stallActiveStrength * Math.sin(buffetPhase * 1.37) * params.stallBuffetPitchMoment;
  let pitchMoment = pitchControl + pitchStability + pitchDamping + pitchStall;

  const rollControl = currentState.onGround
    ? -rollInput * params.wheelContacts.groundAileronLiftMoment * clamp(qRatio, 0, 1.4)
    : -rollInput * params.rollControlMoment * qMomentScale * stallControlScale;
  const rollDihedral = currentState.onGround
    ? 0
    : sideslipRad * params.rollDihedralMoment * qMomentScale;
  const rollDamping = -currentState.angularVelocity.z * params.rollDampingMoment * qDampScale;
  const mildLevel =
    !currentState.onGround &&
    Math.abs(rollInput) < 0.05 &&
    Math.abs(rollDeg) < params.gentleRollLevelMaxBankDeg &&
    up.y > 0.5 &&
    !isStalling
      ? rollDeg * DEG_TO_RAD * params.gentleRollLevelMoment
      : 0;
  const rollStall =
    stallActiveStrength * stallWingSign * params.stallWingDropMoment +
    stallActiveStrength * Math.cos(buffetPhase * 1.91) * params.stallBuffetRollMoment;
  let rollMoment = rollControl + rollDihedral + rollDamping + mildLevel + rollStall;

  const yawControl = -yawInput * params.yawControlMoment * qMomentScale * stallControlScale;
  const yawStability = currentState.onGround
    ? 0
    : -sideslipRad * params.yawStabilityMoment * qMomentScale;
  const yawDamping = -currentState.angularVelocity.y * params.yawDampingMoment * qDampScale;
  const coordinatedYaw =
    !currentState.onGround && Math.abs(yawInput) < 0.05 && Math.abs(up.y) > 0.1
      ? -clamp(-right.y, -1, 1) * params.coordinatedTurnYawMoment * clamp(qMomentScale, 0.35, 1.0)
      : 0;
  let yawMoment = yawControl + yawStability + yawDamping + coordinatedYaw;

  // --- Ground 3-wheel spring-damper forces & moments ---
  const wc = params.wheelContacts;
  const steerFade =
    1 -
    clamp(speed / Math.max(1, wc.noseSteerFadeSpeed), 0, 1) *
      (1 - wc.noseSteerMinFactor);
  // yawInput: -1 (Q left) -> steer left (negative angle around +Y? wheelRight coeff is -sn!)
  const noseSteerRad = yawInput * wc.noseSteerMaxAngleRad * steerFade;
  const braking = wheelBrakeActive || parkingBrakeActive;

  const noseRes = computeWheelContactForce(
    currentState,
    wc.nose,
    false,
    noseSteerRad,
    false,
    buffetPhase,
    params,
    surface,
  );
  const leftRes = computeWheelContactForce(
    currentState,
    wc.leftMain,
    true,
    0,
    braking,
    buffetPhase,
    params,
    surface,
  );
  const rightRes = computeWheelContactForce(
    currentState,
    wc.rightMain,
    true,
    0,
    braking,
    buffetPhase,
    params,
    surface,
  );

  const onGround = noseRes.inContact || leftRes.inContact || rightRes.inContact;

  // Landing damage check on initial touchdown
  let health = currentState.health;
  let isCrashed = currentState.crashed;
  let lastDamageEvent = currentState.lastDamageEvent;
  if (!currentState.onGround && onGround && !isCrashed) {
    const sinkSpeed = Math.max(0, -currentState.velocity.y);
    const dmgCfg = params.landingDamage;
    if (sinkSpeed > dmgCfg.crashSinkSpeed) {
      health = 0;
      isCrashed = true;
      lastDamageEvent = `HARD IMPACT (${sinkSpeed.toFixed(1)} m/s)`;
    } else if (sinkSpeed > dmgCfg.safeSinkSpeed) {
      const ratio =
        (sinkSpeed - dmgCfg.safeSinkSpeed) /
        Math.max(0.1, dmgCfg.crashSinkSpeed - dmgCfg.safeSinkSpeed);
      health = Math.max(0, health - ratio * 85);
      lastDamageEvent = `HARD LANDING (-${Math.round(ratio * 85)})`;
      if (health <= 0) isCrashed = true;
    }
    if (Math.abs(pitchDeg) > dmgCfg.maxSafePitchDeg) {
      health = Math.max(0, health - 55);
      lastDamageEvent = `TAIL/NOSE STRIKE (${Math.round(pitchDeg)}°)`;
      if (health <= 0) isCrashed = true;
    }
    if (Math.abs(rollDeg) > dmgCfg.maxSafeRollDeg) {
      health = Math.max(0, health - 55);
      lastDamageEvent = `WING STRIKE (${Math.round(rollDeg)}°)`;
      if (health <= 0) isCrashed = true;
    }
  }

  pitchMoment += noseRes.momentLocal.x + leftRes.momentLocal.x + rightRes.momentLocal.x;
  yawMoment += noseRes.momentLocal.y + leftRes.momentLocal.y + rightRes.momentLocal.y;
  rollMoment += noseRes.momentLocal.z + leftRes.momentLocal.z + rightRes.momentLocal.z;

  // Extra angular damping while grounded keeps suspension rock-solid with zero oscillation
  if (onGround) {
    pitchMoment -= currentState.angularVelocity.x * params.inertiaPitch * 2.2;
    rollMoment -= currentState.angularVelocity.z * params.inertiaRoll * 3.0;
    yawMoment -= currentState.angularVelocity.y * params.inertiaYaw * 1.6;
  }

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

  // --- Linear Forces ---
  const thrust = computeEngineThrust(spool, afterburner, mach, currentState.position.y, params);
  const thrustForce = isCrashed ? { x: 0, y: 0, z: 0 } : vec3Scale(newForward, thrust.totalThrustN);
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
      airbrakeTransition,
      flapsTransition,
      gearTransition,
      params,
    );
    const dragMag = q * params.wingArea * cd;
    dragForce = vec3Scale(vHat, -dragMag);

    const sideMag = -vLocal.x * density * params.wingArea * params.sideDragFactor * Math.max(12, speed * 0.2);
    const sideAero = -sideslipRad * q * params.wingArea * params.sideLiftSlope;
    sideForce = vec3Scale(newRight, sideMag + sideAero);
  }

  const wheelForceSum = vec3Add(
    vec3Add(noseRes.forceWorld, leftRes.forceWorld),
    rightRes.forceWorld,
  );

  const totalForce = vec3Add(
    vec3Add(thrustForce, gravityForce),
    vec3Add(vec3Add(liftForce, dragForce), vec3Add(sideForce, wheelForceSum)),
  );
  const accel = vec3Scale(totalForce, 1 / params.mass);

  let velocity = vec3Add(currentState.velocity, vec3Scale(accel, safeDt));

  // Dead-stop hold when braking/parked at very low ground speed
  if (onGround && braking && thrust.totalThrustN < params.maxDryThrust * 0.2) {
    const hSpeed = Math.hypot(velocity.x, velocity.z);
    if (hSpeed < 1.2) {
      velocity = { x: 0, y: velocity.y, z: 0 };
    }
  }

  const newSpeed = vec3Length(velocity);
  if (newSpeed > params.maxSpeed) {
    velocity = vec3Scale(velocity, params.maxSpeed / newSpeed);
  }

  let position = vec3Add(currentState.position, vec3Scale(velocity, safeDt));

  // Belly safety collision if gear is retracted
  const newGroundHeight = surface.getGroundHeight(position.x, position.z);
  const bellyFloorY = newGroundHeight + params.minGroundClearance;
  let bellyHit = false;
  if (position.y <= bellyFloorY) {
    position = { x: position.x, y: bellyFloorY, z: position.z };
    if (velocity.y < 0) velocity = { x: velocity.x * 0.94, y: 0, z: velocity.z * 0.94 };
    bellyHit = true;
    if (!isCrashed) {
      health = Math.max(0, health - params.landingDamage.bellyScrapeDamagePerSec * safeDt);
      lastDamageEvent = 'BELLY SCRAPE';
      if (health <= 0) {
        isCrashed = true;
        lastDamageEvent = 'CRASHED';
      }
    }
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
    flapsMode: currentState.flapsMode,
    flapsTransition,
    flapsDeployed: currentState.flapsMode > 0 || flapsTransition > 0.05,
    airbrakeDeployed: currentState.airbrakeDeployed,
    airbrakeTransition,
    aileronDeflection,
    elevatorDeflection,
    rudderDeflection,
    wheelBrakeActive,
    parkingBrakeActive,
    aoaLimiterEnabled: currentState.aoaLimiterEnabled,
    isStalling,
    stallWingSign,
    buffetPhase,
    health,
    crashed: isCrashed,
    lastDamageEvent,
    onGround: onGround || bellyHit,
    noseWheelContact: noseRes.inContact,
    leftWheelContact: leftRes.inContact,
    rightWheelContact: rightRes.inContact,
  };

  return {
    state: nextState,
    telemetry: computeTelemetry(nextState, params, surface),
  };
}
