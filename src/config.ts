export const GAME_CONFIG = {
  projectName: 'TOP GUN',

  physics: {
    fixedDt: 1 / 60,
    maxFrameDt: 0.1,
    maxSubSteps: 6,

    mass: 10_000, // kg
    wingArea: 28, // m^2
    gravity: 9.81, // m/s^2

    // Standard atmosphere (troposphere + simple stratosphere clamp)
    seaLevelDensity: 1.225, // kg/m^3
    seaLevelTempK: 288.15, // K
    tempLapseRate: 0.0065, // K/m
    minTempK: 216.65, // K (~11 km tropopause)
    gasConstantAir: 287.05, // J/(kg*K)
    gammaAir: 1.4,
    atmosphereScaleHeight: 8_500, // m

    // Principal moments of inertia (kg*m^2)
    inertiaPitch: 52_000, // Ixx
    inertiaYaw: 68_000, // Iyy
    inertiaRoll: 18_000, // Izz

    // Engine model: dry core + separate afterburner stage + spool lag
    maxDryThrust: 62_000, // N (sea level static)
    maxAfterburnerThrust: 44_000, // N (separate AB stage)
    idleThrustFraction: 0.05,
    afterburnerThreshold: 0.82, // throttle above this lights afterburner
    throttleRate: 0.65, // per second
    spoolUpRate: 0.95, // 1/s spool convergence when increasing
    spoolDownRate: 0.65, // 1/s spool convergence when decreasing
    afterburnerRate: 3.2, // 1/s AB ramp
    abMinSpool: 0.82, // minimum core spool before AB lights
    thrustAltitudeExponent: 0.7,
    dryMachGain: 0.14, // gentle ram recovery up to Mach 1
    dryMachDropAbove1: 0.12,
    abMachGain: 0.35,
    abMachDropAbove1: 0.18,

    // Lift coefficient table: [aoaDeg, cl]
    // Critical AoA is derived dynamically from the peak Cl entry.
    clTable: [
      [-90, -0.42],
      [-38, -0.58],
      [-26, -0.78],
      [-18, -1.08],
      [-14, -1.02],
      [-8, -0.50],
      [-3, 0.00],
      [0, 0.24],
      [5, 0.64],
      [10, 1.04],
      [14, 1.32],
      [17.5, 1.48], // Peak Cl -> base critical AoA
      [21, 1.30],
      [26, 0.98],
      [35, 0.70],
      [50, 0.50],
      [90, 0.35],
    ] as ReadonlyArray<readonly [number, number]>,

    // Stall model (AoA-only; derived from Cl table peak + Mach + flaps)
    stallWarningMarginDeg: 3.0, // warn 3 deg before critical AoA
    stallHysteresisDeg: 2.5, // recover when AoA drops 2.5 deg below critical AoA
    stallFullDepthDeg: 14.0, // degrees past critical AoA for full post-stall effects
    stallMachStart: 0.55,
    stallMachEnd: 1.3,
    stallMachAoaDropDeg: 3.5, // critical AoA reduction at high Mach
    flapCriticalAoaBonusDeg: 2.8, // slats/flaps increase critical AoA
    flapClBonus: 0.32, // lift bonus while flaps deployed
    stallControlLoss: 0.58, // control authority reduction at full stall
    stallDragExtra: 0.52,
    stallNoseDropMoment: 95_000, // N*m gentle self-recovery pitch down
    stallWingDropMoment: 22_000, // N*m slight asymmetric wing drop in stall
    stallBuffetPitchMoment: 34_000, // N*m buffet oscillation
    stallBuffetRollMoment: 18_000, // N*m buffet oscillation

    // Drag model
    cd0: 0.056, // clean parasitic drag
    inducedDragK: 0.068,
    waveDragMachStart: 0.82,
    waveDragPeakMach: 1.06,
    waveDragPeak: 0.052, // smooth drag rise near Mach 1
    waveDragSupersonicFloor: 0.024,
    airbrakeCd: 0.095,
    flapCd: 0.042,
    gearCd: 0.055,
    gearTransitionRate: 0.55, // ~1.8 s to extend/retract

    // Side force / keel stability
    sideDragFactor: 2.4,
    sideLiftSlope: 0.38,

    // Rotational moments (control, static stability, damping)
    refDynamicPressure: 14_000, // Pa (~150 m/s sea level)
    minMomentQFactor: 0.22,
    maxMomentQFactor: 1.65,
    maxAngularRate: 3.2, // rad/s safety clamp

    pitchControlMoment: 225_000, // N*m at q=ref
    pitchStabilityMoment: 140_000, // N*m per rad AoA (Cm_alpha)
    pitchDampingMoment: 165_000, // N*m per rad/s (Cmq)
    pitchTrimAoaDeg: 1.5,

    rollControlMoment: 120_000, // N*m at q=ref
    rollDihedralMoment: 18_000, // N*m per rad sideslip (Cl_beta)
    rollDampingMoment: 62_000, // N*m per rad/s (Clp)
    gentleRollLevelMoment: 9_500, // N*m per rad near wings-level
    gentleRollLevelMaxBankDeg: 12,

    yawControlMoment: 115_000, // N*m at q=ref
    yawStabilityMoment: 175_000, // N*m per rad sideslip (Cn_beta)
    yawDampingMoment: 145_000, // N*m per rad/s (Cnr)
    coordinatedTurnYawMoment: 38_000, // N*m at 90 deg bank

    // AoA limiter (can be toggled with L)
    aoaLimiterMarginDeg: 2.2, // begins limiting pitch-up before critical AoA

    minAirspeedForAero: 1.0,
    maxSpeed: 420, // m/s (~Mach 1.24 sea level)
    minGroundClearance: 3.5, // m above flat M1 ground plane

    initialState: {
      position: { x: 0, y: 260, z: 0 },
      speed: 165, // m/s (~321 kt)
      throttle: 0.56,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 0,
      gearDeployed: false,
      flapsDeployed: false,
      airbrakeDeployed: false,
      aoaLimiterEnabled: false,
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
    toggleGear: ['KeyG'],
    toggleFlaps: ['KeyF'],
    toggleAirbrake: ['KeyB'],
    toggleAoaLimiter: ['KeyL'],
    toggleDebug: ['F3'],
    reset: ['KeyR'],
  },

  camera: {
    baseFov: 60,
    maxFov: 76,
    fovSpeedMin: 80,
    fovSpeedMax: 340,
    near: 0.5,
    far: 18_000,
    followDistance: 17.5,
    followHeight: 4.8,
    lookAheadDistance: 24,
    lookAheadHeight: 1.2,
    positionLerp: 9.5,
    targetLerp: 14.0,
    rollFollowFactor: 0.35,
    rollLerp: 6.0,
    stallShakeIntensity: 0.22,
    highSpeedShakeStart: 270,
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
