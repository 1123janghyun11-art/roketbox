import * as THREE from 'three';
import { PartSkin } from '../types/parts';
import { CelestialBodyDef } from '../types/physics';
import { fbm3D, noise3D, sampleTerrainHeight } from './terrain';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalness: number;
  roughness: number;
}

const skinCache = new Map<PartSkin, PbrTextureSet>();
let nozzleTexCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let heatShieldTexCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let padTexCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let hangarFloorCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  isColor = true,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates ultra-detailed procedural PBR textures (albedo, bump, roughness) for each rocket skin.
 */
export function getRocketSkinTextures(skin: PartSkin): PbrTextureSet {
  const cached = skinCache.get(skin);
  if (cached) return cached;

  const W = 1024;
  const H = 1024;
  const [cMap, ctx] = makeCanvas(W, H);
  const [cBump, bCtx] = makeCanvas(W, H);
  const [cRough, rCtx] = makeCanvas(W, H);

  // Base fill per skin
  if (skin === 'classic') {
    ctx.fillStyle = '#edf2f7';
    ctx.fillRect(0, 0, W, H);
    rCtx.fillStyle = '#666666'; // ~0.40 roughness
    rCtx.fillRect(0, 0, W, H);
  } else if (skin === 'saturn') {
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, W, H);
    // Top & bottom black roll bands
    ctx.fillStyle = '#14171f';
    ctx.fillRect(0, 0, W, 68);
    ctx.fillRect(W * 0.25, 68, W * 0.25, 110);
    ctx.fillRect(W * 0.75, 68, W * 0.25, 110);
    ctx.fillRect(0, H - 64, W, 64);
    // Vertical black stringers in lower quadrant
    for (let i = 0; i < 16; i++) {
      if (i % 2 === 0) {
        ctx.fillStyle = '#191d26';
        ctx.fillRect((i * W) / 16, H - 145, W / 32, 81);
      }
    }
    // Red telemetry stripe
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 185, W, 10);
    rCtx.fillStyle = '#5c5c5c';
    rCtx.fillRect(0, 0, W, H);
  } else if (skin === 'cryo') {
    // Burnt orange cryogenic spray-on foam (SLS / Shuttle style)
    ctx.fillStyle = '#c85a1c';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 9000; i++) {
      const x = ((i * 73) % W) + (Math.sin(i) * 5);
      const y = ((i * 137) % H) + (Math.cos(i) * 5);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(120, 42, 10, 0.25)' : 'rgba(235, 130, 52, 0.22)';
      ctx.fillRect(x, y, 4, 4);
      bCtx.fillStyle = i % 2 === 0 ? 'rgba(200,200,200,0.2)' : 'rgba(60,60,60,0.2)';
      bCtx.fillRect(x, y, 3, 3);
    }
    // Darker flange foam trim
    ctx.fillStyle = '#8b3a12';
    ctx.fillRect(0, 0, W, 28);
    ctx.fillRect(0, H - 28, W, 28);
    rCtx.fillStyle = '#d4d4d4'; // Matte foam
    rCtx.fillRect(0, 0, W, H);
  } else if (skin === 'stainless') {
    // Starship brushed stainless steel
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#a8b0bc');
    grad.addColorStop(0.25, '#cfd6df');
    grad.addColorStop(0.5, '#9ea7b4');
    grad.addColorStop(0.75, '#dce2ea');
    grad.addColorStop(1, '#a8b0bc');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Horizontal brushed metal lines
    for (let y = 0; y < H; y += 2) {
      ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(0, y, W, 1);
    }
    // Heat shield tile band along back arc
    ctx.fillStyle = '#181a20';
    ctx.fillRect(W * 0.62, 0, W * 0.26, H);
    for (let ty = 0; ty < H; ty += 16) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.strokeRect(W * 0.62, ty, W * 0.26, 16);
    }
    rCtx.fillStyle = '#404040'; // Shiny metallic
    rCtx.fillRect(0, 0, W, H);
    rCtx.fillStyle = '#c8c8c8'; // Matte tiles
    rCtx.fillRect(W * 0.62, 0, W * 0.26, H);
  } else if (skin === 'carbon') {
    ctx.fillStyle = '#171921';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 8) {
      for (let x = 0; x < W; x += 8) {
        const checker = ((x + y) / 8) % 2 === 0;
        ctx.fillStyle = checker ? '#232733' : '#11131a';
        ctx.fillRect(x, y, 4, 8);
      }
    }
    // Silver aerospace accent band
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 42, W, 14);
    ctx.fillRect(0, H - 56, W, 14);
    rCtx.fillStyle = '#555555';
    rCtx.fillRect(0, 0, W, H);
  } else if (skin === 'gold') {
    // Crinkled Kapton Gold MLI foil
    ctx.fillStyle = '#d49b24';
    ctx.fillRect(0, 0, W, H);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, W, H);
    for (let i = 0; i < 2800; i++) {
      const x = (i * 97) % W;
      const y = (i * 53) % H;
      const w = 10 + (i % 18);
      const h = 6 + ((i * 7) % 14);
      const bright = i % 2 === 0;
      ctx.fillStyle = bright ? 'rgba(255, 224, 110, 0.28)' : 'rgba(130, 75, 8, 0.26)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + (i % 5));
      ctx.lineTo(x + w * 0.5, y + h);
      ctx.closePath();
      ctx.fill();

      bCtx.fillStyle = bright ? 'rgba(245,245,245,0.35)' : 'rgba(25,25,25,0.35)';
      bCtx.beginPath();
      bCtx.moveTo(x, y);
      bCtx.lineTo(x + w, y + (i % 5));
      bCtx.lineTo(x + w * 0.5, y + h);
      bCtx.closePath();
      bCtx.fill();
    }
    rCtx.fillStyle = '#383838';
    rCtx.fillRect(0, 0, W, H);
  }

  // Common crisp aerospace panel seams, weld rings, rivets & stenciling
  if (skin !== 'gold') {
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, W, H);

    // Circumferential weld seams & panel grid
    const ringCount = 5;
    for (let r = 1; r < ringCount; r++) {
      const y = Math.floor((r * H) / ringCount);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
      ctx.fillRect(0, y - 1, W, 2);
      bCtx.fillStyle = '#404040';
      bCtx.fillRect(0, y - 1, W, 2);
      bCtx.fillStyle = '#b4b4b4';
      bCtx.fillRect(0, y + 1, W, 1);

      // Rivets along seams
      for (let rx = 8; rx < W; rx += 16) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(rx, y - 5, 2, 2);
        bCtx.fillStyle = '#e0e0e0';
        bCtx.fillRect(rx, y - 5, 2, 2);
      }
    }

    // Vertical panel lines
    for (let c = 0; c < 8; c++) {
      const x = Math.floor((c * W) / 8);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.fillRect(x, 0, 1, H);
      bCtx.fillStyle = '#555555';
      bCtx.fillRect(x, 0, 1, H);
    }

    // Technical stencil markings on classic & stainless
    if (skin === 'classic') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 26, W, 14);
      ctx.fillRect(0, H - 40, W, 14);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(36, H * 0.48, 28, 6);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('SFS // LOX-RP1', 72, H * 0.48 + 7);
      ctx.fillText('NO STEP', 320, H * 0.72);
    }
  }

  const metalness =
    skin === 'stainless' ? 0.88 : skin === 'gold' ? 0.92 : skin === 'carbon' ? 0.28 : 0.15;
  const roughness =
    skin === 'stainless' ? 0.3 : skin === 'gold' ? 0.28 : skin === 'cryo' ? 0.86 : 0.48;

  const set: PbrTextureSet = {
    map: finalizeTex(cMap, true),
    bumpMap: finalizeTex(cBump, false),
    roughnessMap: finalizeTex(cRough, false),
    metalness,
    roughness,
  };
  skinCache.set(skin, set);
  return set;
}

