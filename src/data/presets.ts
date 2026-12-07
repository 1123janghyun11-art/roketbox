import { PARTS_MAP } from './partsCatalog';
import { PartSkin } from '../types/parts';
import { PlacedPart, RocketBlueprint } from '../types/rocket';

let idCounter = 1;
const uid = (prefix: string) => `${prefix}_${idCounter++}`;

interface StackHelper {
  parts: PlacedPart[];
  addTop: (
    parentId: string,
    partId: string,
    stage: number,
    skin?: PartSkin
  ) => PlacedPart;
  addBottom: (
    parentId: string,
    partId: string,
    stage: number,
    skin?: PartSkin
  ) => PlacedPart;
  addRadial: (
    parentId: string,
    partId: string,
    symmetry: number,
    yOffset: number,
    stage: number,
    skin?: PartSkin,
    angleOffset?: number
  ) => PlacedPart[];
}

function createBuilder(
  rootPartId: string,
  rootY: number,
  rootStage: number,
  rootSkin?: PartSkin
): { root: PlacedPart; b: StackHelper } {
  const def = PARTS_MAP[rootPartId];
  const root: PlacedPart = {
    instanceId: uid('part'),
    partId: rootPartId,
    position: [0, rootY, 0],
    rotation: [0, 0, 0],
    parentId: null,
    attachType: 'root',
    stage: rootStage,
    skin: rootSkin ?? def.defaultSkin,
  };
  const parts: PlacedPart[] = [root];
  const byId = new Map<string, PlacedPart>([[root.instanceId, root]]);

  const addTop = (
    parentId: string,
    partId: string,
    stage: number,
    skin?: PartSkin
  ): PlacedPart => {
    const parent = byId.get(parentId)!;
    const pDef = PARTS_MAP[parent.partId];
    const cDef = PARTS_MAP[partId];
    const topOff = pDef.topNodeY ?? pDef.height * 0.5;
    const botOff = cDef.bottomNodeY ?? -cDef.height * 0.5;
    const y = parent.position[1] + topOff - botOff;
    const placed: PlacedPart = {
      instanceId: uid('part'),
      partId,
      position: [parent.position[0], y, parent.position[2]],
      rotation: [0, 0, 0],
      parentId,
      attachType: 'top',
      stage,
      skin: skin ?? cDef.defaultSkin,
    };
    parts.push(placed);
    byId.set(placed.instanceId, placed);
    return placed;
  };

  const addBottom = (
    parentId: string,
    partId: string,
    stage: number,
    skin?: PartSkin
  ): PlacedPart => {
    const parent = byId.get(parentId)!;
    const pDef = PARTS_MAP[parent.partId];
    const cDef = PARTS_MAP[partId];
    const botOff = pDef.bottomNodeY ?? -pDef.height * 0.5;
    const topOff = cDef.topNodeY ?? cDef.height * 0.5;
    const y = parent.position[1] + botOff - topOff;
    const placed: PlacedPart = {
      instanceId: uid('part'),
      partId,
      position: [parent.position[0], y, parent.position[2]],
      rotation: [0, 0, 0],
      parentId,
      attachType: 'bottom',
      stage,
      skin: skin ?? cDef.defaultSkin,
    };
    parts.push(placed);
    byId.set(placed.instanceId, placed);
    return placed;
  };

  const addRadial = (
    parentId: string,
    partId: string,
    symmetry: number,
    yOffset: number,
    stage: number,
    skin?: PartSkin,
    angleOffset = 0
  ): PlacedPart[] => {
    const parent = byId.get(parentId)!;
    const pDef = PARTS_MAP[parent.partId];
    const cDef = PARTS_MAP[partId];
    const symId = symmetry > 1 ? uid('sym') : undefined;
    const created: PlacedPart[] = [];

    const parentRadius = pDef.width * 0.5;
    const childRadius =
      cDef.radialMode === 'surface_gadget'
        ? cDef.width * 0.35
        : cDef.width * 0.5;
    const radialDist = parentRadius + childRadius;

    for (let i = 0; i < symmetry; i++) {
      const theta = angleOffset + (i / symmetry) * Math.PI * 2;
      const x = parent.position[0] + Math.cos(theta) * radialDist;
      const z = parent.position[2] + Math.sin(theta) * radialDist;
      const y = parent.position[1] + yOffset;
      // Rotate gadget to face outward along +X rotated by -theta around Y
      const rotY = -theta;
      const placed: PlacedPart = {
        instanceId: uid('part'),
        partId,
        position: [x, y, z],
        rotation: [0, rotY, 0],
        parentId,
        attachType: 'radial',
        symmetryGroupId: symId,
        stage,
        skin: skin ?? cDef.defaultSkin,
      };
      parts.push(placed);
      byId.set(placed.instanceId, placed);
      created.push(placed);
    }
    return created;
  };

  return { root, b: { parts, addTop, addBottom, addRadial } };
}

