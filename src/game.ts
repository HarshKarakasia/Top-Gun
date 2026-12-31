import * as THREE from 'three';
import { CombatSystem } from './ai/enemyAI';
import { ChaseCamera } from './camera/chaseCamera';
import { GAME_CONFIG } from './config';
import { FlightHud } from './hud/hud';
import { InputManager } from './input/inputManager';
import { MissionManager } from './missions/missionManager';
import {
  computeTelemetry,
  createGroundJetState,
  createInitialJetState,
  stepFlightPhysics,
} from './physics/flightPhysics';
import { quatRotateVec3 } from './physics/math';
import type { FlightTelemetry, JetState } from './physics/types';
import {
  createPresetSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
  type GraphicsSettings,
  type QualityLevel,
} from './settings/graphicsSettings';
import { ClipmapTerrain } from './world/clipmapTerrain';
import { createEnvironment, type Environment } from './world/environment';
import { createPlaceholderJet, type JetVisual } from './world/jetModel';
import { MissionVisuals } from './world/missionVisuals';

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
  private readonly terrain: ClipmapTerrain;
  private graphicsSettings: GraphicsSettings;
  private readonly missionManager: MissionManager;
  private readonly combat: CombatSystem;
  private readonly missionVisuals: MissionVisuals;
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
    this.graphicsSettings = loadGraphicsSettings();
    this.terrain = new ClipmapTerrain(this.scene, this.graphicsSettings);
    this.missionManager = new MissionManager();
    this.combat = new CombatSystem();
    this.missionVisuals = new MissionVisuals(this.scene);

    this.jetVisual = createPlaceholderJet();
    this.scene.add(this.jetVisual.group);

    this.hud = new FlightHud(hudRoot);

    this.jetState = createInitialJetState();
    this.prevState = structuredClone(this.jetState);
    this.combat.spawnWave(this.missionManager.getActiveMission().enemyCount, this.jetState.position);
    this.telemetry = computeTelemetry(this.jetState, GAME_CONFIG.physics, this.terrain.heightmap);
    this.syncVisuals(0, 1);
    this.chaseCamera.reset(this.jetState);

    window.addEventListener('resize', this.onResize);
  }

  start(): void {
    if (this.rafId !== null || this.disposed) return;
    this.lastTimestampMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  setQualityPreset(level: QualityLevel): void {
    this.graphicsSettings = createPresetSettings(level);
    saveGraphicsSettings(this.graphicsSettings);
    this.terrain.applySettings(this.graphicsSettings);
    this.hud.showToast(`QUALITY: ${level.toUpperCase()}`);
  }

  getGraphicsSettings(): GraphicsSettings {
    return { ...this.graphicsSettings };
  }

  updateGraphicsSettings(partial: Partial<GraphicsSettings>): void {
    this.graphicsSettings = { ...this.graphicsSettings, ...partial };
    saveGraphicsSettings(this.graphicsSettings);
    this.terrain.applySettings(this.graphicsSettings);
  }

  getTerrainStats(): { generationMs: number; frameCostMs: number; rings: number; quality: QualityLevel } {
    return {
      generationMs: this.terrain.heightmap.generationMs,
      frameCostMs: this.terrain.getFrameCostMs(),
      rings: this.terrain.getRingCount(),
      quality: this.graphicsSettings.terrainQuality,
    };
  }

  resetFlight(): void {
    this.jetState = createInitialJetState();
    this.prevState = structuredClone(this.jetState);
    this.originOffset.x = 0;
    this.originOffset.y = 0;
    this.originOffset.z = 0;
    this.combat.resetWeapons();
    this.missionManager.resetCurrent();
    this.combat.spawnWave(this.missionManager.getActiveMission().enemyCount, this.jetState.position);
    this.telemetry = computeTelemetry(this.jetState, GAME_CONFIG.physics, this.terrain.heightmap);
    this.accumulator = 0;
    this.syncVisuals(0, 1);
    this.chaseCamera.reset(this.jetState);
    this.hud.showToast('RESPAWNED');
  }

  spawnOnRunway(): void {
    const home = GAME_CONFIG.airfields[0];
    this.jetState = createGroundJetState(home.elevation);
    this.jetState = {
      ...this.jetState,
      position: { x: home.x, y: this.jetState.position.y, z: home.z + home.length * 0.36 },
      parkingBrakeActive: true,
    };
    this.prevState = structuredClone(this.jetState);
    this.originOffset.x = 0;
    this.originOffset.y = 0;
    this.originOffset.z = 0;
    this.combat.resetWeapons();
    this.telemetry = computeTelemetry(this.jetState, GAME_CONFIG.physics, this.terrain.heightmap);
    this.accumulator = 0;
    this.syncVisuals(0, 1);
    this.chaseCamera.reset(this.jetState);
    this.hud.showToast(`${home.name} · P RELEASE BRAKE`);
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

    // Rolling FPS counter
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
    if (actions.spawnRunway) {
      this.spawnOnRunway();
    }
    if (actions.cycleMission) {
      const m = this.missionManager.cycleMission();
      this.combat.resetWeapons();
      this.combat.spawnWave(m.enemyCount, this.jetState.position);
      this.hud.showToast(`MISSION: ${m.name}`);
    }
    if (actions.setDifficulty) {
      this.combat.setDifficulty(actions.setDifficulty);
      this.combat.spawnWave(this.missionManager.getActiveMission().enemyCount, this.jetState.position);
      this.hud.showToast(`DIFFICULTY: ${GAME_CONFIG.combat.difficulties[actions.setDifficulty].label}`);
    }
    if (actions.fireMissile && !this.jetState.crashed) {
      const fwd = quatRotateVec3(this.jetState.orientation, { x: 0, y: 0, z: -1 });
      const fired = this.combat.firePlayerMissile(this.jetState.position, fwd, this.jetState.velocity);
      if (fired) this.hud.showToast('FOX 2!');
    }
    if (actions.deployFlare && !this.jetState.crashed) {
      const right = quatRotateVec3(this.jetState.orientation, { x: 1, y: 0, z: 0 });
      const popped = this.combat.deployPlayerFlare(this.jetState.position, this.jetState.velocity, right);
      if (popped) this.hud.showToast('FLARES!');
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
    const firingGun = this.input.isFiringGun();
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
        this.terrain.heightmap,
      );
      this.jetState = result.state;

      // Water collision check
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

      // Milestone 3: Waypoint mission update
      const diffMult = GAME_CONFIG.combat.difficulties[this.combat.difficulty].scoreMultiplier;
      const missionRes = this.missionManager.update(this.jetState.position, fixedDt, diffMult);
      if (missionRes.scoreAwarded > 0) this.combat.addScore(missionRes.scoreAwarded);
      if (missionRes.missionCompleted) {
        this.hud.showToast(`MISSION COMPLETE +${missionRes.scoreAwarded}`);
      } else if (missionRes.waypointReached) {
        this.hud.showToast(`WAYPOINT CLEARED +${missionRes.scoreAwarded}`);
      }

      // Milestone 4: Combat, weapons, flares & rule-based enemy AI
      const playerFwd = quatRotateVec3(this.jetState.orientation, { x: 0, y: 0, z: -1 });
      const combatEvents = this.combat.step(
        fixedDt,
        this.jetState.position,
        playerFwd,
        this.jetState.velocity,
        !this.jetState.crashed,
        firingGun,
      );
      for (const pos of combatEvents.enemyKilledPositions) {
        this.missionVisuals.spawnExplosion(pos);
        this.hud.showToast(`SPLASH! +${combatEvents.scoreAwarded}`);
      }
      if (combatEvents.playerDamageTaken > 0 && !this.jetState.crashed) {
        const nextHp = Math.max(0, this.jetState.health - combatEvents.playerDamageTaken);
        this.jetState = {
          ...this.jetState,
          health: nextHp,
          crashed: nextHp <= 0,
          lastDamageEvent: nextHp <= 0 ? 'SHOT DOWN' : 'HIT',
        };
        if (nextHp <= 0) this.hud.showToast('SHOT DOWN — PRESS R');
      }

      this.telemetry = result.telemetry;
      this.accumulator -= fixedDt;
      steps++;
    }

    if (steps === GAME_CONFIG.physics.maxSubSteps) {
      this.accumulator = 0;
    }

    this.updateFloatingOrigin();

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

    const mode = this.surfaceTestIndex;
    this.jetVisual.update(
      {
        spool: this.jetState.spool,
        afterburner: this.jetState.afterburner,
        gearTransition: mode === 6 ? 1 : this.jetState.gearTransition,
        flapsTransition: mode === 1 ? 1 : this.jetState.flapsTransition,
        airbrakeTransition: mode === 2 ? 1 : this.jetState.airbrakeTransition,
        aileronDeflection: mode === 4 ? 1 : this.jetState.aileronDeflection,
        elevatorDeflection: mode === 3 ? 1 : this.jetState.elevatorDeflection,
        rudderDeflection: mode === 5 ? 1 : this.jetState.rudderDeflection,
        cockpitMode: this.chaseCamera.mode === 'cockpit',
      },
      this.elapsedSec,
    );

    const missionStatus = this.missionManager.getStatus(this.jetState.position);
    const combatSnap = this.combat.getSnapshot();

    this.terrain.update(this.jetState.position, this.originOffset);
    this.environment.update(this.jetVisual.group.position, this.originOffset);
    this.missionVisuals.update(
      this.missionManager.getActiveMission(),
      missionStatus,
      combatSnap,
      this.originOffset,
      this.elapsedSec,
      dt,
    );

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

    this.hud.update(
      this.telemetry,
      dt,
      this.currentFps,
      this.jetState.position,
      missionStatus,
      combatSnap,
    );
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
    this.missionVisuals.dispose();
    this.environment.dispose();
    this.hud.dispose();
    this.renderer.dispose();
  }
}