/**
 * Regenerative cooling ribbed nozzle texture for rocket engines.
 */
export function getEngineNozzleTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  if (nozzleTexCache) return nozzleTexCache;
  const W = 512;
  const H = 256;
  const [cMap, ctx] = makeCanvas(W, H);
  const [cBump, bCtx] = makeCanvas(W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#5a6270');
  grad.addColorStop(0.5, '#3b424d');
  grad.addColorStop(0.85, '#252930');
  grad.addColorStop(1, '#191b20');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  // Fine vertical regenerative cooling tubes
  for (let x = 0; x < W; x += 4) {
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, 0, 2, H);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x + 2, 0, 2, H);

    bCtx.fillStyle = '#dcdcdc';
    bCtx.fillRect(x, 0, 2, H);
    bCtx.fillStyle = '#303030';
    bCtx.fillRect(x + 2, 0, 2, H);
  }

  // Strengthening manifold hoops
  for (const y of [45, 110, 175, 232]) {
    ctx.fillStyle = '#737d8c';
    ctx.fillRect(0, y, W, 9);
    bCtx.fillStyle = '#ffffff';
    bCtx.fillRect(0, y, W, 9);
  }

  nozzleTexCache = {
    map: finalizeTex(cMap, true),
    bump: finalizeTex(cBump, false),
  };
  return nozzleTexCache;
}

