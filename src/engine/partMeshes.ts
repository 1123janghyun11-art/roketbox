import * as THREE from 'three';
import { PARTS_MAP } from '../data/partsCatalog';
import { PartDefinition, PartSkin } from '../types/parts';
import {
  getEngineNozzleTextures,
  getHeatShieldTextures,
  getRocketSkinTextures,
} from './textures';

export interface PartMeshHandles {
  root: THREE.Group;
  nozzlePivots: THREE.Object3D[];
  throatGlows: THREE.Mesh[];
  bellRadiativeMeshes: THREE.Mesh[];
  heatMeshes: THREE.Mesh[];
  legArms: {
    hinge: THREE.Object3D;
    piston: THREE.Object3D;
    brace: THREE.Object3D;
    footpad: THREE.Object3D;
  } | null;
  solarHandles: {
    panelSegments: THREE.Object3D[];
    doorLeft: THREE.Object3D;
    doorRight: THREE.Object3D;
  } | null;
  chuteHandles: {
    group: THREE.Group;
    canopy: THREE.Group;
    capMesh: THREE.Object3D;
  } | null;
  fairingHalves: {
    left: THREE.Object3D;
    right: THREE.Object3D;
  } | null;
  skinMeshes: THREE.Mesh[];
  ionGlowMesh: THREE.Mesh | null;
}

// Shared reusable metallic materials
const matDarkSteel = new THREE.MeshStandardMaterial({
  color: 0x2a303c,
  metalness: 0.85,
  roughness: 0.34,
});

const matChrome = new THREE.MeshStandardMaterial({
  color: 0xd8e0eb,
  metalness: 0.94,
  roughness: 0.16,
});

const matTitanium = new THREE.MeshStandardMaterial({
  color: 0x7b8494,
  metalness: 0.82,
  roughness: 0.38,
});

const matCopper = new THREE.MeshStandardMaterial({
  color: 0xb87333,
  metalness: 0.88,
  roughness: 0.28,
});

const matHazardYellow = new THREE.MeshStandardMaterial({
  color: 0xeab308,
  metalness: 0.25,
  roughness: 0.45,
});

const matGlass = new THREE.MeshStandardMaterial({
  color: 0x1e3a5f,
  metalness: 0.9,
  roughness: 0.08,
  emissive: 0x0ea5e9,
  emissiveIntensity: 0.35,
});

const matSolarCell = new THREE.MeshStandardMaterial({
  color: 0x0c2454,
  metalness: 0.65,
  roughness: 0.18,
  emissive: 0x041230,
  emissiveIntensity: 0.25,
});

function makeSkinMaterial(skin: PartSkin): THREE.MeshStandardMaterial {
  const tex = getRocketSkinTextures(skin);
  return new THREE.MeshStandardMaterial({
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: 0.015,
    roughnessMap: tex.roughnessMap,
    metalness: tex.metalness,
    roughness: tex.roughness,
  });
}

function addBoltRing(
  parent: THREE.Object3D,
  radius: number,
  y: number,
  count: number,
  boltRadius = 0.024
) {
  const geo = new THREE.CylinderGeometry(boltRadius, boltRadius, boltRadius * 1.1, 6);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const m = new THREE.Mesh(geo, matChrome);
    m.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
    parent.add(m);
  }
}

function addFeedlinePipe(
  parent: THREE.Object3D,
  radius: number,
  height: number,
  angle: number,
  pipeRadius = 0.042
) {
  const pipeGeo = new THREE.CylinderGeometry(pipeRadius, pipeRadius, height * 0.88, 10);
  const pipe = new THREE.Mesh(pipeGeo, matChrome);
  pipe.position.set(
    Math.cos(angle) * (radius + pipeRadius * 0.75),
    0,
    Math.sin(angle) * (radius + pipeRadius * 0.75)
  );
  parent.add(pipe);

  // Mounting brackets along pipe
  const clampGeo = new THREE.BoxGeometry(pipeRadius * 3.0, 0.045, pipeRadius * 3.0);
  const clamps = Math.max(2, Math.floor(height / 1.4));
  for (let i = 0; i < clamps; i++) {
    const t = clamps === 1 ? 0 : i / (clamps - 1) - 0.5;
    const clamp = new THREE.Mesh(clampGeo, matDarkSteel);
    clamp.position.set(
      Math.cos(angle) * (radius + pipeRadius * 0.5),
      t * height * 0.72,
      Math.sin(angle) * (radius + pipeRadius * 0.5)
    );
    clamp.rotation.y = -angle;
    parent.add(clamp);
  }
}

/**
 * Generates a realistic De Laval parabolic bell nozzle using LatheGeometry.
 */
function buildBellNozzle(
  throatR: number,
  exitR: number,
  height: number,
  radiativeColor = 0x2b303a,
  isVacuum = false
): {
  bellGroup: THREE.Group;
  outerMesh: THREE.Mesh;
  throatGlow: THREE.Mesh;
} {
  const bellGroup = new THREE.Group();
  const nozzleTex = getEngineNozzleTextures();

  // Outer profile points (Lathe rotated around Y, nozzle points -Y, chamber at Y=0)
  const pts: THREE.Vector2[] = [];
  const segs = 18;
  // Combustion chamber top to throat
  pts.push(new THREE.Vector2(throatR * 1.45, 0));
  pts.push(new THREE.Vector2(throatR * 1.45, -height * 0.12));
  pts.push(new THREE.Vector2(throatR, -height * 0.24));
  // Parabolic bell curve from throat to exit lip
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    // Parabolic expansion: faster flare near throat, gentler near exit
    const r = throatR + (exitR - throatR) * Math.pow(t, 0.68);
    const y = -height * (0.24 + 0.76 * t);
    pts.push(new THREE.Vector2(r, y));
  }
  // Inner wall thickness return lip so looking into nozzle from below looks solid & authentic
  const wall = Math.max(0.025, exitR * 0.055);
  pts.push(new THREE.Vector2(exitR - wall, -height));
  for (let i = segs - 1; i >= 1; i--) {
    const t = i / segs;
    const r = Math.max(
      throatR * 0.75,
      throatR + (exitR - throatR) * Math.pow(t, 0.68) - wall
    );
    const y = -height * (0.24 + 0.76 * t);
    pts.push(new THREE.Vector2(r, y));
  }
  pts.push(new THREE.Vector2(throatR * 0.78, -height * 0.24));

  const bellGeo = new THREE.LatheGeometry(pts, 40);
  const bellMat = new THREE.MeshStandardMaterial({
    color: radiativeColor,
    map: nozzleTex.map,
    bumpMap: nozzleTex.bump,
    bumpScale: 0.02,
    metalness: isVacuum ? 0.72 : 0.84,
    roughness: isVacuum ? 0.36 : 0.28,
    emissive: new THREE.Color(isVacuum ? 0xff4500 : 0xff5511),
    emissiveIntensity: 0,
  });

  const outerMesh = new THREE.Mesh(bellGeo, bellMat);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  bellGroup.add(outerMesh);

  // Inner luminous throat disk + glowing liner
  const throatGeo = new THREE.ConeGeometry(exitR * 0.76, height * 0.65, 24, 1, true);
  const throatMat = new THREE.MeshBasicMaterial({
    color: 0xffaa44,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
  });
  const throatGlow = new THREE.Mesh(throatGeo, throatMat);
  throatGlow.position.y = -height * 0.52;
  bellGroup.add(throatGlow);

  return { bellGroup, outerMesh, throatGlow };
}

