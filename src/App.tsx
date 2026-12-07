import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlightHUD } from './components/FlightHUD';
import { HelpModal } from './components/HelpModal';
import { MapOverlay } from './components/MapOverlay';
import { StartScreen } from './components/StartScreen';
import { VabUI } from './components/VabUI';
import { PARTS_MAP } from './data/partsCatalog';
import { PRESET_BLUEPRINTS } from './data/presets';
import { BODY_MAP } from './data/solarSystem';
import { spaceAudio } from './engine/audio';
import { computeRocketStats, rotateVecByQuat, v3Dot } from './engine/math3d';
import { CameraPreset, GameMode, SceneController } from './engine/SceneController';
import {
  ControlInput,
  getAutoAscentGuidance,
  getDestinationGuidance,
  hasEnginePropellant,
  isAutoAscentComplete,
  isLandedAtDestination,
  isLandingApproach,
  shouldAutoStageSpentBoosters,
  shouldAutoStageForTransfer,
  spawnVesselFromBlueprint,
  stepVesselOnRails,
  stepVesselPhysics,
  triggerStage,
} from './engine/simulation';
import { Lang } from './i18n/strings';
import {
  CommunityBlueprintStatus,
  isCommunityLibraryConfigured,
  listCommunityBlueprints,
  publishCommunityBlueprint,
} from './lib/communityBlueprints';
import { PartSkin } from './types/parts';
import {
  EncounterPrediction,
  MilestoneEvent,
  OrbitalElements,
  SasMode,
  VesselState,
} from './types/physics';
import { PlacedPart, RocketBlueprint } from './types/rocket';

const STORAGE_KEY = 'roketbox_saved_blueprints_v1';

interface FlightSnapshot {
  simTime: number;
  activeVesselId: string;
  vessels: VesselState[];
  milestoneIds: string[];
}