/**
 * Ablative PICA tiled texture for heat shields.
 */
export function getHeatShieldTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  if (heatShieldTexCache) return heatShieldTexCache;
  const S = 512;
  const [cMap, ctx] = makeCanvas(S, S);
  const [cBump, bCtx] = makeCanvas(S, S);

  const rad = ctx.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S / 2);
  rad.addColorStop(0, '#3a2b24');
  rad.addColorStop(0.7, '#2a201c');
  rad.addColorStop(1, '#191412');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, S, S);

  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, S, S);

  // Concentric rings + radial tile seams
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2;
  bCtx.strokeStyle = '#252525';
  bCtx.lineWidth = 3;

  for (let r = 36; r < S / 2; r += 38) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    bCtx.stroke();

    const segs = Math.max(8, Math.floor((2 * Math.PI * r) / 48));
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + r * 0.05;
      const x1 = S / 2 + Math.cos(a) * Math.max(0, r - 38);
      const y1 = S / 2 + Math.sin(a) * Math.max(0, r - 38);
      const x2 = S / 2 + Math.cos(a) * r;
      const y2 = S / 2 + Math.sin(a) * r;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      bCtx.beginPath();
      bCtx.moveTo(x1, y1);
      bCtx.lineTo(x2, y2);
      bCtx.stroke();
    }
  }

  heatShieldTexCache = {
    map: finalizeTex(cMap, true),
    bump: finalizeTex(cBump, false),
  };
  return heatShieldTexCache;
}

/**
 * Launchpad concrete apron + soot blast zone + yellow hazard striping.
 */
export function getLaunchpadTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  if (padTexCache) return padTexCache;
  const S = 512;
  const [cMap, ctx] = makeCanvas(S, S);
  const [cBump, bCtx] = makeCanvas(S, S);

  ctx.fillStyle = '#646b75';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  // Concrete aggregate speckle
  for (let i = 0; i < 6000; i++) {
    const x = (i * 89) % S;
    const y = (i * 151) % S;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, 2, 2);
    bCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
    bCtx.fillRect(x, y, 2, 2);
  }

  // Expansion slab grid
  ctx.strokeStyle = 'rgba(20, 25, 32, 0.45)';
  ctx.lineWidth = 2;
  bCtx.strokeStyle = '#303030';
  bCtx.lineWidth = 2;
  for (let i = 0; i <= S; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(S, i);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(i, 0);
    bCtx.lineTo(i, S);
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, i);
    bCtx.lineTo(S, i);
    bCtx.stroke();
  }

  // Central exhaust scorch mark
  const scorch = ctx.createRadialGradient(S / 2, S / 2, 18, S / 2, S / 2, 140);
  scorch.addColorStop(0, 'rgba(15, 16, 18, 0.82)');
  scorch.addColorStop(0.55, 'rgba(30, 32, 36, 0.45)');
  scorch.addColorStop(1, 'rgba(30, 32, 36, 0)');
  ctx.fillStyle = scorch;
  ctx.fillRect(0, 0, S, S);

  // Yellow & black hazard border ring
  ctx.save();
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 10;
  ctx.strokeRect(24, 24, S - 48, S - 48);
  ctx.strokeStyle = '#111827';
  ctx.setLineDash([18, 18]);
  ctx.strokeRect(24, 24, S - 48, S - 48);
  ctx.restore();

  padTexCache = {
    map: finalizeTex(cMap, true),
    bump: finalizeTex(cBump, false),
  };
  return padTexCache;
}

/**
 * VAB Hangar epoxy-concrete floor texture.
 */
