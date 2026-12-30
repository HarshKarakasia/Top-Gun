import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import {
  quatFromHeadingPitchRoll,
  quatLengthCheck,
  quatRotateVec3,
  vec3Length,
} from './math.test-helpers';
import {
  computeAttitude,
  computeCriticalAoaDeg,
  computeDragCoefficient,
  computeEngineThrust,
  computeLiftCoefficient,
  computeTelemetry,
  computeWaveDrag,
  createGroundJetState,
  createInitialJetState,
  getAirDensity,
  getBaseCriticalAoaDeg,
  stepFlightPhysics,
  updateStallState,
} from './flightPhysics';
import type { FlightControls, JetState } from './types';

const NEUTRAL_CONTROLS: FlightControls = {
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttleDelta: 0,
};

function runSteps(state: JetState, controls: FlightControls, seconds: number): JetState {
  const dt = GAME_CONFIG.physics.fixedDt;
  const steps = Math.round(seconds / dt);
  let current = state;
  for (let i = 0; i < steps; i++) {
    current = stepFlightPhysics(current, controls, dt).state;
  }
  return current;
}

describe('flightPhysics (complete stall, engine, drag & moments)', () => {
  it('initializes airborne, level, facing north with valid unit quaternion', () => {
    const state = createInitialJetState();
    const tel = computeTelemetry(state);

    expect(state.position.y).toBeGreaterThan(100);
    expect(tel.speed).toBeCloseTo(GAME_CONFIG.physics.initialState.speed, 3);
    expect(tel.headingDeg).toBeCloseTo(0, 3);
    expect(tel.pitchDeg).toBeCloseTo(0, 3);
    expect(tel.rollDeg).toBeCloseTo(0, 3);
    expect(tel.stallWarning).toBe(false);
    expect(tel.isStalling).toBe(false);
    expect(quatLengthCheck(state.orientation)).toBeCloseTo(1, 6);
  });

  it('derives critical AoA dynamically from the Cl table peak and adjusts for Mach and flaps', () => {
    const basePeak = getBaseCriticalAoaDeg();
    expect(basePeak).toBeCloseTo(17.5, 2);

    const lowMachClean = computeCriticalAoaDeg(0.3, false);
    const highMachClean = computeCriticalAoaDeg(1.1, false);
    const lowMachFlaps = computeCriticalAoaDeg(0.3, true);

    expect(lowMachClean).toBeCloseTo(basePeak, 2);
    expect(highMachClean).toBeLessThan(lowMachClean);
    expect(lowMachFlaps).toBeGreaterThan(lowMachClean);
  });

  it('does NOT trigger STALL or WARNING at low speed when AoA is low', () => {
    const slowLowAoa: JetState = {
      ...createInitialJetState(),
      throttle: 0,
      spool: 0,
      afterburner: 0,
      orientation: quatFromHeadingPitchRoll(0, 2, 0),
      velocity: { x: 0, y: 0, z: -42 }, // very slow (~82 kt), but AoA = 2 deg
    };

    const tel = computeTelemetry(slowLowAoa);
    expect(Math.abs(tel.aoaDeg)).toBeLessThan(5);
    expect(tel.stallWarning).toBe(false);
    expect(tel.isStalling).toBe(false);
  });

  it('warns 3 deg before critical AoA, enters STALL only past it, and recovers with hysteresis', () => {
    const crit = computeCriticalAoaDeg(0.5, false);
    const warnMargin = GAME_CONFIG.physics.stallWarningMarginDeg;
    const hyst = GAME_CONFIG.physics.stallHysteresisDeg;
    expect(warnMargin).toBeCloseTo(3.0, 2);

    const makeStateAtAoa = (aoaDeg: number, isStalling: boolean): JetState => ({
      ...createInitialJetState(),
      orientation: quatFromHeadingPitchRoll(0, aoaDeg, 0),
      velocity: { x: 0, y: 0, z: -170 },
      isStalling,
    });

    // Below warning threshold
    const clearTel = computeTelemetry(makeStateAtAoa(crit - warnMargin - 0.5, false));
    expect(clearTel.stallWarning).toBe(false);
    expect(clearTel.isStalling).toBe(false);

    // Inside warning zone (between crit - 3 and crit)
    const warnTel = computeTelemetry(makeStateAtAoa(crit - warnMargin + 0.5, false));
    expect(warnTel.stallWarning).toBe(true);
    expect(warnTel.isStalling).toBe(false);

    // Hysteresis: stays NOT stalled just below critical AoA
    expect(updateStallState(false, crit - 0.2, crit)).toBe(false);
    // Enters stall past critical AoA
    expect(updateStallState(false, crit + 0.2, crit)).toBe(true);
    // Stays stalled inside hysteresis band
    expect(updateStallState(true, crit - hyst + 0.5, crit)).toBe(true);
    // Recovers cleanly once AoA drops below critical - hysteresis
    expect(updateStallState(true, crit - hyst - 0.5, crit)).toBe(false);
  });

  it('stalls during a high-speed hard pull with the AoA limiter off and recovers when released', () => {
    let state: JetState = {
      ...createInitialJetState(),
      velocity: { x: 0, y: 0, z: -260 }, // high speed (~505 kt)
      throttle: 0.9,
      spool: 1,
      afterburner: 0.5,
      aoaLimiterEnabled: false,
    };

    let sawStall = false;
    const dt = GAME_CONFIG.physics.fixedDt;
    for (let i = 0; i < Math.round(2.0 / dt); i++) {
      state = stepFlightPhysics(state, { ...NEUTRAL_CONTROLS, pitch: 1 }, dt).state;
      if (state.isStalling) {
        sawStall = true;
        break;
      }
    }
    expect(sawStall).toBe(true);

    // Releasing pitch lets static stability + nose-drop moment recover out of stall
    const recovered = runSteps(state, NEUTRAL_CONTROLS, 2.5);
    const recoveredTel = computeTelemetry(recovered);
    expect(recoveredTel.isStalling).toBe(false);
    expect(Math.abs(recoveredTel.aoaDeg)).toBeLessThan(recoveredTel.criticalAoaDeg);
  });

  it('reduces lift smoothly and raises drag past critical AoA', () => {
    const crit = computeCriticalAoaDeg(0.45, false);
    const atPeak = computeLiftCoefficient(crit, 0.45, false);
    const postStall = computeLiftCoefficient(crit + 10, 0.45, false);

    expect(postStall.stallDepth).toBeGreaterThan(0.5);
    expect(postStall.cl).toBeLessThan(atPeak.cl);

    const cdClean = computeDragCoefficient(atPeak.cl, 0.45, 0, false, false, 0);
    const cdStalled = computeDragCoefficient(postStall.cl, 0.45, postStall.stallDepth, false, false, 0);
    expect(cdStalled).toBeGreaterThan(cdClean);
  });

  it('models engine spool-up / spool-down delay, Mach/altitude scaling, and afterburner stage', () => {
    const base = createInitialJetState();

    // Command full throttle (with AB): spool lags behind lever
    const afterBriefUp = runSteps({ ...base, throttle: 0.2, spool: 0.2, afterburner: 0 }, { ...NEUTRAL_CONTROLS, throttleDelta: 1 }, 0.4);
    expect(afterBriefUp.throttle).toBeGreaterThan(afterBriefUp.spool);

    // Wait long enough for core spool and afterburner to light
    const fullBurner = runSteps({ ...base, throttle: 1, spool: 0.95, afterburner: 0 }, NEUTRAL_CONTROLS, 1.0);
    expect(fullBurner.afterburner).toBeGreaterThan(0.8);

    // Thrust drops with altitude and rises with Mach (up to M1)
    const slDry = computeEngineThrust(1, 0, 0.5, 0);
    const hiDry = computeEngineThrust(1, 0, 0.5, 6000);
    const slFastDry = computeEngineThrust(1, 0, 0.9, 0);
    const slAb = computeEngineThrust(1, 1, 0.5, 0);

    expect(hiDry.totalThrustN).toBeLessThan(slDry.totalThrustN);
    expect(slFastDry.totalThrustN).toBeGreaterThan(slDry.totalThrustN);
    expect(slAb.afterburnerThrustN).toBeGreaterThan(0);
    expect(slAb.totalThrustN).toBeGreaterThan(slDry.totalThrustN);
  });

  it('models wave drag near Mach 1 plus airbrake, flap, and landing gear drag', () => {
    const subsonicWave = computeWaveDrag(0.6);
    const transonicWave = computeWaveDrag(1.05);
    expect(subsonicWave).toBe(0);
    expect(transonicWave).toBeGreaterThan(0.03);

    const cdBase = computeDragCoefficient(0.25, 0.5, 0, false, false, 0);
    const cdAirbrake = computeDragCoefficient(0.25, 0.5, 0, true, false, 0);
    const cdFlaps = computeDragCoefficient(0.25, 0.5, 0, false, true, 0);
    const cdGear = computeDragCoefficient(0.25, 0.5, 0, false, false, 1);

    expect(cdAirbrake).toBeGreaterThan(cdBase);
    expect(cdFlaps).toBeGreaterThan(cdBase);
    expect(cdGear).toBeGreaterThan(cdBase);
  });

  it('extends and retracts landing gear smoothly over time', () => {
    const retracted: JetState = { ...createInitialJetState(), gearDeployed: false, gearTransition: 0 };
    const deploying = runSteps({ ...retracted, gearDeployed: true }, NEUTRAL_CONTROLS, 0.8);
    const deployed = runSteps(deploying, NEUTRAL_CONTROLS, 2.0);

    expect(deploying.gearTransition).toBeGreaterThan(0);
    expect(deploying.gearTransition).toBeLessThan(1);
    expect(deployed.gearTransition).toBe(1);
  });

  it('responds via rotational moments to pitch, roll, and yaw with proper damping', () => {
    const base = createInitialJetState();

    const pitchedUp = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, pitch: 1 }, 0.35));
    expect(pitchedUp.pitchDeg).toBeGreaterThan(4);

    const pitchedDown = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, pitch: -1 }, 0.35));
    expect(pitchedDown.pitchDeg).toBeLessThan(-4);

    const rolledRight = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, roll: 1 }, 0.3));
    expect(rolledRight.rollDeg).toBeGreaterThan(8);

    const rolledLeft = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, roll: -1 }, 0.3));
    expect(rolledLeft.rollDeg).toBeLessThan(-8);

    const yawedRight = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, yaw: 1 }, 0.5));
    expect(yawedRight.headingDeg).toBeGreaterThan(2);
    expect(yawedRight.headingDeg).toBeLessThan(90);

    const yawedLeft = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, yaw: -1 }, 0.5));
    expect(yawedLeft.headingDeg).toBeGreaterThan(270);
    expect(yawedLeft.headingDeg).toBeLessThan(358);

    // Damping slows rotation after releasing roll input
    const spinning = runSteps(base, { ...NEUTRAL_CONTROLS, roll: 1 }, 0.35);
    const damped = runSteps(spinning, NEUTRAL_CONTROLS, 0.6);
    expect(Math.abs(damped.angularVelocity.z)).toBeLessThan(Math.abs(spinning.angularVelocity.z));
  });

  it('keeps speed bounded and quaternion stable over extended maneuvering', () => {
    const base = createInitialJetState();
    const fast = runSteps({ ...base, throttle: 1, spool: 1, afterburner: 1 }, NEUTRAL_CONTROLS, 20);
    expect(vec3Length(fast.velocity)).toBeLessThanOrEqual(GAME_CONFIG.physics.maxSpeed);
    expect(getAirDensity(5000)).toBeLessThan(getAirDensity(0));

    const acrobatic = runSteps(base, { pitch: 0.4, roll: 0.3, yaw: 0.1, throttleDelta: 0 }, 8);
    expect(quatLengthCheck(acrobatic.orientation)).toBeCloseTo(1, 5);
    const att = computeAttitude(acrobatic.orientation);
    expect(att.headingDeg).toBeGreaterThanOrEqual(0);
    expect(att.headingDeg).toBeLessThan(360);
  });

  it('does not mutate the previous JetState object', () => {
    const state = createInitialJetState();
    const snapshot = structuredClone(state);
    stepFlightPhysics(state, { pitch: 1, roll: -1, yaw: 1, throttleDelta: 1 }, GAME_CONFIG.physics.fixedDt);
    expect(state).toEqual(snapshot);
  });

  it('settles and rests level on all three wheels with spring-damper suspension', () => {
    // Drop gently from slightly above resting wheel height
    let state: JetState = {
      ...createGroundJetState(0),
      position: { x: 0, y: 2.35, z: 0 },
      velocity: { x: 0, y: -1.0, z: 0 },
      onGround: false,
      noseWheelContact: false,
      leftWheelContact: false,
      rightWheelContact: false,
    };

    state = runSteps(state, NEUTRAL_CONTROLS, 3.0);
    const tel = computeTelemetry(state);

    expect(state.onGround).toBe(true);
    expect(state.noseWheelContact).toBe(true);
    expect(state.leftWheelContact).toBe(true);
    expect(state.rightWheelContact).toBe(true);
    expect(Math.abs(tel.pitchDeg)).toBeLessThan(1.5);
    expect(Math.abs(tel.rollDeg)).toBeLessThan(1.5);
    expect(Math.abs(tel.verticalSpeed)).toBeLessThan(0.25);
    expect(state.crashed).toBe(false);
  });

  it('stops a rolling jet using wheel brakes (B) and parking brake (P)', () => {
    const rolling: JetState = {
      ...createGroundJetState(0),
      velocity: { x: 0, y: 0, z: -28 }, // ~54 kt ground roll
      throttle: 0,
      spool: 0,
    };

    // Hold wheel brake (B)
    const afterWheelBrake = runSteps(rolling, { ...NEUTRAL_CONTROLS, wheelBrake: true }, 8.0);
    expect(vec3Length(afterWheelBrake.velocity)).toBeLessThan(0.5);

    // Parking brake (P)
    const parkedRolling: JetState = { ...rolling, parkingBrakeActive: true };
    const afterParkBrake = runSteps(parkedRolling, NEUTRAL_CONTROLS, 8.0);
    expect(vec3Length(afterParkBrake.velocity)).toBeLessThan(0.5);
  });

  it('completes a full 360-degree loop from a sensible entry speed without gimbal lock', () => {
    let state: JetState = {
      ...createInitialJetState(),
      position: { x: 0, y: 1200, z: 0 },
      velocity: { x: 0, y: 0, z: -260 }, // ~505 kt entry speed
      throttle: 1.0,
      spool: 1.0,
      afterburner: 1.0,
      aoaLimiterEnabled: true, // +9g/-3g FBW keeps AoA near optimum through the loop
    };

    const dt = GAME_CONFIG.physics.fixedDt;
    let totalPitchRad = 0;
    let sawInverted = false;
    let maxAlt = state.position.y;

    for (let i = 0; i < Math.round(18.0 / dt); i++) {
      state = stepFlightPhysics(state, { ...NEUTRAL_CONTROLS, pitch: 0.85 }, dt).state;
      const up = quatRotateVec3(state.orientation, { x: 0, y: 1, z: 0 });
      if (up.y < -0.5) sawInverted = true;
      if (state.position.y > maxAlt) maxAlt = state.position.y;

      totalPitchRad += state.angularVelocity.x * dt;
      if (totalPitchRad >= Math.PI * 2) break;
    }

    expect(sawInverted).toBe(true);
    expect(maxAlt).toBeGreaterThan(1500);
    expect(totalPitchRad).toBeGreaterThanOrEqual(Math.PI * 2);
  });

  it('damages or crashes the jet on an excessively hard landing', () => {
    const hardDrop: JetState = {
      ...createGroundJetState(0),
      position: { x: 0, y: 2.35, z: 0 },
      velocity: { x: 0, y: -14.0, z: -40 },
      onGround: false,
      noseWheelContact: false,
      leftWheelContact: false,
      rightWheelContact: false,
    };

    const after = runSteps(hardDrop, NEUTRAL_CONTROLS, 0.3);
    expect(after.crashed).toBe(true);
    expect(after.health).toBe(0);
  });
});
