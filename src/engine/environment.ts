import * as THREE from 'three';
import { BODY_MAP, SOLAR_SYSTEM } from '../data/solarSystem';
import { CelestialBodyDef } from '../types/physics';
import {
  EARTH_LAUNCHPAD_DIR,
  LAUNCHPAD_ELEVATION,
  fbm3D,
  sampleSurfaceElevation,
} from './terrain';
import {
  getLaunchpadTextures,
  getPlanetTextures,
} from './textures';

const ATMO_VERT = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ATMO_FRAG = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  uniform vec3 uSunDir;
  uniform vec3 uAtmoColor;
  uniform float uIntensity;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(vViewDir);
    float ndotv = abs(dot(N, V));
    // Strong Rayleigh limb scattering near horizon & planetary rim
    float rim = pow(clamp(1.0 - ndotv, 0.0, 1.0), 2.1);

    float sunDot = dot(N, normalize(uSunDir));
    float dayMask = smoothstep(-0.32, 0.45, sunDot);
    // Warm sunset/sunrise twilight band along terminator
    float twilight = exp(-pow((sunDot + 0.05) * 4.5, 2.0));

    vec3 sunsetColor = vec3(1.0, 0.42, 0.14);
    vec3 col = mix(uAtmoColor, sunsetColor, twilight * 0.65);

    float alpha = rim * dayMask * uIntensity;
    gl_FragColor = vec4(col * (1.15 + dayMask * 0.45), clamp(alpha, 0.0, 0.88));
  }
`;

const NIGHT_LIGHTS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  void main() {
    vUv = uv;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const NIGHT_LIGHTS_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  uniform sampler2D uNightMap;
  uniform vec3 uSunDir;

  void main() {
    float sunDot = dot(normalize(vWorldNormal), normalize(uSunDir));
    float nightMask = smoothstep(0.1, -0.22, sunDot);
    if (nightMask <= 0.01) discard;
    vec3 lights = texture2D(uNightMap, vUv).rgb;
    gl_FragColor = vec4(lights * 1.45, nightMask * max(lights.r, max(lights.g, lights.b)));
  }
`;

function createMottledSurfaceTexture(
  baseColor: string,
  fleckColors: string[],
  repeat: [number, number],
  seed: number
): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 512;
  const canvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  bumpCanvas.width = bumpCanvas.height = size;
  const context = canvas.getContext('2d');
  const bumpContext = bumpCanvas.getContext('2d');
  if (!context || !bumpContext) {
    throw new Error('Unable to create launch-site surface textures.');
  }

  context.fillStyle = baseColor;
  context.fillRect(0, 0, size, size);
  bumpContext.fillStyle = '#808080';
  bumpContext.fillRect(0, 0, size, size);
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let i = 0; i < 180; i++) {
    const x = random() * size;
    const y = random() * size;
    const radiusX = 3 + random() * 29;
    const radiusY = 2 + random() * 21;
    context.globalAlpha = 0.06 + random() * 0.13;
    context.fillStyle = fleckColors[Math.floor(random() * fleckColors.length)];
    context.beginPath();
    context.ellipse(x, y, radiusX, radiusY, random() * Math.PI, 0, Math.PI * 2);
    context.fill();
    bumpContext.globalAlpha = 0.05 + random() * 0.1;
    bumpContext.fillStyle = random() > 0.5 ? '#bcbcbc' : '#555555';
    bumpContext.beginPath();
    bumpContext.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
    bumpContext.fill();
  }
  for (let i = 0; i < 18000; i++) {
    const x = Math.floor(random() * size);
    const y = Math.floor(random() * size);
    const width = 1 + Math.floor(random() * 4);
    const height = 1 + Math.floor(random() * 3);
    context.globalAlpha = 0.12 + random() * 0.24;
    context.fillStyle = fleckColors[Math.floor(random() * fleckColors.length)];
    context.fillRect(x, y, width, height);
    bumpContext.globalAlpha = 0.12 + random() * 0.22;
    bumpContext.fillStyle = random() > 0.5 ? '#e2e2e2' : '#303030';
    bumpContext.fillRect(x, y, width, height);
  }
  context.globalAlpha = 1;
  bumpContext.globalAlpha = 1;

  const color = new THREE.CanvasTexture(canvas);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = color.wrapT = THREE.RepeatWrapping;
  color.repeat.set(repeat[0], repeat[1]);
  color.anisotropy = 16;
  color.needsUpdate = true;
  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.copy(color.repeat);
  bump.anisotropy = 16;
  bump.needsUpdate = true;
  return { color, bump };
}

