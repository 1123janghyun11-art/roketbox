export type PartCategory =
  | 'pods'
  | 'tanks'
  | 'engines'
  | 'aero'
  | 'structural'
  | 'utility';

export type PartSkin =
  | 'classic'
  | 'saturn'
  | 'cryo'
  | 'stainless'
  | 'carbon'
  | 'gold';

export type FuelType = 'liquid' | 'solid' | 'xenon' | 'none';

export interface PartDefinition {
  id: string;
  name: string;
  nameKo: string;
  category: PartCategory;
  description: string;
  descriptionKo: string;
  /** Bottom diameter (m) */
  width: number;
  /** Top diameter (m) - differs for cones, capsules, adapters */
  topWidth: number;
  /** Part height (m) */
  height: number;
  /** Dry mass in metric tons (t) */
  dryMass: number;
  /** Fuel capacity in metric tons (t) */
  fuelMass: number;
  fuelType: FuelType;
  /** Electric charge capacity */
  batteryCapacity?: number;
  /** Solar generation rate (EC/s at 1 AU) */
  solarPower?: number;
  /** Thrust in kN (vacuum) */
  thrust?: number;
  /** Specific impulse at sea level (s) */
  ispSL?: number;
  /** Specific impulse in vacuum (s) */
  ispVac?: number;
  /** Gimbal angle in degrees */
  gimbalRange?: number;
  /** Reaction wheel torque in kN*m */
  torque?: number;
  /** RCS thrust in kN */
  rcsThrust?: number;
  /** Drag coefficient multiplier */
  dragFactor: number;
  /** Max survivable temperature (K) */
  maxTemp: number;
  /** Ablator capacity for heat shields */
  ablatorMax?: number;
  /** Parachute deployed drag area (m^2) */
  chuteArea?: number;
  /** Is a stageable component */
  stageable?: boolean;
  /** Stage action type */
  stageAction?: 'engine' | 'decouple' | 'radial_decouple' | 'fairing' | 'chute';
  /** Top attachment node Y offset relative to part center */
  topNodeY: number | null;
  /** Bottom attachment node Y offset relative to part center */
  bottomNodeY: number | null;
  /** Can radial parts be attached to this part's side */
  acceptsRadial: boolean;
  /** Can this part attach radially onto the side of another part */
  radialAttachable: boolean;
  /** Radial mount type: 'stack_side' (tank/SRB/separator) or 'surface_gadget' (leg/RCS/solar) */
  radialMode?: 'stack_side' | 'surface_gadget';
  /** Default skin */
  defaultSkin: PartSkin;
  /** Whether skin can be customized */
  skinCustomizable: boolean;
  /** Mesh generator variant key */
  meshVariant: string;
}