function buildCommandPod(
  def: PartDefinition,
  skin: PartSkin,
  handles: PartMeshHandles
) {
  const skinMat = makeSkinMaterial(skin);
  const botR = def.width * 0.5;
  const topR = def.topWidth * 0.5;
  const h = def.height;

  // Main frustum capsule body
  const bodyGeo = new THREE.CylinderGeometry(topR, botR, h * 0.86, 48);
  const body = new THREE.Mesh(bodyGeo, skinMat);
  body.position.y = -h * 0.03;
  body.castShadow = true;
  body.receiveShadow = true;
  handles.root.add(body);
  handles.skinMeshes.push(body);

  // Dark thermal upper neck / reaction wheel shroud
  const neckGeo = new THREE.CylinderGeometry(topR * 0.94, topR * 1.03, h * 0.14, 48);
  const neck = new THREE.Mesh(neckGeo, matDarkSteel);
  neck.position.y = h * 0.43;
  neck.castShadow = true;
  handles.root.add(neck);

  // Bottom rim ring + bolts
  const botRing = new THREE.Mesh(
    new THREE.TorusGeometry(botR * 0.99, 0.035, 10, 48),
    matDarkSteel
  );
  botRing.rotation.x = Math.PI / 2;
  botRing.position.y = -h * 0.46;
  handles.root.add(botRing);
  addBoltRing(handles.root, botR * 0.96, -h * 0.47, 20, 0.022);

  // Cockpit Recessed Windows (+Z front face)
  const slopeAngle = Math.atan2(botR - topR, h * 0.86);
  const midR = (botR + topR) * 0.5;

  const windowGroup = new THREE.Group();
  windowGroup.position.set(0, h * 0.08, midR * 0.92);
  windowGroup.rotation.x = -slopeAngle;

  // Dual angled astronaut viewport frames
  for (const side of [-1, 1]) {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(botR * 0.34, h * 0.2, 0.08),
      matDarkSteel
    );
    frame.position.set(side * botR * 0.23, 0, 0);
    frame.rotation.y = side * 0.24;

    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(botR * 0.26, h * 0.13, 0.095),
      matGlass
    );
    frame.add(glass);
    windowGroup.add(frame);
  }
  handles.root.add(windowGroup);

  // Crew Hatch on +X side
  const hatchGroup = new THREE.Group();
  hatchGroup.position.set(midR * 0.93, -h * 0.08, 0);
  hatchGroup.rotation.z = slopeAngle;
  const hatchPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, h * 0.36, botR * 0.42),
    matTitanium
  );
  const hatchHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.05, 0.16),
    matHazardYellow
  );
  hatchHandle.position.set(0.02, 0, 0.08);
  hatchGroup.add(hatchPlate, hatchHandle);
  handles.root.add(hatchGroup);

  // Built-in 4x RCS thruster ports near upper rim
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const port = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.065, 0.08, 12),
      matChrome
    );
    port.position.set(
      Math.cos(a) * topR * 1.02,
      h * 0.32,
      Math.sin(a) * topR * 1.02
    );
    port.rotation.z = -Math.cos(a) * 1.2;
    port.rotation.x = Math.sin(a) * 1.2;
    handles.root.add(port);
  }
  handles.heatMeshes.push(body, neck);
}

function buildProbeCore(def: PartDefinition, handles: PartMeshHandles) {
  const goldMat = makeSkinMaterial('gold');
  const r = def.width * 0.5;
  const h = def.height;

  // Octagonal Gold MLI Core
  const coreGeo = new THREE.CylinderGeometry(r, r, h * 0.84, 8);
  const core = new THREE.Mesh(coreGeo, goldMat);
  core.castShadow = true;
  core.receiveShadow = true;
  handles.root.add(core);

  // Top & Bottom machined octagonal adapter plates
  for (const sy of [-1, 1]) {
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.03, r * 1.03, h * 0.09, 8),
      matDarkSteel
    );
    plate.position.y = sy * h * 0.455;
    handles.root.add(plate);
  }

  // 4 Side Solar strips & Star-Tracker Optical Lenses
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(r * 0.65, h * 0.56, 0.03),
      matSolarCell
    );
    panel.position.set(Math.sin(a) * r * 0.93, 0, Math.cos(a) * r * 0.93);
    panel.rotation.y = a;
    handles.root.add(panel);

    // Status LED
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 8, 8),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x22d3ee : 0x4ade80 })
    );
    led.position.set(Math.sin(a + 0.4) * r * 0.95, h * 0.2, Math.cos(a + 0.4) * r * 0.95);
    handles.root.add(led);
  }

  // Star tracker optical barrel on +X
  const tracker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.1, 0.22, 16),
    matDarkSteel
  );
  tracker.rotation.z = -Math.PI / 3;
  tracker.position.set(r * 0.92, h * 0.14, 0);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16), matGlass);
  lens.position.y = 0.112;
  lens.rotation.x = -Math.PI / 2;
  tracker.add(lens);
  handles.root.add(tracker);
}