function buildExplorer1(): RocketBlueprint {
  const { root: pod, b } = createBuilder('pod_mk1', 18, 2, 'classic');
  b.addTop(pod.instanceId, 'parachute_mk1', 3);
  const hs = b.addBottom(pod.instanceId, 'heat_shield_18', 2);
  const decTop = b.addBottom(hs.instanceId, 'decoupler_125', 2);
  const t2 = b.addBottom(decTop.instanceId, 'tank_s_long', 1, 'classic');
  b.addRadial(t2.instanceId, 'solar_panel', 2, 0.4, 1);
  b.addRadial(t2.instanceId, 'rcs_block', 4, 1.3, 1, undefined, Math.PI / 4);
  const e2 = b.addBottom(t2.instanceId, 'engine_valiant', 1);
  const dec1 = b.addBottom(e2.instanceId, 'decoupler_125', 1);
  const adp = b.addBottom(dec1.instanceId, 'tank_adapter_25_125', 0, 'saturn');
  const t1 = b.addBottom(adp.instanceId, 'tank_m_long', 0, 'saturn');
  b.addBottom(t1.instanceId, 'engine_hawk', 0);

  return {
    id: 'preset_explorer_1',
    name: 'SFS Explorer I',
    nameKo: 'SFS 익스플로러 1호 (2단 궤도 로켓)',
    description: 'Reliable 2-stage orbital rocket with recovery capsule, solar arrays, and RCS.',
    descriptionKo: '지구 저궤도 진입과 대기권 재진입 회수가 가능한 표준 2단 로켓입니다.',
    parts: b.parts,
    createdAt: 1,
  };
}

function buildLunarLander(): RocketBlueprint {
  // Stage 0: Core Hawk + 2x Hammer SRBs
  // Stage 1: Radial Separators jettison SRBs
  // Stage 2: Stack Decoupler + Valiant orbital transfer stage
  // Stage 3: Lander Decoupler + Kolibri Vacuum Lander with 4x Landing Legs
  // Stage 4: Capsule Decoupler + Heat Shield + Mk16 Parachute
  const { root: pod, b } = createBuilder('pod_mk1', 22, 4, 'classic');
  b.addTop(pod.instanceId, 'parachute_mk1', 5);
  b.addRadial(pod.instanceId, 'rcs_block', 4, -0.35, 4);
  const hs = b.addBottom(pod.instanceId, 'heat_shield_18', 4);
  const decCap = b.addBottom(hs.instanceId, 'decoupler_125', 4);

  // Lunar Lander Stage (Stage 3)
  const landerTank = b.addBottom(decCap.instanceId, 'tank_s_short', 3, 'gold');
  b.addRadial(landerTank.instanceId, 'landing_leg', 4, -0.55, 3, undefined, Math.PI / 4);
  b.addRadial(landerTank.instanceId, 'solar_panel', 2, 0.25, 3);
  const landerEng = b.addBottom(landerTank.instanceId, 'engine_terrier', 3);

  // Transfer Stage (Stage 2)
  const decLand = b.addBottom(landerEng.instanceId, 'decoupler_125', 3);
  const tTransfer = b.addBottom(decLand.instanceId, 'tank_s_long', 2, 'classic');
  const eTransfer = b.addBottom(tTransfer.instanceId, 'engine_valiant', 2);

  // Core Booster Stage (Stage 0)
  const decCore = b.addBottom(eTransfer.instanceId, 'decoupler_125', 2);
  const adp = b.addBottom(decCore.instanceId, 'tank_adapter_25_125', 0, 'classic');
  const tCore = b.addBottom(adp.instanceId, 'tank_m_long', 0, 'saturn');
  b.addBottom(tCore.instanceId, 'engine_hawk', 0);

  // Side SRBs via Radial Separators (Stage 1 jettison, Stage 0 ignition)
  const seps = b.addRadial(tCore.instanceId, 'radial_separator', 2, -0.8, 1);
  for (const sep of seps) {
    // Attach SRB outward from separator
    const sepDef = PARTS_MAP['radial_separator'];
    const srbDef = PARTS_MAP['engine_srb'];
    const dirX = sep.position[0] >= 0 ? 1 : -1;
    const srb: PlacedPart = {
      instanceId: uid('part'),
      partId: 'engine_srb',
      position: [
        sep.position[0] + dirX * (sepDef.width * 0.5 + srbDef.width * 0.5),
        sep.position[1] + 0.1,
        sep.position[2],
      ],
      rotation: [0, sep.rotation[1], 0],
      parentId: sep.instanceId,
      attachType: 'radial',
      symmetryGroupId: sep.symmetryGroupId,
      stage: 0,
      skin: 'classic',
    };
    b.parts.push(srb);
  }

  return {
    id: 'preset_lunar_lander',
    name: 'Artemis Lunar Mission',
    nameKo: '아르테미스 달 착륙선',
    description: '3-stage lunar rocket with twin solid boosters, transfer stage, and 4-legged lander.',
    descriptionKo: '보조 고체 부스터와 전이 스테이지, 4족 달 착륙선을 탑재한 달 탐사 로켓입니다.',
    parts: b.parts,
    createdAt: 2,
  };
}

