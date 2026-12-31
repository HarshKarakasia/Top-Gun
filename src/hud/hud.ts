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
  private readonly machEl: HTMLElement;
  private readonly stallBannerEl: HTMLElement;
  private readonly toastEl: HTMLElement;

  // Debug overlay elements
  private readonly debugEl: HTMLElement;
  private readonly dbgAoaEl: HTMLElement;
  private readonly dbgCritAoaEl: HTMLElement;
  private readonly dbgWarnAoaEl: HTMLElement;
  private readonly dbgStallEl: HTMLElement;
  private readonly dbgMachEl: HTMLElement;
  private readonly dbgClCdEl: HTMLElement;
  private readonly dbgSpoolEl: HTMLElement;
  private readonly dbgThrustEl: HTMLElement;
  private readonly dbgHealthEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly pillGearEl: HTMLElement;
  private readonly pillFlapsEl: HTMLElement;
  private readonly pillBrkEl: HTMLElement;
  private readonly pillParkEl: HTMLElement;
  private readonly pillAirbrakeEl: HTMLElement;
  private readonly pillLimEl: HTMLElement;
  private readonly pillAbEl: HTMLElement;

  private debugVisible = true;
  private toastTimer = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer';
    this.root.innerHTML = `
      <div class="hud-badge">
        <strong>${GAME_CONFIG.projectName}</strong>
        <span>M2 · OPEN WORLD</span>
        <span data-el="fps">60 FPS</span>
      </div>

      <div class="hud-heading" aria-label="Heading indicator">
        <div class="hud-heading-readout" data-el="heading">000°</div>
        <div class="hud-heading-window">
          <div class="hud-heading-strip" data-el="headingStrip">${buildHeadingTicks()}</div>
          <div class="hud-heading-caret"></div>
        </div>
      </div>

      <div class="hud-debug" data-el="debug">
        <div class="hud-debug-title">FLIGHT DEBUG · F3</div>
        <div class="hud-debug-row"><span>AoA</span><strong data-el="dbgAoa">0.0°</strong></div>
        <div class="hud-debug-row"><span>Crit AoA</span><strong data-el="dbgCritAoa">17.5°</strong></div>
        <div class="hud-debug-row"><span>Warn AoA</span><strong data-el="dbgWarnAoa">14.5°</strong></div>
        <div class="hud-debug-row"><span>Stall</span><strong data-el="dbgStall">CLEAR</strong></div>
        <div class="hud-debug-row"><span>Mach</span><strong data-el="dbgMach">0.48</strong></div>
        <div class="hud-debug-row"><span>Cl / Cd</span><strong data-el="dbgClCd">0.24 / 0.06</strong></div>
        <div class="hud-debug-row"><span>Spool</span><strong data-el="dbgSpool">68%</strong></div>
        <div class="hud-debug-row"><span>Thrust</span><strong data-el="dbgThrust">40 kN</strong></div>
        <div class="hud-debug-row"><span>Airframe</span><strong data-el="dbgHealth">100%</strong></div>
        <div class="hud-systems">
          <span class="hud-sys-pill" data-el="pillGear">GEAR</span>
          <span class="hud-sys-pill" data-el="pillFlaps">FLAP</span>
          <span class="hud-sys-pill" data-el="pillAirbrake">SPDB</span>
          <span class="hud-sys-pill" data-el="pillBrk">BRK</span>
          <span class="hud-sys-pill" data-el="pillPark">PARK</span>
          <span class="hud-sys-pill" data-el="pillLim">FBW</span>
          <span class="hud-sys-pill" data-el="pillAb">AB</span>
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
          <div class="hud-readout-value" data-el="speedKt">321</div>
          <div class="hud-readout-sub"><span data-el="speedMs">165</span> m/s · KT</div>
        </div>
        <div class="hud-throttle-group" aria-label="Throttle">
          <div class="hud-throttle-meta">
            <span>THR</span>
            <strong data-el="throttlePct">56%</strong>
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
        <span>M <strong data-el="mach">0.49</strong></span>
      </div>

      <div class="hud-controls">
        <span><kbd>W</kbd><kbd>S</kbd>Pitch</span>
        <span><kbd>A</kbd><kbd>D</kbd>Roll</span>
        <span><kbd>Q</kbd><kbd>E</kbd>Yaw</span>
        <span><kbd>Shift</kbd><kbd>Ctrl</kbd>Thr</span>
        <span><kbd>B</kbd>Brake</span>
        <span><kbd>P</kbd>Park</span>
        <span><kbd>G</kbd>Gear</span>
        <span><kbd>F</kbd>Flaps</span>
        <span><kbd>X</kbd>Airbrk</span>
        <span><kbd>L</kbd>FBW</span>
        <span><kbd>C</kbd>Cam</span>
        <span><kbd>T</kbd>SurfTest</span>
        <span><kbd>Num</kbd>/Drag</span>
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
    this.machEl = query('mach');
    this.stallBannerEl = query('stallBanner');
    this.toastEl = query('toast');

    this.debugEl = query('debug');
    this.dbgAoaEl = query('dbgAoa');
    this.dbgCritAoaEl = query('dbgCritAoa');
    this.dbgWarnAoaEl = query('dbgWarnAoa');
    this.dbgStallEl = query('dbgStall');
    this.dbgMachEl = query('dbgMach');
    this.dbgClCdEl = query('dbgClCd');
    this.dbgSpoolEl = query('dbgSpool');
    this.dbgThrustEl = query('dbgThrust');
    this.dbgHealthEl = query('dbgHealth');
    this.fpsEl = query('fps');
    this.pillGearEl = query('pillGear');
    this.pillFlapsEl = query('pillFlaps');
    this.pillAirbrakeEl = query('pillAirbrake');
    this.pillBrkEl = query('pillBrk');
    this.pillParkEl = query('pillPark');
    this.pillLimEl = query('pillLim');
    this.pillAbEl = query('pillAb');
  }

  toggleDebug(): void {
    this.debugVisible = !this.debugVisible;
    this.debugEl.classList.toggle('hidden', !this.debugVisible);
  }

  showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.toastTimer = 1.4;
  }

  update(telemetry: FlightTelemetry, dt: number, fps = 60): void {
    const { knotsPerMeterPerSec, feetPerMeter, pixelsPerPitchDegree, headingPixelsPerDegree } =
      GAME_CONFIG.hud;

    const speedKt = telemetry.speed * knotsPerMeterPerSec;
    this.speedKtEl.textContent = String(Math.round(speedKt));
    this.speedMsEl.textContent = String(Math.round(telemetry.speed));
    this.fpsEl.textContent = `${Math.round(fps)} FPS`;

    const altM = Math.max(0, telemetry.altitude);
    this.altMEl.textContent = String(Math.round(altM));
    this.altFtEl.textContent = String(Math.round(altM * feetPerMeter));

    const vsSign = telemetry.verticalSpeed >= 0 ? '+' : '';
    this.vsEl.textContent = `${vsSign}${telemetry.verticalSpeed.toFixed(1)}`;

    this.headingEl.textContent = `${padHeading(telemetry.headingDeg)}°`;
    this.headingStripEl.style.transform = `translateX(${-telemetry.headingDeg * headingPixelsPerDegree}px)`;

    const thrPct = Math.round(telemetry.throttle * 100);
    this.throttlePctEl.textContent = telemetry.afterburner > 0.05 ? `${thrPct}% AB` : `${thrPct}%`;
    this.throttleFillEl.style.height = `${thrPct}%`;
    this.throttleFillEl.classList.toggle(
      'high',
      telemetry.throttle > GAME_CONFIG.physics.afterburnerThreshold,
    );

    this.pitchWorldEl.style.transform = `rotate(${-telemetry.rollDeg}deg)`;
    this.pitchLadderEl.style.transform = `translateY(${telemetry.pitchDeg * pixelsPerPitchDegree}px)`;
    this.bankPointerEl.style.transform = `rotate(${Math.max(-60, Math.min(60, -telemetry.rollDeg))}deg)`;

    this.aoaEl.textContent = `${telemetry.aoaDeg.toFixed(1)}°`;
    this.gLoadEl.textContent = telemetry.gLoad.toFixed(1);
    this.machEl.textContent = telemetry.mach.toFixed(2);

    if (telemetry.crashed) {
      this.stallBannerEl.textContent = `CRASHED — PRESS R`;
      this.stallBannerEl.className = 'hud-stall-banner critical';
    } else if (telemetry.isStalling) {
      this.stallBannerEl.textContent = 'STALL';
      this.stallBannerEl.className = 'hud-stall-banner critical';
    } else if (telemetry.stallWarning) {
      this.stallBannerEl.textContent = 'STALL WARNING';
      this.stallBannerEl.className = 'hud-stall-banner warning';
    } else {
      this.stallBannerEl.className = 'hud-stall-banner';
    }

    if (this.debugVisible) {
      this.dbgAoaEl.textContent = `${telemetry.aoaDeg.toFixed(1)}°`;
      this.dbgAoaEl.className = telemetry.isStalling
        ? 'crit'
        : telemetry.stallWarning
          ? 'warn'
          : '';
      this.dbgCritAoaEl.textContent = `${telemetry.criticalAoaDeg.toFixed(1)}°`;
      this.dbgWarnAoaEl.textContent = `${telemetry.stallWarningAoaDeg.toFixed(1)}°`;

      if (telemetry.crashed) {
        this.dbgStallEl.textContent = 'CRASHED';
        this.dbgStallEl.className = 'crit';
      } else if (telemetry.isStalling) {
        this.dbgStallEl.textContent = 'STALL';
        this.dbgStallEl.className = 'crit';
      } else if (telemetry.stallWarning) {
        this.dbgStallEl.textContent = 'WARNING';
        this.dbgStallEl.className = 'warn';
      } else {
        this.dbgStallEl.textContent = 'CLEAR';
        this.dbgStallEl.className = '';
      }

      this.dbgMachEl.textContent = telemetry.mach.toFixed(2);
      this.dbgClCdEl.textContent = `${telemetry.cl.toFixed(2)} / ${telemetry.cd.toFixed(3)}`;
      this.dbgSpoolEl.textContent = `${Math.round(telemetry.spool * 100)}%`;
      this.dbgThrustEl.textContent = `${(telemetry.thrustN / 1000).toFixed(1)} kN`;
      this.dbgHealthEl.textContent = `${Math.round(telemetry.health)}%`;
      this.dbgHealthEl.className = telemetry.health <= 30 ? 'crit' : telemetry.health < 80 ? 'warn' : '';

      const flapLabels = ['UP', 'TO', 'LDG'];
      this.pillFlapsEl.textContent = `FLAP ${flapLabels[telemetry.flapsMode] ?? 'UP'}`;
      this.pillGearEl.classList.toggle('active', telemetry.gearDeployed || telemetry.gearTransition > 0.05);
      this.pillFlapsEl.classList.toggle('active', telemetry.flapsMode > 0 || telemetry.flapsTransition > 0.05);
      this.pillAirbrakeEl.classList.toggle('active', telemetry.airbrakeDeployed || telemetry.airbrakeTransition > 0.05);
      this.pillBrkEl.classList.toggle('active', telemetry.wheelBrakeActive);
      this.pillBrkEl.textContent = telemetry.antiSkidActive ? 'ABS' : 'BRK';
      this.pillParkEl.classList.toggle('ab', telemetry.parkingBrakeActive);
      this.pillLimEl.classList.toggle('active', telemetry.aoaLimiterEnabled);
      this.pillAbEl.classList.toggle('ab', telemetry.afterburner > 0.05);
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