function buildFuelTank(
  def: PartDefinition,
  skin: PartSkin,
  handles: PartMeshHandles
) {
  const skinMat = makeSkinMaterial(skin);
  const botR = def.width * 0.5;
  const topR = def.topWidth * 0.5;
  const h = def.height;
  const isAdapter = Math.abs(botR - topR) > 0.05;

  // Main cylindrical or conical tank shell
  const tankGeo = new THREE.CylinderGeometry(topR, botR, h * 0.94, 48, 1);
  const tank = new THREE.Mesh(tankGeo, skinMat);
  tank.castShadow = true;
  tank.receiveShadow = true;
  handles.root.add(tank);
  handles.skinMeshes.push(tank);
  handles.heatMeshes.push(tank);

  // Machined End Flanges & Bolt Rings
  const flangeH = Math.min(0.11, h * 0.06);
  const topFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(topR * 1.008, topR * 1.008, flangeH, 48),
    matTitanium
  );
  topFlange.position.y = h * 0.5 - flangeH * 0.5;
  handles.root.add(topFlange);

  const botFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(botR * 1.008, botR * 1.008, flangeH, 48),
    matTitanium
  );
  botFlange.position.y = -h * 0.5 + flangeH * 0.5;
  handles.root.add(botFlange);

  const boltCount = Math.round(botR * 16);
  addBoltRing(handles.root, topR * 0.99, h * 0.5 - flangeH * 0.5, boltCount, 0.02);
  addBoltRing(handles.root, botR * 0.99, -h * 0.5 + flangeH * 0.5, boltCount, 0.02);

  // External Cryogenic Feedline + Cable Raceway for cylindrical tanks
  if (!isAdapter) {
    addFeedlinePipe(handles.root, botR, h, Math.PI * 0.18, Math.max(0.03, botR * 0.042));

    // Avionics cable raceway spine on opposite side
    const raceway = new THREE.Mesh(
      new THREE.BoxGeometry(botR * 0.14, h * 0.9, botR * 0.08),
      matDarkSteel
    );
    raceway.position.set(0, 0, -botR - botR * 0.025);
    handles.root.add(raceway);

    // Circumferential structural stiffener ribs on tall tanks
    if (h >= 3.2) {
      for (const frac of [-0.25, 0.25]) {
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(botR * 1.005, 0.022, 8, 48),
          matDarkSteel
        );
        rib.rotation.x = Math.PI / 2;
        rib.position.y = h * frac;
        handles.root.add(rib);
      }
    }
  }
}

