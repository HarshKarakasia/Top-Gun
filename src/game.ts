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
    this.input = new InputManager();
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
    if (actions.toggleFlaps) {
      const next = !this.jetState.flapsDeployed;
      this.jetState = { ...this.jetState, flapsDeployed: next };
      this.hud.showToast(next ? 'FLAPS DOWN' : 'FLAPS UP');
    }
    if (actions.toggleAirbrake) {
      const next = !this.jetState.airbrakeDeployed;
      this.jetState = { ...this.jetState, airbrakeDeployed: next };
      this.hud.showToast(next ? 'AIRBRAKE ON' : 'AIRBRAKE OFF');
    }
    if (actions.toggleAoaLimiter) {
      const next = !this.jetState.aoaLimiterEnabled;
      this.jetState = { ...this.jetState, aoaLimiterEnabled: next };
      this.hud.showToast(next ? 'AOA LIMITER ON' : 'AOA LIMITER OFF');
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
      this.jetState.spool,
      this.jetState.afterburner,
      this.jetState.gearTransition,
      this.elapsedSec,
    );
    this.environment.update(this.jetVisual.group.position);
    this.chaseCamera.update(this.jetState, this.telemetry, dt, this.elapsedSec);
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
