import * as THREE from 'three';
import { PartSkin } from '../types/parts';
import { CelestialBodyDef } from '../types/physics';
import {
  fbm3D,
  getCratersForBody,
  noise3D,
  ridgedFbm3D,
  sampleTerrainHeight,
} from './terrain';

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
      ctx.fillText('ROKET BOX', 72, H * 0.48 + 7);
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

  // Precision landing target concentric bullseye & crosshairs
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 168, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 118, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(S / 2 - 175, S / 2);
  ctx.lineTo(S / 2 - 64, S / 2);
  ctx.moveTo(S / 2 + 64, S / 2);
  ctx.lineTo(S / 2 + 175, S / 2);
  ctx.moveTo(S / 2, S / 2 - 175);
  ctx.lineTo(S / 2, S / 2 - 64);
  ctx.moveTo(S / 2, S / 2 + 64);
  ctx.lineTo(S / 2, S / 2 + 175);
  ctx.stroke();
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
  emissiveMap?: THREE.CanvasTexture;
}

const planetTexCache = new Map<string, PlanetTextureBundle>();
const ringTexCache = new Map<string, THREE.CanvasTexture>();

export function getPlanetaryRingTexture(
  bodyId: 'saturn' | 'uranus' | 'neptune'
): THREE.CanvasTexture {
  const cached = ringTexCache.get(bodyId);
  if (cached) return cached;

  const W = 1024;
  const H = 16;
  const [c, ctx] = makeCanvas(W, H);
  const img = ctx.createImageData(W, H);

  for (let x = 0; x < W; x++) {
    const r = x / (W - 1); // 0 = inner edge, 1 = outer edge
    let rgb: [number, number, number] = [220, 200, 165];
    let alpha = 0;

    if (bodyId === 'saturn') {
      const fine =
        Math.sin(r * 190) * 0.14 +
        Math.sin(r * 420 + 1.3) * 0.08 +
        noise3D(r * 45, 0.2, 0.7, 91) * 0.12;
      if (r < 0.04) {
        alpha = r / 0.04 * 0.22;
        rgb = [138, 126, 110];
      } else if (r < 0.23) {
        // C Ring (crepe faint slate-beige)
        alpha = 0.22 + 0.14 * Math.sin(r * 75) + fine * 0.4;
        rgb = mixRgb([130, 120, 108], [182, 166, 140], r / 0.23);
      } else if (r < 0.62) {
        // B Ring (bright dense icy bands)
        alpha = 0.78 + fine;
        rgb = mixRgb([202, 184, 150], [242, 228, 198], 0.5 + fine * 1.5);
      } else if (r < 0.695) {
        // Cassini Division (sharp dark gap with wispy resonance ringlet)
        const dMid = Math.abs(r - 0.658);
        alpha = dMid < 0.004 ? 0.16 : 0.04;
        rgb = [110, 100, 90];
      } else if (r < 0.915) {
        // A Ring + Encke Gap near 0.855
        if (Math.abs(r - 0.858) < 0.009) {
          alpha = 0.05;
          rgb = [120, 112, 102];
        } else {
          alpha = 0.62 + fine * 0.8;
          rgb = mixRgb([195, 180, 152], [228, 214, 186], 0.5 + fine);
        }
      } else if (r > 0.945 && r < 0.975) {
        // Thin F Ring braid
        const dF = Math.abs(r - 0.96) / 0.015;
        alpha = Math.max(0, 1 - dF * dF) * 0.55;
        rgb = [235, 224, 200];
      }
    } else if (bodyId === 'uranus') {
      // Narrow dark charcoal-icy rings + distinct Epsilon outer ring
      const gaps = [0.22, 0.41, 0.58, 0.72, 0.9];
      for (const g of gaps) {
        const d = Math.abs(r - g);
        const w = g > 0.85 ? 0.032 : 0.016;
        if (d < w) {
          alpha = Math.max(alpha, (1 - d / w) * (g > 0.85 ? 0.65 : 0.35));
        }
      }
      rgb = [175, 218, 225];
    } else {
      // Neptune faint dusty Galle/LeVerrier/Adams rings
      const bands = [0.25, 0.56, 0.88];
      for (const b of bands) {
        const d = Math.abs(r - b);
        if (d < 0.035) alpha = Math.max(alpha, (1 - d / 0.035) * 0.28);
      }
      rgb = [148, 178, 232];
    }

    const aByte = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    for (let y = 0; y < H; y++) {
      const idx = (y * W + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = aByte;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = finalizeTex(c, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  ringTexCache.set(bodyId, tex);
  return tex;
}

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
    body.id === 'venus' ||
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
  const oceanRgb = hexToRgb(body.palette.ocean ?? '#073c6e');
  const polarRgb = hexToRgb(body.palette.polar ?? '#f1f5f9');

  let nightLightsMap: THREE.CanvasTexture | undefined;
  let imgNight: ImageData | undefined;
  let cNight: HTMLCanvasElement | undefined;
  let nCtx: CanvasRenderingContext2D | undefined;
  if (body.id === 'earth') {
    [cNight, nCtx] = makeCanvas(W, H);
    imgNight = nCtx.createImageData(W, H);
  }

  let emissiveMap: THREE.CanvasTexture | undefined;
  let imgEmissive: ImageData | undefined;
  let cEmissive: HTMLCanvasElement | undefined;
  let eCtx: CanvasRenderingContext2D | undefined;
  if (body.id === 'io') {
    [cEmissive, eCtx] = makeCanvas(W, H);
    imgEmissive = eCtx.createImageData(W, H);
  }

  const rayCraters = getCratersForBody(body.id).filter((cr) => cr.hasRays);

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

      const idx = (py * W + px) * 4;
      let rgb: [number, number, number] = baseRgb;
      let bumpVal = 128;
      let roughVal = 210;

      if (body.id === 'sun') {
        const gran = fbm3D(nx * 18, ny * 18, nz * 18, 4, 7);
        const cells = ridgedFbm3D(nx * 24, ny * 24, nz * 24, 3, 13);
        const spots = fbm3D(nx * 4.2, ny * 4.2, nz * 4.2, 3, 29);
        rgb = mixRgb(secRgb, baseRgb, 0.48 + gran * 0.35 + cells * 0.25);
        if (spots > 0.36) rgb = mixRgb(rgb, highRgb, (spots - 0.36) * 1.3);
        if (spots < -0.44 && Math.abs(ny) < 0.45) {
          // Sunspot dark umbra
          rgb = mixRgb(rgb, [85, 22, 5], (-0.44 - spots) * 3.5);
        }
        bumpVal = 128;
        roughVal = 255;
      } else if (['jupiter', 'saturn', 'uranus', 'neptune'].includes(body.id)) {
        const bandCount =
          body.id === 'saturn' ? 38 : body.id === 'uranus' ? 16 : body.id === 'neptune' ? 22 : 28;
        const seed = body.id.length * 19;
        const turbulence = body.id === 'uranus' ? 0.022 : body.id === 'neptune' ? 0.055 : 0.095;
        const vortexWarp = fbm3D(nx * 6, ny * 10, nz * 6, 4, seed + 5) * turbulence;
        const lat = ny + vortexWarp;
        const bands = Math.sin(lat * bandCount + fbm3D(nx * 14, ny * 6, nz * 14, 2, seed + 1) * 0.4) * 0.5 + 0.5;
        const shear = ridgedFbm3D(nx * 16, ny * 26, nz * 16, 3, seed + 17) * 0.26;
        const bandContrast = body.id === 'uranus' ? 0.45 : 1.05;
        rgb = mixRgb(secRgb, baseRgb, 0.2 + bands * 0.72 * bandContrast + shear * 0.4);
        if (bands > 0.68) rgb = mixRgb(rgb, highRgb, (bands - 0.68) * 2.5);

        if (body.id === 'jupiter') {
          // Great Red Spot with bright collar & swirling eyewall
          const dx = nx - 0.74;
          const dy = ny + 0.33;
          const dz = nz - 0.58;
          const dSpot = Math.hypot(dx * 1.4, dy * 3.2, dz * 1.4);
          if (dSpot < 0.28) {
            const normR = dSpot / 0.28;
            const ringSwirl = Math.sin(normR * Math.PI * 3.5 + Math.atan2(dz, dx) * 2) * 0.14;
            const tSpot = Math.max(0, 1 - normR);
            rgb = mixRgb(rgb, [205, 76, 38], Math.min(1, tSpot * 0.95 + ringSwirl * 0.4));
            if (normR < 0.38) rgb = mixRgb(rgb, [168, 45, 22], (1 - normR / 0.38) * 0.65);
          }
          // Bright white festoon plumes along equatorial belt
          const festoon = ridgedFbm3D(nx * 18, ny * 32, nz * 18, 2, 311);
          if (Math.abs(ny) < 0.25 && festoon > 0.62) {
            rgb = mixRgb(rgb, highRgb, (festoon - 0.62) * 2.2);
          }
        } else if (body.id === 'saturn') {
          // North Polar Hexagonal Jet Stream!
          if (ny > 0.76) {
            const ang = Math.atan2(nz, nx);
            const hexR = Math.hypot(nx, nz) * (1 + 0.09 * Math.cos(ang * 6));
            if (hexR < 0.46) {
              rgb = mixRgb(rgb, [120, 134, 128], Math.min(1, (ny - 0.76) * 4.5));
            }
          }
        } else if (body.id === 'neptune') {
          const vortex = Math.hypot((nx + 0.22) * 2.2, (ny + 0.18) * 3.2, (nz - 0.66) * 2.2);
          if (vortex < 0.2) rgb = mixRgb(rgb, [16, 32, 95], (1 - vortex / 0.2) * 0.82);
          // Bright methane cirrus streaks
          const cirrus = ridgedFbm3D(nx * 11, ny * 28, nz * 11, 3, 709);
          if (cirrus > 0.66 && Math.abs(ny) < 0.65) {
            rgb = mixRgb(rgb, [215, 232, 255], (cirrus - 0.66) * 2.4);
          }
        }
        bumpVal = 128 + Math.round(bands * (body.id === 'uranus' ? 12 : 28));
        roughVal = 215;
      } else if (body.id === 'venus') {
        const yChevron = Math.sin((ny * 5 + Math.abs(ny) * 2.5) + Math.atan2(nz, nx) * 0.5) * 0.25;
        const swirl = fbm3D(nx * 4.5 + ny * 1.8, ny * 7.5 + yChevron, nz * 4.5, 4, 33);
        const brightStreak = ridgedFbm3D(nx * 6, ny * 9, nz * 6, 3, 47);
        rgb = mixRgb(secRgb, highRgb, 0.48 + swirl * 0.42 + brightStreak * 0.22);
        bumpVal = 128 + Math.round(brightStreak * 20);
        roughVal = 225;
      } else if (body.id === 'earth') {
        const h = sampleTerrainHeight(body, nx, ny, nz);
        const lat = Math.abs(ny);
        const micro = noise3D(nx * 36, ny * 36, nz * 36, 12) * 0.5 + 0.5;

        if (h <= 0) {
          // Ocean continental shelf & bathymetry shading
          const depth = Math.min(1, Math.abs(h) / (body.terrainAmplitude * 0.55));
          const shelf = Math.max(0, 1 - Math.abs(h) / 90);
          rgb = mixRgb([20, 130, 178], oceanRgb, depth);
          if (shelf > 0) rgb = mixRgb(rgb, [38, 176, 198], shelf * 0.48);
          bumpVal = 128;
          roughVal = 36; // Crisp oceanic specular glint
        } else {
          const altNorm = Math.min(1, h / (body.terrainAmplitude * 1.2));
          const humidity = 0.5 + 0.5 * fbm3D(nx * 4.2, ny * 4.2, nz * 4.2, 3, 71);
          const subtropicalDesert =
            Math.max(0, 1 - Math.abs(lat - 0.34) * 3.1) * (1 - humidity * 0.65);
          const boreal = Math.max(0, Math.min(1, (lat - 0.52) * 3.2));
          // Lush jungle green -> desert ochre -> boreal pine -> rocky alpine -> snow peaks
          rgb = mixRgb([34, 112, 54], baseRgb, 0.5);
          rgb = mixRgb(rgb, [196, 168, 108], Math.min(1, subtropicalDesert * 1.35));
          rgb = mixRgb(rgb, [56, 86, 62], boreal * 0.55);
          rgb = mixRgb(rgb, secRgb, altNorm * 0.45);
          if (altNorm > 0.54) rgb = mixRgb(rgb, highRgb, (altNorm - 0.54) * 2.2);
          if (altNorm > 0.82) rgb = mixRgb(rgb, polarRgb, (altNorm - 0.82) * 5.2);
          if (h < 32) rgb = mixRgb([214, 196, 148], rgb, h / 32);
          rgb = mixRgb(rgb, [rgb[0] * 0.84, rgb[1] * 0.84, rgb[2] * 0.84], micro * 0.28);
          bumpVal = Math.min(255, Math.max(128, Math.round(128 + altNorm * 127)));
          roughVal = 215;

          // Rich night city lights webs
          if (imgNight && lat < 0.74 && altNorm < 0.35) {
            const urban = fbm3D(nx * 20, ny * 20, nz * 20, 3, 404);
            const cluster = noise3D(nx * 78, ny * 78, nz * 78, 505);
            if (urban > 0.2 && cluster > 0.22) {
              const intensity = Math.min(1, (urban - 0.2) * 3.4 * (cluster - 0.22) * 3.2);
              imgNight.data[idx] = Math.round(255 * intensity);
              imgNight.data[idx + 1] = Math.round(202 * intensity);
              imgNight.data[idx + 2] = Math.round(118 * intensity);
              imgNight.data[idx + 3] = 255;
            }
          }
        }

        // Polar ice caps
        const iceLat = 0.81 + noise3D(nx * 9, ny * 9, nz * 9, 19) * 0.06;
        if (lat > iceLat) {
          const blend = Math.min(1, (lat - iceLat) / 0.065);
          rgb = mixRgb(rgb, polarRgb, blend);
          roughVal = Math.round(roughVal * (1 - blend) + 125 * blend);
        }
      } else {
        // Rocky worlds, dwarf planets & moons with signature planetary geology
        const h = sampleTerrainHeight(body, nx, ny, nz);
        const normH = (h / Math.max(1, body.terrainAmplitude)) * 0.5 + 0.5;
        const detail = noise3D(nx * 28, ny * 28, nz * 28, 99) * 0.16;
        const t = Math.max(0, Math.min(1, normH + detail));
        rgb = t < 0.5 ? mixRgb(secRgb, baseRgb, t * 2) : mixRgb(baseRgb, highRgb, (t - 0.5) * 2);

        // Crater ejecta starburst rays (Moon, Mercury, Callisto, Ceres)
        if (rayCraters.length > 0) {
          let rayGlow = 0;
          for (let ci = 0; ci < rayCraters.length; ci++) {
            const cr = rayCraters[ci];
            const d2 = (nx - cr.x) ** 2 + (ny - cr.y) ** 2 + (nz - cr.z) ** 2;
            const maxRay = cr.radius * 4.5;
            if (d2 < maxRay * maxRay && d2 > cr.radius * cr.radius * 0.6) {
              const d = Math.sqrt(d2) / cr.radius;
              const streakNoise = 0.5 + 0.5 * noise3D(
                (nx - cr.x) / Math.max(0.02, Math.sqrt(d2)) * 12,
                (ny - cr.y) / Math.max(0.02, Math.sqrt(d2)) * 12,
                (nz - cr.z) / Math.max(0.02, Math.sqrt(d2)) * 12,
                88 + ci
              );
              const strength = Math.max(0, 1 - d / 4.5) * Math.pow(streakNoise, 2.2) * 0.72;
              rayGlow = Math.max(rayGlow, strength);
            }
          }
          if (rayGlow > 0.02) {
            rgb = mixRgb(rgb, highRgb, rayGlow);
          }
        }

        if (body.id === 'moon') {
          // Dark Lunar Maria basins contrast for vivid Earth-sky visibility
          const mareMask = fbm3D(nx * 2.2, ny * 2.2, nz * 2.2, 3, 55);
          if (mareMask < -0.05) {
            rgb = mixRgb(rgb, [58, 63, 74], Math.min(0.82, (-0.05 - mareMask) * 2.4));
          }
        } else if (body.id === 'mars') {
          // Dark basaltic Syrtis albedo patches & spiral polar ice cap
          const albedoPatch = fbm3D(nx * 2.5, ny * 2.5, nz * 2.5, 4, 211);
          if (albedoPatch < -0.1) {
            rgb = mixRgb(rgb, [86, 36, 22], Math.min(0.7, (-0.1 - albedoPatch) * 2));
          }
          const frost = 0.87 + Math.sin(Math.atan2(nz, nx) * 4 + ny * 35) * 0.02;
          if (Math.abs(ny) > frost) {
            rgb = mixRgb(rgb, polarRgb, Math.min(1, (Math.abs(ny) - frost) * 14));
          }
        } else if (body.id === 'europa') {
          const ridgeA = 1 - Math.abs(noise3D(nx * 10, ny * 10, nz * 10, 303));
          const ridgeB = 1 - Math.abs(noise3D(nx * 15, ny * 15, nz * 15, 319));
          const lineae = Math.max(ridgeA > 0.89 ? (ridgeA - 0.89) * 9 : 0, ridgeB > 0.91 ? (ridgeB - 0.91) * 10 : 0);
          if (lineae > 0) rgb = mixRgb(rgb, [152, 88, 62], Math.min(1, lineae));
        } else if (body.id === 'io') {
          // Vivid sulfur orange/red/yellow + glowing volcanic calderas
          const caldera = fbm3D(nx * 9.5, ny * 9.5, nz * 9.5, 3, 412);
          if (caldera < -0.34) {
            rgb = mixRgb(rgb, [42, 18, 12], (-0.34 - caldera) * 3.5);
            if (imgEmissive && caldera < -0.44) {
              const hot = Math.min(1, (-0.44 - caldera) * 6.5);
              imgEmissive.data[idx] = Math.round(255 * hot);
              imgEmissive.data[idx + 1] = Math.round(115 * hot);
              imgEmissive.data[idx + 2] = Math.round(18 * hot);
              imgEmissive.data[idx + 3] = 255;
            }
          } else if (caldera > 0.25) {
            rgb = mixRgb(rgb, [222, 102, 24], (caldera - 0.25) * 2.2);
          }
        } else if (body.id === 'ganymede') {
          // Bright grooved sulci cutting dark ancient terrain
          const sulci = 1 - Math.abs(noise3D(nx * 8.5, ny * 8.5, nz * 8.5, 519));
          if (sulci > 0.78) rgb = mixRgb(rgb, highRgb, Math.min(0.8, (sulci - 0.78) * 3.5));
        } else if (body.id === 'enceladus') {
          // Bright cyan tiger-stripe cracks in south polar & fractured plains
          const tiger = 1 - Math.abs(noise3D(nx * 12, ny * 12, nz * 12, 617));
          if (tiger > 0.88 && ny < 0.25) {
            rgb = mixRgb(rgb, [56, 189, 248], Math.min(0.95, (tiger - 0.88) * 8));
          }
        } else if (body.id === 'titan') {
          // Hydrocarbon Kraken Mare polar lakes (smooth specular)
          if (h <= 0 || Math.abs(ny) > 0.68) {
            const lake = fbm3D(nx * 6, ny * 6, nz * 6, 3, 731);
            if (lake < -0.18 || h <= 0) {
              rgb = [28, 38, 48];
              roughVal = 42;
            }
          }
        } else if (body.id === 'triton') {
          // Cantaloupe ridges & dark cryo-geyser wind streaks near south pole
          const cantaloupe = ridgedFbm3D(nx * 16, ny * 16, nz * 16, 2, 811);
          rgb = mixRgb(rgb, [238, 224, 228], cantaloupe * 0.35);
          if (ny < -0.3) {
            const plume = noise3D(nx * 14 + nz * 4, ny * 8, nz * 14, 823);
            if (plume > 0.56) rgb = mixRgb(rgb, [54, 46, 52], (plume - 0.56) * 2.2);
          }
        } else if (body.id === 'pluto') {
          // Sputnik Planitia bright nitrogen-ice heart + Cthulhu dark red tholin band
          const dHeart = Math.hypot((nx - 0.75) * 1.4, (ny - 0.08) * 1.7, (nz - 0.62) * 1.4);
          if (dHeart < 0.55) {
            rgb = mixRgb(rgb, [248, 242, 232], Math.min(1, (1 - dHeart / 0.55) * 1.35));
          } else if (ny < 0.1 && ny > -0.38 && nx < 0.25) {
            rgb = mixRgb(rgb, [92, 34, 24], 0.78);
          }
        } else if (body.id === 'charon' && ny > 0.68) {
          // Rusty dark red Mordor Macula north pole
          rgb = mixRgb(rgb, [118, 56, 38], Math.min(0.88, (ny - 0.68) * 3.2));
        } else if (body.palette.polar && Math.abs(ny) > 0.86) {
          const iceT = Math.min(1, (Math.abs(ny) - 0.86) / 0.08);
          rgb = mixRgb(rgb, polarRgb, iceT);
        }

        bumpVal = Math.min(255, Math.max(0, Math.round(t * 255)));
        if (body.id !== 'titan') {
          roughVal = body.id === 'europa' || body.id === 'enceladus' ? 95 : 232;
        }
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
  if (cEmissive && eCtx && imgEmissive) {
    eCtx.putImageData(imgEmissive, 0, 0);
    emissiveMap = finalizeTex(cEmissive, true);
  }

  // Dynamic weather/cloud decks for Earth, Venus, Titan
  let cloudsMap: THREE.CanvasTexture | undefined;
  if (body.id === 'earth' || body.id === 'venus' || body.id === 'titan') {
    const [cCloud, clCtx] = makeCanvas(W, H);
    const imgCloud = clCtx.createImageData(W, H);
    const cloudCol = hexToRgb(body.palette.cloud ?? (body.id === 'venus' ? '#fae3ab' : body.id === 'titan' ? '#e59a3c' : '#ffffff'));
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

        let alpha = 0;
        if (body.id === 'earth') {
          const w1 = fbm3D(nx * 3.5, ny * 3.5, nz * 3.5, 3, 77);
          const belt = Math.sin(ny * 8) * 0.08;
          const c = fbm3D(nx * 4.8 + w1 * 0.68, ny * 5.6 + belt, nz * 4.8 - w1 * 0.68, 4, 111);
          alpha = Math.max(0, Math.min(255, Math.round((c - 0.05) * 540)));
        } else {
          const c = fbm3D(nx * 3.8 + ny * 1.4, ny * 5.0, nz * 3.8, 3, body.id === 'venus' ? 201 : 244);
          alpha = Math.max(95, Math.min(205, Math.round(145 + c * 70)));
        }
        const idx = (py * W + px) * 4;
        imgCloud.data[idx] = cloudCol[0];
        imgCloud.data[idx + 1] = cloudCol[1];
        imgCloud.data[idx + 2] = cloudCol[2];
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
    emissiveMap,
  };
  planetTexCache.set(body.id, bundle);
  return bundle;
}
