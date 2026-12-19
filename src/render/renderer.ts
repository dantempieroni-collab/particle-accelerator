/**
 * Renderer WebGL con three.js.
 *
 * Escena 3D (cámara en perspectiva con OrbitControls, estilo juego):
 *   · el plano del acelerador es XZ; Y es la altura (betatrón vertical, inyector
 *     elevado, fragmentos que salen en 3D)
 *   · fondo: quad a pantalla completa con viñeta cálida
 *   · retícula polar + dial de ticks
 *   · guías del acelerador (curva viva, paredes ±apertura, iso-líneas de campo,
 *     rayos radiales, gaps RF, cuadrupolos, línea de inyección); los buffers se
 *     actualizan cada frame desde la LUT de la geometría
 *   · estelas: historia de posiciones por objeto (ring buffer) → LineSegments
 *     con alpha por vértice, en espacio de mundo (sobreviven a zoom/pan)
 *   · cabezas: THREE.Points con shader propio (glow + forma por tipo); miles de
 *     objetos en un solo draw call
 *   · núcleo: quad con gradiente radial en shader + anillo de choque
 *   · post-proceso: UnrealBloomPass
 * Las etiquetas y los números del dial se dibujan en un canvas 2D superpuesto
 * para que el texto quede nítido.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Engine } from '../sim/engine';
import { Geometry } from '../sim/geometry';
import { PState, TStatus, TSTATUS_LABELS } from '../sim/types';
import { buildModel } from './models';
import { OBJECT_KINDS, type ShapeKind } from '../presets/objects';

export type LabelKey = 'inject' | 'focus' | 'accel' | 'impact' | 'decay' | 'objetos';
export const LABEL_KEYS: LabelKey[] = ['inject', 'focus', 'accel', 'impact', 'decay', 'objetos'];

export interface RenderOptions {
  trails: boolean;
  bloom: boolean;
  /** Resolución dinámica: baja la escala interna si cae el FPS. */
  dynamicRes: boolean;
  guides: boolean;
  grid: boolean;
  labels: Record<LabelKey, boolean>;
}

export const DEFAULT_RENDER_OPTIONS: RenderOptions = {
  trails: true,
  bloom: true,
  dynamicRes: true,
  guides: true,
  grid: true,
  labels: { inject: true, focus: true, accel: true, impact: true, decay: true, objetos: true },
};

// Trabajamos en espacio "tal cual" (sin conversión sRGB) para conservar la paleta.
THREE.ColorManagement.enabled = false;

const GOLD = '217,167,74';
const CREAM = '239,227,196';
const C_GOLD = new THREE.Color(217 / 255, 167 / 255, 74 / 255);
const C_CREAM = new THREE.Color(239 / 255, 227 / 255, 196 / 255);

// grupos visuales: tipos 0..6, luego estados especiales
const G_FRAG = OBJECT_KINDS.length;
const G_DEFL = G_FRAG + 1;
const G_COLL = G_FRAG + 2;
const G_STEAM = G_FRAG + 3;
const G_SPARK = G_FRAG + 4;

const GROUP_COLORS: [number, number, number][] = [
  ...OBJECT_KINDS.map((k) => k.color),
  [255, 236, 200], // fragmentos
  [214, 92, 52], // deflectados (óxido)
  [255, 255, 255], // colisión (flash)
  [210, 214, 220], // vapor
  [255, 196, 110], // chispas / secundarias
];
const SHAPE_ID: Record<ShapeKind, number> = { dot: 0, square: 1, diamond: 2, ring: 3, cross: 4 };
/** Color de los fragmentos por tipo: partículas → crema; objetos cotidianos → su propio color. */
const FRAG_COLORS: [number, number, number][] = OBJECT_KINDS.map((k) =>
  k.category === 'everyday'
    ? [k.color[0] * 0.8 + 255 * 0.2, k.color[1] * 0.8 + 236 * 0.2, k.color[2] * 0.8 + 200 * 0.2]
    : [255, 236, 200],
);
const IS_MODEL: boolean[] = OBJECT_KINDS.map((k) => !!k.model);
/** Máximo de instancias por modelo (cubre una prueba de estrés de un solo tipo). */
const MODEL_CAP = 6000;
const GROUP_SHAPES: number[] = [...OBJECT_KINDS.map((k) => SHAPE_ID[k.shape]), 0, 0, 0, 0, 0];
const GROUP_SIZE: number[] = [...OBJECT_KINDS.map((k) => k.size), 0.7, 0.9, 2.6, 1.6, 0.45];

const SMOKE: [number, number, number] = [120, 96, 78];
const MODEL_BASE = 0.85;
/** Objetos redondos que ruedan al desplazarse. */
const ROLLS: boolean[] = OBJECT_KINDS.map((k) => ['apple', 'watermelon', 'ball', 'asteroid'].includes(k.key));

/** Color multiplicador de un blanco según temperatura y estado. */
function targetColor(T: number, ts: number, out: THREE.Color) {
  if (ts === TStatus.CHARRED) {
    out.setRGB(0.13, 0.11, 0.1);
    if (T > 500) out.r += Math.min(1.2, (T - 500) / 800); // brasas
    return;
  }
  // base < 1: las superficies claras iluminadas no pasan el umbral del bloom;
  // sólo brilla lo que está realmente caliente
  let r = MODEL_BASE;
  let g = MODEL_BASE;
  let b = MODEL_BASE;
  if (ts === TStatus.DRY) {
    r = 0.5;
    g = 0.37;
    b = 0.26;
  }
  // incandescencia: rojo oscuro (≈500 °C) → naranja → blanco amarillento (>1500 °C)
  if (T > 450) {
    const k = Math.min(1, (T - 450) / 1300);
    r += k * 3.2;
    g += Math.max(0, k - 0.25) * 2.0;
    b += Math.max(0, k - 0.6) * 1.4;
  } else if (T > 60) {
    // tibio → leve tono rojizo
    const k = (T - 60) / 390;
    g *= 1 - k * 0.25;
    b *= 1 - k * 0.4;
  }
  out.setRGB(r, g, b);
}

