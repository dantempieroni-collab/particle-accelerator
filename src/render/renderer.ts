/**
 * Renderer Canvas 2D.
 *
 * Capas por frame:
 *   1. fondo obsidiana + dial/retícula polar
 *   2. guías del acelerador (curva viva, paredes ±apertura, iso-líneas de campo,
 *      rayos radiales, gaps RF, línea de inyección)
 *   3. estelas: canvas persistente que se desvanece, con segmentos prev→actual
 *      agrupados por color (un único stroke por grupo)
 *   4. cabezas de partícula con sprites pre-renderizados (glow aditivo)
 *   5. núcleo luminoso
 *   6. bloom barato: downsample ×4 / ×8 y composición aditiva
 *   7. etiquetas flotantes (inject / focus / accel / impact / decay)
 */
import type { Engine } from '../sim/engine';
import { PState } from '../sim/types';
import { OBJECT_KINDS, type ShapeKind } from '../presets/objects';
import { Camera } from './camera';

export type LabelKey = 'inject' | 'focus' | 'accel' | 'impact' | 'decay';
export const LABEL_KEYS: LabelKey[] = ['inject', 'focus', 'accel', 'impact', 'decay'];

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
  labels: { inject: true, focus: true, accel: true, impact: true, decay: true },
};

const GOLD = '217,167,74';
const CREAM = '239,227,196';

// grupos visuales: tipos 0..6, luego estados especiales
const G_FRAG = OBJECT_KINDS.length;
const G_DEFL = G_FRAG + 1;
const G_COLL = G_FRAG + 2;
const GROUPS = G_COLL + 1;

const GROUP_COLORS: [number, number, number][] = [
  ...OBJECT_KINDS.map((k) => k.color),
  [255, 236, 200], // fragmentos
  [214, 92, 52], // deflectados (óxido)
  [255, 255, 255], // colisión (flash)
];
const GROUP_SHAPES: ShapeKind[] = [...OBJECT_KINDS.map((k) => k.shape), 'dot', 'dot', 'dot'];
const GROUP_SIZE: number[] = [...OBJECT_KINDS.map((k) => k.size), 0.7, 0.9, 2.6];

const SPRITE = 48;
/** Por encima de este número de objetos, las cabezas se dibujan en lote. */
export const LOD_THRESHOLD = 1500;

