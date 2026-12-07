import { PARTS_MAP } from '../data/partsCatalog';
import { BODY_MAP, SOLAR_SYSTEM } from '../data/solarSystem';
import {
  CelestialBodyDef,
  MilestoneEvent,
  PartRuntimeState,
  SasMode,
  Vec3,
  VesselState,
} from '../types/physics';
import { PlacedPart, RocketBlueprint } from '../types/rocket';
import { spaceAudio } from './audio';
import {
  conjugateQuat,
  getBodyHeliocentricState,
  getBodyStateRelativeToParent,
  multiplyQuat,
  normalizeQuat,
  quatFromAxisAngle,
  rotateVecByEulerXYZ,
  rotateVecByQuat,
  v3Add,
  v3Cross,
  v3Dot,
  v3Len,
  v3Norm,
  v3Scale,
  v3Sub,
} from './math3d';
import {
  LAUNCHPAD_CAPTURE_RADIUS,
  LAUNCHPAD_DIR,
  LAUNCHPAD_ELEVATION,
  sampleSurfaceElevation,
} from './terrain';

const SOLAR_FUEL_PER_ENERGY = 0.00005;

export interface ControlInput {
  pitch: number; // -1..1 (W/S)
  yaw: number;   // -1..1 (A/D)
  roll: number;  // -1..1 (Q/E)
}

export interface SimulationCallbacks {
  onMilestone?: (ev: MilestoneEvent) => void;
  onStageSeparated?: (debris: VesselState, fairings?: PlacedPart[]) => void;
  onExplosion?: (worldPos: Vec3) => void;
  onRcsPuff?: (vessel: VesselState, dirLocal: Vec3) => void;
}

/**
 * Rotate vector around Y axis by angle (radians).
 */
export function rotateY(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: v.x * c + v.z * s,
    y: v.y,
    z: -v.x * s + v.z * c,
  };
}

export function getBodySpinAngle(body: CelestialBodyDef, simTime: number): number {
  if (!body.rotationPeriod) return 0;
  return ((2 * Math.PI) / body.rotationPeriod) * simTime;
}

export function getBodyAngularVelocity(body: CelestialBodyDef): Vec3 {
  if (!body.rotationPeriod) return { x: 0, y: 0, z: 0 };
  return { x: 0, y: (2 * Math.PI) / body.rotationPeriod, z: 0 };
}

function updateSolarSystems(vessel: VesselState, dt: number, simTime: number) {
  for (const part of vessel.parts) {
    if (part.destroyed || part.decoupled) continue;
    if (PARTS_MAP[part.partId]?.meshVariant !== 'solar_panel') continue;
    const target = vessel.solarDeployed ? 1 : 0;
    part.solarDeployed = vessel.solarDeployed;
    part.solarProgress += (target - part.solarProgress) * Math.min(1, dt * 2.5);
  }

  const body = BODY_MAP[vessel.soiBodyId];
  if (!body) return;
  const bodyHeliocentric = getBodyHeliocentricState(body.id, simTime);
  const vesselHeliocentric = v3Add(bodyHeliocentric.pos, vessel.position);
  const sunPosition = getBodyHeliocentricState('sun', simTime).pos;
  const sunOffset = v3Sub(sunPosition, vesselHeliocentric);
  const sunDistance = Math.max(1, v3Len(sunOffset));
  const sunDirection = v3Scale(sunOffset, 1 / sunDistance);

  const shadowDistance = -v3Dot(vessel.position, sunDirection);
  const closestBodyDistance = shadowDistance > 0
    ? v3Len(v3Add(vessel.position, v3Scale(sunDirection, shadowDistance)))
    : Infinity;
  const inBodyShadow = shadowDistance > 0 && closestBodyDistance < body.radius;
  const earthOrbitRadius = BODY_MAP.earth.semiMajorAxis;
  const sunlight = inBodyShadow
    ? 0
    : Math.min(25, (earthOrbitRadius / sunDistance) ** 2);

  const solarGeneration = vessel.parts.reduce((total, part) => {
    if (part.destroyed || part.decoupled || part.solarProgress <= 0.01) return total;
    return total + (PARTS_MAP[part.partId]?.solarPower ?? 0) * part.solarProgress;
  }, 0) * sunlight;

  let solarFuel = solarGeneration * SOLAR_FUEL_PER_ENERGY * dt;
  let rechargedFuel = false;
  for (const part of vessel.parts) {
    if (solarFuel <= 0 || part.destroyed || part.decoupled) continue;
    const definition = PARTS_MAP[part.partId];
    if (
      !definition ||
      (definition.fuelType !== 'liquid' && definition.fuelType !== 'xenon') ||
      definition.fuelMass <= part.fuelRemaining
    ) continue;

    const restored = Math.min(
      solarFuel,
      definition.fuelMass - part.fuelRemaining
    );
    part.fuelRemaining += restored;
    solarFuel -= restored;
    rechargedFuel = true;
  }

  if (rechargedFuel) refreshVesselMass(vessel);
  vessel.electricCharge = Math.max(
    0,
    Math.min(
      vessel.maxElectricCharge,
      vessel.electricCharge + (solarGeneration - 0.15) * dt
    )
  );
}

/**
 * Compute quaternion that aligns local +Y with targetDir (unit vector).
 */
export function quatAlignYTo(targetDir: Vec3): [number, number, number, number] {
  const u = v3Norm(targetDir);
  const dot = u.y;
  if (dot > 0.99999) return [0, 0, 0, 1];
  if (dot < -0.99999) return [1, 0, 0, 0];
  const axis = v3Cross({ x: 0, y: 1, z: 0 }, u);
  return normalizeQuat([axis.x, axis.y, axis.z, 1 + dot]);
}

/**
 * Compute rocket center of mass and lowest foot/nozzle Y offset in blueprint coordinates.
 */
export function computeVesselGeometryFrame(parts: PlacedPart[]): {
  com: Vec3;
  minY: number;
  maxY: number;
  totalMass: number;
  maxElectricCharge: number;
} {
  let totalMass = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let maxEC = 50;

  for (const p of parts) {
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    const m = def.dryMass + def.fuelMass;
    totalMass += m;
    cx += p.position[0] * m;
    cy += p.position[1] * m;
    cz += p.position[2] * m;
    minY = Math.min(minY, p.position[1] - def.height * 0.5);
    maxY = Math.max(maxY, p.position[1] + def.height * 0.5);
    maxEC += def.batteryCapacity ?? 0;
  }

  const com: Vec3 =
    totalMass > 0
      ? { x: cx / totalMass, y: cy / totalMass, z: cz / totalMass }
      : { x: 0, y: 0, z: 0 };

  return {
    com,
    minY: Number.isFinite(minY) ? minY : -1,
    maxY: Number.isFinite(maxY) ? maxY : 1,
    totalMass: Math.max(0.1, totalMass),
    maxElectricCharge: maxEC,
  };
}

/**
 * Spawn a fresh VesselState on the shared body launchpad from a blueprint.
 */
export function spawnVesselFromBlueprint(
  blueprint: RocketBlueprint,
  simTime = 0,
  launchBodyId = 'earth'
): VesselState {
  const body = BODY_MAP[launchBodyId] ?? BODY_MAP.earth;
  const frame = computeVesselGeometryFrame(blueprint.parts);

  const runtimeParts: PartRuntimeState[] = blueprint.parts.map((p) => {
    const def = PARTS_MAP[p.partId];
    return {
      instanceId: p.instanceId,
      partId: p.partId,
      localPos: [
        p.position[0] - frame.com.x,
        p.position[1] - frame.com.y,
        p.position[2] - frame.com.z,
      ],
      rotation: [...p.rotation],
      parentId: p.parentId,
      attachType: p.attachType,
      stage: p.stage,
      skin: p.skin,
      fuelRemaining: def?.fuelMass ?? 0,
      ablatorRemaining: def?.ablatorMax ?? 0,
      temperature: 293,
      activeEngine: false,
      currentThrottle: 0,
      gimbalPitch: 0,
      gimbalYaw: 0,
      chuteState: 'stowed',
      legDeployed: false,
      legProgress: 0,
      solarDeployed: false,
      solarProgress: 0,
      fairingJettisoned: false,
      decoupled: false,
      destroyed: false,
    };
  });

  const maxStage = runtimeParts.reduce((m, p) => Math.max(m, p.stage), 0);

  // Height of CoM above lowest point on the rocket
  const comHeightAboveBottom = frame.com.y - frame.minY;
  const rMag = body.radius + LAUNCHPAD_ELEVATION + comHeightAboveBottom;

  const spin = getBodySpinAngle(body, simTime);
  const upDir = rotateY(LAUNCHPAD_DIR, spin);
  const pos = v3Scale(upDir, rMag);
  const omega = getBodyAngularVelocity(body);
  const vel = v3Cross(omega, pos);
  const quat = quatAlignYTo(upDir);

  return {
    id: `vessel_${Date.now()}`,
    name: blueprint.name,
    isDebris: false,
    soiBodyId: body.id,
    position: pos,
    velocity: vel,
    quaternion: quat,
    angularVelocity: { x: 0, y: 0, z: 0 },
    parts: runtimeParts,
    currentStage: 0,
    maxStage,
    throttle: 1,
    sasMode: 'SURFACE_UP',
    autoLanding: false,
    autoAscentComplete: false,
    autoLaunchBodyId: body.id,
    rcsEnabled: false,
    gearDeployed: false,
    solarDeployed: false,
    lightsOn: true,
    totalMass: frame.totalMass,
    electricCharge: frame.maxElectricCharge,
    maxElectricCharge: frame.maxElectricCharge,
    altitudeASL: LAUNCHPAD_ELEVATION + comHeightAboveBottom,
    altitudeAGL: 0,
    surfaceSpeed: 0,
    orbitalSpeed: v3Len(vel),
    verticalSpeed: 0,
    dynamicPressure: 0,
    gForce: 1.0,
    machNumber: 0,
    maxPartTemp: 293,
    heatFlux: 0,
    atmosphericDensity: body.hasAtmosphere ? body.surfaceDensity : 0,
    landed: true,
    splashed: false,
    crashed: false,
  };
}

