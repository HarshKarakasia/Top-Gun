import { GAME_CONFIG } from '../config';
import type { FlightControls } from '../physics/types';

export interface InputActions {
  reset: boolean;
  toggleGear: boolean;
  toggleFlaps: boolean;
  toggleAirbrake: boolean;
  toggleAoaLimiter: boolean;
  toggleDebug: boolean;
}

export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly gameCodes: Set<string>;
  private readonly pending: InputActions = {
    reset: false,
    toggleGear: false,
    toggleFlaps: false,
    toggleAirbrake: false,
    toggleAoaLimiter: false,
    toggleDebug: false,
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.gameCodes.has(event.code)) {
      event.preventDefault();
    }

    if (!event.repeat) {
      if (this.matches(event.code, GAME_CONFIG.controls.reset)) this.pending.reset = true;
      if (this.matches(event.code, GAME_CONFIG.controls.toggleGear)) this.pending.toggleGear = true;
      if (this.matches(event.code, GAME_CONFIG.controls.toggleFlaps)) this.pending.toggleFlaps = true;
      if (this.matches(event.code, GAME_CONFIG.controls.toggleAirbrake)) {
        this.pending.toggleAirbrake = true;
      }
      if (this.matches(event.code, GAME_CONFIG.controls.toggleAoaLimiter)) {
        this.pending.toggleAoaLimiter = true;
      }
      if (this.matches(event.code, GAME_CONFIG.controls.toggleDebug)) this.pending.toggleDebug = true;
    }

    this.pressed.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.pressed.clear();
  };

  constructor() {
    this.gameCodes = new Set<string>([
      ...GAME_CONFIG.controls.pitchDown,
      ...GAME_CONFIG.controls.pitchUp,
      ...GAME_CONFIG.controls.rollLeft,
      ...GAME_CONFIG.controls.rollRight,
      ...GAME_CONFIG.controls.yawLeft,
      ...GAME_CONFIG.controls.yawRight,
      ...GAME_CONFIG.controls.throttleUp,
      ...GAME_CONFIG.controls.throttleDown,
      ...GAME_CONFIG.controls.toggleGear,
      ...GAME_CONFIG.controls.toggleFlaps,
      ...GAME_CONFIG.controls.toggleAirbrake,
      ...GAME_CONFIG.controls.toggleAoaLimiter,
      ...GAME_CONFIG.controls.toggleDebug,
      ...GAME_CONFIG.controls.reset,
    ]);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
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
    const pitchUp = this.isAnyPressed(GAME_CONFIG.controls.pitchUp) ? 1 : 0;
    const pitchDown = this.isAnyPressed(GAME_CONFIG.controls.pitchDown) ? 1 : 0;
    const rollRight = this.isAnyPressed(GAME_CONFIG.controls.rollRight) ? 1 : 0;
    const rollLeft = this.isAnyPressed(GAME_CONFIG.controls.rollLeft) ? 1 : 0;
    const yawRight = this.isAnyPressed(GAME_CONFIG.controls.yawRight) ? 1 : 0;
    const yawLeft = this.isAnyPressed(GAME_CONFIG.controls.yawLeft) ? 1 : 0;
    const throttleUp = this.isAnyPressed(GAME_CONFIG.controls.throttleUp) ? 1 : 0;
    const throttleDown = this.isAnyPressed(GAME_CONFIG.controls.throttleDown) ? 1 : 0;

    return {
      pitch: pitchUp - pitchDown,
      roll: rollRight - rollLeft,
      yaw: yawRight - yawLeft,
      throttleDelta: throttleUp - throttleDown,
    };
  }

  consumeActions(): InputActions {
    const snapshot = { ...this.pending };
    this.pending.reset = false;
    this.pending.toggleGear = false;
    this.pending.toggleFlaps = false;
    this.pending.toggleAirbrake = false;
    this.pending.toggleAoaLimiter = false;
    this.pending.toggleDebug = false;
    return snapshot;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.pressed.clear();
  }
}