function buildEngine(
  def: PartDefinition,
  skin: PartSkin,
  handles: PartMeshHandles
) {
  const h = def.height;
  const r = def.width * 0.5;
  const variant = def.meshVariant;

  if (variant === 'engine_srb') {
    // Solid Rocket Booster: full casing + slanted aerodynamic cap + field joint rings + graphite nozzle
    const skinMat = makeSkinMaterial(skin);
    const casingH = h * 0.72;
    const casing = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, casingH, 36),
      skinMat
    );
    casing.position.y = -h * 0.04;
    casing.castShadow = true;
    casing.receiveShadow = true;
    handles.root.add(casing);
    handles.skinMeshes.push(casing);

    // Slanted aerodynamic top cone
    const noseH = h * 0.16;
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(r, noseH, 36),
      skinMat
    );
    nose.position.y = casingH * 0.5 + noseH * 0.5 - h * 0.04;
    nose.castShadow = true;
    handles.root.add(nose);
    handles.skinMeshes.push(nose);

    // Segmented casing field joints + hazard bands
    for (let i = -2; i <= 2; i++) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.025, r * 1.025, 0.08, 36),
        i === 1 ? matHazardYellow : matDarkSteel
      );
      band.position.y = i * (casingH * 0.18) - h * 0.04;
      handles.root.add(band);
    }

    // External FTS conduit
    addFeedlinePipe(handles.root, r, casingH * 0.9, 0, 0.028);

    // Nozzle pivot at base
    const pivot = new THREE.Group();
    pivot.position.y = -casingH * 0.5 - h * 0.04;
    const { bellGroup, outerMesh, throatGlow } = buildBellNozzle(
      r * 0.36,
      r * 0.84,
      h * 0.18,
      0x22252b,
      false
    );
    pivot.add(bellGroup);
    handles.root.add(pivot);
    handles.nozzlePivots.push(pivot);
    handles.throatGlows.push(throatGlow);
    handles.bellRadiativeMeshes.push(outerMesh);
    return;
  }

  if (variant === 'engine_ion') {
    // Xenon Ion Thruster: machined titanium drum + copper coils + glowing xenon plasma grid
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.96, r * 0.88, h * 0.72, 32),
      matTitanium
    );
    body.position.y = h * 0.12;
    body.castShadow = true;
    handles.root.add(body);

    const coil = new THREE.Mesh(
      new THREE.TorusGeometry(r * 0.88, 0.055, 12, 32),
      matCopper
    );
    coil.rotation.x = Math.PI / 2;
    coil.position.y = -h * 0.05;
    handles.root.add(coil);

    const pivot = new THREE.Group();
    pivot.position.y = -h * 0.22;
    const gridRing = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.76, r * 0.82, h * 0.24, 32),
      matDarkSteel
    );
    gridRing.position.y = -h * 0.12;
    pivot.add(gridRing);

    const ionGlowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.15,
    });
    const ionGrid = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.68, r * 0.68, 0.04, 32),
      ionGlowMat
    );
    ionGrid.position.y = -h * 0.24;
    pivot.add(ionGrid);
    handles.ionGlowMesh = ionGrid;
    handles.root.add(pivot);
    handles.nozzlePivots.push(pivot);
    return;
  }

  // Liquid Rocket Engines (Hawk, Titan, Valiant, Kolibri/Terrier)
  const topMount = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.98, r * 0.92, h * 0.22, 40),
    matDarkSteel
  );
  topMount.position.y = h * 0.39;
  topMount.castShadow = true;
  handles.root.add(topMount);
  addBoltRing(handles.root, r * 0.93, h * 0.48, 16, 0.024);

  // Gimbal Actuator Cross-Ring & Hydraulic Struts
  const gimbalFrame = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.56, r * 0.52, h * 0.16, 24),
    matTitanium
  );
  gimbalFrame.position.y = h * 0.22;
  handles.root.add(gimbalFrame);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const piston = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, h * 0.28, 10),
      matChrome
    );
    piston.position.set(Math.cos(a) * r * 0.58, h * 0.14, Math.sin(a) * r * 0.58);
    piston.rotation.z = Math.cos(a) * 0.32;
    piston.rotation.x = -Math.sin(a) * 0.32;
    handles.root.add(piston);
  }

  if (variant === 'engine_titan') {
    // 4-Nozzle Heavy Cluster Engine (SpaceX Raptor / Saturn S-IC cluster aesthetic!)
    const boatTail = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.95, r * 0.88, h * 0.24, 40),
      matDarkSteel
    );
    boatTail.position.y = h * 0.24;
    handles.root.add(boatTail);

    const offsets: [number, number][] = [
      [r * 0.38, r * 0.38],
      [-r * 0.38, r * 0.38],
      [-r * 0.38, -r * 0.38],
      [r * 0.38, -r * 0.38],
    ];
    for (const [ox, oz] of offsets) {
      const pivot = new THREE.Group();
      pivot.position.set(ox, h * 0.16, oz);
      const { bellGroup, outerMesh, throatGlow } = buildBellNozzle(
        r * 0.16,
        r * 0.36,
        h * 0.66,
        0x2e3440,
        false
      );
      pivot.add(bellGroup);

      // Turbopump manifold beside each nozzle
      const pump = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.1, r * 0.12, h * 0.24, 16),
        matCopper
      );
      pump.position.set(ox * 0.22, -h * 0.12, oz * 0.22);
      pivot.add(pump);

      handles.root.add(pivot);
      handles.nozzlePivots.push(pivot);
      handles.throatGlows.push(throatGlow);
      handles.bellRadiativeMeshes.push(outerMesh);
    }
    return;
  }

  // Single-nozzle detailed engine (Hawk, Valiant, Kolibri Vacuum)
  const isVac = variant === 'engine_terrier';
  const pivot = new THREE.Group();
  pivot.position.y = h * 0.18;

  const { bellGroup, outerMesh, throatGlow } = buildBellNozzle(
    r * (isVac ? 0.25 : 0.32),
    r * (isVac ? 0.86 : 0.72),
    h * 0.68,
    isVac ? 0x262630 : 0x38404d,
    isVac
  );
  pivot.add(bellGroup);

  // Turbopump Powerhead + Curved Gas-Generator Exhaust Pipe
  const pumpSide = r * 0.48;
  const turbopump = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.16, r * 0.18, h * 0.22, 16),
    matTitanium
  );
  turbopump.position.set(pumpSide, -h * 0.08, 0);
  pivot.add(turbopump);

  const volute = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.15, r * 0.05, 10, 20),
    matCopper
  );
  volute.position.set(pumpSide, -h * 0.02, 0);
  volute.rotation.x = Math.PI / 2;
  pivot.add(volute);

  if (!isVac) {
    // Gas generator exhaust pipe curving down alongside the bell
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(pumpSide, -h * 0.14, 0),
      new THREE.Vector3(r * 0.68, -h * 0.28, 0),
      new THREE.Vector3(r * 0.76, -h * 0.56, 0),
    ]);
    const ggPipe = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 16, r * 0.075, 12, false),
      matDarkSteel
    );
    pivot.add(ggPipe);
  }

  // Cryogenic fuel torus manifold around throat
  const manifold = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.42, r * 0.055, 12, 32),
    matChrome
  );
  manifold.rotation.x = Math.PI / 2;
  manifold.position.y = -h * 0.14;
  pivot.add(manifold);

  handles.root.add(pivot);
  handles.nozzlePivots.push(pivot);
  handles.throatGlows.push(throatGlow);
  handles.bellRadiativeMeshes.push(outerMesh);
}

function buildNoseCone(
  def: PartDefinition,
  skin: PartSkin,
  handles: PartMeshHandles
) {
  const skinMat = makeSkinMaterial(skin);
  const r = def.width * 0.5;
  const h = def.height;

  // Tangent ogive curve via LatheGeometry
  const pts: THREE.Vector2[] = [];
  const segs = 22;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = bottom, 1 = tip
    const rad = r * Math.pow(1 - t, 0.62);
    const y = -h * 0.5 + t * h * 0.94;
    pts.push(new THREE.Vector2(Math.max(0.02, rad), y));
  }
  const geo = new THREE.LatheGeometry(pts, 44);
  const mesh = new THREE.Mesh(geo, skinMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  handles.root.add(mesh);
  handles.skinMeshes.push(mesh);
  handles.heatMeshes.push(mesh);

  // Machined Titanium Thermal Tip Cap
  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.06, r * 0.14), 20, 14),
    matTitanium
  );
  tip.position.y = h * 0.44;
  handles.root.add(tip);

  // Bottom mounting flange
  const flange = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 1.005, r * 1.005, 0.08, 44),
    matDarkSteel
  );
  flange.position.y = -h * 0.5 + 0.04;
  handles.root.add(flange);
}