/**
 * Recompute total vessel mass & recenter part localPos around current CoM after staging/fuel burn.
 */
export function refreshVesselMass(vessel: VesselState): number {
  let mass = 0;
  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    mass += def.dryMass + p.fuelRemaining;
  }
  vessel.totalMass = Math.max(0.05, mass);
  return vessel.totalMass;
}

/**
 * Find fuel tank parts connected to an engine without crossing any decoupler boundary.
 */
function findAccessibleTanks(
  vessel: VesselState,
  enginePart: PartRuntimeState
): PartRuntimeState[] {
  const byId = new Map<string, PartRuntimeState>();
  const adj = new Map<string, string[]>();

  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    byId.set(p.instanceId, p);
    adj.set(p.instanceId, []);
  }

  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled || !p.parentId) continue;
    const parent = byId.get(p.parentId);
    if (!parent) continue;
    const pDef = PARTS_MAP[p.partId];
    const parentDef = PARTS_MAP[parent.partId];

    // Do not cross an active/unfired decoupler or radial separator!
    const isBarrier =
      pDef?.stageAction === 'decouple' ||
      pDef?.stageAction === 'radial_decouple' ||
      parentDef?.stageAction === 'decouple' ||
      parentDef?.stageAction === 'radial_decouple';

    if (!isBarrier) {
      adj.get(p.instanceId)?.push(parent.instanceId);
      adj.get(parent.instanceId)?.push(p.instanceId);
    }
  }

  const visited = new Set<string>([enginePart.instanceId]);
  const queue = [enginePart.instanceId];
  const tanks: PartRuntimeState[] = [];

  while (queue.length > 0) {
    const currId = queue.shift()!;
    const curr = byId.get(currId);
    if (curr && curr.fuelRemaining > 1e-6) {
      const def = PARTS_MAP[curr.partId];
      if (def && def.fuelType === 'liquid') {
        tanks.push(curr);
      }
    }
    for (const nxt of adj.get(currId) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }

  return tanks;
}

export function hasEnginePropellant(
  vessel: VesselState,
  enginePart: PartRuntimeState
): boolean {
  const def = PARTS_MAP[enginePart.partId];
  if (!def?.thrust || enginePart.destroyed || enginePart.decoupled) return false;

  if (def.fuelType === 'none') return true;
  if (def.fuelType === 'solid') return enginePart.fuelRemaining > 1e-6;
  if (def.fuelType === 'xenon') {
    return enginePart.fuelRemaining > 1e-6 && vessel.electricCharge > 0.5;
  }
  return findAccessibleTanks(vessel, enginePart).some(
    (tank) => tank.fuelRemaining > 1e-6
  );
}

export function shouldAutoStageSpentBoosters(vessel: VesselState): boolean {
  const stageHasSeparators = vessel.parts.some((part) => {
    if (part.destroyed || part.decoupled || part.stage !== vessel.currentStage) {
      return false;
    }
    return PARTS_MAP[part.partId]?.stageAction === 'radial_decouple';
  });
  if (!stageHasSeparators) return false;

  const spentSolidBoosters = vessel.parts.filter(
    (part) =>
      !part.destroyed &&
      !part.decoupled &&
      part.activeEngine &&
      part.stage < vessel.currentStage &&
      PARTS_MAP[part.partId]?.fuelType === 'solid'
  );
  return (
    spentSolidBoosters.length > 0 &&
    spentSolidBoosters.every((part) => part.fuelRemaining <= 1e-6)
  );
}

export function shouldAutoStageForTransfer(vessel: VesselState): boolean {
  if (!vessel.autoAscentComplete) return false;

  const activeEngineStages = vessel.parts
    .filter(
      (part) =>
        !part.destroyed &&
        !part.decoupled &&
        part.activeEngine &&
        part.stage < vessel.currentStage &&
        PARTS_MAP[part.partId]?.stageAction === 'engine'
    )
    .map((part) => part.stage);
  if (activeEngineStages.length === 0) return false;

  const latestActiveStage = Math.max(...activeEngineStages);
  if (vessel.currentStage - latestActiveStage <= 1) return false;

  return vessel.parts.some(
    (part) =>
      !part.destroyed &&
      !part.decoupled &&
      !part.activeEngine &&
      part.stage === vessel.currentStage &&
      PARTS_MAP[part.partId]?.stageAction === 'engine'
  );
}

export interface DestinationGuidance {
  direction: Vec3;
  throttle: number;
  distance: number;
  timeToSoi: number;
}

export function solveLambertDepartureVelocity(
  startPosition: Vec3,
  endPosition: Vec3,
  flightTime: number,
  gravitationalParameter: number,
  preferredAngularMomentum: Vec3
): Vec3 | null {
  const startRadius = v3Len(startPosition);
  const endRadius = v3Len(endPosition);
  const cosine = Math.max(
    -1,
    Math.min(1, v3Dot(startPosition, endPosition) / (startRadius * endRadius))
  );
  if (cosine < -0.999999 || flightTime <= 0 || gravitationalParameter <= 0) {
    return null;
  }

  const transferPlaneNormal = v3Cross(startPosition, endPosition);
  const direction =
    v3Dot(transferPlaneNormal, preferredAngularMomentum) >= 0 ? 1 : -1;
  const a = direction * Math.sqrt(startRadius * endRadius * (1 + cosine));
  if (Math.abs(a) < 1e-8) return null;

  const stumpff = (z: number): [number, number] => {
    if (z > 1e-6) {
      const root = Math.sqrt(z);
      return [(1 - Math.cos(root)) / z, (root - Math.sin(root)) / (root ** 3)];
    }
    if (z < -1e-6) {
      const root = Math.sqrt(-z);
      return [
        (Math.cosh(root) - 1) / -z,
        (Math.sinh(root) - root) / (root ** 3),
      ];
    }
    return [0.5, 1 / 6];
  };

  const timeAt = (z: number): number | null => {
    const [c, s] = stumpff(z);
    if (c <= 0) return null;
    const y = startRadius + endRadius + (a * (z * s - 1)) / Math.sqrt(c);
    if (y <= 0) return null;
    const x = Math.sqrt(y / c);
    return (x ** 3 * s + a * Math.sqrt(y)) / Math.sqrt(gravitationalParameter);
  };

  let low = -4 * Math.PI * Math.PI;
  let high = 4 * Math.PI * Math.PI - 1e-5;
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) * 0.5;
    const time = timeAt(middle);
    if (time === null || time < flightTime) {
      low = middle;
    } else {
      high = middle;
    }
  }

  const [c, s] = stumpff((low + high) * 0.5);
  if (c <= 0) return null;
  const y = startRadius + endRadius + (a * (((low + high) * 0.5) * s - 1)) / Math.sqrt(c);
  if (y <= 0) return null;

  const f = 1 - y / startRadius;
  const g = (a * Math.sqrt(y / gravitationalParameter));
  if (Math.abs(g) < 1e-8) return null;
  const velocity = v3Scale(v3Sub(endPosition, v3Scale(startPosition, f)), 1 / g);
  return Number.isFinite(velocity.x) &&
    Number.isFinite(velocity.y) &&
    Number.isFinite(velocity.z)
    ? velocity
    : null;
}

function getVesselStateRelativeToBody(
  vessel: VesselState,
  centralBodyId: string,
  simTime: number
): { position: Vec3; velocity: Vec3 } {
  const reference = getBodyHeliocentricState(vessel.soiBodyId, simTime);
  const central = getBodyHeliocentricState(centralBodyId, simTime);
  return {
    position: v3Sub(v3Add(reference.pos, vessel.position), central.pos),
    velocity: v3Sub(v3Add(reference.vel, vessel.velocity), central.vel),
  };
}

export function getDestinationTransferDuration(
  vessel: VesselState,
  targetBodyId: string,
  simTime = 0
): number {
  const targetBody = BODY_MAP[targetBodyId];
  if (!targetBody?.parentId) return 0;
  const centralBody = BODY_MAP[targetBody.parentId];
  if (!centralBody) return 0;

  const startRadius = Math.max(
    centralBody.radius * 1.05,
    v3Len(getVesselStateRelativeToBody(vessel, centralBody.id, simTime).position)
  );
  const endRadius = Math.max(centralBody.radius * 1.05, targetBody.semiMajorAxis);
  const transferSemiMajorAxis = (startRadius + endRadius) * 0.5;
  return Math.PI * Math.sqrt(
    transferSemiMajorAxis ** 3 / centralBody.mu
  );
}

function getTargetOrbitAltitude(body: CelestialBodyDef): number {
  return Math.max(12_000, body.atmosphereHeight * 1.6, body.radius * 0.15);
}

export function isAutoAscentComplete(vessel: VesselState): boolean {
  if (vessel.autoLaunchBodyId && vessel.soiBodyId !== vessel.autoLaunchBodyId) {
    return true;
  }

  const body = BODY_MAP[vessel.soiBodyId];
  if (!body) return false;

  const radius = v3Len(vessel.position);
  const altitude = radius - body.radius;
  const targetOrbitAltitude = getTargetOrbitAltitude(body);
  if (altitude < targetOrbitAltitude) return false;

  const up = v3Norm(vessel.position);
  const orbitalVelocity = vessel.velocity;
  const radialSpeed = v3Dot(orbitalVelocity, up);
  const specificEnergy =
    0.5 * v3Dot(orbitalVelocity, orbitalVelocity) - body.mu / radius;
  if (specificEnergy >= 0) return false;

  const angularMomentum = v3Len(v3Cross(vessel.position, orbitalVelocity));
  const eccentricitySquared =
    1 +
    (2 * specificEnergy * angularMomentum * angularMomentum) /
      (body.mu * body.mu);
  const eccentricity = Math.sqrt(Math.max(0, eccentricitySquared));
  const semiMajorAxis = -body.mu / (2 * specificEnergy);
  const periapsisAltitude =
    semiMajorAxis * (1 - eccentricity) - body.radius;

  return (
    altitude >= targetOrbitAltitude &&
    periapsisAltitude >= targetOrbitAltitude &&
    eccentricity <= 0.08
  );
}