function makeSprite(rgb: [number, number, number], shape: ShapeKind): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE;
  const ctx = c.getContext('2d')!;
  const h = SPRITE / 2;
  const [r, g, b] = rgb;
  const grad = ctx.createRadialGradient(h, h, 0, h, h, h);
  grad.addColorStop(0, `rgba(${r},${g},${b},0.55)`);
  grad.addColorStop(0.18, `rgba(${r},${g},${b},0.22)`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},0.05)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, SPRITE, SPRITE);

  const core = `rgba(${Math.min(255, r + 40)},${Math.min(255, g + 40)},${Math.min(255, b + 40)},1)`;
  ctx.fillStyle = core;
  ctx.strokeStyle = core;
  ctx.lineWidth = 1.6;
  const s = 3.2;
  ctx.beginPath();
  switch (shape) {
    case 'dot':
      ctx.arc(h, h, s * 0.75, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'square':
      ctx.fillRect(h - s, h - s, s * 2, s * 2);
      break;
    case 'diamond':
      ctx.moveTo(h, h - s * 1.3);
      ctx.lineTo(h + s, h);
      ctx.lineTo(h, h + s * 1.3);
      ctx.lineTo(h - s, h);
      ctx.closePath();
      ctx.fill();
      break;
    case 'ring':
      ctx.arc(h, h, s * 1.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(h, h, s * 0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'cross':
      ctx.moveTo(h - s, h);
      ctx.lineTo(h + s, h);
      ctx.moveTo(h, h - s);
      ctx.lineTo(h, h + s);
      ctx.stroke();
      break;
  }
  return c;
}

export class Renderer {
  readonly camera = new Camera();
  options: RenderOptions = structuredClone(DEFAULT_RENDER_OPTIONS);

  private readonly ctx: CanvasRenderingContext2D;
  private readonly trail = document.createElement('canvas');
  private readonly tctx: CanvasRenderingContext2D;
  private readonly b1 = document.createElement('canvas');
  private readonly b2 = document.createElement('canvas');
  private readonly sprites: HTMLCanvasElement[];
  private readonly buckets: Int32Array[] = [];
  private readonly bucketLen = new Int32Array(GROUPS);
  private w = 1;
  private h = 1;
  private dpr = 1;
  private t = 0;
  private lastCamKey = '';
  /** Escala interna de resolución (0.5–1), controlada por la resolución dinámica. */
  resolutionScale = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.tctx = this.trail.getContext('2d')!;
    this.sprites = GROUP_COLORS.map((c, i) => makeSprite(c, GROUP_SHAPES[i]));
    for (let g = 0; g < GROUPS; g++) this.buckets.push(new Int32Array(16384));
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * (this.options.dynamicRes ? this.resolutionScale : 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = w;
    this.canvas.height = h;
    this.trail.width = w;
    this.trail.height = h;
    this.b1.width = Math.max(1, w >> 2);
    this.b1.height = Math.max(1, h >> 2);
    this.b2.width = Math.max(1, w >> 3);
    this.b2.height = Math.max(1, h >> 3);
  }

  clearTrails() {
    this.tctx.clearRect(0, 0, this.w, this.h);
  }

  /** Escala mundo → píxeles del canvas. */
  private scale() {
    return (Math.min(this.w, this.h) / 1150) * this.camera.zoom;
  }

  private worldTransform(ctx: CanvasRenderingContext2D) {
    const sc = this.scale();
    ctx.setTransform(sc, 0, 0, sc, this.w / 2 + this.camera.panX * this.dpr, this.h / 2 + this.camera.panY * this.dpr);
  }

  /** Mundo → píxeles CSS (para overlays externos). */
  worldToScreen(wx: number, wy: number): [number, number] {
    const sc = this.scale();
    return [(this.w / 2 + wx * sc) / this.dpr + this.camera.panX, (this.h / 2 + wy * sc) / this.dpr + this.camera.panY];
  }

  render(engine: Engine, realDt: number) {
    this.resize();
    this.t += realDt;
    const { ctx, w, h } = this;
    const o = this.options;
    const sc = this.scale();

    const camKey = `${this.camera.zoom.toFixed(4)}|${this.camera.panX.toFixed(1)}|${this.camera.panY.toFixed(1)}|${w}x${h}`;
    if (camKey !== this.lastCamKey) {
      this.clearTrails();
      this.lastCamKey = camKey;
    }

    // 1. fondo
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#050504';
    ctx.fillRect(0, 0, w, h);
    const vg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
    vg.addColorStop(0, 'rgba(40,30,14,0.35)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    this.worldTransform(ctx);
    if (o.grid) this.drawGrid(engine, sc);
    if (o.guides) this.drawGuides(engine, sc);

    // 3. estelas + 4. cabezas
    this.bucketize(engine);
    if (o.trails) this.drawTrails(engine, sc);
    this.drawHeads(engine, sc);

    // 5. núcleo
    this.drawCore(engine, sc);

    // 6. bloom
    if (o.bloom) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const c1 = this.b1.getContext('2d')!;
      const c2 = this.b2.getContext('2d')!;
      c1.globalCompositeOperation = 'copy';
      c1.drawImage(this.canvas, 0, 0, this.b1.width, this.b1.height);
      c2.globalCompositeOperation = 'copy';
      c2.drawImage(this.b1, 0, 0, this.b2.width, this.b2.height);
      ctx.globalCompositeOperation = 'lighter';
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.32;
      ctx.drawImage(this.b1, 0, 0, w, h);
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.b2, 0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    // 7. etiquetas
    this.drawLabels(engine);
  }

  // ---------------------------------------------------------------- capas
  private drawGrid(engine: Engine, sc: number) {
    const { ctx } = this;
    const R = engine.geom.R;
    const lw = 1 / sc;
    ctx.lineWidth = lw;
    ctx.strokeStyle = `rgba(${GOLD},0.06)`;
    ctx.beginPath();
    for (let r = 100; r <= 1000; r += 100) {
      ctx.moveTo(r, 0);
      ctx.arc(0, 0, r, 0, Math.PI * 2);
    }
    ctx.moveTo(-1100, 0);
    ctx.lineTo(1100, 0);
    ctx.moveTo(0, -1100);
    ctx.lineTo(0, 1100);
    ctx.stroke();

    // dial con ticks alrededor
    const dialR = Math.max(R * 1.55, 260);
    ctx.strokeStyle = `rgba(${GOLD},0.22)`;
    ctx.beginPath();
    for (let k = 0; k < 180; k++) {
      const a = (k / 180) * Math.PI * 2;
      const len = k % 15 === 0 ? 16 : k % 5 === 0 ? 9 : 4;
      const c = Math.cos(a);
      const s = Math.sin(a);
      ctx.moveTo(c * dialR, s * dialR);
      ctx.lineTo(c * (dialR + len), s * (dialR + len));
    }
    ctx.stroke();
    ctx.strokeStyle = `rgba(${GOLD},0.1)`;
    ctx.beginPath();
    ctx.arc(0, 0, dialR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = `rgba(${GOLD},0.35)`;
    ctx.font = `${10 / sc}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      ctx.fillText(String(k * 30).padStart(3, '0'), Math.cos(a) * (dialR + 30), Math.sin(a) * (dialR + 30));
    }
  }

  private tracePath(engine: Engine, offset: number, scaleK = 1) {
    const g = engine.geom;
    const { ctx } = this;
    const N = g.x.length - 1;
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const x = (g.x[i] + g.nx[i] * offset) * scaleK;
      const y = (g.y[i] + g.ny[i] * offset) * scaleK;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }

  private drawGuides(engine: Engine, sc: number) {
    const { ctx } = this;
    const g = engine.geom;
    const lw = 1 / sc;
    const N = g.x.length - 1;

    // rayos radiales del centro hacia la guía (haz convergente)
    const rayGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, g.R * 1.6);
    rayGrad.addColorStop(0, `rgba(${CREAM},0.30)`);
    rayGrad.addColorStop(0.35, `rgba(${GOLD},0.10)`);
    rayGrad.addColorStop(1, `rgba(${GOLD},0)`);
    ctx.strokeStyle = rayGrad;
    ctx.lineWidth = lw;
    ctx.beginPath();
    const rays = 72;
    for (let k = 0; k < rays; k++) {
      const i = Math.floor((k / rays) * N);
      const flick = 0.75 + 0.25 * Math.sin(this.t * 1.7 + k * 2.3);
      ctx.moveTo(g.x[i] * 0.04, g.y[i] * 0.04);
      ctx.lineTo(g.x[i] * flick, g.y[i] * flick);
    }
    ctx.stroke();

    // iso-líneas de campo (copias escaladas de la guía)
    ctx.strokeStyle = `rgba(${GOLD},0.08)`;
    for (const k of [0.35, 0.6, 0.82, 1.22]) {
      this.tracePath(engine, 0, k);
      ctx.stroke();
    }

    // paredes de la guía (±apertura)
    ctx.strokeStyle = `rgba(${GOLD},0.28)`;
    ctx.lineWidth = lw;
    this.tracePath(engine, g.aperture);
    ctx.stroke();
    this.tracePath(engine, -g.aperture);
    ctx.stroke();

    // línea central brillante
    ctx.strokeStyle = `rgba(${GOLD},0.75)`;
    ctx.lineWidth = 1.3 * lw;
    this.tracePath(engine, 0);
    ctx.stroke();

    // gaps RF: marcas perpendiculares que pulsan con la onda RF
    const rf = 0.5 + 0.5 * Math.sin(engine.time * Math.PI * 2 * Math.min(g.f, 6) * 0.35 + g.phase);
    ctx.strokeStyle = `rgba(${CREAM},${0.35 + 0.55 * rf * g.A})`;
    ctx.lineWidth = 2 * lw;
    ctx.beginPath();
    for (const s of engine.gapPositions()) {
      g.sample(s);
      const a = g.aperture * 1.6;
      ctx.moveTo(g.sx - g.snx * a, g.sy - g.sny * a);
      ctx.lineTo(g.sx + g.snx * a, g.sy + g.sny * a);
    }
    ctx.stroke();

    // puntos de enfoque (cuadrupolos) cada 1/12
    ctx.fillStyle = `rgba(${GOLD},0.6)`;
    for (let k = 0; k < 12; k++) {
      g.sample(k / 12 + 1 / 24);
      ctx.fillRect(g.sx - 2 * lw, g.sy - 2 * lw, 4 * lw, 4 * lw);
    }

    // línea de inyección
    g.sample(0);
    ctx.setLineDash([6 * lw, 6 * lw]);
    ctx.strokeStyle = `rgba(${GOLD},0.35)`;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(g.sx + g.snx * g.R * 1.05, g.sy + g.sny * g.R * 1.05);
    ctx.lineTo(g.sx, g.sy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private bucketize(engine: Engine) {
    const len = this.bucketLen;
    len.fill(0);
    const { state, kind, age } = engine;
    const b = this.buckets;
    for (let i = 0; i < engine.capacity; i++) {
      const st = state[i];
      if (st === PState.DEAD) continue;
      if (st === PState.INJECT && age[i] < 0) continue;
      const grp = st === PState.FRAGMENT ? G_FRAG : st === PState.DEFLECTED ? G_DEFL : st === PState.COLLIDED ? G_COLL : kind[i];
      b[grp][len[grp]++] = i;
    }
  }

  private drawTrails(engine: Engine, sc: number) {
    const t = this.tctx;
    const fade = Math.min(0.5, 0.08 + engine.alive / 60000);
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'destination-out';
    t.fillStyle = `rgba(0,0,0,${fade})`;
    t.fillRect(0, 0, this.w, this.h);
    t.globalCompositeOperation = 'lighter';
    this.worldTransform(t);
    t.lineCap = 'round';
    const { x, y, px, py } = engine;
    for (let g = 0; g < GROUPS; g++) {
      const n = this.bucketLen[g];
      if (!n) continue;
      const [r, gg, bb] = GROUP_COLORS[g];
      t.strokeStyle = `rgba(${r},${gg},${bb},${g === G_FRAG ? 0.55 : 0.42})`;
      t.lineWidth = (g === G_COLL ? 2.4 : 1.25) / sc;
      t.beginPath();
      const bucket = this.buckets[g];
      for (let k = 0; k < n; k++) {
        const i = bucket[k];
        const dx = x[i] - px[i];
        const dy = y[i] - py[i];
        if (dx * dx + dy * dy > 250000) continue; // saltos (wrap/reciclaje)
        t.moveTo(px[i], py[i]);
        t.lineTo(x[i] + 0.01, y[i]);
      }
      t.stroke();
    }
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.trail, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    this.worldTransform(ctx);
  }

  private drawHeads(engine: Engine, sc: number) {
    const { ctx } = this;
    ctx.globalCompositeOperation = 'lighter';
    const { x, y, life } = engine;
    // LOD: con mucha carga, un único fill por grupo en lugar de un blit por objeto
    const batched = engine.alive > LOD_THRESHOLD;
    const density = Math.max(0.55, 1 - engine.alive / 14000);
    for (let g = 0; g < GROUPS; g++) {
      const n = this.bucketLen[g];
      if (!n) continue;
      const bucket = this.buckets[g];
      if (batched && g !== G_COLL) {
        const [r, gg, bb] = GROUP_COLORS[g];
        const sz = (2.2 * GROUP_SIZE[g]) / Math.sqrt(sc);
        const hs = sz / 2;
        ctx.fillStyle = `rgba(${r},${gg},${bb},0.9)`;
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
          const i = bucket[k];
          ctx.rect(x[i] - hs, y[i] - hs, sz, sz);
        }
        ctx.fill();
        continue;
      }
      const sprite = this.sprites[g];
      const size = (14 * GROUP_SIZE[g] * density) / Math.sqrt(sc);
      const half = size / 2;
      const fades = g === G_FRAG || g === G_DEFL;
      for (let k = 0; k < n; k++) {
        const i = bucket[k];
        if (fades) ctx.globalAlpha = Math.min(1, life[i] * 1.2);
        ctx.drawImage(sprite, x[i] - half, y[i] - half, size, size);
      }
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawCore(engine: Engine, sc: number) {
    const { ctx } = this;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 2.1);
    const flash = engine.coreFlash;
    const r = 18 + pulse * 3 + Math.sqrt(flash) * 9;
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 5);
    grad.addColorStop(0, 'rgba(255,250,236,1)');
    grad.addColorStop(0.08, 'rgba(255,226,160,0.9)');
    grad.addColorStop(0.25, `rgba(240,170,70,${0.26 + Math.min(flash, 2) * 0.06})`);
    grad.addColorStop(0.6, 'rgba(160,100,30,0.06)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 5, 0, Math.PI * 2);
    ctx.fill();

    // anillos de choque tras impactos
    if (flash > 0.05) {
      ctx.strokeStyle = `rgba(${CREAM},${Math.min(0.5, flash * 0.2)})`;
      ctx.lineWidth = 1 / sc;
      ctx.beginPath();
      const rr = r * (2 + ((this.t * 3) % 1) * 4);
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawLabels(engine: Engine) {
    const o = this.options.labels;
    if (!LABEL_KEYS.some((k) => o[k])) return;
    const g = engine.geom;
    const items: { key: LabelKey; x: number; y: number; text: string; sub: string; dir: number }[] = [];

    if (o.inject) {
      g.sample(0);
      items.push({ key: 'inject', x: g.sx, y: g.sy, text: 'INJECT', sub: `s=0.00 · ${engine.rainOn ? 'continuo' : 'ráfaga'}`, dir: 1 });
    }
    if (o.focus) {
      g.sample(1 / 12 + 1 / 24);
      items.push({ key: 'focus', x: g.sx, y: g.sy, text: 'FOCUS', sub: `apert ±${(g.aperture / 2.5).toFixed(1)} m`, dir: 1 });
    }
    if (o.accel) {
      const gaps = engine.gapPositions();
      g.sample(gaps[1] ?? 0.25);
      items.push({ key: 'accel', x: g.sx, y: g.sy, text: 'ACCEL', sub: `RF ${g.f.toFixed(2)} MHz · A ${(g.A * 100).toFixed(0)}%`, dir: -1 });
    }
    if (o.impact) {
      items.push({ key: 'impact', x: 0, y: 0, text: 'IMPACT', sub: `${engine.totals.impacts} hits`, dir: 1 });
    }
    if (o.decay) {
      const a = Math.PI * 0.78;
      items.push({ key: 'decay', x: Math.cos(a) * g.R * 1.3, y: Math.sin(a) * g.R * 1.3, text: 'DECAY', sub: `${engine.totals.fragments} frag`, dir: -1 });
    }

    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    for (const it of items) {
      const [sx, sy] = this.worldToScreen(it.x, it.y);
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
      ctx.fillStyle = `rgba(${CREAM},0.95)`;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(it.text, tx, ly - 7);
      ctx.fillStyle = `rgba(${GOLD},0.75)`;
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(it.sub, tx, ly + 7);
    }
  }
}
