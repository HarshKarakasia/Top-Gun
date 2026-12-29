import { GAME_CONFIG } from '../config';
import type { FlightTelemetry } from '../physics/types';

function padHeading(deg: number): string {
  const rounded = Math.round(deg) % 360;
  const norm = rounded < 0 ? rounded + 360 : rounded;
  return String(norm).padStart(3, '0');
}

function buildHeadingTicks(): string {
  const pxPerDeg = GAME_CONFIG.hud.headingPixelsPerDegree;
  const parts: string[] = [];
  // Render -360..+720 so wrapping near 0°/360° never shows a gap
  for (let deg = -180; deg <= 540; deg += 5) {
    const isMajor = deg % 10 === 0;
    const norm = ((deg % 360) + 360) % 360;
    let label = '';
    let extraClass = '';
    if (norm === 0) {
      label = 'N';
      extraClass = ' cardinal';
    } else if (norm === 90) {
      label = 'E';
      extraClass = ' cardinal';
    } else if (norm === 180) {
      label = 'S';
      extraClass = ' cardinal';
    } else if (norm === 270) {
      label = 'W';
      extraClass = ' cardinal';
    } else if (deg % 30 === 0) {
      label = String(norm).padStart(3, '0');
    }

    const leftPx = deg * pxPerDeg;
    parts.push(
      `<div class="hud-heading-tick${isMajor ? ' major' : ''}${extraClass}" style="left:${leftPx}px">${label}</div>`,
    );
  }
  return parts.join('');
}

function buildPitchLadder(): string {
  const pxPerDeg = GAME_CONFIG.hud.pixelsPerPitchDegree;
  const rungs: string[] = ['<div class="hud-horizon-line"></div>'];

  for (let deg = -80; deg <= 80; deg += 10) {
    if (deg === 0) continue;
    const y = -deg * pxPerDeg;
    const signClass = deg > 0 ? 'positive' : 'negative';
    const absLabel = Math.abs(deg);
    rungs.push(`
      <div class="hud-pitch-rung ${signClass}" style="top:${y}px">
        <div class="hud-pitch-rung-bar left ${signClass}"></div>
        <div class="hud-pitch-rung-bar right ${signClass}"></div>
        <span class="hud-pitch-label left">${absLabel}</span>
        <span class="hud-pitch-label right">${absLabel}</span>
      </div>
    `);
  }

  return rungs.join('');
}

export class FlightHud {
  private readonly root: HTMLElement;
  private readonly speedKtEl: HTMLElement;
  private readonly speedMsEl: HTMLElement;
  private readonly altMEl: HTMLElement;
  private readonly altFtEl: HTMLElement;
  private readonly vsEl: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly headingStripEl: HTMLElement;
  private readonly throttlePctEl: HTMLElement;
  private readonly throttleFillEl: HTMLElement;
  private readonly pitchWorldEl: HTMLElement;
  private readonly pitchLadderEl: HTMLElement;
  private readonly bankPointerEl: HTMLElement;
  private readonly aoaEl: HTMLElement;
  private readonly gLoadEl: HTMLElement;
  private readonly pitchDegEl: HTMLElement;
  private readonly stallBannerEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer';
    this.root.innerHTML = `
      <div class="hud-badge">
        <strong>VALKYRIE</strong>
        <span>M1 · FLIGHT TEST</span>
      </div>

      <div class="hud-heading" aria-label="Heading indicator">
        <div class="hud-heading-readout" data-el="heading">000°</div>
        <div class="hud-heading-window">
          <div class="hud-heading-strip" data-el="headingStrip">${buildHeadingTicks()}</div>
          <div class="hud-heading-caret"></div>
        </div>
      </div>

      <div class="hud-toast" data-el="toast">POSITION RESET</div>
      <div class="hud-stall-banner" data-el="stallBanner">STALL</div>

      <div class="hud-horizon-container" aria-label="Artificial horizon">
        <div class="hud-horizon-mask">
          <div class="hud-pitch-world" data-el="pitchWorld">
            <div class="hud-pitch-ladder" data-el="pitchLadder">${buildPitchLadder()}</div>
          </div>
        </div>
        <div class="hud-bank-indicator">
          <svg width="240" height="240" viewBox="0 0 240 240" fill="none">
            <path d="M 54 64 A 96 96 0 0 1 186 64" stroke="rgba(98,255,178,0.4)" stroke-width="1.2" />
            <line x1="120" y1="16" x2="120" y2="24" stroke="#62ffb2" stroke-width="1.8" />
            <line x1="72" y1="30" x2="76" y2="37" stroke="#62ffb2" stroke-width="1.3" />
            <line x1="168" y1="30" x2="164" y2="37" stroke="#62ffb2" stroke-width="1.3" />
          </svg>
          <div class="hud-bank-pointer" data-el="bankPointer"></div>
        </div>
        <svg class="hud-aircraft-symbol" viewBox="0 0 58 12" fill="none" aria-hidden="true">
          <path d="M2 5 H20 L25 10 L29 5 L33 10 L38 5 H56" stroke="#62ffb2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="29" cy="5" r="2" fill="#62ffb2" />
        </svg>
      </div>

      <div class="hud-side-panel left">
        <div class="hud-readout-box">
          <div class="hud-readout-label">AIRSPEED</div>
          <div class="hud-readout-value" data-el="speedKt">311</div>
          <div class="hud-readout-sub"><span data-el="speedMs">160</span> m/s · KT</div>
        </div>
        <div class="hud-throttle-group" aria-label="Throttle">
          <div class="hud-throttle-meta">
            <span>THR</span>
            <strong data-el="throttlePct">52%</strong>
          </div>
          <div class="hud-throttle-bar">
            <div class="hud-throttle-fill" data-el="throttleFill"></div>
          </div>
        </div>
      </div>

      <div class="hud-side-panel right">
        <div class="hud-readout-box">
          <div class="hud-readout-label">ALTITUDE</div>
          <div class="hud-readout-value" data-el="altM">260</div>
          <div class="hud-readout-sub"><span data-el="altFt">853</span> ft · M</div>
        </div>
        <div class="hud-readout-box">
          <div class="hud-readout-label">V / S</div>
          <div class="hud-readout-sub"><strong data-el="vs">+0.0</strong> m/s</div>
        </div>
      </div>

      <div class="hud-aero-strip">
        <span>AOA <strong data-el="aoa">0.0°</strong></span>
        <span>G <strong data-el="gLoad">1.0</strong></span>
        <span>PITCH <strong data-el="pitchDeg">0°</strong></span>
      </div>

      <div class="hud-controls">
        <span><kbd>W</kbd><kbd>S</kbd>Pitch</span>
        <span><kbd>A</kbd><kbd>D</kbd>Roll</span>
        <span><kbd>Q</kbd><kbd>E</kbd>Yaw</span>
        <span><kbd>Shift</kbd><kbd>Ctrl</kbd>Throttle</span>
        <span><kbd>R</kbd>Reset</span>
      </div>
    `;