/** Longitud de la historia de cada estela (frames de simulación). */
const HIST = 10;
const N = Geometry.N;
const DIAL_TICKS = 180;
const RAYS = 72;
const MAX_DASHES = 96;

// ------------------------------------------------------------------ shaders
const HEAD_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aShape;
  attribute float aAlpha;
  uniform float uScale;
  uniform float uGain;
  varying vec3 vColor;
  varying float vShape;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vShape = aShape;
    vAlpha = aAlpha * uGain;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * uScale / -mv.z, 1.5, 72.0);
  }
`;

const HEAD_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vShape;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = length(p);
    if (d > 1.0) discard;
    float glow = exp(-d * d * 7.0) * 0.5 + exp(-d * d * 30.0) * 0.35;
    float s = 0.22;
    float core;
    if (vShape < 0.5) {
      core = 1.0 - smoothstep(s * 0.7, s * 0.7 + 0.06, d);
    } else if (vShape < 1.5) {
      core = step(max(abs(p.x), abs(p.y)), s);
    } else if (vShape < 2.5) {
      core = step(abs(p.x) / s + abs(p.y) / (s * 1.3), 1.0);
    } else if (vShape < 3.5) {
      core = (1.0 - smoothstep(0.03, 0.07, abs(d - s * 1.1))) + step(d, s * 0.4);
    } else {
      core = step(min(abs(p.x), abs(p.y)), 0.04) * step(max(abs(p.x), abs(p.y)), s);
    }
    vec3 c = vColor * glow + min(vColor + 0.16, vec3(1.0)) * core;
    gl_FragColor = vec4(c * vAlpha, 1.0);
  }
`;

const CORE_FRAG = /* glsl */ `
  uniform float uFlash;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0; // 0 centro → 1 borde
    vec3 c0 = vec3(1.0, 0.98, 0.925);
    vec3 c1 = vec3(1.0, 0.886, 0.627) * 0.9;
    vec3 c2 = vec3(0.94, 0.667, 0.275) * (0.26 + min(uFlash, 2.0) * 0.06);
    vec3 c3 = vec3(0.627, 0.392, 0.118) * 0.06;
    vec3 c;
    if (d < 0.08) c = mix(c0, c1, d / 0.08);
    else if (d < 0.25) c = mix(c1, c2, (d - 0.08) / 0.17);
    else if (d < 0.6) c = mix(c2, c3, (d - 0.25) / 0.35);
    else c = mix(c3, vec3(0.0), clamp((d - 0.6) / 0.4, 0.0, 1.0));
    gl_FragColor = vec4(c, 1.0);
  }
`;

const UV_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BG_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BG_FRAG = /* glsl */ `
  uniform vec2 uRes;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * uRes;
    float d = length(p) / (max(uRes.x, uRes.y) * 0.7);
    vec3 base = vec3(5.0, 5.0, 4.0) / 255.0;
    vec3 warm = vec3(40.0, 30.0, 14.0) / 255.0;
    gl_FragColor = vec4(base + warm * 0.35 * (1.0 - clamp(d, 0.0, 1.0)), 1.0);
  }
`;

// ------------------------------------------------------------------ helpers
function lineMat(color: THREE.Color, opacity: number) {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

function dynAttr(array: Float32Array, itemSize: number) {
  const a = new THREE.BufferAttribute(array, itemSize);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

function makeLine(points: number, color: THREE.Color, opacity: number, order: number) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', dynAttr(new Float32Array(points * 3), 3));
  const line = new THREE.Line(geo, lineMat(color, opacity));
  line.frustumCulled = false;
  line.renderOrder = order;
  return line;
}

function makeSegments(maxSegments: number, color: THREE.Color, opacity: number, order: number, vertexAlpha = false) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', dynAttr(new Float32Array(maxSegments * 2 * 3), 3));
  if (vertexAlpha) geo.setAttribute('color', dynAttr(new Float32Array(maxSegments * 2 * 4), 4));
  const mat = lineMat(color, opacity);
  if (vertexAlpha) mat.vertexColors = true;
  const seg = new THREE.LineSegments(geo, mat);
  seg.frustumCulled = false;
  seg.renderOrder = order;
  return seg;
}

