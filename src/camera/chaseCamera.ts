import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import type { CameraMode, FlightTelemetry, JetState } from '../physics/types';

export interface CameraOrbitInput {
  orbitYawDelta: number; // -1..1 (numpad 4/6)
  orbitPitchDelta: number; // -1..1 (numpad 8/2)
  zoomDelta: number; // -1..1 (numpad +/-)
  mouseDragX: number; // pixels dragged
  mouseDragY: number; // pixels dragged
  preset: 'left' | 'right' | 'front' | 'top' | 'reset' | null;
}

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';

  private orbitYawRad = 0; // 0 = directly behind jet
  private orbitPitchRad = 0.22; // gentle elevated chase angle
  private zoomDistance: number = GAME_CONFIG.camera.followDistance;

  private readonly currentPos = new THREE.Vector3();
  private readonly currentLookAt = new THREE.Vector3();
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private initialized = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpDesiredPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpEye = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(
      GAME_CONFIG.camera.baseFov,
      aspect,
      GAME_CONFIG.camera.near,
      GAME_CONFIG.camera.far,
    );
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    this.initialized = false;
    return this.mode;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  resetOrbit(): void {
    this.orbitYawRad = 0;
    this.orbitPitchRad = 0.22;
    this.zoomDistance = GAME_CONFIG.camera.followDistance;
  }

  reset(state: JetState): void {
    this.initialized = false;
    this.resetOrbit();
    this.update(
      state,
      {
        speed: GAME_CONFIG.physics.initialState.speed,
        stallSeverity: 0,
        isStalling: false,
        stallWarning: false,
      } as FlightTelemetry,
      {
        orbitYawDelta: 0,
        orbitPitchDelta: 0,
        zoomDelta: 0,
        mouseDragX: 0,
        mouseDragY: 0,
        preset: null,
      },
      0,
      0,
    );
  }

  applyOrbitInput(input: CameraOrbitInput, dt: number): void {
    const cfg = GAME_CONFIG.camera;
    if (input.preset === 'reset') {
      this.resetOrbit();
    } else if (input.preset === 'left') {
      this.orbitYawRad = Math.PI / 2;
      this.orbitPitchRad = 0.1;
    } else if (input.preset === 'right') {
      this.orbitYawRad = -Math.PI / 2;
      this.orbitPitchRad = 0.1;
    } else if (input.preset === 'front') {
      this.orbitYawRad = Math.PI;
      this.orbitPitchRad = 0.1;
    } else if (input.preset === 'top') {
      this.orbitYawRad = 0;
      this.orbitPitchRad = 1.42;
    }

    this.orbitYawRad += input.orbitYawDelta * cfg.orbitRateRad * dt;
    this.orbitPitchRad = THREE.MathUtils.clamp(
      this.orbitPitchRad + input.orbitPitchDelta * cfg.orbitRateRad * dt,
      cfg.minElevationRad,
      cfg.maxElevationRad,
    );

    if (input.mouseDragX !== 0 || input.mouseDragY !== 0) {
      this.orbitYawRad -= input.mouseDragX * cfg.mouseOrbitSensitivity;
      this.orbitPitchRad = THREE.MathUtils.clamp(
        this.orbitPitchRad + input.mouseDragY * cfg.mouseOrbitSensitivity,
        cfg.minElevationRad,
        cfg.maxElevationRad,
      );
    }

    if (input.zoomDelta !== 0) {
      this.zoomDistance = THREE.MathUtils.clamp(
        this.zoomDistance - input.zoomDelta * cfg.zoomRate * dt,
        cfg.minZoomDistance,
        cfg.maxZoomDistance,
      );
    }
  }

  update(
    state: JetState,
    telemetry: FlightTelemetry,
    orbitInput: CameraOrbitInput,
    dt: number,
    timeSec: number,
  ): void {
    const cfg = GAME_CONFIG.camera;
    this.applyOrbitInput(orbitInput, dt);

    this.tmpPos.set(state.position.x, state.position.y, state.position.z);
    this.tmpQuat.set(
      state.orientation.x,
      state.orientation.y,
      state.orientation.z,
      state.orientation.w,
    );

    this.tmpForward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.tmpQuat);

    if (this.mode === 'cockpit') {
      this.tmpEye
        .set(cfg.cockpitEyeOffset.x, cfg.cockpitEyeOffset.y, cfg.cockpitEyeOffset.z)
        .applyQuaternion(this.tmpQuat)
        .add(this.tmpPos);
      this.tmpDesiredLook
        .copy(this.tmpEye)
        .addScaledVector(this.tmpForward, cfg.cockpitLookAhead);

      if (Math.abs(this.camera.fov - cfg.cockpitFov) > 0.05) {
        this.camera.fov = cfg.cockpitFov;
        this.camera.updateProjectionMatrix();
      }

      this.camera.position.copy(this.tmpEye);
      this.camera.up.copy(this.tmpUp);
      this.camera.lookAt(this.tmpDesiredLook);
      return;
    }

    // Orbit camera in the jet's local quaternion frame so full vertical loops
    // and inverted barrel rolls stay completely smooth with zero horizon flip!
    const cosP = Math.cos(this.orbitPitchRad);
    const sinP = Math.sin(this.orbitPitchRad);
    const sinY = Math.sin(this.orbitYawRad);
    const cosY = Math.cos(this.orbitYawRad);

    // At yaw=0, pitch=0 -> behind jet (+Z local); yaw=+pi/2 -> left side (-X local)
    this.tmpOffset.set(
      -sinY * cosP * this.zoomDistance,
      sinP * this.zoomDistance,
      cosY * cosP * this.zoomDistance,
    );
    this.tmpOffset.applyQuaternion(this.tmpQuat);
    this.tmpDesiredPos.copy(this.tmpPos).add(this.tmpOffset);
    this.tmpDesiredPos.y = Math.max(this.tmpDesiredPos.y, 1.4);

    if (Math.abs(this.orbitYawRad) < 0.15 && this.orbitPitchRad < 0.6) {
      this.tmpDesiredLook
        .copy(this.tmpPos)
        .addScaledVector(this.tmpForward, cfg.lookAheadDistance * 0.55)
        .addScaledVector(this.tmpUp, cfg.lookAheadHeight);
    } else {
      this.tmpDesiredLook.copy(this.tmpPos).addScaledVector(this.tmpUp, 0.5);
    }

    if (!this.initialized || dt <= 0) {
      this.currentPos.copy(this.tmpDesiredPos);
      this.currentLookAt.copy(this.tmpDesiredLook);
      this.currentUp.copy(this.tmpUp);
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-cfg.positionLerp * dt);
      const lookAlpha = 1 - Math.exp(-cfg.targetLerp * dt);
      const upAlpha = 1 - Math.exp(-cfg.rollLerp * dt);
      this.currentPos.lerp(this.tmpDesiredPos, posAlpha);
      this.currentLookAt.lerp(this.tmpDesiredLook, lookAlpha);
      this.currentUp.lerp(this.tmpUp, upAlpha).normalize();
    }

    // Dynamic speed-based FOV
    const speedT = THREE.MathUtils.clamp(
      (telemetry.speed - cfg.fovSpeedMin) / (cfg.fovSpeedMax - cfg.fovSpeedMin),
      0,
      1,
    );
    const desiredFov = THREE.MathUtils.lerp(cfg.baseFov, cfg.maxFov, speedT);
    if (Math.abs(this.camera.fov - desiredFov) > 0.02) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, Math.min(1, dt * 5));
      this.camera.updateProjectionMatrix();
    }

    // Gentle buffet shake during stall or high speed
    let shake = 0;
    if (telemetry.isStalling) {
      shake += cfg.stallShakeIntensity * Math.max(0.4, telemetry.stallSeverity);
    } else if (telemetry.stallWarning) {
      shake += cfg.stallShakeIntensity * 0.25 * telemetry.stallSeverity;
    }
    if (telemetry.speed > cfg.highSpeedShakeStart) {
      const hs = THREE.MathUtils.clamp((telemetry.speed - cfg.highSpeedShakeStart) / 60, 0, 1);
      shake += hs * cfg.highSpeedShakeIntensity;
    }

    this.camera.position.copy(this.currentPos);
    if (shake > 0.001) {
      this.camera.position.x += Math.sin(timeSec * 47.3) * shake;
      this.camera.position.y += Math.cos(timeSec * 53.7) * shake;
    }
    this.camera.up.copy(this.currentUp);
    this.camera.lookAt(this.currentLookAt);
  }
}