function buildHeatShield(def: PartDefinition, handles: PartMeshHandles) {
  const { map, bump } = getHeatShieldTextures();
  const r = def.width * 0.5;
  const h = def.height;

  const ablatorMat = new THREE.MeshStandardMaterial({
    map,
    bumpMap: bump,
    bumpScale: 0.02,
    roughness: 0.85,
    metalness: 0.08,
    emissive: new THREE.Color(0xff4400),
    emissiveIntensity: 0,
  });

  // Curved convex bottom dish
  const pts: THREE.Vector2[] = [];
  const segs = 14;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const rad = r * t;
    const y = -h * 0.5 + Math.pow(t, 2) * h * 0.65;
    pts.push(new THREE.Vector2(rad, y));
  }
  pts.push(new THREE.Vector2(r * 0.96, h * 0.48));
  pts.push(new THREE.Vector2(0, h * 0.48));

  const dish = new THREE.Mesh(new THREE.LatheGeometry(pts, 44), ablatorMat);
  dish.castShadow = true;
  dish.receiveShadow = true;
  handles.root.add(dish);
  handles.heatMeshes.push(dish);

  // Metallic upper carrier ring
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.96, r * 0.99, h * 0.32, 44),
    matDarkSteel
  );
  ring.position.y = h * 0.34;
  handles.root.add(ring);
}

function buildDecoupler(def: PartDefinition, handles: PartMeshHandles) {
  const r = def.width * 0.5;
  const h = def.height;

  // Top and bottom machined rings
  for (const sy of [-1, 1]) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, h * 0.22, 44),
      sy > 0 ? matHazardYellow : matDarkSteel
    );
    ring.position.y = sy * h * 0.39;
    ring.castShadow = true;
    handles.root.add(ring);
    addBoltRing(handles.root, r * 0.97, sy * h * 0.39, 16, 0.018);
  }

  // Open 3D Warren Truss Struts between rings!
  const strutCount = Math.max(10, Math.round(r * 10));
  const strutGeo = new THREE.CylinderGeometry(0.025, 0.025, h * 0.82, 8);
  for (let i = 0; i < strutCount; i++) {
    const a = (i / strutCount) * Math.PI * 2;
    const nextA = ((i + 0.5) / strutCount) * Math.PI * 2;
    const x1 = Math.cos(a) * r * 0.9;
    const z1 = Math.sin(a) * r * 0.9;
    const x2 = Math.cos(nextA) * r * 0.9;
    const z2 = Math.sin(nextA) * r * 0.9;

    const strut = new THREE.Mesh(strutGeo, matTitanium);
    strut.position.set((x1 + x2) * 0.5, 0, (z1 + z2) * 0.5);
    const dx = x2 - x1;
    const dz = z2 - z1;
    const dy = h * 0.65;
    strut.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(dx, dy, dz).normalize()
    );
    handles.root.add(strut);
  }

  // Inner pneumatic pusher cylinder ring
  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.72, 0.032, 8, 32),
    matChrome
  );
  innerRing.rotation.x = Math.PI / 2;
  handles.root.add(innerRing);
}

function buildRadialSeparator(def: PartDefinition, handles: PartMeshHandles) {
  const w = def.width;
  const h = def.height;

  // Dual mounting shoes on -X (parent) and +X (booster)
  for (const sx of [-1, 1]) {
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, h * 0.88, 0.38),
      matDarkSteel
    );
    plate.position.x = sx * (w * 0.44);
    handles.root.add(plate);
  }

  // Diagonal X hydraulic struts + central pyrotechnic ejector cylinder
  for (const tilt of [-0.55, 0.55]) {
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, w * 1.05, 8),
      matTitanium
    );
    arm.rotation.z = Math.PI / 2 + tilt;
    handles.root.add(arm);
  }

  const piston = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, w * 0.86, 12),
    matHazardYellow
  );
  piston.rotation.z = Math.PI / 2;
  handles.root.add(piston);
}

function buildFairing(
  def: PartDefinition,
  skin: PartSkin,
  handles: PartMeshHandles
) {
  const skinMat = makeSkinMaterial(skin);
  skinMat.side = THREE.DoubleSide;
  const r = def.width * 0.5;
  const h = def.height;

  // Base collar
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 0.18, 44),
    matDarkSteel
  );
  base.position.y = -h * 0.5 + 0.09;
  handles.root.add(base);

  const pts: THREE.Vector2[] = [];
  const segs = 20;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    let rad = r;
    if (t > 0.42) {
      const nt = (t - 0.42) / 0.58;
      rad = r * Math.pow(1 - nt, 0.58);
    }
    pts.push(new THREE.Vector2(Math.max(0.04, rad), -h * 0.5 + 0.16 + t * (h - 0.2)));
  }

  const leftHalf = new THREE.Group();
  const rightHalf = new THREE.Group();

  const leftGeo = new THREE.LatheGeometry(pts, 24, 0, Math.PI);
  const rightGeo = new THREE.LatheGeometry(pts, 24, Math.PI, Math.PI);

  const leftMesh = new THREE.Mesh(leftGeo, skinMat);
  leftMesh.castShadow = true;
  const rightMesh = new THREE.Mesh(rightGeo, skinMat);
  rightMesh.castShadow = true;

  // Seam clamp strip on edges
  const seamStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, h * 0.45, 0.06),
    matHazardYellow
  );
  seamStrip.position.set(r * 0.99, -h * 0.2, 0);
  leftHalf.add(leftMesh, seamStrip);
  rightHalf.add(rightMesh);

  handles.root.add(leftHalf, rightHalf);
  handles.fairingHalves = { left: leftHalf, right: rightHalf };
  handles.skinMeshes.push(leftMesh, rightMesh);
}

function buildDockingPort(def: PartDefinition, handles: PartMeshHandles) {
  const r = def.width * 0.5;
  const h = def.height;

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.92, r, h * 0.72, 36),
    matTitanium
  );
  collar.position.y = -h * 0.14;
  handles.root.add(collar);

  const captureRing = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.86, 0.045, 12, 36),
    matChrome
  );
  captureRing.rotation.x = Math.PI / 2;
  captureRing.position.y = h * 0.35;
  handles.root.add(captureRing);

  // 4 Androgynous alignment petals
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const petal = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.12, 0.04),
      matDarkSteel
    );
    petal.position.set(Math.cos(a) * r * 0.82, h * 0.4, Math.sin(a) * r * 0.82);
    petal.rotation.y = -a + Math.PI / 2;
    petal.rotation.x = 0.35;
    handles.root.add(petal);
  }

  // Dark inner docking hatch
  const hatch = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.72, r * 0.72, h * 0.65, 24),
    matDarkSteel
  );
  handles.root.add(hatch);
}

