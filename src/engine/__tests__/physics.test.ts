import { describe, expect, it } from 'vitest';
import { PARTS_MAP } from '../../data/partsCatalog';
import { PRESET_BLUEPRINTS } from '../../data/presets';
import { BODY_MAP, SOLAR_SYSTEM } from '../../data/solarSystem';
import {
  computeOrbitalElements,
  computeRocketStats,
  getBodyHeliocentricState,
  quatFromAxisAngle,
  rotateVecByQuat,
  sampleOrbitTrajectory,
  v3Dot,
} from '../math3d';
import {
  getAutoAscentGuidance,
  getBodySpinAngle,
  getDestinationGuidance,
  getDestinationTransferDuration,
  getVesselBottomClearance,
  hasEnginePropellant,
  getSasTargetDirection,
  isAutoAscentComplete,
  isLandedAtDestination,
  rotateY,
  shouldAutoStageSpentBoosters,
  shouldAutoStageForTransfer,
  solveLambertDepartureVelocity,
  spawnVesselFromBlueprint,
  stepVesselOnRails,
  stepVesselPhysics,
  triggerStage,
} from '../simulation';
import {
  LAUNCHPAD_CAPTURE_RADIUS,
  LAUNCHPAD_DIR,
  LAUNCHPAD_ELEVATION,
  sampleSurfaceElevation,
} from '../terrain';

