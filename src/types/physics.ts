export type SasMode =
  | 'OFF'
  | 'HOLD'
  | 'PROGRADE'
  | 'RETROGRADE'
  | 'RADIAL_OUT'
  | 'RADIAL_IN'
  | 'NORMAL'
  | 'ANTI_NORMAL'
  | 'SURFACE_UP'
  | 'ASCENT'
  | 'TARGET'
  | 'LANDING';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CelestialBodyDef {
  id: string;
  name: string;
  nameKo: string;
  type: 'star' | 'planet' | 'moon';
  parentId: string | null;
  /** Radius in meters (scaled SFS-style for crisp orbital gameplay) */
  radius: number;
  /** Gravitational parameter GM in m^3/s^2 */
  mu: number;
  /** Surface gravity m/s^2 */
  surfaceGravity: number;
  /** Sphere of influence radius in meters (Infinity for Sun) */
  soiRadius: number;
  /** Semi-major axis around parent in meters (0 for Sun) */
  semiMajorAxis: number;
  /** Orbital eccentricity */
  eccentricity: number;
  /** Orbital inclination in radians */
  inclination: number;
  /** Longitude of ascending node (rad) */
  lan: number;
  /** Argument of periapsis (rad) */
  argPeriapsis: number;
  /** Initial mean anomaly at epoch t=0 (rad) */
  meanAnomaly0: number;
  /** Axial rotation period in seconds */
  rotationPeriod: number;
  /** Does it have an atmosphere */
  hasAtmosphere: boolean;
  /** Atmosphere upper boundary (m) */
  atmosphereHeight: number;
  /** Scale height (m) */
  scaleHeight: number;
  /** Surface air density (kg/m^3) */
  surfaceDensity: number;
  /** Atmosphere glow hex / rgb */
  atmosphereColor: string;
  /** Orbit line color */
  orbitColor: string;
  /** Terrain elevation amplitude (m) */
  terrainAmplitude: number;
  /** Has liquid ocean at elevation <= 0 */
  hasOcean: boolean;
  /** Texture palette */
  palette: {
    base: string;
    secondary: string;
    highland: string;
    ocean?: string;
    polar?: string;
    cloud?: string;
  };
  description: string;
  descriptionKo: string;
}

export interface OrbitalElements {
  semiMajorAxis: number;
  eccentricity: number;
  inclination: number;
  lan: number;
  argPeriapsis: number;
  trueAnomaly: number;
  apoapsisAlt: number;
  periapsisAlt: number;
  period: number;
  timeToApoapsis: number;
  timeToPeriapsis: number;
  isHyperbolic: boolean;
  specificEnergy: number;
  angularMomentum: Vec3;
  eccentricityVec: Vec3;
}

export interface EncounterPrediction {
  bodyId: string;
  bodyName: string;
  bodyNameKo: string;
  closestDistance: number;
  periapsisAlt: number;
  timeToEncounter: number;
}

export interface PartRuntimeState {
  instanceId: string;
  partId: string;
  /** Relative offset to vessel CoM frame */
  localPos: [number, number, number];
  rotation: [number, number, number];
  parentId: string | null;
  attachType: 'root' | 'top' | 'bottom' | 'radial';
  stage: number;
  skin: string;
  fuelRemaining: number;
  ablatorRemaining: number;
  temperature: number; // Kelvin
  activeEngine: boolean;
  currentThrottle: number;
  gimbalPitch: number;
  gimbalYaw: number;
  chuteState: 'stowed' | 'semi' | 'full' | 'cut';
  legDeployed: boolean;
  legProgress: number; // 0..1
  solarDeployed: boolean;
  solarProgress: number; // 0..1
  fairingJettisoned: boolean;
  decoupled: boolean;
  destroyed: boolean;
}

export interface VesselState {
  id: string;
  name: string;
  isDebris: boolean;
  /** Current SOI body ID */
  soiBodyId: string;
  /** Position relative to SOI body center (m) */
  position: Vec3;
  /** Velocity relative to SOI body center (m/s) */
  velocity: Vec3;
  /** Orientation quaternion [x, y, z, w] */
  quaternion: [number, number, number, number];
  /** Angular velocity in vessel local frame (rad/s) */
  angularVelocity: Vec3;
  sasHoldDirection?: Vec3;
  parts: PartRuntimeState[];
  currentStage: number;
  maxStage: number;
  throttle: number;
  sasMode: SasMode;
  autoLanding: boolean;
  autoAscentComplete?: boolean;
  destinationArrivalTime?: number;
  destinationTransferTargetId?: string;
  destinationTransferVelocity?: Vec3;
  destinationPlanRetryTime?: number;
  autoLaunchBodyId?: string;
  rcsEnabled: boolean;
  gearDeployed: boolean;
  solarDeployed: boolean;
  lightsOn: boolean;
  totalMass: number;
  electricCharge: number;
  maxElectricCharge: number;
  /** Telemetry */
  altitudeASL: number;
  altitudeAGL: number;
  surfaceSpeed: number;
  orbitalSpeed: number;
  verticalSpeed: number;
  dynamicPressure: number; // Pa
  gForce: number;
  machNumber: number;
  maxPartTemp: number;
  heatFlux: number;
  atmosphericDensity: number;
  landed: boolean;
  splashed: boolean;
  crashed: boolean;
}

export interface MilestoneEvent {
  id: string;
  title: string;
  titleKo: string;
  detail: string;
  detailKo: string;
  timestamp: number;
  type: 'info' | 'milestone' | 'warning' | 'danger';
}
