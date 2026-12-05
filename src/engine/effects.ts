import * as THREE from 'three';

const PLUME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uVacuum;
  uniform float uThrottle;
  uniform float uLayer;

  void main() {
    vUv = uv;
    vec3 pos = position;
    float along = clamp(-pos.y, 0.0, 1.0);
    float angle = uv.x * 6.2831853;
    float flare = mix(
      1.0 - along * 0.18,
      1.0 + along * (1.2 + uVacuum * 1.4),
      along
    );
    float turbulence = sin(angle * 5.0 + uTime * 8.0 - along * 17.0) *
      sin(angle * 3.0 - uTime * 5.0 + along * 11.0);
    float edgeFlutter = turbulence * 0.055 * uThrottle * along;
    pos.xz *= flare * (1.0 + edgeFlutter);

    float bend = sin(uTime * 9.0 + along * 7.0) * 0.055 * uThrottle * along;
    pos.x += bend;
    pos.z += cos(uTime * 7.0 + along * 8.0) * 0.045 * uThrottle * along;
    pos.x += sin(uTime * 55.0 + pos.y * 12.0) * 0.012 * uThrottle * along;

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
  uniform float uLayer;

  void main() {
    if (uThrottle <= 0.005) discard;

    // vUv.y = 1 at nozzle exit, 0 at plume tail tip
    float along = 1.0 - vUv.y;

    vec3 viewDir = normalize(vViewPos);
    float facing = abs(dot(normalize(vNormalView), viewDir));
    // Keep a strong baseline so the exhaust remains readable from side-on views.
    float radial = mix(0.76, 1.0, pow(facing, mix(0.9, 1.8, uVacuum)));

    float angle = vUv.x * 6.2831853;
    float turbulence = sin(along * 43.0 - uTime * 36.0 + sin(angle * 4.0) * 2.0) *
      cos(angle * 13.0 + uTime * 4.0 - along * 9.0);
    float striation = 0.82 + 0.18 * turbulence;
    float shockFrequency = mix(36.0, 25.0, uVacuum);
    float shockWave = pow(
      max(0.0, cos(along * shockFrequency - uTime * 17.0)),
      8.0
    );
    float machDiamonds = shockWave * (1.0 - uVacuum * 0.82) *
      exp(-along * 2.0) * (1.0 - uIsIon);
    float vacuumCells = pow(
      max(0.0, cos(along * 20.0 - uTime * 8.0)),
      10.0
    ) * uVacuum * (1.0 - uIsIon);

    float fade = pow(max(0.0, 1.0 - along), mix(1.1, 1.85, uVacuum));
    float flicker = 0.94 + 0.06 * sin(uTime * 31.0 + along * 19.0);
    float throttleGlow = clamp(uThrottle * 1.4, 0.0, 1.0);
    float alpha;
    vec3 col;

    if (uLayer > 0.5) {
      float coreFade = pow(max(0.0, 1.0 - along), 1.35);
      float corePulse = 0.9 + 0.1 * sin(along * 35.0 - uTime * 24.0);
      alpha = radial * coreFade * corePulse * throttleGlow;
      col = mix(uCoreColor, vec3(1.0), (1.0 - uIsIon) * 0.42);
      col *= 1.65 + 0.35 * machDiamonds;
    } else {
      alpha = radial * fade * striation * flicker * throttleGlow;
      alpha += machDiamonds * radial * 0.48 * uThrottle;
      alpha += vacuumCells * radial * 0.2 * uThrottle;
      vec3 vacTint = mix(uOuterColor, vec3(0.45, 0.55, 1.0), uVacuum * 0.65);
      col = mix(
        vacTint,
        uCoreColor,
        clamp(radial * 0.72 + (1.0 - along) * 0.42 + machDiamonds * 0.7, 0.0, 1.0)
      );
      col *= 1.25 + machDiamonds * 1.8 + vacuumCells * 0.45;
    }

    gl_FragColor = vec4(col, clamp(alpha * 0.92, 0.0, uLayer > 0.5 ? 0.98 : 0.94));
  }
`;

export interface EnginePlumeEffect {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  coreMesh: THREE.Mesh;
  coreMaterial: THREE.ShaderMaterial;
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

  const geo = new THREE.CylinderGeometry(
    exitRadius * 0.85,
    exitRadius * 0.35,
    1.0,
    56,
    32,
    true
  );
  geo.translate(0, -0.5, 0);

  const createMaterial = (layer: number) =>
    new THREE.ShaderMaterial({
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
        uLayer: { value: layer },
      },
    });

  const material = createMaterial(0);
  const coreMaterial = createMaterial(1);
  const mesh = new THREE.Mesh(geo, material);
  const coreMesh = new THREE.Mesh(geo, coreMaterial);
  coreMesh.scale.set(0.48, 0.82, 0.48);
  coreMesh.renderOrder = 1;
  mesh.visible = false;
  coreMesh.visible = false;
  mesh.frustumCulled = false;
  coreMesh.frustumCulled = false;

  return {
    mesh,
    material,
    coreMesh,
    coreMaterial,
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
    plume.coreMesh.visible = false;
    plume.material.uniforms.uThrottle.value = 0;
    plume.coreMaterial.uniforms.uThrottle.value = 0;
    return;
  }
  plume.mesh.visible = true;
  plume.coreMesh.visible = true;
  const vacuum = 1.0 - Math.min(1.0, atmoDensity / 0.6);
  const len = plume.baseLength * (0.45 + 0.75 * throttle) * (1.0 + vacuum * 0.35);
  const radScale = 1.05 + 0.55 * throttle + vacuum * 0.35;
  plume.mesh.scale.set(radScale, len, radScale);
  plume.coreMesh.scale.set(radScale * 0.48, len * 0.82, radScale * 0.48);

  plume.material.uniforms.uTime.value = time;
  plume.material.uniforms.uThrottle.value = throttle;
  plume.material.uniforms.uVacuum.value = vacuum;
  plume.coreMaterial.uniforms.uTime.value = time;
  plume.coreMaterial.uniforms.uThrottle.value = throttle;
  plume.coreMaterial.uniforms.uVacuum.value = vacuum;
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