function buildMarsHeavy(): RocketBlueprint {
  // 3-core 2.5m Falcon-Heavy style + 2.5m Heavy Capsule + Interplanetary stage
  const { root: pod, b } = createBuilder('pod_mk2', 24, 3, 'stainless');
  b.addTop(pod.instanceId, 'docking_port', 4);
  b.addTop(
    b.parts[b.parts.length - 1].instanceId,
    'parachute_mk1',
    4
  );
  b.addRadial(pod.instanceId, 'rcs_block', 4, -0.3, 3);

  const decPod = b.addBottom(pod.instanceId, 'decoupler_250', 3);
  const tUpper = b.addBottom(decPod.instanceId, 'tank_m_short', 2, 'stainless');
  b.addRadial(tUpper.instanceId, 'solar_panel', 2, 0.5, 2);
  b.addRadial(tUpper.instanceId, 'landing_leg', 4, -1.2, 2, undefined, Math.PI / 4);
  const eUpper = b.addBottom(tUpper.instanceId, 'engine_valiant', 2);

  const decCore = b.addBottom(eUpper.instanceId, 'decoupler_250', 2);
  const tCore1 = b.addBottom(decCore.instanceId, 'tank_m_long', 0, 'cryo');
  const tCore2 = b.addBottom(tCore1.instanceId, 'tank_m_short', 0, 'cryo');
  b.addBottom(tCore2.instanceId, 'engine_hawk', 0);

  // Two 2.5m Side Cores via radial separators
  const seps = b.addRadial(tCore1.instanceId, 'radial_separator', 2, -1.5, 1);
  for (const sep of seps) {
    const dirX = sep.position[0] >= 0 ? 1 : -1;
    const sideOffset =
      PARTS_MAP['radial_separator'].width * 0.5 +
      PARTS_MAP['tank_m_long'].width * 0.5;
    const sideTank: PlacedPart = {
      instanceId: uid('part'),
      partId: 'tank_m_long',
      position: [sep.position[0] + dirX * sideOffset, sep.position[1], sep.position[2]],
      rotation: [0, 0, 0],
      parentId: sep.instanceId,
      attachType: 'radial',
      symmetryGroupId: sep.symmetryGroupId,
      stage: 0,
      skin: 'classic',
    };
    b.parts.push(sideTank);

    // Nose cone on top of side tank
    const sideCone: PlacedPart = {
      instanceId: uid('part'),
      partId: 'cone_med',
      position: [
        sideTank.position[0],
        sideTank.position[1] + PARTS_MAP['tank_m_long'].height * 0.5 + PARTS_MAP['cone_med'].height * 0.5,
        sideTank.position[2],
      ],
      rotation: [0, 0, 0],
      parentId: sideTank.instanceId,
      attachType: 'top',
      stage: 0,
      skin: 'classic',
    };
    b.parts.push(sideCone);

    // Hawk engine on bottom of side tank
    const sideEng: PlacedPart = {
      instanceId: uid('part'),
      partId: 'engine_hawk',
      position: [
        sideTank.position[0],
        sideTank.position[1] - PARTS_MAP['tank_m_long'].height * 0.5 - PARTS_MAP['engine_hawk'].height * 0.5,
        sideTank.position[2],
      ],
      rotation: [0, 0, 0],
      parentId: sideTank.instanceId,
      attachType: 'bottom',
      stage: 0,
      skin: 'classic',
    };
    b.parts.push(sideEng);
  }

  return {
    id: 'preset_mars_heavy',
    name: 'Mars Heavy Trio',
    nameKo: '화성 헤비 트리오 (3코어 대형 로켓)',
    description: 'Triple-core 2.5m super-heavy booster capable of Mars & Jupiter transfers.',
    descriptionKo: '3개의 2.5m 호크 부스터 코어를 장착한 화성·목성 탐사용 초대형 발사체입니다.',
    parts: b.parts,
    createdAt: 3,
  };
}