    container.appendChild(this.root);

    const query = (name: string): HTMLElement => {
      const el = this.root.querySelector<HTMLElement>(`[data-el="${name}"]`);
      if (!el) throw new Error(`HUD element missing: ${name}`);
      return el;
    };

    this.speedKtEl = query('speedKt');
    this.speedMsEl = query('speedMs');
    this.altMEl = query('altM');
    this.altFtEl = query('altFt');
    this.vsEl = query('vs');
    this.headingEl = query('heading');
    this.headingStripEl = query('headingStrip');
    this.throttlePctEl = query('throttlePct');
    this.throttleFillEl = query('throttleFill');
    this.pitchWorldEl = query('pitchWorld');
    this.pitchLadderEl = query('pitchLadder');
    this.bankPointerEl = query('bankPointer');
    this.aoaEl = query('aoa');
    this.gLoadEl = query('gLoad');
    this.pitchDegEl = query('pitchDeg');
    this.stallBannerEl = query('stallBanner');
    this.toastEl = query('toast');
  }

  showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.toastTimer = 1.4;
  }

  update(telemetry: FlightTelemetry, dt: number): void {
    const { knotsPerMeterPerSec, feetPerMeter, pixelsPerPitchDegree, headingPixelsPerDegree } =
      GAME_CONFIG.hud;

    const speedKt = telemetry.speed * knotsPerMeterPerSec;
    this.speedKtEl.textContent = String(Math.round(speedKt));
    this.speedMsEl.textContent = String(Math.round(telemetry.speed));

    const altM = Math.max(0, telemetry.altitude);
    this.altMEl.textContent = String(Math.round(altM));
    this.altFtEl.textContent = String(Math.round(altM * feetPerMeter));

    const vsSign = telemetry.verticalSpeed >= 0 ? '+' : '';
    this.vsEl.textContent = `${vsSign}${telemetry.verticalSpeed.toFixed(1)}`;

    this.headingEl.textContent = `${padHeading(telemetry.headingDeg)}°`;
    this.headingStripEl.style.transform = `translateX(${-telemetry.headingDeg * headingPixelsPerDegree}px)`;

    const thrPct = Math.round(telemetry.throttle * 100);
    this.throttlePctEl.textContent = `${thrPct}%`;
    this.throttleFillEl.style.height = `${thrPct}%`;
    this.throttleFillEl.classList.toggle('high', telemetry.throttle > 0.85);

    // Artificial horizon: rotate by -rollDeg (right bank tilts horizon left)
    // and shift pitch ladder vertically by pitchDeg.
    this.pitchWorldEl.style.transform = `rotate(${-telemetry.rollDeg}deg)`;
    this.pitchLadderEl.style.transform = `translateY(${telemetry.pitchDeg * pixelsPerPitchDegree}px)`;
    this.bankPointerEl.style.transform = `rotate(${Math.max(-60, Math.min(60, -telemetry.rollDeg))}deg)`;

    this.aoaEl.textContent = `${telemetry.aoaDeg.toFixed(1)}°`;
    this.gLoadEl.textContent = telemetry.gLoad.toFixed(1);
    this.pitchDegEl.textContent = `${Math.round(telemetry.pitchDeg)}°`;

    if (telemetry.isStalling) {
      this.stallBannerEl.textContent = 'STALL — NOSE DOWN';
      this.stallBannerEl.className = 'hud-stall-banner critical';
    } else if (telemetry.stallWarning) {
      this.stallBannerEl.textContent = 'STALL WARNING';
      this.stallBannerEl.className = 'hud-stall-banner warning';
    } else {
      this.stallBannerEl.className = 'hud-stall-banner';
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