function posArray(obj: THREE.Line | THREE.LineSegments | THREE.Points): Float32Array {
  return (obj.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
}

function touch(obj: THREE.Object3D & { geometry: THREE.BufferGeometry }, count: number, ...names: string[]) {
  for (const n of names.length ? names : ['position']) {
    const a = obj.geometry.getAttribute(n) as THREE.BufferAttribute;
    a.clearUpdateRanges();
    a.addUpdateRange(0, count * a.itemSize);
    a.needsUpdate = true;
  }
  obj.geometry.setDrawRange(0, count);
}

// ------------------------------------------------------------------ renderer
export class Renderer {
  options: RenderOptions = structuredClone(DEFAULT_RENDER_OPTIONS);
  /** Escala interna de resolución (0.5–1), controlada por la resolución dinámica. */
  resolutionScale = 1;

  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.PerspectiveCamera(50, 1, 5, 30000);
  readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly octx: CanvasRenderingContext2D;

  private readonly world = new THREE.Group();
  private readonly gridGroup = new THREE.Group();
  private readonly guideGroup = new THREE.Group();

  private readonly bg: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly dial: THREE.LineSegments;
  private readonly dialRing: THREE.Line;
  private readonly path: THREE.Line;
  private readonly wallIn: THREE.Line;
  private readonly wallOut: THREE.Line;
  private readonly iso: THREE.Line[] = [];
  private readonly rays: THREE.LineSegments;
  private readonly gaps: THREE.LineSegments;
  private readonly quads: THREE.Points;
  private readonly pillars: THREE.LineSegments;
  private readonly railUp: THREE.Line;
  private readonly railDown: THREE.Line;
  private readonly beam: THREE.LineSegments;
  private readonly inject: THREE.LineSegments;
  private readonly trails: THREE.LineSegments;
  private readonly heads: THREE.Points;
  private readonly headMat: THREE.ShaderMaterial;
  private readonly core: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly shock: THREE.Line;

  // historia de estelas
  private readonly hx: Float32Array;
  private readonly hy: Float32Array;
  private readonly hz: Float32Array;
  private readonly lastGen: Uint32Array;
  private head = 0;
  private lastSimTime = -1;
  private resetHistory = true;

  private cssW = 1;
  private cssH = 1;
  private pixelRatio = 1;
  private t = 0;
  private lastDialR = -1;
  private readonly tmp = new THREE.Vector3();
  /** Una InstancedMesh por tipo de objeto cotidiano (índice = id de tipo). */
  private readonly models: (THREE.InstancedMesh | null)[] = [];
  private readonly modelMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.55,
    metalness: 0.1,
    emissive: new THREE.Color(0x1a140a),
  });
  private readonly coreLight = new THREE.PointLight(0xffd59a, 3, 0, 0);
  private readonly mtx = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly col = new THREE.Color();
  private readonly euler = new THREE.Euler();
  private readonly scl = new THREE.Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly overlay: HTMLCanvasElement,
    capacity: number,
  ) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.setClearColor(0x050504, 1);
    this.octx = overlay.getContext('2d')!;

    // motor (x, y, z=altura) → three (x, altura, y)
    this.scene.add(this.world);
    this.controls = new OrbitControls(this.cam, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 90;
    this.controls.maxDistance = 4200;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.zoomToCursor = true;
    this.resetView();
    this.world.add(this.gridGroup, this.guideGroup);

    // fondo
    this.bg = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: BG_VERT,
        fragmentShader: BG_FRAG,
        uniforms: { uRes: { value: new THREE.Vector2(1, 1) } },
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.bg.frustumCulled = false;
    this.bg.renderOrder = -100;
    this.scene.add(this.bg);

    // retícula polar estática
    const gridPts: number[] = [];
    for (let r = 100; r <= 1000; r += 100) {
      for (let k = 0; k < 128; k++) {
        const a0 = (k / 128) * Math.PI * 2;
        const a1 = ((k + 1) / 128) * Math.PI * 2;
        gridPts.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r);
      }
    }
    gridPts.push(-1100, 0, 0, 1100, 0, 0, 0, 0, -1100, 0, 0, 1100);
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    const grid = new THREE.LineSegments(gridGeo, lineMat(C_GOLD, 0.06));
    grid.renderOrder = -50;
    this.dial = makeSegments(DIAL_TICKS, C_GOLD, 0.22, -49);
    this.dialRing = makeLine(129, C_GOLD, 0.1, -49);
    this.gridGroup.add(grid, this.dial, this.dialRing);

    // guías
    this.rays = makeSegments(RAYS, new THREE.Color(1, 1, 1), 1, -40, true);
    for (let k = 0; k < 4; k++) {
      const l = makeLine(N + 1, C_GOLD, 0.08, -39);
      this.iso.push(l);
      this.guideGroup.add(l);
    }
    this.wallIn = makeLine(N + 1, C_GOLD, 0.28, -38);
    this.wallOut = makeLine(N + 1, C_GOLD, 0.28, -38);
    this.path = makeLine(N + 1, C_GOLD, 0.8, -37);
    this.railUp = makeLine(N + 1, C_GOLD, 0.16, -38);
    this.railDown = makeLine(N + 1, C_GOLD, 0.16, -38);
    this.pillars = makeSegments(12, C_GOLD, 0.35, -38);
    this.beam = makeSegments(2, new THREE.Color(1, 1, 1), 1, 19, true);
    this.gaps = makeSegments(8, C_CREAM, 0.8, -36);
    this.inject = makeSegments(MAX_DASHES, C_GOLD, 0.35, -36);
    const qGeo = new THREE.BufferGeometry();
    qGeo.setAttribute('position', dynAttr(new Float32Array(12 * 3), 3));
    this.quads = new THREE.Points(
      qGeo,
      new THREE.PointsMaterial({ color: C_GOLD, size: 4, sizeAttenuation: false, transparent: true, opacity: 0.6, depthTest: false }),
    );
    this.quads.frustumCulled = false;
    this.guideGroup.add(this.rays, this.wallIn, this.wallOut, this.path, this.railUp, this.railDown, this.pillars, this.gaps, this.inject, this.quads);

    // estelas
    this.hx = new Float32Array(HIST * capacity);
    this.hy = new Float32Array(HIST * capacity);
    this.hz = new Float32Array(HIST * capacity);
    this.lastGen = new Uint32Array(capacity);
    this.trails = makeSegments(capacity * (HIST - 1), new THREE.Color(1, 1, 1), 1, 0, true);
    this.world.add(this.trails);

    // cabezas
    const hGeo = new THREE.BufferGeometry();
    hGeo.setAttribute('position', dynAttr(new Float32Array(capacity * 3), 3));
    hGeo.setAttribute('aColor', dynAttr(new Float32Array(capacity * 3), 3));
    hGeo.setAttribute('aSize', dynAttr(new Float32Array(capacity), 1));
    hGeo.setAttribute('aShape', dynAttr(new Float32Array(capacity), 1));
    hGeo.setAttribute('aAlpha', dynAttr(new Float32Array(capacity), 1));
    this.headMat = new THREE.ShaderMaterial({
      vertexShader: HEAD_VERT,
      fragmentShader: HEAD_FRAG,
      uniforms: { uScale: { value: 1 }, uGain: { value: 1 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.heads = new THREE.Points(hGeo, this.headMat);
    this.heads.frustumCulled = false;
    this.heads.renderOrder = 10;
    this.world.add(this.heads);

    // objetos cotidianos: modelos low-poly instanciados, iluminados por el núcleo
    for (const k of OBJECT_KINDS) {
      if (!k.model) {
        this.models.push(null);
        continue;
      }
      const mesh = new THREE.InstancedMesh(buildModel(k.model), this.modelMat, MODEL_CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // color por instancia: temperatura, carbonizado, incandescencia
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.models.push(mesh);
      this.world.add(mesh);
    }
    this.scene.add(new THREE.HemisphereLight(0xfff0d8, 0x2a1d0c, 1.6));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.4);
    sun.position.set(300, 800, 400);
    this.scene.add(sun, this.coreLight);

    // núcleo
    this.core = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: CORE_FRAG,
        uniforms: { uFlash: { value: 0 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.core.renderOrder = 20;
    const shockPts: number[] = [];
    for (let k = 0; k <= 96; k++) {
      const a = (k / 96) * Math.PI * 2;
      shockPts.push(Math.cos(a), 0, Math.sin(a));
    }
    const shockGeo = new THREE.BufferGeometry();
    shockGeo.setAttribute('position', new THREE.Float32BufferAttribute(shockPts, 3));
    this.shock = new THREE.Line(shockGeo, lineMat(C_CREAM, 0));
    this.shock.renderOrder = 21;
    this.world.add(this.core, this.shock, this.beam);

    // post-proceso
    this.composer = new EffectComposer(this.gl);
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.4, 0.55);
    this.composer.addPass(this.bloom);
  }

  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.controls.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.gl.dispose();
  }

  clearTrails() {
    this.resetHistory = true;
  }

  // ------------------------------------------------------------- viewport
  private resize() {
    const cssW = Math.max(1, this.canvas.clientWidth);
    const cssH = Math.max(1, this.canvas.clientHeight);
    // en táctiles se limita a 1.5× para cuidar GPU y batería
    const maxPr = window.matchMedia('(pointer: coarse)').matches ? 1.5 : 2;
    const pr = Math.min(window.devicePixelRatio || 1, maxPr) * (this.options.dynamicRes ? this.resolutionScale : 1);
    if (cssW === this.cssW && cssH === this.cssH && pr === this.pixelRatio) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.pixelRatio = pr;
    this.gl.setPixelRatio(pr);
    this.gl.setSize(cssW, cssH, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(cssW, cssH);
    this.bg.material.uniforms.uRes.value.set(cssW, cssH);
    const odpr = Math.min(window.devicePixelRatio || 1, 2);
    this.overlay.width = Math.floor(cssW * odpr);
    this.overlay.height = Math.floor(cssH * odpr);
  }

  /** Vista inicial: tres cuartos, mirando al núcleo. */
  resetView() {
    const k = Renderer.fit(this.cssW / this.cssH);
    this.cam.position.set(0, 560 * k, 760 * k);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  /** En pantallas verticales (móvil) la cámara se aleja para que el anillo quepa a lo ancho. */
  private static fit(aspect: number) {
    return Math.max(1, 0.8 / Math.max(aspect, 0.1));
  }

  private updateCamera() {
    const aspect = this.cssW / this.cssH;
    if (this.cam.aspect !== aspect) {
      // al rotar el teléfono se reajusta la distancia conservando la dirección de la vista
      const ratio = Renderer.fit(aspect) / Renderer.fit(this.cam.aspect);
      if (ratio !== 1) {
        const off = this.tmp.copy(this.cam.position).sub(this.controls.target).multiplyScalar(ratio);
        this.cam.position.copy(this.controls.target).add(off);
      }
      this.cam.aspect = aspect;
      this.cam.updateProjectionMatrix();
    }
    this.controls.update();
  }

  /** Mundo del motor (x, y, altura) → píxeles CSS; null si queda detrás de la cámara. */
  worldToScreen(wx: number, wy: number, wz = 0): [number, number] | null {
    const v = this.tmp.set(wx, wz, wy).project(this.cam);
    if (v.z > 1 || v.z < -1) return null;
    return [((v.x + 1) / 2) * this.cssW, ((1 - v.y) / 2) * this.cssH];
  }

  // ---------------------------------------------------------------- frame
  render(engine: Engine, realDt: number) {
    this.resize();
    this.updateCamera();
    this.t += realDt;
    const o = this.options;

    this.gridGroup.visible = o.grid;
    this.guideGroup.visible = o.guides;
    if (o.grid) this.updateDial(engine);
    if (o.guides) this.updateGuides(engine);

    this.updateHistory(engine);
    this.trails.visible = o.trails;
    if (o.trails) this.updateTrails(engine);
    this.updateHeads(engine);
    this.updateModels(engine);
    this.updateCore(engine);

    this.bloom.enabled = o.bloom;
    this.bloom.strength = 0.7 * Math.min(1, Math.max(0.45, Math.sqrt(800 / Math.max(engine.alive, 1))));
    this.composer.render(realDt);
    this.drawOverlay(engine);
  }

  private updateDial(engine: Engine) {
    const R = engine.geom.R;
    const dialR = Math.max(R * 1.55, 260);
    if (Math.abs(dialR - this.lastDialR) < 0.25) return;
    this.lastDialR = dialR;
    const p = posArray(this.dial);
    for (let k = 0; k < DIAL_TICKS; k++) {
      const a = (k / DIAL_TICKS) * Math.PI * 2;
      const len = k % 15 === 0 ? 16 : k % 5 === 0 ? 9 : 4;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      p.set([c * dialR, 0, sn * dialR, c * (dialR + len), 0, sn * (dialR + len)], k * 6);
    }
    touch(this.dial, DIAL_TICKS * 2);
    const r = posArray(this.dialRing);
    for (let k = 0; k <= 128; k++) {
      const a = (k / 128) * Math.PI * 2;
      r[k * 3] = Math.cos(a) * dialR;
      r[k * 3 + 2] = Math.sin(a) * dialR;
    }
    touch(this.dialRing, 129);
  }

  private tracePath(engine: Engine, line: THREE.Line, offset: number, k = 1, h = 0) {
    const g = engine.geom;
    const p = posArray(line);
    for (let i = 0; i <= N; i++) {
      p[i * 3] = (g.x[i] + g.nx[i] * offset) * k;
      p[i * 3 + 1] = h;
      p[i * 3 + 2] = (g.y[i] + g.ny[i] * offset) * k;
    }
    touch(line, N + 1);
  }

  private updateGuides(engine: Engine) {
    const g = engine.geom;

    // rayos radiales (gradiente por vértice: crema en el centro → oro transparente)
    const rp = posArray(this.rays);
    const rc = (this.rays.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    for (let k = 0; k < RAYS; k++) {
      const i = Math.floor((k / RAYS) * N);
      const flick = 0.75 + 0.25 * Math.sin(this.t * 1.7 + k * 2.3);
      rp.set([g.x[i] * 0.04, 0, g.y[i] * 0.04, g.x[i] * flick, 0, g.y[i] * flick], k * 6);
      rc.set([C_CREAM.r, C_CREAM.g, C_CREAM.b, 0.3, C_GOLD.r, C_GOLD.g, C_GOLD.b, 0.0], k * 8);
    }
    touch(this.rays, RAYS * 2, 'position', 'color');

    [0.35, 0.6, 0.82, 1.22].forEach((k, j) => this.tracePath(engine, this.iso[j], 0, k));
    this.tracePath(engine, this.wallIn, -g.aperture);
    this.tracePath(engine, this.wallOut, g.aperture);
    this.tracePath(engine, this.path, 0);
    // carriles superior/inferior: la guía es un tubo
    this.tracePath(engine, this.railUp, 0, 1, g.aperture * 0.8);
    this.tracePath(engine, this.railDown, 0, 1, -g.aperture * 0.8);

    // gaps RF pulsando con la onda
    const rf = 0.5 + 0.5 * Math.sin(engine.time * Math.PI * 2 * Math.min(g.f, 6) * 0.35 + g.phase);
    (this.gaps.material as THREE.LineBasicMaterial).opacity = 0.35 + 0.55 * rf * g.A;
    const gp = posArray(this.gaps);
    const gaps = engine.gapPositions();
    gaps.forEach((sPos, k) => {
      g.sample(sPos);
      const a = g.aperture * 1.6;
      gp.set([g.sx - g.snx * a, 0, g.sy - g.sny * a, g.sx + g.snx * a, 0, g.sy + g.sny * a], k * 6);
    });
    touch(this.gaps, gaps.length * 2);

    // cuadrupolos
    const qp = posArray(this.quads);
    const pp = posArray(this.pillars);
    const ph = g.aperture * 0.8;
    for (let k = 0; k < 12; k++) {
      g.sample(k / 12 + 1 / 24);
      qp[k * 3] = g.sx;
      qp[k * 3 + 1] = 0;
      qp[k * 3 + 2] = g.sy;
      pp.set([g.sx, -ph, g.sy, g.sx, ph, g.sy], k * 6);
    }
    touch(this.quads, 12);
    touch(this.pillars, 24);

    // línea de inyección discontinua desde el inyector elevado
    g.sample(0);
    const src = [g.sx + g.snx * g.R * 0.85, g.R * 0.4, g.sy + g.sny * g.R * 0.85];
    const dst = [g.sx, 0, g.sy];
    const n = 28;
    const ip = posArray(this.inject);
    for (let k = 0; k < n; k++) {
      const a = k / n;
      const b = (k + 0.5) / n;
      ip.set(
        [
          src[0] + (dst[0] - src[0]) * a, src[1] + (dst[1] - src[1]) * a, src[2] + (dst[2] - src[2]) * a,
          src[0] + (dst[0] - src[0]) * b, src[1] + (dst[1] - src[1]) * b, src[2] + (dst[2] - src[2]) * b,
        ],
        k * 6,
      );
    }
    touch(this.inject, n * 2);
  }

  private updateHistory(engine: Engine) {
    const cap = engine.capacity;
    const { x, y, z, state, gen } = engine;
    const { hx, hy, hz, lastGen } = this;
    const advanced = engine.time !== this.lastSimTime;
    this.lastSimTime = engine.time;
    if (advanced) this.head = (this.head + 1) % HIST;
    const h = this.head;
    for (let i = 0; i < cap; i++) {
      if (state[i] === PState.DEAD) continue;
      if (this.resetHistory || lastGen[i] !== gen[i]) {
        lastGen[i] = gen[i];
        for (let k = 0; k < HIST; k++) {
          hx[k * cap + i] = x[i];
          hy[k * cap + i] = y[i];
          hz[k * cap + i] = z[i];
        }
      } else if (advanced) {
        hx[h * cap + i] = x[i];
        hy[h * cap + i] = y[i];
        hz[h * cap + i] = z[i];
      }
    }
    this.resetHistory = false;
  }

  private group(engine: Engine, i: number) {
    const st = engine.state[i];
    switch (st) {
      case PState.FRAGMENT: return G_FRAG;
      case PState.DEFLECTED: return G_DEFL;
      case PState.COLLIDED: return G_COLL;
      case PState.STEAM: return G_STEAM;
      case PState.SPARK: return G_SPARK;
      default: return engine.kind[i];
    }
  }

  private visible(engine: Engine, i: number) {
    const st = engine.state[i];
    return st !== PState.DEAD && !(st === PState.INJECT && engine.age[i] < 0);
  }

  private updateTrails(engine: Engine) {
    const cap = engine.capacity;
    const { hx, hy, hz } = this;
    const pos = posArray(this.trails);
    const col = (this.trails.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    const h = this.head;
    // muchas estelas se solapan sobre la misma banda: el alpha cae con la densidad
    const fadeK = Math.min(1, Math.max(0.03, Math.pow(250 / Math.max(engine.alive, 1), 0.8)));
    let v = 0;
    for (let i = 0; i < cap; i++) {
      if (!this.visible(engine, i)) continue;
      const st = engine.state[i];
      if (st === PState.STEAM || (st === PState.TARGET && Math.abs(engine.vx[i]) < 0.5)) continue;
      const grp = this.group(engine, i);
      const [r, g, b] = grp === G_FRAG ? FRAG_COLORS[engine.kind[i]] : GROUP_COLORS[grp];
      let base = (grp === G_FRAG ? 0.6 : grp === G_SPARK ? 0.9 : 0.45) * fadeK;
      if (grp === G_FRAG || grp === G_DEFL || grp === G_SPARK) base *= Math.min(1, engine.life[i] * 1.2);
      // los objetos con modelo 3D llevan una estela más tenue para no taparlos
      if (grp !== G_FRAG && IS_MODEL[engine.kind[i]]) base *= 0.3;
      for (let k = 0; k < HIST - 1; k++) {
        const ia = ((h - k + HIST) % HIST) * cap + i;
        const ib = ((h - k - 1 + HIST) % HIST) * cap + i;
        const ax = hx[ia];
        const ay = hy[ia];
        const bx = hx[ib];
        const by = hy[ib];
        const dx = ax - bx;
        const dy = ay - by;
        if (dx * dx + dy * dy > 250000) break;
        const a0 = base * (1 - k / (HIST - 1));
        const a1 = base * (1 - (k + 1) / (HIST - 1));
        let p = v * 3;
        pos[p] = ax; pos[p + 1] = hz[ia]; pos[p + 2] = ay;
        pos[p + 3] = bx; pos[p + 4] = hz[ib]; pos[p + 5] = by;
        p = v * 4;
        col[p] = r / 255; col[p + 1] = g / 255; col[p + 2] = b / 255; col[p + 3] = a0;
        col[p + 4] = r / 255; col[p + 5] = g / 255; col[p + 6] = b / 255; col[p + 7] = a1;
        v += 2;
      }
    }
    touch(this.trails, v, 'position', 'color');
  }

  private updateModels(engine: Engine) {
    const counts = new Int32Array(this.models.length);
    const cap = engine.capacity;
    const { state, kind, age, life, x, y, z } = engine;
    for (let i = 0; i < cap; i++) {
      const k = kind[i];
      const mesh = this.models[k];
      if (!mesh || !this.visible(engine, i)) continue;
      const st = state[i];
      if (st === PState.FRAGMENT) continue;
      if (st === PState.STEAM || st === PState.SPARK) continue;
      const n = counts[k];
      if (n >= MODEL_CAP) continue;
      let sc = OBJECT_KINDS[k].modelSize ?? 12;
      if (st === PState.TARGET || st === PState.INJECT) {
        // orientado según el tubo (y según su marcha); lo redondo rueda
        let yaw = (i % 61) * 0.103;
        let roll = 0;
        if (st === PState.TARGET) {
          const g = engine.geom;
          g.sample(engine.s[i]);
          yaw = Math.atan2(-g.snx, -g.sny) + (engine.vx[i] < 0 ? Math.PI : 0) + ((i % 5) - 2) * 0.08;
          if (ROLLS[k]) roll = -(engine.s[i] * g.length) / (sc * 0.5);
        }
        this.euler.set(0, yaw, roll, 'YXZ');
        this.quat.setFromEuler(this.euler);
        const ts = engine.tstatus[i];
        if (st === PState.TARGET && ts === TStatus.MELTED) this.scl.set(sc * 1.35, sc * 0.32, sc * 1.35);
        else if (st === PState.TARGET && ts === TStatus.DRY) this.scl.set(sc * 0.85, sc * 0.8, sc * 0.85);
        else this.scl.set(sc, sc, sc);
        targetColor(st === PState.TARGET ? engine.temp[i] : 20, st === PState.TARGET ? ts : 0, this.col);
      } else {
        // giro propio de cada objeto, distinto por slot
        const a = Math.max(0, age[i]) + (i % 97) * 0.37;
        const spin = 0.6 + (i % 5) * 0.25;
        this.euler.set(a * spin * 0.9 + i, a * spin * 1.3 + i * 0.5, a * spin * 0.6, "XYZ");
        this.quat.setFromEuler(this.euler);
        if (st === PState.DEFLECTED) sc *= Math.min(1, life[i] * 0.9);
        else if (st === PState.COLLIDED) sc *= 1.25;
        this.scl.set(sc, sc, sc);
        this.col.setRGB(MODEL_BASE, MODEL_BASE, MODEL_BASE);
      }
      mesh.setColorAt(n, this.col);
      this.tmp.set(x[i], z[i], y[i]);
      this.mtx.compose(this.tmp, this.quat, this.scl);
      mesh.setMatrixAt(n, this.mtx);
      counts[k] = n + 1;
    }
    for (let k = 0; k < this.models.length; k++) {
      const mesh = this.models[k];
      if (!mesh) continue;
      mesh.count = counts[k];
      if (counts[k]) {
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, counts[k] * 16);
        mesh.instanceMatrix.needsUpdate = true;
        const ic = mesh.instanceColor!;
        ic.clearUpdateRanges();
        ic.addUpdateRange(0, counts[k] * 3);
        ic.needsUpdate = true;
      }
    }
    this.coreLight.intensity = 1.2 + Math.min(engine.coreFlash, 4) * 0.5;
  }

  private updateHeads(engine: Engine) {
    const cap = engine.capacity;
    const geo = this.heads.geometry;
    const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const col = (geo.getAttribute('aColor') as THREE.BufferAttribute).array as Float32Array;
    const size = (geo.getAttribute('aSize') as THREE.BufferAttribute).array as Float32Array;
    const shape = (geo.getAttribute('aShape') as THREE.BufferAttribute).array as Float32Array;
    const alpha = (geo.getAttribute('aAlpha') as THREE.BufferAttribute).array as Float32Array;
    const density = Math.max(0.5, 1 - engine.alive / 12000);
    let n = 0;
    for (let i = 0; i < cap; i++) {
      if (!this.visible(engine, i)) continue;
      const grp = this.group(engine, i);
      // los objetos cotidianos se dibujan como modelo 3D (salvo fragmentos y el flash de choque)
      if (IS_MODEL[engine.kind[i]] && grp < G_FRAG) continue;
      const smoke = grp === G_STEAM && engine.m[i] < 0;
      const c = grp === G_FRAG ? FRAG_COLORS[engine.kind[i]] : smoke ? SMOKE : GROUP_COLORS[grp];
      pos[n * 3] = engine.x[i];
      pos[n * 3 + 1] = engine.z[i];
      pos[n * 3 + 2] = engine.y[i];
      col[n * 3] = c[0] / 255;
      col[n * 3 + 1] = c[1] / 255;
      col[n * 3 + 2] = c[2] / 255;
      size[n] = 8 * GROUP_SIZE[grp] * density;
      shape[n] = GROUP_SHAPES[grp];
      alpha[n] =
        grp === G_STEAM
          ? Math.min(1, engine.life[i]) * (smoke ? 0.35 : 0.22)
          : grp === G_FRAG || grp === G_DEFL || grp === G_SPARK
            ? Math.min(1, engine.life[i] * 1.2)
            : 1;
      if (grp === G_STEAM) size[n] *= 1 + engine.age[i] * 1.5;
      n++;
    }
    touch(this.heads, n, 'position', 'aColor', 'aSize', 'aShape', 'aAlpha');
    // tamaño en mundo → píxeles de framebuffer según la proyección
    const fov = (this.cam.fov * Math.PI) / 180;
    this.headMat.uniforms.uScale.value = (this.cssH * this.pixelRatio) / (2 * Math.tan(fov / 2));
    // ganancia por densidad: evita que miles de glows aditivos saturen a blanco
    this.headMat.uniforms.uGain.value = Math.min(1, Math.max(0.09, Math.sqrt(220 / Math.max(n, 1))));
  }

  private updateCore(engine: Engine) {
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 2.1);
    const flash = engine.coreFlash;
    const r = 18 + pulse * 3 + Math.sqrt(flash) * 9;
    this.core.scale.set(r * 10, r * 10, 1);
    this.core.quaternion.copy(this.cam.quaternion); // billboard
    // columna de luz vertical sobre el núcleo
    const bp = posArray(this.beam);
    const bc = (this.beam.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    const bh = engine.geom.R * (0.5 + Math.min(flash, 3) * 0.25);
    bp.set([0, -bh, 0, 0, 0, 0, 0, 0, 0, 0, bh, 0]);
    const ba = 0.35 + Math.min(flash, 3) * 0.2;
    bc.set([1, 0.8, 0.45, 0, 1, 0.95, 0.85, ba, 1, 0.95, 0.85, ba, 1, 0.8, 0.45, 0]);
    touch(this.beam, 4, 'position', 'color');
    this.core.material.uniforms.uFlash.value = flash;
    const sm = this.shock.material as THREE.LineBasicMaterial;
    sm.opacity = flash > 0.05 ? Math.min(0.5, flash * 0.2) : 0;
    const rr = r * (2 + ((this.t * 3) % 1) * 4);
    this.shock.scale.set(rr, rr, 1);
  }

  // -------------------------------------------------------------- overlay
  private drawOverlay(engine: Engine) {
    const ctx = this.octx;
    const dpr = this.overlay.width / this.cssW;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = engine.geom;

    if (this.options.grid) {
      const dialR = Math.max(g.R * 1.55, 260) + 30;
      ctx.fillStyle = `rgba(${GOLD},0.35)`;
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const sp = this.worldToScreen(Math.cos(a) * dialR, Math.sin(a) * dialR);
        if (!sp) continue;
        const [sx, sy] = sp;
        ctx.fillText(String(k * 30).padStart(3, '0'), sx, sy);
      }
    }

    const o = this.options.labels;
    if (o.objetos) this.drawTargetTags(engine, ctx);
    if (!LABEL_KEYS.some((k) => o[k] && k !== 'objetos')) return;
    const items: { x: number; y: number; text: string; sub: string; dir: number }[] = [];
    if (o.inject) {
      g.sample(0);
      items.push({ x: g.sx, y: g.sy, text: 'INJECT', sub: `s=0.00 · ${engine.rainOn ? 'continuo' : 'ráfaga'}`, dir: 1 });
    }
    if (o.focus) {
      g.sample(1 / 12 + 1 / 24);
      items.push({ x: g.sx, y: g.sy, text: 'FOCUS', sub: `apert ±${(g.aperture / 2.5).toFixed(1)} m`, dir: 1 });
    }
    if (o.accel) {
      const gaps = engine.gapPositions();
      g.sample(gaps[1] ?? 0.25);
      items.push({ x: g.sx, y: g.sy, text: 'ACCEL', sub: `RF ${g.f.toFixed(2)} MHz · A ${(g.A * 100).toFixed(0)}%`, dir: -1 });
    }
    if (o.impact) items.push({ x: 0, y: 0, text: 'IMPACT', sub: `${engine.totals.impacts} hits`, dir: 1 });
    if (o.decay) {
      const a = Math.PI * 0.78;
      items.push({ x: Math.cos(a) * g.R * 1.3, y: Math.sin(a) * g.R * 1.3, text: 'DECAY', sub: `${engine.totals.fragments} frag`, dir: -1 });
    }

    ctx.textBaseline = 'middle';
    for (const it of items) {
      const sp = this.worldToScreen(it.x, it.y);
      if (!sp) continue;
      const [sx, sy] = sp;
      const lx = sx + 34 * it.dir;
      const ly = sy - 30;
      ctx.strokeStyle = `rgba(${GOLD},0.55)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(lx, ly);
      ctx.lineTo(lx + 46 * it.dir, ly);
      ctx.stroke();
      ctx.fillStyle = `rgba(${CREAM},0.95)`;
      ctx.beginPath();
      ctx.arc(sx, sy, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = it.dir > 0 ? 'left' : 'right';
      const tx = lx + 4 * it.dir;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(it.text, tx, ly - 7);
      ctx.fillStyle = `rgba(${GOLD},0.75)`;
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(it.sub, tx, ly + 7);
    }
  }

  /** Etiquetas sobre los blancos más calientes: temperatura y estado. */
  private drawTargetTags(engine: Engine, ctx: CanvasRenderingContext2D) {
    const MAX = this.cssW < 600 ? 6 : 12;
    const best: number[] = [];
    const { state, temp, power } = engine;
    const vx = engine.vx;
    const score = (i: number) => temp[i] + power[i] * 1e-3 + Math.abs(vx[i]) * 20;
    for (let i = 0; i < engine.capacity; i++) {
      if (state[i] !== PState.TARGET) continue;
      const sc = score(i);
      if (best.length === MAX && sc <= score(best[MAX - 1])) continue;
      let p = best.length < MAX ? best.length : MAX - 1;
      while (p > 0 && score(best[p - 1]) < sc) {
        if (p < MAX) best[p] = best[p - 1];
        p--;
      }
      best[p] = i;
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const placed: [number, number][] = [];
    for (const i of best) {
      const kd = OBJECT_KINDS[engine.kind[i]];
      const sp = this.worldToScreen(engine.x[i], engine.y[i], engine.z[i] + (kd.modelSize ?? 12) * 0.6);
      if (!sp) continue;
      const [sx, sy] = sp;
      // evita etiquetas encimadas
      if (placed.some(([px, py]) => Math.abs(px - sx) < 120 && Math.abs(py - sy) < 30)) continue;
      placed.push([sx, sy]);
      const T = temp[i];
      const ts = engine.tstatus[i];
      const label = `${kd.short} ${T < 1000 ? T.toFixed(0) : (T / 1000).toFixed(2) + 'k'} °C`;
      const sp2 = Math.abs(vx[i]);
      const sub = `${TSTATUS_LABELS[ts]}${engine.stuck[i] ? ' · 🧲 pegado al imán' : ''}${sp2 > 0.3 ? ` · ${sp2.toFixed(sp2 < 10 ? 1 : 0)} m/s` : ''}`;
      const hot = T > 100 || ts === TStatus.MELTED || ts === TStatus.CHARRED;
      ctx.strokeStyle = `rgba(${GOLD},0.45)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + 10, sy - 14);
      ctx.stroke();
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = hot ? 'rgba(255,170,110,0.95)' : `rgba(${CREAM},0.9)`;
      ctx.fillText(label, sx + 12, sy - 20);
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = `rgba(${GOLD},0.75)`;
      ctx.fillText(sub, sx + 12, sy - 8);
    }
  }
}