function buildParachute(def: PartDefinition, handles: PartMeshHandles) {
  const r = def.width * 0.5;
  const h = def.height;

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.86, r, h * 0.52, 32),
    matDarkSteel
  );
  base.position.y = -h * 0.24;
  handles.root.add(base);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.65, r * 0.86, h * 0.48, 32),
    new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.45, metalness: 0.15 })
  );
  cap.position.y = h * 0.26;
  handles.root.add(cap);

  // Deployable 3D Orange & White Striped Canopy Dome + Riser Lines
  const chuteGroup = new THREE.Group();
  chuteGroup.visible = false;
  chuteGroup.position.y = h * 0.2;

  const canopy = new THREE.Group();
  canopy.position.y = 8.5;

  const gores = 16;
  const canopyRadius = 3.4;
  for (let i = 0; i < gores; i++) {
    const startPhi = (i / gores) * Math.PI * 2;
    const lenPhi = (Math.PI * 2) / gores;
    const goreGeo = new THREE.SphereGeometry(
      canopyRadius,
      6,
      10,
      startPhi,
      lenPhi,
      0,
      Math.PI * 0.46
    );
    const goreMat = new THREE.MeshStandardMaterial({
      color: i % 2 === 0 ? 0xf97316 : 0xf8fafc,
      roughness: 0.75,
      side: THREE.DoubleSide,
    });
    const goreMesh = new THREE.Mesh(goreGeo, goreMat);
    canopy.add(goreMesh);

    // Suspension cord from canopy edge to base riser
    const rimA = startPhi + lenPhi * 0.5;
    const rx = Math.cos(rimA) * canopyRadius * Math.sin(Math.PI * 0.46);
    const rz = Math.sin(rimA) * canopyRadius * Math.sin(Math.PI * 0.46);
    const ry = canopyRadius * Math.cos(Math.PI * 0.46);

    const cordCurve = new THREE.LineCurve3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(rx, 8.5 + ry, rz)
    );
    const cord = new THREE.Mesh(
      new THREE.TubeGeometry(cordCurve, 2, 0.015, 4, false),
      matChrome
    );
    chuteGroup.add(cord);
  }

  chuteGroup.add(canopy);
  handles.root.add(chuteGroup);
  handles.chuteHandles = { group: chuteGroup, canopy, capMesh: cap };
}

function buildLandingLeg(def: PartDefinition, handles: PartMeshHandles) {
  // Mounted on radial surface facing +X outward in local coords
  const housing = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.55, 0.3),
    matDarkSteel
  );
  housing.position.set(0, 0.45, 0);
  handles.root.add(housing);

  const hinge = new THREE.Group();
  hinge.position.set(0.08, 0.28, 0);

  // Outer telescoping leg cylinder (points down when retracted, swings outward+down when deployed)
  const legLen = 1.65;
  const outerStrut = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.055, legLen * 0.65, 12),
    matTitanium
  );
  outerStrut.position.y = -legLen * 0.325;
  hinge.add(outerStrut);

  // Inner sliding chrome damper piston
  const piston = new THREE.Group();
  piston.position.y = -legLen * 0.55;
  const innerRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, legLen * 0.6, 12),
    matChrome
  );
  innerRod.position.y = -legLen * 0.25;
  piston.add(innerRod);

  // Articulated Circular Footpad Dish
  const footpad = new THREE.Group();
  footpad.position.y = -legLen * 0.55;
  const padDish = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.34, 0.09, 20),
    matDarkSteel
  );
  const padRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.025, 8, 20),
    matHazardYellow
  );
  padRim.rotation.x = Math.PI / 2;
  padRim.position.y = -0.02;
  footpad.add(padDish, padRim);
  piston.add(footpad);

  hinge.add(piston);

  // Diagonal A-frame brace
  const brace = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 1.0, 10),
    matChrome
  );
  brace.position.set(0.02, -0.5, 0);
  hinge.add(brace);

  handles.root.add(hinge);
  handles.legArms = { hinge, piston, brace, footpad };
}

function buildSolarPanel(handles: PartMeshHandles) {
  // Mounted radially facing +X outward
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.86, 0.36),
    matDarkSteel
  );
  handles.root.add(box);

  const doorLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.82, 0.17),
    matChrome
  );
  doorLeft.position.set(0.11, 0, -0.085);
  const doorRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.82, 0.17),
    matChrome
  );
  doorRight.position.set(0.11, 0, 0.085);
  handles.root.add(doorLeft, doorRight);

  // Accordion unfolding photovoltaic segments extending along +X when deployed
  const segCount = 4;
  const segLen = 0.85;
  const segW = 0.72;
  const panelSegments: THREE.Object3D[] = [];

  let parentObj: THREE.Object3D = handles.root;
  for (let i = 0; i < segCount; i++) {
    const pivot = new THREE.Group();
    pivot.position.set(i === 0 ? 0.12 : segLen, 0, 0);

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(segLen, segW, 0.028),
      matChrome
    );
    frame.position.x = segLen * 0.5;

    const cells = new THREE.Mesh(
      new THREE.BoxGeometry(segLen * 0.92, segW * 0.9, 0.036),
      matSolarCell
    );
    frame.add(cells);

    // Gold busbar strip
    const bus = new THREE.Mesh(
      new THREE.BoxGeometry(segLen * 0.92, 0.025, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.9, roughness: 0.2 })
    );
    frame.add(bus);

    pivot.add(frame);
    parentObj.add(pivot);
    panelSegments.push(pivot);
    parentObj = pivot;
  }

  // Start stowed inside box
  panelSegments.forEach((p) => {
    p.visible = false;
  });

  handles.solarHandles = { panelSegments, doorLeft, doorRight };
}