function loadSavedBlueprints(): RocketBlueprint[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SceneController | null>(null);

  const [lang, setLang] = useState<Lang>('ko');
  const [mode, setMode] = useState<GameMode>('vab');
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [showHelp, setShowHelp] = useState(false);
  const [muted, setMuted] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);

  // VAB Blueprint + History
  const [blueprint, setBlueprint] = useState<RocketBlueprint>(() => ({
    id: `custom_${Date.now()}`,
    name: '새 로켓',
    nameKo: '새 로켓',
    description: '빈 발사대에서 직접 조립한 로켓',
    descriptionKo: '빈 발사대에서 직접 조립한 로켓',
    parts: [],
    createdAt: Date.now(),
  }));
  const [undoStack, setUndoStack] = useState<RocketBlueprint[]>([]);
  const [redoStack, setRedoStack] = useState<RocketBlueprint[]>([]);
  const [savedBlueprints, setSavedBlueprints] = useState<RocketBlueprint[]>(() =>
    loadSavedBlueprints()
  );
  const [communityBlueprints, setCommunityBlueprints] = useState<RocketBlueprint[]>([]);
  const [communityStatus, setCommunityStatus] =
    useState<CommunityBlueprintStatus>('idle');
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    'idle' | 'saving' | 'saved' | 'local-only' | 'error'
  >('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedCatalogPartId, setSelectedCatalogPartId] = useState<string | null>(
    null
  );
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [symmetry, setSymmetry] = useState(1);
  const [activeSkin, setActiveSkin] = useState<PartSkin>('classic');
  const [showMarkers, setShowMarkers] = useState(true);

  // Flight Simulation Refs (high-frequency) & HUD Snapshot
  const activeVesselRef = useRef<VesselState | null>(null);
  const allVesselsRef = useRef<VesselState[]>([]);
  const simTimeRef = useRef(0);
  const timeWarpRef = useRef(1);
  const rewindHistoryRef = useRef<FlightSnapshot[]>([]);
  const lastRewindSnapshotTimeRef = useRef(-Infinity);
  const targetBodyIdRef = useRef<string | null>('moon');
  const milestonesReachedRef = useRef<Set<string>>(new Set());
  const keysRef = useRef<Set<string>>(new Set());
  const mobileInputRef = useRef<ControlInput>({ pitch: 0, yaw: 0, roll: 0 });
  const modeRef = useRef<GameMode>('vab');

  const [timeWarp, setTimeWarp] = useState(1);
  const [canRewind, setCanRewind] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('free');
  const [mapFocusBodyId, setMapFocusBodyId] = useState('earth');
  const [launchBodyId, setLaunchBodyId] = useState('earth');
  const [targetBodyId, setTargetBodyId] = useState<string | null>('moon');
  const [milestones, setMilestones] = useState<MilestoneEvent[]>([]);
  const [hudSnapshot, setHudSnapshot] = useState<{
    vessel: VesselState | null;
    elements: OrbitalElements | null;
    encounter: EncounterPrediction | null;
    simTime: number;
    maxAllowedWarp: number;
  }>({
    vessel: null,
    elements: null,
    encounter: null,
    simTime: 0,
    maxAllowedWarp: 5,
  });

  const stats = useMemo(() => computeRocketStats(blueprint.parts), [blueprint.parts]);

  const commitBlueprint = useCallback((next: RocketBlueprint) => {
    setBlueprint((prev) => {
      setUndoStack((u) => [...u.slice(-24), structuredClone(prev)]);
      setRedoStack([]);
      return next;
    });
  }, []);

  const handleVabPlacePart = useCallback(
    (placed: PlacedPart[]) => {
      spaceAudio.playClick();
      setBlueprint((prev) => {
        setUndoStack((u) => [...u.slice(-24), structuredClone(prev)]);
        setRedoStack([]);
        return {
          ...prev,
          parts: [...prev.parts, ...placed],
        };
      });
      setSelectedInstanceId(placed[0]?.instanceId ?? null);
    },
    []
  );

  useEffect(() => {
    const metadata =
      lang === 'ko'
        ? {
            title: 'roket box — 3D 로켓 제작·우주 비행 시뮬레이터',
            description:
              '빈 발사대에서 로켓을 직접 설계하고 3D로 발사해 보세요. 엔진과 연료에 따른 비행 물리, 태양계 탐사, AI 목적지 비행·착륙을 즐기는 무료 웹 시뮬레이터입니다.',
            locale: 'ko_KR',
          }
        : {
            title: 'roket box — 3D Rocket Builder & Space Flight Simulator',
            description:
              'Design a rocket from an empty launch pad and fly it in 3D. Explore the solar system with engine, fuel, and aerodynamics-based flight physics and AI-guided destination landings.',
            locale: 'en_US',
          };

    document.documentElement.lang = lang;
    document.title = metadata.title;
    document
      .querySelector<HTMLMetaElement>('meta[name="description"]')
      ?.setAttribute('content', metadata.description);
    document
      .querySelector<HTMLMetaElement>('meta[property="og:title"]')
      ?.setAttribute('content', metadata.title);
    document
      .querySelector<HTMLMetaElement>('meta[property="og:description"]')
      ?.setAttribute('content', metadata.description);
    document
      .querySelector<HTMLMetaElement>('meta[property="og:locale"]')
      ?.setAttribute('content', metadata.locale);
    document
      .querySelector<HTMLMetaElement>('meta[property="og:locale:alternate"]')
      ?.setAttribute('content', lang === 'ko' ? 'en_US' : 'ko_KR');
    document
      .querySelector<HTMLMetaElement>('meta[name="twitter:title"]')
      ?.setAttribute('content', metadata.title);
    document
      .querySelector<HTMLMetaElement>('meta[name="twitter:description"]')
      ?.setAttribute('content', metadata.description);
  }, [lang]);

  // Initialize Three.js SceneController
  useEffect(() => {
    if (!containerRef.current) return;
    setSceneReady(false);
    const ctrl = new SceneController(containerRef.current, {
      onVabSelectPart: (id) => setSelectedInstanceId(id),
      onVabPlacePart: handleVabPlacePart,
      onFirstRender: () => setSceneReady(true),
      onRequestMap: () => {
        const focusBodyId =
          targetBodyIdRef.current ?? activeVesselRef.current?.soiBodyId ?? 'earth';
        setMapFocusBodyId(focusBodyId);
        ctrl.setMapFocus(focusBodyId);
        setMode('map');
      },
      onRequestFlight: () => setMode('flight'),
    });
    sceneRef.current = ctrl;

    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const loop = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const curMode = modeRef.current;
      const vessel = activeVesselRef.current;

      if ((curMode === 'flight' || curMode === 'map') && vessel) {
        const body = BODY_MAP[vessel.soiBodyId];
        const selectedTarget = targetBodyIdRef.current;
        let destinationDistance = Infinity;
        let destinationAlignment = 1;
        let destinationTimeToSoi = Infinity;
        if (vessel.autoLanding && selectedTarget && !vessel.landed && !vessel.crashed) {
          vessel.gearDeployed = true;
          if (selectedTarget === vessel.soiBodyId) {
            vessel.sasMode = 'LANDING';
          } else {
            if (
              vessel.landed ||
              (!vessel.autoAscentComplete && !isAutoAscentComplete(vessel))
            ) {
              vessel.sasMode = 'ASCENT';
              vessel.throttle = getAutoAscentGuidance(
                vessel,
                selectedTarget,
                simTimeRef.current
              ).throttle;
            } else {
              vessel.autoAscentComplete = true;
              vessel.sasMode = 'TARGET';
              const guidance = getDestinationGuidance(
                vessel,
                selectedTarget,
                simTimeRef.current
              );
              destinationDistance = guidance?.distance ?? Infinity;
              destinationTimeToSoi = guidance?.timeToSoi ?? Infinity;
              const nose = rotateVecByQuat(
                { x: 0, y: 1, z: 0 },
                vessel.quaternion
              );
              const alignment = guidance
                ? Math.max(0, v3Dot(nose, guidance.direction))
                : 0;
              destinationAlignment = alignment;
              vessel.throttle = (guidance?.throttle ?? 0) * alignment ** 2;
            }
          }

          const usableEngineActive = vessel.parts.some((part) => {
            return part.activeEngine && hasEnginePropellant(vessel, part);
          });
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
            const stagedDebris = triggerStage(vessel);
            if (stagedDebris.length > 0) {
              allVesselsRef.current = [...allVesselsRef.current, ...stagedDebris];
            }
          }
        }
        if (
          vessel.autoLanding &&
          targetBodyIdRef.current === vessel.soiBodyId &&
          isLandingApproach(vessel, body) &&
          !vessel.crashed &&
          !vessel.parts.some((p) => p.activeEngine && !p.destroyed && !p.decoupled)
        ) {
          const stagedDebris = triggerStage(vessel);
          if (stagedDebris.length > 0) {
            allVesselsRef.current = [...allVesselsRef.current, ...stagedDebris];
          }
        }
        const anyBurning = vessel.parts.some(
          (p) => p.activeEngine && p.currentThrottle > 0.01
        );
        const inAtmo = body.hasAtmosphere && vessel.altitudeASL < body.atmosphereHeight;
        const autoLandingActive = vessel.autoLanding;
        const target = selectedTarget ? BODY_MAP[selectedTarget] : null;
        const aiCruising =
          autoLandingActive &&
          vessel.autoAscentComplete &&
          selectedTarget !== vessel.soiBodyId &&
          !inAtmo &&
          !anyBurning &&
          vessel.throttle <= 0.01 &&
          destinationAlignment > 0.98 &&
          Number.isFinite(destinationDistance) &&
          target != null &&
          destinationDistance > target.soiRadius * 2;
        if (aiCruising && timeWarpRef.current === 1) {
          timeWarpRef.current = 25_000;
          setTimeWarp(25_000);
        }
        const maxWarp = inAtmo || anyBurning || (autoLandingActive && !aiCruising)
          ? 5
          : aiCruising
            ? Number.isFinite(destinationTimeToSoi)
              ? Math.max(
                  1,
                  Math.min(
                    25_000,
                    Math.floor((destinationTimeToSoi * 0.05) / rawDt)
                  )
                )
              : 25_000
            : 50000;

        if (timeWarpRef.current > maxWarp) {
          const safeWarp = aiCruising ? maxWarp : 1;
          timeWarpRef.current = safeWarp;
          setTimeWarp(safeWarp);
        }

        const warp = timeWarpRef.current;
        const keys = keysRef.current;
        const input: ControlInput = {
          pitch:
            (keys.has('KeyW') ? 1 : 0) -
            (keys.has('KeyS') ? 1 : 0) +
            mobileInputRef.current.pitch,
          yaw:
            (keys.has('KeyD') ? 1 : 0) -
            (keys.has('KeyA') ? 1 : 0) +
            mobileInputRef.current.yaw,
          roll:
            (keys.has('KeyE') ? 1 : 0) -
            (keys.has('KeyQ') ? 1 : 0) +
            mobileInputRef.current.roll,
        };

        // Throttle keys Shift / Ctrl
        if (keys.has('ShiftLeft') || keys.has('ShiftRight')) {
          vessel.throttle = Math.min(1, vessel.throttle + rawDt * 0.65);
        }
        if (keys.has('ControlLeft') || keys.has('ControlRight')) {
          vessel.throttle = Math.max(0, vessel.throttle - rawDt * 0.65);
        }

        const pushMilestone = (ev: MilestoneEvent) => {
          setMilestones((prev) => [...prev.slice(-6), ev]);
        };

        if (warp <= 5) {
          // Real physics sub-stepping
          const substeps = Math.max(2, warp * 2);
          const dtStep = (rawDt * warp) / substeps;
          for (let s = 0; s < substeps; s++) {
            simTimeRef.current += dtStep;
            for (const v of allVesselsRef.current) {
              stepVesselPhysics(
                v,
                dtStep,
                v.id === vessel.id ? input : { pitch: 0, yaw: 0, roll: 0 },
                simTimeRef.current,
                targetBodyIdRef.current,
                milestonesReachedRef.current,
                {
                  onMilestone: pushMilestone,
                  onExplosion: () => ctrl.emitExplosion({ x: 0, y: 0, z: 0 }),
                  onRcsPuff: (rv, dir) => ctrl.emitRcsPuff(rv, vessel, dir),
                }
              );
            }
          }
        } else {
          // On-rails orbital warp
          const warpDt = rawDt * warp;
          simTimeRef.current += warpDt;
          for (const v of allVesselsRef.current) {
            stepVesselOnRails(
              v,
              warpDt,
              simTimeRef.current,
              milestonesReachedRef.current,
              { onMilestone: pushMilestone }
            );
          }
        }

        if (warp <= 5 && simTimeRef.current - lastRewindSnapshotTimeRef.current >= 0.1) {
          rewindHistoryRef.current.push({
            simTime: simTimeRef.current,
            activeVesselId: vessel.id,
            vessels: structuredClone(allVesselsRef.current),
            milestoneIds: [...milestonesReachedRef.current],
          });
          lastRewindSnapshotTimeRef.current = simTimeRef.current;
          rewindHistoryRef.current = rewindHistoryRef.current.filter(
            (snapshot) => snapshot.simTime >= simTimeRef.current - 12
          );
          setCanRewind(
            rewindHistoryRef.current.some(
              (snapshot) => snapshot.simTime <= simTimeRef.current - 5
            )
          );
        } else if (warp > 5 && rewindHistoryRef.current.length > 0) {
          rewindHistoryRef.current = [];
          lastRewindSnapshotTimeRef.current = simTimeRef.current;
          setCanRewind(false);
        }

        // Update Engine Audio
        const avgThrottle =
          vessel.parts.reduce((acc, p) => acc + p.currentThrottle, 0) /
          Math.max(1, vessel.parts.filter((p) => p.activeEngine).length);
        spaceAudio.updateEngineSound(
          anyBurning && warp <= 5 ? Math.max(0.1, avgThrottle) : 0,
          vessel.atmosphericDensity,
          curMode === 'flight'
        );

        // Throttled HUD snapshot update (~22Hz)
        hudTimer += rawDt;
        if (hudTimer >= 0.045) {
          hudTimer = 0;
          const orb = ctrl.getOrbitTelemetry(vessel, simTimeRef.current);
          setHudSnapshot({
            vessel: { ...vessel, parts: vessel.parts.map((p) => ({ ...p })) },
            elements: orb.elements,
            encounter: orb.encounter,
            simTime: simTimeRef.current,
            maxAllowedWarp: maxWarp,
          });
        }
      } else {
        spaceAudio.updateEngineSound(0, 0, false);
      }

      ctrl.renderFrame(
        rawDt,
        simTimeRef.current,
        activeVesselRef.current,
        allVesselsRef.current,
        targetBodyIdRef.current
      );
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ctrl.dispose();
    };
  }, [handleVabPlacePart]);

  // Sync VAB blueprint & tools to SceneController
  useEffect(() => {
    sceneRef.current?.setVabBlueprint(blueprint, selectedInstanceId);
  }, [blueprint, selectedInstanceId]);

  useEffect(() => {
    sceneRef.current?.setVabToolState(
      selectedCatalogPartId,
      symmetry,
      activeSkin,
      showMarkers
    );
  }, [selectedCatalogPartId, symmetry, activeSkin, showMarkers]);

  useEffect(() => {
    modeRef.current = mode;
    sceneRef.current?.setMode(mode);
  }, [mode]);

  const handleLaunch = useCallback(() => {
    spaceAudio.unlock();
    spaceAudio.playClick();
    sceneRef.current?.resetFlightScene();

    simTimeRef.current = 0;
    timeWarpRef.current = 1;
    rewindHistoryRef.current = [];
    lastRewindSnapshotTimeRef.current = -Infinity;
    setCanRewind(false);
    setTimeWarp(1);
    milestonesReachedRef.current = new Set();
    setMilestones([
      {
        id: 'pad_ready',
        title: 'Launchpad Ready',
        titleKo: '발사대 점화 준비 완료',
        detail: 'Press SPACE to ignite Stage 1!',
        detailKo: '스페이스바(SPACE)를 눌러 1단 엔진을 점화하세요!',
        timestamp: 0,
        type: 'info',
      },
    ]);

    const vessel = spawnVesselFromBlueprint(blueprint, 0, launchBodyId);
    activeVesselRef.current = vessel;
    allVesselsRef.current = [vessel];
    rewindHistoryRef.current.push({
      simTime: 0,
      activeVesselId: vessel.id,
      vessels: structuredClone(allVesselsRef.current),
      milestoneIds: [],
    });
    lastRewindSnapshotTimeRef.current = 0;
    setMapFocusBodyId(launchBodyId);
    sceneRef.current?.setMapFocus(launchBodyId);
    setMode('flight');
  }, [blueprint, launchBodyId]);

  const handleToggleMap = useCallback(() => {
    if (modeRef.current === 'map') {
      setMode('flight');
      return;
    }
    const focusBodyId =
      targetBodyIdRef.current ?? activeVesselRef.current?.soiBodyId ?? launchBodyId;
    setMapFocusBodyId(focusBodyId);
    sceneRef.current?.setMapFocus(focusBodyId);
    setMode('map');
  }, [launchBodyId]);

  const handleStage = useCallback(() => {
    const vessel = activeVesselRef.current;
    if (!vessel) return;
    spaceAudio.unlock();
    const debrisList = triggerStage(vessel, {
      onStageSeparated: () => {},
    });
    if (debrisList.length > 0) {
      allVesselsRef.current = [...allVesselsRef.current, ...debrisList];
    }
  }, []);

  const handleDeleteSelectedPart = useCallback(() => {
    if (!selectedInstanceId) return;
    const target = blueprint.parts.find((p) => p.instanceId === selectedInstanceId);
    if (!target) return;

    const toDelete = new Set<string>([target.instanceId]);
    if (target.symmetryGroupId) {
      for (const p of blueprint.parts) {
        if (p.symmetryGroupId === target.symmetryGroupId) {
          toDelete.add(p.instanceId);
        }
      }
    }

    // Recursively delete attached descendants
    let added = true;
    while (added) {
      added = false;
      for (const p of blueprint.parts) {
        if (p.parentId && toDelete.has(p.parentId) && !toDelete.has(p.instanceId)) {
          toDelete.add(p.instanceId);
          added = true;
        }
      }
    }

    const remaining = blueprint.parts.filter((p) => !toDelete.has(p.instanceId));
    if (remaining.length > 0 && !remaining.some((p) => p.attachType === 'root')) {
      remaining[0] = { ...remaining[0], parentId: null, attachType: 'root' };
    }

    commitBlueprint({ ...blueprint, parts: remaining });
    setSelectedInstanceId(null);
    spaceAudio.playClick();
  }, [blueprint, commitBlueprint, selectedInstanceId]);

  // Global keyboard handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }

      keysRef.current.add(e.code);

      if (modeRef.current === 'vab') {
        if (e.code === 'Escape') {
          setSelectedCatalogPartId(null);
          setSelectedInstanceId(null);
        } else if (e.code === 'Delete' || e.code === 'Backspace') {
          handleDeleteSelectedPart();
        }
        return;
      }

      const vessel = activeVesselRef.current;
      if (!vessel) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleStage();
      } else if (e.code === 'KeyZ') {
        vessel.throttle = 1.0;
      } else if (e.code === 'KeyX') {
        vessel.throttle = 0.0;
      } else if (e.code === 'KeyT') {
        vessel.sasMode = vessel.sasMode === 'OFF' ? 'HOLD' : 'OFF';
        vessel.sasHoldDirection =
          vessel.sasMode === 'HOLD'
            ? rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion)
            : undefined;
      } else if (e.code === 'KeyR') {
        vessel.rcsEnabled = !vessel.rcsEnabled;
      } else if (e.code === 'KeyG') {
        vessel.gearDeployed = !vessel.gearDeployed;
      } else if (e.code === 'KeyP') {
        vessel.solarDeployed = !vessel.solarDeployed;
      } else if (e.code === 'KeyU') {
        for (const p of vessel.parts) {
          const d = PARTS_MAP[p.partId];
          if (d?.stageAction === 'chute' && p.chuteState === 'stowed') {
            p.chuteState = 'semi';
            spaceAudio.playChute();
          }
        }
      } else if (e.code === 'KeyM') {
        if (modeRef.current === 'map') {
          setMode('flight');
        } else {
          const focusBodyId =
            targetBodyIdRef.current ?? vessel.soiBodyId ?? 'earth';
          setMapFocusBodyId(focusBodyId);
          sceneRef.current?.setMapFocus(focusBodyId);
          setMode('map');
        }
      } else if (e.code === 'KeyC') {
        setCameraPreset((prev) => {
          const order: CameraPreset[] = ['free', 'chase', 'tower'];
          const next = order[(order.indexOf(prev) + 1) % order.length];
          sceneRef.current?.setCameraPreset(next);
          return next;
        });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleDeleteSelectedPart, handleStage]);

  const handleMovePartStage = (instanceId: string, delta: number) => {
    const target = blueprint.parts.find((p) => p.instanceId === instanceId);
    if (!target) return;
    const nextStage = Math.max(0, target.stage + delta);
    const updated = blueprint.parts.map((p) => {
      if (
        p.instanceId === instanceId ||
        (target.symmetryGroupId && p.symmetryGroupId === target.symmetryGroupId)
      ) {
        return { ...p, stage: nextStage };
      }
      return p;
    });
    commitBlueprint({ ...blueprint, parts: updated });
  };

  const handleSetSelectedPartSkin = (skin: PartSkin) => {
    if (!selectedInstanceId) return;
    const target = blueprint.parts.find((p) => p.instanceId === selectedInstanceId);
    if (!target) return;
    const updated = blueprint.parts.map((p) => {
      if (
        p.instanceId === selectedInstanceId ||
        (target.symmetryGroupId && p.symmetryGroupId === target.symmetryGroupId)
      ) {
        return { ...p, skin };
      }
      return p;
    });
    commitBlueprint({ ...blueprint, parts: updated });
  };

  const refreshCommunityBlueprints = useCallback(async () => {
    if (!isCommunityLibraryConfigured) {
      setCommunityStatus('unconfigured');
      setCommunityError(null);
      return;
    }

    setCommunityStatus('loading');
    setCommunityError(null);
    try {
      setCommunityBlueprints(await listCommunityBlueprints());
      setCommunityStatus('ready');
    } catch (error) {
      setCommunityStatus('error');
      setCommunityError(
        error instanceof Error ? error.message : 'Could not load the public library.'
      );
    }
  }, []);

  const handleSaveBlueprint = async () => {
    const copy: RocketBlueprint = {
      ...structuredClone(blueprint),
      id: `custom_${Date.now()}`,
      createdAt: Date.now(),
    };
    const nextSaved = [copy, ...savedBlueprints].slice(0, 15);
    setSavedBlueprints(nextSaved);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSaved));
    } catch {
      // ignore storage limits
    }
    spaceAudio.playClick();

    if (!isCommunityLibraryConfigured) {
      setSaveStatus('local-only');
      setSaveError(null);
      return;
    }

    setSaveStatus('saving');
    setSaveError(null);
    try {
      const published = await publishCommunityBlueprint(copy);
      setCommunityBlueprints((items) => [published, ...items].slice(0, 100));
      setSaveStatus('saved');
    } catch (error) {
      setSaveStatus('error');
      setSaveError(
        error instanceof Error ? error.message : 'Could not publish the blueprint.'
      );
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    spaceAudio.setMuted(next);
  };

  const handleStartAutoLanding = (destinationId: string) => {
    const vessel = activeVesselRef.current;
    if (!vessel) return;
    targetBodyIdRef.current = destinationId;
    setTargetBodyId(destinationId);
    if (isLandedAtDestination(vessel, destinationId, simTimeRef.current)) {
      vessel.autoLanding = false;
      vessel.autoAscentComplete = false;
      vessel.throttle = 0;
      vessel.sasMode = 'HOLD';
      const body = BODY_MAP[destinationId];
      setMilestones((previous) => [
        ...previous.slice(-6),
        {
          id: `already_at_destination_${destinationId}_${Math.floor(simTimeRef.current)}`,
          title: `Already at ${body.name} landing site`,
          titleKo: `이미 ${body.nameKo} 착륙장에 있습니다`,
          detail: 'The vessel is already safely at its selected destination.',
          detailKo: '로켓이 선택한 목적지 착륙장에 이미 안전하게 도착해 있습니다.',
          timestamp: simTimeRef.current,
          type: 'info',
        },
      ]);
      return;
    }
    vessel.autoLanding = true;
    vessel.autoAscentComplete = false;
    delete vessel.destinationArrivalTime;
    delete vessel.destinationTransferTargetId;
    delete vessel.destinationTransferVelocity;
    vessel.autoLaunchBodyId = vessel.soiBodyId;
    vessel.gearDeployed = true;
    if (vessel.landed) {
      vessel.sasMode = 'ASCENT';
      vessel.throttle = 1;
      const debris = triggerStage(vessel);
      if (debris.length > 0) {
        allVesselsRef.current = [...allVesselsRef.current, ...debris];
      }
    } else if (destinationId === vessel.soiBodyId) {
      vessel.sasMode = 'LANDING';
    } else {
      vessel.sasMode = 'TARGET';
    }
  };

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-[#b8d7df]"
      style={{
        background:
          'linear-gradient(180deg, #8fc2d5 0%, #c7dce0 57%, #8d9f9e 58%, #778986 100%)',
      }}
    >
      {/* Full-viewport 3D WebGL Canvas */}
      <div ref={containerRef} className="absolute inset-0 w-full h-full" />
      {!sceneReady && (
        <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center bg-gradient-to-b from-sky-300/10 via-transparent to-slate-900/10">
          <div className="rounded-xl border border-white/40 bg-slate-950/25 px-4 py-3 text-center text-white shadow-lg backdrop-blur-sm">
            <div className="mx-auto mb-2 h-5 w-5 animate-spin rounded-full border-2 border-white/35 border-t-white" />
            <span className="text-xs font-semibold tracking-wide">
              {lang === 'ko' ? '발사대 환경을 준비하는 중…' : 'Preparing the launch site…'}
            </span>
          </div>
        </div>
      )}

      {/* VAB MODE UI */}
      {mode === 'vab' && (
        <VabUI
          lang={lang}
          onToggleLang={() => setLang((l) => (l === 'ko' ? 'en' : 'ko'))}
          blueprint={blueprint}
          presets={PRESET_BLUEPRINTS}
          savedBlueprints={savedBlueprints}
          communityBlueprints={communityBlueprints}
          communityStatus={communityStatus}
          communityError={communityError}
          saveStatus={saveStatus}
          saveError={saveError}
          onRefreshCommunity={refreshCommunityBlueprints}
          stats={stats}
          selectedCatalogPartId={selectedCatalogPartId}
          launchBodyId={launchBodyId}
          targetBodyId={targetBodyId}
          selectedInstanceId={selectedInstanceId}
          symmetry={symmetry}
          activeSkin={activeSkin}
          showMarkers={showMarkers}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          muted={muted}
          canReturnToFlight={activeVesselRef.current !== null}
          onReturnToFlight={() => setMode('flight')}
          onSelectCatalogPart={(id) => {
            spaceAudio.unlock();
            setSelectedCatalogPartId(id);
          }}
          onSelectLaunchBody={setLaunchBodyId}
          onSelectTarget={(id) => {
            targetBodyIdRef.current = id;
            setTargetBodyId(id);
          }}
          onRenameRocket={(name) => setBlueprint((b) => ({ ...b, name }))}
          onChangeSymmetry={setSymmetry}
          onChangeSkin={(skin) => {
            setActiveSkin(skin);
            if (selectedInstanceId) handleSetSelectedPartSkin(skin);
          }}
          onToggleMarkers={() => setShowMarkers((m) => !m)}
          onUndo={() => {
            if (undoStack.length === 0) return;
            const prev = undoStack[undoStack.length - 1];
            setUndoStack((u) => u.slice(0, -1));
            setRedoStack((r) => [...r, blueprint]);
            setBlueprint(prev);
            setSelectedInstanceId(null);
          }}
          onRedo={() => {
            if (redoStack.length === 0) return;
            const next = redoStack[redoStack.length - 1];
            setRedoStack((r) => r.slice(0, -1));
            setUndoStack((u) => [...u, blueprint]);
            setBlueprint(next);
          }}
          onClear={() => {
            commitBlueprint({ ...blueprint, parts: [] });
            setSelectedInstanceId(null);
          }}
          onSaveBlueprint={handleSaveBlueprint}
          onLoadBlueprint={(bp) => {
            const copy = structuredClone(bp);
            commitBlueprint(copy);
            setSelectedInstanceId(null);
            sceneRef.current?.focusVabRocket(copy);
          }}
          onDeleteSelectedPart={handleDeleteSelectedPart}
          onMovePartStage={handleMovePartStage}
          onSetSelectedPartSkin={handleSetSelectedPartSkin}
          onLaunch={handleLaunch}
          onToggleMute={handleToggleMute}
          onOpenHelp={() => setShowHelp(true)}
        />
      )}

      {showStartScreen && mode === 'vab' && (
        <StartScreen
          lang={lang}
          presets={PRESET_BLUEPRINTS}
          onToggleLang={() => setLang((current) => (current === 'ko' ? 'en' : 'ko'))}
          onStartEmpty={() => {
            const emptyBlueprint: RocketBlueprint = {
              id: `custom_${Date.now()}`,
              name: 'New Rocket',
              nameKo: '새 로켓',
              description: 'Build a rocket from an empty launchpad.',
              descriptionKo: '빈 발사대에서 직접 조립한 로켓',
              parts: [],
              createdAt: Date.now(),
            };
            setBlueprint(emptyBlueprint);
            setUndoStack([]);
            setRedoStack([]);
            setSelectedInstanceId(null);
            sceneRef.current?.focusVabRocket(emptyBlueprint);
            setShowStartScreen(false);
          }}
          onSelectPreset={(preset) => {
            const copy = structuredClone(preset);
            setBlueprint(copy);
            setUndoStack([]);
            setRedoStack([]);
            setSelectedInstanceId(null);
            sceneRef.current?.focusVabRocket(copy);
            setShowStartScreen(false);
          }}
        />
      )}

      {/* FLIGHT & MAP MODE UI */}
      {(mode === 'flight' || mode === 'map') && hudSnapshot.vessel && (
        <>
          <FlightHUD
            lang={lang}
            onToggleLang={() => setLang((l) => (l === 'ko' ? 'en' : 'ko'))}
            vessel={hudSnapshot.vessel}
            elements={hudSnapshot.elements}
            encounter={hudSnapshot.encounter}
            simTime={hudSnapshot.simTime}
            timeWarp={timeWarp}
            maxAllowedWarp={hudSnapshot.maxAllowedWarp}
            cameraPreset={cameraPreset}
            targetBodyId={targetBodyId}
            autoLanding={hudSnapshot.vessel.autoLanding}
            milestones={milestones}
            muted={muted}
            isMapMode={mode === 'map'}
            onSetThrottle={(v) => {
              if (activeVesselRef.current) activeVesselRef.current.throttle = v;
            }}
            onMobileControlChange={(input) => {
              mobileInputRef.current = input;
            }}
            onStage={handleStage}
            onStartAutoLanding={handleStartAutoLanding}
            onStopAutoLanding={() => {
              const vessel = activeVesselRef.current;
              if (!vessel) return;
              vessel.autoLanding = false;
              vessel.destinationArrivalTime = undefined;
              vessel.destinationTransferTargetId = undefined;
              vessel.destinationTransferVelocity = undefined;
              vessel.destinationPlanRetryTime = undefined;
              if (timeWarpRef.current > 5) {
                timeWarpRef.current = 1;
                setTimeWarp(1);
              }
              if (vessel.sasMode === 'LANDING' || vessel.sasMode === 'TARGET') {
                vessel.sasMode = 'HOLD';
              }
            }}
            onSetSasMode={(m: SasMode) => {
              const vessel = activeVesselRef.current;
              if (!vessel) return;
              vessel.sasMode = m;
              vessel.sasHoldDirection =
                m === 'HOLD'
                  ? rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion)
                  : undefined;
            }}
            onToggleGear={() => {
              if (activeVesselRef.current)
                activeVesselRef.current.gearDeployed =
                  !activeVesselRef.current.gearDeployed;
            }}
            onToggleSolar={() => {
              if (activeVesselRef.current)
                activeVesselRef.current.solarDeployed =
                  !activeVesselRef.current.solarDeployed;
            }}
            onDeployChutes={() => {
              const v = activeVesselRef.current;
              if (!v) return;
              for (const p of v.parts) {
                const d = PARTS_MAP[p.partId];
                if (d?.stageAction === 'chute' && p.chuteState === 'stowed') {
                  p.chuteState = 'semi';
                  spaceAudio.playChute();
                }
              }
            }}
            onToggleRcs={() => {
              if (activeVesselRef.current)
                activeVesselRef.current.rcsEnabled =
                  !activeVesselRef.current.rcsEnabled;
            }}
            onSetTimeWarp={(w) => {
              timeWarpRef.current = w;
              setTimeWarp(w);
            }}
            onCycleCamera={() => {
              setCameraPreset((prev) => {
                const order: CameraPreset[] = ['free', 'chase', 'tower'];
                const next = order[(order.indexOf(prev) + 1) % order.length];
                sceneRef.current?.setCameraPreset(next);
                return next;
              });
            }}
            onToggleMap={handleToggleMap}
            onRevertLaunch={handleLaunch}
            canRewind={canRewind}
            onRewind={() => {
              const rewindTarget = simTimeRef.current - 5;
              const snapshot = [...rewindHistoryRef.current]
                .reverse()
                .find((entry) => entry.simTime <= rewindTarget);
              if (!snapshot) return;

              const restoredVessels = structuredClone(snapshot.vessels);
              allVesselsRef.current = restoredVessels;
              activeVesselRef.current =
                restoredVessels.find((entry) => entry.id === snapshot.activeVesselId) ?? null;
              simTimeRef.current = snapshot.simTime;
              timeWarpRef.current = 1;
              setTimeWarp(1);
              keysRef.current.clear();
              milestonesReachedRef.current = new Set(snapshot.milestoneIds);
              rewindHistoryRef.current = rewindHistoryRef.current.filter(
                (entry) => entry.simTime <= snapshot.simTime
              );
              lastRewindSnapshotTimeRef.current = snapshot.simTime;
              setMilestones((items) =>
                items.filter((item) => item.timestamp <= snapshot.simTime)
              );
              setCanRewind(
                rewindHistoryRef.current.some(
                  (entry) => entry.simTime <= snapshot.simTime - 5
                )
              );
            }}
            onBackToVab={() => {
              timeWarpRef.current = 1;
              setTimeWarp(1);
              setMode('vab');
            }}
            onToggleMute={handleToggleMute}
            onOpenHelp={() => setShowHelp(true)}
          />

          {mode === 'map' && (
            <MapOverlay
              lang={lang}
              vessel={hudSnapshot.vessel}
              elements={hudSnapshot.elements}
              simTime={hudSnapshot.simTime}
              focusBodyId={mapFocusBodyId}
              targetBodyId={targetBodyId}
              onFocusBody={(id) => {
                setMapFocusBodyId(id);
                sceneRef.current?.setMapFocus(id);
              }}
              onSelectTarget={(id) => {
                targetBodyIdRef.current = id;
                setTargetBodyId(id);
                if (id) {
                  setMapFocusBodyId(id);
                  sceneRef.current?.setMapFocus(id);
                }
              }}
              onStartDestinationMission={handleStartAutoLanding}
              onCloseMap={() => setMode('flight')}
            />
          )}
        </>
      )}

      {/* HELP MODAL */}
      {showHelp && <HelpModal lang={lang} onClose={() => setShowHelp(false)} />}
    </div>
  );
}

export default App;
