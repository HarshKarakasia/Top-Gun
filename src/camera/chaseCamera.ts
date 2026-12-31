import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import type { CameraMode, FlightTelemetry, JetState } from '../physics/types';

export interface CameraOrbitInput {
  orbitYawDelta: number;
  orbitPitchDelta: number;
  zoomDelta: number;
  mouseDragX: number;
  mouseDragY: number;
  preset: 'left' | 'right' | 'front' | 'top' | 'reset' | null;
}

/**
 * Chase & cockpit camera.
 * Tracks jet position with ZERO lag so camera distance remains identical at any speed.
 * Smooths only camera orientation (slerp) independent of frame rate.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';

  private orbitYawRad = 0; // 0 = directly behind jet
  private orbitPitchRad = 0.22;
  private zoomDistance: number = GAME_CONFIG.camera.followDistance;

  private readonly smoothedQuat = new THREE.Quaternion();
  private initialized = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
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

  getZoomDistance(): number {
    return this.zoomDistance;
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
      state.position,
      state.orientation,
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
      { x: 0, y: 0, z: 0 },
    );
  }

  applyOrbitInput(input: CameraOrbitInput, dt: number): void {
    const cfg = GAME_CONFIG.camera;
    if (input.preset === 'reset') {
      this.resetOrbit();
    } else if (input.preset === 'left') {
      this.orbitYawRad = Math.PI / 2;
      this.orbitPitchRad = 0.08;
    } else if (input.preset === 'right') {
      this.orbitYawRad = -Math.PI / 2;
      this.orbitPitchRad = 0.08;
    } else if (input.preset === 'front') {
      this.orbitYawRad = Math.PI;
      this.orbitPitchRad = 0.08;
    } else if (input.preset === 'top') {
      this.orbitYawRad = 0;
      this.orbitPitchRad = 1.44;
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

  /**
   * Update camera from interpolated jet pose (in floating-origin render space).
   */
  update(
    renderPosition: { x: number; y: number; z: number },
    orientation: { x: number; y: number; z: number; w: number },
    telemetry: FlightTelemetry,
    orbitInput: CameraOrbitInput,
    dt: number,
    timeSec: number,
    _originOffset?: { x: number; y: number; z: number },
  ): void {
    const cfg = GAME_CONFIG.camera;
    this.applyOrbitInput(orbitInput, dt);

    this.tmpPos.set(renderPosition.x, renderPosition.y, renderPosition.z);
    this.tmpQuat.set(orientation.x, orientation.y, orientation.z, orientation.w);

    if (this.mode === 'cockpit') {
      this.tmpForward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);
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

    // Smooth ONLY orientation (frame-rate independent slerp), never position lag!
    if (!this.initialized || dt <= 0) {
      this.smoothedQuat.copy(this.tmpQuat);
      this.initialized = true;
    } else {
      const rotAlpha = 1 - Math.exp(-cfg.rollLerp * dt);
      this.smoothedQuat.slerp(this.tmpQuat, rotAlpha);
    }

    this.tmpForward.set(0, 0, -1).applyQuaternion(this.smoothedQuat);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.smoothedQuat);

    const cosP = Math.cos(this.orbitPitchRad);
    const sinP = Math.sin(this.orbitPitchRad);
    const sinY = Math.sin(this.orbitYawRad);
    const cosY = Math.cos(this.orbitYawRad);

    // Exact rigid offset vector of length `this.zoomDistance` from the jet's interpolated position!
    this.tmpOffset.set(
      -sinY * cosP * this.zoomDistance,
      sinP * this.zoomDistance,
      cosY * cosP * this.zoomDistance,
    );
    this.tmpOffset.applyQuaternion(this.smoothedQuat);

    // ZERO-LAG position tracking: distance to jet stays constant at any speed!
    this.camera.position.copy(this.tmpPos).add(this.tmpOffset);

    if (Math.abs(this.orbitYawRad) < 0.15 && this.orbitPitchRad < 0.6) {
      this.tmpDesiredLook
        .copy(this.tmpPos)
        .addScaledVector(this.tmpForward, cfg.lookAheadDistance * 0.45)
        .addScaledVector(this.tmpUp, cfg.lookAheadHeight);
    } else {
      this.tmpDesiredLook.copy(this.tmpPos);
    }

    // Slight speed-based FOV change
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
    if (shake > 0.001) {
      this.camera.position.x += Math.sin(timeSec * 47.3) * shake;
      this.camera.position.y += Math.cos(timeSec * 53.7) * shake;
    }

    this.camera.up.copy(this.tmpUp);
    this.camera.lookAt(this.tmpDesiredLook);
  }
}
