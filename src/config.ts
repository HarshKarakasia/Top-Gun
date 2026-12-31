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

    // 3-position flaps: up (0), takeoff (0.5), landing (1.0)
    flapTakeoffPosition: 0.5,
    flapLandingPosition: 1.0,
    flapTransitionRate: 0.65, // full travel ~1.5 s
    flapCriticalAoaBonusDeg: 2.8, // slats/flaps increase critical AoA at full extension
    flapClBonus: 0.34, // lift bonus at full extension

    // Rebalanced post-stall moments so full loops and hard pulls stay controllable
    stallControlLoss: 0.38, // weakened authority (was 0.58, which trapped loops)
    stallDragExtra: 0.48,
    stallNoseDropMoment: 48_000, // N*m gentle self-recovery pitch down
    stallWingDropMoment: 18_000, // N*m slight asymmetric wing drop in stall
    stallBuffetPitchMoment: 26_000, // N*m buffet oscillation
    stallBuffetRollMoment: 14_000, // N*m buffet oscillation

    // Drag model (driven by actual animated positions 0..1)
    cd0: 0.056, // clean parasitic drag
    inducedDragK: 0.068,
    waveDragMachStart: 0.82,
    waveDragPeakMach: 1.06,
    waveDragPeak: 0.052, // smooth drag rise near Mach 1
    waveDragSupersonicFloor: 0.024,
    airbrakeCd: 0.095,
    airbrakeTransitionRate: 1.8, // ~0.55 s deploy/retract
    flapCd: 0.046,
    gearCd: 0.055,
    gearTransitionRate: 0.55, // ~1.8 s to extend/retract

    // Side force / keel stability
    sideDragFactor: 2.4,
    sideLiftSlope: 0.38,

    // Rotational moments (control, static stability, damping)
    refDynamicPressure: 14_000, // Pa (~150 m/s sea level)
    minMomentQFactor: 0.22,
    maxMomentQFactor: 1.65,
    maxAngularRate: 3.4, // rad/s safety clamp

    pitchControlMoment: 310_000, // N*m at q=ref (crisp loops & pull-ups)
    pitchStabilityMoment: 112_000, // N*m per rad AoA (Cm_alpha)
    pitchDampingMoment: 120_000, // N*m per rad/s (Cmq)
    pitchTrimAoaDeg: 1.5,

    rollControlMoment: 128_000, // N*m at q=ref
    rollDihedralMoment: 18_000, // N*m per rad sideslip (Cl_beta)
    rollDampingMoment: 62_000, // N*m per rad/s (Clp)
    gentleRollLevelMoment: 9_500, // N*m per rad near wings-level
    gentleRollLevelMaxBankDeg: 12,

    yawControlMoment: 115_000, // N*m at q=ref
    yawStabilityMoment: 175_000, // N*m per rad sideslip (Cn_beta)
    yawDampingMoment: 145_000, // N*m per rad/s (Cnr)
    coordinatedTurnYawMoment: 38_000, // N*m at 90 deg bank

    // Fly-by-wire limiter (+9 g / -3 g + AoA protection, toggled with L)
    aoaLimiterMarginDeg: 2.2,
    fbwMaxPositiveG: 9.0,
    fbwMaxNegativeG: -3.0,
    fbwGLimitBandG: 1.5, // soft fade band approaching G limit

    // Control surface animation response (rad/s visual deflection rate)
    surfaceResponseRate: 12.0,

    // Ground handling: 3 spring-damper wheels (nose + left main + right main)
    gearMinContactFraction: 0.65, // wheels must be mostly down to bear load
    wheelContacts: {
      // Local offsets to bottom of uncompressed tyre
      nose: { x: 0, y: -2.02, z: -3.15 },
      leftMain: { x: -1.45, y: -2.12, z: 1.35 },
      rightMain: { x: 1.45, y: -2.12, z: 1.35 },
      restLength: 0.48, // m max suspension travel
      springK: 210_000, // N/m per wheel (~0.16 m static sag under 98.1 kN)
      damperC: 36_000, // N*s/m
      rollingResistanceMu: 0.022,
      lateralGripMu: 0.85,
      lateralGripStiffness: 18_000, // N per (m/s) lateral slip scaled by load
      brakeMaxMu: 0.95, // high-energy carbon main wheel brakes
      antiSkidEfficiency: 0.92, // pulses gently near peak grip
      antiSkidSlipSpeed: 2.5, // m/s threshold where anti-skid modulates
      noseSteerMaxAngleRad: 0.48, // ~27 deg at taxi speed
      noseSteerFadeSpeed: 48, // m/s where nose-wheel steering tapers low
      noseSteerMinFactor: 0.08,
      groundAileronLiftMoment: 28_000, // real differential wing force on roll input
    },

    // Landing damage / crash thresholds
    landingDamage: {
      safeSinkSpeed: 4.5, // m/s vertical speed (hard but survivable)
      crashSinkSpeed: 10.5, // m/s vertical speed (catastrophic crash)
      maxSafePitchDeg: 18, // deg nose pitch at touchdown
      maxSafeRollDeg: 16, // deg bank angle at touchdown
      bellyScrapeDamagePerSec: 65, // HP/s scraping without gear down
      maxHealth: 100,
    },

    minAirspeedForAero: 1.0,
    maxSpeed: 420, // m/s (~Mach 1.24 sea level)
    minGroundClearance: 1.15, // belly height above ground plane

    initialState: {
      position: { x: 0, y: 260, z: 0 },
      speed: 165, // m/s (~321 kt)
      throttle: 0.56,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 0,
      gearDeployed: false,
      flapsMode: 0 as 0 | 1 | 2, // 0=up, 1=takeoff, 2=landing
      airbrakeDeployed: false,
      aoaLimiterEnabled: true, // +9g/-3g FBW limiter ON by default, L toggles off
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
    wheelBrake: ['KeyB'], // hold B for main wheel anti-skid brakes
    toggleParkingBrake: ['KeyP'], // toggle parking brake
    toggleGear: ['KeyG'],
    cycleFlaps: ['KeyF'], // up -> takeoff -> landing -> up
    toggleAirbrake: ['KeyX'], // moved from B to resolve brake conflict
    toggleFbwLimiter: ['KeyL'], // toggle +9g/-3g + AoA FBW limiter
    toggleCamera: ['KeyC'], // toggle cockpit / chase camera
    toggleDebug: ['F3'],
    debugSurfaceTest: ['KeyT'], // cycle surface deflection test pattern
    reset: ['KeyR'],
    // Numpad physical codes (work with Num Lock ON or OFF)
    camOrbitLeft: ['Numpad4'],
    camOrbitRight: ['Numpad6'],
    camOrbitUp: ['Numpad8'],
    camOrbitDown: ['Numpad2'],
    camZoomIn: ['NumpadAdd'],
    camZoomOut: ['NumpadSubtract'],
    camPresetLeft: ['Numpad1'],
    camPresetRight: ['Numpad3'],
    camPresetFront: ['Numpad7'],
    camPresetTop: ['Numpad9'],
    camReset: ['Numpad5'],
  },

  camera: {
    baseFov: 60,
    maxFov: 76,
    cockpitFov: 72,
    fovSpeedMin: 80,
    fovSpeedMax: 340,
    near: 0.25,
    far: 18_000,
    followDistance: 17.5,
    minZoomDistance: 9.0,
    maxZoomDistance: 46.0,
    zoomRate: 22.0,
    orbitRateRad: 1.65, // rad/s
    mouseOrbitSensitivity: 0.0055,
    minElevationRad: -0.35,
    maxElevationRad: 1.48,
    followHeight: 4.8,
    lookAheadDistance: 24,
    lookAheadHeight: 1.2,
    positionLerp: 10.5,
    targetLerp: 15.0,
    rollFollowFactor: 0.9, // smooth chase orientation across full vertical loops
    rollLerp: 8.5,
    stallShakeIntensity: 0.22,
    highSpeedShakeStart: 270,
    highSpeedShakeIntensity: 0.08,
    cockpitEyeOffset: { x: 0, y: 1.02, z: -1.72 },
    cockpitLookAhead: 40,
  },

  world: {
    groundSize: 28_000,
    groundGridSpacing: 200,
    fogNear: 2_600,
    fogFar: 13_500,
    skyRadius: 16_000,
    cloudCount: 36,
    cloudAltitudeMin: 980,
    cloudAltitudeMax: 1_650,
    cloudSpread: 8_000,
    sunDirection: { x: 0.48, y: 0.52, z: -0.71 },
    // Milestone 2: Procedural chunked open world
    chunkSize: 1_200, // m per terrain tile
    viewRadiusChunks: 7, // ~8.4 km draw distance
    lod0RadiusChunks: 2, // high detail near jet
    lod1RadiusChunks: 4, // medium detail mid-range
    waterLevel: 0, // sea level Y
    seed: 1337,
    runwayHalfWidth: 42,
    runwayLength: 2_200,
    runwayBlendMargin: 280,
    runwayElevation: 12, // safely above sea level
    floatingOriginThreshold: 4_096, // m before shifting render origin
  },

  hud: {
    knotsPerMeterPerSec: 1.943844,
    feetPerMeter: 3.28084,
    pixelsPerPitchDegree: 4.6,
    headingPixelsPerDegree: 2.2,
  },
} as const;

export type GameConfig = typeof GAME_CONFIG;
