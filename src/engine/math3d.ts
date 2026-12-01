import { PARTS_MAP } from '../data/partsCatalog';
import { BODY_MAP, SOLAR_SYSTEM } from '../data/solarSystem';
import {
  CelestialBodyDef,
  EncounterPrediction,
  OrbitalElements,
  Vec3,
} from '../types/physics';
import { PlacedPart, RocketEngineeringStats, StageStats } from '../types/rocket';

export function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function v3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function v3LenSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function v3Norm(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z);
  if (l < 1e-12) return { x: 0, y: 1, z: 0 };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function rotateVecByQuat(
  v: Vec3,
  q: [number, number, number, number]
): Vec3 {
  const [qx, qy, qz, qw] = q;
  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

export function rotateVecByEulerXYZ(
  v: Vec3,
  rotation: [number, number, number]
): Vec3 {
  const [x, y, z] = rotation;
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const cz = Math.cos(z);
  const sz = Math.sin(z);

  return {
    x: (cy * cz) * v.x + (sx * sy * cz - cx * sz) * v.y + (cx * sy * cz + sx * sz) * v.z,
    y: (cy * sz) * v.x + (sx * sy * sz + cx * cz) * v.y + (cx * sy * sz - sx * cz) * v.z,
    z: -sy * v.x + sx * cy * v.y + cx * cy * v.z,
  };
}

export function conjugateQuat(
  q: [number, number, number, number]
): [number, number, number, number] {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function multiplyQuat(
  a: [number, number, number, number],
  b: [number, number, number, number]
): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function normalizeQuat(
  q: [number, number, number, number]
): [number, number, number, number] {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l < 1e-12) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function quatFromAxisAngle(
  axis: Vec3,
  angle: number
): [number, number, number, number] {
  const half = angle * 0.5;
  const s = Math.sin(half);
  const n = v3Norm(axis);
  return [n.x * s, n.y * s, n.z * s, Math.cos(half)];
}

/**
 * Compute body's position & velocity relative to its parent at time t (seconds).
 * Uses Y-up right-handed ecliptic plane (XZ = orbital plane, Y = ecliptic north).
 */
export function getBodyStateRelativeToParent(
  body: CelestialBodyDef,
  t: number
): { pos: Vec3; vel: Vec3 } {
  if (!body.parentId || body.semiMajorAxis <= 0) {
    return { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
  }
  const parent = BODY_MAP[body.parentId];
  const mu = parent.mu;
  const a = body.semiMajorAxis;
  const e = body.eccentricity;
  const n = Math.sqrt(mu / (a * a * a));
  let M = (body.meanAnomaly0 + n * t) % (2 * Math.PI);
  if (M < 0) M += 2 * Math.PI;

  // Solve Kepler's equation M = E - e sin(E) via Newton-Raphson
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 6; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusE2 = Math.sqrt(Math.max(1e-12, 1 - e * e));
  const r = a * (1 - e * cosE);

  // Position and velocity in perifocal frame (orbital plane: X_p, Z_p)
  const xOrb = a * (cosE - e);
  const zOrb = a * sqrtOneMinusE2 * sinE;

  const vFactor = Math.sqrt(mu * a) / r;
  const vxOrb = -vFactor * sinE;
  const vzOrb = vFactor * sqrtOneMinusE2 * cosE;

  // Rotate by argPeriapsis, inclination (around X), and LAN (around Y)
  const cosW = Math.cos(body.argPeriapsis);
  const sinW = Math.sin(body.argPeriapsis);
  const cosI = Math.cos(body.inclination);
  const sinI = Math.sin(body.inclination);
  const cosO = Math.cos(body.lan);
  const sinO = Math.sin(body.lan);

  const transformVec = (px: number, pz: number): Vec3 => {
    // Rotate by omega in XZ plane
    const x1 = px * cosW - pz * sinW;
    const z1 = px * sinW + pz * cosW;
    // Tilt by inclination around X
    const y2 = z1 * sinI;
    const z2 = z1 * cosI;
    // Rotate by LAN around Y
    return {
      x: x1 * cosO - z2 * sinO,
      y: y2,
      z: x1 * sinO + z2 * cosO,
    };
  };

  return {
    pos: transformVec(xOrb, zOrb),
    vel: transformVec(vxOrb, vzOrb),
  };
}

/**
 * Get absolute heliocentric position & velocity of any celestial body at time t.
 */
export function getBodyHeliocentricState(
  bodyId: string,
  t: number
): { pos: Vec3; vel: Vec3 } {
  const body = BODY_MAP[bodyId];
  if (!body || !body.parentId) {
    return { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
  }
  const rel = getBodyStateRelativeToParent(body, t);
  const parent = getBodyHeliocentricState(body.parentId, t);
  return {
    pos: v3Add(parent.pos, rel.pos),
    vel: v3Add(parent.vel, rel.vel),
  };
}

/**
 * Convert orbital state (r, v) around body with gravitational parameter mu and radius R
 * into Keplerian OrbitalElements.
 */
export function computeOrbitalElements(
  rVec: Vec3,
  vVec: Vec3,
  mu: number,
  bodyRadius: number
): OrbitalElements {
  const r = v3Len(rVec);
  const v2 = v3LenSq(vVec);
  const h = v3Cross(rVec, vVec);
  const hMag = v3Len(h);

  const rv = v3Dot(rVec, vVec);
  const eVec: Vec3 = {
    x: ((v2 - mu / r) * rVec.x - rv * vVec.x) / mu,
    y: ((v2 - mu / r) * rVec.y - rv * vVec.y) / mu,
    z: ((v2 - mu / r) * rVec.z - rv * vVec.z) / mu,
  };
  const e = v3Len(eVec);
  const specificEnergy = 0.5 * v2 - mu / r;
  const isHyperbolic = e >= 1.0 || specificEnergy >= 0;

  let a = -mu / (2 * specificEnergy);
  if (!Number.isFinite(a) || Math.abs(specificEnergy) < 1e-9) {
    a = 1e15;
  }

  // Inclination relative to Y-up ecliptic normal (0, 1, 0)
  const cosI = hMag > 1e-9 ? Math.max(-1, Math.min(1, h.y / hMag)) : 1;
  const inclination = Math.acos(cosI);

  // Node vector n = (0,1,0) x h = (h.z, 0, -h.x)
  const node = { x: h.z, y: 0, z: -h.x };
  const nMag = v3Len(node);

  let lan = 0;
  if (nMag > 1e-9) {
    lan = Math.atan2(-node.z, node.x);
    if (lan < 0) lan += 2 * Math.PI;
  }

  let argPeriapsis = 0;
  if (nMag > 1e-9 && e > 1e-6) {
    const cosW = Math.max(-1, Math.min(1, v3Dot(node, eVec) / (nMag * e)));
    argPeriapsis = Math.acos(cosW);
    if (eVec.y < 0) argPeriapsis = 2 * Math.PI - argPeriapsis;
  } else if (e > 1e-6) {
    argPeriapsis = Math.atan2(eVec.z, eVec.x);
  }

  let trueAnomaly = 0;
  if (e > 1e-6) {
    const cosNu = Math.max(-1, Math.min(1, v3Dot(eVec, rVec) / (e * r)));
    trueAnomaly = Math.acos(cosNu);
    if (rv < 0) trueAnomaly = 2 * Math.PI - trueAnomaly;
  } else {
    trueAnomaly = Math.atan2(rVec.z, rVec.x);
  }

  const p = isHyperbolic
    ? (hMag * hMag) / mu
    : a * (1 - e * e);
  const rPeri = p / (1 + e);
  const rApo = isHyperbolic ? Infinity : a * (1 + e);

  const periapsisAlt = rPeri - bodyRadius;
  const apoapsisAlt = isHyperbolic ? Infinity : rApo - bodyRadius;

  let period = Infinity;
  let timeToPeriapsis = 0;
  let timeToApoapsis = Infinity;

  if (!isHyperbolic && a > 0) {
    period = 2 * Math.PI * Math.sqrt((a * a * a) / mu);
    const cosE = (e + Math.cos(trueAnomaly)) / (1 + e * Math.cos(trueAnomaly));
    const sinE =
      (Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(trueAnomaly)) /
      (1 + e * Math.cos(trueAnomaly));
    let E = Math.atan2(sinE, cosE);
    if (E < 0) E += 2 * Math.PI;
    const M = E - e * Math.sin(E);
    const n = Math.sqrt(mu / (a * a * a));
    const timeSincePeri = M / n;
    timeToPeriapsis = period - timeSincePeri;
    const halfPeriod = period * 0.5;
    timeToApoapsis =
      timeSincePeri <= halfPeriod
        ? halfPeriod - timeSincePeri
        : period + halfPeriod - timeSincePeri;
  }

  return {
    semiMajorAxis: a,
    eccentricity: e,
    inclination,
    lan,
    argPeriapsis,
    trueAnomaly,
    apoapsisAlt,
    periapsisAlt,
    period,
    timeToApoapsis,
    timeToPeriapsis,
    isHyperbolic,
    specificEnergy,
    angularMomentum: h,
    eccentricityVec: eVec,
  };
}

/**
 * Sample 3D orbital trajectory points relative to the SOI body.
 */
export function sampleOrbitTrajectory(
  rVec: Vec3,
  vVec: Vec3,
  mu: number,
  bodyRadius: number,
  soiRadius: number,
  segments = 160
): { points: Vec3[]; elements: OrbitalElements } {
  const el = computeOrbitalElements(rVec, vVec, mu, bodyRadius);
  const h = el.angularMomentum;
  const hMag = v3Len(h);
  if (hMag < 1e-6) {
    return { points: [rVec], elements: el };
  }

  const e = el.eccentricity;
  const p = (hMag * hMag) / mu;

  // Orthonormal basis in orbital plane: P along eccentricity vector, Q perpendicular in plane
  const hHat = v3Norm(h);
  const pHat =
    e > 1e-6
      ? v3Norm(el.eccentricityVec)
      : v3Norm(rVec);
  const qHat = v3Norm(v3Cross(hHat, pHat));

  const points: Vec3[] = [];

  if (!el.isHyperbolic) {
    for (let i = 0; i <= segments; i++) {
      const nu = (i / segments) * Math.PI * 2;
      const r = p / (1 + e * Math.cos(nu));
      if (!Number.isFinite(r) || r <= 0) continue;
      const pt = v3Add(
        v3Scale(pHat, r * Math.cos(nu)),
        v3Scale(qHat, r * Math.sin(nu))
      );
      points.push(pt);
    }
  } else {
    const nuAsym = Math.acos(Math.max(-0.9999, -1 / e)) * 0.96;
    const maxNu = Math.min(nuAsym, Math.PI * 0.92);
    const minNu = -maxNu;
    for (let i = 0; i <= segments; i++) {
      const nu = minNu + (i / segments) * (maxNu - minNu);
      const denom = 1 + e * Math.cos(nu);
      if (denom <= 0.01) continue;
      const r = p / denom;
      if (r > soiRadius * 1.4) continue;
      const pt = v3Add(
        v3Scale(pHat, r * Math.cos(nu)),
        v3Scale(qHat, r * Math.sin(nu))
      );
      points.push(pt);
    }
  }

  return { points, elements: el };
}

/**
 * Predict close encounter / SOI entry with child bodies (e.g. Moon) or target body
 * along the current ballistic orbit over the next orbital period.
 */
export function predictEncounters(
  rVec: Vec3,
  vVec: Vec3,
  soiBodyId: string,
  simTime: number
): EncounterPrediction | null {
  const soiBody = BODY_MAP[soiBodyId];
  if (!soiBody) return null;
  const children = SOLAR_SYSTEM.filter((b) => b.parentId === soiBodyId);
  if (children.length === 0) return null;

  const el = computeOrbitalElements(rVec, vVec, soiBody.mu, soiBody.radius);
  const horizon = el.isHyperbolic
    ? 60000
    : Math.min(el.period * 1.25, 450000);

  const steps = 120;
  const dt = horizon / steps;
  let r = { ...rVec };
  let v = { ...vVec };

  let best: EncounterPrediction | null = null;

  for (let i = 1; i <= steps; i++) {
    // Velocity Verlet step
    const rLen = v3Len(r);
    if (rLen < soiBody.radius * 0.8) break;
    const a1 = v3Scale(r, -soiBody.mu / (rLen * rLen * rLen));
    const rNext = v3Add(r, v3Add(v3Scale(v, dt), v3Scale(a1, 0.5 * dt * dt)));
    const rNextLen = v3Len(rNext);
    if (rNextLen < soiBody.radius * 0.8) break;
    const a2 = v3Scale(rNext, -soiBody.mu / (rNextLen * rNextLen * rNextLen));
    const vNext = v3Add(v, v3Scale(v3Add(a1, a2), 0.5 * dt));

    r = rNext;
    v = vNext;
    const tFuture = simTime + i * dt;

    for (const child of children) {
      const childState = getBodyStateRelativeToParent(child, tFuture);
      const dist = v3Len(v3Sub(r, childState.pos));
      if (dist <= child.soiRadius) {
        const relVel = v3Sub(v, childState.vel);
        const relPos = v3Sub(r, childState.pos);
        const childEl = computeOrbitalElements(
          relPos,
          relVel,
          child.mu,
          child.radius
        );
        if (!best || dist < best.closestDistance) {
          best = {
            bodyId: child.id,
            bodyName: child.name,
            bodyNameKo: child.nameKo,
            closestDistance: dist,
            periapsisAlt: childEl.periapsisAlt,
            timeToEncounter: i * dt,
          };
        }
      }
    }
  }

  return best;
}

/**
 * Compute comprehensive VAB rocket engineering telemetry (CoM, CoT, TWR, Delta-V per stage).
 */
export function computeRocketStats(parts: PlacedPart[]): RocketEngineeringStats {
  if (parts.length === 0) {
    return {
      totalWetMass: 0,
      totalDryMass: 0,
      totalThrustSL: 0,
      totalDeltaV: 0,
      launchTWR: 0,
      partCount: 0,
      height: 0,
      width: 0,
      centerOfMass: [0, 0, 0],
      centerOfThrust: null,
      stages: [],
      hasCommandPod: false,
      hasEngine: false,
    };
  }

  let totalWetMass = 0;
  let totalDryMass = 0;
  let comX = 0;
  let comY = 0;
  let comZ = 0;

  let minY = Infinity;
  let maxY = -Infinity;
  let maxRadius = 0;
  let hasCommandPod = false;
  let hasEngine = false;

  const maxStage = parts.reduce((m, p) => Math.max(m, p.stage), 0);

  for (const p of parts) {
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    const wet = def.dryMass + def.fuelMass;
    totalWetMass += wet;
    totalDryMass += def.dryMass;
    comX += p.position[0] * wet;
    comY += p.position[1] * wet;
    comZ += p.position[2] * wet;

    minY = Math.min(minY, p.position[1] - def.height * 0.5);
    maxY = Math.max(maxY, p.position[1] + def.height * 0.5);
    const rad = Math.hypot(p.position[0], p.position[2]) + def.width * 0.5;
    maxRadius = Math.max(maxRadius, rad);

    if (def.category === 'pods') hasCommandPod = true;
    if (def.category === 'engines') hasEngine = true;
  }

  const centerOfMass: [number, number, number] =
    totalWetMass > 0
      ? [comX / totalWetMass, comY / totalWetMass, comZ / totalWetMass]
      : [0, 0, 0];

  // Stage-by-stage Delta-V & TWR calculation
  // Note: stage 0 is ignited first (launchpad), higher stages fire later.
  // Mass dropped when stage s activates includes decoupled parts belonging to earlier stages (< s)
  const stages: StageStats[] = [];
  let totalDeltaV = 0;

  // Build parent->children map to determine decoupled subtrees per stage
  const childrenOf = new Map<string, PlacedPart[]>();
  for (const p of parts) {
    if (p.parentId) {
      const list = childrenOf.get(p.parentId) ?? [];
      list.push(p);
      childrenOf.set(p.parentId, list);
    }
  }

  // For clean VAB engineering estimation:
  // A part belongs to "active payload above or at stage S" if its stage >= S
  // (or if it's a pod/nosecone/chute whose stage >= S).
  // Specifically, parts discarded at stage S are decouplers of stage S and everything attached on the side away from root!
  // Let's compute stage wetMass, fuel, thrust accurately using subtree separation:
  const rootPart = parts.find((p) => p.attachType === 'root') ?? parts[0];

  // Assign each part the stage at which it is jettisoned (Infinity if never jettisoned)
  const jettisonStage = new Map<string, number>();
  const assignJettison = (part: PlacedPart, currentJettison: number) => {
    const def = PARTS_MAP[part.partId];
    let selfJettison = currentJettison;
    if (
      def &&
      (def.stageAction === 'decouple' || def.stageAction === 'radial_decouple')
    ) {
      selfJettison = Math.min(currentJettison, part.stage);
    }
    jettisonStage.set(part.instanceId, selfJettison);
    const kids = childrenOf.get(part.instanceId) ?? [];
    for (const k of kids) {
      let kidJettison = currentJettison;
      if (def?.stageAction === 'decouple' && k.position[1] < part.position[1]) {
        kidJettison = Math.min(currentJettison, part.stage);
      } else if (def?.stageAction === 'radial_decouple') {
        kidJettison = Math.min(currentJettison, part.stage);
      }
      assignJettison(k, kidJettison);
    }
  };
  if (rootPart) {
    assignJettison(rootPart, Infinity);
  }

  let launchTWR = 0;
  let totalThrustSL = 0;
  let cotX = 0;
  let cotY = 0;
  let cotZ = 0;
  let cotWeight = 0;

  for (let s = 0; s <= maxStage; s++) {
    let thrustSL = 0;
    let thrustVac = 0;
    let weightedIsp = 0;
    let enginesCount = 0;

    let stageWetMass = 0;
    let stageFuel = 0;

    for (const p of parts) {
      const def = PARTS_MAP[p.partId];
      if (!def) continue;
      const jet = jettisonStage.get(p.instanceId) ?? Infinity;
      const aliveAtStage = jet > s;
      if (!aliveAtStage) continue;

      stageWetMass += def.dryMass + def.fuelMass;

      if (def.category === 'engines' && p.stage === s && def.thrust) {
        enginesCount++;
        const ispSL = def.ispSL ?? 250;
        const ispVac = def.ispVac ?? 300;
        const slFactor = ispSL / ispVac;
        thrustVac += def.thrust;
        thrustSL += def.thrust * slFactor;
        weightedIsp += def.thrust * (s === 0 ? ispSL : ispVac);

        if (s === 0) {
          cotX += p.position[0] * def.thrust;
          cotY += p.position[1] * def.thrust;
          cotZ += p.position[2] * def.thrust;
          cotWeight += def.thrust;
        }
      }
    }

    for (const p of parts) {
      const def = PARTS_MAP[p.partId];
      if (!def || def.fuelMass <= 0) continue;
      const jet = jettisonStage.get(p.instanceId) ?? Infinity;
      if (jet <= s) continue;
      if (
        (def.fuelType === 'solid' ||
          def.fuelType === 'liquid' ||
          def.fuelType === 'xenon') &&
        p.stage === s
      ) {
        stageFuel += def.fuelMass;
      }
    }

    if (enginesCount > 0 && stageFuel === 0) {
      for (const p of parts) {
        const def = PARTS_MAP[p.partId];
        if (!def || def.fuelMass <= 0 || def.fuelType !== 'liquid') continue;
        const jet = jettisonStage.get(p.instanceId) ?? Infinity;
        if (jet > s && jet <= s + 1) {
          stageFuel += def.fuelMass;
        }
      }
    }

    const avgIsp = thrustVac > 0 ? weightedIsp / thrustVac : 0;
    const stageDryMass = Math.max(0.01, stageWetMass - stageFuel);
    const dv =
      enginesCount > 0 && stageFuel > 0 && stageWetMass > stageDryMass
        ? avgIsp * 9.80665 * Math.log(stageWetMass / stageDryMass)
        : 0;
    const twr =
      stageWetMass > 0 ? (s === 0 ? thrustSL : thrustVac) / (stageWetMass * 9.81) : 0;
    const mdot = avgIsp > 0 ? thrustVac / (avgIsp * 9.80665) : 0;
    const burnTime = mdot > 0 ? stageFuel / mdot : 0;

    if (s === 0) {
      launchTWR = twr;
      totalThrustSL = thrustSL;
    }

    totalDeltaV += dv;

    if (enginesCount > 0 || parts.some((p) => p.stage === s)) {
      stages.push({
        stageIndex: s,
        wetMass: stageWetMass,
        dryMass: stageDryMass,
        thrustSL,
        thrustVac,
        twr,
        deltaV: dv,
        burnTime,
        enginesCount,
      });
    }
  }

  const centerOfThrust: [number, number, number] | null =
    cotWeight > 0
      ? [cotX / cotWeight, cotY / cotWeight, cotZ / cotWeight]
      : null;

  return {
    totalWetMass,
    totalDryMass,
    totalThrustSL,
    totalDeltaV,
    launchTWR,
    partCount: parts.length,
    height: Math.max(0, maxY - minY),
    width: maxRadius * 2,
    centerOfMass,
    centerOfThrust,
    stages,
    hasCommandPod,
    hasEngine,
  };
}

export function formatDistance(meters: number): string {
  const abs = Math.abs(meters);
  const sign = meters < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)} Gm`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)} Mm`;
  if (abs >= 1e4) return `${sign}${(abs / 1e3).toFixed(1)} km`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(2)} km`;
  return `${sign}${abs.toFixed(1)} m`;
}

export function formatVelocity(mps: number): string {
  const abs = Math.abs(mps);
  if (abs >= 10000) return `${(mps / 1000).toFixed(2)} km/s`;
  return `${mps.toFixed(1)} m/s`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--:--';
  const s = Math.floor(seconds);
  const days = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(h)}:${pad(m)}:${pad(sec)}`;
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}
