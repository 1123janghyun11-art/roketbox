import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { PARTS_MAP } from '../data/partsCatalog';
import { BODY_MAP, SOLAR_SYSTEM } from '../data/solarSystem';
import { PartSkin } from '../types/parts';
import {
  EncounterPrediction,
  OrbitalElements,
  Vec3,
  VesselState,
} from '../types/physics';
import { PlacedPart, RocketBlueprint } from '../types/rocket';
import {
  createEnginePlume,
  createReentryPlasmaMesh,
  EnginePlumeEffect,
  SpaceParticleSystem,
  updateEnginePlume,
} from './effects';
import {
  alignLaunchComplexToBody,
  cloneLaunchComplex,
  createCelestialBodyMesh,
  createLaunchComplex,
  createStarfield,
  createVabEnvironment,
  LaunchComplexHandles,
  PlanetMeshBundle,
} from './environment';
import {
  computeOrbitalElements,
  getBodyHeliocentricState,
  getBodyStateRelativeToParent,
  predictEncounters,
  rotateVecByQuat,
  sampleOrbitTrajectory,
  v3Add,
  v3Len,
  v3Norm,
  v3Scale,
  v3Sub,
} from './math3d';
import {
  createPartMesh,
  PartMeshHandles,
  updateLandingLegPose,
  updateParachutePose,
  updateSolarPanelPose,
} from './partMeshes';
import { computeRocketStats } from './math3d';
import { getBodySpinAngle } from './simulation';
import { getPlanetaryRingTexture, getPlanetTextures } from './textures';

export type GameMode = 'vab' | 'flight' | 'map';
export type CameraPreset = 'free' | 'chase' | 'tower';

export interface VabGhostPlacement {
  parts: PlacedPart[];
  valid: boolean;
}

interface RenderPartEntry {
  handles: PartMeshHandles;
  plumes: EnginePlumeEffect[];
  partId: string;
  skin: string;
}