function createRuggedMountain(radius: number, height: number, seed: number) {
  const geometry = new THREE.BufferGeometry();
  const ringProfile: [number, number][] = [
    [1, 0],
    [0.86, 0.12],
    [0.67, 0.29],
    [0.48, 0.49],
    [0.3, 0.7],
    [0.16, 0.88],
    [0.045, 1],
  ];
  const segments = 64;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const lowColor = new THREE.Color(0x71866c);
  const highColor = new THREE.Color(0x9ca093);

  for (let ring = 0; ring < ringProfile.length; ring++) {
    const [baseRadius, baseHeight] = ringProfile[ring];
    for (let segment = 0; segment < segments; segment++) {
      const angle = (segment / segments) * Math.PI * 2;
      const ridgeNoise = fbm3D(
        Math.cos(angle) * 2.1 + seed,
        Math.sin(angle) * 2.1,
        ring * 0.42,
        3,
        seed
      );
      const fineNoise = fbm3D(
        Math.cos(angle) * 7.4 + seed,
        Math.sin(angle) * 7.4,
        ring * 0.83,
        2,
        seed + 17
      );
      const radialScale = baseRadius * (1 + ridgeNoise * 0.17 + fineNoise * 0.045);
      const peakVariation = ring === ringProfile.length - 1 ? fineNoise * height * 0.065 : 0;
      const localHeight =
        height * baseHeight +
        ridgeNoise * height * 0.025 +
        peakVariation;
      positions.push(
        Math.cos(angle) * radius * radialScale,
        localHeight,
        Math.sin(angle) * radius * radialScale
      );

      const altitude = baseHeight + ridgeNoise * 0.045;
      const rockBlend = Math.max(0, Math.min(1, (altitude - 0.52) * 1.65));
      const color = lowColor.clone().lerp(highColor, rockBlend);
      const faceVariation = 0.86 + (ridgeNoise + 1) * 0.09;
      colors.push(color.r * faceVariation, color.g * faceVariation, color.b * faceVariation);
    }
  }

  for (let ring = 0; ring < ringProfile.length - 1; ring++) {
    for (let segment = 0; segment < segments; segment++) {
      const next = (segment + 1) % segments;
      const a = ring * segments + segment;
      const b = ring * segments + next;
      const c = (ring + 1) * segments + segment;
      const d = (ring + 1) * segments + next;
      indices.push(a, c, b, b, c, d);
    }
  }
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds an open-air launch site for assembling rockets directly on the pad.
 */
export function createVabEnvironment(): { group: THREE.Group } {
  const group = new THREE.Group();
  const { map: padMap } = getLaunchpadTextures();
  const groundTexture = createMottledSurfaceTexture(
    '#708663',
    ['#a0b27f', '#405a3e', '#b5b184', '#596f4d', '#799060'],
    [120, 120],
    614
  );
  const concreteTexture = createMottledSurfaceTexture(
    '#969990',
    ['#c5c6b8', '#555e5b', '#81867d', '#b5b6a9'],
    [12, 12],
    273
  );
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTexture.color,
    bumpMap: groundTexture.bump,
    bumpScale: 0.095,
    color: 0xffffff,
    roughness: 1,
  });
  const groundGeometry = new THREE.PlaneGeometry(1800, 1800, 140, 140);
  const groundPositions = groundGeometry.attributes.position;
  for (let i = 0; i < groundPositions.count; i++) {
    const x = groundPositions.getX(i);
    const z = -groundPositions.getY(i);
    const distance = Math.hypot(x, z);
    const fadeT = Math.max(0, Math.min(1, (distance - 60) / 520));
    const fade = fadeT * fadeT * (3 - 2 * fadeT);
    const broadShape = fbm3D(x * 0.0018, z * 0.0018, 0.31, 4, 91);
    const fineShape = fbm3D(x * 0.007, z * 0.007, 0.72, 3, 153);
    groundPositions.setZ(i, (broadShape * 13 + fineShape * 2.2) * fade);
  }
  groundGeometry.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeometry, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.42;
  ground.receiveShadow = true;
  group.add(ground);

  let grassSeed = 28017;
  const grassRandom = () => {
    grassSeed = (grassSeed * 1664525 + 1013904223) >>> 0;
    return grassSeed / 0x100000000;
  };
  const grassBlade = new THREE.ConeGeometry(0.065, 0.48, 5, 1);
  const grass = new THREE.InstancedMesh(
    grassBlade,
    new THREE.MeshStandardMaterial({
      color: 0x8a9b70,
      roughness: 1,
      vertexColors: false,
    }),
    2200
  );
  const grassTransform = new THREE.Object3D();
  let grassCount = 0;
  for (let i = 0; i < 2200; i++) {
    const x = grassRandom() * 420 - 210;
    const z = grassRandom() * 420 - 150;
    const distance = Math.hypot(x, z);
    const onRunway = Math.abs(x) < 11 && z > 34 && z < 245;
    if (distance < 49 || onRunway) continue;

    const fadeT = Math.max(0, Math.min(1, (distance - 60) / 520));
    const fade = fadeT * fadeT * (3 - 2 * fadeT);
    const elevation =
      (fbm3D(x * 0.0018, z * 0.0018, 0.31, 4, 91) * 13 +
        fbm3D(x * 0.007, z * 0.007, 0.72, 3, 153) * 2.2) *
      fade;
    grassTransform.position.set(x, -0.42 + elevation + 0.24, z);
    grassTransform.rotation.set(
      (grassRandom() - 0.5) * 0.16,
      grassRandom() * Math.PI,
      (grassRandom() - 0.5) * 0.16
    );
    const scale = 0.55 + grassRandom() * 1.25;
    grassTransform.scale.set(scale, scale, scale);
    grassTransform.updateMatrix();
    grass.setMatrixAt(grassCount++, grassTransform.matrix);
  }
  grass.count = grassCount;
  grass.instanceMatrix.needsUpdate = true;
  grass.receiveShadow = true;
  group.add(grass);

  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTexture.color,
    bumpMap: concreteTexture.bump,
    bumpScale: 0.018,
    color: 0xd5d4c7,
    roughness: 0.92,
    metalness: 0.03,
  });
  const apron = new THREE.Mesh(new THREE.BoxGeometry(72, 0.48, 72), concreteMat);
  apron.position.set(0, -0.24, 0);
  apron.receiveShadow = true;
  group.add(apron);

  const expansionJointMat = new THREE.MeshBasicMaterial({ color: 0x626963 });
  for (const offset of [-28, -18, -8, 8, 18, 28]) {
    const across = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.012, 70),
      expansionJointMat
    );
    across.position.set(offset, 0.007, 0);
    group.add(across);
    const along = new THREE.Mesh(
      new THREE.BoxGeometry(70, 0.012, 0.055),
      expansionJointMat
    );
    along.position.set(0, 0.007, offset);
    group.add(along);
  }

  const apronStripe = new THREE.MeshStandardMaterial({
    color: 0xe9bf64,
    roughness: 0.85,
  });
  for (const sx of [-1, 1]) {
    for (let z = -29; z <= 29; z += 5) {
      const marker = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.018, 2.6),
        apronStripe
      );
      marker.position.set(sx * 32.8, 0.012, z);
      group.add(marker);
    }
  }

  const runwayMaterial = concreteMat.clone();
  runwayMaterial.map = concreteTexture.color.clone();
  runwayMaterial.bumpMap = concreteTexture.bump.clone();
  runwayMaterial.map.repeat.set(3, 32);
  runwayMaterial.bumpMap?.repeat.copy(runwayMaterial.map.repeat);
  const runway = new THREE.Mesh(
    new THREE.BoxGeometry(15, 0.12, 210),
    runwayMaterial
  );
  runway.position.set(0, -0.05, 135);
  runway.receiveShadow = true;
  group.add(runway);

  const paintMat = new THREE.MeshBasicMaterial({ color: 0xf3edcf });
  for (let z = 55; z < 230; z += 13) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.025, 5.5), paintMat);
    stripe.position.set(0, 0.025, z);
    group.add(stripe);
  }
  const edgeLineMat = new THREE.MeshBasicMaterial({ color: 0xd5d9c6 });
  for (const x of [-6.6, 6.6]) {
    const edgeLine = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 180), edgeLineMat);
    edgeLine.position.set(x, 0.025, 135);
    group.add(edgeLine);
  }

  const runwayArrow = new THREE.Mesh(
    new THREE.ShapeGeometry(
      new THREE.Shape([
        new THREE.Vector2(-2.2, 0),
        new THREE.Vector2(2.2, 0),
        new THREE.Vector2(0, 6),
        new THREE.Vector2(-2.2, 0),
      ])
    ),
    new THREE.MeshBasicMaterial({ color: 0xf3edcf, side: THREE.DoubleSide })
  );
  runwayArrow.rotation.x = -Math.PI / 2;
  runwayArrow.position.set(0, 0.025, 70);
  group.add(runwayArrow);

  const towerMat = new THREE.MeshStandardMaterial({
    color: 0x81959a,
    metalness: 0.62,
    roughness: 0.4,
  });
  const safetyMat = new THREE.MeshStandardMaterial({
    color: 0xe9a43a,
    metalness: 0.3,
    roughness: 0.48,
  });
  const paintedWhite = new THREE.MeshStandardMaterial({
    color: 0xe9eeea,
    metalness: 0.26,
    roughness: 0.42,
  });

  // Open lattice service tower, set clear of the rocket's attachment area.
  const tower = new THREE.Group();
  tower.position.set(-11, 0, -13);
  const towerHeight = 28;
  const towerHalfWidth = 1.8;
  for (const x of [-towerHalfWidth, towerHalfWidth]) {
    for (const z of [-towerHalfWidth, towerHalfWidth]) {
      const leg = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, towerHeight, 0.3),
        towerMat
      );
      leg.position.set(x, towerHeight / 2, z);
      leg.castShadow = true;
      tower.add(leg);
    }
  }
  for (let y = 4; y <= towerHeight; y += 4) {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(towerHalfWidth * 2, 0.16, towerHalfWidth * 2),
      safetyMat
    );
    frame.position.y = y;
    tower.add(frame);

    for (const z of [-towerHalfWidth, towerHalfWidth]) {
      const brace = new THREE.Mesh(
        new THREE.CylinderGeometry(0.065, 0.065, 5.15, 6),
        y % 8 === 0 ? paintedWhite : towerMat
      );
      brace.position.set(0, y - 2, z);
      brace.rotation.z = Math.PI / 4;
      tower.add(brace);
    }
  }

  const accessArm = new THREE.Mesh(
    new THREE.BoxGeometry(8, 0.72, 1.15),
    paintedWhite
  );
  accessArm.position.set(4.5, 17.5, 0);
  tower.add(accessArm);
  const armRail = new THREE.Mesh(
    new THREE.BoxGeometry(4.5, 0.14, 1.2),
    safetyMat
  );
  armRail.position.set(4.5, 18, 0);
  tower.add(armRail);
  const elevatorShaft = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, towerHeight * 0.82, 0.9),
    new THREE.MeshStandardMaterial({
      color: 0x52636a,
      metalness: 0.68,
      roughness: 0.38,
    })
  );
  elevatorShaft.position.set(-0.2, towerHeight * 0.42, 0);
  tower.add(elevatorShaft);

  for (const y of [6, 12, 18, 24]) {
    const platform = new THREE.Mesh(
      new THREE.BoxGeometry(towerHalfWidth * 2.2, 0.16, towerHalfWidth * 2.2),
      new THREE.MeshStandardMaterial({
        color: 0x9ca8a3,
        metalness: 0.4,
        roughness: 0.62,
      })
    );
    platform.position.set(0, y, 0);
    tower.add(platform);

    const railHeight = 0.48;
    for (const z of [-towerHalfWidth, towerHalfWidth]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(towerHalfWidth * 1.8, 0.045, 0.045),
        safetyMat
      );
      rail.position.set(0, y + railHeight, z);
      tower.add(rail);
    }
  }
  group.add(tower);

  const deckColorTexture = concreteTexture.color.clone();
  const deckBumpTexture = concreteTexture.bump.clone();
  deckColorTexture.repeat.set(4, 4);
  deckBumpTexture.repeat.copy(deckColorTexture.repeat);
  const deckMaterial = new THREE.MeshStandardMaterial({
    map: deckColorTexture,
    bumpMap: deckBumpTexture,
    roughness: 0.86,
    metalness: 0.08,
  });
  const serviceDeck = new THREE.Mesh(
    new THREE.CylinderGeometry(6.7, 7.1, 0.34, 64),
    deckMaterial
  );
  serviceDeck.position.y = 0.17;
  serviceDeck.receiveShadow = true;
  group.add(serviceDeck);

  const turntable = new THREE.Mesh(
    new THREE.CylinderGeometry(5.6, 6.0, 0.32, 48),
    new THREE.MeshStandardMaterial({ map: padMap, roughness: 0.65, metalness: 0.25 })
  );
  turntable.position.y = 0.16;
  turntable.receiveShadow = true;
  group.add(turntable);

  // Glowing cyan precision alignment ring on turntable
  const ringGlow = new THREE.Mesh(
    new THREE.RingGeometry(5.65, 5.82, 64),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
  );
  ringGlow.rotation.x = -Math.PI / 2;
  ringGlow.position.y = 0.33;
  group.add(ringGlow);

  const padDetailMat = new THREE.MeshStandardMaterial({
    color: 0x697771,
    metalness: 0.64,
    roughness: 0.36,
  });
  const padMarkMat = new THREE.MeshBasicMaterial({ color: 0xc5a05c });
  for (const radius of [3.7, 4.65, 5.35]) {
    const guideRing = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.025, 8, 96),
      radius === 4.65 ? padMarkMat : padDetailMat
    );
    guideRing.rotation.x = Math.PI / 2;
    guideRing.position.y = 0.337;
    group.add(guideRing);
  }

  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const radialMark = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.014, 1.45),
      i % 3 === 0 ? padMarkMat : padDetailMat
    );
    radialMark.position.set(
      Math.cos(angle) * 4.1,
      0.34,
      Math.sin(angle) * 4.1
    );
    radialMark.rotation.y = -angle;
    group.add(radialMark);

    const bolt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.028, 8),
      padDetailMat
    );
    bolt.position.set(
      Math.cos(angle) * 6.05,
      0.35,
      Math.sin(angle) * 6.05
    );
    group.add(bolt);
  }

  const clampMat = new THREE.MeshStandardMaterial({
    color: 0xd3a44e,
    metalness: 0.62,
    roughness: 0.34,
  });
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const clamp = new THREE.Group();
    clamp.position.set(Math.cos(angle) * 2.5, 0.38, Math.sin(angle) * 2.5);
    clamp.rotation.y = -angle;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.14, 0.52), padDetailMat);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36, 0.42), clampMat);
    jaw.position.set(0.16, 0.2, 0);
    const actuator = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.3, 10),
      padDetailMat
    );
    actuator.rotation.z = Math.PI / 2;
    actuator.position.set(-0.2, 0.08, 0);
    clamp.add(base, jaw, actuator);
    group.add(clamp);
  }

  const safetyRing = new THREE.Mesh(
    new THREE.RingGeometry(7.5, 7.64, 96),
    new THREE.MeshBasicMaterial({ color: 0xe7a83d, side: THREE.DoubleSide })
  );
  safetyRing.rotation.x = -Math.PI / 2;
  safetyRing.position.y = 0.015;
  group.add(safetyRing);

  // Low-poly ridgelines sit on the horizon, leaving the launch pad open to the sky.
  const hills: [number, number, number, number, number][] = [
    [-330, -270, 120, 75, 12],
    [-170, -370, 150, 88, 28],
    [35, -390, 128, 62, 46],
    [265, -320, 165, 92, 64],
    [390, -80, 130, 72, 82],
    [350, 220, 180, 95, 100],
    [70, 390, 160, 82, 118],
    [-230, 330, 185, 98, 136],
    [-410, 80, 140, 80, 154],
  ];
  for (const [x, z, radius, height, seed] of hills) {
    const hill = new THREE.Mesh(
      createRuggedMountain(radius, height, seed),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 1,
        flatShading: false,
        side: THREE.DoubleSide,
      })
    );
    hill.position.set(x, -8, z);
    hill.rotation.y = (x - z) * 0.003;
    hill.scale.z = 0.72;
    hill.receiveShadow = true;
    group.add(hill);
  }

  const treeTrunkMat = new THREE.MeshStandardMaterial({ color: 0x665342, roughness: 1 });
  const treeTopMat = new THREE.MeshStandardMaterial({ color: 0x41634d, roughness: 1 });
  for (const [x, z] of [
    [-66, -68], [-82, -34], [-72, 18], [-94, 62], [-52, 92],
    [67, -76], [88, -24], [76, 38], [98, 72], [52, 102],
    [-134, -112], [126, -128], [-148, 112], [145, 132],
  ]) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 5, 6), treeTrunkMat);
    trunk.position.y = 2.5;
    tree.add(trunk);
    for (let i = 0; i < 3; i++) {
      const canopy = new THREE.Mesh(
        new THREE.ConeGeometry(3.8 - i * 0.55, 6.5, 7),
        treeTopMat
      );
      canopy.position.y = 5.2 + i * 3.2;
      tree.add(canopy);
    }
    tree.position.set(x, 0, z);
    group.add(tree);
  }

  const supportBuilding = new THREE.Group();
  const building = new THREE.Mesh(
    new THREE.BoxGeometry(22, 8, 15),
    new THREE.MeshStandardMaterial({ color: 0xd6ded8, roughness: 0.82 })
  );
  building.position.y = 4;
  supportBuilding.add(building);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(23, 0.65, 16),
    new THREE.MeshStandardMaterial({ color: 0x687d7e, metalness: 0.35, roughness: 0.65 })
  );
  roof.position.y = 8.3;
  supportBuilding.add(roof);
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x426b78,
    metalness: 0.5,
    roughness: 0.28,
    emissive: 0x142a32,
  });
  for (let i = -2; i <= 2; i++) {
    const window = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.7, 0.18), windowMat);
    window.position.set(i * 3.7, 5.1, 7.6);
    supportBuilding.add(window);
  }
  supportBuilding.position.set(-50, 0, -42);
  group.add(supportBuilding);

  const antenna = new THREE.Group();
  const antennaMast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.3, 18, 8),
    towerMat
  );
  antennaMast.position.y = 9;
  antenna.add(antennaMast);
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xff6849 })
  );
  beacon.position.y = 18.2;
  antenna.add(beacon);
  antenna.position.set(44, 0, -48);
  group.add(antenna);

  const tankMat = new THREE.MeshStandardMaterial({
    color: 0xd4dedb,
    metalness: 0.46,
    roughness: 0.34,
  });
  const tankDarkMat = new THREE.MeshStandardMaterial({
    color: 0x7a8984,
    metalness: 0.68,
    roughness: 0.34,
  });
  const pipeMat = new THREE.MeshStandardMaterial({
    color: 0xa5b1aa,
    metalness: 0.82,
    roughness: 0.27,
  });
  for (const [x, z, radius, length] of [
    [26, -38, 3.2, 9.5],
    [38, -36, 2.5, 8],
  ] as [number, number, number, number][]) {
    const tankGroup = new THREE.Group();
    const cylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, length, 40, 4),
      tankMat
    );
    cylinder.rotation.z = Math.PI / 2;
    cylinder.castShadow = true;
    cylinder.receiveShadow = true;
    tankGroup.add(cylinder);

    for (const side of [-1, 1]) {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 32, 20, 0, Math.PI * 2, 0, Math.PI / 2),
        tankMat
      );
      dome.rotation.z = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      dome.position.x = side * length * 0.5;
      tankGroup.add(dome);
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 1.015, radius * 1.015, 0.18, 40),
        tankDarkMat
      );
      collar.rotation.z = Math.PI / 2;
      collar.position.x = side * length * 0.31;
      tankGroup.add(collar);
    }

    for (const supportX of [-length * 0.28, length * 0.28]) {
      const leg = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 2.1, 0.28),
        tankDarkMat
      );
      leg.position.set(supportX, -radius - 0.95, 0);
      tankGroup.add(leg);
      const foot = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 0.14, 1.3),
        tankDarkMat
      );
      foot.position.set(supportX, -radius - 2, 0);
      tankGroup.add(foot);
    }

    for (let bandX = -length * 0.25; bandX <= length * 0.25; bandX += length * 0.25) {
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.002, 0.035, 8, 40),
        pipeMat
      );
      band.rotation.y = Math.PI / 2;
      band.position.x = bandX;
      tankGroup.add(band);
    }
    tankGroup.position.set(x, radius + 2.1, z);
    group.add(tankGroup);
  }

  const transferPipeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(25, 1.4, -34),
    new THREE.Vector3(17, 1.4, -29),
    new THREE.Vector3(12, 1.4, -18),
    new THREE.Vector3(10, 1.4, -7),
  ]);
  const transferPipe = new THREE.Mesh(
    new THREE.TubeGeometry(transferPipeCurve, 36, 0.18, 12, false),
    pipeMat
  );
  transferPipe.castShadow = true;
  group.add(transferPipe);

  const lightPoleMat = new THREE.MeshStandardMaterial({
    color: 0x74827c,
    metalness: 0.75,
    roughness: 0.34,
  });
  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xfff0cc,
    emissive: 0xffd88a,
    emissiveIntensity: 1.5,
    metalness: 0.12,
    roughness: 0.2,
  });
  for (const [x, z] of [[-25, -24], [25, -24], [-25, 24], [25, 24]]) {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.22, 8.5, 12),
      lightPoleMat
    );
    pole.position.set(x, 4.25, z);
    pole.castShadow = true;
    group.add(pole);
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.12, 0.16),
      lightPoleMat
    );
    arm.position.set(x + (x < 0 ? 0.8 : -0.8), 8.35, z);
    group.add(arm);
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.16, 0.5),
      lightMat
    );
    lamp.position.set(x + (x < 0 ? 1.4 : -1.4), 8.2, z);
    group.add(lamp);
    const lampLight = new THREE.PointLight(0xffe6b3, 0.7, 28, 1.8);
    lampLight.position.copy(lamp.position);
    group.add(lampLight);
  }

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(760, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xaed3df, side: THREE.BackSide, fog: false })
  );
  sky.position.y = -85;
  group.add(sky);

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(8, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff0cf, fog: false })
  );
  sun.position.set(195, 175, -340);
  group.add(sun);

  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5ee,
    roughness: 1,
    transparent: true,
    opacity: 0.82,
    fog: false,
  });
  for (const [x, y, z, scale] of [
    [-160, 105, -230, 1],
    [35, 132, -320, 1.2],
    [230, 98, -260, 0.86],
    [315, 120, 50, 1.1],
  ]) {
    const cloud = new THREE.Group();
    for (const [dx, dy, dz, size] of [
      [-9, 0, 0, 7],
      [0, 2.5, 0, 9],
      [10, 0, 0, 6],
      [2, -2, 2, 7],
    ]) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(size, 14, 10), cloudMat);
      puff.position.set(dx, dy, dz);
      cloud.add(puff);
    }
    cloud.position.set(x, y, z);
    cloud.scale.setScalar(scale);
    group.add(cloud);
  }

  return { group };
}

