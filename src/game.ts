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

export class FlightGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly chaseCamera: ChaseCamera;
  private readonly input: InputManager;
  private readonly jetVisual: JetVisual;
  private readonly environment: Environment;
  private readonly hud: FlightHud;

  private jetState: JetState;
  private telemetry: FlightTelemetry;
  private rafId: number | null = null;
  private lastTimestampMs = 0;
  private accumulator = 0;
  private elapsedSec = 0;
  private disposed = false;

  private readonly onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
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

    this.jetVisual = createPlaceholderJet();
    this.scene.add(this.jetVisual.group);

    this.hud = new FlightHud(hudRoot);

    this.jetState = createInitialJetState();
    this.telemetry = computeTelemetry(this.jetState);
    this.syncVisuals(0);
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
    this.telemetry = computeTelemetry(this.jetState);
    this.accumulator = 0;
    this.syncVisuals(0);
    this.chaseCamera.reset(this.jetState);
    this.hud.showToast('POSITION RESET');
  }

  private readonly loop = (timestampMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (timestampMs - this.lastTimestampMs) / 1000;
    this.lastTimestampMs = timestampMs;
    const frameDt = Math.min(Math.max(rawDt, 0), GAME_CONFIG.physics.maxFrameDt);
    this.elapsedSec += frameDt;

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

    const controls = this.input.readControls();
    const fixedDt = GAME_CONFIG.physics.fixedDt;
    this.accumulator += frameDt;

    let steps = 0;
    while (this.accumulator >= fixedDt && steps < GAME_CONFIG.physics.maxSubSteps) {
      const result = stepFlightPhysics(this.jetState, controls, fixedDt);
      this.jetState = result.state;
      this.telemetry = result.telemetry;
      this.accumulator -= fixedDt;
      steps++;
    }

    // Prevent accumulator backlog after tab switch
    if (steps === GAME_CONFIG.physics.maxSubSteps) {
      this.accumulator = 0;
    }

    this.syncVisuals(frameDt);
    this.renderer.render(this.scene, this.chaseCamera.camera);
  };

  private syncVisuals(dt: number): void {
    this.jetVisual.group.position.set(
      this.jetState.position.x,
      this.jetState.position.y,
      this.jetState.position.z,
    );
    this.jetVisual.group.quaternion.set(
      this.jetState.orientation.x,
      this.jetState.orientation.y,
      this.jetState.orientation.z,
      this.jetState.orientation.w,
    );
    this.jetVisual.update(
      {
        spool: this.jetState.spool,
        afterburner: this.jetState.afterburner,
        gearTransition: this.jetState.gearTransition,
        flapsTransition: this.jetState.flapsTransition,
        airbrakeTransition: this.jetState.airbrakeTransition,
        aileronDeflection: this.jetState.aileronDeflection,
        elevatorDeflection: this.jetState.elevatorDeflection,
        rudderDeflection: this.jetState.rudderDeflection,
        cockpitMode: this.chaseCamera.mode === 'cockpit',
      },
      this.elapsedSec,
    );
    this.environment.update(this.jetVisual.group.position);
    this.chaseCamera.update(
      this.jetState,
      this.telemetry,
      this.input.readCameraOrbit(),
      dt,
      this.elapsedSec,
    );
    this.hud.update(this.telemetry, dt);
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
    this.environment.dispose();
    this.hud.dispose();
    this.renderer.dispose();
  }
}
