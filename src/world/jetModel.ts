import * as THREE from 'three';

export interface JetVisual {
  group: THREE.Group;
  update(spool: number, afterburner: number, gearTransition: number, timeSec: number): void;
  dispose(): void;
}

/**
 * Stylized placeholder fighter jet constructed from simple geometric shapes.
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
    new THREE.MeshStandardMaterial({
      color: 0xbec7d1,
      metalness: 0.45,
      roughness: 0.42,
    }),
  );
  const darkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4552,
      metalness: 0.55,
      roughness: 0.5,
    }),
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe05a2b,
      metalness: 0.25,
      roughness: 0.45,
    }),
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

  // Tinted bubble canopy
  const canopyGeo = trackGeo(new THREE.CapsuleGeometry(0.48, 1.8, 6, 12));
  canopyGeo.rotateX(Math.PI / 2);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.72, -1.65);
  canopy.scale.set(1, 0.78, 1);
  group.add(canopy);

  // Swept delta main wings (extruded clean silhouette)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.8, -1.8);
  wingShape.lineTo(5.6, 2.2);
  wingShape.lineTo(5.6, 3.1);
  wingShape.lineTo(0.8, 2.8);
  wingShape.closePath();

  const wingExtrude = trackGeo(
    new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.14,
      bevelEnabled: false,
    }),
  );
  wingExtrude.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingExtrude, hullMat);
  rightWing.position.set(0, -0.04, 0.25);
  rightWing.castShadow = true;
  group.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  group.add(leftWing);

  // Orange squadron wingtip stripes
  const tipGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.2, 1.1));
  for (const side of [-1, 1]) {
    const tip = new THREE.Mesh(tipGeo, accentMat);
    tip.position.set(side * 5.65, -0.1, 2.85);
    group.add(tip);
  }

  // Wingtip navigation lights (red port / green starboard)
  const navGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 8));
  const portLight = new THREE.Mesh(
    navGeo,
    trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 })),
  );
  portLight.position.set(-5.78, -0.08, 2.65);
  group.add(portLight);

  const starboardLight = new THREE.Mesh(
    navGeo,
    trackMat(new THREE.MeshBasicMaterial({ color: 0x34c759 })),
  );
  starboardLight.position.set(5.78, -0.08, 2.65);
  group.add(starboardLight);

  // Horizontal tailplanes
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0.7, 0);
  tailShape.lineTo(2.9, 1.25);
  tailShape.lineTo(2.9, 1.85);
  tailShape.lineTo(0.7, 1.7);
  tailShape.closePath();

  const tailExtrude = trackGeo(
    new THREE.ExtrudeGeometry(tailShape, {
      depth: 0.1,
      bevelEnabled: false,
    }),
  );
  tailExtrude.rotateX(Math.PI / 2);

  const rightTail = new THREE.Mesh(tailExtrude, darkMat);
  rightTail.position.set(0, 0.06, 2.65);
  group.add(rightTail);

  const leftTail = rightTail.clone();
  leftTail.scale.x = -1;
  group.add(leftTail);

  // Twin canted vertical stabilizers
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.85, 0);
  finShape.lineTo(1.5, 2.0);
  finShape.lineTo(0.7, 2.0);
  finShape.closePath();

  const finExtrude = trackGeo(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.1,
      bevelEnabled: false,
    }),
  );
  finExtrude.rotateY(-Math.PI / 2);
  finExtrude.translate(0.05, 0, 0);

  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(finExtrude, hullMat);
    fin.position.set(side * 0.92, 0.42, 2.3);
    fin.rotation.z = -side * 0.24;
    fin.castShadow = true;
    group.add(fin);

    // Accent tip stripe on each vertical tail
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
    new THREE.MeshStandardMaterial({
      color: 0x1e2226,
      metalness: 0.1,
      roughness: 0.88,
    }),
  );
  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 1.35, 8));
  const noseWheelGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 12));
  noseWheelGeo.rotateZ(Math.PI / 2);
  const mainWheelGeo = trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 12));
  mainWheelGeo.rotateZ(Math.PI / 2);

  const gearPivots: THREE.Group[] = [];

  const noseGear = new THREE.Group();
  noseGear.position.set(0, -0.42, -3.15);
  const noseStrut = new THREE.Mesh(strutGeo, darkMat);
  noseStrut.position.set(0, -0.68, 0);
  noseGear.add(noseStrut);
  const noseWheel = new THREE.Mesh(noseWheelGeo, tireMat);
  noseWheel.position.set(0, -1.32, 0);
  noseGear.add(noseWheel);
  group.add(noseGear);
  gearPivots.push(noseGear);

  for (const side of [-1, 1]) {
    const mainGear = new THREE.Group();
    mainGear.position.set(side * 1.45, -0.4, 1.35);
    const strut = new THREE.Mesh(strutGeo, darkMat);
    strut.position.set(0, -0.68, 0);
    mainGear.add(strut);
    const wheel = new THREE.Mesh(mainWheelGeo, tireMat);
    wheel.position.set(0, -1.34, 0);
    mainGear.add(wheel);
    group.add(mainGear);
    gearPivots.push(mainGear);
  }

  return {
    group,
    update(spool: number, afterburner: number, gearTransition: number, timeSec: number): void {
      const s = THREE.MathUtils.clamp(spool, 0, 1);
      const ab = THREE.MathUtils.clamp(afterburner, 0, 1);
      const g = THREE.MathUtils.clamp(gearTransition, 0, 1);

      const flicker = 0.92 + Math.sin(timeSec * 48) * 0.08 + Math.cos(timeSec * 31) * 0.04;
      const lengthScale = (0.14 + s * 0.68 + ab * 1.15) * flicker;
      const widthScale = 0.58 + s * 0.25 + ab * 0.35;
      flameMat.opacity = 0.1 + s * 0.38 + ab * 0.5;
      coreMat.opacity = 0.12 + s * 0.28 + ab * 0.6;

      // Amber dry core glow -> vivid blue-white afterburner plume
      flameMat.color.setRGB(
        1.0,
        0.52 + s * 0.18 + ab * 0.24,
        0.16 + ab * 0.72,
      );

      for (let i = 0; i < outerFlames.length; i++) {
        const outer = outerFlames[i];
        const inner = innerFlames[i];
        if (!outer || !inner) continue;
        outer.scale.set(widthScale, widthScale, lengthScale);
        inner.scale.set(widthScale * 0.85, widthScale * 0.85, lengthScale * 0.7);
        outer.visible = s > 0.05 || ab > 0.02;
        inner.visible = s > 0.12 || ab > 0.02;
      }

      // Smooth retract pivot aft into belly bay
      const retractAngle = (1 - g) * (Math.PI * 0.52);
      for (const pivot of gearPivots) {
        pivot.rotation.x = retractAngle;
        pivot.visible = g > 0.02;
      }
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