function buildDeepSpaceProbe(): RocketBlueprint {
  const { root: probe, b } = createBuilder('probe_octo', 23, 2);
  b.addTop(probe.instanceId, 'docking_port', 2);
  b.addRadial(probe.instanceId, 'solar_panel', 4, 0, 2);
  const ionEng = b.addBottom(probe.instanceId, 'engine_ion', 2);

  const decIon = b.addBottom(ionEng.instanceId, 'decoupler_125', 2);
  const s2Top = b.addBottom(decIon.instanceId, 'tank_s_short', 1, 'gold');
  const s2Tank = b.addBottom(s2Top.instanceId, 'tank_s_long', 1, 'carbon');
  const s2Eng = b.addBottom(s2Tank.instanceId, 'engine_valiant', 1);

  const decMain = b.addBottom(s2Eng.instanceId, 'decoupler_125', 1);
  const adp1 = b.addBottom(decMain.instanceId, 'tank_adapter_25_125', 0, 'carbon');
  const adp2 = b.addBottom(adp1.instanceId, 'tank_adapter_375_25', 0, 'cryo');
  const titanTank = b.addBottom(adp2.instanceId, 'tank_l_heavy', 0, 'cryo');
  b.addBottom(titanTank.instanceId, 'engine_titan', 0);

  return {
    id: 'preset_deep_space',
    name: 'Jovian Ion Titan',
    nameKo: '목성 이온 타이탄 발사체',
    description: '3.75m Titan heavy lift stage carrying a high-Isp Xenon Ion interplanetary probe.',
    descriptionKo: '3.75m 타이탄 초대형 부스터와 고효율 제논 이온 심우주 탐사선의 조합입니다.',
    parts: b.parts,
    createdAt: 4,
  };
}

function buildAbyssTenStage(): RocketBlueprint {
  const { root: pod, b } = createBuilder('pod_mk2', 78, 9, 'stainless');
  const dockingPort = b.addTop(pod.instanceId, 'docking_port', 9, 'gold');
  b.addTop(dockingPort.instanceId, 'parachute_mk1', 9, 'classic');
  b.addRadial(pod.instanceId, 'rcs_block', 4, -0.3, 9);

  const heatShield = b.addBottom(pod.instanceId, 'heat_shield_18', 9);
  let landerTank = b.addBottom(heatShield.instanceId, 'tank_m_short', 9, 'gold');
  b.addRadial(landerTank.instanceId, 'landing_leg', 4, -1.2, 9, undefined, Math.PI / 4);
  b.addRadial(landerTank.instanceId, 'solar_panel', 4, 0.6, 9);
  landerTank = b.addBottom(landerTank.instanceId, 'tank_adapter_25_125', 9, 'gold');
  let engine = b.addBottom(landerTank.instanceId, 'engine_terrier', 9);
  b.addRadial(landerTank.instanceId, 'engine_terrier', 4, -2.0, 9);
  let separator = b.addBottom(engine.instanceId, 'decoupler_250', 9);

  for (let stage = 8; stage >= 1; stage--) {
    const tankId = stage >= 5 ? 'tank_m_short' : 'tank_m_long';
    const tank = b.addBottom(separator.instanceId, tankId, stage, stage % 2 ? 'cryo' : 'stainless');
    const stageEngine = b.addBottom(tank.instanceId, 'engine_hawk', stage);
    b.addRadial(tank.instanceId, 'engine_hawk', stage >= 5 ? 2 : 3, -1.4, stage);
    separator = b.addBottom(stageEngine.instanceId, 'decoupler_250', stage);
  }

  const coreTank = b.addBottom(separator.instanceId, 'tank_l_heavy', 0, 'cryo');
  b.addBottom(coreTank.instanceId, 'engine_titan', 0);
  b.addRadial(coreTank.instanceId, 'engine_hawk', 4, -2.2, 0);

  return {
    id: 'preset_abyss_ten_stage',
    name: 'ABYSS X — Ten-Stage Returner',
    nameKo: 'ABYSS X — 10단 귀환형 초대형 로켓',
    description: 'An enormous ten-stage super-heavy launch vehicle with a recoverable, powered lander and a clustered Titan core.',
    descriptionKo: '타이탄 코어와 다중 클러스터 부스터, 동력 착륙선·귀환 캡슐을 갖춘 10단 초대형 로켓입니다.',
    parts: b.parts,
    createdAt: 31,
  };
}

