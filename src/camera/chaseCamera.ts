import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import type { FlightTelemetry, JetState } from '../physics/types';

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly currentPos = new THREE.Vector3();
  private readonly currentLookAt = new THREE.Vector3();
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private initialized = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpDesiredPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly tmpWorldUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpBlendedUp = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(
      GAME_CONFIG.camera.baseFov,
      aspect,
      GAME_CONFIG.camera.near,
      GAME_CONFIG.camera.far,
    );
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  reset(state: JetState): void {
    this.initialized = false;
    this.update(
      state,
      {
        speed: GAME_CONFIG.physics.initialState.speed,
        stallSeverity: 0,
        isStalling: false,
        stallWarning: false,
      } as FlightTelemetry,
      0,
      0,
    );
  }

  update(state: JetState, telemetry: FlightTelemetry, dt: number, timeSec: number): void {
    const cfg = GAME_CONFIG.camera;

    this.tmpPos.set(state.position.x, state.position.y, state.position.z);
    this.tmpQuat.set(
      state.orientation.x,
      state.orientation.y,
      state.orientation.z,
      state.orientation.w,
    );

    this.tmpForward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);

    this.tmpDesiredPos
      .copy(this.tmpPos)
      .addScaledVector(this.tmpForward, -cfg.followDistance)
      .addScaledVector(this.tmpUp, cfg.followHeight * 0.72)
      .addScaledVector(this.tmpWorldUp, cfg.followHeight * 0.28);

    // Keep camera safely above the flat ground plane
    this.tmpDesiredPos.y = Math.max(this.tmpDesiredPos.y, 2.2);

    this.tmpDesiredLook
      .copy(this.tmpPos)
      .addScaledVector(this.tmpForward, cfg.lookAheadDistance)
      .addScaledVector(this.tmpUp, cfg.lookAheadHeight);

    this.tmpBlendedUp
      .copy(this.tmpWorldUp)
      .lerp(this.tmpUp, cfg.rollFollowFactor)
      .normalize();

    if (!this.initialized || dt <= 0) {
      this.currentPos.copy(this.tmpDesiredPos);
      this.currentLookAt.copy(this.tmpDesiredLook);
      this.currentUp.copy(this.tmpBlendedUp);
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-cfg.positionLerp * dt);
      const lookAlpha = 1 - Math.exp(-cfg.targetLerp * dt);
      const upAlpha = 1 - Math.exp(-cfg.rollLerp * dt);
      this.currentPos.lerp(this.tmpDesiredPos, posAlpha);
      this.currentLookAt.lerp(this.tmpDesiredLook, lookAlpha);
      this.currentUp.lerp(this.tmpBlendedUp, upAlpha).normalize();
    }

    // Subtle speed-based dynamic FOV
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
      const hs = THREE.MathUtils.clamp(
        (telemetry.speed - cfg.highSpeedShakeStart) / 60,
        0,
        1,
      );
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
