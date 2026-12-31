import * as THREE from 'three';
import { ChaseCamera } from './camera/chaseCamera';
import { GAME_CONFIG } from './config';
import { FlightHud } from './hud/hud';
import { InputManager } from './input/inputManager';
import {
  computeTelemetry,
  createInitialJetState,
  stepFlightPhysics,
} from './physics/flightPhysics';
import type { FlightTelemetry, JetState } from './physics/types';
import { createEnvironment, type Environment } from './world/environment';
import { createPlaceholderJet, type JetVisual } from './world/jetModel';
import { TerrainManager } from './world/terrainManager';

const SURFACE_TEST_MODES = [
  'OFF',
  'FLAPS DOWN',
  'AIRBRAKE OPEN',
  'ELEVATOR UP (PULL)',
  'ROLL RIGHT (R-UP/L-DN)',
  'YAW RIGHT (RUDDER-R)',
  'GEAR DOWN',
] as const;

export class FlightGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly chaseCamera: ChaseCamera;
  private readonly input: InputManager;
  private readonly jetVisual: JetVisual;
  private readonly environment: Environment;
  private readonly terrain: TerrainManager;
  private readonly hud: FlightHud;

  private prevState: JetState;
  private jetState: JetState;
  private telemetry: FlightTelemetry;
  private readonly originOffset = { x: 0, y: 0, z: 0 };

  private surfaceTestIndex = 0;
  private fpsFrames = 0;
  private fpsElapsed = 0;
  private currentFps = 60;

  private rafId: number | null = null;
  private lastTimestampMs = 0;
  private accumulator = 0;
  private elapsedSec = 0;
  private disposed = false;

  private readonly tmpPrevQuat = new THREE.Quaternion();
  private readonly tmpCurrQuat = new THREE.Quaternion();
  private readonly tmpInterpQuat = new THREE.Quaternion();

  private readonly onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.chaseCamera.resize(width, height);
  };

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.chaseCamera = new ChaseCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.input = new InputManager(canvas);
    this.environment = createEnvironment(this.scene);
    this.terrain = new TerrainManager(this.scene);

    this.jetVisual = createPlaceholderJet();
    this.scene.add(this.jetVisual.group);

    this.hud = new FlightHud(hudRoot);

    this.jetState = createInitialJetState();
    this.prevState = structuredClone(this.jetState);
    this.telemetry = computeTelemetry(this.jetState, GAME_CONFIG.physics, this.terrain.sampler);
    this.syncVisuals(0, 1);
    this.chaseCamera.reset(this.jetState);

    window.addEventListener('resize', this.onResize);
  }

  start(): void {
    if (this.rafId !== null || this.disposed) return;
    this.lastTimestampMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  resetFlight(): void {
    this.jetState = createInitialJetState();
    this.prevState = structuredClone(this.jetState);
    this.originOffset.x = 0;
    this.originOffset.y = 0;
    this.originOffset.z = 0;
    this.telemetry = computeTelemetry(this.jetState, GAME_CONFIG.physics, this.terrain.sampler);
    this.accumulator = 0;
    this.syncVisuals(0, 1);
    this.chaseCamera.reset(this.jetState);
    this.hud.showToast('RESPAWNED');
  }

  private updateFloatingOrigin(): void {
    const threshold = GAME_CONFIG.world.floatingOriginThreshold;
    const chunkSize = GAME_CONFIG.world.chunkSize;
    const dx = this.jetState.position.x - this.originOffset.x;
    const dz = this.jetState.position.z - this.originOffset.z;
    if (Math.abs(dx) > threshold || Math.abs(dz) > threshold) {
      this.originOffset.x = Math.round(this.jetState.position.x / chunkSize) * chunkSize;
      this.originOffset.z = Math.round(this.jetState.position.z / chunkSize) * chunkSize;
    }
  }

  private readonly loop = (timestampMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (timestampMs - this.lastTimestampMs) / 1000;
    this.lastTimestampMs = timestampMs;
    const frameDt = Math.min(Math.max(rawDt, 0), GAME_CONFIG.physics.maxFrameDt);
    this.elapsedSec += frameDt;

    // Rolling FPS counter (updated every 0.35s)
    this.fpsFrames++;
    this.fpsElapsed += rawDt;
    if (this.fpsElapsed >= 0.35) {
      this.currentFps = this.fpsFrames / this.fpsElapsed;
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }

    const actions = this.input.consumeActions();
    if (actions.reset) {
      this.resetFlight();
    }
    if (actions.toggleGear) {
      const next = !this.jetState.gearDeployed;
      this.jetState = { ...this.jetState, gearDeployed: next };
      this.hud.showToast(next ? 'GEAR DOWN' : 'GEAR UP');
    }
    if (actions.cycleFlaps) {
      const nextMode = ((this.jetState.flapsMode + 1) % 3) as 0 | 1 | 2;
      this.jetState = { ...this.jetState, flapsMode: nextMode, flapsDeployed: nextMode > 0 };
      const names = ['FLAPS UP', 'FLAPS TAKEOFF', 'FLAPS LANDING'];
      this.hud.showToast(names[nextMode] ?? 'FLAPS UP');
    }
    if (actions.toggleAirbrake) {
      const next = !this.jetState.airbrakeDeployed;
      this.jetState = { ...this.jetState, airbrakeDeployed: next };
      this.hud.showToast(next ? 'AIRBRAKE ON' : 'AIRBRAKE OFF');
    }
    if (actions.toggleParkingBrake) {
      const next = !this.jetState.parkingBrakeActive;
      this.jetState = { ...this.jetState, parkingBrakeActive: next };
      this.hud.showToast(next ? 'PARKING BRAKE ON' : 'PARKING BRAKE OFF');
    }
    if (actions.toggleFbwLimiter) {
      const next = !this.jetState.aoaLimiterEnabled;
      this.jetState = { ...this.jetState, aoaLimiterEnabled: next };
      this.hud.showToast(next ? 'FBW LIMITER ON (+9/-3G)' : 'FBW LIMITER OFF');
    }
    if (actions.toggleCamera) {
      const mode = this.chaseCamera.toggleMode();
      this.hud.showToast(mode === 'cockpit' ? 'COCKPIT VIEW' : 'CHASE VIEW');
    }
    if (actions.toggleDebug) {
      this.hud.toggleDebug();
    }
    if (actions.debugSurfaceTest) {
      this.surfaceTestIndex = (this.surfaceTestIndex + 1) % SURFACE_TEST_MODES.length;
      this.hud.showToast(`SURFACE TEST: ${SURFACE_TEST_MODES[this.surfaceTestIndex]}`);
    }

    const controls = this.input.readControls();
    const fixedDt = GAME_CONFIG.physics.fixedDt;
    this.accumulator += frameDt;

    let steps = 0;
    while (this.accumulator >= fixedDt && steps < GAME_CONFIG.physics.maxSubSteps) {
      this.prevState = this.jetState;
      const result = stepFlightPhysics(
        this.jetState,
        controls,
        fixedDt,
        GAME_CONFIG.physics,
        this.terrain.sampler,
      );
      this.jetState = result.state;

      // Water collision check -> crash & respawn prompt
      if (
        !this.jetState.crashed &&
        this.jetState.position.y <= GAME_CONFIG.world.waterLevel + 1.5
      ) {
        this.jetState = {
          ...this.jetState,
          crashed: true,
          health: 0,
          velocity: { x: 0, y: 0, z: 0 },
          throttle: 0,
          spool: 0,
          afterburner: 0,
          lastDamageEvent: 'WATER IMPACT',
        };
        this.hud.showToast('WATER IMPACT — PRESS R');
      }

      this.telemetry = result.telemetry;
      this.accumulator -= fixedDt;
      steps++;
    }

    if (steps === GAME_CONFIG.physics.maxSubSteps) {
      this.accumulator = 0;
    }

    this.updateFloatingOrigin();

    // Smooth interpolation alpha between previous & current physics tick!
    const alpha = Math.min(1, Math.max(0, this.accumulator / fixedDt));
    this.syncVisuals(frameDt, alpha);
    this.renderer.render(this.scene, this.chaseCamera.camera);
  };

  private syncVisuals(dt: number, alpha: number): void {
    const p0 = this.prevState.position;
    const p1 = this.jetState.position;
    const ix = p0.x + (p1.x - p0.x) * alpha - this.originOffset.x;
    const iy = p0.y + (p1.y - p0.y) * alpha - this.originOffset.y;
    const iz = p0.z + (p1.z - p0.z) * alpha - this.originOffset.z;

    this.tmpPrevQuat.set(
      this.prevState.orientation.x,
      this.prevState.orientation.y,
      this.prevState.orientation.z,
      this.prevState.orientation.w,
    );
    this.tmpCurrQuat.set(
      this.jetState.orientation.x,
      this.jetState.orientation.y,
      this.jetState.orientation.z,
      this.jetState.orientation.w,
    );
    this.tmpInterpQuat.copy(this.tmpPrevQuat).slerp(this.tmpCurrQuat, alpha);

    this.jetVisual.group.position.set(ix, iy, iz);
    this.jetVisual.group.quaternion.copy(this.tmpInterpQuat);

    // Optional debug surface test override (key T) to visually inspect each hinge
    const mode = this.surfaceTestIndex;
    const flapsVisual = mode === 1 ? 1 : this.jetState.flapsTransition;
    const airbrakeVisual = mode === 2 ? 1 : this.jetState.airbrakeTransition;
    const elevatorVisual = mode === 3 ? 1 : this.jetState.elevatorDeflection;
    const aileronVisual = mode === 4 ? 1 : this.jetState.aileronDeflection;
    const rudderVisual = mode === 5 ? 1 : this.jetState.rudderDeflection;
    const gearVisual = mode === 6 ? 1 : this.jetState.gearTransition;

    this.jetVisual.update(
      {
        spool: this.jetState.spool,
        afterburner: this.jetState.afterburner,
        gearTransition: gearVisual,
        flapsTransition: flapsVisual,
        airbrakeTransition: airbrakeVisual,
        aileronDeflection: aileronVisual,
        elevatorDeflection: elevatorVisual,
        rudderDeflection: rudderVisual,
        cockpitMode: this.chaseCamera.mode === 'cockpit',
      },
      this.elapsedSec,
    );

    this.terrain.update(this.jetState.position, this.originOffset);
    this.environment.update(this.jetVisual.group.position, this.originOffset);

    // Camera updates AFTER jet using the EXACT SAME interpolated pose!
    this.chaseCamera.update(
      { x: ix, y: iy, z: iz },
      {
        x: this.tmpInterpQuat.x,
        y: this.tmpInterpQuat.y,
        z: this.tmpInterpQuat.z,
        w: this.tmpInterpQuat.w,
      },
      this.telemetry,
      this.input.readCameraOrbit(),
      dt,
      this.elapsedSec,
      this.originOffset,
    );

    this.hud.update(this.telemetry, dt, this.currentFps);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.jetVisual.dispose();
    this.terrain.dispose();
    this.environment.dispose();
    this.hud.dispose();
    this.renderer.dispose();
  }
}