export function isLandedAtDestination(
  vessel: VesselState,
  targetBodyId: string,
  simTime = 0
): boolean {
  const body = BODY_MAP[targetBodyId];
  if (!vessel.landed || vessel.soiBodyId !== targetBodyId || !body) return false;
  const localDirection = rotateY(
    v3Norm(vessel.position),
    -getBodySpinAngle(body, simTime)
  );
  const padCosine = Math.max(
    -1,
    Math.min(
      1,
      localDirection.x * LAUNCHPAD_DIR.x +
        localDirection.y * LAUNCHPAD_DIR.y +
        localDirection.z * LAUNCHPAD_DIR.z
    )
  );
  return Math.acos(padCosine) * body.radius <= LAUNCHPAD_CAPTURE_RADIUS;
}

export interface AscentGuidance {
  direction: Vec3;
  throttle: number;
}

export function getAutoAscentGuidance(
  vessel: VesselState,
  targetBodyId: string | null,
  simTime: number
): AscentGuidance {
  const body = BODY_MAP[vessel.soiBodyId];
  const up = v3Norm(vessel.position);
  const target = targetBodyId ? BODY_MAP[targetBodyId] : null;
  const targetState = target?.parentId === body.id
    ? getBodyStateRelativeToParent(target, simTime)
    : null;
  const radius = v3Len(vessel.position);
  const altitude = radius - body.radius;
  const orbitalVelocity = vessel.velocity;
  const radialSpeed = v3Dot(orbitalVelocity, up);
  const currentTangent = v3Sub(orbitalVelocity, v3Scale(up, radialSpeed));
  const referenceVelocity = v3Len(currentTangent) > 1
    ? currentTangent
    : targetState?.vel ?? currentTangent;
  const tangentProjection = v3Sub(
    referenceVelocity,
    v3Scale(up, v3Dot(referenceVelocity, up))
  );
  const fallbackTangent = v3Cross(up, { x: 0, y: 0, z: 1 });
  const tangent = v3Len(tangentProjection) > 1e-4
    ? v3Norm(tangentProjection)
    : v3Len(fallbackTangent) > 1e-4
      ? v3Norm(fallbackTangent)
      : { x: 1, y: 0, z: 0 };
  const targetAltitude = getTargetOrbitAltitude(body);
  const targetOrbitRadius = body.radius + targetAltitude;
  const remainingAltitude = Math.max(0, targetAltitude - altitude);
  const gravity = body.mu / Math.max(1, radius * radius);
  const targetRadialSpeed = Math.min(
    80,
    Math.sqrt(2 * gravity * remainingAltitude * 0.08)
  );
  const tangentialSpeed = v3Len(currentTangent);
  const transferSemiMajorAxis = (radius + targetOrbitRadius) * 0.5;
  const targetTangentialSpeed = Math.sqrt(
    Math.max(
      0,
      body.mu * (2 / Math.max(1, radius) - 1 / transferSemiMajorAxis)
    )
  );
  const tangentialError = targetTangentialSpeed - tangentialSpeed;
  const radialError = targetRadialSpeed - radialSpeed;
  const velocityDeficit = v3Add(
    v3Scale(tangent, tangentialError),
    v3Scale(up, radialError)
  );
  const guidedDirection = v3Len(velocityDeficit) > 1
    ? v3Norm(velocityDeficit)
    : tangent;
  const turnStart = Math.max(250, targetAltitude * 0.01);
  const turnEnd = targetAltitude * 0.3;
  const progress = Math.max(
    0,
    Math.min(1, (altitude - turnStart) / (turnEnd - turnStart))
  );
  const turn = progress * progress * (3 - 2 * progress);
  const direction = v3Norm(
    v3Add(v3Scale(up, 1 - turn), v3Scale(guidedDirection, turn))
  );
  const atmosphereRatio = body.hasAtmosphere
    ? Math.min(1, vessel.atmosphericDensity / Math.max(0.01, body.surfaceDensity))
    : 0;
  const thrust = vessel.parts.reduce((sum, part) => {
    if (!part.activeEngine || !hasEnginePropellant(vessel, part)) return sum;
    const def = PARTS_MAP[part.partId];
    if (!def?.thrust) return sum;
    const ispVac = def.ispVac ?? 320;
    const isp = ispVac + ((def.ispSL ?? 250) - ispVac) * atmosphereRatio;
    return sum + def.thrust * 1000 * (isp / ispVac);
  }, 0);
  const maxAcceleration = thrust / Math.max(50, vessel.totalMass * 1000);
  const requiredDeltaV = v3Len(velocityDeficit);
  const throttle = maxAcceleration > 1e-4
    ? Math.max(
        0,
        Math.min(
          1,
          altitude < turnStart
            ? 1
            : requiredDeltaV / (maxAcceleration * 8)
        )
      )
    : 0;

  return { direction, throttle };
}

export function getDestinationGuidance(
  vessel: VesselState,
  targetBodyId: string,
  simTime: number
): DestinationGuidance | null {
  const targetBody = BODY_MAP[targetBodyId];
  if (!targetBody?.parentId) return null;

  const centralBody = BODY_MAP[targetBody.parentId];
  if (!centralBody) return null;
  if (vessel.destinationTransferTargetId !== targetBodyId) {
    vessel.destinationTransferTargetId = targetBodyId;
    vessel.destinationTransferVelocity = undefined;
    vessel.destinationArrivalTime = undefined;
    vessel.destinationPlanRetryTime = undefined;
  }
  const vesselState = getVesselStateRelativeToBody(vessel, centralBody.id, simTime);
  const targetState = getBodyStateRelativeToParent(targetBody, simTime);
  const relativePosition = v3Sub(targetState.pos, vesselState.position);
  const relativeVelocity = v3Sub(targetState.vel, vesselState.velocity);
  const distanceNow = v3Len(relativePosition);
  const closingSpeed = distanceNow > 0
    ? -v3Dot(relativePosition, relativeVelocity) / distanceNow
    : 0;
  const timeToSoi = distanceNow <= targetBody.soiRadius
    ? 0
    : closingSpeed > 1e-3
      ? (distanceNow - targetBody.soiRadius) / closingSpeed
      : Infinity;
  if (
    !vessel.destinationTransferVelocity &&
    vessel.destinationPlanRetryTime &&
    simTime < vessel.destinationPlanRetryTime
  ) {
    const parkingOrbitGuidance = getAutoAscentGuidance(
      vessel,
      targetBodyId,
      simTime
    );
    return {
      direction: parkingOrbitGuidance.direction,
      throttle: parkingOrbitGuidance.throttle,
      distance: distanceNow,
      timeToSoi,
    };
  }
  if (distanceNow < targetBody.soiRadius * 0.8) {
    return {
      direction: v3Norm(v3Sub(targetState.pos, vesselState.position)),
      throttle: 0,
      distance: distanceNow,
      timeToSoi,
    };
  }

  let thrust = 0;
  for (const part of vessel.parts) {
    if (part.destroyed || part.decoupled || !part.activeEngine) continue;
    const def = PARTS_MAP[part.partId];
    if (!def?.thrust) continue;

    if (hasEnginePropellant(vessel, part)) thrust += def.thrust * 1000;
  }

  const maxAcceleration = thrust / Math.max(50, vessel.totalMass * 1000);
  const nominalDuration = getDestinationTransferDuration(vessel, targetBodyId, simTime);
  if (nominalDuration <= 0) return null;
  const vesselAngularMomentum = v3Cross(
    vesselState.position,
    vesselState.velocity
  );
  const targetAngularMomentum = v3Cross(targetState.pos, targetState.vel);
  const preferredAngularMomentum =
    v3Len(vesselAngularMomentum) > 1e-6
      ? vesselAngularMomentum
      : targetAngularMomentum;
  if (
    !vessel.destinationArrivalTime ||
    vessel.destinationArrivalTime <= simTime + 60
  ) {
    vessel.destinationArrivalTime = simTime + nominalDuration;
  }
  if (vessel.destinationTransferVelocity) {
    const deltaVelocity = v3Sub(
      vessel.destinationTransferVelocity,
      vesselState.velocity
    );
    const requestedDeltaV = v3Len(deltaVelocity);
    return {
      direction: requestedDeltaV > 1e-3
        ? v3Norm(deltaVelocity)
        : v3Norm(v3Sub(targetState.pos, vesselState.position)),
      throttle: maxAcceleration > 1e-4
        ? Math.min(1, requestedDeltaV / (maxAcceleration * 5))
        : 0,
      distance: distanceNow,
        timeToSoi,
    };
  }
  const solveTransferPlans = (flightTime: number) => {
    const targetFuture = getBodyStateRelativeToParent(
      targetBody,
      simTime + flightTime
    );
    return [
      preferredAngularMomentum,
      v3Scale(preferredAngularMomentum, -1),
    ]
      .map((angularMomentum) =>
        solveLambertDepartureVelocity(
          vesselState.position,
          targetFuture.pos,
          flightTime,
          centralBody.mu,
          angularMomentum
        )
      )
      .filter((velocity): velocity is Vec3 => velocity !== null)
      .map((velocity) => ({
        velocity,
        deltaVelocity: v3Sub(velocity, vesselState.velocity),
        flightTime,
      }));
  };
  const currentFlightTime = vessel.destinationArrivalTime &&
    vessel.destinationArrivalTime > simTime + 60
    ? vessel.destinationArrivalTime - simTime
    : null;
  const currentPlans = currentFlightTime
    ? solveTransferPlans(currentFlightTime)
    : [];
  let transferPlans = currentPlans;
  const selectProgradePlan = (plans: typeof currentPlans) =>
    plans
      .filter(({ deltaVelocity }) => v3Dot(deltaVelocity, vesselState.velocity) > 0)
      .sort((a, b) => v3Len(a.deltaVelocity) - v3Len(b.deltaVelocity))[0];
  let transferPlan = selectProgradePlan(currentPlans);

  if (!transferPlan) {
    const alternatePlans = [0.6, 0.8, 1, 1.2, 1.5, 2]
      .map((factor) => Math.max(60, nominalDuration * factor))
      .filter((flightTime) =>
        currentFlightTime === null ||
        Math.abs(flightTime - currentFlightTime) > 60
      )
      .flatMap(solveTransferPlans);
    transferPlans = [...currentPlans, ...alternatePlans];
    transferPlan = selectProgradePlan(transferPlans);
    if (transferPlan) {
      vessel.destinationArrivalTime = simTime + transferPlan.flightTime;
    }
  }

  if (!transferPlan) {
    vessel.destinationPlanRetryTime = simTime + 10;
    const parkingOrbitGuidance = getAutoAscentGuidance(
      vessel,
      targetBodyId,
      simTime
    );
    return {
      direction: parkingOrbitGuidance.direction,
      throttle: parkingOrbitGuidance.throttle,
      distance: distanceNow,
      timeToSoi,
    };
  }

  const deltaVelocity = transferPlan.deltaVelocity;
  vessel.destinationTransferVelocity = transferPlan.velocity;
  vessel.destinationPlanRetryTime = undefined;
  const requestedDeltaV = v3Len(deltaVelocity);
  if (!vessel.destinationArrivalTime || currentFlightTime === null) {
    vessel.destinationArrivalTime = simTime + transferPlan.flightTime;
  }

  return {
    direction: requestedDeltaV > 1e-3
      ? v3Norm(deltaVelocity)
      : v3Norm(v3Sub(targetState.pos, vesselState.position)),
    throttle: maxAcceleration > 1e-4
      ? Math.min(1, requestedDeltaV / (maxAcceleration * 5))
      : 0,
    distance: distanceNow,
    timeToSoi,
  };
}