function buildRcsBlock(handles: PartMeshHandles) {
  const blister = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 16, 12),
    matTitanium
  );
  blister.scale.set(0.85, 1.2, 0.85);
  handles.root.add(blister);

  // 4 orthogonal thruster nozzles (+Y, -Y, +Z, -Z)
  const dirs: [number, number, number, number, number][] = [
    [0, 0.16, 0, 0, 0],
    [0, -0.16, 0, Math.PI, 0],
    [0, 0, 0.16, Math.PI / 2, 0],
    [0, 0, -0.16, -Math.PI / 2, 0],
  ];
  const nozGeo = new THREE.CylinderGeometry(0.025, 0.055, 0.12, 12);
  for (const [x, y, z, rx, rz] of dirs) {
    const noz = new THREE.Mesh(nozGeo, matChrome);
    noz.position.set(x, y, z);
    noz.rotation.set(rx, 0, rz);
    handles.root.add(noz);
  }
}

function buildBatteryPack(def: PartDefinition, handles: PartMeshHandles) {
  const width = def.width;
  const height = def.height;
  const depth = width * 0.72;
  const caseMat = new THREE.MeshStandardMaterial({
    color: 0x79878a,
    metalness: 0.58,
    roughness: 0.42,
  });
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0x273b3b,
    metalness: 0.28,
    roughness: 0.62,
  });
  const caseMesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height * 0.82, depth),
    caseMat
  );
  caseMesh.castShadow = true;
  caseMesh.receiveShadow = true;
  handles.root.add(caseMesh);

  for (const y of [-height * 0.43, height * 0.43]) {
    const flange = new THREE.Mesh(
      new THREE.BoxGeometry(width * 1.06, height * 0.07, depth * 1.06),
      matDarkSteel
    );
    flange.position.y = y;
    handles.root.add(flange);
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const bolt = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, 0.025, 8),
          matChrome
        );
        bolt.position.set(x * width * 0.43, y + Math.sign(y) * 0.025, z * depth * 0.43);
        handles.root.add(bolt);
      }
    }
  }

  const frontPanel = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.64, height * 0.52, 0.035),
    panelMat
  );
  frontPanel.position.set(0, 0, depth * 0.51);
  handles.root.add(frontPanel);
  for (let i = 0; i < 5; i++) {
    const louver = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.48, 0.026, 0.055),
      matChrome
    );
    louver.position.set(0, height * 0.19 - i * height * 0.09, depth * 0.54);
    handles.root.add(louver);
  }
  for (let i = 0; i < 3; i++) {
    const status = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 10, 8),
      new THREE.MeshBasicMaterial({
        color: [0x4ade80, 0x38bdf8, 0xfbbf24][i],
      })
    );
    status.position.set(-width * 0.27 + i * width * 0.14, -height * 0.29, depth * 0.55);
    handles.root.add(status);
  }
}

function buildRtgUnit(def: PartDefinition, handles: PartMeshHandles) {
  const width = def.width;
  const height = def.height;
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(width * 0.28, width * 0.34, height * 0.68, 24),
    matDarkSteel
  );
  core.castShadow = true;
  handles.root.add(core);

  for (const y of [-height * 0.38, height * 0.38]) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(width * 0.31, 0.045, 10, 32),
      matCopper
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    handles.root.add(ring);
  }

  const finMat = new THREE.MeshStandardMaterial({
    color: 0xa2adb0,
    metalness: 0.72,
    roughness: 0.34,
  });
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.28, height * 0.74, 0.035),
      finMat
    );
    fin.position.set(
      Math.cos(angle) * width * 0.3,
      0,
      Math.sin(angle) * width * 0.3
    );
    fin.rotation.y = -angle;
    handles.root.add(fin);
  }

  const isotopeCore = new THREE.Mesh(
    new THREE.CylinderGeometry(width * 0.18, width * 0.18, height * 0.22, 20),
    new THREE.MeshStandardMaterial({
      color: 0xe7a25b,
      emissive: 0x57290e,
      emissiveIntensity: 0.3,
      metalness: 0.65,
      roughness: 0.3,
    })
  );
  isotopeCore.position.y = height * 0.5;
  handles.root.add(isotopeCore);
}

function buildCommsAntenna(def: PartDefinition, handles: PartMeshHandles) {
  const width = def.width;
  const height = def.height;
  const boom = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.065, height * 0.72, 12),
    matTitanium
  );
  boom.position.y = -height * 0.08;
  boom.castShadow = true;
  handles.root.add(boom);

  const dish = new THREE.Group();
  dish.position.y = height * 0.34;
  dish.rotation.x = -0.28;
  const dishPoints: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    dishPoints.push(
      new THREE.Vector2(width * 0.46 * t, height * 0.17 * t * t)
    );
  }
  const reflector = new THREE.Mesh(
    new THREE.LatheGeometry(dishPoints, 48),
    new THREE.MeshStandardMaterial({
      color: 0xc3cdd0,
      metalness: 0.86,
      roughness: 0.23,
      side: THREE.DoubleSide,
    })
  );
  reflector.rotation.x = Math.PI / 2;
  dish.add(reflector);

  const feedArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.024, width * 0.64, 10),
    matChrome
  );
  feedArm.rotation.z = Math.PI / 2;
  feedArm.position.set(0, height * 0.1, width * 0.22);
  dish.add(feedArm);
  const feed = new THREE.Mesh(
    new THREE.SphereGeometry(0.075, 14, 12),
    matCopper
  );
  feed.position.set(0, height * 0.14, width * 0.25);
  dish.add(feed);

  for (let i = -2; i <= 2; i++) {
    const rib = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, width * 0.48, 6),
      matChrome
    );
    rib.position.x = i * width * 0.14;
    rib.position.y = height * 0.03;
    rib.rotation.z = Math.PI / 2;
    dish.add(rib);
  }
  handles.root.add(dish);
}

