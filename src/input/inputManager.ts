import type { CameraOrbitInput } from '../camera/chaseCamera';
import { GAME_CONFIG, type DifficultyId } from '../config';
import type { FlightControls } from '../physics/types';

export interface InputActions {
  reset: boolean;
  spawnRunway: boolean;
  cycleMission: boolean;
  fireMissile: boolean;
  deployFlare: boolean;
  setDifficulty: DifficultyId | null;
  toggleGear: boolean;
  cycleFlaps: boolean;
  toggleAirbrake: boolean;
  toggleParkingBrake: boolean;
  toggleFbwLimiter: boolean;
  toggleCamera: boolean;
  toggleDebug: boolean;
  debugSurfaceTest: boolean;
}

export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly gameCodes: Set<string>;
  private readonly pending: InputActions = {
    reset: false,
    spawnRunway: false,
    cycleMission: false,
    fireMissile: false,
    deployFlare: false,
    setDifficulty: null,
    toggleGear: false,
    cycleFlaps: false,
    toggleAirbrake: false,
    toggleParkingBrake: false,
    toggleFbwLimiter: false,
    toggleCamera: false,
    toggleDebug: false,
    debugSurfaceTest: false,
  };

  private pendingPreset: CameraOrbitInput['preset'] = null;
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private dragAccumX = 0;
  private dragAccumY = 0;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.gameCodes.has(event.code)) {
      event.preventDefault();
    }

    if (!event.repeat) {
      const c = GAME_CONFIG.controls;
      if (this.matches(event.code, c.reset)) this.pending.reset = true;
      if (this.matches(event.code, c.spawnRunway)) this.pending.spawnRunway = true;
      if (this.matches(event.code, c.cycleMission)) this.pending.cycleMission = true;
      if (this.matches(event.code, c.fireMissile)) this.pending.fireMissile = true;
      if (this.matches(event.code, c.deployFlare)) this.pending.deployFlare = true;
      if (this.matches(event.code, c.diffCadet)) this.pending.setDifficulty = 'cadet';
      if (this.matches(event.code, c.diffVeteran)) this.pending.setDifficulty = 'veteran';
      if (this.matches(event.code, c.diffAce)) this.pending.setDifficulty = 'ace';
      if (this.matches(event.code, c.toggleGear)) this.pending.toggleGear = true;
      if (this.matches(event.code, c.cycleFlaps)) this.pending.cycleFlaps = true;
      if (this.matches(event.code, c.toggleAirbrake)) this.pending.toggleAirbrake = true;
      if (this.matches(event.code, c.toggleParkingBrake)) this.pending.toggleParkingBrake = true;
      if (this.matches(event.code, c.toggleFbwLimiter)) this.pending.toggleFbwLimiter = true;
      if (this.matches(event.code, c.toggleCamera)) this.pending.toggleCamera = true;
      if (this.matches(event.code, c.toggleDebug)) this.pending.toggleDebug = true;
      if (this.matches(event.code, c.debugSurfaceTest)) this.pending.debugSurfaceTest = true;

      // Numpad camera presets (physical codes work with Num Lock ON or OFF)
      if (this.matches(event.code, c.camPresetLeft)) this.pendingPreset = 'left';
      if (this.matches(event.code, c.camPresetRight)) this.pendingPreset = 'right';
      if (this.matches(event.code, c.camPresetFront)) this.pendingPreset = 'front';
      if (this.matches(event.code, c.camPresetTop)) this.pendingPreset = 'top';
      if (this.matches(event.code, c.camReset)) this.pendingPreset = 'reset';
    }

    this.pressed.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.pressed.clear();
    this.isDragging = false;
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (event.button === 0) {
      this.isDragging = true;
      this.lastMouseX = event.clientX;
      this.lastMouseY = event.clientY;
    }
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.isDragging) return;
    this.dragAccumX += event.clientX - this.lastMouseX;
    this.dragAccumY += event.clientY - this.lastMouseY;
    this.lastMouseX = event.clientX;
    this.lastMouseY = event.clientY;
  };

  private readonly onMouseUp = (): void => {
    this.isDragging = false;
  };

  constructor(canvas?: HTMLCanvasElement) {
    const c = GAME_CONFIG.controls;
    this.gameCodes = new Set<string>([
      ...c.pitchDown,
      ...c.pitchUp,
      ...c.rollLeft,
      ...c.rollRight,
      ...c.yawLeft,
      ...c.yawRight,
      ...c.throttleUp,
      ...c.throttleDown,
      ...c.wheelBrake,
      ...c.toggleParkingBrake,
      ...c.toggleGear,
      ...c.cycleFlaps,
      ...c.toggleAirbrake,
      ...c.toggleFbwLimiter,
      ...c.toggleCamera,
      ...c.toggleDebug,
      ...c.debugSurfaceTest,
      ...c.reset,
      ...c.spawnRunway,
      ...c.cycleMission,
      ...c.fireGun,
      ...c.fireMissile,
      ...c.deployFlare,
      ...c.diffCadet,
      ...c.diffVeteran,
      ...c.diffAce,
      ...c.camOrbitLeft,
      ...c.camOrbitRight,
      ...c.camOrbitUp,
      ...c.camOrbitDown,
      ...c.camZoomIn,
      ...c.camZoomOut,
      ...c.camPresetLeft,
      ...c.camPresetRight,
      ...c.camPresetFront,
      ...c.camPresetTop,
      ...c.camReset,
    ]);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    if (canvas) {
      canvas.addEventListener('mousedown', this.onMouseDown);
      window.addEventListener('mousemove', this.onMouseMove);
      window.addEventListener('mouseup', this.onMouseUp);
    }
  }

  private matches(code: string, bindings: readonly string[]): boolean {
    return bindings.includes(code);
  }

  private isAnyPressed(codes: readonly string[]): boolean {
    for (const code of codes) {
      if (this.pressed.has(code)) return true;
    }
    return false;
  }

  readControls(): FlightControls {
    const c = GAME_CONFIG.controls;
    const pitchUp = this.isAnyPressed(c.pitchUp) ? 1 : 0;
    const pitchDown = this.isAnyPressed(c.pitchDown) ? 1 : 0;
    const rollRight = this.isAnyPressed(c.rollRight) ? 1 : 0;
    const rollLeft = this.isAnyPressed(c.rollLeft) ? 1 : 0;
    const yawRight = this.isAnyPressed(c.yawRight) ? 1 : 0;
    const yawLeft = this.isAnyPressed(c.yawLeft) ? 1 : 0;
    const throttleUp = this.isAnyPressed(c.throttleUp) ? 1 : 0;
    const throttleDown = this.isAnyPressed(c.throttleDown) ? 1 : 0;

    return {
      pitch: pitchUp - pitchDown,
      roll: rollRight - rollLeft,
      yaw: yawRight - yawLeft,
      throttleDelta: throttleUp - throttleDown,
      wheelBrake: this.isAnyPressed(c.wheelBrake),
    };
  }

  readCameraOrbit(): CameraOrbitInput {
    const c = GAME_CONFIG.controls;
    const left = this.isAnyPressed(c.camOrbitLeft) ? 1 : 0;
    const right = this.isAnyPressed(c.camOrbitRight) ? 1 : 0;
    const up = this.isAnyPressed(c.camOrbitUp) ? 1 : 0;
    const down = this.isAnyPressed(c.camOrbitDown) ? 1 : 0;
    const zoomIn = this.isAnyPressed(c.camZoomIn) ? 1 : 0;
    const zoomOut = this.isAnyPressed(c.camZoomOut) ? 1 : 0;

    const dragX = this.dragAccumX;
    const dragY = this.dragAccumY;
    this.dragAccumX = 0;
    this.dragAccumY = 0;

    const preset = this.pendingPreset;
    this.pendingPreset = null;

    return {
      orbitYawDelta: left - right,
      orbitPitchDelta: up - down,
      zoomDelta: zoomIn - zoomOut,
      mouseDragX: dragX,
      mouseDragY: dragY,
      preset,
    };
  }

  isFiringGun(): boolean {
    return this.isAnyPressed(GAME_CONFIG.controls.fireGun);
  }

  consumeActions(): InputActions {
    const snapshot = { ...this.pending };
    this.pending.reset = false;
    this.pending.spawnRunway = false;
    this.pending.cycleMission = false;
    this.pending.fireMissile = false;
    this.pending.deployFlare = false;
    this.pending.setDifficulty = null;
    this.pending.toggleGear = false;
    this.pending.cycleFlaps = false;
    this.pending.toggleAirbrake = false;
    this.pending.toggleParkingBrake = false;
    this.pending.toggleFbwLimiter = false;
    this.pending.toggleCamera = false;
    this.pending.toggleDebug = false;
    this.pending.debugSurfaceTest = false;
    return snapshot;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.pressed.clear();
  }
}