/**
 * Activate the current stage (engines, decouplers, fairings, parachutes) and split decoupled subtrees into debris.
 */
export function triggerStage(
  vessel: VesselState,
  callbacks?: SimulationCallbacks
): VesselState[] {
  if (vessel.crashed || vessel.currentStage > vessel.maxStage) return [];

  const stage = vessel.currentStage;
  const stageParts = vessel.parts.filter(
    (p) => !p.destroyed && !p.decoupled && p.stage === stage
  );
  if (stageParts.length === 0) {
    const nextStage = vessel.parts
      .filter((p) => !p.destroyed && !p.decoupled && p.stage > stage)
      .reduce((minimum, part) => Math.min(minimum, part.stage), Infinity);
    if (!Number.isFinite(nextStage)) return [];
    vessel.currentStage = nextStage;
    return triggerStage(vessel, callbacks);
  }

  const spawnedDebris: VesselState[] = [];
  let decoupledSomething = false;

  for (const p of stageParts) {
    const def = PARTS_MAP[p.partId];
    if (!def) continue;

    if (def.stageAction === 'engine') {
      p.activeEngine = true;
    } else if (def.stageAction === 'chute') {
      if (p.chuteState === 'stowed') {
        p.chuteState = 'semi';
        spaceAudio.playChute();
      }
    } else if (def.stageAction === 'fairing') {
      if (!p.fairingJettisoned) {
        p.fairingJettisoned = true;
        decoupledSomething = true;
      }
    }
  }

  const firingEngineStage = stageParts.some(
    (part) => PARTS_MAP[part.partId]?.stageAction === 'engine'
  );
  if (firingEngineStage) {
    for (const part of vessel.parts) {
      if (part.stage < stage) {
        part.activeEngine = false;
        part.currentThrottle = 0;
      }
    }
  }

  // Handle stack decouplers and radial separators
  const decouplers = stageParts.filter((p) => {
    const d = PARTS_MAP[p.partId];
    return d?.stageAction === 'decouple' || d?.stageAction === 'radial_decouple';
  });

  if (decouplers.length > 0) {
    decoupledSomething = true;
    const childrenOf = new Map<string, PartRuntimeState[]>();
    for (const p of vessel.parts) {
      if (p.destroyed || p.decoupled || !p.parentId) continue;
      const list = childrenOf.get(p.parentId) ?? [];
      list.push(p);
      childrenOf.set(p.parentId, list);
    }

    for (const dec of decouplers) {
      const decDef = PARTS_MAP[dec.partId];
      // Collect subtree attached to this decoupler on the jettisoned side
      const jettisonIds = new Set<string>();
      const collectSubtree = (node: PartRuntimeState) => {
        jettisonIds.add(node.instanceId);
        for (const child of childrenOf.get(node.instanceId) ?? []) {
          collectSubtree(child);
        }
      };

      const kids = childrenOf.get(dec.instanceId) ?? [];
      if (decDef?.stageAction === 'radial_decouple') {
        // Jettison radial separator + everything mounted on it
        collectSubtree(dec);
      } else {
        // Stack decoupler: jettison children mounted below it (lower localPos.y) plus decoupler itself
        jettisonIds.add(dec.instanceId);
        for (const child of kids) {
          if (child.localPos[1] <= dec.localPos[1] + 0.05) {
            collectSubtree(child);
          }
        }
      }

      // Check that we don't accidentally jettison a command pod if root was inverted
      const hasPodInJettison = Array.from(jettisonIds).some((id) => {
        const pr = vessel.parts.find((x) => x.instanceId === id);
        const d = pr ? PARTS_MAP[pr.partId] : null;
        return d?.category === 'pods';
      });
      if (hasPodInJettison) continue;

      const debrisParts: PartRuntimeState[] = [];
      let dMass = 0;
      let dCom: Vec3 = { x: 0, y: 0, z: 0 };

      for (const part of vessel.parts) {
        if (jettisonIds.has(part.instanceId)) {
          part.decoupled = true;
          const copy: PartRuntimeState = {
            ...part,
            decoupled: false,
            activeEngine: false,
            currentThrottle: 0,
          };
          debrisParts.push(copy);
          const pd = PARTS_MAP[copy.partId];
          const pm = (pd?.dryMass ?? 0.2) + copy.fuelRemaining;
          dMass += pm;
          dCom.x += copy.localPos[0] * pm;
          dCom.y += copy.localPos[1] * pm;
          dCom.z += copy.localPos[2] * pm;
        }
      }

      if (debrisParts.length > 0 && dMass > 0) {
        dCom = v3Scale(dCom, 1 / dMass);
        for (const dp of debrisParts) {
          dp.localPos = [
            dp.localPos[0] - dCom.x,
            dp.localPos[1] - dCom.y,
            dp.localPos[2] - dCom.z,
          ];
        }
        const worldComOffset = rotateVecByQuat(dCom, vessel.quaternion);
        const ejectDirLocal =
          decDef?.stageAction === 'radial_decouple'
            ? v3Norm({ x: dec.localPos[0], y: 0, z: dec.localPos[2] })
            : { x: 0, y: -1, z: 0 };
        const ejectDirWorld = rotateVecByQuat(ejectDirLocal, vessel.quaternion);

        const debris: VesselState = {
          ...vessel,
          id: `debris_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: `${vessel.name} Debris`,
          isDebris: true,
          position: v3Add(vessel.position, worldComOffset),
          velocity: v3Add(vessel.velocity, v3Scale(ejectDirWorld, 4.5)),
          angularVelocity: {
            x: (Math.random() - 0.5) * 0.4,
            y: (Math.random() - 0.5) * 0.2,
            z: (Math.random() - 0.5) * 0.4,
          },
          parts: debrisParts,
          totalMass: dMass,
          throttle: 0,
          sasMode: 'OFF',
          autoLanding: false,
          landed: false,
        };
        spawnedDebris.push(debris);
        callbacks?.onStageSeparated?.(debris);
      }
    }
  }

  if (decoupledSomething) {
    spaceAudio.playDecouple();
  } else if (stageParts.length > 0) {
    spaceAudio.playClick();
  }

  vessel.currentStage++;
  refreshVesselMass(vessel);

  // If user launched on stage 0 and rocket lifts off, ensure landed flag clears cleanly when thrust > weight
  return spawnedDebris;
}

/**
 * Compute desired attitude direction vector in SOI frame for SAS modes.
 */
export function getSasTargetDirection(
  vessel: VesselState,
  mode: SasMode,
  targetBodyId: string | null,
  simTime: number
): Vec3 | null {
  const body = BODY_MAP[vessel.soiBodyId];
  const radialUp = v3Norm(vessel.position);
  const omega = getBodyAngularVelocity(body);
  const vGround = v3Cross(omega, vessel.position);
  const vSurf = v3Sub(vessel.velocity, vGround);
  const vOrb = vessel.velocity;

  const useVel = vessel.altitudeASL < body.atmosphereHeight * 0.7 ? vSurf : vOrb;

  switch (mode) {
    case 'SURFACE_UP':
      return radialUp;
    case 'HOLD':
      return vessel.sasHoldDirection ?? null;
    case 'ASCENT':
      return getAutoAscentGuidance(vessel, targetBodyId, simTime).direction;
    case 'PROGRADE':
      return v3Len(useVel) > 1.0 ? v3Norm(useVel) : radialUp;
    case 'RETROGRADE':
      return v3Len(useVel) > 1.0 ? v3Scale(v3Norm(useVel), -1) : radialUp;
    case 'RADIAL_OUT':
      return radialUp;
    case 'RADIAL_IN':
      return v3Scale(radialUp, -1);
    case 'NORMAL': {
      const h = v3Cross(vessel.position, vOrb);
      return v3Len(h) > 1 ? v3Norm(h) : { x: 0, y: 1, z: 0 };
    }
    case 'ANTI_NORMAL': {
      const h = v3Cross(vessel.position, vOrb);
      return v3Len(h) > 1 ? v3Scale(v3Norm(h), -1) : { x: 0, y: -1, z: 0 };
    }
    case 'TARGET': {
      if (!targetBodyId) return null;
      return getDestinationGuidance(vessel, targetBodyId, simTime)?.direction ?? null;
    }
    case 'LANDING': {
      const omega = getBodyAngularVelocity(body);
      const surfaceVelocity = v3Sub(vessel.velocity, v3Cross(omega, vessel.position));
      const radialSpeed = v3Dot(surfaceVelocity, radialUp);
      return getLandingGuidanceDirection(
        vessel,
        body,
        radialUp,
        surfaceVelocity,
        radialSpeed,
        simTime
      );
    }
    default:
      return null;
  }
}

function getLandingGuidanceDirection(
  vessel: VesselState,
  body: CelestialBodyDef,
  up: Vec3,
  surfaceVelocity: Vec3,
  verticalSpeed: number,
  simTime: number
): Vec3 {
  const guidance = getLandingGuidanceAcceleration(
    vessel,
    body,
    up,
    surfaceVelocity,
    verticalSpeed,
    simTime
  );
  return v3Len(guidance) > 1e-4 ? v3Norm(guidance) : up;
}

function getLandingGuidanceAcceleration(
  vessel: VesselState,
  body: CelestialBodyDef,
  up: Vec3,
  surfaceVelocity: Vec3,
  verticalSpeed: number,
  simTime: number
): Vec3 {
  const gravity = body.mu / Math.max(1, v3Len(vessel.position) ** 2);
  const altitude = Math.max(0, vessel.altitudeAGL);
  const responseTime = Math.max(
    3,
    Math.min(45, Math.sqrt((2 * altitude) / Math.max(0.01, gravity)) * 0.65)
  );
  const targetVerticalSpeed = -Math.min(
    35,
    Math.sqrt(2 * gravity * altitude * 0.18)
  );
  const verticalAcceleration = Math.max(
    0,
    gravity + (targetVerticalSpeed - verticalSpeed) / responseTime
  );
  const horizontalVelocity = v3Sub(surfaceVelocity, v3Scale(up, verticalSpeed));
  const targetUp = rotateY(
    LAUNCHPAD_DIR,
    getBodySpinAngle(body, simTime)
  );
  const targetCosine = Math.max(-1, Math.min(1, v3Dot(up, targetUp)));
  const targetTangent = v3Sub(targetUp, v3Scale(up, targetCosine));
  const targetDistance = Math.acos(targetCosine) * body.radius;
  const targetHorizontalVelocity = v3Len(targetTangent) > 1e-4
    ? v3Scale(
        v3Norm(targetTangent),
        Math.min(120, targetDistance / responseTime)
      )
    : { x: 0, y: 0, z: 0 };
  const horizontalAcceleration = v3Scale(
    v3Sub(targetHorizontalVelocity, horizontalVelocity),
    1 / responseTime
  );
  return v3Add(v3Scale(up, verticalAcceleration), horizontalAcceleration);
}

export function isLandingApproach(vessel: VesselState, body: CelestialBodyDef): boolean {
  const approachAltitude = Math.min(
    body.soiRadius * 0.3,
    Math.max(50_000, body.atmosphereHeight * 1.5)
  );
  return (
    !vessel.landed &&
    vessel.altitudeAGL <= approachAltitude &&
    (vessel.verticalSpeed < -0.5 || vessel.sasMode === 'LANDING')
  );
}

/**
 * Compute vessel lowest local Y offset considering landing gear extension.
 */
export function getVesselBottomClearance(vessel: VesselState): number {
  let lowest = -1.0;
  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    let bottomY = p.localPos[1] - def.height * 0.5;
    if (def.meshVariant === 'landing_leg') {
      // Extended landing leg reaches ~1.85m below its mount center!
      const reach = 0.75 + p.legProgress * 1.1;
      bottomY = p.localPos[1] - reach;
    }
    if (bottomY < lowest) lowest = bottomY;
  }
  return Math.abs(lowest);
}

/**
 * Step a single physics frame (sub-stepped) for the vessel.
 */
export function stepVesselPhysics(
  vessel: VesselState,
  dt: number,
  input: ControlInput,
  simTime: number,
  targetBodyId: string | null,
  milestonesReached: Set<string>,
  callbacks?: SimulationCallbacks
) {
  if (vessel.crashed) return;

  const body = BODY_MAP[vessel.soiBodyId];
  if (!body) return;

  // Update animated systems (landing legs, solar panels, parachutes)
  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;

    if (def.meshVariant === 'landing_leg') {
      const target = vessel.gearDeployed ? 1 : 0;
      p.legDeployed = vessel.gearDeployed;
      p.legProgress += (target - p.legProgress) * Math.min(1, dt * 3.5);
    } else if (def.meshVariant === 'parachute') {
      const fullDeploymentAltitude = Math.min(10_000, body.atmosphereHeight * 0.3);
      if (
        body.hasAtmosphere &&
        p.chuteState === 'semi' &&
        vessel.altitudeAGL < fullDeploymentAltitude &&
        vessel.verticalSpeed < 0 &&
        vessel.surfaceSpeed < 240
      ) {
        p.chuteState = 'full';
        spaceAudio.playChute();
      }
      if ((p.chuteState === 'semi' || p.chuteState === 'full') && vessel.landed) {
        p.chuteState = 'cut';
      }
    }
  }

  updateSolarSystems(vessel, dt, simTime);

  // Calculate radial distance, altitude, atmosphere density
  const rMag = v3Len(vessel.position);
  const upDir = v3Norm(vessel.position);
  const spin = getBodySpinAngle(body, simTime);
  const dirLocal = rotateY(upDir, -spin);
  const groundElev = sampleSurfaceElevation(body, dirLocal.x, dirLocal.y, dirLocal.z);

  const altitudeASL = rMag - body.radius;
  const bottomClearance = getVesselBottomClearance(vessel);
  const altitudeAGL = rMag - (body.radius + groundElev) - bottomClearance;

  vessel.altitudeASL = altitudeASL;
  vessel.altitudeAGL = Math.max(0, altitudeAGL);

  const atmoDensity =
    body.hasAtmosphere && altitudeASL < body.atmosphereHeight
      ? body.surfaceDensity *
        Math.exp(-Math.max(0, altitudeASL) / body.scaleHeight)
      : 0;
  vessel.atmosphericDensity = atmoDensity;

  const omega = getBodyAngularVelocity(body);
  const vGround = v3Cross(omega, vessel.position);
  const vSurf = v3Sub(vessel.velocity, vGround);
  const surfSpeed = v3Len(vSurf);
  const orbSpeed = v3Len(vessel.velocity);
  const vertSpeed = v3Dot(vSurf, upDir);

  vessel.surfaceSpeed = surfSpeed;
  vessel.orbitalSpeed = orbSpeed;
  vessel.verticalSpeed = vertSpeed;

  const dynamicPressure = 0.5 * atmoDensity * surfSpeed * surfSpeed;
  vessel.dynamicPressure = dynamicPressure;
  vessel.machNumber = surfSpeed / 340;

  // Gravitational acceleration
  const gravMag = body.mu / (rMag * rMag);
  const gravAccel = v3Add(
    v3Scale(upDir, -gravMag),
    getThirdBodyGravity(vessel.soiBodyId, vessel.position, simTime)
  );

  if (vessel.autoLanding && targetBodyId === vessel.soiBodyId) {
    vessel.sasMode = 'LANDING';
    vessel.gearDeployed = true;
    if (vessel.landed) {
      vessel.throttle = 0;
    } else {
      const atmoRatio = body.hasAtmosphere
        ? Math.min(1, atmoDensity / 1.225)
        : 0;
      let availableThrust = 0;
      for (const p of vessel.parts) {
        if (p.destroyed || p.decoupled || !p.activeEngine) continue;
        const def = PARTS_MAP[p.partId];
        if (!def?.thrust) continue;
        const hasPropellant =
          def.fuelType === 'solid'
            ? p.fuelRemaining > 1e-6
            : def.fuelType === 'xenon'
              ? p.fuelRemaining > 1e-6 && vessel.electricCharge > 0.5
              : findAccessibleTanks(vessel, p).some((tank) => tank.fuelRemaining > 1e-6);
        if (!hasPropellant) continue;
        const ispSL = def.ispSL ?? 250;
        const ispVac = def.ispVac ?? 320;
        const ispRatio = (ispVac + (ispSL - ispVac) * atmoRatio) / ispVac;
        availableThrust += def.thrust * 1000 * ispRatio;
      }

      const desiredAcceleration = getLandingGuidanceAcceleration(
        vessel,
        body,
        upDir,
        vSurf,
        vertSpeed,
        simTime
      );
      const requiredAcceleration = v3Len(desiredAcceleration);
      const availableAcceleration =
        availableThrust / Math.max(50, vessel.totalMass * 1000);
      vessel.throttle =
        availableAcceleration > 1e-4
          ? Math.max(0, Math.min(1, requiredAcceleration / availableAcceleration))
          : 0;
      if (
        Math.abs(input.pitch) < 0.05 &&
        Math.abs(input.yaw) < 0.05 &&
        Math.abs(input.roll) < 0.05
      ) {
        vessel.quaternion = quatAlignYTo(
          v3Len(desiredAcceleration) > 1e-4
            ? v3Norm(desiredAcceleration)
            : upDir
        );
        vessel.angularVelocity = { x: 0, y: 0, z: 0 };
      }
    }
  } else if (vessel.autoLanding && vessel.sasMode === 'LANDING') {
    vessel.throttle = 0;
    vessel.sasMode = 'HOLD';
  }

  // Compute thrust from active engines
  const atmoRatio = body.hasAtmosphere
    ? Math.min(1, atmoDensity / 1.225)
    : 0;

  let totalThrustLocal: Vec3 = { x: 0, y: 0, z: 0 };
  let gimbalTorquePower = 0;
  let engineTorqueX = 0;
  let engineTorqueZ = 0;
  let maxTorque = 0;
  let rcsTorquePower = 0;

  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;

    if (def.torque && vessel.electricCharge > 0) {
      maxTorque += def.torque * 1000;
    }
    if (def.rcsThrust && vessel.rcsEnabled) {
      rcsTorquePower += def.rcsThrust * 1200;
    }

    if (def.category === 'engines' && p.activeEngine && def.thrust) {
      let throttleEff = def.fuelType === 'solid' ? 1.0 : vessel.throttle;
      if (throttleEff <= 0.001) {
        p.currentThrottle = 0;
        p.gimbalPitch *= 0.85;
        p.gimbalYaw *= 0.85;
        continue;
      }

      // Check fuel availability
      let hasFuel = false;
      const ispSL = def.ispSL ?? 250;
      const ispVac = def.ispVac ?? 320;
      const isp = ispVac + (ispSL - ispVac) * atmoRatio;
      const thrustKN = def.thrust * throttleEff * (isp / ispVac);
      const mdotTonsPerSec = thrustKN / (isp * 9.80665); // kN / (m/s) = t/s!
      const fuelNeeded = mdotTonsPerSec * dt;

      if (def.fuelType === 'solid') {
        if (p.fuelRemaining > 1e-6) {
          p.fuelRemaining = Math.max(0, p.fuelRemaining - fuelNeeded);
          hasFuel = true;
        }
      } else if (def.fuelType === 'xenon') {
        if (p.fuelRemaining > 1e-6 && vessel.electricCharge > 0.5) {
          p.fuelRemaining = Math.max(0, p.fuelRemaining - fuelNeeded);
          vessel.electricCharge = Math.max(0, vessel.electricCharge - 4.0 * throttleEff * dt);
          hasFuel = true;
        }
      } else {
        const tanks = findAccessibleTanks(vessel, p);
        const totalAvail = tanks.reduce((acc, t) => acc + t.fuelRemaining, 0);
        if (totalAvail > 1e-6) {
          let remainingToDraw = Math.min(totalAvail, fuelNeeded);
          for (const tk of tanks) {
            if (remainingToDraw <= 0) break;
            const take = Math.min(tk.fuelRemaining, remainingToDraw);
            tk.fuelRemaining -= take;
            remainingToDraw -= take;
          }
          hasFuel = true;
        }
      }

      if (hasFuel) {
        p.currentThrottle = throttleEff;
        const thrustN = thrustKN * 1000;
        if (def.gimbalRange) {
          const gRad = (def.gimbalRange * Math.PI) / 180;
          p.gimbalPitch = Math.max(-gRad, Math.min(gRad, -input.pitch * gRad));
          p.gimbalYaw = Math.max(-gRad, Math.min(gRad, input.yaw * gRad));
          gimbalTorquePower +=
            thrustN * Math.sin(gRad) * Math.max(2.0, Math.abs(p.localPos[1]));
        }
        const nozzleDirection = rotateVecByEulerXYZ(
          { x: 0, y: 1, z: 0 },
          [p.gimbalPitch, 0, p.gimbalYaw]
        );
        const thrustDirection = rotateVecByEulerXYZ(nozzleDirection, p.rotation);
        const thrustVector = v3Scale(thrustDirection, thrustN);
        totalThrustLocal = v3Add(totalThrustLocal, thrustVector);
        engineTorqueX += p.localPos[1] * thrustVector.z - p.localPos[2] * thrustVector.y;
        engineTorqueZ += p.localPos[0] * thrustVector.y - p.localPos[1] * thrustVector.x;
      } else {
        p.currentThrottle = 0;
        p.activeEngine = false;
      }
    } else {
      p.currentThrottle = 0;
    }
  }

  refreshVesselMass(vessel);
  const massKg = vessel.totalMass * 1000;

  const thrustAccel = v3Scale(
    rotateVecByQuat(totalThrustLocal, vessel.quaternion),
    1 / massKg
  );

  // If landed, check liftoff or keep clamped nicely to ground surface
  if (vessel.landed) {
    const upwardThrust = v3Dot(thrustAccel, upDir);
    if (upwardThrust > gravMag * 1.01) {
      vessel.landed = false;
      vessel.splashed = false;
      // Give crisp initial lift clearance
      vessel.position = v3Add(vessel.position, v3Scale(upDir, 0.25));
      vessel.velocity = v3Add(vGround, v3Scale(upDir, 0.6));
    } else {
      // Remain parked smoothly rotating with the planet surface
      const rParked = body.radius + groundElev + bottomClearance;
      vessel.position = v3Scale(upDir, rParked);
      vessel.velocity = vGround;
      vessel.angularVelocity = { x: 0, y: 0, z: 0 };
      vessel.gForce = 1.0;
      vessel.heatFlux = 0;
      vessel.maxPartTemp = 293;
      return;
    }
  }

  // Aerodynamic Drag + Parachute Drag
  let dragArea = 0;
  let chuteDragArea = 0;
  let fairingActive = false;
  const localFlow = surfSpeed > 0.1
    ? v3Norm(rotateVecByQuat(vSurf, conjugateQuat(vessel.quaternion)))
    : { x: 0, y: 1, z: 0 };
  const axialAlignment = Math.abs(localFlow.y);

  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    if (def.stageAction === 'fairing' && !p.fairingJettisoned) {
      fairingActive = true;
    }
    const frontalArea = Math.PI * Math.pow(def.width * 0.5, 2);
    const sideArea = def.width * def.height;
    const projectedArea =
      (frontalArea * axialAlignment +
        sideArea * Math.sqrt(Math.max(0, 1 - axialAlignment * axialAlignment))) *
      def.dragFactor;
    dragArea = Math.max(dragArea, projectedArea * 1.25);

    if (def.chuteArea && (p.chuteState === 'semi' || p.chuteState === 'full')) {
      chuteDragArea += def.chuteArea * (p.chuteState === 'semi' ? 0.16 : 1.0);
    }
  }
  if (fairingActive) dragArea *= 0.55;

  const dragForceMag = dynamicPressure * (dragArea + chuteDragArea * 1.6);
  const dragAccel =
    surfSpeed > 0.1
      ? v3Scale(v3Norm(vSurf), -dragForceMag / massKg)
      : { x: 0, y: 0, z: 0 };

  // Thermal Heating (Hypersonic Re-entry!)
  let heatFlux = 0;
  if (atmoDensity > 1e-6 && surfSpeed > 420) {
    // Convective stagnation heat flux ~ rho^0.5 * v^3
    heatFlux = 0.00018 * Math.sqrt(atmoDensity) * Math.pow(surfSpeed, 2.35);
  }
  vessel.heatFlux = heatFlux;

  const flowDirectionLocal =
    surfSpeed > 1
      ? v3Norm(rotateVecByQuat(vSurf, conjugateQuat(vessel.quaternion)))
      : { x: 0, y: 1, z: 0 };
  const projectedPartExtent = (part: PartRuntimeState) => {
    const def = PARTS_MAP[part.partId];
    if (!def) return Number.NEGATIVE_INFINITY;
    const [x, y, z] = part.localPos;
    const radialFlow = Math.hypot(flowDirectionLocal.x, flowDirectionLocal.z);
    const projectedRadius =
      (def.height * Math.abs(flowDirectionLocal.y) +
        def.width * radialFlow) *
      0.5;
    return (
      x * flowDirectionLocal.x +
      y * flowDirectionLocal.y +
      z * flowDirectionLocal.z +
      projectedRadius
    );
  };
  const leadingExtent = Math.max(
    ...vessel.parts
      .filter((part) => !part.destroyed && !part.decoupled)
      .map(projectedPartExtent),
    0
  );
  const reentryHeatingScale = Math.min(
    1,
    Math.max(0.02, ((surfSpeed - 2_500) / 3_500) ** 2)
  );

  let maxTemp = 293;
  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    // Heat shields absorb heat dramatically via ablator
    const exposedExtent = projectedPartExtent(p);
    const shieldingDepth = Math.max(0, leadingExtent - exposedExtent);
    const exposure = 0.12 + 0.88 * Math.exp(-shieldingDepth / Math.max(1, def.height));
    let absorbed = heatFlux * exposure * reentryHeatingScale;
    if (def.ablatorMax && p.ablatorRemaining > 0) {
      const ablate = Math.min(p.ablatorRemaining, heatFlux * 0.03 * dt);
      p.ablatorRemaining -= ablate;
      absorbed *= 0.18;
    }
    const ambientTemp = 260;
    const cooling = (p.temperature - ambientTemp) * (0.04 + atmoDensity * 0.12);
    p.temperature = Math.max(200, p.temperature + (absorbed * 0.25 - cooling) * dt);
    if (p.temperature > maxTemp) maxTemp = p.temperature;

    if (p.temperature > def.maxTemp && !vessel.isDebris) {
      // Overheat failure on non-shielded exposed parts if extremely hot
      if (p.temperature > def.maxTemp * 1.15) {
        p.destroyed = true;
      }
    }
  }
  vessel.maxPartTemp = maxTemp;

  // Attitude Control (Manual Input + SAS Autopilot)
  let ctrlPitch = input.pitch;
  let ctrlYaw = input.yaw;
  let ctrlRoll = input.roll;

  const manualActive =
    Math.abs(ctrlPitch) > 0.05 ||
    Math.abs(ctrlYaw) > 0.05 ||
    Math.abs(ctrlRoll) > 0.05;

  if (manualActive) {
    const steeringGain = 0.3;
    ctrlPitch *= steeringGain;
    ctrlYaw *= steeringGain;
    ctrlRoll *= steeringGain;
    vessel.autoLanding = false;
    if (vessel.sasMode !== 'OFF') vessel.sasMode = 'HOLD';
  }

  // Update visual engine gimbals from manual or SAS
  if (!manualActive && vessel.sasMode !== 'OFF' && !vessel.isDebris) {
    const targetDir = getSasTargetDirection(
      vessel,
      vessel.sasMode,
      targetBodyId,
      simTime
    );
    if (targetDir) {
      // Transform desired world direction into vessel local frame
      const invQ = conjugateQuat(vessel.quaternion);
      const localTarget = rotateVecByQuat(targetDir, invQ);
      // Desired nose is (0, 1, 0). Cross product gives rotation axis!
      // localTarget.z -> pitch around local X; -localTarget.x -> yaw around local Z
      const errPitch = Math.atan2(localTarget.z, localTarget.y);
      const errYaw = Math.atan2(localTarget.x, localTarget.y);
      ctrlPitch = Math.max(-1, Math.min(1, errPitch * 2.4 - vessel.angularVelocity.x * 1.6));
      ctrlYaw = Math.max(-1, Math.min(1, errYaw * 2.4 - vessel.angularVelocity.z * 1.6));
      ctrlRoll = Math.max(-1, Math.min(1, -vessel.angularVelocity.y * 1.8));
    } else {
      // SAS HOLD: strong angular velocity damping
      ctrlPitch = Math.max(-1, Math.min(1, -vessel.angularVelocity.x * 2.8));
      ctrlYaw = Math.max(-1, Math.min(1, -vessel.angularVelocity.z * 2.8));
      ctrlRoll = Math.max(-1, Math.min(1, -vessel.angularVelocity.y * 2.8));
    }
  }

  // Moment of Inertia approximation (cylinder)
  const moiXZ = Math.max(8000, massKg * 14.0);
  const moiY = Math.max(2500, massKg * 2.2);
  const availTorque = maxTorque + gimbalTorquePower + rcsTorquePower;

  // Aerodynamic weathercock torque when moving through air
  let aeroTorqueX = 0;
  let aeroTorqueZ = 0;
  if (dynamicPressure > 10 && surfSpeed > 15) {
    const invQ = conjugateQuat(vessel.quaternion);
    const localVel = v3Norm(rotateVecByQuat(vSurf, invQ));
    const restoreStrength = Math.min(25000, dynamicPressure * 0.45);
    aeroTorqueX = -localVel.z * restoreStrength;
    aeroTorqueZ = localVel.x * restoreStrength;
  }

  // Parachute upright damping torque (pendulum righting moment!)
  if (chuteDragArea > 1 && surfSpeed > 2) {
    const invQ = conjugateQuat(vessel.quaternion);
    const localUp = rotateVecByQuat(upDir, invQ);
    aeroTorqueX += localUp.z * chuteDragArea * 420;
    aeroTorqueZ -= localUp.x * chuteDragArea * 420;
  }

  const alphaX = (ctrlPitch * availTorque + aeroTorqueX + engineTorqueX) / moiXZ;
  const alphaZ = (-ctrlYaw * availTorque + aeroTorqueZ + engineTorqueZ) / moiXZ;
  const alphaY = (ctrlRoll * availTorque * 0.45) / moiY;

  vessel.angularVelocity.x += alphaX * dt;
  vessel.angularVelocity.y += alphaY * dt;
  vessel.angularVelocity.z += alphaZ * dt;

  if (manualActive) {
    const maxManualAngularSpeed = 0.42;
    vessel.angularVelocity.x = Math.max(
      -maxManualAngularSpeed,
      Math.min(maxManualAngularSpeed, vessel.angularVelocity.x)
    );
    vessel.angularVelocity.y = Math.max(
      -maxManualAngularSpeed,
      Math.min(maxManualAngularSpeed, vessel.angularVelocity.y)
    );
    vessel.angularVelocity.z = Math.max(
      -maxManualAngularSpeed,
      Math.min(maxManualAngularSpeed, vessel.angularVelocity.z)
    );
  }

  // Natural damping
  const dampingRate = manualActive
    ? 0.8
    : 2.5 + (vessel.sasMode !== 'OFF' ? 1.8 : 0);
  const damp = Math.exp(-dampingRate * dt);
  vessel.angularVelocity.x *= damp;
  vessel.angularVelocity.y *= damp;
  vessel.angularVelocity.z *= damp;

  // Trigger RCS visual puffs
  if (
    vessel.rcsEnabled &&
    (Math.abs(ctrlPitch) > 0.18 || Math.abs(ctrlYaw) > 0.18) &&
    Math.random() < 0.35
  ) {
    callbacks?.onRcsPuff?.(vessel, { x: ctrlYaw, y: 0, z: ctrlPitch });
  }

  // Integrate Quaternion
  const wMag = v3Len(vessel.angularVelocity);
  if (wMag > 1e-6) {
    const dq = quatFromAxisAngle(vessel.angularVelocity, wMag * dt);
    vessel.quaternion = normalizeQuat(multiplyQuat(vessel.quaternion, dq));
  }
  if (vessel.autoLanding && !manualActive && !vessel.landed) {
    const autopilotDirection = getSasTargetDirection(
      vessel,
      vessel.sasMode,
      targetBodyId,
      simTime + dt
    );
    if (autopilotDirection) {
      vessel.quaternion = quatAlignYTo(autopilotDirection);
      vessel.angularVelocity = { x: 0, y: 0, z: 0 };
    }
  }
  if (manualActive && vessel.sasMode === 'HOLD') {
    vessel.sasHoldDirection = v3Norm(
      rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion)
    );
  }

  // Integrate Translational Position & Velocity (Velocity-Verlet style)
  const totalAccel = v3Add(gravAccel, v3Add(thrustAccel, dragAccel));
  vessel.gForce = v3Len(v3Add(thrustAccel, dragAccel)) / 9.81;

  vessel.position = v3Add(
    vessel.position,
    v3Add(v3Scale(vessel.velocity, dt), v3Scale(totalAccel, 0.5 * dt * dt))
  );

  // Re-evaluate gravity at new position for symplectic accuracy
  const rNew = v3Len(vessel.position);
  const upNew = v3Norm(vessel.position);
  const gravNew = v3Scale(upNew, -body.mu / (rNew * rNew));
  const totalAccelNew = v3Add(gravNew, v3Add(thrustAccel, dragAccel));
  vessel.velocity = v3Add(
    vessel.velocity,
    v3Scale(v3Add(totalAccel, totalAccelNew), 0.5 * dt)
  );

  // Ground / Ocean Collision Detection
  const spinNew = getBodySpinAngle(body, simTime + dt);
  const dirLocalNew = rotateY(upNew, -spinNew);
  const elevNew = sampleSurfaceElevation(
    body,
    dirLocalNew.x,
    dirLocalNew.y,
    dirLocalNew.z
  );
  const targetSurfaceRadius = body.radius + elevNew + bottomClearance;

  if (rNew <= targetSurfaceRadius) {
    const omegaNew = getBodyAngularVelocity(body);
    const vGroundNew = v3Cross(omegaNew, vessel.position);
    const vImpact = v3Sub(vessel.velocity, vGroundNew);
    const impactSpeed = v3Len(vImpact);

    const safeSpeed = vessel.gearDeployed ? 18.0 : 12.0;
    if (impactSpeed > safeSpeed && !vessel.isDebris) {
      vessel.crashed = true;
      vessel.velocity = vGroundNew;
      vessel.position = v3Scale(upNew, targetSurfaceRadius);
      spaceAudio.playExplosion();
      callbacks?.onExplosion?.(vessel.position);
      callbacks?.onMilestone?.({
        id: 'crash_' + Date.now(),
        title: 'Vessel Destroyed on Impact!',
        titleKo: `충돌 폭발! (충돌 속도 ${impactSpeed.toFixed(1)} m/s)`,
        detail: `Impacted ${body.name} at ${impactSpeed.toFixed(1)} m/s`,
        detailKo: `${body.nameKo} 표면에 ${impactSpeed.toFixed(1)} m/s로 고속 충돌했습니다.`,
        timestamp: simTime,
        type: 'danger',
      });
    } else {
      // Safe touchdown or splashdown!
      vessel.landed = true;
      const aiLandingTarget = vessel.autoLanding && targetBodyId === body.id;
      const landingMissDistance = Math.acos(Math.max(
        -1,
        Math.min(1, v3Dot(dirLocalNew, LAUNCHPAD_DIR))
      )) * body.radius;
      const aiTouchdown =
        aiLandingTarget && landingMissDistance <= LAUNCHPAD_CAPTURE_RADIUS;
      // Capture only a genuine near-pad touchdown; do not move off-target landings.
      const touchdownDirection = aiTouchdown
        ? rotateY(LAUNCHPAD_DIR, spinNew)
        : upNew;
      const touchdownLocalDirection = aiTouchdown
        ? LAUNCHPAD_DIR
        : dirLocalNew;
      const touchdownElevation = sampleSurfaceElevation(
        body,
        touchdownLocalDirection.x,
        touchdownLocalDirection.y,
        touchdownLocalDirection.z
      );
      const touchdownRadius = body.radius + touchdownElevation + bottomClearance;
      if (vessel.autoLanding && targetBodyId === body.id) {
        vessel.autoLanding = false;
        vessel.autoAscentComplete = false;
        vessel.destinationArrivalTime = undefined;
        vessel.destinationTransferTargetId = undefined;
        vessel.destinationTransferVelocity = undefined;
        vessel.destinationPlanRetryTime = undefined;
        vessel.throttle = 0;
        vessel.sasMode = 'HOLD';
      }
      vessel.position = v3Scale(touchdownDirection, touchdownRadius);
      if (aiTouchdown) vessel.quaternion = quatAlignYTo(touchdownDirection);
      vessel.velocity = aiTouchdown
        ? v3Cross(omegaNew, vessel.position)
        : vGroundNew;
      vessel.splashed = body.hasOcean && touchdownElevation <= 0.1;
      vessel.angularVelocity = { x: 0, y: 0, z: 0 };
      vessel.altitudeAGL = 0;

      if (aiTouchdown && !vessel.isDebris) {
        callbacks?.onMilestone?.({
          id: `ai_landing_${body.id}_${Math.floor(simTime)}`,
          title: `AI touchdown on ${body.name}`,
          titleKo: `AI ${body.nameKo} 자동 착륙 성공`,
          detail: `Autopilot completed a controlled touchdown at ${impactSpeed.toFixed(1)} m/s.`,
          detailKo: `AI가 속도와 중력을 계산해 ${impactSpeed.toFixed(1)} m/s로 안전하게 착륙했습니다.`,
          timestamp: simTime,
          type: 'milestone',
        });
      } else if (aiLandingTarget && !vessel.isDebris) {
        callbacks?.onMilestone?.({
          id: `ai_landing_missed_${body.id}_${Math.floor(simTime)}`,
          title: `Landed outside ${body.name} pad`,
          titleKo: `${body.nameKo} 착륙장 밖에 착륙했습니다`,
          detail: `Touchdown was ${landingMissDistance.toFixed(0)} m from the launch and landing pad.`,
          detailKo: `발사·착륙장 중심에서 ${landingMissDistance.toFixed(0)} m 벗어난 곳에 착륙했습니다.`,
          timestamp: simTime,
          type: 'warning',
        });
      }

      if (!vessel.isDebris && body.id !== 'earth' && !milestonesReached.has(`land_${body.id}`)) {
        milestonesReached.add(`land_${body.id}`);
        callbacks?.onMilestone?.({
          id: `land_${body.id}`,
          title: `Touchdown on ${body.name}!`,
          titleKo: `${body.nameKo} 표면 착륙 성공!`,
          detail: `Safely landed on ${body.name} at ${impactSpeed.toFixed(1)} m/s`,
          detailKo: `${body.nameKo} 착륙에 성공했습니다! (착륙 속도 ${impactSpeed.toFixed(1)} m/s)`,
          timestamp: simTime,
          type: 'milestone',
        });
      } else if (!vessel.isDebris && body.id === 'earth' && milestonesReached.has('space') && !milestonesReached.has('earth_return')) {
        milestonesReached.add('earth_return');
        callbacks?.onMilestone?.({
          id: 'earth_return',
          title: vessel.splashed ? 'Splashdown in Earth Ocean!' : 'Safe Return to Earth!',
          titleKo: vessel.splashed ? '지구 해양 착수 성공!' : '지구 귀환 착륙 성공!',
          detail: 'Welcome home, astronaut.',
          detailKo: '우주 비행 후 안전하게 지구로 귀환했습니다!',
          timestamp: simTime,
          type: 'milestone',
        });
      }
    }
  }

  // Check SOI Transitions
  checkSoiTransitions(vessel, simTime, milestonesReached, callbacks);

  // Track orbital milestones for active craft
  if (!vessel.isDebris) {
    if (body.id === 'earth') {
      if (altitudeASL > 1500 && !milestonesReached.has('liftoff')) {
        milestonesReached.add('liftoff');
        callbacks?.onMilestone?.({
          id: 'liftoff',
          title: 'Cleared Launch Tower',
          titleKo: '발사대 이륙 완료!',
          detail: 'Pitch over slightly eastward for gravity turn.',
          detailKo: '중력 선회(Gravity Turn)를 위해 동쪽으로 서서히 기수를 기울이세요.',
          timestamp: simTime,
          type: 'info',
        });
      }
      if (altitudeASL > body.atmosphereHeight && !milestonesReached.has('space')) {
        milestonesReached.add('space');
        callbacks?.onMilestone?.({
          id: 'space',
          title: 'Karman Line Crossed — Space!',
          titleKo: '카르만 라인 돌파 — 우주 진입!',
          detail: 'You have exited Earth atmosphere.',
          detailKo: '지구 대기권을 돌파하여 우주 공간에 진입했습니다!',
          timestamp: simTime,
          type: 'milestone',
        });
      }
    }
  }
}

/**
 * Advance vessel analytically / high-substep along orbit during Time Warp (rails mode).
 */
export function stepVesselOnRails(
  vessel: VesselState,
  dt: number,
  simTime: number,
  milestonesReached: Set<string>,
  callbacks?: SimulationCallbacks
) {
  if (vessel.crashed) return;
  const body = BODY_MAP[vessel.soiBodyId];
  if (!body) return;
  updateSolarSystems(vessel, dt, simTime);

  if (vessel.landed) {
    const spin = getBodySpinAngle(body, simTime);
    const upDir = v3Norm(vessel.position);
    const omega = getBodyAngularVelocity(body);
    // Keep position rotating smoothly with planet spin
    const dSpin = ((2 * Math.PI) / (body.rotationPeriod || 1e9)) * dt;
    const newUp = rotateY(upDir, dSpin);
    const rMag = v3Len(vessel.position);
    vessel.position = v3Scale(newUp, rMag);
    vessel.velocity = v3Cross(omega, vessel.position);
    // Rotate vessel quaternion with planet spin
    const dq = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, dSpin);
    vessel.quaternion = normalizeQuat(multiplyQuat(dq, vessel.quaternion));
    void spin;
    return;
  }

  // Sub-stepped Velocity Verlet integration so high warps stay energy-conserving
  const substeps = Math.min(200, Math.max(8, Math.ceil(dt / 2.0)));
  const subDt = dt / substeps;
  for (let i = 0; i < substeps; i++) {
    const stepTime = simTime - dt + i * subDt;
    const r1 = v3Len(vessel.position);
    if (r1 <= body.radius) break;
    const a1 = v3Add(
      v3Scale(vessel.position, -body.mu / (r1 * r1 * r1)),
      getThirdBodyGravity(vessel.soiBodyId, vessel.position, stepTime)
    );
    const pos2 = v3Add(
      vessel.position,
      v3Add(v3Scale(vessel.velocity, subDt), v3Scale(a1, 0.5 * subDt * subDt))
    );
    const r2 = v3Len(pos2);
    const a2 = v3Add(
      v3Scale(pos2, -body.mu / (r2 * r2 * r2)),
      getThirdBodyGravity(vessel.soiBodyId, pos2, stepTime + subDt)
    );
    vessel.position = pos2;
    vessel.velocity = v3Add(vessel.velocity, v3Scale(v3Add(a1, a2), 0.5 * subDt));
  }

  const rMag = v3Len(vessel.position);
  vessel.altitudeASL = rMag - body.radius;
  vessel.altitudeAGL = Math.max(0, vessel.altitudeASL);
  vessel.orbitalSpeed = v3Len(vessel.velocity);
  vessel.surfaceSpeed = vessel.orbitalSpeed;
  vessel.verticalSpeed = v3Dot(vessel.velocity, v3Norm(vessel.position));

  checkSoiTransitions(vessel, simTime, milestonesReached, callbacks);
}

function getThirdBodyGravity(
  referenceBodyId: string,
  vesselPosition: Vec3,
  simTime: number
): Vec3 {
  const referenceState = getBodyHeliocentricState(referenceBodyId, simTime);
  const vesselHeliocentricPosition = v3Add(referenceState.pos, vesselPosition);
  let acceleration = { x: 0, y: 0, z: 0 };

  for (const body of SOLAR_SYSTEM) {
    if (body.id === referenceBodyId || body.mu <= 0) continue;
    const bodyPosition = getBodyHeliocentricState(body.id, simTime).pos;
    const fromVessel = v3Sub(bodyPosition, vesselHeliocentricPosition);
    const fromReference = v3Sub(bodyPosition, referenceState.pos);
    const vesselDistance = Math.max(1, v3Len(fromVessel));
    const referenceDistance = Math.max(1, v3Len(fromReference));
    acceleration = v3Add(
      acceleration,
      v3Sub(
        v3Scale(fromVessel, body.mu / (vesselDistance ** 3)),
        v3Scale(fromReference, body.mu / (referenceDistance ** 3))
      )
    );
  }

  return acceleration;
}

function checkSoiTransitions(
  vessel: VesselState,
  simTime: number,
  milestonesReached: Set<string>,
  callbacks?: SimulationCallbacks
) {
  const currentBody = BODY_MAP[vessel.soiBodyId];
  if (!currentBody) return;

  // 1. Check entering a child body SOI
  const children = SOLAR_SYSTEM.filter((b) => b.parentId === currentBody.id);
  for (const child of children) {
    const childState = getBodyStateRelativeToParent(child, simTime);
    const relPos = v3Sub(vessel.position, childState.pos);
    const dist = v3Len(relPos);
    if (dist < child.soiRadius * 0.995) {
      vessel.soiBodyId = child.id;
      vessel.position = relPos;
      vessel.velocity = v3Sub(vessel.velocity, childState.vel);

      if (!vessel.isDebris && !milestonesReached.has(`soi_${child.id}`)) {
        milestonesReached.add(`soi_${child.id}`);
        callbacks?.onMilestone?.({
          id: `soi_${child.id}`,
          title: `Entered ${child.name} SOI`,
          titleKo: `${child.nameKo} 중력권 진입!`,
          detail: `Now orbiting within ${child.name}'s Sphere of Influence.`,
          detailKo: `${child.nameKo}의 중력권(SOI)에 진입했습니다.`,
          timestamp: simTime,
          type: 'milestone',
        });
      }
      return;
    }
  }

  // 2. Check escaping current body SOI to parent
  if (currentBody.parentId && v3Len(vessel.position) > currentBody.soiRadius * 1.005) {
    const parentBody = BODY_MAP[currentBody.parentId];
    const bodyState = getBodyStateRelativeToParent(currentBody, simTime);
    vessel.soiBodyId = parentBody.id;
    vessel.position = v3Add(vessel.position, bodyState.pos);
    vessel.velocity = v3Add(vessel.velocity, bodyState.vel);

    if (!vessel.isDebris) {
      callbacks?.onMilestone?.({
        id: `escape_${currentBody.id}_${Date.now()}`,
        title: `Escaped ${currentBody.name} SOI`,
        titleKo: `${currentBody.nameKo} 중력권 이탈 (${parentBody.nameKo} 궤도)`,
        detail: `Transitioned to ${parentBody.name} Sphere of Influence.`,
        detailKo: `${parentBody.nameKo}의 공전 궤도로 진입했습니다.`,
        timestamp: simTime,
        type: 'info',
      });
    }
  }
}
