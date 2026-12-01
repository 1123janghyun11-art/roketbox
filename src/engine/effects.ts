import * as THREE from 'three';

const PLUME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uVacuum;
  uniform float uThrottle;

  void main() {
    vUv = uv;
    // Tapered expansion with altitude (vacuum flare)
    vec3 pos = position;
    float along = clamp(-pos.y, 0.0, 1.0);
    float flare = mix(1.0 - along * 0.18, 1.0 + along * (1.2 + uVacuum * 1.4), along);
    pos.xz *= flare;

    // Subtle high-frequency exhaust flutter
    float flutter = sin(uTime * 55.0 + pos.y * 12.0) * 0.03 * uThrottle * along;
    pos.x += flutter;
    pos.z += cos(uTime * 48.0 + pos.y * 10.0) * 0.03 * uThrottle * along;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PLUME_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uThrottle;
  uniform float uVacuum;
  uniform vec3 uCoreColor;
  uniform vec3 uOuterColor;
  uniform float uIsIon;

  void main() {
    if (uThrottle <= 0.005) discard;

    // vUv.y = 1 at nozzle exit, 0 at plume tail tip
    float along = 1.0 - vUv.y;

    vec3 viewDir = normalize(vViewPos);
    float facing = abs(dot(normalize(vNormalView), viewDir));
    // Keep a strong baseline so the exhaust remains readable from side-on views.
    float radial = mix(0.76, 1.0, pow(facing, mix(0.9, 1.8, uVacuum)));

    // Mach shock diamonds (strongest at sea level, fading in vacuum)
    float shockWave = pow(max(0.0, cos(along * 28.0 - uTime * 22.0)), 6.0);
    float machDiamonds = shockWave * (1.0 - uVacuum * 0.85) * exp(-along * 2.2) * (1.0 - uIsIon);

    // Longitudinal turbulence
    float turb = 0.85 + 0.15 * sin(along * 45.0 - uTime * 68.0) * cos(vUv.x * 18.0 + uTime * 15.0);

    float fade = pow(max(0.0, 1.0 - along), mix(1.25, 2.2, uVacuum));
    float alpha = radial * fade * turb * clamp(uThrottle * 1.35, 0.0, 1.0);
    alpha += machDiamonds * radial * 0.65 * uThrottle;

    vec3 vacTint = mix(uOuterColor, vec3(0.45, 0.55, 1.0), uVacuum * 0.65);
    vec3 col = mix(vacTint, uCoreColor, clamp(radial * 0.8 + (1.0 - along) * 0.45 + machDiamonds, 0.0, 1.0));
    col *= (1.4 + machDiamonds * 1.6) * (0.6 + 0.6 * uThrottle);

    gl_FragColor = vec4(col, clamp(alpha * 0.92, 0.0, 0.96));
  }
`;

export interface EnginePlumeEffect {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  baseLength: number;
  baseRadius: number;
}

export function createEnginePlume(
  exitRadius: number,
  length: number,
  variant: string
): EnginePlumeEffect {
  const isIon = variant === 'engine_ion';
  const isSrb = variant === 'engine_srb';
  const isVac = variant === 'engine_terrier';

  const coreColor = isIon
    ? new THREE.Color(0x7dd3fc)
    : isSrb
      ? new THREE.Color(0xfffbeb)
      : isVac
        ? new THREE.Color(0xe0e7ff)
        : new THREE.Color(0xffedd5);

  const outerColor = isIon
    ? new THREE.Color(0x0284c7)
    : isSrb
      ? new THREE.Color(0xf97316)
      : isVac
        ? new THREE.Color(0x6366f1)
        : new THREE.Color(0xfb923c);

  const geo = new THREE.CylinderGeometry(exitRadius * 0.85, exitRadius * 0.35, 1.0, 40, 20, true);
  // Shift so top is at y = 0 and extends down to y = -1.0
  geo.translate(0, -0.5, 0);

  const material = new THREE.ShaderMaterial({
    vertexShader: PLUME_VERT,
    fragmentShader: PLUME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 0 },
      uVacuum: { value: 0 },
      uCoreColor: { value: coreColor },
      uOuterColor: { value: outerColor },
      uIsIon: { value: isIon ? 1.0 : 0.0 },
    },
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.visible = false;
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    baseLength: length,
    baseRadius: exitRadius,
  };
}

export function updateEnginePlume(
  plume: EnginePlumeEffect,
  throttle: number,
  atmoDensity: number,
  time: number
) {
  if (throttle <= 0.005) {
    plume.mesh.visible = false;
    plume.material.uniforms.uThrottle.value = 0;
    return;
  }
  plume.mesh.visible = true;
  const vacuum = 1.0 - Math.min(1.0, atmoDensity / 0.6);
  const len = plume.baseLength * (0.45 + 0.75 * throttle) * (1.0 + vacuum * 0.35);
  const radScale = 1.05 + 0.55 * throttle + vacuum * 0.35;
  plume.mesh.scale.set(radScale, len, radScale);

  plume.material.uniforms.uTime.value = time;
  plume.material.uniforms.uThrottle.value = throttle;
  plume.material.uniforms.uVacuum.value = vacuum;
}

const PLASMA_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  uniform float uTime;

  void main() {
    vUv = uv;
    vec3 pos = position;
    pos += normal * sin(pos.x * 6.0 + uTime * 24.0) * 0.025;
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PLASMA_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uIntensity;

  void main() {
    if (uIntensity <= 0.02) discard;
    vec3 viewDir = normalize(vViewPos);
    float rim = 1.0 - abs(dot(normalize(vNormalView), viewDir));
    float streaks = 0.65 + 0.35 * sin(vUv.y * 32.0 - uTime * 35.0) * cos(vUv.x * 24.0 + uTime * 14.0);
    // Concentrate glow at nose cap (vUv.y near 1 -> cap front)
    float front = smoothstep(0.15, 0.92, vUv.y);
    float alpha = front * (0.4 + rim * 0.75) * streaks * uIntensity;
    vec3 hot = mix(vec3(1.0, 0.28, 0.04), vec3(1.0, 0.85, 0.55), clamp(uIntensity * front, 0.0, 1.0));
    gl_FragColor = vec4(hot * 1.8, clamp(alpha * 0.85, 0.0, 0.92));
  }
`;

export function createReentryPlasmaMesh(radius: number): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  // Parabolic bow-shock shell
  const geo = new THREE.SphereGeometry(radius, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const material = new THREE.ShaderMaterial({
    vertexShader: PLASMA_VERT,
    fragmentShader: PLASMA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
    },
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  return { mesh, material };
}

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  sizeStart: number;
  sizeEnd: number;
  color: THREE.Color;
  alphaStart: number;
}

/**
 * Lightweight GPU Points particle pool for launchpad steam, smoke trails, RCS puffs, and fireballs.
 */
export class SpaceParticleSystem {
  public points: THREE.Points;
  private particles: Particle[] = [];
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private maxParticles: number;
  private cursor = 0;

  constructor(maxParticles = 600) {
    this.maxParticles = maxParticles;
    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);
    this.sizes = new Float32Array(maxParticles);

    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        sizeStart: 1,
        sizeEnd: 3,
        color: new THREE.Color(1, 1, 1),
        alphaStart: 1,
      });
      this.positions[i * 3 + 1] = -999999;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));

    const tex = SpaceParticleSystem.makeSoftSprite();
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      uniforms: {
        uMap: { value: tex },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute float size;
        varying vec3 vColor;
        uniform float uPixelRatio;
        void main() {
          vColor = color;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uPixelRatio * (380.0 / max(1.0, -mvPosition.z));
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.02) discard;
          gl_FragColor = vec4(vColor, tex.a * 0.65);
        }
      `,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  private static makeSoftSprite(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.65)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
  }

  public emit(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    sizeStart: number,
    sizeEnd: number,
    maxAge: number
  ) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxParticles;

    p.active = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.maxAge = maxAge;
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.color.setHex(colorHex);
    p.alphaStart = 1;
  }

  public shiftOrigin(delta: THREE.Vector3) {
    for (let i = 0; i < this.maxParticles; i++) {
      if (this.particles[i].active) {
        this.particles[i].pos.sub(delta);
      }
    }
  }

  public update(dt: number) {
    const geo = this.points.geometry;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.sizes[i] = 0;
        continue;
      }
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.sizes[i] = 0;
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - 1.2 * dt));

      const t = p.age / p.maxAge;
      const fade = 1 - t;
      this.positions[i * 3] = p.pos.x;
      this.positions[i * 3 + 1] = p.pos.y;
      this.positions[i * 3 + 2] = p.pos.z;

      this.colors[i * 3] = p.color.r * fade;
      this.colors[i * 3 + 1] = p.color.g * fade;
      this.colors[i * 3 + 2] = p.color.b * fade;

      this.sizes[i] = p.sizeStart + (p.sizeEnd - p.sizeStart) * t;
    }

    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }

  public clear() {
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles[i].active = false;
      this.sizes[i] = 0;
    }
    (this.points.geometry.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
}
