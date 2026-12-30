import * as THREE from 'three';

export interface JetVisualState {
  spool: number;
  afterburner: number;
  gearTransition: number;
  flapsTransition: number;
  airbrakeTransition: number;
  aileronDeflection: number; // -1..1
  elevatorDeflection: number; // -1..1
  rudderDeflection: number; // -1..1
  cockpitMode: boolean;
}

export interface JetVisual {
  group: THREE.Group;
  update(state: JetVisualState, timeSec: number): void;
  dispose(): void;
}

/**
 * Stylized placeholder fighter jet constructed from simple geometric shapes,
 * with hinged flaps, ailerons, elevators, rudders, dorsal airbrake, retractable
 * tricycle landing gear, and a cockpit canopy frame + instrument panel.
 * Local forward is -Z, up is +Y, right is +X to match flight physics.
 */
export function createPlaceholderJet(): JetVisual {
  const group = new THREE.Group();
  group.name = 'fighter-jet';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const hullMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xbec7d1, metalness: 0.45, roughness: 0.42 }),
  );
  const darkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b4552, metalness: 0.55, roughness: 0.5 }),
  );
  const surfaceMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x8f99a6, metalness: 0.35, roughness: 0.48 }),
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe05a2b, metalness: 0.25, roughness: 0.45 }),
  );
  const canopyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x264d6b,
      emissive: 0x0b2235,
      emissiveIntensity: 0.6,
      metalness: 0.85,
      roughness: 0.14,
    }),
  );
  const frameMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1d2329, metalness: 0.6, roughness: 0.55 }),
  );
  const panelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x182126,
      emissive: 0x091f1a,
      emissiveIntensity: 0.7,
      roughness: 0.65,
    }),
  );
  const screenMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0x2be38a }),
  );

  // Main fuselage (along Z axis)
  const fuselage = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.7, 0.95, 7.6)), hullMat);
  fuselage.position.set(0, 0, 0.1);
  fuselage.castShadow = true;
  group.add(fuselage);

  // Tapered upper spine
  const spine = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.45, 5.2)), hullMat);
  spine.position.set(0, 0.6, 0.85);
  spine.castShadow = true;
  group.add(spine);

  // Nose cone (pointing toward -Z)
  const noseGeo = trackGeo(new THREE.ConeGeometry(0.68, 3.6, 12));
  noseGeo.rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, darkMat);
  nose.position.set(0, -0.05, -5.45);
  nose.castShadow = true;
  group.add(nose);

  // Side air intakes
  const intakeGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.68, 3.1));
  for (const side of [-1, 1]) {
    const intake = new THREE.Mesh(intakeGeo, darkMat);
    intake.position.set(side * 1.12, -0.08, -1.2);
    intake.castShadow = true;
    group.add(intake);
  }

  // External tinted bubble canopy (hidden in cockpit mode so interior view stays clear)
  const canopyGeo = trackGeo(new THREE.CapsuleGeometry(0.48, 1.8, 6, 12));
  canopyGeo.rotateX(Math.PI / 2);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.72, -1.65);
  canopy.scale.set(1, 0.78, 1);
  group.add(canopy);

  // Cockpit interior frame & instrument panel (shown in cockpit mode)
  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'cockpit-interior';
  const dash = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.05, 0.36, 0.48)), panelMat);
  dash.position.set(0, 0.64, -2.55);
  cockpitGroup.add(dash);

  const mfdGeo = trackGeo(new THREE.PlaneGeometry(0.24, 0.16));
  for (const xOff of [-0.28, 0.28]) {
    const mfd = new THREE.Mesh(mfdGeo, screenMat);
    mfd.position.set(xOff, 0.66, -2.3);
    cockpitGroup.add(mfd);
  }
  const hudGlass = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.32, 0.24)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x62ffb2,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
      }),
    ),
  );
  hudGlass.position.set(0, 0.96, -2.42);
  hudGlass.rotation.x = -0.35;
  cockpitGroup.add(hudGlass);

  // Left & right canopy bow struts
  const bowGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.78, 0.065));
  for (const side of [-1, 1]) {
    const frontBow = new THREE.Mesh(bowGeo, frameMat);
    frontBow.position.set(side * 0.44, 1.0, -2.38);
    frontBow.rotation.z = side * 0.22;
    frontBow.rotation.x = 0.28;
    cockpitGroup.add(frontBow);

    const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.08, 1.9)), frameMat);
    rail.position.set(side * 0.56, 0.72, -1.65);
    cockpitGroup.add(rail);
  }
  const arch = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.06, 0.07)), frameMat);
  arch.position.set(0, 1.38, -2.26);
  cockpitGroup.add(arch);
  cockpitGroup.visible = false;
  group.add(cockpitGroup);

  // Swept delta main wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.8, -1.8);
  wingShape.lineTo(5.6, 2.2);
  wingShape.lineTo(5.6, 3.1);
  wingShape.lineTo(0.8, 2.8);
  wingShape.closePath();

  const wingExtrude = trackGeo(
    new THREE.ExtrudeGeometry(wingShape, { depth: 0.14, bevelEnabled: false }),
  );
  wingExtrude.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingExtrude, hullMat);
  rightWing.position.set(0, -0.04, 0.25);
  rightWing.castShadow = true;
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  group.add(leftWing);

  // Hinged trailing-edge FLAPS (inboard)
  const flapGeo = trackGeo(new THREE.BoxGeometry(1.9, 0.08, 0.55));
  flapGeo.translate(0, 0, 0.275); // pivot on leading edge
  const flapPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 2.15, -0.1, 2.88);
    pivot.add(new THREE.Mesh(flapGeo, surfaceMat));
    group.add(pivot);
    flapPivots.push(pivot);
  }

  // Hinged trailing-edge AILERONS (outboard)
  const aileronGeo = trackGeo(new THREE.BoxGeometry(1.7, 0.075, 0.48));
  aileronGeo.translate(0, 0, 0.24);
  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 4.35, -0.1, 3.04);
    pivot.add(new THREE.Mesh(aileronGeo, accentMat));
    group.add(pivot);
    aileronPivots.push({ side, pivot });
  }

  // Dorsal spine AIRBRAKE panel (hinged at front edge, opens upward)
  const airbrakeGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.08, 1.55));
  airbrakeGeo.translate(0, 0, 0.775);
  const airbrakePivot = new THREE.Group();
  airbrakePivot.position.set(0, 0.85, 0.45);
  airbrakePivot.add(new THREE.Mesh(airbrakeGeo, accentMat));
  group.add(airbrakePivot);

  // Orange squadron wingtip stripes & navigation lights
  const tipGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.2, 1.1));
  for (const side of [-1, 1]) {
    const tip = new THREE.Mesh(tipGeo, accentMat);
    tip.position.set(side * 5.65, -0.1, 2.85);
    group.add(tip);
  }
  const navGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 8));
  const portLight = new THREE.Mesh(navGeo, trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 })));
  portLight.position.set(-5.78, -0.08, 2.65);
  group.add(portLight);
  const starboardLight = new THREE.Mesh(
    navGeo,
    trackMat(new THREE.MeshBasicMaterial({ color: 0x34c759 })),
  );
  starboardLight.position.set(5.78, -0.08, 2.65);
  group.add(starboardLight);

  // Hinged horizontal tailplanes (ELEVATORS)
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0.7, 0);
  tailShape.lineTo(2.9, 1.25);
  tailShape.lineTo(2.9, 1.85);
  tailShape.lineTo(0.7, 1.7);
  tailShape.closePath();

  const tailExtrude = trackGeo(
    new THREE.ExtrudeGeometry(tailShape, { depth: 0.1, bevelEnabled: false }),
  );
  tailExtrude.rotateX(Math.PI / 2);

  const elevatorPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.06, 3.25);
    const tailMesh = new THREE.Mesh(tailExtrude, darkMat);
    tailMesh.position.set(0, 0, -0.6);
    if (side === -1) tailMesh.scale.x = -1;
    pivot.add(tailMesh);
    group.add(pivot);
    elevatorPivots.push(pivot);
  }

  // Twin canted vertical stabilizers with hinged RUDDERS
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.85, 0);
  finShape.lineTo(1.5, 2.0);
  finShape.lineTo(0.7, 2.0);
  finShape.closePath();

  const finExtrude = trackGeo(
    new THREE.ExtrudeGeometry(finShape, { depth: 0.1, bevelEnabled: false }),
  );
  finExtrude.rotateY(-Math.PI / 2);
  finExtrude.translate(0.05, 0, 0);

  const rudderGeo = trackGeo(new THREE.BoxGeometry(0.08, 1.65, 0.42));
  rudderGeo.translate(0, 0.825, 0.21);
  const rudderPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(finExtrude, hullMat);
    fin.position.set(side * 0.92, 0.42, 2.3);
    fin.rotation.z = -side * 0.24;
    fin.castShadow = true;
    group.add(fin);

    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 0.12, 1.78);
    rudderPivot.add(new THREE.Mesh(rudderGeo, accentMat));
    fin.add(rudderPivot);
    rudderPivots.push(rudderPivot);

    const finCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.26, 0.86)), accentMat);
    finCap.position.set(side * 1.4, 2.34, 3.4);
    finCap.rotation.z = -side * 0.24;
    group.add(finCap);
  }

  // Twin engine nozzles + dynamic afterburner glow cones
  const nozzleGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.36, 0.95, 12));
  nozzleGeo.rotateX(Math.PI / 2);

  const flameMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffaa33,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const coreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xdff5ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  const outerFlameGeo = trackGeo(new THREE.ConeGeometry(0.32, 3.2, 10));
  outerFlameGeo.translate(0, 1.6, 0);
  outerFlameGeo.rotateX(Math.PI / 2);

  const innerFlameGeo = trackGeo(new THREE.ConeGeometry(0.18, 1.8, 10));
  innerFlameGeo.translate(0, 0.9, 0);
  innerFlameGeo.rotateX(Math.PI / 2);

  const outerFlames: THREE.Mesh[] = [];
  const innerFlames: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const nozzle = new THREE.Mesh(nozzleGeo, darkMat);
    nozzle.position.set(side * 0.48, -0.02, 4.15);
    group.add(nozzle);

    const outer = new THREE.Mesh(outerFlameGeo, flameMat);
    outer.position.set(side * 0.48, -0.02, 4.55);
    group.add(outer);
    outerFlames.push(outer);

    const inner = new THREE.Mesh(innerFlameGeo, coreMat);
    inner.position.set(side * 0.48, -0.02, 4.52);
    group.add(inner);
    innerFlames.push(inner);
  }

  // Retractable tricycle landing gear (nose + twin main struts/wheels)
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e2226, metalness: 0.1, roughness: 0.88 }),
  );
  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 1.38, 8));
  const noseWheelGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12));
  noseWheelGeo.rotateZ(Math.PI / 2);
  const mainWheelGeo = trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 12));
  mainWheelGeo.rotateZ(Math.PI / 2);

  const gearPivots: THREE.Group[] = [];

  const noseGear = new THREE.Group();
  noseGear.position.set(0, -0.44, -3.15);
  const noseStrut = new THREE.Mesh(strutGeo, darkMat);
  noseStrut.position.set(0, -0.69, 0);
  noseGear.add(noseStrut);
  const noseWheel = new THREE.Mesh(noseWheelGeo, tireMat);
  noseWheel.position.set(0, -1.36, 0);
  noseGear.add(noseWheel);
  group.add(noseGear);
  gearPivots.push(noseGear);

  for (const side of [-1, 1]) {
    const mainGear = new THREE.Group();
    mainGear.position.set(side * 1.45, -0.44, 1.35);
    const strut = new THREE.Mesh(strutGeo, darkMat);
    strut.position.set(0, -0.69, 0);
    mainGear.add(strut);
    const wheel = new THREE.Mesh(mainWheelGeo, tireMat);
    wheel.position.set(0, -1.3, 0);
    mainGear.add(wheel);
    group.add(mainGear);
    gearPivots.push(mainGear);
  }

  return {
    group,
    update(state: JetVisualState, timeSec: number): void {
      const s = THREE.MathUtils.clamp(state.spool, 0, 1);
      const ab = THREE.MathUtils.clamp(state.afterburner, 0, 1);
      const g = THREE.MathUtils.clamp(state.gearTransition, 0, 1);

      canopy.visible = !state.cockpitMode;
      cockpitGroup.visible = state.cockpitMode;

      // Engine flame
      const flicker = 0.92 + Math.sin(timeSec * 48) * 0.08 + Math.cos(timeSec * 31) * 0.04;
      const lengthScale = (0.14 + s * 0.68 + ab * 1.15) * flicker;
      const widthScale = 0.58 + s * 0.25 + ab * 0.35;
      flameMat.opacity = 0.1 + s * 0.38 + ab * 0.5;
      coreMat.opacity = 0.12 + s * 0.28 + ab * 0.6;
      flameMat.color.setRGB(1.0, 0.52 + s * 0.18 + ab * 0.24, 0.16 + ab * 0.72);

      for (let i = 0; i < outerFlames.length; i++) {
        const outer = outerFlames[i];
        const inner = innerFlames[i];
        if (!outer || !inner) continue;
        outer.scale.set(widthScale, widthScale, lengthScale);
        inner.scale.set(widthScale * 0.85, widthScale * 0.85, lengthScale * 0.7);
        outer.visible = s > 0.05 || ab > 0.02;
        inner.visible = s > 0.12 || ab > 0.02;
      }

      // Retractable landing gear
      const retractAngle = (1 - g) * (Math.PI * 0.52);
      for (const pivot of gearPivots) {
        pivot.rotation.x = retractAngle;
        pivot.visible = g > 0.02;
      }

      // Flaps deflect downward up to ~38 deg
      const flapAngle = -THREE.MathUtils.clamp(state.flapsTransition, 0, 1) * 0.66;
      for (const fp of flapPivots) {
        fp.rotation.x = flapAngle;
      }

      // Dorsal airbrake opens upward up to ~55 deg
      airbrakePivot.rotation.x = THREE.MathUtils.clamp(state.airbrakeTransition, 0, 1) * 0.96;

      // Differential ailerons (~22 deg)
      for (const { side, pivot } of aileronPivots) {
        pivot.rotation.x = state.aileronDeflection * side * 0.38;
      }

      // Elevators (~24 deg)
      for (const ep of elevatorPivots) {
        ep.rotation.x = state.elevatorDeflection * 0.42;
      }

      // Twin rudders (~22 deg)
      for (const rp of rudderPivots) {
        rp.rotation.y = -state.rudderDeflection * 0.38;
      }
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
