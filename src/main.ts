import './styles/hud.css';
import { FlightGame } from './game';

const canvas = document.getElementById('game-canvas');
const hudRoot = document.getElementById('hud-root');

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Missing #game-canvas element');
}
if (!(hudRoot instanceof HTMLElement)) {
  throw new Error('Missing #hud-root element');
}

const game = new FlightGame(canvas, hudRoot);
game.start();

// Expose clean debug/test hook for quick inspection during dev & playtest
declare global {
  interface Window {
    __TOP_GUN_GAME__?: FlightGame;
  }
}
window.__TOP_GUN_GAME__ = game;
