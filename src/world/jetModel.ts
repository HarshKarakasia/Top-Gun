import * as THREE from 'three';

export interface JetVisualState {
  spool: number;
  afterburner: number;
  gearTransition: number;
  flapsTransition: number;
  airbrakeTransition: number;
  aileronDeflection: number; // -1..1 (+1 = roll right)
  elevatorDeflection: number; // -1..1 (+1 = pitch up)
  rudderDeflection: number; // -1..1 (+1 = yaw right)
  cockpitMode: boolean;
}

export interface JetVisual {
  group: THREE.Group;
  update(state: JetVisualState, timeSec: number): void;
  dispose(): void;
}

/**
 * Helper to create a swept wing / stabilizer BufferGeometry with a smooth
 * airfoil cross-section (rounded leading edge, sharp trailing edge).
 */
function createAirfoilSurfaceGeometry(opts: {
  rootX: number;
  tipX: number;
  rootLeadZ: number;
  rootChord: number;
  tipLeadZ: number;
  tipChord: number;
  rootThickness: number;
  tipThickness: number;
  spanSegments?: number;
  chordSegments?: number;
}): THREE.BufferGeometry {
  const spanSegs = opts.spanSegments ?? 6;
  const chordSegs = opts.chordSegments ?? 18;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // NACA-style symmetric/slightly cambered thickness distribution (sharp trailing edge!)
  const profilePoint = (t: number, isUpper: boolean): { u: number; y: number } => {
    // Cosine spacing concentrates segments on the rounded leading edge
    const u = 0.5 * (1 - Math.cos(t * Math.PI));
    const halfT =
      5 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
    const camber = 0.018 * 4 * u * (1 - u);
    const y = camber + (isUpper ? halfT : -halfT * 0.72);
    return { u, y };
  };

  // Build separate upper and lower sheets so the trailing edge stays crisp/sharp
  const buildSheet = (isUpper: boolean): void => {
    const baseVertex = positions.length / 3;
    const rowLen = chordSegs + 1;

    for (let s = 0; s <= spanSegs; s++) {
      const sv = s / spanSegs;
      const x = THREE.MathUtils.lerp(opts.rootX, opts.tipX, sv);
      const leadZ = THREE.MathUtils.lerp(opts.rootLeadZ, opts.tipLeadZ, sv);
      const chord = THREE.MathUtils.lerp(opts.rootChord, opts.tipChord, sv);
      const thick = THREE.MathUtils.lerp(opts.rootThickness, opts.tipThickness, sv);

      for (let c = 0; c <= chordSegs; c++) {
        const tv = c / chordSegs;
        const { u, y } = profilePoint(tv, isUpper);
        positions.push(x, y * thick, leadZ + u * chord);
        uvs.push(sv, u);
      }
    }

    for (let s = 0; s < spanSegs; s++) {
      for (let c = 0; c < chordSegs; c++) {
        const a = baseVertex + s * rowLen + c;
        const b = a + rowLen;
        const cIdx = b + 1;
        const d = a + 1;
        if (isUpper) {
          indices.push(a, d, b, b, d, cIdx);
        } else {
          indices.push(a, b, d, b, cIdx, d);
        }
      }
    }
  };

  buildSheet(true);
  buildSheet(false);

  // Close wingtip cap so silhouette is solid from every angle
  const tipBase = positions.length / 3;
  const leadZ = opts.tipLeadZ;
  const chord = opts.tipChord;
  const thick = opts.tipThickness;
  const ringPts = 12;
  for (let i = 0; i < ringPts; i++) {
    const tv = i / (ringPts - 1);
    const up = profilePoint(tv, true);
    const lo = profilePoint(tv, false);
    positions.push(opts.tipX, up.y * thick, leadZ + up.u * chord);
    uvs.push(1, up.u);
    positions.push(opts.tipX, lo.y * thick, leadZ + lo.u * chord);
    uvs.push(1, lo.u);
  }
  for (let i = 0; i < ringPts - 1; i++) {
    const a = tipBase + i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth rounded fighter jet model with separate hinged flaps, ailerons,
 * elevators, twin rudders, dorsal airbrake, landing gear, and cockpit frame.
 *
 * Right-hand rule hinge sign conventions (forward = -Z, up = +Y, right = +X):
 * - Around +X (trailing edges at +Z): +rotation.x = trailing edge DOWN, -rotation.x = UP.
 * - Around +Y (rudder trailing edge at +Z): +rotation.y = trailing edge RIGHT.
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
    new THREE.MeshStandardMaterial({ color: 0xc2cbd4, metalness: 0.52, roughness: 0.34 }),
  );
  const darkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x353f4b, metalness: 0.62, roughness: 0.42 }),
  );
  const surfaceMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x9aa4b0, metalness: 0.42, roughness: 0.38 }),
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe05a2b, metalness: 0.25, roughness: 0.42 }),
  );
  const nozzleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2a2f36, metalness: 0.78, roughness: 0.35 }),
  );
  const canopyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x204766,
      emissive: 0x091e30,
      emissiveIntensity: 0.55,
      metalness: 0.9,
      roughness: 0.1,
    }),
  );
  const frameMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1b2128, metalness: 0.65, roughness: 0.48 }),
  );
  const panelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x182126,
      emissive: 0x091f1a,
      emissiveIntensity: 0.7,
      roughness: 0.65,
    }),
  );
  const screenMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x2be38a }));

  // 1. Curved lofted fuselage + sleek nose cone (LatheGeometry rotated onto Z axis)
  const fuselageProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -7.45), // nose tip
    new THREE.Vector2(0.16, -6.9),
    new THREE.Vector2(0.38, -5.85),
    new THREE.Vector2(0.60, -4.6), // radome base
    new THREE.Vector2(0.76, -3.3),
    new THREE.Vector2(0.88, -2.0), // cockpit shoulder
    new THREE.Vector2(0.95, -0.6),
    new THREE.Vector2(0.92, 0.9), // subtle area-rule waist
    new THREE.Vector2(0.96, 2.2),
    new THREE.Vector2(0.86, 3.35),
    new THREE.Vector2(0.72, 3.95),
    new THREE.Vector2(0.55, 4.15),
    new THREE.Vector2(0.01, 4.15),
  ];
  const fuselageGeo = trackGeo(new THREE.LatheGeometry(fuselageProfile, 32));
  // Lathe revolves around +Y; rotateX(+PI/2) puts local -Y at -Z (forward)
  fuselageGeo.rotateX(Math.PI / 2);
  fuselageGeo.scale(1.18, 0.76, 1.0); // blended wide fighter body
  fuselageGeo.computeVertexNormals();
  const fuselage = new THREE.Mesh(fuselageGeo, hullMat);
  fuselage.castShadow = true;
  group.add(fuselage);

  // Dark radar nose cone cap
  const radomeProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -7.48),
    new THREE.Vector2(0.16, -6.9),
    new THREE.Vector2(0.39, -5.85),
    new THREE.Vector2(0.61, -4.6),
  ];
  const radomeGeo = trackGeo(new THREE.LatheGeometry(radomeProfile, 32));
  radomeGeo.rotateX(Math.PI / 2);
  radomeGeo.scale(1.18, 0.76, 1.0);
  radomeGeo.computeVertexNormals();
  group.add(new THREE.Mesh(radomeGeo, darkMat));

  // Smooth rounded spine fairing behind canopy
  const spineGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.48, 4.4, 20));
  spineGeo.rotateX(Math.PI / 2);
  spineGeo.scale(1.15, 0.58, 1.0);
  const spine = new THREE.Mesh(spineGeo, hullMat);
  spine.position.set(0, 0.58, 1.65);
  group.add(spine);

  // Sculpted rounded side air intakes
  const intakeOuterGeo = trackGeo(new THREE.CylinderGeometry(0.46, 0.52, 3.8, 20));
  intakeOuterGeo.rotateX(Math.PI / 2);
  intakeOuterGeo.scale(0.86, 0.92, 1.0);
  const intakeHoleGeo = trackGeo(new THREE.CircleGeometry(0.36, 18));
  const intakeHoleMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x0b0e12 }));

  for (const side of [-1, 1]) {
    const intake = new THREE.Mesh(intakeOuterGeo, darkMat);
    intake.position.set(side * 1.02, -0.06, -0.85);
    group.add(intake);

    const hole = new THREE.Mesh(intakeHoleGeo, intakeHoleMat);
    hole.rotation.y = Math.PI; // face forward (-Z)
    hole.position.set(side * 1.02, -0.06, -2.76);
    hole.scale.set(0.85, 0.9, 1);
    group.add(hole);
  }

  // Smooth teardrop bubble canopy (hidden in cockpit view)
  const canopyGeo = trackGeo(new THREE.SphereGeometry(0.56, 28, 20));
  canopyGeo.scale(0.95, 0.86, 2.75);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.62, -1.8);
  group.add(canopy);

  // Cockpit interior frame & instrument panel (visible in cockpit mode)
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

  const bowGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.032, 0.82, 10));
  for (const side of [-1, 1]) {
    const frontBow = new THREE.Mesh(bowGeo, frameMat);
    frontBow.position.set(side * 0.44, 1.0, -2.38);
    frontBow.rotation.z = side * 0.22;
    frontBow.rotation.x = 0.28;
    cockpitGroup.add(frontBow);

    const rail = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.9, 10)), frameMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(side * 0.56, 0.72, -1.65);
    cockpitGroup.add(rail);
  }
  const arch = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.45, 0.03, 10, 20, Math.PI)), frameMat);
  arch.position.set(0, 0.95, -2.28);
  cockpitGroup.add(arch);
  cockpitGroup.visible = false;
  group.add(cockpitGroup);

  // 2. Smooth airfoil swept delta main wings (sharp trailing edge!)
  const wingGeo = trackGeo(
    createAirfoilSurfaceGeometry({
      rootX: 0.95,
      tipX: 5.75,
      rootLeadZ: -1.75,
      rootChord: 4.55,
      tipLeadZ: 1.85,
      tipChord: 1.25,
      rootThickness: 0.36,
      tipThickness: 0.11,
    }),
  );
  const rightWing = new THREE.Mesh(wingGeo, hullMat);
  rightWing.position.set(0, -0.02, 0.05);
  rightWing.castShadow = true;
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  group.add(leftWing);

  // Hinged trailing-edge FLAPS (inboard) — trailing edge extends toward +Z
  const flapGeo = trackGeo(new THREE.BoxGeometry(1.9, 0.065, 0.58));
  flapGeo.translate(0, 0, 0.29); // pivot on leading edge
  const flapPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 2.25, -0.05, 2.75);
    pivot.add(new THREE.Mesh(flapGeo, surfaceMat));
    group.add(pivot);
    flapPivots.push(pivot);
  }

  // Hinged trailing-edge AILERONS (outboard) — trailing edge extends toward +Z
  const aileronGeo = trackGeo(new THREE.BoxGeometry(1.7, 0.055, 0.48));
  aileronGeo.translate(0, 0, 0.24);
  const aileronPivots: { side: number; pivot: THREE.Group }[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 4.45, -0.04, 2.95);
    pivot.add(new THREE.Mesh(aileronGeo, accentMat));
    group.add(pivot);
    aileronPivots.push({ side, pivot });
  }

  // Dorsal spine AIRBRAKE panel (hinged at front edge, lifts UP/OUTWARD into airflow)
  const airbrakeGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.07, 1.55));
  airbrakeGeo.translate(0, 0, 0.775);
  const airbrakePivot = new THREE.Group();
  airbrakePivot.position.set(0, 0.78, 0.55);
  airbrakePivot.add(new THREE.Mesh(airbrakeGeo, accentMat));
  group.add(airbrakePivot);

  // Rounded wingtip missile rails & navigation lights
  const railGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 1.45, 14));
  railGeo.rotateX(Math.PI / 2);
  const navGeo = trackGeo(new THREE.SphereGeometry(0.095, 12, 10));
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, accentMat);
    rail.position.set(side * 5.82, -0.02, 2.5);
    group.add(rail);

    const nav = new THREE.Mesh(
      navGeo,
      trackMat(new THREE.MeshBasicMaterial({ color: side === -1 ? 0xff3b30 : 0x34c759 })),
    );
    nav.position.set(side * 5.82, -0.02, 1.76);
    group.add(nav);
  }

  // 3. Smooth airfoil horizontal tailplanes (all-moving ELEVATORS)
  const tailGeo = trackGeo(
    createAirfoilSurfaceGeometry({
      rootX: 0.78,
      tipX: 3.15,
      rootLeadZ: -0.7,
      rootChord: 1.85,
      tipLeadZ: 0.55,
      tipChord: 0.78,
      rootThickness: 0.16,
      tipThickness: 0.06,
      spanSegments: 4,
      chordSegments: 14,
    }),
  );
  const elevatorPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.06, 3.35);
    const tailMesh = new THREE.Mesh(tailGeo, darkMat);
    if (side === -1) tailMesh.scale.x = -1;
    pivot.add(tailMesh);
    group.add(pivot);
    elevatorPivots.push(pivot);
  }

  // 4. Twin canted swept vertical stabilizers with hinged RUDDERS
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.85, 0);
  finShape.lineTo(1.48, 2.15);
  finShape.lineTo(0.75, 2.15);
  finShape.closePath();

  const finExtrude = trackGeo(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
    }),
  );
  finExtrude.rotateY(-Math.PI / 2);
  finExtrude.translate(0.04, 0, 0);

  const rudderGeo = trackGeo(new THREE.BoxGeometry(0.075, 1.75, 0.44));
  rudderGeo.translate(0, 0.875, 0.22); // trailing edge extends toward +Z
  const rudderPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(finExtrude, hullMat);
    fin.position.set(side * 0.94, 0.36, 2.28);
    fin.rotation.z = -side * 0.24;
    fin.castShadow = true;
    group.add(fin);

    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 0.14, 1.74);
    rudderPivot.add(new THREE.Mesh(rudderGeo, accentMat));
    fin.add(rudderPivot);
    rudderPivots.push(rudderPivot);

    const finCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.22, 0.78)), accentMat);
    finCap.position.set(side * 1.46, 2.48, 3.38);
    finCap.rotation.z = -side * 0.24;
    group.add(finCap);
  }

  // 5. High-segment cylindrical twin engine nozzles + exhaust glow
  const nozzleOuterGeo = trackGeo(new THREE.CylinderGeometry(0.45, 0.37, 1.05, 28));
  nozzleOuterGeo.rotateX(Math.PI / 2);
  const nozzleInnerGeo = trackGeo(new THREE.CircleGeometry(0.32, 24));
  const nozzleInnerMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x161210 }));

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

  const outerFlameGeo = trackGeo(new THREE.ConeGeometry(0.33, 3.4, 20));
  outerFlameGeo.translate(0, 1.7, 0);
  outerFlameGeo.rotateX(Math.PI / 2);

  const innerFlameGeo = trackGeo(new THREE.ConeGeometry(0.19, 1.9, 18));
  innerFlameGeo.translate(0, 0.95, 0);
  innerFlameGeo.rotateX(Math.PI / 2);

  const outerFlames: THREE.Mesh[] = [];
  const innerFlames: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const nozzle = new THREE.Mesh(nozzleOuterGeo, nozzleMat);
    nozzle.position.set(side * 0.48, -0.02, 4.18);
    group.add(nozzle);

    const interior = new THREE.Mesh(nozzleInnerGeo, nozzleInnerMat);
    interior.position.set(side * 0.48, -0.02, 4.71);
    group.add(interior);

    const outer = new THREE.Mesh(outerFlameGeo, flameMat);
    outer.position.set(side * 0.48, -0.02, 4.65);
    group.add(outer);
    outerFlames.push(outer);

    const inner = new THREE.Mesh(innerFlameGeo, coreMat);
    inner.position.set(side * 0.48, -0.02, 4.62);
    group.add(inner);
    innerFlames.push(inner);
  }

  // 6. Retractable tricycle landing gear (nose + twin main struts/wheels)
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e2226, metalness: 0.1, roughness: 0.88 }),
  );
  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.075, 1.38, 14));
  const noseWheelGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 20));
  noseWheelGeo.rotateZ(Math.PI / 2);
  const mainWheelGeo = trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 20));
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

      // Retractable landing gear (pivots aft into belly bay)
      const retractAngle = (1 - g) * (Math.PI * 0.52);
      for (const pivot of gearPivots) {
        pivot.rotation.x = retractAngle;
        pivot.visible = g > 0.02;
      }

      // CORRECTED HINGE SIGNS (right-hand rule around +X and +Y, trailing edge at +Z):
      // Flaps extend: trailing edge DOWN (+rotation.x)
      const flapAngle = THREE.MathUtils.clamp(state.flapsTransition, 0, 1) * 0.66;
      for (const fp of flapPivots) {
        fp.rotation.x = flapAngle;
      }

      // Airbrake opens: trailing edge UP/OUTWARD into airflow (-rotation.x)
      airbrakePivot.rotation.x = -THREE.MathUtils.clamp(state.airbrakeTransition, 0, 1) * 0.96;

      // Roll right (+1): right aileron UP (-rotation.x), left aileron DOWN (+rotation.x)
      for (const { side, pivot } of aileronPivots) {
        pivot.rotation.x = -state.aileronDeflection * side * 0.38;
      }

      // Pull up (+1): elevator trailing edge UP (-rotation.x)
      for (const ep of elevatorPivots) {
        ep.rotation.x = -state.elevatorDeflection * 0.42;
      }

      // Yaw right (+1): rudder trailing edge RIGHT (+rotation.y)
      for (const rp of rudderPivots) {
        rp.rotation.y = state.rudderDeflection * 0.38;
      }
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