const CORE_PRESETS: RocketBlueprint[] = [
  buildExplorer1(),
  buildLunarLander(),
  buildMarsHeavy(),
  buildDeepSpaceProbe(),
  buildAbyssTenStage(),
];

const PRESET_VARIANTS: Array<{
  name: string;
  nameKo: string;
  base: number;
  skin: PartSkin;
  accent: PartSkin;
}> = [
  { name: 'Orbital Scout', nameKo: '궤도 정찰기', base: 0, skin: 'stainless', accent: 'carbon' },
  { name: 'Relay Runner', nameKo: '통신 중계선', base: 0, skin: 'gold', accent: 'classic' },
  { name: 'Cargo Courier', nameKo: '화물 운송선', base: 0, skin: 'cryo', accent: 'saturn' },
  { name: 'Recovery One', nameKo: '회수선 1호', base: 0, skin: 'carbon', accent: 'gold' },
  { name: 'Aurora Surveyor', nameKo: '오로라 탐사선', base: 0, skin: 'saturn', accent: 'stainless' },
  { name: 'Frontier Lander', nameKo: '프런티어 착륙선', base: 1, skin: 'stainless', accent: 'gold' },
  { name: 'Selene Pathfinder', nameKo: '셀레네 길잡이', base: 1, skin: 'carbon', accent: 'cryo' },
  { name: 'Lunar Cargo One', nameKo: '달 화물선 1호', base: 1, skin: 'cryo', accent: 'saturn' },
  { name: 'Pioneer Lander', nameKo: '파이오니어 착륙선', base: 1, skin: 'saturn', accent: 'classic' },
  { name: 'Artemis Survey', nameKo: '아르테미스 측량선', base: 1, skin: 'gold', accent: 'stainless' },
  { name: 'Red Planet Express', nameKo: '붉은 행성 특급', base: 2, skin: 'stainless', accent: 'gold' },
  { name: 'Ares Cargo Hauler', nameKo: '아레스 화물선', base: 2, skin: 'cryo', accent: 'carbon' },
  { name: 'Valles Explorer', nameKo: '마리너 계곡 탐사선', base: 2, skin: 'carbon', accent: 'saturn' },
  { name: 'Olympus Climber', nameKo: '올림푸스 등반선', base: 2, skin: 'gold', accent: 'classic' },
  { name: 'Dustland Pioneer', nameKo: '먼지 평원 개척선', base: 2, skin: 'saturn', accent: 'cryo' },
  { name: 'Phobos Surveyor', nameKo: '포보스 탐사선', base: 2, skin: 'classic', accent: 'stainless' },
  { name: 'Europa Clipper', nameKo: '유로파 탐사선', base: 3, skin: 'stainless', accent: 'cryo' },
  { name: 'Ganymede Voyager', nameKo: '가니메데 보이저', base: 3, skin: 'gold', accent: 'carbon' },
  { name: 'Callisto Pathfinder', nameKo: '칼리스토 길잡이', base: 3, skin: 'carbon', accent: 'classic' },
  { name: 'Io Observer', nameKo: '이오 관측선', base: 3, skin: 'saturn', accent: 'gold' },
  { name: 'Titan Deep Scout', nameKo: '타이탄 심우주 정찰선', base: 3, skin: 'cryo', accent: 'stainless' },
  { name: 'Outer Worlds Probe', nameKo: '외행성 탐사선', base: 3, skin: 'classic', accent: 'carbon' },
  { name: 'Skyline Orbiter', nameKo: '스카이라인 궤도선', base: 0, skin: 'cryo', accent: 'gold' },
  { name: 'Kepler Transport', nameKo: '케플러 수송선', base: 0, skin: 'saturn', accent: 'carbon' },
  { name: 'Luna Returner', nameKo: '루나 귀환선', base: 1, skin: 'classic', accent: 'stainless' },
  { name: 'Mars Pathfinder XL', nameKo: '마스 패스파인더 XL', base: 2, skin: 'cryo', accent: 'gold' },
];