export interface LaunchComplexHandles {
  group: THREE.Group;
  umbilicalArm: THREE.Object3D;
  crewWalkway: THREE.Object3D;
  strobeLight: THREE.Mesh;
  padLights: THREE.PointLight[];
}

export function cloneLaunchComplex(handles: LaunchComplexHandles): LaunchComplexHandles {
  const group = handles.group.clone(true);
  const umbilicalArm = group.getObjectByName('launch-umbilical-arm');
  const crewWalkway = group.getObjectByName('launch-crew-walkway');
  const strobeLight = group.getObjectByName('launch-strobe') as THREE.Mesh | undefined;
  if (!umbilicalArm || !crewWalkway || !strobeLight) {
    throw new Error('Launch complex template is missing animation objects.');
  }
  const padLights: THREE.PointLight[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.PointLight && object.name === 'launch-pad-light') {
      padLights.push(object);
    }
  });
  return { group, umbilicalArm, crewWalkway, strobeLight, padLights };
}

/**
 * Builds the ultra-detailed 3D Spaceport Launch Complex (flame trench, umbilical tower, lightning masts, LOX spheres).
 * Local origin (0,0,0) corresponds to exact rocket basepad surface (+Y up).
 */
export function createLaunchComplex(): LaunchComplexHandles {
  const group = new THREE.Group();
  const { map: padMap, bump: padBump } = getLaunchpadTextures();

  const concreteMat = new THREE.MeshStandardMaterial({
    map: padMap,
    bumpMap: padBump,
    bumpScale: 0.05,
    roughness: 0.85,
    metalness: 0.1,
  });

  const darkConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    roughness: 0.92,
    metalness: 0.08,
  });

  const towerRedMat = new THREE.MeshStandardMaterial({
    color: 0xc23b2b,
    metalness: 0.45,
    roughness: 0.48,
  });

  const whiteTankMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.35,
    roughness: 0.35,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.8,
    roughness: 0.36,
  });

  // 1. Massive Concrete Launch Apron & Raised Launch Mount with Hollow Flame Trench
  const apron = new THREE.Mesh(new THREE.BoxGeometry(72, 2.0, 72), darkConcreteMat);
  apron.position.y = -2.8;
  apron.receiveShadow = true;
  group.add(apron);

  // Left & right raised concrete deck flanking central flame trench
  for (const sx of [-1, 1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(10, 3.6, 26), concreteMat);
    pier.position.set(sx * 7.8, -1.8, 0);
    pier.receiveShadow = true;
    pier.castShadow = true;
    group.add(pier);
  }

  // Launch Ring Platform & 4 Hold-Down Clamps right under rocket (y = 0)
  const deckBridge = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.8, 6.8), steelMat);
  deckBridge.position.y = -0.4;
  group.add(deckBridge);

  // Flame Deflector Wedge inside trench underneath rocket
  const deflector = new THREE.Mesh(
    new THREE.ConeGeometry(4.2, 4.0, 4),
    steelMat
  );
  deflector.rotation.y = Math.PI / 4;
  deflector.position.set(0, -1.8, 0);
  group.add(deflector);

  // 4 Hold-Down Clamp Posts
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 0.45), towerRedMat);
    post.position.set(Math.cos(a) * 2.5, 0.4, Math.sin(a) * 2.5);
    group.add(post);
  }

  // 2. Red-and-White Lattice Launch Umbilical Tower (40m tall at x = -8.2)
  const tower = new THREE.Group();
  tower.position.set(-8.6, 0, 0);
  const towerH = 40;
  const halfW = 2.1;

  // 4 Corner Steel Lattice Columns
  for (const cx of [-halfW, halfW]) {
    for (const cz of [-halfW, halfW]) {
      const col = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, towerH, 0.42),
        towerRedMat
      );
      col.position.set(cx, towerH * 0.5, cz);
      col.castShadow = true;
      tower.add(col);
    }
  }

  // Cross-bracing bays every 4m
  const bays = 10;
  const bayH = towerH / bays;
  const braceGeo = new THREE.BoxGeometry(halfW * 2, 0.22, 0.22);
  const diagGeo = new THREE.CylinderGeometry(0.11, 0.11, Math.hypot(halfW * 2, bayH), 6);

  for (let b = 0; b < bays; b++) {
    const y0 = b * bayH;
    const mat = b % 2 === 0 ? towerRedMat : whiteTankMat;

    // Horizontal bay frames
    for (const cz of [-halfW, halfW]) {
      const hBar = new THREE.Mesh(braceGeo, mat);
      hBar.position.set(0, y0 + bayH, cz);
      tower.add(hBar);

      // Diagonal truss strut
      const d = new THREE.Mesh(diagGeo, mat);
      d.position.set(0, y0 + bayH * 0.5, cz);
      d.rotation.z = (b % 2 === 0 ? 1 : -1) * Math.atan2(halfW * 2, bayH);
      tower.add(d);
    }
    for (const cx of [-halfW, halfW]) {
      const sideBar = new THREE.Mesh(braceGeo, mat);
      sideBar.rotation.y = Math.PI / 2;
      sideBar.position.set(cx, y0 + bayH, 0);
      tower.add(sideBar);
    }
  }

  // Elevator core column inside tower
  const elevator = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, towerH * 0.95, 1.4),
    steelMat
  );
  elevator.position.y = towerH * 0.475;
  tower.add(elevator);

  // Hammerhead Crane + Lightning Mast on top of tower
  const craneBoom = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1.1, 1.4), towerRedMat);
  craneBoom.position.set(2.2, towerH + 0.55, 0);
  tower.add(craneBoom);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.2, 6, 8), whiteTankMat);
  mast.position.set(0, towerH + 3.0, 0);
  tower.add(mast);

  const strobeLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xff2222 })
  );
  strobeLight.name = 'launch-strobe';
  strobeLight.position.set(0, towerH + 6.1, 0);
  tower.add(strobeLight);

  // Retractable Umbilical Arm & Crew Access Arm
  const umbilicalPivot = new THREE.Group();
  umbilicalPivot.name = 'launch-umbilical-arm';
  umbilicalPivot.position.set(halfW, 13.5, 0);
  const armMesh = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.5, 0.7), whiteTankMat);
  armMesh.position.x = 2.8;
  umbilicalPivot.add(armMesh);
  tower.add(umbilicalPivot);

  const crewPivot = new THREE.Group();
  crewPivot.name = 'launch-crew-walkway';
  crewPivot.position.set(halfW, 24.5, 0);
  const crewArm = new THREE.Mesh(new THREE.BoxGeometry(6.0, 1.4, 1.3), whiteTankMat);
  crewArm.position.x = 3.0;
  crewPivot.add(crewArm);
  tower.add(crewPivot);

  group.add(tower);

  // 3. 4 Corner Lightning Arrestor Towers
  const mastPos: [number, number][] = [
    [-26, -26],
    [26, -26],
    [-26, 26],
    [26, 26],
  ];
  for (const [mx, mz] of mastPos) {
    const lTower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 1.0, 48, 8),
      whiteTankMat
    );
    lTower.position.set(mx, 22, mz);
    lTower.castShadow = true;
    group.add(lTower);

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff3b30 })
    );
    beacon.position.set(mx, 46.2, mz);
    group.add(beacon);
  }

  // 4. Cryogenic Propellant Sphere Farm (LOX & LH2 tanks + pipelines)
  for (const [sx, sz, rad] of [
    [-24, 10, 3.6],
    [-24, -10, 3.2],
  ] as [number, number, number][]) {
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(rad, 28, 20),
      whiteTankMat
    );
    sphere.position.set(sx, rad + 1.2, sz);
    sphere.castShadow = true;
    group.add(sphere);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const leg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.22, rad * 1.4, 8),
        steelMat
      );
      leg.position.set(
        sx + Math.cos(a) * rad * 0.72,
        rad * 0.4,
        sz + Math.sin(a) * rad * 0.72
      );
      group.add(leg);
    }
  }

  // Cryogenic pipe from sphere farm to pad
  const pipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.26, 18, 12),
    whiteTankMat
  );
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(-15, 0.4, 6);
  group.add(pipe);

  // 5. Distant VAB Building Silhouette along Pad Road
  const distVab = new THREE.Mesh(
    new THREE.BoxGeometry(36, 44, 34),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 })
  );
  distVab.position.set(-140, 20, -45);
  group.add(distVab);

  // Pad floodlights
  const padLights: THREE.PointLight[] = [];
  for (const [lx, lz] of [
    [14, 14],
    [-14, -14],
  ]) {
    const pl = new THREE.PointLight(0xfff4d6, 3.0, 90, 0.8);
    pl.name = 'launch-pad-light';
    pl.position.set(lx, 12, lz);
    group.add(pl);
    padLights.push(pl);
  }

  return {
    group,
    umbilicalArm: umbilicalPivot,
    crewWalkway: crewPivot,
    strobeLight,
    padLights,
  };
}

