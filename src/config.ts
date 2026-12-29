export const GAME_CONFIG = {
  physics: {
    fixedDt: 1 / 60,
    maxFrameDt: 0.1,
    maxSubSteps: 6,

    mass: 10_000, // kg
    wingArea: 28, // m^2
    gravity: 9.81, // m/s^2
    seaLevelDensity: 1.225, // kg/m^3
    atmosphereScaleHeight: 8_500, // m

    maxThrust: 88_000, // N
    idleThrustFraction: 0.04,
    throttleExponent: 1.8,
    throttleRate: 0.65, // per second

    // Aerodynamics (lift, drag, AoA, stall)
    zeroLiftAoaDeg: -3.0,
    liftSlope: 4.5, // per radian
    clMax: 1.45,
    clMin: -1.15,
    stallWarningAoaDeg: 14.0,
    criticalAoaDeg: 18.0,
    stallFullAoaDeg: 32.0,
    stallLiftDropFactor: 0.55,
    stallDragExtra: 0.65,

    stallWarningSpeed: 68, // m/s (~132 kt)
    stallSpeed: 58, // m/s (~113 kt)
    stallNoseDropRate: 0.42, // rad/s gentle self-recovery

    cd0: 0.062, // parasitic drag
    inducedDragK: 0.065,
    highSpeedDragStart: 255, // m/s gentle transonic drag rise
    highSpeedDragFactor: 0.0022,

    sideDragFactor: 2.4, // reduces sideways skidding
    sideLiftSlope: 0.35,

    // Arcade-leaning control authority & stability
    pitchRateMax: 1.35, // rad/s
    rollRateMax: 2.35, // rad/s
    yawRateMax: 0.68, // rad/s
    pitchResponse: 7.5, // 1/s angular velocity convergence
    rollResponse: 9.0,
    yawResponse: 6.5,
    controlRefSpeed: 95, // m/s for full authority
    minControlAuthority: 0.3,
    coordinatedTurnGain: 0.28, // yaw rate induced by bank angle
    gentleRollLevelGain: 0.14, // subtle self-level near wings-level
    gentleRollLevelMaxBankDeg: 14,
    weathervanePitchGain: 0.08, // subtle natural AoA damping

    minAirspeedForAero: 1.0,
    maxSpeed: 320, // m/s safety clamp
    minGroundClearance: 3.5, // m above flat M1 ground plane

    initialState: {
      position: { x: 0, y: 260, z: 0 },
      speed: 160, // m/s (~311 kt)
      throttle: 0.52,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 0,
    },
  },

  controls: {
    pitchDown: ['KeyW', 'ArrowUp'],
    pitchUp: ['KeyS', 'ArrowDown'],
    rollLeft: ['KeyA', 'ArrowLeft'],
    rollRight: ['KeyD', 'ArrowRight'],
    yawLeft: ['KeyQ'],
    yawRight: ['KeyE'],
    throttleUp: ['ShiftLeft', 'ShiftRight'],
    throttleDown: ['ControlLeft', 'ControlRight'],
    reset: ['KeyR'],
  },

  camera: {
    baseFov: 60,
    maxFov: 74,
    fovSpeedMin: 80,
    fovSpeedMax: 285,
    near: 0.5,
    far: 18_000,
    followDistance: 17.5,
    followHeight: 4.8,
    lookAheadDistance: 24,
    lookAheadHeight: 1.2,
    positionLerp: 9.5,
    targetLerp: 14.0,
    rollFollowFactor: 0.35, // keeps horizon intuitive while still feeling banked
    rollLerp: 6.0,
    stallShakeIntensity: 0.18,
    highSpeedShakeStart: 245,
    highSpeedShakeIntensity: 0.08,
  },

  world: {
    groundSize: 28_000,
    groundGridSpacing: 200,
    fogNear: 1_800,
    fogFar: 9_500,
    skyRadius: 12_000,
    cloudCount: 36,
    cloudAltitudeMin: 680,
    cloudAltitudeMax: 1_250,
    cloudSpread: 6_000,
    sunDirection: { x: 0.48, y: 0.52, z: -0.71 },
  },

  hud: {
    knotsPerMeterPerSec: 1.943844,
    feetPerMeter: 3.28084,
    pixelsPerPitchDegree: 4.6,
    headingPixelsPerDegree: 2.2,
  },
} as const;

export type GameConfig = typeof GAME_CONFIG;