function createPresetVariant(
  variant: (typeof PRESET_VARIANTS)[number],
  index: number
): RocketBlueprint {
  const source = CORE_PRESETS[variant.base];
  const instanceIds = new Map(
    source.parts.map((part) => [
      part.instanceId,
      `${part.instanceId}_variant_${index + 1}`,
    ])
  );
  const layoutOrdinal = PRESET_VARIANTS.slice(0, index)
    .filter((entry) => entry.base === variant.base)
    .length;
  const parts = source.parts.map((part, partIndex) => {
    const instanceId = instanceIds.get(part.instanceId);
    if (!instanceId) throw new Error(`Preset ${source.id} has an unmapped part ID.`);
    let parentId: string | null = null;
    if (part.parentId) {
      const mappedParentId = instanceIds.get(part.parentId);
      if (!mappedParentId) {
        throw new Error(`Preset ${source.id} has an unmapped parent ID.`);
      }
      parentId = mappedParentId;
    }

    return {
      ...part,
      instanceId,
      parentId,
      symmetryGroupId: part.symmetryGroupId
        ? `${part.symmetryGroupId}_variant_${index + 1}`
        : undefined,
      skin: partIndex % 3 === 0 ? variant.accent : variant.skin,
    };
  });
  const root = parts.find((part) => part.parentId === null);
  if (!root) throw new Error(`Preset ${source.id} is missing its root part.`);

  const addRadialSet = (partId: string, count: number, yOffset: number) => {
    if (count === 0) return;
    const parentDefinition = PARTS_MAP[root.partId];
    const partDefinition = PARTS_MAP[partId];
    const parentRadius = parentDefinition.width * 0.5;
    const childRadius =
      partDefinition.radialMode === 'surface_gadget'
        ? partDefinition.width * 0.35
        : partDefinition.width * 0.5;
    const symmetryGroupId = `${root.instanceId}_${partId}`;

    for (let partIndex = 0; partIndex < count; partIndex++) {
      const theta = (partIndex / count) * Math.PI * 2;
      parts.push({
        instanceId: `${root.instanceId}_${partId}_${index + 1}_${partIndex}`,
        partId,
        position: [
          root.position[0] + Math.cos(theta) * (parentRadius + childRadius),
          root.position[1] + yOffset,
          root.position[2] + Math.sin(theta) * (parentRadius + childRadius),
        ],
        rotation: [0, -theta, 0],
        parentId: root.instanceId,
        attachType: 'radial',
        symmetryGroupId,
        stage: root.stage,
        skin: variant.accent,
      });
    }
  };
  const solarPanelCount = 2 + 2 * (layoutOrdinal % 4);
  addRadialSet('solar_panel', solarPanelCount, -0.25);
  const rcsBlockCount = 2 * Math.floor(layoutOrdinal / 4);
  addRadialSet('rcs_block', rcsBlockCount, 0.2);

  return {
    ...structuredClone(source),
    id: `preset_variant_${index + 1}`,
    name: variant.name,
    nameKo: variant.nameKo,
    description: `Editable ${source.name} configuration with a ${variant.skin} finish.`,
    descriptionKo: `${source.nameKo ?? source.name} 설계를 바탕으로 한 편집 가능한 ${variant.skin} 마감 구성입니다.`,
    createdAt: 5 + index,
    parts,
  };
}

export const PRESET_BLUEPRINTS: RocketBlueprint[] = [
  ...CORE_PRESETS.slice(0, 4),
  ...PRESET_VARIANTS.map(createPresetVariant),
  CORE_PRESETS[4],
];