export interface PlanetMeshBundle {
  body: CelestialBodyDef;
  group: THREE.Group;
  surfaceMesh: THREE.Mesh;
  atmosphereMesh?: THREE.Mesh;
  atmosphereMat?: THREE.ShaderMaterial;
  cloudsMesh?: THREE.Mesh;
  nightLightsMesh?: THREE.Mesh;
  nightLightsMat?: THREE.ShaderMaterial;
  coronaMesh?: THREE.Mesh;
}

/**
 * Creates a displaced 3D planetary body mesh with atmosphere rim shader, clouds, and Earth night lights.
 */
export function createCelestialBodyMesh(body: CelestialBodyDef): PlanetMeshBundle {
  const group = new THREE.Group();
  const tex = getPlanetTextures(body);

  const isMajor =
    body.id === 'earth' ||
    body.id === 'moon' ||
    body.id === 'mars' ||
    body.id === 'jupiter' ||
    body.id === 'saturn' ||
    body.id === 'uranus' ||
    body.id === 'neptune' ||
    body.id === 'sun';
  const isRockyWorld = [
    'earth',
    'moon',
    'mercury',
    'mars',
    'phobos',
    'deimos',
    'europa',
    'ganymede',
  ].includes(body.id);
  const segW = isRockyWorld ? 256 : isMajor ? 128 : 96;
  const segH = isRockyWorld ? 192 : isMajor ? 96 : 72;

  // Normalized unit sphere scaled by body.radius (or displaced vertices directly at body.radius!)
  const geo = new THREE.SphereGeometry(1, segW, segH);

  // Displace vertices by exact deterministic terrain height!
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const detailSeed = body.id
    .split('')
    .reduce((seed, character) => seed * 31 + character.charCodeAt(0), 17);
  for (let i = 0; i < posAttr.count; i++) {
    const nx = posAttr.getX(i);
    const ny = posAttr.getY(i);
    const nz = posAttr.getZ(i);
    const terrainHeight = sampleSurfaceElevation(body, nx, ny, nz);
    const fineDetail =
      body.terrainAmplitude > 0 &&
      !(body.id === 'earth' && nx > 0.96 && Math.abs(ny) < 0.04)
      ? fbm3D(nx * 58, ny * 58, nz * 58, 2, detailSeed) *
          body.terrainAmplitude * 0.045
        : 0;
    const h = terrainHeight + fineDetail;
    const r = body.radius + h;
    posAttr.setXYZ(i, nx * r, ny * r, nz * r);
  }
  geo.computeVertexNormals();

  let surfaceMat: THREE.Material;
  if (body.id === 'sun') {
    surfaceMat = new THREE.MeshBasicMaterial({
      map: tex.map,
      color: 0xffe484,
    });
  } else {
    surfaceMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      bumpMap: tex.bumpMap,
      bumpScale: body.terrainAmplitude > 0 ? body.terrainAmplitude * 0.35 : 80,
      roughnessMap: tex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    });
  }

  const surfaceMesh = new THREE.Mesh(geo, surfaceMat);
  surfaceMesh.receiveShadow = body.id !== 'sun';
  group.add(surfaceMesh);

  if (body.id === 'saturn') {
    const ringBands: [number, number, string, number][] = [
      [1.24, 1.48, '#9d8b6a', 0.52],
      [1.52, 1.88, '#dfd0ac', 0.82],
      [1.9, 2.04, '#85775f', 0.46],
      [2.08, 2.32, '#c6b58f', 0.68],
    ];
    for (const [innerScale, outerScale, color, opacity] of ringBands) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(
          body.radius * innerScale,
          body.radius * outerScale,
          256,
          2
        ),
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.95,
          metalness: 0.02,
          side: THREE.DoubleSide,
          transparent: true,
          opacity,
          depthWrite: false,
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.renderOrder = 2;
      group.add(ring);
    }
  }

  const bundle: PlanetMeshBundle = {
    body,
    group,
    surfaceMesh,
  };

  // Night lights layer for Earth (hugs displaced terrain via shared geometry + polygonOffset)
  if (tex.nightLightsMap) {
    const nightMat = new THREE.ShaderMaterial({
      vertexShader: NIGHT_LIGHTS_VERT,
      fragmentShader: NIGHT_LIGHTS_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uNightMap: { value: tex.nightLightsMap },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      },
    });
    const nightMesh = new THREE.Mesh(geo, nightMat);
    group.add(nightMesh);
    bundle.nightLightsMesh = nightMesh;
    bundle.nightLightsMat = nightMat;
  }

  // Dynamic cloud shell for Earth
  if (tex.cloudsMap) {
    const cloudMat = new THREE.MeshStandardMaterial({
      map: tex.cloudsMap,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      roughness: 0.9,
    });
    const cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(body.radius + 3200, 96, 64),
      cloudMat
    );
    group.add(cloudMesh);
    bundle.cloudsMesh = cloudMesh;
  }

  // Atmospheric Rayleigh/Mie Rim Shader (BackSide renders both sky dome from pad & outer halo from space!)
  if (body.hasAtmosphere && body.id !== 'sun') {
    const atmoRadius = body.radius + body.atmosphereHeight * 1.15;
    const atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uAtmoColor: { value: new THREE.Color(body.atmosphereColor) },
        uIntensity: { value: body.id === 'venus' ? 1.05 : 0.88 },
      },
    });
    const atmoMesh = new THREE.Mesh(new THREE.SphereGeometry(atmoRadius, 64, 48), atmoMat);
    group.add(atmoMesh);
    bundle.atmosphereMesh = atmoMesh;
    bundle.atmosphereMat = atmoMat;
  }

  // Sun glowing corona halo
  if (body.id === 'sun') {
    const coronaMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: /* glsl */ `
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          float d = max(0.0, dot(normalize(vWorldNormal), normalize(vViewDir)));
          float glow = pow(1.0 - d, 1.8) * 1.1 + 0.18;
          gl_FragColor = vec4(1.0, 0.65, 0.2, clamp(glow, 0.0, 0.95));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const coronaMesh = new THREE.Mesh(
      new THREE.SphereGeometry(body.radius * 1.25, 48, 36),
      coronaMat
    );
    group.add(coronaMesh);
    bundle.coronaMesh = coronaMesh;
  }

  return bundle;
}

/**
 * Generates crisp multi-color starfield + subtle Milky Way galactic band centered on camera.
 */
export function createStarfield(starCount = 4500): THREE.Points {
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const dist = 3.5e8;

  const palette = [
    new THREE.Color(0xcad8ff), // O/B blue-white
    new THREE.Color(0xffffff), // A/F pure white
    new THREE.Color(0xfff4d8), // G yellow-white
    new THREE.Color(0xffd2a1), // K warm orange
  ];

  for (let i = 0; i < starCount; i++) {
    // 35% concentrated along inclined Milky Way band
    const inBand = i < starCount * 0.35;
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    let y = inBand ? u * 0.24 : u;
    const rHoriz = Math.sqrt(Math.max(0, 1 - y * y));
    let x = rHoriz * Math.cos(theta);
    let z = rHoriz * Math.sin(theta);

    // Tilt Milky Way band ~32 deg
    if (inBand) {
      const tilt = 0.56;
      const ny = y * Math.cos(tilt) - z * Math.sin(tilt);
      const nz = y * Math.sin(tilt) + z * Math.cos(tilt);
      y = ny;
      z = nz;
    }

    positions[i * 3] = x * dist;
    positions[i * 3 + 1] = y * dist;
    positions[i * 3 + 2] = z * dist;

    const col = palette[i % palette.length];
    const mag = 0.35 + Math.pow(Math.random(), 2.2) * 0.65;
    colors[i * 3] = col.r * mag;
    colors[i * 3 + 1] = col.g * mag;
    colors[i * 3 + 2] = col.b * mag;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 2.0,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

/**
 * Computes exact body-local transform for the Earth Launch Complex at EARTH_LAUNCHPAD_DIR.
 */
export function alignLaunchComplexToEarth(complex: THREE.Group) {
  alignLaunchComplexToBody(complex, BODY_MAP.earth);
}

export function alignLaunchComplexToBody(
  complex: THREE.Group,
  body: CelestialBodyDef
) {
  const normal = new THREE.Vector3(
    EARTH_LAUNCHPAD_DIR.x,
    EARTH_LAUNCHPAD_DIR.y,
    EARTH_LAUNCHPAD_DIR.z
  ).normalize();
  const pos = normal.clone().multiplyScalar(body.radius + LAUNCHPAD_ELEVATION);
  complex.position.copy(pos);
  // Align local +Y to Earth radial normal
  complex.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
}

export function getPlanetList(): CelestialBodyDef[] {
  return SOLAR_SYSTEM;
}