export function getHangarFloorTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  if (hangarFloorCache) return hangarFloorCache;
  const S = 512;
  const [cMap, ctx] = makeCanvas(S, S);
  const [cBump, bCtx] = makeCanvas(S, S);

  ctx.fillStyle = '#242b38';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= S; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(S, i);
    ctx.stroke();
  }

  hangarFloorCache = {
    map: finalizeTex(cMap, true, 6, 6),
    bump: finalizeTex(cBump, false, 6, 6),
  };
  return hangarFloorCache;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

export interface PlanetTextureBundle {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  nightLightsMap?: THREE.CanvasTexture;
  cloudsMap?: THREE.CanvasTexture;
}

const planetTexCache = new Map<string, PlanetTextureBundle>();

/**
 * Generates high-detail equirectangular planetary textures synchronized with sampleTerrainHeight().
 */
export function getPlanetTextures(body: CelestialBodyDef): PlanetTextureBundle {
  const existing = planetTexCache.get(body.id);
  if (existing) return existing;

  const isMajor =
    body.id === 'earth' ||
    body.id === 'moon' ||
    body.id === 'mars' ||
    body.id === 'jupiter' ||
    body.id === 'saturn' ||
    body.id === 'uranus' ||
    body.id === 'neptune' ||
    body.id === 'sun';
  const W = isMajor ? 1024 : 512;
  const H = isMajor ? 512 : 256;

  const [cMap, ctx] = makeCanvas(W, H);
  const [cBump, bCtx] = makeCanvas(W, H);
  const [cRough, rCtx] = makeCanvas(W, H);

  const imgColor = ctx.createImageData(W, H);
  const imgBump = bCtx.createImageData(W, H);
  const imgRough = rCtx.createImageData(W, H);

  const baseRgb = hexToRgb(body.palette.base);
  const secRgb = hexToRgb(body.palette.secondary);
  const highRgb = hexToRgb(body.palette.highland);
  const oceanRgb = hexToRgb(body.palette.ocean ?? '#0a3d6b');
  const polarRgb = hexToRgb(body.palette.polar ?? '#f1f5f9');

  let nightLightsMap: THREE.CanvasTexture | undefined;
  let imgNight: ImageData | undefined;
  let cNight: HTMLCanvasElement | undefined;
  let nCtx: CanvasRenderingContext2D | undefined;
  if (body.id === 'earth') {
    [cNight, nCtx] = makeCanvas(W, H);
    imgNight = nCtx.createImageData(W, H);
  }

  for (let py = 0; py < H; py++) {
    // Three.js SphereGeometry UV mapping: v=1 is top (+Y pole), v=0 is bottom (-Y pole)
    // Canvas y=0 corresponds to v=1 (+Y pole), y=H-1 corresponds to v=0 (-Y pole)
    const v = 1 - py / (H - 1);
    const phi = (1 - v) * Math.PI; // 0 at +Y pole, PI at -Y pole
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let px = 0; px < W; px++) {
      // Three.js SphereGeometry phiStart=0: u=0 -> (-1, 0, 0)? Actually standard Three.js SphereGeometry:
      // x = -R * cos(theta) * sin(phi), y = R * cos(phi), z = R * sin(theta) * sin(phi) where theta = u * 2 * PI
      const u = px / (W - 1);
      const theta = u * Math.PI * 2;
      const nx = -sinPhi * Math.cos(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.sin(theta);

      const idx = (py * W + px) * 4;
      let rgb: [number, number, number] = baseRgb;
      let bumpVal = 128;
      let roughVal = 210;

      if (body.id === 'sun') {
        const gran = fbm3D(nx * 14, ny * 14, nz * 14, 4, 7);
        const flare = fbm3D(nx * 4.5, ny * 4.5, nz * 4.5, 3, 21);
        rgb = mixRgb(secRgb, baseRgb, 0.55 + gran * 0.45);
        if (flare > 0.35) rgb = mixRgb(rgb, highRgb, (flare - 0.35) * 1.1);
        bumpVal = 128;
        roughVal = 255;
      } else if (['jupiter', 'saturn', 'uranus', 'neptune'].includes(body.id)) {
        const bandCount =
          body.id === 'saturn' ? 34 : body.id === 'uranus' ? 14 : body.id === 'neptune' ? 20 : 26;
        const seed = body.id.length * 19;
        const turbulence = body.id === 'uranus' ? 0.025 : 0.08;
        const lat =
          ny + fbm3D(nx * 5, ny * 8, nz * 5, 4, seed) * turbulence;
        const bands = Math.sin(lat * bandCount) * 0.5 + 0.5;
        const fine = fbm3D(nx * 12, ny * 20, nz * 12, 3, seed + 17) * 0.25;
        const bandContrast = body.id === 'uranus' ? 0.45 : 1;
        rgb = mixRgb(secRgb, baseRgb, 0.25 + bands * 0.75 * bandContrast + fine);
        if (bands > 0.72) rgb = mixRgb(rgb, highRgb, (bands - 0.72) * 2.2);

        if (body.id === 'jupiter') {
          const dSpot = Math.hypot((nx - 0.75) * 1.4, (ny + 0.34) * 3.1, (nz - 0.55) * 1.4);
          if (dSpot < 0.26) {
            const tSpot = 1 - dSpot / 0.26;
            rgb = mixRgb(rgb, [196, 72, 42], tSpot * 0.9);
          }
        } else if (body.id === 'neptune') {
          const vortex = Math.hypot((nx + 0.22) * 2.2, (ny + 0.18) * 3, (nz - 0.66) * 2.2);
          if (vortex < 0.19) rgb = mixRgb(rgb, secRgb, (1 - vortex / 0.19) * 0.75);
        }
        bumpVal = 128 + Math.round(bands * (body.id === 'uranus' ? 10 : 24));
        roughVal = 220;
      } else if (body.id === 'venus') {
        const swirl = fbm3D(nx * 4 + ny * 1.4, ny * 6, nz * 4, 4, 33);
        rgb = mixRgb(secRgb, highRgb, 0.5 + swirl * 0.5);
        bumpVal = 128;
        roughVal = 225;
      } else if (body.id === 'earth') {
        const h = sampleTerrainHeight(body, nx, ny, nz);
        const lat = Math.abs(ny);
        const micro = noise3D(nx * 28, ny * 28, nz * 28, 12) * 0.5 + 0.5;

        if (h <= 0) {
          // Ocean bathymetry shading
          const depth = Math.min(1, Math.abs(h) / (body.terrainAmplitude * 0.6));
          rgb = mixRgb([28, 118, 168], oceanRgb, depth);
          bumpVal = 128;
          roughVal = 48; // Glossy water specular!
        } else {
          const altNorm = Math.min(1, h / (body.terrainAmplitude * 1.25));
          const desertMask = Math.max(0, 1 - Math.abs(lat - 0.35) * 3.4) * (0.5 + 0.5 * noise3D(nx * 4, ny * 4, nz * 4, 71));
          rgb = mixRgb(baseRgb, secRgb, Math.min(1, desertMask * 1.2 + altNorm * 0.35));
          if (altNorm > 0.58) {
            rgb = mixRgb(rgb, highRgb, (altNorm - 0.58) * 2.1);
          }
          if (altNorm > 0.85) {
            rgb = mixRgb(rgb, polarRgb, (altNorm - 0.85) * 6);
          }
          // Subtle coastal beach
          if (h < 35) {
            rgb = mixRgb([194, 178, 138], rgb, h / 35);
          }
          rgb = mixRgb(rgb, [rgb[0] * 0.88, rgb[1] * 0.88, rgb[2] * 0.88], micro * 0.25);
          bumpVal = Math.min(255, Math.max(128, Math.round(128 + altNorm * 125)));
          roughVal = 215;

          // City lights along populated coastal/temperate zones
          if (imgNight && lat < 0.72 && altNorm < 0.35) {
            const urban = fbm3D(nx * 18, ny * 18, nz * 18, 3, 404);
            const cluster = noise3D(nx * 70, ny * 70, nz * 70, 505);
            if (urban > 0.24 && cluster > 0.28) {
              const intensity = Math.min(1, (urban - 0.24) * 3.2 * (cluster - 0.28) * 3.0);
              imgNight.data[idx] = Math.round(255 * intensity);
              imgNight.data[idx + 1] = Math.round(198 * intensity);
              imgNight.data[idx + 2] = Math.round(115 * intensity);
              imgNight.data[idx + 3] = 255;
            }
          }
        }

        // Polar ice caps
        const iceLat = 0.82 + noise3D(nx * 7, ny * 7, nz * 7, 19) * 0.06;
        if (lat > iceLat) {
          const blend = Math.min(1, (lat - iceLat) / 0.07);
          rgb = mixRgb(rgb, polarRgb, blend);
          roughVal = Math.round(roughVal * (1 - blend) + 140 * blend);
        }
      } else {
        // Rocky worlds / Moons
        const h = sampleTerrainHeight(body, nx, ny, nz);
        const normH = (h / Math.max(1, body.terrainAmplitude)) * 0.5 + 0.5;
        const detail = noise3D(nx * 24, ny * 24, nz * 24, 99) * 0.14;
        const t = Math.max(0, Math.min(1, normH + detail));
        rgb = t < 0.5 ? mixRgb(secRgb, baseRgb, t * 2) : mixRgb(baseRgb, highRgb, (t - 0.5) * 2);

        if (body.palette.polar && Math.abs(ny) > 0.86) {
          const iceT = Math.min(1, (Math.abs(ny) - 0.86) / 0.08);
          rgb = mixRgb(rgb, polarRgb, iceT);
        }
        if (body.id === 'europa') {
          // Reddish ice lineae cracks
          const crack = 1 - Math.abs(noise3D(nx * 9, ny * 9, nz * 9, 303));
          if (crack > 0.91) {
            rgb = mixRgb(rgb, secRgb, (crack - 0.91) * 11);
          }
        }
        bumpVal = Math.min(255, Math.max(0, Math.round(t * 255)));
        roughVal = body.id === 'europa' ? 110 : 235;
      }

      imgColor.data[idx] = rgb[0];
      imgColor.data[idx + 1] = rgb[1];
      imgColor.data[idx + 2] = rgb[2];
      imgColor.data[idx + 3] = 255;

      imgBump.data[idx] = bumpVal;
      imgBump.data[idx + 1] = bumpVal;
      imgBump.data[idx + 2] = bumpVal;
      imgBump.data[idx + 3] = 255;

      imgRough.data[idx] = roughVal;
      imgRough.data[idx + 1] = roughVal;
      imgRough.data[idx + 2] = roughVal;
      imgRough.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgColor, 0, 0);
  bCtx.putImageData(imgBump, 0, 0);
  rCtx.putImageData(imgRough, 0, 0);

  if (cNight && nCtx && imgNight) {
    nCtx.putImageData(imgNight, 0, 0);
    nightLightsMap = finalizeTex(cNight, true);
  }

  // Generate swirling cloud layer for Earth
  let cloudsMap: THREE.CanvasTexture | undefined;
  if (body.id === 'earth') {
    const [cCloud, clCtx] = makeCanvas(W, H);
    const imgCloud = clCtx.createImageData(W, H);
    for (let py = 0; py < H; py++) {
      const v = 1 - py / (H - 1);
      const phi = (1 - v) * Math.PI;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      for (let px = 0; px < W; px++) {
        const u = px / (W - 1);
        const theta = u * Math.PI * 2;
        const nx = -sinPhi * Math.cos(theta);
        const ny = cosPhi;
        const nz = sinPhi * Math.sin(theta);

        // Domain-warped weather swirl
        const w1 = fbm3D(nx * 3.5, ny * 3.5, nz * 3.5, 3, 77);
        const c = fbm3D(nx * 4.5 + w1 * 0.6, ny * 5.2, nz * 4.5 - w1 * 0.6, 4, 111);
        const alpha = Math.max(0, Math.min(255, Math.round((c - 0.08) * 520)));
        const idx = (py * W + px) * 4;
        imgCloud.data[idx] = 255;
        imgCloud.data[idx + 1] = 255;
        imgCloud.data[idx + 2] = 255;
        imgCloud.data[idx + 3] = alpha;
      }
    }
    clCtx.putImageData(imgCloud, 0, 0);
    cloudsMap = finalizeTex(cCloud, true);
  }

  const bundle: PlanetTextureBundle = {
    map: finalizeTex(cMap, true),
    bumpMap: finalizeTex(cBump, false),
    roughnessMap: finalizeTex(cRough, false),
    nightLightsMap,
    cloudsMap,
  };
  planetTexCache.set(body.id, bundle);
  return bundle;
}