describe('SFS 3D Rocket Engineering & Orbital Physics', () => {
  it('starts an empty blueprint as a stationary, non-crashed flight vessel', () => {
    const emptyBlueprint = {
      id: 'empty-test',
      name: 'Empty Vehicle',
      parts: [],
      createdAt: 0,
    };
    const vessel = spawnVesselFromBlueprint(emptyBlueprint);

    expect(vessel.parts).toHaveLength(0);
    expect(vessel.landed).toBe(true);
    expect(vessel.crashed).toBe(false);
    stepVesselPhysics(vessel, 0.05, { pitch: 0, yaw: 0, roll: 0 }, 0.05, null, new Set());
    expect(vessel.landed).toBe(true);
    expect(vessel.crashed).toBe(false);
  });

  it('provides 31 editable assembled rocket designs', () => {
    expect(PRESET_BLUEPRINTS).toHaveLength(31);
    expect(new Set(PRESET_BLUEPRINTS.map((blueprint) => blueprint.id)).size).toBe(31);
    const partSignatures = PRESET_BLUEPRINTS.map((blueprint) =>
      blueprint.parts.map((part) => part.partId).sort().join(',')
    );
    const duplicateLayouts = PRESET_BLUEPRINTS.filter(
      (_, index) => partSignatures.indexOf(partSignatures[index]) !== index
    ).map((blueprint) => blueprint.id);
    expect(new Set(partSignatures).size, duplicateLayouts.join(', ')).toBe(31);
    for (const blueprint of PRESET_BLUEPRINTS) {
      expect(blueprint.parts.length).toBeGreaterThan(0);
      expect(new Set(blueprint.parts.map((part) => part.instanceId)).size)
        .toBe(blueprint.parts.length);
    }
  });

  it('validates all preset blueprints have launch TWR > 1.2 and high delta-V', () => {
    for (const bp of PRESET_BLUEPRINTS) {
      const stats = computeRocketStats(bp.parts);
      expect(stats.hasCommandPod).toBe(true);
      expect(stats.hasEngine).toBe(true);
      expect(stats.launchTWR).toBeGreaterThan(1.2);
      expect(stats.totalDeltaV, bp.id).toBeGreaterThan(3500);
      expect(stats.totalWetMass).toBeGreaterThan(stats.totalDryMass);
    }
  });

  it('lifts every assembled preset off the launch pad with fueled stage-zero engines', () => {
    for (const blueprint of PRESET_BLUEPRINTS) {
      const vessel = spawnVesselFromBlueprint(blueprint);
      vessel.throttle = 1;
      triggerStage(vessel);

      const activeEngines = vessel.parts.filter(
        (part) => part.activeEngine && PARTS_MAP[part.partId]?.stageAction === 'engine'
      );
      const activeEngineStatus = activeEngines
        .map((engine) => `${engine.partId}:${hasEnginePropellant(vessel, engine)}`)
        .join(', ');
      expect(activeEngines.some((engine) => hasEnginePropellant(vessel, engine)),
        `${blueprint.id}: ${activeEngineStatus || 'no active stage-zero engine'}`)
        .toBe(true);

      for (let frame = 0; frame < 20; frame++) {
        stepVesselPhysics(vessel, 0.05, { pitch: 0, yaw: 0, roll: 0 }, frame * 0.05, null, new Set());
      }

      expect(vessel.landed, blueprint.id).toBe(false);
      expect(vessel.altitudeASL, blueprint.id).toBeGreaterThan(1);
    }
  });

  it('builds a powered, landable ten-stage rocket with working stage separation', () => {
    const blueprint = PRESET_BLUEPRINTS.find((entry) => entry.id === 'preset_abyss_ten_stage');
    expect(blueprint).toBeDefined();
    if (!blueprint) return;

    const engineStages = new Set(
      blueprint.parts
        .filter((part) => PARTS_MAP[part.partId]?.stageAction === 'engine')
        .map((part) => part.stage)
    );
    expect([...engineStages].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(blueprint.parts.filter((part) => part.partId === 'landing_leg')).toHaveLength(4);
    expect(blueprint.parts.some((part) => part.partId === 'parachute_mk1')).toBe(true);

    const vessel = spawnVesselFromBlueprint(blueprint);
    vessel.throttle = 1;
    triggerStage(vessel);
    const firstStageEngines = vessel.parts.filter(
      (part) => part.activeEngine && part.stage === 0
    );
    expect(firstStageEngines.length).toBeGreaterThan(0);
    expect(firstStageEngines.some((engine) => hasEnginePropellant(vessel, engine))).toBe(true);

    const debris = triggerStage(vessel);
    expect(debris.length).toBeGreaterThan(0);
    expect(vessel.parts.filter((part) => part.stage === 0).every((part) => part.decoupled))
      .toBe(true);
    for (let stage = 1; stage <= 9; stage++) {
      if (stage > 1) {
        expect(triggerStage(vessel).length).toBeGreaterThan(0);
      }
      const activeStageEngines = vessel.parts.filter(
        (part) => part.stage === stage && part.activeEngine
      );
      expect(activeStageEngines.length, `stage ${stage}`).toBeGreaterThan(0);
      expect(
        activeStageEngines.some((engine) => hasEnginePropellant(vessel, engine)),
        `stage ${stage} has no accessible propellant`
      ).toBe(true);
    }
  });

  it('keeps the shared launch and landing zone flat at LAUNCHPAD_ELEVATION', () => {
    const earth = BODY_MAP['earth'];
    const elev = sampleSurfaceElevation(
      earth,
      LAUNCHPAD_DIR.x,
      LAUNCHPAD_DIR.y,
      LAUNCHPAD_DIR.z
    );
    expect(Math.abs(elev - LAUNCHPAD_ELEVATION)).toBeLessThan(0.5);
  });

  it('starts on the rotation axis so the vehicle has no sideways pad velocity', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    expect(Math.hypot(vessel.velocity.x, vessel.velocity.y, vessel.velocity.z)).toBeLessThan(1e-8);
  });

  it('provides the same usable launch and touchdown site on every non-solar body', () => {
    for (const body of SOLAR_SYSTEM.filter((entry) => entry.id !== 'sun')) {
      const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0, body.id);
      const padElevation = sampleSurfaceElevation(
        body,
        LAUNCHPAD_DIR.x,
        LAUNCHPAD_DIR.y,
        LAUNCHPAD_DIR.z
      );

      expect(vessel.soiBodyId).toBe(body.id);
      expect(vessel.autoLaunchBodyId).toBe(body.id);
      expect(vessel.landed).toBe(true);
      expect(isLandedAtDestination(vessel, body.id)).toBe(true);
      expect(vessel.altitudeASL).toBeGreaterThan(0);
      expect(vessel.altitudeASL).toBeLessThan(100);
      expect(padElevation).toBeCloseTo(LAUNCHPAD_ELEVATION, 3);
    }
  });

  it('does not start an AI launch when already landed at the selected destination', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0, 'moon');

    expect(isLandedAtDestination(vessel, 'moon')).toBe(true);
    expect(isLandedAtDestination(vessel, 'earth')).toBe(false);

    vessel.position = { x: BODY_MAP.moon.radius, y: 0, z: 0 };
    expect(isLandedAtDestination(vessel, 'moon')).toBe(false);

    vessel.landed = false;
    expect(isLandedAtDestination(vessel, 'moon')).toBe(false);
  });

  it('recharges deployed solar arrays while advancing on rails', () => {
    expect(PARTS_MAP.solar_panel.solarPower).toBe(36);
    expect(PARTS_MAP.solar_panel_wide.solarPower).toBe(84);

    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0]);
    vessel.electricCharge = 0;
    vessel.solarDeployed = true;
    const refillableTank = vessel.parts.find(
      (part) => PARTS_MAP[part.partId]?.fuelType === 'liquid'
    );
    expect(refillableTank).toBeDefined();
    if (!refillableTank) return;
    refillableTank.fuelRemaining = 0;

    stepVesselOnRails(vessel, 100, 100, new Set());

    expect(vessel.parts.some((part) => part.solarProgress > 0.99)).toBe(true);
    expect(vessel.electricCharge).toBeGreaterThan(0);
    expect(refillableTank.fuelRemaining).toBeGreaterThan(0);
    expect(refillableTank.fuelRemaining).toBeLessThanOrEqual(
      PARTS_MAP[refillableTank.partId].fuelMass
    );
  });

  it('cuts off and separates the lower engine before igniting the replacement stage', () => {
    const blueprint = {
      id: 'engine-replacement',
      name: 'Engine Replacement Test',
      createdAt: 0,
      parts: [
        {
          instanceId: 'pod',
          partId: 'pod_mk1',
          position: [0, 10, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: null,
          attachType: 'root' as const,
          stage: 2,
          skin: 'classic' as const,
        },
        {
          instanceId: 'tank',
          partId: 'tank_s_short',
          position: [0, 7, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'pod',
          attachType: 'bottom' as const,
          stage: 2,
          skin: 'classic' as const,
        },
        {
          instanceId: 'separator',
          partId: 'decoupler_125',
          position: [0, 4, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'tank',
          attachType: 'bottom' as const,
          stage: 1,
          skin: 'classic' as const,
        },
        {
          instanceId: 'lower-engine',
          partId: 'engine_hawk',
          position: [0, 2, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'separator',
          attachType: 'bottom' as const,
          stage: 0,
          skin: 'classic' as const,
        },
        {
          instanceId: 'upper-engine',
          partId: 'engine_valiant',
          position: [0, 5.5, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'tank',
          attachType: 'bottom' as const,
          stage: 1,
          skin: 'classic' as const,
        },
      ],
    };
    const vessel = spawnVesselFromBlueprint(blueprint);
    triggerStage(vessel);
    expect(vessel.parts.find((part) => part.instanceId === 'lower-engine')?.activeEngine).toBe(true);

    const debris = triggerStage(vessel);
    expect(debris).toHaveLength(1);
    expect(vessel.parts.find((part) => part.instanceId === 'lower-engine')?.decoupled).toBe(true);
    expect(vessel.parts.find((part) => part.instanceId === 'lower-engine')?.activeEngine).toBe(false);
    expect(vessel.parts.find((part) => part.instanceId === 'upper-engine')?.activeEngine).toBe(true);
  });

  it('starts vertically stabilized and allows multiple engine types to mount radially', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    expect(vessel.sasMode).toBe('SURFACE_UP');
    for (const id of ['engine_hawk', 'engine_titan', 'engine_valiant', 'engine_terrier', 'engine_ion']) {
      expect(PARTS_MAP[id].radialAttachable).toBe(true);
    }
    expect(PARTS_MAP.engine_vernier.radialAttachable).toBe(true);

    const nose = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    const up = {
      x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
    };
    expect(nose.x * up.x + nose.y * up.y + nose.z * up.z).toBeGreaterThan(0.999);
  });

  it('quickly damps rotation after manual steering input is released', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.landed = false;
    vessel.position.y += 100_000;
    vessel.angularVelocity = { x: 1, y: -0.8, z: 0.6 };
    const initialAngularSpeed = Math.hypot(
      vessel.angularVelocity.x,
      vessel.angularVelocity.y,
      vessel.angularVelocity.z
    );

    for (let i = 1; i <= 20; i++) {
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 0, yaw: 0, roll: 0 },
        i * 0.05,
        null,
        new Set()
      );
    }

    const finalAngularSpeed = Math.hypot(
      vessel.angularVelocity.x,
      vessel.angularVelocity.y,
      vessel.angularVelocity.z
    );
    expect(finalAngularSpeed).toBeLessThan(initialAngularSpeed * 0.1);
  });

  it('holds the manually tilted attitude after steering input is released', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.landed = false;
    vessel.position.y += 100_000;
    vessel.quaternion = quatFromAxisAngle({ x: 1, y: 0, z: 0 }, 0.35);

    for (let i = 1; i <= 30; i++) {
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 1, yaw: 0, roll: 0 },
        i * 0.05,
        null,
        new Set()
      );
    }

    const heldDirection = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    expect(vessel.sasMode).toBe('HOLD');
    expect(heldDirection.y).toBeLessThan(0.99);

    for (let i = 31; i <= 130; i++) {
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 0, yaw: 0, roll: 0 },
        i * 0.05,
        null,
        new Set()
      );
    }

    const finalDirection = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    const directionDot =
      heldDirection.x * finalDirection.x +
      heldDirection.y * finalDirection.y +
      heldDirection.z * finalDirection.z;
    expect(directionDot).toBeGreaterThan(0.995);
  });

  it('rotates the nose toward the SAS pitch target instead of away from it', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.landed = false;
    vessel.position = { x: 0, y: 0, z: BODY_MAP.earth.radius + 50_000 };
    vessel.altitudeASL = 50_000;
    vessel.sasMode = 'RADIAL_OUT';

    stepVesselPhysics(
      vessel,
      0.05,
      { pitch: 0, yaw: 0, roll: 0 },
      0.05,
      null,
      new Set()
    );

    const nose = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    expect(nose.z).toBeGreaterThan(0);
  });

  it('computes accurate orbital elements for circular LEO', () => {
    const earth = BODY_MAP['earth'];
    const alt = 40_000;
    const r = earth.radius + alt;
    const vCirc = Math.sqrt(earth.mu / r);

    const el = computeOrbitalElements(
      { x: r, y: 0, z: 0 },
      { x: 0, y: 0, z: vCirc },
      earth.mu,
      earth.radius
    );

    expect(el.isHyperbolic).toBe(false);
    expect(el.eccentricity).toBeLessThan(0.001);
    expect(Math.abs(el.apoapsisAlt - alt)).toBeLessThan(50);
    expect(Math.abs(el.periapsisAlt - alt)).toBeLessThan(50);

    const sampled = sampleOrbitTrajectory(
      { x: r, y: 0, z: 0 },
      { x: 0, y: 0, z: vCirc },
      earth.mu,
      earth.radius,
      earth.soiRadius,
      64
    );
    expect(sampled.points.length).toBeGreaterThan(60);
  });

  it('lifts off from Earth pad, burns stage 0 fuel without draining upper stage, and separates debris cleanly', () => {
    const bp = PRESET_BLUEPRINTS[0]; // SFS Explorer I
    const vessel = spawnVesselFromBlueprint(bp, 0);
    expect(vessel.landed).toBe(true);
    expect(vessel.altitudeAGL).toBeCloseTo(0, 1);

    const initialStage1Fuel = vessel.parts
      .filter((p) => p.stage === 1 && p.fuelRemaining > 0)
      .reduce((acc, p) => acc + p.fuelRemaining, 0);

    // Ignite Stage 0 at full throttle
    vessel.throttle = 1.0;
    triggerStage(vessel);

    let simTime = 0;
    for (let i = 0; i < 200; i++) {
      simTime += 0.05;
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 0, yaw: 0, roll: 0 },
        simTime,
        null,
        new Set()
      );
    }

    expect(vessel.landed).toBe(false);
    expect(vessel.altitudeAGL).toBeGreaterThan(10);
    expect(vessel.verticalSpeed).toBeGreaterThan(10);

    // Verify Stage 1 upper tank was NOT drained by Stage 0 engine!
    const afterStage1Fuel = vessel.parts
      .filter((p) => p.stage === 1 && p.fuelRemaining > 0)
      .reduce((acc, p) => acc + p.fuelRemaining, 0);
    expect(afterStage1Fuel).toBeCloseTo(initialStage1Fuel, 4);

    // Trigger Stage 1 (decouple + ignite upper stage)
    const debris = triggerStage(vessel);
    expect(debris.length).toBeGreaterThanOrEqual(1);
    expect(debris[0].isDebris).toBe(true);
  });

  it('uses staged thrust to land upright at the exact launch site', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const earth = BODY_MAP.earth;
    triggerStage(vessel);
    vessel.landed = false;
    vessel.autoLanding = true;
    vessel.position = { x: 0, y: earth.radius + 1000, z: 0 };
    vessel.velocity = {
      x: -50,
      y: 0,
      z: 0,
    };
    vessel.altitudeAGL = 1000;

    const milestones = new Set<string>();
    let simTime = 0;
    for (let i = 0; i < 2400 && !vessel.landed && !vessel.crashed; i++) {
      simTime += 0.05;
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 0, yaw: 0, roll: 0 },
        simTime,
        'earth',
        milestones
      );
    }

    expect(vessel.sasMode).toBe('HOLD');
    expect(vessel.gearDeployed).toBe(true);
    expect(vessel.landed).toBe(true);
    expect(vessel.crashed).toBe(false);
    expect(vessel.autoLanding).toBe(false);
    const padDirection = rotateY(
      LAUNCHPAD_DIR,
      getBodySpinAngle(earth, simTime)
    );
    const landedDirection = {
      x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
    };
    expect(Math.acos(v3Dot(landedDirection, padDirection)) * earth.radius)
      .toBeLessThanOrEqual(LAUNCHPAD_CAPTURE_RADIUS);
    const landedLocalDirection = rotateY(
      landedDirection,
      -getBodySpinAngle(earth, simTime)
    );
    const padRadius =
      earth.radius +
      sampleSurfaceElevation(
        earth,
        landedLocalDirection.x,
        landedLocalDirection.y,
        landedLocalDirection.z
      ) +
      getVesselBottomClearance(vessel);
    expect(Math.abs(Math.hypot(
      vessel.position.x,
      vessel.position.y,
      vessel.position.z
    ) - padRadius)).toBeLessThan(1e-3);
    const rocketUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    const landingUp = {
      x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
    };
    expect(v3Dot(rocketUp, landingUp)).toBeGreaterThan(0.999999);
  });

  it('fully opens recovery parachutes early enough for atmospheric descent', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0, 'earth');
    const earth = BODY_MAP.earth;
    const chute = vessel.parts.find(
      (part) => PARTS_MAP[part.partId]?.meshVariant === 'parachute'
    );
    if (!chute) throw new Error('The recovery preset must include a parachute.');

    vessel.landed = false;
    vessel.position = { x: 0, y: earth.radius + 5000, z: 0 };
    vessel.velocity = { x: 0, y: -100, z: 0 };
    vessel.altitudeAGL = 5000;
    vessel.surfaceSpeed = 100;
    vessel.verticalSpeed = -100;
    chute.chuteState = 'semi';

    stepVesselPhysics(
      vessel,
      0.05,
      { pitch: 0, yaw: 0, roll: 0 },
      0.05,
      'earth',
      new Set()
    );

    expect(chute.chuteState).toBe('full');
  });

  it('propagates stable orbit on rails without energy drift', () => {
    const earth = BODY_MAP['earth'];
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const r = earth.radius + 45_000;
    const vCirc = Math.sqrt(earth.mu / r);
    vessel.landed = false;
    vessel.position = { x: r, y: 0, z: 0 };
    vessel.velocity = { x: 0, y: 0, z: vCirc };
    vessel.throttle = 0;

    let t = 0;
    for (let i = 0; i < 30; i++) {
      t += 10;
      stepVesselOnRails(vessel, 10, t, new Set());
    }

    const rAfter = Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z);
    expect(Math.abs(rAfter - r)).toBeLessThan(250);
  });

  it('resolves heliocentric positions cleanly for Moon and planets', () => {
    const moon0 = getBodyHeliocentricState('moon', 0);
    const earth0 = getBodyHeliocentricState('earth', 0);
    const dist = Math.hypot(
      moon0.pos.x - earth0.pos.x,
      moon0.pos.y - earth0.pos.y,
      moon0.pos.z - earth0.pos.z
    );
    expect(dist).toBeGreaterThan(14_000_000);
    expect(dist).toBeLessThan(17_000_000);
  });

  it('propagates outer-planet positions and velocities from their orbital elements', () => {
    for (const bodyId of ['saturn', 'uranus', 'neptune']) {
      const state0 = getBodyHeliocentricState(bodyId, 0);
      const stateLater = getBodyHeliocentricState(bodyId, 60 * 24 * 3600);
      expect(Number.isFinite(stateLater.pos.x)).toBe(true);
      expect(Number.isFinite(stateLater.vel.z)).toBe(true);
      expect(Math.hypot(
        stateLater.pos.x - state0.pos.x,
        stateLater.pos.y - state0.pos.y,
        stateLater.pos.z - state0.pos.z
      )).toBeGreaterThan(0);
    }
  });

  it('provides a target direction for a body outside the current sphere of influence', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const direction = getSasTargetDirection(vessel, 'TARGET', 'neptune', 0);
    expect(direction).not.toBeNull();
    expect(Math.hypot(direction!.x, direction!.y, direction!.z)).toBeCloseTo(1, 5);
  });

  it('keeps AI pointed upward at liftoff and gradually turns toward orbit', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const initialDirection = getSasTargetDirection(vessel, 'ASCENT', 'moon', 0)!;
    expect(initialDirection.y).toBeGreaterThan(0.999);
    expect(isAutoAscentComplete(vessel)).toBe(false);

    vessel.position = {
      x: 0,
      y: BODY_MAP.earth.radius + 25_000,
      z: 0,
    };
    const turnedDirection = getSasTargetDirection(vessel, 'ASCENT', 'moon', 0)!;
    expect(turnedDirection.y).toBeLessThan(0.95);
    expect(turnedDirection.y).toBeGreaterThan(0);
    expect(Math.hypot(
      turnedDirection.x,
      turnedDirection.y,
      turnedDirection.z
    )).toBeCloseTo(1, 5);

    vessel.position.y = BODY_MAP.earth.radius + 35_000;
    const upperAscentDirection = getSasTargetDirection(vessel, 'ASCENT', 'moon', 0)!;
    expect(upperAscentDirection.y).toBeLessThan(0.2);
  });

  it('does not hand off from ascent on an unstable or escape trajectory', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const radius = BODY_MAP.earth.radius + 50_000;
    vessel.position = { x: 0, y: radius, z: 0 };
    vessel.velocity = { x: Math.sqrt(BODY_MAP.earth.mu / radius), y: 0, z: 0 };

    expect(isAutoAscentComplete(vessel)).toBe(true);

    vessel.velocity = {
      x: Math.sqrt(BODY_MAP.earth.mu / radius),
      y: 200,
      z: 0,
    };
    expect(isAutoAscentComplete(vessel)).toBe(false);

    vessel.velocity = { x: 0, y: Math.sqrt(BODY_MAP.earth.mu / radius), z: 0 };
    expect(isAutoAscentComplete(vessel)).toBe(false);

    vessel.velocity = {
      x: 0,
      y: Math.sqrt((2 * BODY_MAP.earth.mu) / radius) * 1.1,
      z: 0,
    };
    expect(isAutoAscentComplete(vessel)).toBe(false);

    vessel.autoLaunchBodyId = 'earth';
    vessel.soiBodyId = 'sun';
    expect(isAutoAscentComplete(vessel)).toBe(true);
  });

  it('brakes excess radial velocity to establish a stable target orbit', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    triggerStage(vessel);
    vessel.landed = false;
    const radius = BODY_MAP.earth.radius + 100_000;
    const circularSpeed = Math.sqrt(BODY_MAP.earth.mu / radius);
    vessel.position = { x: 0, y: radius, z: 0 };
    vessel.velocity = { x: circularSpeed, y: 200, z: 0 };

    const guidance = getAutoAscentGuidance(vessel, 'moon', 0);

    expect(guidance.direction.y).toBeLessThan(0);
    expect(guidance.throttle).toBeGreaterThan(0);
  });

  it('separates spent radial boosters without skipping the liquid core stage', () => {
    const vessel = spawnVesselFromBlueprint(
      PRESET_BLUEPRINTS.find((blueprint) => blueprint.id === 'preset_lunar_lander')!,
      0
    );
    triggerStage(vessel);
    const boosters = vessel.parts.filter((part) => part.partId === 'engine_srb');
    expect(boosters).toHaveLength(2);
    expect(shouldAutoStageSpentBoosters(vessel)).toBe(false);

    boosters.forEach((booster) => {
      booster.fuelRemaining = 0;
    });
    expect(shouldAutoStageSpentBoosters(vessel)).toBe(true);

    triggerStage(vessel);
    expect(vessel.currentStage).toBe(2);
    expect(shouldAutoStageSpentBoosters(vessel)).toBe(false);
  });

  it('allows compact fuel tanks to be placed as radial stage boosters', () => {
    expect(PARTS_MAP.tank_s_short.radialAttachable).toBe(true);
    expect(PARTS_MAP.tank_s_long.radialAttachable).toBe(true);
    expect(PARTS_MAP.tank_s_short.radialMode).toBe('stack_side');
    expect(PARTS_MAP.tank_s_long.radialMode).toBe('stack_side');
  });

  it('solves a quarter-orbit Lambert transfer without turning toward the target position', () => {
    const radius = 7_000_000;
    const mu = 3.986004418e14;
    const circularSpeed = Math.sqrt(mu / radius);
    const quarterPeriod = (Math.PI * 0.5 * radius) / circularSpeed;
    const departureVelocity = solveLambertDepartureVelocity(
      { x: radius, y: 0, z: 0 },
      { x: 0, y: 0, z: radius },
      quarterPeriod,
      mu,
      { x: 0, y: -1, z: 0 }
    );

    expect(departureVelocity).not.toBeNull();
    expect(departureVelocity!.x).toBeCloseTo(0, 3);
    expect(departureVelocity!.y).toBeCloseTo(0, 3);
    expect(departureVelocity!.z).toBeCloseTo(circularSpeed, 3);
  });

  it('uses a planet transfer window longer than the old short-range pursuit horizon', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    triggerStage(vessel);
    const transferDuration = getDestinationTransferDuration(vessel, 'mars');
    const guidance = getDestinationGuidance(vessel, 'mars', 0);

    expect(transferDuration).toBeGreaterThan(120_000);
    expect(vessel.destinationArrivalTime).toBeCloseTo(transferDuration, 5);
    expect(guidance).not.toBeNull();
    expect(Number.isFinite(guidance!.direction.x)).toBe(true);
    expect(Number.isFinite(guidance!.throttle)).toBe(true);
    expect(guidance!.throttle).toBeGreaterThanOrEqual(0);
    expect(guidance!.throttle).toBeLessThanOrEqual(1);
  });

  it('never applies a retrograde Lambert departure burn toward an outbound target', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const radius = BODY_MAP.earth.radius + 50_000;
    vessel.landed = false;
    vessel.position = { x: 0, y: radius, z: 0 };
    vessel.velocity = { x: Math.sqrt(BODY_MAP.earth.mu / radius), y: 0, z: 0 };
    triggerStage(vessel);

    const guidance = getDestinationGuidance(vessel, 'moon', 0);
    expect(guidance).not.toBeNull();
    expect(
      guidance!.throttle === 0 ||
        v3Dot(guidance!.direction, vessel.velocity) > 0
    ).toBe(true);
  });

  it('chooses the lowest-delta-v prograde lunar transfer branch', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const radius = BODY_MAP.earth.radius + 50_000;
    vessel.landed = false;
    vessel.position = { x: 0, y: radius, z: 0 };
    vessel.velocity = { x: Math.sqrt(BODY_MAP.earth.mu / radius), y: 0, z: 0 };
    triggerStage(vessel);

    const guidance = getDestinationGuidance(vessel, 'moon', 0);

    expect(guidance).not.toBeNull();
    expect(v3Dot(guidance!.direction, vessel.velocity)).toBeGreaterThan(0.5);
  });

  it('keeps the planned transfer burn direction stable while the vessel coasts', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    const radius = BODY_MAP.earth.radius + 50_000;
    vessel.landed = false;
    vessel.position = { x: 0, y: radius, z: 0 };
    vessel.velocity = { x: Math.sqrt(BODY_MAP.earth.mu / radius), y: 0, z: 0 };
    triggerStage(vessel);

    const initial = getDestinationGuidance(vessel, 'moon', 0);
    vessel.position = { x: 5_000, y: radius, z: 0 };
    const afterCoast = getDestinationGuidance(vessel, 'moon', 10);

    expect(initial).not.toBeNull();
    expect(afterCoast).not.toBeNull();
    expect(afterCoast!.direction.x).toBeCloseTo(initial!.direction.x, 8);
    expect(afterCoast!.direction.y).toBeCloseTo(initial!.direction.y, 8);
    expect(afterCoast!.direction.z).toBeCloseTo(initial!.direction.z, 8);
  });

  it('guides an active engine toward the destination using its moving orbital state', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    triggerStage(vessel);
    const guidance = getDestinationGuidance(vessel, 'mars', 0);
    expect(guidance).not.toBeNull();
    expect(guidance!.throttle).toBeGreaterThanOrEqual(0);
    expect(guidance!.throttle).toBeLessThanOrEqual(1);
    expect(Math.hypot(
      guidance!.direction.x,
      guidance!.direction.y,
      guidance!.direction.z
    )).toBeCloseTo(1, 5);
    expect(guidance!.distance).toBeGreaterThan(0);
  });

  it('points the active autopilot at its current transfer guidance target', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    triggerStage(vessel);
    vessel.landed = false;
    vessel.autoLanding = true;
    vessel.sasMode = 'TARGET';
    const guidance = getDestinationGuidance(vessel, 'moon', 0);
    expect(guidance).not.toBeNull();

    stepVesselPhysics(
      vessel,
      0.05,
      { pitch: 0, yaw: 0, roll: 0 },
      0.05,
      'moon',
      new Set()
    );

    const nose = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
    expect(
      nose.x * guidance!.direction.x +
      nose.y * guidance!.direction.y +
      nose.z * guidance!.direction.z
    ).toBeGreaterThan(0.999);
  });

  it('uses the destination orbital direction when departing from a radial surface position', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    triggerStage(vessel);
    const guidance = getDestinationGuidance(vessel, 'moon', 0);

    expect(guidance).not.toBeNull();
    expect(Number.isFinite(guidance!.direction.x)).toBe(true);
    expect(Number.isFinite(guidance!.direction.y)).toBe(true);
    expect(Number.isFinite(guidance!.direction.z)).toBe(true);
    expect(Math.hypot(
      guidance!.direction.x,
      guidance!.direction.y,
      guidance!.direction.z
    )).toBeCloseTo(1, 5);
  });

  it('calculates landing throttle from descent speed and destination gravity', () => {
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.soiBodyId = 'moon';
    vessel.landed = false;
    vessel.position = { x: BODY_MAP.moon.radius + 1_000, y: 0, z: 0 };
    vessel.velocity = { x: -100, y: 0, z: 0 };
    vessel.autoLanding = true;
    vessel.throttle = 1;
    triggerStage(vessel);

    stepVesselPhysics(
      vessel,
      0.05,
      { pitch: 0, yaw: 0, roll: 0 },
      0.05,
      'moon',
      new Set()
    );

    expect(vessel.sasMode).toBe('LANDING');
    expect(vessel.gearDeployed).toBe(true);
    expect(vessel.throttle).toBeGreaterThan(0);
    expect(vessel.throttle).toBeLessThan(1);
  });

  it('lands a fueled AI lander safely from a low lunar orbit', () => {
    const blueprint = {
      id: 'ai-lunar-landing-test',
      name: 'AI lunar lander',
      createdAt: 0,
      parts: [
        {
          instanceId: 'pod',
          partId: 'pod_mk1',
          position: [0, 3, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: null,
          attachType: 'root' as const,
          stage: 2,
          skin: 'classic' as const,
        },
        {
          instanceId: 'tank',
          partId: 'tank_s_short',
          position: [0, 1, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'pod',
          attachType: 'bottom' as const,
          stage: 1,
          skin: 'classic' as const,
        },
        {
          instanceId: 'engine',
          partId: 'engine_terrier',
          position: [0, -0.5, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'tank',
          attachType: 'bottom' as const,
          stage: 0,
          skin: 'classic' as const,
        },
        {
          instanceId: 'leg-1',
          partId: 'landing_leg',
          position: [1, 0, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'tank',
          attachType: 'radial' as const,
          stage: 0,
          skin: 'classic' as const,
        },
        {
          instanceId: 'leg-2',
          partId: 'landing_leg',
          position: [-1, 0, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'tank',
          attachType: 'radial' as const,
          stage: 0,
          skin: 'classic' as const,
        },
      ],
    };
    const vessel = spawnVesselFromBlueprint(blueprint);
    const altitude = 100_000;
    const orbitalRadius = BODY_MAP.moon.radius + altitude;
    vessel.soiBodyId = 'moon';
    vessel.landed = false;
    vessel.position = { x: orbitalRadius, y: 0, z: 0 };
    vessel.velocity = {
      x: 0,
      y: 0,
      z: Math.sqrt(BODY_MAP.moon.mu / orbitalRadius),
    };
    vessel.altitudeASL = altitude;
    vessel.altitudeAGL = altitude;
    vessel.autoLanding = true;
    vessel.gearDeployed = true;
    vessel.sasMode = 'LANDING';
    triggerStage(vessel);

    const milestones = new Set<string>();
    let simTime = 0;
    for (let frame = 0; frame < 120_000 && !vessel.landed && !vessel.crashed; frame++) {
      simTime = frame * 0.05;
      stepVesselPhysics(
        vessel,
        0.05,
        { pitch: 0, yaw: 0, roll: 0 },
        simTime,
        'moon',
        milestones
      );
    }

    expect(vessel.landed).toBe(true);
    expect(vessel.crashed).toBe(false);
    expect(vessel.autoLanding).toBe(false);
    const landedDirection = {
      x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
    };
    const landedLocalDirection = rotateY(
      landedDirection,
      -getBodySpinAngle(BODY_MAP.moon, simTime)
    );
    const padRadius =
      BODY_MAP.moon.radius +
      sampleSurfaceElevation(
        BODY_MAP.moon,
        landedLocalDirection.x,
        landedLocalDirection.y,
        landedLocalDirection.z
      ) +
      getVesselBottomClearance(vessel);
    expect(Math.acos(v3Dot(
      landedDirection,
      rotateY(LAUNCHPAD_DIR, getBodySpinAngle(BODY_MAP.moon, simTime))
    )) * BODY_MAP.moon.radius).toBeLessThanOrEqual(LAUNCHPAD_CAPTURE_RADIUS);
    expect(Math.abs(Math.hypot(
      vessel.position.x,
      vessel.position.y,
      vessel.position.z
    ) - padRadius)).toBeLessThan(1e-3);
  }, 30_000);

  it('autonomously flies the lunar preset from Earth to the lunar landing site', () => {
    const targetBodyId = 'moon';
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[1], 0, 'earth');
    vessel.autoLanding = true;
    vessel.autoAscentComplete = false;
    vessel.autoLaunchBodyId = 'earth';
    vessel.gearDeployed = true;
    vessel.throttle = 1;
    triggerStage(vessel);

    const milestones = new Set<string>();
    let simTime = 0;
    let warp = 1;
    const frameDuration = 0.05;
    let lastStage = vessel.currentStage;
    let lastAscentComplete = vessel.autoAscentComplete;
    const flightTrace: string[] = [];

    for (
      let frame = 0;
      frame < 60_000 && (!vessel.landed || vessel.autoLanding) && !vessel.crashed;
      frame++
    ) {
      let destinationDistance = Infinity;
      let destinationAlignment = 1;
      let destinationTimeToSoi = Infinity;
      const body = BODY_MAP[vessel.soiBodyId];

      if (vessel.autoLanding && !vessel.landed) {
        if (targetBodyId === vessel.soiBodyId) {
          vessel.sasMode = 'LANDING';
        } else if (!vessel.autoAscentComplete && !isAutoAscentComplete(vessel)) {
          vessel.sasMode = 'ASCENT';
          vessel.throttle = getAutoAscentGuidance(vessel, targetBodyId, simTime).throttle;
        } else {
          vessel.autoAscentComplete = true;
          vessel.sasMode = 'TARGET';
          const guidance = getDestinationGuidance(vessel, targetBodyId, simTime);
          destinationDistance = guidance?.distance ?? Infinity;
          destinationTimeToSoi = guidance?.timeToSoi ?? Infinity;
          const nose = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
          destinationAlignment = guidance
            ? Math.max(0, v3Dot(nose, guidance.direction))
            : 0;
          vessel.throttle = (guidance?.throttle ?? 0) * destinationAlignment ** 2;
        }

        const usableEngineActive = vessel.parts.some(
          (part) => part.activeEngine && hasEnginePropellant(vessel, part)
        );
        const hasFutureEngine = vessel.parts.some(
          (part) =>
            !part.destroyed &&
            !part.decoupled &&
            !part.activeEngine &&
            part.stage >= vessel.currentStage &&
            PARTS_MAP[part.partId]?.stageAction === 'engine'
        );
        if (
          shouldAutoStageSpentBoosters(vessel) ||
          shouldAutoStageForTransfer(vessel) ||
          (!usableEngineActive && hasFutureEngine)
        ) {
          triggerStage(vessel);
        }
      }

      const anyBurning = vessel.parts.some(
        (part) => part.activeEngine && part.currentThrottle > 0.01
      );
      const inAtmo = body.hasAtmosphere && vessel.altitudeASL < body.atmosphereHeight;
      const target = BODY_MAP[targetBodyId];
      const aiCruising =
        vessel.autoLanding &&
        vessel.autoAscentComplete &&
        targetBodyId !== vessel.soiBodyId &&
        !inAtmo &&
        !anyBurning &&
        vessel.throttle <= 0.01 &&
        destinationAlignment > 0.98 &&
        Number.isFinite(destinationDistance) &&
        destinationDistance > target.soiRadius * 2;

      if (aiCruising && warp === 1) warp = 25_000;
      const maxWarp = inAtmo || anyBurning || (vessel.autoLanding && !aiCruising)
        ? 5
        : aiCruising
          ? Number.isFinite(destinationTimeToSoi)
            ? Math.max(
                1,
                Math.min(
                  25_000,
                  Math.floor((destinationTimeToSoi * 0.05) / frameDuration)
                )
              )
            : 25_000
          : 50_000;
      if (warp > maxWarp) warp = aiCruising ? maxWarp : 1;

      if (warp <= 5) {
        const substeps = Math.max(2, warp * 2);
        const dtStep = (frameDuration * warp) / substeps;
        for (let substep = 0; substep < substeps; substep++) {
          simTime += dtStep;
          stepVesselPhysics(
            vessel,
            dtStep,
            { pitch: 0, yaw: 0, roll: 0 },
            simTime,
            targetBodyId,
            milestones
          );
        }
      } else {
        const warpDt = frameDuration * warp;
        simTime += warpDt;
        stepVesselOnRails(vessel, warpDt, simTime, milestones);
      }
      if (
        vessel.currentStage !== lastStage ||
        vessel.autoAscentComplete !== lastAscentComplete ||
        simTime > 500 && simTime < 520 ||
        vessel.crashed ||
        vessel.soiBodyId === targetBodyId
      ) {
        flightTrace.push(JSON.stringify({
          time: simTime,
          stage: vessel.currentStage,
          ascentComplete: vessel.autoAscentComplete,
          soi: vessel.soiBodyId,
          altitude: Math.round(vessel.altitudeASL),
          speed: Math.round(vessel.surfaceSpeed),
          radialSpeed: Math.round(v3Dot(vessel.velocity, {
            x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
            y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
            z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
          })),
          throttle: Number(vessel.throttle.toFixed(2)),
          arrivalTime: vessel.destinationArrivalTime,
          transferVelocity: vessel.destinationTransferVelocity,
          engines: vessel.parts
            .filter((part) => PARTS_MAP[part.partId]?.stageAction === 'engine')
            .map((part) => [part.partId, part.stage, part.activeEngine, part.currentThrottle,
              Number(part.fuelRemaining.toFixed(2))]),
          fuel: vessel.parts
            .filter((part) => PARTS_MAP[part.partId]?.fuelType === 'liquid')
            .map((part) => [part.partId, Number(part.fuelRemaining.toFixed(2)), part.decoupled]),
        }));
        lastStage = vessel.currentStage;
        lastAscentComplete = vessel.autoAscentComplete;
      }
    }

    expect(vessel.landed, JSON.stringify({
      crashed: vessel.crashed,
      soiBodyId: vessel.soiBodyId,
      altitudeASL: vessel.altitudeASL,
      altitudeAGL: vessel.altitudeAGL,
      speed: vessel.surfaceSpeed,
      verticalSpeed: vessel.verticalSpeed,
      simTime,
      autoLanding: vessel.autoLanding,
      autoAscentComplete: vessel.autoAscentComplete,
      sasMode: vessel.sasMode,
      throttle: vessel.throttle,
      position: vessel.position,
      velocity: vessel.velocity,
      transferTarget: vessel.destinationTransferTargetId,
      arrivalTime: vessel.destinationArrivalTime,
      stage: vessel.currentStage,
      engines: vessel.parts
        .filter((part) => PARTS_MAP[part.partId]?.stageAction === 'engine')
        .map((part) => [part.partId, part.stage, part.activeEngine, part.currentThrottle,
          part.fuelRemaining, hasEnginePropellant(vessel, part)]),
      trace: flightTrace.slice(-12),
    })).toBe(true);
    expect(vessel.crashed).toBe(false);
    expect(vessel.autoLanding).toBe(false);
    expect(vessel.soiBodyId).toBe(targetBodyId);
    const padDirection = rotateY(
      LAUNCHPAD_DIR,
      getBodySpinAngle(BODY_MAP.moon, simTime)
    );
    const landedDirection = {
      x: vessel.position.x / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      y: vessel.position.y / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
      z: vessel.position.z / Math.hypot(vessel.position.x, vessel.position.y, vessel.position.z),
    };
    const landedLocalDirection = rotateY(
      landedDirection,
      -getBodySpinAngle(BODY_MAP.moon, simTime)
    );
    expect(Math.acos(v3Dot(landedDirection, padDirection)) * BODY_MAP.moon.radius)
      .toBeLessThanOrEqual(LAUNCHPAD_CAPTURE_RADIUS);
    const padRadius =
      BODY_MAP.moon.radius +
      sampleSurfaceElevation(
        BODY_MAP.moon,
        landedLocalDirection.x,
        landedLocalDirection.y,
        landedLocalDirection.z
      ) +
      getVesselBottomClearance(vessel);
    expect(Math.abs(Math.hypot(
      vessel.position.x,
      vessel.position.y,
      vessel.position.z
    ) - padRadius)).toBeLessThan(1e-3);
  }, 60_000);

  it('applies thrust in the mounted direction for radial engines', () => {
    const blueprint = {
      id: 'radial-thrust-test',
      name: 'Radial thrust test',
      createdAt: 0,
      parts: [
        {
          instanceId: 'pod',
          partId: 'pod_mk1',
          position: [0, 5, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: null,
          attachType: 'root' as const,
          stage: 1,
          skin: 'classic' as const,
        },
        {
          instanceId: 'tank',
          partId: 'tank_s_short',
          position: [0, 2, 0] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          parentId: 'pod',
          attachType: 'bottom' as const,
          stage: 1,
          skin: 'classic' as const,
        },
        {
          instanceId: 'engine',
          partId: 'engine_hawk',
          position: [0, -1, 0] as [number, number, number],
          rotation: [0, 0, Math.PI / 2] as [number, number, number],
          parentId: 'tank',
          attachType: 'bottom' as const,
          stage: 0,
          skin: 'classic' as const,
        },
      ],
    };
    const vessel = spawnVesselFromBlueprint(blueprint);
    vessel.landed = false;
    vessel.position = { x: 0, y: BODY_MAP.earth.radius + 100_000, z: 0 };
    vessel.velocity = { x: 0, y: 0, z: 0 };
    vessel.throttle = 1;
    triggerStage(vessel);

    stepVesselPhysics(vessel, 0.05, { pitch: 0, yaw: 0, roll: 0 }, 0.05, null, new Set());

    expect(vessel.velocity.x).toBeLessThan(-1);
    expect(vessel.velocity.y).toBeLessThan(0);
    expect(vessel.angularVelocity.z).toBeLessThan(0);
  });

  it('simulates hypersonic reentry heating and ablator protection', () => {
    const earth = BODY_MAP['earth'];
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.landed = false;
    // Place capsule descending fast into upper-mid Earth atmosphere (10 km altitude, 1600 m/s)
    vessel.position = { x: earth.radius + 10_000, y: 0, z: 0 };
    vessel.velocity = { x: -400, y: 0, z: 1550 };
    vessel.throttle = 0;

    const hsBefore = vessel.parts.find((p) => p.partId === 'heat_shield_18')!.ablatorRemaining;
    for (let i = 0; i < 40; i++) {
      stepVesselPhysics(vessel, 0.05, { pitch: 0, yaw: 0, roll: 0 }, i * 0.05, null, new Set());
    }
    const hsAfter = vessel.parts.find((p) => p.partId === 'heat_shield_18')!.ablatorRemaining;

    expect(vessel.heatFlux).toBeGreaterThan(100);
    expect(vessel.maxPartTemp).toBeGreaterThan(320);
    expect(hsAfter).toBeLessThan(hsBefore);
  });

  it('transitions SOI cleanly when entering Moon Sphere of Influence', () => {
    const earth = BODY_MAP['earth'];
    const moon = BODY_MAP['moon'];
    const vessel = spawnVesselFromBlueprint(PRESET_BLUEPRINTS[0], 0);
    vessel.landed = false;
    // Place vessel inside Moon SOI in Earth-relative coordinates
    const moonState = getBodyHeliocentricState('moon', 0);
    const earthState = getBodyHeliocentricState('earth', 0);
    const moonRelEarth = {
      x: moonState.pos.x - earthState.pos.x,
      y: moonState.pos.y - earthState.pos.y,
      z: moonState.pos.z - earthState.pos.z,
    };
    vessel.position = {
      x: moonRelEarth.x + moon.radius + 200_000,
      y: moonRelEarth.y,
      z: moonRelEarth.z,
    };
    vessel.velocity = {
      x: moonState.vel.x - earthState.vel.x,
      y: moonState.vel.y - earthState.vel.y,
      z: moonState.vel.z - earthState.vel.z + 500,
    };
    expect(vessel.soiBodyId).toBe('earth');
    stepVesselOnRails(vessel, 1, 1, new Set());
    expect(vessel.soiBodyId).toBe('moon');
    void earth;
  });
});