export class SceneController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private onFirstRender?: () => void;
  private onRequestMap?: () => void;
  private onRequestFlight?: () => void;
  private hasRenderedFrame = false;

  // Separate scenes for VAB, Flight, Map (clean isolation!)
  private vabScene = new THREE.Scene();
  private flightScene = new THREE.Scene();
  private mapScene = new THREE.Scene();

  private camera: THREE.PerspectiveCamera;
  private mode: GameMode = 'vab';
  private cameraPreset: CameraPreset = 'free';

  // Camera spherical orbit controls
  private camYaw = 0.65;
  private camPitch = 0.18;
  private camDist = 50;
  private vabTargetX = 0;
  private vabTargetY = 8.5;
  private vabTargetZ = 0;
  private mapCamDist = 32_000_000;
  private mapCamDistTarget = 32_000_000;
  private mapFocusBodyId = 'earth';
  private isDragging = false;
  private isRightDrag = false;
  private isShiftPan = false;
  private isModeTransitionPending = false;
  private dragStart = { x: 0, y: 0 };
  private dragMoved = false;
  private activeSoiBodyId = 'earth';

  // VAB Objects
  private vabEnv: { group: THREE.Group };
  private vabRocketGroup = new THREE.Group();
  private vabGhostGroup = new THREE.Group();
  private vabPartMeshes = new Map<string, { mesh: THREE.Group; part: PlacedPart }>();
  private vabSelectionBox: THREE.BoxHelper | null = null;
  private comMarker: THREE.Group;
  private cotMarker: THREE.Group;
  private showMarkers = true;

  // VAB Interactive callbacks & state
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private pendingCatalogPartId: string | null = null;
  private symmetryCount = 1;
  private currentSkin: PartSkin = 'classic';
  private currentBlueprint: RocketBlueprint | null = null;
  private selectedPartId: string | null = null;
  private pendingGhost: VabGhostPlacement | null = null;
  private onVabSelectPart?: (instanceId: string | null) => void;
  private onVabPlacePart?: (placed: PlacedPart[]) => void;

  // Flight Objects
  private planetBundles = new Map<string, PlanetMeshBundle>();
  private launchComplexes = new Map<string, LaunchComplexHandles>();
  private starfield: THREE.Points;
  private sunLight: THREE.DirectionalLight;
  private flightAmbient: THREE.HemisphereLight;
  private particleSystem: SpaceParticleSystem;
  private vesselRenderGroups = new Map<
    string,
    {
      group: THREE.Group;
      parts: Map<string, RenderPartEntry>;
      plasmaMesh?: THREE.Mesh;
      plasmaMat?: THREE.ShaderMaterial;
    }
  >();

  // Map Objects
  private mapBodies = new Map<string, THREE.Mesh>();
  private mapOrbitLines = new Map<string, THREE.Line>();
  private mapVesselOrbitLine: THREE.Line;
  private mapVesselMarker: THREE.Mesh;
  private mapApMarker: THREE.Mesh;
  private mapPeMarker: THREE.Mesh;
  private mapEncounterMarker: THREE.Mesh;
  private mapTargetRing: THREE.LineLoop;
  private mapSoiRing: THREE.LineLoop;

  private clockTime = 0;

  constructor(
    container: HTMLElement,
    callbacks?: {
      onVabSelectPart?: (id: string | null) => void;
      onVabPlacePart?: (placed: PlacedPart[]) => void;
      onFirstRender?: () => void;
      onRequestMap?: () => void;
      onRequestFlight?: () => void;
    }
  ) {
    this.container = container;
    this.onVabSelectPart = callbacks?.onVabSelectPart;
    this.onVabPlacePart = callbacks?.onVabPlacePart;
    this.onFirstRender = callbacks?.onFirstRender;
    this.onRequestMap = callbacks?.onRequestMap;
    this.onRequestFlight = callbacks?.onRequestFlight;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
      alpha: true,
    });
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.opacity = '0';
    this.renderer.domElement.style.transition = 'opacity 180ms ease-out';

    this.camera = new THREE.PerspectiveCamera(52, w / h, 0.25, 1e13);

    // Post-processing with subtle aerospace UnrealBloom
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.vabScene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.42, // crisp subtle glow for plumes/sun/lights without washing out UI
      0.35,
      0.86
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Setup VAB Scene
    this.vabScene.background = new THREE.Color(0xaed3df);
    this.vabScene.fog = new THREE.Fog(0xaed3df, 430, 1450);
    const vabHemi = new THREE.HemisphereLight(0xe8f5ff, 0x52654d, 1.45);
    const vabDir = new THREE.DirectionalLight(0xffedcf, 2.8);
    vabDir.position.set(115, 145, 85);
    vabDir.castShadow = true;
    vabDir.shadow.mapSize.set(3072, 3072);
    vabDir.shadow.camera.near = 2;
    vabDir.shadow.camera.far = 90;
    vabDir.shadow.camera.left = -22;
    vabDir.shadow.camera.right = 22;
    vabDir.shadow.camera.top = 35;
    vabDir.shadow.camera.bottom = -10;
    vabDir.shadow.bias = -0.0005;
    vabDir.shadow.normalBias = 0.03;
    const vabRim = new THREE.DirectionalLight(0xbde9ef, 0.8);
    vabRim.position.set(-75, 38, -90);
    this.vabScene.add(vabHemi, vabDir, vabRim);

    this.vabEnv = createVabEnvironment();
    const vabGrid = new THREE.GridHelper(80, 160, 0x4b8790, 0x70969a);
    vabGrid.position.y = 0.37;
    const gridMaterials = Array.isArray(vabGrid.material)
      ? vabGrid.material
      : [vabGrid.material];
    gridMaterials.forEach((material) => {
      material.transparent = true;
      material.opacity = 0.35;
      material.depthWrite = false;
    });
    this.vabScene.add(vabGrid);
    this.vabScene.add(this.vabEnv.group);
    this.vabScene.add(this.vabRocketGroup);
    this.vabScene.add(this.vabGhostGroup);

    // CoM & CoT Markers
    this.comMarker = this.createCoMMarker();
    this.cotMarker = this.createCoTMarker();
    this.vabScene.add(this.comMarker, this.cotMarker);

    // Setup Flight Scene
    this.flightScene.background = new THREE.Color(0x101a2b);
    this.flightAmbient = new THREE.HemisphereLight(0xb9d8ff, 0x38445a, 0.72);
    this.sunLight = new THREE.DirectionalLight(0xfffcf2, 3.0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 220;
    this.sunLight.shadow.camera.left = -35;
    this.sunLight.shadow.camera.right = 35;
    this.sunLight.shadow.camera.top = 35;
    this.sunLight.shadow.camera.bottom = -35;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.flightScene.add(this.flightAmbient, this.sunLight, this.sunLight.target);

    this.starfield = createStarfield(4500);
    this.flightScene.add(this.starfield);

    this.particleSystem = new SpaceParticleSystem(650);
    this.flightScene.add(this.particleSystem.points);

    for (const body of SOLAR_SYSTEM) {
      const bundle = createCelestialBodyMesh(body);
      this.planetBundles.set(body.id, bundle);
      this.flightScene.add(bundle.group);
    }

    const launchComplexTemplate = createLaunchComplex();
    for (const body of SOLAR_SYSTEM.filter((entry) => entry.id !== 'sun')) {
      const bundle = this.planetBundles.get(body.id);
      if (!bundle) continue;
      const complex = body.id === 'earth'
        ? launchComplexTemplate
        : cloneLaunchComplex(launchComplexTemplate);
      alignLaunchComplexToBody(complex.group, body);
      bundle.group.add(complex.group);
      this.launchComplexes.set(body.id, complex);
    }

    // Setup Map Scene (Deep Space Observatory + True Undistorted Solar System Scale)
    this.mapScene.background = new THREE.Color(0x060b16);
    this.mapScene.add(createStarfield(3500, 3.2e12));
    this.mapScene.add(new THREE.AmbientLight(0xffffff, 1.35));

    const unitSphereGeo = new THREE.SphereGeometry(1, 32, 24);
    for (const body of SOLAR_SYSTEM) {
      const bodyTex = getPlanetTextures(body);
      const mat =
        body.id === 'sun'
          ? new THREE.MeshBasicMaterial({ map: bodyTex.map, color: 0xffe484 })
          : new THREE.MeshBasicMaterial({ map: bodyTex.map });
      const m = new THREE.Mesh(unitSphereGeo, mat);
      if (body.id === 'saturn' || body.id === 'uranus') {
        const ringGeo = new THREE.RingGeometry(
          body.id === 'saturn' ? 1.24 : 1.48,
          body.id === 'saturn' ? 2.38 : 2.02,
          96
        );
        const pos = ringGeo.attributes.position as THREE.BufferAttribute;
        const uv = ringGeo.attributes.uv as THREE.BufferAttribute;
        const inner = body.id === 'saturn' ? 1.24 : 1.48;
        const span = body.id === 'saturn' ? 1.14 : 0.54;
        for (let i = 0; i < pos.count; i++) {
          const r = Math.hypot(pos.getX(i), pos.getY(i));
          uv.setXY(i, Math.max(0, Math.min(1, (r - inner) / span)), 0.5);
        }
        const ringMesh = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            map: getPlanetaryRingTexture(body.id),
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        ringMesh.rotation.x = Math.PI / 2;
        m.add(ringMesh);
      }
      this.mapBodies.set(body.id, m);
      this.mapScene.add(m);

      if (body.parentId) {
        const stateRel = getBodyStateRelativeToParent(body, 0);
        const parentDef = BODY_MAP[body.parentId];
        const pts = sampleOrbitTrajectory(
          stateRel.pos,
          stateRel.vel,
          parentDef.mu,
          parentDef.radius,
          1e12,
          160
        ).points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineBasicMaterial({
          color: new THREE.Color(body.orbitColor),
          transparent: true,
          opacity: body.type === 'moon' ? 0.36 : 0.58,
        });
        const line = new THREE.Line(lineGeo, lineMat);
        line.frustumCulled = false;
        this.mapOrbitLines.set(body.id, line);
        this.mapScene.add(line);
      }
    }

    this.mapVesselOrbitLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, linewidth: 2 })
    );
    this.mapVesselOrbitLine.frustumCulled = false;
    this.mapScene.add(this.mapVesselOrbitLine);

    this.mapVesselMarker = new THREE.Mesh(
      new THREE.ConeGeometry(1, 2.4, 4),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    this.mapApMarker = new THREE.Mesh(
      new THREE.SphereGeometry(1, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee })
    );
    this.mapPeMarker = new THREE.Mesh(
      new THREE.SphereGeometry(1, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    this.mapEncounterMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.3, 0),
      new THREE.MeshBasicMaterial({ color: 0x4ade80, wireframe: true })
    );
    this.mapTargetRing = new THREE.LineLoop(
      this.buildCircleGeometry(48),
      new THREE.LineBasicMaterial({
        color: 0x4ade80,
        transparent: true,
        opacity: 0.92,
      })
    );
    this.mapSoiRing = new THREE.LineLoop(
      this.buildCircleGeometry(64),
      new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.32,
      })
    );
    this.mapScene.add(
      this.mapVesselMarker,
      this.mapApMarker,
      this.mapPeMarker,
      this.mapEncounterMarker,
      this.mapTargetRing,
      this.mapSoiRing
    );

    this.bindEvents();
  }

  private buildCircleGeometry(segs: number): THREE.BufferGeometry {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }

  private createCoMMarker(): THREE.Group {
    const g = new THREE.Group();
    const s = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 16),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        depthTest: false,
        transparent: true,
        opacity: 0.92,
      })
    );
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      depthTest: false,
    });
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.035, 8, 24), ringMat);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.035, 8, 24), ringMat);
    r2.rotation.y = Math.PI / 2;
    const r3 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.035, 8, 24), ringMat);
    r3.rotation.x = Math.PI / 2;
    g.add(s, r1, r2, r3);
    g.renderOrder = 999;
    return g;
  }

  private createCoTMarker(): THREE.Group {
    const g = new THREE.Group();
    const arrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 0),
      2.2,
      0xd946ef,
      0.55,
      0.32
    );
    g.add(arrow);
    g.renderOrder = 999;
    return g;
  }

  private bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    dom.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.isRightDrag = e.button === 2 || e.shiftKey;
      this.isShiftPan = e.shiftKey;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.dragMoved = false;
    });

    window.addEventListener('pointermove', (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.isDragging) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 4) this.dragMoved = true;

        if (this.isShiftPan && this.mode === 'vab') {
          this.panVabCamera(dx, dy);
        } else if (this.isRightDrag && this.mode === 'vab') {
          this.vabTargetY = Math.max(1, Math.min(40, this.vabTargetY + dy * 0.045));
        } else {
          this.camYaw -= dx * 0.0065;
          this.camPitch = Math.max(
            -Math.PI * 0.46,
            Math.min(Math.PI * 0.46, this.camPitch + dy * 0.0065)
          );
        }
        this.dragStart = { x: e.clientX, y: e.clientY };
      } else if (this.mode === 'vab' && this.pendingCatalogPartId) {
        this.updateVabGhostPreview();
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (
        this.isDragging &&
        !this.dragMoved &&
        !this.isShiftPan &&
        e.target === dom &&
        this.mode === 'vab'
      ) {
        this.handleVabClick();
      }
      this.isDragging = false;
      this.isShiftPan = false;
    });

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const steps = Math.max(-3.5, Math.min(3.5, e.deltaY / 105));
        const factor = Math.pow(1.22, steps);
        if (this.mode === 'map') {
          const focusBody = BODY_MAP[this.mapFocusBodyId] ?? BODY_MAP[this.activeSoiBodyId];
          const minDistance = Math.max(30_000, focusBody.radius * 1.45);
          const nextDistance = Math.max(
            minDistance,
            Math.min(8.5e11, this.mapCamDistTarget * factor)
          );
          this.mapCamDistTarget = nextDistance;

          if (
            e.deltaY < 0 &&
            this.mapFocusBodyId === this.activeSoiBodyId &&
            nextDistance <= minDistance &&
            !this.isModeTransitionPending
          ) {
            this.isModeTransitionPending = true;
            this.onRequestFlight?.();
          }
        } else {
          const maxDistance = this.mode === 'vab' ? 2000 : 1200;
          this.camDist = Math.max(4.5, Math.min(maxDistance, this.camDist * factor));

          if (
            this.mode === 'flight' &&
            e.deltaY > 0 &&
            this.camDist >= maxDistance &&
            !this.isModeTransitionPending
          ) {
            this.isModeTransitionPending = true;
            this.onRequestMap?.();
          }
        }
      },
      { passive: false }
    );

    window.addEventListener('resize', this.handleResize);
  }

  public handleResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  };

  public setMode(mode: GameMode) {
    this.mode = mode;
    this.isModeTransitionPending = false;
    const renderPass = this.composer.passes[0] as RenderPass;
    if (mode === 'vab') {
      renderPass.scene = this.vabScene;
      if (this.currentBlueprint) {
        this.focusVabRocket(this.currentBlueprint);
      }
      this.bloomPass.strength = 0.36;
    } else if (mode === 'flight') {
      renderPass.scene = this.flightScene;
      this.camDist = Math.max(12, Math.min(this.camDist, 95));
      this.bloomPass.strength = 0.52;
    } else {
      renderPass.scene = this.mapScene;
      this.bloomPass.strength = 0.32;
    }
  }

  public setCameraPreset(preset: CameraPreset) {
    this.cameraPreset = preset;
  }

  public setMapFocus(bodyId: string) {
    this.mapFocusBodyId = bodyId;
    const body = BODY_MAP[bodyId];
    if (body) {
      let targetDist = Math.max(
        body.radius * 6,
        Math.min(Math.max(body.soiRadius * 1.35, body.radius * 32), 2.2e8)
      );
      if (bodyId === 'earth') targetDist = 34_000_000;
      if (bodyId === 'sun') targetDist = 3.8e11;
      this.mapCamDist = targetDist;
      this.mapCamDistTarget = targetDist;
    }
  }

  public setMapZoomDistance(dist: number) {
    const focusBody = BODY_MAP[this.mapFocusBodyId] ?? BODY_MAP[this.activeSoiBodyId];
    const minDistance = Math.max(30_000, (focusBody?.radius ?? 50_000) * 1.45);
    this.mapCamDistTarget = Math.max(minDistance, Math.min(8.5e11, dist));
    this.mapCamDist = this.mapCamDistTarget;
  }

  public setVabToolState(
    catalogPartId: string | null,
    symmetry: number,
    skin: PartSkin,
    showMarkers: boolean
  ) {
    this.pendingCatalogPartId = catalogPartId;
    this.symmetryCount = symmetry;
    this.currentSkin = skin;
    this.showMarkers = showMarkers;
    this.comMarker.visible = showMarkers;
    this.cotMarker.visible = showMarkers;
    if (!catalogPartId) {
      this.clearVabGhost();
    } else {
      this.updateVabGhostPreview();
    }
  }

  public setVabBlueprint(bp: RocketBlueprint, selectedId: string | null) {
    this.currentBlueprint = bp;
    this.selectedPartId = selectedId;

    // Clear previous meshes
    while (this.vabRocketGroup.children.length > 0) {
      this.vabRocketGroup.remove(this.vabRocketGroup.children[0]);
    }
    this.vabPartMeshes.clear();
    if (this.vabSelectionBox) {
      this.vabScene.remove(this.vabSelectionBox);
      this.vabSelectionBox = null;
    }

    if (bp.parts.length === 0) {
      this.comMarker.visible = false;
      this.cotMarker.visible = false;
      return;
    }

    // Compute minY so rocket rests cleanly on turntable (y = 0.35)
    let minY = Infinity;
    for (const p of bp.parts) {
      const def = PARTS_MAP[p.partId];
      if (!def) continue;
      minY = Math.min(minY, p.position[1] - def.height * 0.5);
    }
    const yLift = 0.35 - (Number.isFinite(minY) ? minY : 0);

    for (const p of bp.parts) {
      const handles = createPartMesh(p.partId, p.skin);
      handles.root.position.set(p.position[0], p.position[1] + yLift, p.position[2]);
      handles.root.rotation.set(p.rotation[0], p.rotation[1], p.rotation[2]);
      handles.root.userData.instanceId = p.instanceId;
      // Show landing legs half-deployed in VAB? No, keep clean stowed or let user admire
      this.vabRocketGroup.add(handles.root);
      this.vabPartMeshes.set(p.instanceId, { mesh: handles.root, part: p });

      if (p.instanceId === selectedId) {
        this.vabSelectionBox = new THREE.BoxHelper(handles.root, 0x38bdf8);
        this.vabScene.add(this.vabSelectionBox);
      }
    }

    const stats = computeRocketStats(bp.parts);
    this.comMarker.visible = this.showMarkers;
    this.comMarker.position.set(
      stats.centerOfMass[0],
      stats.centerOfMass[1] + yLift,
      stats.centerOfMass[2]
    );
    if (stats.centerOfThrust && this.showMarkers) {
      this.cotMarker.visible = true;
      this.cotMarker.position.set(
        stats.centerOfThrust[0],
        stats.centerOfThrust[1] + yLift,
        stats.centerOfThrust[2]
      );
    } else {
      this.cotMarker.visible = false;
    }

    // Auto center vertical target nicely on first load if needed
    if (this.vabTargetY < 2) {
      this.vabTargetY = Math.max(4, stats.height * 0.48);
    }
  }

  public focusVabRocket(bp: RocketBlueprint) {
    const stats = computeRocketStats(bp.parts);
    this.vabTargetX = 0;
    this.vabTargetZ = 0;
    this.vabTargetY = Math.max(4, stats.height * 0.5 + 0.35);
    const verticalHalfFov = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const horizontalHalfFov = Math.atan(
      Math.tan(verticalHalfFov) * Math.max(0.1, this.camera.aspect)
    );
    const verticalFit = stats.height / (2 * Math.tan(verticalHalfFov));
    const horizontalFit = stats.width / (2 * Math.tan(horizontalHalfFov));
    this.camDist = Math.max(18, Math.max(verticalFit, horizontalFit) * 1.5 + 4);
  }

  private panVabCamera(dx: number, dy: number) {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    const screenUp = new THREE.Vector3().crossVectors(right, forward).normalize();
    const scale = this.camDist * 0.0014;
    const pan = right
      .multiplyScalar(-dx * scale)
      .add(screenUp.multiplyScalar(dy * scale));

    this.vabTargetX += pan.x;
    this.vabTargetY = Math.max(1, Math.min(40, this.vabTargetY + pan.y));
    this.vabTargetZ += pan.z;
  }

  private clearVabGhost() {
    while (this.vabGhostGroup.children.length > 0) {
      this.vabGhostGroup.remove(this.vabGhostGroup.children[0]);
    }
    this.pendingGhost = null;
  }

  private updateVabGhostPreview() {
    this.clearVabGhost();
    if (!this.pendingCatalogPartId || !this.currentBlueprint) return;
    const newDef = PARTS_MAP[this.pendingCatalogPartId];
    if (!newDef) return;

    const bp = this.currentBlueprint;

    // If blueprint is empty, snap root part at center
    if (bp.parts.length === 0) {
      const rootPart: PlacedPart = {
        instanceId: `part_${Date.now()}`,
        partId: newDef.id,
        position: [0, 12, 0],
        rotation: [0, 0, 0],
        parentId: null,
        attachType: 'root',
        stage: 0,
        skin: this.currentSkin,
      };
      this.renderGhostParts([rootPart], true, 0.35 - (12 - newDef.height * 0.5));
      return;
    }

    // Compute yLift
    let minY = Infinity;
    for (const p of bp.parts) {
      const def = PARTS_MAP[p.partId];
      if (def) minY = Math.min(minY, p.position[1] - def.height * 0.5);
    }
    const yLift = 0.35 - minY;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hitTargets = Array.from(this.vabPartMeshes.values()).map((v) => v.mesh);
    const hits = this.raycaster.intersectObjects(hitTargets, true);
    if (hits.length === 0) return;

    const hit = hits[0];
    let obj: THREE.Object3D | null = hit.object;
    while (obj && !obj.userData.instanceId) {
      obj = obj.parent;
    }
    if (!obj) return;

    const targetInstanceId = obj.userData.instanceId as string;
    const entry = this.vabPartMeshes.get(targetInstanceId);
    if (!entry) return;

    const targetPart = entry.part;
    const targetDef = PARTS_MAP[targetPart.partId];
    if (!targetDef) return;

    const hitYInBp = hit.point.y - yLift;
    const relY = hitYInBp - targetPart.position[1];

    const topThresh = targetDef.height * 0.34;
    const botThresh = -targetDef.height * 0.34;

    const candidateParts: PlacedPart[] = [];
    const baseTime = Date.now();
    const defaultStage = targetPart.stage;

    if (
      relY >= topThresh &&
      targetDef.topNodeY !== null &&
      newDef.bottomNodeY !== null
    ) {
      // Snap on TOP of targetPart
      const y = targetPart.position[1] + targetDef.topNodeY - newDef.bottomNodeY;
      candidateParts.push({
        instanceId: `part_${baseTime}`,
        partId: newDef.id,
        position: [targetPart.position[0], y, targetPart.position[2]],
        rotation: [0, 0, 0],
        parentId: targetPart.instanceId,
        attachType: 'top',
        stage: defaultStage,
        skin: this.currentSkin,
      });
    } else if (
      relY <= botThresh &&
      targetDef.bottomNodeY !== null &&
      newDef.topNodeY !== null
    ) {
      // Snap on BOTTOM of targetPart
      const y = targetPart.position[1] + targetDef.bottomNodeY - newDef.topNodeY;
      const count =
        newDef.category === 'engines' && this.symmetryCount > 1
          ? this.symmetryCount
          : 1;
      const occupiedEngines = bp.parts
        .filter(
          (part) =>
            part.parentId === targetPart.instanceId &&
            part.attachType === 'bottom' &&
            PARTS_MAP[part.partId]?.category === 'engines'
        )
        .map((part) => part.position);
      const spacing = Math.max(0.35, newDef.width * 1.08);
      let slots: [number, number][] = [];
      if (count === 1 && occupiedEngines.length === 0) {
        slots = [[0, 0]];
      } else {
        for (let ring = 1; slots.length === 0; ring++) {
          const ringSlots: [number, number][] = [];
          let q = ring;
          let r = 0;
          const directions: [number, number][] = [
            [0, 1],
            [-1, 1],
            [-1, 0],
            [0, -1],
            [1, -1],
            [1, 0],
          ];
          for (const [dq, dr] of directions) {
            for (let step = 0; step < ring; step++) {
              ringSlots.push([
                spacing * (q + r * 0.5),
                spacing * (r * Math.sqrt(3) * 0.5),
              ]);
              q += dq;
              r += dr;
            }
          }

          const freeSlots = ringSlots.filter(([x, z]) =>
            occupiedEngines.every(
              (position) =>
                Math.hypot(
                  position[0] - targetPart.position[0] - x,
                  position[2] - targetPart.position[2] - z
                ) >
                spacing * 0.45
            )
          );
          if (freeSlots.length >= count) {
            slots = Array.from({ length: count }, (_, i) =>
              freeSlots[Math.floor((i * freeSlots.length) / count)]
            );
            const uniqueSlots = new Set(slots.map(([x, z]) => `${x},${z}`));
            if (uniqueSlots.size !== count) slots = [];
          }
        }
      }
      const symId = count > 1 ? `sym_${baseTime}` : undefined;
      for (let i = 0; i < slots.length; i++) {
        const [offsetX, offsetZ] = slots[i];
        candidateParts.push({
          instanceId: `part_${baseTime}_${i}`,
          partId: newDef.id,
          position: [
            targetPart.position[0] + offsetX,
            y,
            targetPart.position[2] + offsetZ,
          ],
          rotation: [0, 0, 0],
          parentId: targetPart.instanceId,
          attachType: 'bottom',
          symmetryGroupId: symId,
          stage: defaultStage,
          skin: this.currentSkin,
        });
      }
    } else if (newDef.radialAttachable && targetDef.acceptsRadial) {
      // Radial side attachment with Symmetry!
      let baseTheta: number;
      let snapY = hitYInBp;
      if (targetDef.stageAction === 'radial_decouple') {
        // Align cleanly along radial separator's outward axis and center vertically
        baseTheta = Math.atan2(targetPart.position[2], targetPart.position[0]);
        snapY = targetPart.position[1];
      } else {
        const dx = hit.point.x - targetPart.position[0];
        const dz = hit.point.z - targetPart.position[2];
        baseTheta = Math.atan2(dz, dx);
      }
      snapY = Math.round(snapY * 4) / 4;

      const pRad = targetDef.width * 0.5;
      const cRad =
        newDef.radialMode === 'surface_gadget'
          ? newDef.width * 0.35
          : newDef.width * 0.5;
      const rDist = pRad + cRad;
      const count = Math.min(this.symmetryCount, 4);
      const symId = count > 1 ? `sym_${baseTime}` : undefined;
      for (let i = 0; i < count; i++) {
        const th = baseTheta + (i / count) * Math.PI * 2;
        candidateParts.push({
          instanceId: `part_${baseTime}_${i}`,
          partId: newDef.id,
          position: [
            targetPart.position[0] + Math.cos(th) * rDist,
            snapY,
            targetPart.position[2] + Math.sin(th) * rDist,
          ],
          rotation: [0, -th, 0],
          parentId: targetPart.instanceId,
          attachType: 'radial',
          symmetryGroupId: symId,
          stage: defaultStage,
          skin: this.currentSkin,
        });
      }
    }

    if (candidateParts.length > 0) {
      this.renderGhostParts(candidateParts, true, yLift);
    }
  }

  public resetFlightScene() {
    this.particleSystem.clear();
    for (const [, entry] of this.vesselRenderGroups) {
      this.flightScene.remove(entry.group);
    }
    this.vesselRenderGroups.clear();
  }

  private renderGhostParts(
    parts: PlacedPart[],
    valid: boolean,
    yLift: number
  ) {
    this.pendingGhost = { parts, valid };
    const ghostColor = valid ? 0x22d3ee : 0xef4444;
    for (const p of parts) {
      const h = createPartMesh(p.partId, p.skin);
      h.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.material = new THREE.MeshBasicMaterial({
            color: ghostColor,
            transparent: true,
            opacity: 0.48,
            wireframe: false,
          });
        }
      });
      h.root.position.set(p.position[0], p.position[1] + yLift, p.position[2]);
      h.root.rotation.set(p.rotation[0], p.rotation[1], p.rotation[2]);
      this.vabGhostGroup.add(h.root);
    }
  }

  private handleVabClick() {
    if (this.pendingCatalogPartId && this.pendingGhost?.valid) {
      this.onVabPlacePart?.(this.pendingGhost.parts);
      this.clearVabGhost();
      return;
    }

    // Select existing part under cursor
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hitTargets = Array.from(this.vabPartMeshes.values()).map((v) => v.mesh);
    const hits = this.raycaster.intersectObjects(hitTargets, true);
    if (hits.length > 0) {
      let obj: THREE.Object3D | null = hits[0].object;
      while (obj && !obj.userData.instanceId) {
        obj = obj.parent;
      }
      if (obj?.userData.instanceId) {
        this.onVabSelectPart?.(obj.userData.instanceId as string);
        return;
      }
    }
    this.onVabSelectPart?.(null);
  }

  public syncVessels(vessels: VesselState[]) {
    const aliveIds = new Set(vessels.map((v) => v.id));
    for (const [id, entry] of this.vesselRenderGroups.entries()) {
      if (!aliveIds.has(id)) {
        this.flightScene.remove(entry.group);
        this.vesselRenderGroups.delete(id);
      }
    }

    for (const v of vessels) {
      let entry = this.vesselRenderGroups.get(v.id);
      if (!entry) {
        const group = new THREE.Group();
        const partsMap = new Map<string, RenderPartEntry>();
        for (const p of v.parts) {
          const handles = createPartMesh(p.partId, p.skin as PartSkin);
          handles.root.position.set(p.localPos[0], p.localPos[1], p.localPos[2]);
          handles.root.rotation.set(p.rotation[0], p.rotation[1], p.rotation[2]);

          const def = PARTS_MAP[p.partId];
          const plumes: EnginePlumeEffect[] = [];
          if (def?.category === 'engines') {
            for (const pivot of handles.nozzlePivots) {
              const nozR =
                def.meshVariant === 'engine_titan'
                  ? def.width * 0.16
                  : def.width * 0.34;
              const plumeLen =
                def.meshVariant === 'engine_titan'
                  ? 16
                  : def.meshVariant === 'engine_hawk'
                    ? 13
                    : def.meshVariant === 'engine_srb'
                      ? 14
                      : def.meshVariant === 'engine_ion'
                        ? 5.5
                        : 8.5;
              const plume = createEnginePlume(nozR, plumeLen, def.meshVariant);
              plume.mesh.position.y =
                def.meshVariant === 'engine_srb'
                  ? -def.height * 0.18
                  : def.meshVariant === 'engine_ion'
                    ? -0.24
                    : -def.height * 0.68;
              pivot.add(plume.mesh);
              pivot.add(plume.coreMesh);
              plumes.push(plume);
            }
          }
          group.add(handles.root);
          partsMap.set(p.instanceId, {
            handles,
            plumes,
            partId: p.partId,
            skin: p.skin,
          });
        }

        const { mesh: plasmaMesh, material: plasmaMat } = createReentryPlasmaMesh(2.6);
        group.add(plasmaMesh);

        this.flightScene.add(group);
        entry = { group, parts: partsMap, plasmaMesh, plasmaMat };
        this.vesselRenderGroups.set(v.id, entry);
      }
    }
  }

  public emitRcsPuff(vessel: VesselState, activeVessel: VesselState, dirLocal: Vec3) {
    const rel = this.vesselRelativeToActive(vessel, activeVessel);
    const puffVel = rotateVecByQuat(
      v3Scale(dirLocal, 4.5),
      vessel.quaternion
    );
    this.particleSystem.emit(
      new THREE.Vector3(rel.x, rel.y + 1.5, rel.z),
      new THREE.Vector3(puffVel.x, puffVel.y, puffVel.z),
      0xdbeafe,
      0.22,
      0.85,
      0.45
    );
  }

  public emitExplosion(posRelToActive: Vec3) {
    for (let i = 0; i < 65; i++) {
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 35,
        Math.random() * 28,
        (Math.random() - 0.5) * 35
      );
      this.particleSystem.emit(
        new THREE.Vector3(posRelToActive.x, posRelToActive.y, posRelToActive.z),
        vel,
        i % 2 === 0 ? 0xf97316 : 0xfef08a,
        1.4,
        5.5,
        0.9 + Math.random() * 1.1
      );
    }
  }

  private vesselRelativeToActive(v: VesselState, active: VesselState): Vec3 {
    if (v.soiBodyId === active.soiBodyId) {
      return v3Sub(v.position, active.position);
    }
    return { x: 1e7, y: 1e7, z: 1e7 };
  }

  public renderFrame(
    dt: number,
    simTime: number,
    activeVessel: VesselState | null,
    allVessels: VesselState[],
    targetBodyId: string | null
  ) {
    this.clockTime += dt;

    if (this.mode === 'vab') {
      const cx = Math.cos(this.camPitch) * Math.sin(this.camYaw) * this.camDist;
      const cy = this.vabTargetY + Math.sin(this.camPitch) * this.camDist;
      const cz = Math.cos(this.camPitch) * Math.cos(this.camYaw) * this.camDist;
      this.camera.position.set(this.vabTargetX + cx, Math.max(1.2, cy), this.vabTargetZ + cz);
      this.camera.lookAt(this.vabTargetX, this.vabTargetY, this.vabTargetZ);
      this.composer.render();
      this.finishFirstRender();
      return;
    }

    if (!activeVessel) {
      this.composer.render();
      this.finishFirstRender();
      return;
    }

    this.activeSoiBodyId = activeVessel.soiBodyId;
    const activeSoiBody = BODY_MAP[activeVessel.soiBodyId];
    const activeSoiHelio = getBodyHeliocentricState(activeVessel.soiBodyId, simTime);
    const activeHelioPos = v3Add(activeSoiHelio.pos, activeVessel.position);

    if (this.mode === 'flight') {
      this.updateFlightScene(
        dt,
        simTime,
        activeVessel,
        allVessels,
        activeSoiBody.id,
        activeHelioPos
      );
    } else if (this.mode === 'map') {
      this.updateMapScene(
        simTime,
        activeVessel,
        activeHelioPos,
        targetBodyId
      );
    }

    this.composer.render();
    this.finishFirstRender();
  }

  private finishFirstRender() {
    if (this.hasRenderedFrame) return;
    this.hasRenderedFrame = true;
    this.renderer.domElement.style.opacity = '1';
    this.onFirstRender?.();
  }

  private updateFlightScene(
    dt: number,
    simTime: number,
    activeVessel: VesselState,
    allVessels: VesselState[],
    soiBodyId: string,
    activeHelioPos: Vec3
  ) {
    this.syncVessels(allVessels);

    // 1. Update Sun directional light pointing from Sun toward active vessel!
    const sunDir = v3Norm(v3Scale(activeHelioPos, -1));
    this.sunLight.position.set(sunDir.x * 120, sunDir.y * 120, sunDir.z * 120);
    this.sunLight.target.position.set(0, 0, 0);

    // 2. Dynamic Atmospheric Sky Color based on altitude & Sun elevation
    const soiBody = BODY_MAP[soiBodyId];
    const localUp = v3Norm(activeVessel.position);
    const sunElev =
      localUp.x * sunDir.x + localUp.y * sunDir.y + localUp.z * sunDir.z;
    const dayFactor = Math.max(0, Math.min(1, (sunElev + 0.15) / 0.45));

    if (soiBody.hasAtmosphere && activeVessel.altitudeASL < soiBody.atmosphereHeight * 1.4) {
      const altT = Math.max(
        0,
        Math.min(1, activeVessel.altitudeASL / (soiBody.atmosphereHeight * 0.95))
      );
      const skyAlpha = Math.pow(1 - altT, 1.5) * (0.1 + 0.9 * dayFactor);
      const skyBase = new THREE.Color(soiBody.atmosphereColor);
      const spaceCol = new THREE.Color(0x101a2b);
      const bg = spaceCol.clone().lerp(skyBase, skyAlpha * 0.85);
      this.flightScene.background = bg;
      (this.starfield.material as THREE.PointsMaterial).opacity = Math.max(
        0.04,
        1.0 - skyAlpha * 1.25
      );
      this.flightAmbient.intensity = 0.58 + skyAlpha * 0.55;
    } else {
      this.flightScene.background = new THREE.Color(0x101a2b);
      (this.starfield.material as THREE.PointsMaterial).opacity = 1;
      this.flightAmbient.intensity = 0.68;
    }

    // 3. Position all Celestial Bodies in Floating Origin coordinates
    // Distant bodies maintain clear angular sky visibility well outside their SOI while staying 1:1 locally.
    const FAR_CLAMP = 1.8e8;
    for (const body of SOLAR_SYSTEM) {
      const bundle = this.planetBundles.get(body.id);
      if (!bundle) continue;
      const bodyHelio = getBodyHeliocentricState(body.id, simTime);
      const rel = v3Sub(bodyHelio.pos, activeHelioPos);
      const dist = v3Len(rel);

      let effDist = dist;
      let scale = 1;
      if (dist > FAR_CLAMP) {
        const s = FAR_CLAMP / dist;
        bundle.group.position.set(rel.x * s, rel.y * s, rel.z * s);
        effDist = FAR_CLAMP;
        const minRadRatio = body.id === 'sun' ? 0.014 : 0.0052;
        const minimumSkyScale =
          (FAR_CLAMP * minRadRatio) / Math.max(1, body.radius);
        scale = Math.max(s, minimumSkyScale);
      } else {
        bundle.group.position.set(rel.x, rel.y, rel.z);
        if (body.id === 'moon' && dist > 3_500_000) {
          // Boost distant lunar sky presence so Moon stands out crisply from Earth while tapering to exact 1:1 before SOI entry
          const blend = Math.max(0, Math.min(1, (dist - 3_500_000) / 3_500_000));
          scale = 1 + blend * 1.45;
        } else if (body.id !== soiBodyId && body.id !== 'sun' && dist > Math.max(5_000_000, body.soiRadius * 1.5)) {
          const minSkyScale = (effDist * 0.0045) / Math.max(1, body.radius);
          scale = Math.max(1, Math.min(2.2, minSkyScale));
        }
      }
      bundle.group.scale.setScalar(scale);

      // Apply planetary axial rotation
      const spin = getBodySpinAngle(body, simTime);
      bundle.group.rotation.y = spin;

      if (bundle.cloudsMesh) {
        bundle.cloudsMesh.rotation.y = simTime * 0.00018;
      }
      if (bundle.atmosphereMat) {
        bundle.atmosphereMat.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
      }
      if (bundle.frontAtmosphereMat) {
        bundle.frontAtmosphereMat.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
      }
      if (bundle.nightLightsMat) {
        bundle.nightLightsMat.uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
      }
    }

    // Animate Launch Complex umbilical arms & strobe beacon
    const anyEngineFiring = activeVessel.parts.some(
      (p) => p.activeEngine && p.currentThrottle > 0.05
    );
    const launchComplex = this.launchComplexes.get(activeVessel.soiBodyId);
    if (launchComplex) {
      const armTarget = !activeVessel.landed || anyEngineFiring ? -0.95 : 0;
      launchComplex.umbilicalArm.rotation.y +=
        (armTarget - launchComplex.umbilicalArm.rotation.y) * Math.min(1, dt * 3);
      launchComplex.crewWalkway.rotation.y +=
        (armTarget - launchComplex.crewWalkway.rotation.y) * Math.min(1, dt * 2);
      launchComplex.strobeLight.visible = Math.sin(this.clockTime * 4.5) > 0;
    }

    // 4. Update all Vessel & Debris 3D transforms + animated parts + exhaust plumes
    for (const v of allVessels) {
      const entry = this.vesselRenderGroups.get(v.id);
      if (!entry) continue;

      if (v.crashed && !v.isDebris) {
        entry.group.visible = false;
        continue;
      }

      const rel = this.vesselRelativeToActive(v, activeVessel);
      entry.group.position.set(rel.x, rel.y, rel.z);
      entry.group.quaternion.set(
        v.quaternion[0],
        v.quaternion[1],
        v.quaternion[2],
        v.quaternion[3]
      );

      let totalThrusting = 0;

      for (const p of v.parts) {
        const pEntry = entry.parts.get(p.instanceId);
        if (!pEntry) continue;

        pEntry.handles.root.visible = !p.decoupled && !p.destroyed;
        if (!pEntry.handles.root.visible) continue;
        pEntry.handles.root.position.set(p.localPos[0], p.localPos[1], p.localPos[2]);

        // Gimbal & Exhaust Plume updates
        const def = PARTS_MAP[p.partId];
        if (def?.category === 'engines') {
          for (let ni = 0; ni < pEntry.handles.nozzlePivots.length; ni++) {
            const pivot = pEntry.handles.nozzlePivots[ni];
            pivot.rotation.x = p.gimbalPitch;
            pivot.rotation.z = p.gimbalYaw;

            if (pEntry.plumes[ni]) {
              updateEnginePlume(
                pEntry.plumes[ni],
                p.currentThrottle,
                v.atmosphericDensity,
                this.clockTime
              );
            }
          }
          for (const throat of pEntry.handles.throatGlows) {
            (throat.material as THREE.MeshBasicMaterial).opacity =
              p.currentThrottle * 0.85;
          }
          for (const bell of pEntry.handles.bellRadiativeMeshes) {
            const mat = bell.material as THREE.MeshStandardMaterial;
            const targetEm = p.currentThrottle * (def.meshVariant === 'engine_terrier' ? 1.4 : 0.65);
            mat.emissiveIntensity += (targetEm - mat.emissiveIntensity) * Math.min(1, dt * 1.2);
          }
          if (pEntry.handles.ionGlowMesh) {
            (pEntry.handles.ionGlowMesh.material as THREE.MeshBasicMaterial).opacity =
              0.15 + p.currentThrottle * 0.85;
          }

          if (p.currentThrottle > 0.05) {
            totalThrusting += p.currentThrottle;
            // Launchpad steam & smoke trail particles in dense atmosphere or near pad!
            if (v.id === activeVessel.id && (v.altitudeAGL < 120 || v.atmosphericDensity > 0.15)) {
              const nozLocal = { x: p.localPos[0], y: p.localPos[1] - def.height * 0.8, z: p.localPos[2] };
              const nozRel = rotateVecByQuat(nozLocal, v.quaternion);
              const exhaustWorld = rotateVecByQuat({ x: 0, y: -1, z: 0 }, v.quaternion);
              const isNearPad = v.altitudeAGL < 38;
              const steamCount = isNearPad ? 3 : 1;
              for (let k = 0; k < steamCount; k++) {
                const spread = isNearPad ? 18 : 5;
                const pVel = new THREE.Vector3(
                  exhaustWorld.x * 22 + (Math.random() - 0.5) * spread,
                  exhaustWorld.y * 22 + (isNearPad ? Math.random() * 8 : 0),
                  exhaustWorld.z * 22 + (Math.random() - 0.5) * spread
                );
                this.particleSystem.emit(
                  new THREE.Vector3(rel.x + nozRel.x, rel.y + nozRel.y, rel.z + nozRel.z),
                  pVel,
                  isNearPad
                    ? 0xe2e8f0
                    : def.meshVariant === 'engine_srb'
                      ? 0xfef3c7
                      : 0xcbd5e1,
                  isNearPad ? 1.8 : 0.9,
                  isNearPad ? 9.5 : 4.2,
                  isNearPad ? 1.8 : 0.8
                );
              }
            }
          }
        }

        // Animated Systems
        if (pEntry.handles.legArms) {
          updateLandingLegPose(pEntry.handles, p.legProgress);
        }
        if (pEntry.handles.solarHandles) {
          updateSolarPanelPose(pEntry.handles, p.solarProgress);
        }
        if (pEntry.handles.chuteHandles) {
          updateParachutePose(pEntry.handles, p.chuteState, this.clockTime);
        }
        if (pEntry.handles.fairingHalves) {
          pEntry.handles.fairingHalves.left.visible = !p.fairingJettisoned;
          pEntry.handles.fairingHalves.right.visible = !p.fairingJettisoned;
        }

        // Thermal glow on heat shields & hot parts
        for (const hm of pEntry.handles.heatMeshes) {
          const mat = hm.material as THREE.MeshStandardMaterial;
          if (p.temperature > 650) {
            mat.emissive.setHex(0xff4400);
            mat.emissiveIntensity = Math.min(1.6, (p.temperature - 650) / 800);
          } else {
            mat.emissiveIntensity = 0;
          }
        }
      }

      // Re-entry Bow-Shock Plasma Sheath oriented into velocity vector
      if (entry.plasmaMesh && entry.plasmaMat) {
        const plasmaIntensity = Math.min(1.0, Math.max(0, (v.heatFlux - 120) / 1400));
        entry.plasmaMesh.visible = plasmaIntensity > 0.02;
        if (entry.plasmaMesh.visible) {
          entry.plasmaMat.uniforms.uTime.value = this.clockTime;
          entry.plasmaMat.uniforms.uIntensity.value = plasmaIntensity;
          // Orient plasma nose cap along local velocity direction
          const invQ = new THREE.Quaternion(
            -v.quaternion[0],
            -v.quaternion[1],
            -v.quaternion[2],
            v.quaternion[3]
          );
          const vDir = new THREE.Vector3(v.velocity.x, v.velocity.y, v.velocity.z)
            .normalize()
            .applyQuaternion(invQ);
          entry.plasmaMesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            vDir
          );
        }
      }
      void totalThrusting;
    }

    this.particleSystem.update(dt);

    // 5. Flight Camera Positioning (local origin around activeVessel)
    if (this.cameraPreset === 'tower' && activeVessel.altitudeAGL < 500) {
      const padDir = v3Norm(activeVessel.position);
      const side = new THREE.Vector3(-padDir.z, 0.2, padDir.x).normalize();
      this.camera.position.copy(side.multiplyScalar(32));
      this.camera.lookAt(0, 2, 0);
    } else if (this.cameraPreset === 'chase') {
      const q = new THREE.Quaternion(
        activeVessel.quaternion[0],
        activeVessel.quaternion[1],
        activeVessel.quaternion[2],
        activeVessel.quaternion[3]
      );
      const back = new THREE.Vector3(0, -this.camDist * 0.55, this.camDist).applyQuaternion(q);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      this.camera.position.copy(back);
      this.camera.up.copy(up);
      this.camera.lookAt(0, 0, 0);
    } else {
      // Smooth local-up free orbit camera
      const up = new THREE.Vector3(
        localUp.x,
        localUp.y,
        localUp.z
      ).normalize();
      // Build local tangent frame aligned with surface up
      const refAxis = Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const east = new THREE.Vector3().crossVectors(refAxis, up).normalize();
      const north = new THREE.Vector3().crossVectors(up, east).normalize();

      const horiz = Math.cos(this.camPitch) * this.camDist;
      const vert = Math.sin(this.camPitch) * this.camDist;
      const offset = new THREE.Vector3()
        .addScaledVector(east, Math.sin(this.camYaw) * horiz)
        .addScaledVector(north, Math.cos(this.camYaw) * horiz)
        .addScaledVector(up, vert);

      this.camera.position.copy(offset);
      this.camera.up.copy(up);
      this.camera.lookAt(0, 0, 0);
    }
  }

  private updateMapScene(
    simTime: number,
    activeVessel: VesselState,
    activeHelioPos: Vec3,
    targetBodyId: string | null
  ) {
    // Smooth zoom damping across all solar system scales
    this.mapCamDist += (this.mapCamDistTarget - this.mapCamDist) * 0.25;
    if (Math.abs(this.mapCamDistTarget - this.mapCamDist) < 1) {
      this.mapCamDist = this.mapCamDistTarget;
    }

    const focusBody = BODY_MAP[this.mapFocusBodyId] ?? BODY_MAP[activeVessel.soiBodyId];
    const focusHelio = getBodyHeliocentricState(focusBody.id, simTime);

    let targetScreenPos: Vec3 | null = null;
    let targetVisRadius = 100_000;

    // Position all bodies at exact undistorted metric coordinates relative to focusBody
    for (const body of SOLAR_SYSTEM) {
      const mesh = this.mapBodies.get(body.id);
      if (!mesh) continue;
      const bHelio = getBodyHeliocentricState(body.id, simTime);
      const rel = v3Sub(bHelio.pos, focusHelio.pos);
      mesh.position.set(rel.x, rel.y, rel.z);
      mesh.rotation.y = getBodySpinAngle(body, simTime);

      const isMoon = body.type === 'moon';
      const isSun = body.id === 'sun';
      const isTarget = body.id === targetBodyId;

      // Ensure crisp visibility across full Solar System scale without overlapping inner moons
      const minScale = isSun
        ? this.mapCamDist * 0.017
        : isMoon
          ? this.mapCamDist > 4e8
            ? 0
            : this.mapCamDist * 0.0055
          : this.mapCamDist * 0.0095;
      const rVis = Math.max(body.radius, minScale);
      if (isMoon && minScale === 0 && body.id !== targetBodyId && body.id !== this.mapFocusBodyId) {
        mesh.visible = false;
      } else {
        mesh.visible = true;
        const effectiveRadius = Math.max(body.radius, rVis);
        mesh.scale.setScalar(isTarget ? effectiveRadius * 1.25 : effectiveRadius);
        if (isTarget) {
          targetScreenPos = rel;
          targetVisRadius = effectiveRadius * 1.9;
        }
      }

      const orbitLine = this.mapOrbitLines.get(body.id);
      if (orbitLine && body.parentId) {
        const hideMoonOrbit =
          isMoon && this.mapCamDist > 6e8 && body.parentId !== this.mapFocusBodyId && body.id !== targetBodyId;
        orbitLine.visible = !hideMoonOrbit;
        if (!hideMoonOrbit) {
          const parentHelio = getBodyHeliocentricState(body.parentId, simTime);
          const parentRel = v3Sub(parentHelio.pos, focusHelio.pos);
          orbitLine.position.set(parentRel.x, parentRel.y, parentRel.z);
        }
      }
    }

    if (targetScreenPos) {
      this.mapTargetRing.visible = true;
      this.mapTargetRing.position.set(targetScreenPos.x, targetScreenPos.y, targetScreenPos.z);
      this.mapTargetRing.scale.setScalar(targetVisRadius);
      this.mapTargetRing.rotation.y = this.clockTime * 1.4;
    } else {
      this.mapTargetRing.visible = false;
    }

    // Active Vessel Marker & Orbit Conic
    const vesselRelFocus = v3Sub(activeHelioPos, focusHelio.pos);
    this.mapVesselMarker.position.set(vesselRelFocus.x, vesselRelFocus.y, vesselRelFocus.z);
    const markerScale = this.mapCamDist * 0.004;
    this.mapVesselMarker.scale.setScalar(markerScale);

    const soiBody = BODY_MAP[activeVessel.soiBodyId];
    const soiHelio = getBodyHeliocentricState(soiBody.id, simTime);
    const soiRelFocus = v3Sub(soiHelio.pos, focusHelio.pos);

    const { points, elements } = sampleOrbitTrajectory(
      activeVessel.position,
      activeVessel.velocity,
      soiBody.mu,
      soiBody.radius,
      soiBody.soiRadius,
      160
    );
    const orbitPts = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    this.mapVesselOrbitLine.geometry.dispose();
    this.mapVesselOrbitLine.geometry = new THREE.BufferGeometry().setFromPoints(orbitPts);
    this.mapVesselOrbitLine.position.set(soiRelFocus.x, soiRelFocus.y, soiRelFocus.z);

    // SOI boundary ring around focused body
    if (Number.isFinite(focusBody.soiRadius)) {
      this.mapSoiRing.visible = true;
      this.mapSoiRing.scale.setScalar(focusBody.soiRadius);
    } else {
      this.mapSoiRing.visible = false;
    }

    // Ap & Pe markers along vessel orbit
    const eMag = elements.eccentricity;
    if (eMag > 0.005) {
      const eHat = v3Norm(elements.eccentricityVec);
      const rPe = soiBody.radius + elements.periapsisAlt;
      const pePos = v3Add(soiRelFocus, v3Scale(eHat, rPe));
      this.mapPeMarker.visible = true;
      this.mapPeMarker.position.set(pePos.x, pePos.y, pePos.z);
      this.mapPeMarker.scale.setScalar(markerScale * 0.75);

      if (!elements.isHyperbolic && Number.isFinite(elements.apoapsisAlt)) {
        const rAp = soiBody.radius + elements.apoapsisAlt;
        const apPos = v3Add(soiRelFocus, v3Scale(eHat, -rAp));
        this.mapApMarker.visible = true;
        this.mapApMarker.position.set(apPos.x, apPos.y, apPos.z);
        this.mapApMarker.scale.setScalar(markerScale * 0.75);
      } else {
        this.mapApMarker.visible = false;
      }
    } else {
      this.mapPeMarker.visible = false;
      this.mapApMarker.visible = false;
    }

    // Encounter prediction marker
    const enc = predictEncounters(
      activeVessel.position,
      activeVessel.velocity,
      activeVessel.soiBodyId,
      simTime
    );
    if (enc) {
      const targetHelio = getBodyHeliocentricState(enc.bodyId, simTime + enc.timeToEncounter);
      const encRel = v3Sub(targetHelio.pos, focusHelio.pos);
      this.mapEncounterMarker.visible = true;
      this.mapEncounterMarker.position.set(encRel.x, encRel.y, encRel.z);
      this.mapEncounterMarker.scale.setScalar(markerScale * 1.4);
      this.mapEncounterMarker.rotation.y = this.clockTime * 2.0;
    } else {
      this.mapEncounterMarker.visible = false;
    }

    // Map camera centered on focusBody (0, 0, 0 in map scene)
    const cx = Math.cos(this.camPitch) * Math.sin(this.camYaw) * this.mapCamDist;
    const cy = Math.sin(this.camPitch) * this.mapCamDist;
    const cz = Math.cos(this.camPitch) * Math.cos(this.camYaw) * this.mapCamDist;
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(0, 0, 0);
  }

  public getOrbitTelemetry(
    vessel: VesselState | null,
    simTime: number
  ): {
    elements: OrbitalElements | null;
    encounter: EncounterPrediction | null;
  } {
    if (!vessel) return { elements: null, encounter: null };
    const body = BODY_MAP[vessel.soiBodyId];
    const elements = computeOrbitalElements(
      vessel.position,
      vessel.velocity,
      body.mu,
      body.radius
    );
    const encounter = predictEncounters(
      vessel.position,
      vessel.velocity,
      vessel.soiBodyId,
      simTime
    );
    return { elements, encounter };
  }

  public dispose() {
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
