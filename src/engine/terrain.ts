import { CelestialBodyDef, Vec3 } from '../types/physics';

// Fast deterministic 3D hash & value noise (no external deps)
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1597334677);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function noise3D(x: number, y: number, z: number, seed = 42): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const fz = smooth(z - iz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  const nxy0 = lerp(nx00, nx10, fy);
  const nxy1 = lerp(nx01, nx11, fy);

  return lerp(nxy0, nxy1, fz) * 2 - 1;
}

export function fbm3D(
  x: number,
  y: number,
  z: number,
  octaves = 5,
  seed = 42
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3D(x * freq, y * freq, z * freq, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

export function ridgedFbm3D(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  seed = 101
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise3D(x * freq, y * freq, z * freq, seed + i * 19));
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

export interface Crater {
  x: number;
  y: number;
  z: number;
  radius: number; // angular radius in radians
  depth: number;  // normalized 0..1
  hasRays: boolean;
}

const BODY_CRATERS = new Map<string, Crater[]>();

export function getCratersForBody(bodyId: string): Crater[] {
  const existing = BODY_CRATERS.get(bodyId);
  if (existing) return existing;

  let seed = 0;
  for (let i = 0; i < bodyId.length; i++) {
    seed = (seed * 31 + bodyId.charCodeAt(i)) | 0;
  }

  const count =
    bodyId === 'moon' || bodyId === 'mercury' || bodyId === 'callisto'
      ? 84
      : bodyId === 'mars' || bodyId === 'ganymede' || bodyId === 'ceres'
        ? 46
        : bodyId === 'phobos' || bodyId === 'deimos' || bodyId === 'titania' || bodyId === 'charon'
          ? 32
          : 16;

  const craters: Crater[] = [];
  for (let i = 0; i < count; i++) {
    const u = hash3(i, 1, 2, seed) * 2 - 1;
    const phi = hash3(i, 3, 4, seed) * Math.PI * 2;
    const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
    const r = Math.pow(hash3(i, 5, 6, seed), 2.3);
    const radius = 0.025 + r * 0.21;
    craters.push({
      x: sinTheta * Math.cos(phi),
      y: u,
      z: sinTheta * Math.sin(phi),
      radius,
      depth: 0.35 + hash3(i, 7, 8, seed) * 0.65,
      hasRays:
        (bodyId === 'moon' || bodyId === 'mercury' || bodyId === 'callisto' || bodyId === 'ceres') &&
        i % 9 === 0 &&
        radius > 0.06,
    });
  }
  BODY_CRATERS.set(bodyId, craters);
  return craters;
}

function sampleCraters(bodyId: string, nx: number, ny: number, nz: number): number {
  const craters = getCratersForBody(bodyId);
  let delta = 0;
  for (let i = 0; i < craters.length; i++) {
    const c = craters[i];
    const dx = nx - c.x;
    const dy = ny - c.y;
    const dz = nz - c.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const r2 = c.radius * c.radius;
    if (d2 >= r2 * 2.2) continue;

    const d = Math.sqrt(d2) / c.radius;
    if (d < 1.0) {
      const bowl = (d * d - 1) * 0.85;
      const peak = c.radius > 0.12 ? Math.max(0, 0.24 - d * 1.15) : 0;
      delta += (bowl + peak) * c.depth;
    } else if (d < 1.48) {
      const t = (d - 1.0) / 0.48;
      const rim = Math.pow(1 - t, 2) * 0.28;
      delta += rim * c.depth;
    }
  }
  return delta;
}

/** Shared launch and touchdown site in body-local coordinates for every solid body. */
export const LAUNCHPAD_DIR: Vec3 = { x: 0, y: 1, z: 0 };
export const LAUNCHPAD_CAPTURE_RADIUS = 50;
export const LAUNCHPAD_ELEVATION = 14; // meters above sea level

/**
 * Deterministic terrain elevation (meters relative to sea level / reference radius)
 * at unit normal (nx, ny, nz) in body-local space.
 */
export function sampleTerrainHeight(
  body: CelestialBodyDef,
  nx: number,
  ny: number,
  nz: number
): number {
  const rawHeight = sampleProceduralTerrainHeight(body, nx, ny, nz);
  const distanceFromPad = Math.hypot(
    nx - LAUNCHPAD_DIR.x,
    ny - LAUNCHPAD_DIR.y,
    nz - LAUNCHPAD_DIR.z
  );
  if (distanceFromPad >= 0.055) return rawHeight;
  const blend = smooth(Math.max(0, 1 - distanceFromPad / 0.055));
  return lerp(rawHeight, LAUNCHPAD_ELEVATION, blend);
}

function sampleProceduralTerrainHeight(
  body: CelestialBodyDef,
  nx: number,
  ny: number,
  nz: number
): number {
  if (body.terrainAmplitude <= 0) return 0;

  let seed = 17;
  for (let i = 0; i < body.id.length; i++) {
    seed = (seed * 33 + body.id.charCodeAt(i)) | 0;
  }

  if (body.id === 'earth') {
    const warp = fbm3D(nx * 1.8, ny * 1.8, nz * 1.8, 3, seed + 11) * 0.35;
    const cont = fbm3D(nx * 2.4 + warp, ny * 2.4, nz * 2.4 - warp, 5, seed);
    const mtn = ridgedFbm3D(nx * 7.2, ny * 7.2, nz * 7.2, 4, seed + 50);
    let h = (cont - 0.03) * body.terrainAmplitude;
    if (h > 0) {
      h += mtn * (h * 0.85);
    }
    return h;
  }

  if (body.id === 'moon' || body.id === 'mercury') {
    const maria = fbm3D(nx * 2.1, ny * 2.1, nz * 2.1, 4, seed);
    const highlands = ridgedFbm3D(nx * 5.8, ny * 5.8, nz * 5.8, 3, seed + 67);
    const rough = fbm3D(nx * 10.0, ny * 10.0, nz * 10.0, 4, seed + 99);
    const craters = sampleCraters(body.id, nx, ny, nz);
    return (maria * 0.45 + highlands * 0.2 + rough * 0.22 + craters * 0.92) * body.terrainAmplitude;
  }

  if (body.id === 'mars') {
    const base = fbm3D(nx * 2.6, ny * 2.6, nz * 2.6, 5, seed);
    const ridge = ridgedFbm3D(nx * 5.4, ny * 5.4, nz * 5.4, 4, seed + 77);
    const craters = sampleCraters(body.id, nx, ny, nz);
    // Dramatic equatorial Valles Marineris canyon scar
    const canyonArc = Math.exp(-Math.pow((ny + 0.14 - nx * 0.08) * 14, 2)) *
      Math.max(0, 1 - Math.abs(nz - 0.55) * 1.6);
    // Olympus volcanic dome
    const olympus = Math.exp(-((nx + 0.55) ** 2 + (ny - 0.22) ** 2 + (nz + 0.72) ** 2) * 18) * 1.15;
    return (base * 0.52 + ridge * 0.42 + craters * 0.48 - canyonArc * 0.85 + olympus) * body.terrainAmplitude;
  }

  if (body.id === 'titan') {
    const dunes = fbm3D(nx * 3.1, ny * 3.1, nz * 3.1, 5, seed);
    const polarBasin = Math.abs(ny) > 0.62 ? (Math.abs(ny) - 0.62) * 1.6 : 0;
    return (dunes * 0.65 - polarBasin) * body.terrainAmplitude;
  }

  if (body.id === 'phobos' || body.id === 'deimos') {
    const lumps = fbm3D(nx * 1.9, ny * 1.9, nz * 1.9, 3, seed);
    const craters = sampleCraters(body.id, nx, ny, nz);
    return (lumps * 0.82 + craters * 0.45) * body.terrainAmplitude;
  }

  const base = fbm3D(nx * 3.2, ny * 3.2, nz * 3.2, 4, seed);
  const ridge = ridgedFbm3D(nx * 6.0, ny * 6.0, nz * 6.0, 3, seed + 41);
  const craters = sampleCraters(body.id, nx, ny, nz);
  return (base * 0.52 + ridge * 0.22 + craters * 0.55) * body.terrainAmplitude;
}

/**
 * Effective surface collision elevation (oceans clamp at 0).
 */
export function sampleSurfaceElevation(
  body: CelestialBodyDef,
  nx: number,
  ny: number,
  nz: number
): number {
  const raw = sampleTerrainHeight(body, nx, ny, nz);
  if (body.hasOcean && raw < 0) return 0;
  return raw;
}
