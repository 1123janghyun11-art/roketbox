import { PartSkin } from './parts';

export interface PlacedPart {
  instanceId: string;
  partId: string;
  /** Local position in rocket frame (m), Y up */
  position: [number, number, number];
  /** Euler rotation in radians [x, y, z] */
  rotation: [number, number, number];
  /** Parent instance ID (null if root) */
  parentId: string | null;
  /** Attachment relationship */
  attachType: 'root' | 'top' | 'bottom' | 'radial';
  /** Symmetry group ID for linked radial copies */
  symmetryGroupId?: string;
  /** Stage index (0 = first stage fired at bottom, higher = later stages) */
  stage: number;
  /** Visual skin override */
  skin: PartSkin;
}

export interface RocketBlueprint {
  id: string;
  name: string;
  nameKo?: string;
  description?: string;
  descriptionKo?: string;
  parts: PlacedPart[];
  createdAt: number;
}

export interface StageStats {
  stageIndex: number;
  wetMass: number;
  dryMass: number;
  thrustSL: number;
  thrustVac: number;
  twr: number;
  deltaV: number;
  burnTime: number;
  enginesCount: number;
}

export interface RocketEngineeringStats {
  totalWetMass: number;
  totalDryMass: number;
  totalThrustSL: number;
  totalDeltaV: number;
  launchTWR: number;
  partCount: number;
  height: number;
  width: number;
  centerOfMass: [number, number, number];
  centerOfThrust: [number, number, number] | null;
  stages: StageStats[];
  hasCommandPod: boolean;
  hasEngine: boolean;
}
