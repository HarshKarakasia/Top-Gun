import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import {
  DEG_TO_RAD,
  quatFromHeadingPitchRoll,
  quatLengthCheck,
  quatRotateVec3,
  vec3Length,
} from './math.test-helpers';
import {
  computeAttitude,
  computeLiftAndStall,
  computeTelemetry,
  computeThrustN,
  createInitialJetState,
  getAirDensity,
  stepFlightPhysics,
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

describe('flightPhysics', () => {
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

  it('produces thrust that accelerates the jet at full throttle and drag that decelerates at idle', () => {
    const base = createInitialJetState();
    const highThrottle: JetState = { ...base, throttle: 1 };
    const idleThrottle: JetState = { ...base, throttle: 0 };

    const afterAccel = runSteps(highThrottle, NEUTRAL_CONTROLS, 2.5);
    const afterDecel = runSteps(idleThrottle, NEUTRAL_CONTROLS, 2.5);

    expect(vec3Length(afterAccel.velocity)).toBeGreaterThan(vec3Length(base.velocity) + 5);
    expect(vec3Length(afterDecel.velocity)).toBeLessThan(vec3Length(base.velocity) - 5);
    expect(computeThrustN(1)).toBeCloseTo(GAME_CONFIG.physics.maxThrust, 1);
    expect(computeThrustN(0)).toBeLessThan(computeThrustN(0.5));
  });

  it('reaches a bounded terminal velocity under full throttle (drag balances thrust)', () => {
    let state: JetState = { ...createInitialJetState(), throttle: 1 };
    state = runSteps(state, { ...NEUTRAL_CONTROLS }, 30);
    const tel = computeTelemetry(state);

    expect(tel.speed).toBeGreaterThan(220);
    expect(tel.speed).toBeLessThanOrEqual(GAME_CONFIG.physics.maxSpeed);
    expect(Number.isFinite(tel.speed)).toBe(true);
  });

  it('generates higher lift at higher speed and lower air density at higher altitude', () => {
    const slow: JetState = {
      ...createInitialJetState(),
      velocity: { x: 0, y: 0, z: -90 },
    };
    const fast: JetState = {
      ...createInitialJetState(),
      velocity: { x: 0, y: 0, z: -180 },
    };

    const slowTel = computeTelemetry(slow);
    const fastTel = computeTelemetry(fast);

    expect(fastTel.liftN).toBeGreaterThan(slowTel.liftN * 3.5);
    expect(getAirDensity(5000)).toBeLessThan(getAirDensity(0));
  });

  it('computes positive AoA when nose is above velocity and drops lift after critical stall AoA', () => {
    const pitchedUp: JetState = {
      ...createInitialJetState(),
      orientation: quatFromHeadingPitchRoll(0, 12, 0),
      velocity: { x: 0, y: 0, z: -120 },
    };
    const tel = computeTelemetry(pitchedUp);
    expect(tel.aoaDeg).toBeCloseTo(12, 1);

    const preStall = computeLiftAndStall(16 * DEG_TO_RAD);
    const deepStall = computeLiftAndStall(30 * DEG_TO_RAD);
    expect(preStall.stallFactor).toBe(0);
    expect(deepStall.stallFactor).toBeGreaterThan(0.5);
    expect(deepStall.cl).toBeLessThan(preStall.cl);
  });

  it('triggers stall warning and stalling at low airspeed and gently drops nose to recover', () => {
    const slow: JetState = {
      ...createInitialJetState(),
      throttle: 0,
      orientation: quatFromHeadingPitchRoll(0, 5, 0),
      velocity: { x: 0, y: 0, z: -50 },
    };

    const tel = computeTelemetry(slow);
    expect(tel.stallWarning).toBe(true);
    expect(tel.isStalling).toBe(true);

    // Hold no input with idle throttle: nose should pitch downward gently (recovering speed)
    const after = runSteps(slow, NEUTRAL_CONTROLS, 1.5);
    const afterTel = computeTelemetry(after);
    expect(afterTel.pitchDeg).toBeLessThan(tel.pitchDeg);
  });

  it('applies gravity downward when airspeed is near zero', () => {
    const hovering: JetState = {
      ...createInitialJetState(),
      throttle: 0,
      velocity: { x: 0, y: 0, z: 0 },
    };
    const after = stepFlightPhysics(hovering, NEUTRAL_CONTROLS, GAME_CONFIG.physics.fixedDt);
    expect(after.state.velocity.y).toBeLessThan(0);
  });

  it('responds accurately to pitch, roll, and yaw controls (right-hand aviation conventions)', () => {
    const base = createInitialJetState();

    // Pitch up (S => pitch: +1)
    const pitchedUp = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, pitch: 1 }, 0.35));
    expect(pitchedUp.pitchDeg).toBeGreaterThan(5);

    // Pitch down (W => pitch: -1)
    const pitchedDown = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, pitch: -1 }, 0.35));
    expect(pitchedDown.pitchDeg).toBeLessThan(-5);

    // Roll right (D => roll: +1 => positive rollDeg, right wing down)
    const rolledRight = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, roll: 1 }, 0.3));
    expect(rolledRight.rollDeg).toBeGreaterThan(10);

    // Roll left (A => roll: -1 => negative rollDeg, left wing down)
    const rolledLeft = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, roll: -1 }, 0.3));
    expect(rolledLeft.rollDeg).toBeLessThan(-10);

    // Yaw right (E => yaw: +1 => heading increases toward East 90°)
    const yawedRight = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, yaw: 1 }, 0.5));
    expect(yawedRight.headingDeg).toBeGreaterThan(3);
    expect(yawedRight.headingDeg).toBeLessThan(90);

    // Yaw left (Q => yaw: -1 => heading wraps toward West 270°)
    const yawedLeft = computeTelemetry(runSteps(base, { ...NEUTRAL_CONTROLS, yaw: -1 }, 0.5));
    expect(yawedLeft.headingDeg).toBeGreaterThan(270);
    expect(yawedLeft.headingDeg).toBeLessThan(357);
  });

  it('turns right smoothly when banked right (coordinated turn assist)', () => {
    const bankedRight: JetState = {
      ...createInitialJetState(),
      orientation: quatFromHeadingPitchRoll(0, 0, 35),
      velocity: quatRotateVec3(quatFromHeadingPitchRoll(0, 0, 35), { x: 0, y: 0, z: -155 }),
    };

    const after = runSteps(bankedRight, NEUTRAL_CONTROLS, 1.0);
    const tel = computeTelemetry(after);
    expect(tel.headingDeg).toBeGreaterThan(2);
    expect(tel.headingDeg).toBeLessThan(90);
  });

  it('clamps throttle between 0 and 1 and handles long flight without NaN or drift', () => {
    const base = createInitialJetState();
    const fullUp = runSteps(base, { ...NEUTRAL_CONTROLS, throttleDelta: 1 }, 5);
    const fullDown = runSteps(base, { ...NEUTRAL_CONTROLS, throttleDelta: -1 }, 5);
    expect(fullUp.throttle).toBe(1);
    expect(fullDown.throttle).toBe(0);

    // Verify quaternion stability after 10 seconds of looping and rolling
    const acrobatic = runSteps(base, { pitch: 0.45, roll: 0.35, yaw: 0.1, throttleDelta: 0 }, 10);
    expect(quatLengthCheck(acrobatic.orientation)).toBeCloseTo(1, 5);
    expect(Number.isFinite(acrobatic.position.x)).toBe(true);
    expect(Number.isFinite(acrobatic.position.y)).toBe(true);
    expect(Number.isFinite(acrobatic.position.z)).toBe(true);

    const att = computeAttitude(acrobatic.orientation);
    expect(att.headingDeg).toBeGreaterThanOrEqual(0);
    expect(att.headingDeg).toBeLessThan(360);
  });

  it('keeps the jet above the Milestone 1 flat ground safety floor', () => {
    const diving: JetState = {
      ...createInitialJetState(),
      position: { x: 0, y: 12, z: 0 },
      orientation: quatFromHeadingPitchRoll(0, -45, 0),
      velocity: { x: 0, y: -90, z: -90 },
    };

    const after = runSteps(diving, NEUTRAL_CONTROLS, 0.5);
    expect(after.position.y).toBeGreaterThanOrEqual(GAME_CONFIG.physics.minGroundClearance);
    expect(after.velocity.y).toBeGreaterThanOrEqual(0);
    expect(after.onGround).toBe(true);
  });

  it('does not mutate the previous JetState object', () => {
    const state = createInitialJetState();
    const snapshot = structuredClone(state);
    stepFlightPhysics(state, { pitch: 1, roll: -1, yaw: 1, throttleDelta: 1 }, GAME_CONFIG.physics.fixedDt);
    expect(state).toEqual(snapshot);
  });
});