function buildSciencePackage(def: PartDefinition, handles: PartMeshHandles) {
  const width = def.width;
  const height = def.height;
  const housing = new THREE.Mesh(
    new THREE.BoxGeometry(width, height * 0.82, width * 0.78),
    matTitanium
  );
  housing.castShadow = true;
  housing.receiveShadow = true;
  handles.root.add(housing);

  for (const y of [-height * 0.4, height * 0.4]) {
    const endPlate = new THREE.Mesh(
      new THREE.BoxGeometry(width * 1.08, height * 0.08, width * 0.86),
      matDarkSteel
    );
    endPlate.position.y = y;
    handles.root.add(endPlate);
  }

  const sensor = new THREE.Mesh(
    new THREE.CylinderGeometry(width * 0.18, width * 0.22, width * 0.12, 24),
    matDarkSteel
  );
  sensor.rotation.x = Math.PI / 2;
  sensor.position.set(width * 0.18, height * 0.08, width * 0.43);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(width * 0.15, 24),
    matGlass
  );
  lens.position.z = width * 0.065;
  sensor.add(lens);
  handles.root.add(sensor);

  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.28, height * 0.44, 0.035),
    matSolarCell
  );
  panel.position.set(-width * 0.24, 0, width * 0.4);
  handles.root.add(panel);

  for (let i = 0; i < 4; i++) {
    const port = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.09, 12),
      i === 0 ? matCopper : matChrome
    );
    port.rotation.x = Math.PI / 2;
    port.position.set(-width * 0.28 + i * width * 0.18, -height * 0.24, width * 0.41);
    handles.root.add(port);
  }
}

/**
 * Factory creating an ultra-detailed 3D mesh group for any PartDefinition + Skin.
 */
export function createPartMesh(
  partId: string,
  skinOverride?: PartSkin
): PartMeshHandles {
  const def = PARTS_MAP[partId];
  const root = new THREE.Group();
  const handles: PartMeshHandles = {
    root,
    nozzlePivots: [],
    throatGlows: [],
    bellRadiativeMeshes: [],
    heatMeshes: [],
    legArms: null,
    solarHandles: null,
    chuteHandles: null,
    fairingHalves: null,
    skinMeshes: [],
    ionGlowMesh: null,
  };

  if (!def) return handles;
  const skin = skinOverride ?? def.defaultSkin;

  switch (def.meshVariant) {
    case 'pod_mk1':
    case 'pod_mk2':
      buildCommandPod(def, skin, handles);
      break;
    case 'probe_octo':
      buildProbeCore(def, handles);
      break;
    case 'tank_cyl':
    case 'tank_adapter':
      buildFuelTank(def, skin, handles);
      break;
    case 'engine_hawk':
    case 'engine_titan':
    case 'engine_valiant':
    case 'engine_terrier':
    case 'engine_srb':
    case 'engine_ion':
      buildEngine(def, skin, handles);
      break;
    case 'nose_cone':
      buildNoseCone(def, skin, handles);
      break;
    case 'heat_shield':
      buildHeatShield(def, handles);
      break;
    case 'decoupler':
      buildDecoupler(def, handles);
      break;
    case 'radial_sep':
      buildRadialSeparator(def, handles);
      break;
    case 'fairing':
      buildFairing(def, skin, handles);
      break;
    case 'docking_port':
      buildDockingPort(def, handles);
      break;
    case 'parachute':
      buildParachute(def, handles);
      break;
    case 'landing_leg':
      buildLandingLeg(def, handles);
      break;
    case 'solar_panel':
      buildSolarPanel(handles);
      break;
    case 'rcs_block':
      buildRcsBlock(handles);
      break;
    case 'battery_pack':
      buildBatteryPack(def, handles);
      break;
    case 'rtg_unit':
      buildRtgUnit(def, handles);
      break;
    case 'comms_antenna':
      buildCommsAntenna(def, handles);
      break;
    case 'science_package':
      buildSciencePackage(def, handles);
      break;
  }

  return handles;
}

/**
 * Updates animated leg deployment (progress 0..1) cleanly.
 */
export function updateLandingLegPose(handles: PartMeshHandles, progress: number) {
  if (!handles.legArms) return;
  const t = Math.max(0, Math.min(1, progress));
  const ease = t * t * (3 - 2 * t);
  const { hinge, piston, brace, footpad } = handles.legArms;

  // Swing outward from stowed (angle = 0.08 rad) to deployed (angle = 0.72 rad)
  const angle = 0.08 + ease * 0.64;
  hinge.rotation.z = angle;
  // Telescoping piston extension
  piston.position.y = -0.75 - ease * 0.42;
  // Brace tracks leg
  brace.rotation.z = -angle * 0.55;
  brace.position.set(-0.18 * ease, -0.45, 0);
  // Keep footpad parallel to ground
  footpad.rotation.z = -angle;
}

/**
 * Updates animated accordion solar array deployment (progress 0..1).
 */
export function updateSolarPanelPose(handles: PartMeshHandles, progress: number) {
  if (!handles.solarHandles) return;
  const t = Math.max(0, Math.min(1, progress));
  const { panelSegments, doorLeft, doorRight } = handles.solarHandles;

  doorLeft.rotation.y = -t * 1.85;
  doorRight.rotation.y = t * 1.85;

  const visible = t > 0.04;
  const unfold = Math.max(0, Math.min(1, (t - 0.1) / 0.9));

  panelSegments.forEach((seg, idx) => {
    seg.visible = visible;
    // Accordion zig-zag fold: collapsed Z-rotation alternates +- PI/2, unfolding to 0
    if (idx === 0) {
      seg.rotation.z = (1 - unfold) * (Math.PI * 0.48);
    } else {
      const sign = idx % 2 === 1 ? -1 : 1;
      seg.rotation.z = (1 - unfold) * sign * Math.PI * 0.94;
    }
  });
}

/**
 * Updates parachute canopy scale and deployment state.
 */
export function updateParachutePose(
  handles: PartMeshHandles,
  state: 'stowed' | 'semi' | 'full' | 'cut',
  time: number
) {
  if (!handles.chuteHandles) return;
  const { group, canopy, capMesh } = handles.chuteHandles;
  if (state === 'stowed' || state === 'cut') {
    group.visible = false;
    capMesh.visible = state === 'stowed';
    return;
  }
  capMesh.visible = false;
  group.visible = true;
  const s = state === 'semi' ? 0.38 : 1.0;
  group.scale.set(s, state === 'semi' ? 0.72 : 1.0, s);
  canopy.rotation.z = Math.sin(time * 2.1) * 0.05;
  canopy.rotation.x = Math.cos(time * 1.7) * 0.04;
}
