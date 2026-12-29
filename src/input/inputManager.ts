import { GAME_CONFIG } from '../config';
import type { FlightControls } from '../physics/types';

export class InputManager {
  private readonly pressed = new Set<string>();
  private resetPending = false;
  private readonly gameCodes: Set<string>;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.gameCodes.has(event.code)) {
      event.preventDefault();
    }

    const isReset = (GAME_CONFIG.controls.reset as readonly string[]).includes(event.code);
    if (isReset && !event.repeat) {
      this.resetPending = true;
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
      ...GAME_CONFIG.controls.reset,
    ]);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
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

  consumeReset(): boolean {
    if (!this.resetPending) return false;
    this.resetPending = false;
    return true;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.pressed.clear();
  }
}
