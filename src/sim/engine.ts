/**
 * Motor de simulación (sin dependencias de React ni del DOM).
 *
 * - Almacenamiento SoA (structure of arrays) con TypedArrays y un pool con
 *   free-list: miles de objetos sin crear basura por frame.
 * - Paso fijo (1/120 s) con acumulador; la escala temporal permite cámara lenta.
 * - Todo lo aleatorio sale de un RNG con seed → reproducible.
 *
 * Modelo físico (simplificado, pensado para ser visual e intuitivo):
 *   · Rigidez magnética: un objeto sólo cabe en la guía mientras
 *     E < Emax = |q|·R·k. Si se pasa, deriva hacia afuera y se pierde.
 *   · Ganancia RF: dE/dt ∝ |q|·A·resonancia(f, tipo)·ventana de gap(fase).
 *   · Velocidad relativista: γ = 1 + E/m, β = √(1 − 1/γ²).
 *   · Oscilación betatrón transversal con ruido que crece con la
 *     inestabilidad del régimen geométrico (Lissajous ≫ anillo).
 *   · Choques dentro del anillo proporcionales a la densidad por sector.
 *   · Extracción hacia el núcleo cuando E ≈ Emax → impacto → fragmentos.
 */
import { Geometry, WORLD_PER_METER } from './geometry';
import { RNG } from './rng';
import { PState, type FieldParams, type Snapshot, type Totals } from './types';
import { MIXES, OBJECT_KINDS, kindByKey } from '../presets/objects';

export const CAPACITY = 16384;
const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 6;
const C_WORLD = 720; // "velocidad de la luz" en unidades de mundo / s
const INJECT_TIME = 0.75;
const IMPACT_TIME = 0.6;
const SECTORS = 64;
const GAPS = 4; // número de gaps RF a lo largo de la guía
const EMAX_K = 0.05; // GeV por (e · m)
const GAIN_RATE = 3; // GeV/s por e a amplitud 1
const HIST_BINS = 40;
const MATRIX_COLS = 24;
const MATRIX_ROWS = 8;
const CURRENT_LEN = 128;

export class Engine {
  readonly capacity = CAPACITY;
  readonly geom: Geometry;
  target: FieldParams;
  rng: RNG;
  seed: number;
  time = 0;

  // ---- SoA ----
  readonly state = new Uint8Array(CAPACITY);
  readonly kind = new Uint8Array(CAPACITY);
  readonly s = new Float32Array(CAPACITY);
  readonly off = new Float32Array(CAPACITY);
  readonly offV = new Float32Array(CAPACITY);
  readonly x = new Float32Array(CAPACITY);
  readonly y = new Float32Array(CAPACITY);
  readonly px = new Float32Array(CAPACITY);
  readonly py = new Float32Array(CAPACITY);
  readonly vx = new Float32Array(CAPACITY);
  readonly vy = new Float32Array(CAPACITY);
  /** Altura (eje vertical 3D) y su velocidad. */
  readonly z = new Float32Array(CAPACITY);
  readonly vz = new Float32Array(CAPACITY);
  /** Oscilación betatrón vertical. */
  readonly offZ = new Float32Array(CAPACITY);
  readonly offZV = new Float32Array(CAPACITY);
  readonly sz = new Float32Array(CAPACITY);
  readonly E = new Float32Array(CAPACITY);
  readonly m = new Float32Array(CAPACITY);
  readonly q = new Float32Array(CAPACITY);
  readonly age = new Float32Array(CAPACITY);
  readonly life = new Float32Array(CAPACITY);
  readonly sx = new Float32Array(CAPACITY);
  readonly sy = new Float32Array(CAPACITY);
  readonly injS = new Float32Array(CAPACITY);
  readonly fresh = new Uint8Array(CAPACITY);
  /** Generación de cada slot: cambia al reutilizarlo (el renderer reinicia su estela). */
  readonly gen = new Uint32Array(CAPACITY);

  private readonly free = new Int32Array(CAPACITY);
  private freeTop = 0;
  alive = 0;

  // ---- telemetría ----
  totals: Totals = { injected: 0, collisions: 0, impacts: 0, lost: 0, fragments: 0 };
  /** Energía depositada recientemente en el núcleo (decae; la usa el renderer). */
  coreFlash = 0;
  private readonly sectorCount = new Uint16Array(SECTORS);
  private readonly eventBins = new Float32Array(10);
  private eventBinIdx = 0;
  private eventBinT = 0;
  private readonly current = new Float32Array(CURRENT_LEN);
  private currentIdx = 0;
  private currentT = 0;
  private updatesWindow = 0;
  private updatesT = 0;
  private updatesPerSec = 0;
  private accumulator = 0;

  // ---- inyección continua ----
  rainOn = false;
  rainRate = 40;
  rainPreset = 'proton';
  private rainAcc = 0;

  constructor(params: FieldParams, seed: number) {
    this.target = { ...params };
    this.seed = seed;
    this.rng = new RNG(seed);
    this.geom = new Geometry(this.target);
    this.resetPool();
  }

  // ------------------------------------------------------------------ pool
  private resetPool() {
    this.state.fill(0);
    for (let i = 0; i < CAPACITY; i++) this.free[i] = CAPACITY - 1 - i;
    this.freeTop = CAPACITY;
    this.alive = 0;
  }

  private alloc(): number {
    if (this.freeTop === 0) return -1;
    const i = this.free[--this.freeTop];
    this.alive++;
    this.fresh[i] = 1;
    this.gen[i]++;
    return i;
  }

  private kill(i: number) {
    this.state[i] = PState.DEAD;
    this.free[this.freeTop++] = i;
    this.alive--;
  }

  /** Vacía el acelerador conservando tiempo, seed y estadísticas acumuladas. */
  clear() {
    this.resetPool();
    this.coreFlash = 0;
  }

  /** Reinicio total y reproducible a partir de una seed. */
  reset(seed: number, params?: FieldParams) {
    if (params) this.target = { ...params };
    this.seed = seed;
    this.rng = new RNG(seed);
    this.time = 0;
    this.accumulator = 0;
    this.rainAcc = 0;
    this.totals = { injected: 0, collisions: 0, impacts: 0, lost: 0, fragments: 0 };
    this.eventBins.fill(0);
    this.current.fill(0);
    this.geom.snap(this.target);
    this.resetPool();
    this.coreFlash = 0;
  }

  setParams(p: FieldParams) {
    this.target = { ...p };
  }

  /** Energía máxima confinable para carga |q| con el radio vivo. */
  emaxFor(q: number) {
    return Math.max(Math.abs(q), 0.05) * (this.geom.R / WORLD_PER_METER) * EMAX_K;
  }

  // -------------------------------------------------------------- spawning
  private pickKind(preset: string): number {
    const mix = MIXES[preset];
    if (!mix) return kindByKey(preset)?.id ?? 1;
    let total = 0;
    for (const m of mix) total += m.w;
    let r = this.rng.next() * total;
    for (const m of mix) {
      r -= m.w;
      if (r <= 0) return kindByKey(m.key)?.id ?? 1;
    }
    return kindByKey(mix[0].key)?.id ?? 1;
  }

  /**
   * Inyecta `count` objetos. Se escalonan en `spread` segundos para que una
   * ráfaga grande entre como un tren de pulsos y no como un único punto.
   */
  inject(preset: string, count: number, spread = Math.min(2.2, 0.15 + count / 1500)) {
    const g = this.geom;
    const rng = this.rng;
    let n = 0;
    for (; n < count; n++) {
      const i = this.alloc();
      if (i < 0) break;
      const k = this.pickKind(preset);
      const kd = OBJECT_KINDS[k];
      this.kind[i] = k;
      this.state[i] = PState.INJECT;
      this.m[i] = kd.mass * rng.range(0.9, 1.1);
      this.q[i] = kd.charge;
      this.E[i] = kd.energy0 * rng.range(0.7, 1.3);
      this.age[i] = -rng.next() * spread;
      this.life[i] = 0;
      this.off[i] = rng.gauss() * g.aperture * 0.15;
      this.offV[i] = rng.gauss() * 4;
      this.offZ[i] = rng.gauss() * g.aperture * 0.12;
      this.offZV[i] = rng.gauss() * 3;
      this.injS[i] = rng.range(-0.012, 0.012);
      // fuente del inyector: fuera de la guía, detrás del punto de inyección
      g.sample(this.injS[i]);
      const dist = g.R * rng.range(0.75, 1.0);
      const lat = rng.gauss() * g.R * 0.08;
      this.sx[i] = g.sx + g.snx * dist - g.sny * lat;
      this.sy[i] = g.sy + g.sny * dist + g.snx * lat;
      this.x[i] = this.px[i] = this.sx[i];
      this.y[i] = this.py[i] = this.sy[i];
      this.vx[i] = this.vy[i] = this.vz[i] = 0;
      // el inyector está elevado sobre el plano del anillo
      this.sz[i] = g.R * rng.range(0.28, 0.5);
      this.z[i] = this.sz[i];
    }
    this.totals.injected += n;
    return n;
  }

  private spawnFragments(i: number, nMin: number, nMax: number, speed: number, inheritV: boolean) {
    const rng = this.rng;
    const n = rng.int(nMin, nMax);
    const k = this.kind[i];
    for (let f = 0; f < n; f++) {
      const j = this.alloc();
      if (j < 0) return;
      this.kind[j] = k;
      this.state[j] = PState.FRAGMENT;
      this.m[j] = this.m[i] / n;
      this.q[j] = 0;
      this.E[j] = this.E[i] / n;
      const a = rng.next() * Math.PI * 2;
      const sp = speed * rng.range(0.35, 1);
      this.vx[j] = Math.cos(a) * sp + (inheritV ? this.vx[i] * 0.6 : 0);
      this.vy[j] = Math.sin(a) * sp + (inheritV ? this.vy[i] * 0.6 : 0);
      this.vz[j] = (rng.next() - 0.5) * sp * 0.9;
      this.z[j] = this.z[i];
      this.x[j] = this.px[j] = this.x[i];
      this.y[j] = this.py[j] = this.y[i];
      this.age[j] = 0;
      this.life[j] = rng.range(0.7, 2.0);
    }
    this.totals.fragments += n;
  }

  private addEvent() {
    this.eventBins[this.eventBinIdx] += 1;
  }

  // ------------------------------------------------------------------ step
  /** Snapshot de posiciones previas (para las estelas del renderer). */
  beginFrame() {
    this.px.set(this.x);
    this.py.set(this.y);
  }

  update(frameDt: number, timeScale: number) {
    const dt = Math.min(frameDt, 0.1) * timeScale;
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS) this.accumulator = 0; // evita la espiral de la muerte
    // posiciones previas para partículas recién nacidas
    for (let i = 0; i < CAPACITY; i++) {
      if (this.fresh[i]) {
        this.px[i] = this.x[i];
        this.py[i] = this.y[i];
        this.fresh[i] = 0;
      }
    }
    // ventana de updates/s en tiempo real
    this.updatesT += frameDt;
    if (this.updatesT >= 0.5) {
      this.updatesPerSec = this.updatesWindow / this.updatesT;
      this.updatesWindow = 0;
      this.updatesT = 0;
    }
  }

  private step(dt: number) {
    const g = this.geom;
    const rng = this.rng;
    this.time += dt;
    g.update(this.target, dt);

    // inyección continua ("lluvia")
    if (this.rainOn) {
      this.rainAcc += this.rainRate * dt;
      if (this.rainAcc >= 1) {
        const n = Math.floor(this.rainAcc);
        this.rainAcc -= n;
        this.inject(this.rainPreset, n, 0);
      }
    }

    // densidad por sector (para choques dentro del anillo)
    const sc = this.sectorCount;
    sc.fill(0);
    const { state, s } = this;
    for (let i = 0; i < CAPACITY; i++) {
      if (state[i] === PState.ACCEL) {
        const sec = ((s[i] - Math.floor(s[i])) * SECTORS) | 0;
        sc[sec]++;
      }
    }

    const L = g.length;
    const ap = g.aperture;
    const A = g.A;
    const f = g.f;
    const phase = g.phase;
    const sigma = 120 * g.instability;
    const sqdt = Math.sqrt(dt);
    const emaxUnit = (g.R / WORLD_PER_METER) * EMAX_K;
    const collK = 0.00045;
    const drag = Math.exp(-dt * 0.9);
    let processed = 0;

    for (let i = 0; i < CAPACITY; i++) {
      const st = state[i];
      if (st === PState.DEAD) continue;
      processed++;
      this.age[i] += dt;
      const age = this.age[i];

      switch (st) {
        case PState.INJECT: {
          if (age < 0) {
            this.x[i] = this.sx[i];
            this.y[i] = this.sy[i];
            this.z[i] = this.sz[i];
            break;
          }
          const k = Math.min(age / INJECT_TIME, 1);
          const e = k * k * (3 - 2 * k);
          g.sample(this.injS[i]);
          const tx = g.sx + g.snx * this.off[i];
          const ty = g.sy + g.sny * this.off[i];
          // trayectoria ligeramente curvada hacia la guía (focalización)
          const bend = Math.sin(e * Math.PI) * g.R * 0.12;
          this.x[i] = this.sx[i] + (tx - this.sx[i]) * e - g.sny * bend * (1 - e);
          this.y[i] = this.sy[i] + (ty - this.sy[i]) * e + g.snx * bend * (1 - e);
          this.z[i] = this.sz[i] + (this.offZ[i] - this.sz[i]) * e;
          if (k >= 1) {
            state[i] = PState.ACCEL;
            s[i] = this.injS[i] - Math.floor(this.injS[i]);
          }
          break;
        }

        case PState.ACCEL: {
          const kd = OBJECT_KINDS[this.kind[i]];
          const q = this.q[i];
          const absq = Math.abs(q);
          const m = this.m[i];
          let E = this.E[i];
          const gamma = 1 + E / m;
          const beta = Math.max(Math.sqrt(1 - 1 / (gamma * gamma)), 0.06);
          s[i] += (beta * C_WORLD * dt) / L;
          if (s[i] >= 1) s[i] -= 1;

          const emax = Math.max(absq, 0.05) * emaxUnit;
          if (absq > 0) {
            // ganancia RF: resonancia con f y ventana de gap según la fase
            const df = (f - kd.resonance) / 2.8;
            const res = 0.3 + 0.7 * Math.exp(-df * df);
            const gap = 0.55 + 0.45 * Math.cos(GAPS * Math.PI * 2 * s[i] - phase);
            E += absq * A * res * gap * GAIN_RATE * dt;
            this.E[i] = E;
          }

          // dinámica transversal (betatrón amortiguado + ruido)
          const omega2 = absq > 0 ? 49 : 0;
          let ov = this.offV[i];
          ov += (-omega2 * this.off[i] - 0.6 * ov) * dt + rng.gauss() * sigma * sqdt;
          if (E > emax) ov += (E / emax - 1) * 260 * dt; // supera la rigidez → deriva
          if (absq === 0) ov += rng.gauss() * 30 * sqdt;
          this.offV[i] = ov;
          this.off[i] += ov * dt;
          // vertical: enfoque algo más fuerte, mismo ruido del régimen
          let ozv = this.offZV[i];
          ozv += (-(absq > 0 ? 64 : 0) * this.offZ[i] - 0.6 * ozv) * dt + rng.gauss() * sigma * 0.6 * sqdt;
          if (absq === 0) ozv += rng.gauss() * 20 * sqdt;
          this.offZV[i] = ozv;
          this.offZ[i] += ozv * dt;

          g.sample(s[i]);
          const xx = g.sx + g.snx * this.off[i];
          const yy = g.sy + g.sny * this.off[i];

          if (Math.abs(this.off[i]) > ap || Math.abs(this.offZ[i]) > ap * 0.8) {
            // pérdida: sale tangente a la guía con un empujón lateral
            state[i] = PState.DEFLECTED;
            const v = beta * C_WORLD;
            const sgn = this.off[i] > 0 ? 1 : -1;
            this.vx[i] = -g.sny * v + g.snx * sgn * 90;
            this.vy[i] = g.snx * v + g.sny * sgn * 90;
            this.vz[i] = Math.sign(this.offZ[i]) * 70;
            this.life[i] = 1.4;
            this.age[i] = 0;
            this.totals.lost++;
          } else if (absq > 0 && E > emax * 0.86 && rng.next() < 1.6 * dt) {
            // extracción hacia el núcleo
            state[i] = PState.IMPACT;
            this.sx[i] = xx;
            this.sy[i] = yy;
            this.sz[i] = this.offZ[i];
            this.age[i] = 0;
          } else {
            const sec = (s[i] * SECTORS) | 0;
            if (rng.next() < collK * kd.crossSection * (sc[sec] - 1) * dt) {
              state[i] = PState.COLLIDED;
              this.age[i] = 0;
              this.vx[i] = -g.sny * beta * C_WORLD;
              this.vy[i] = g.snx * beta * C_WORLD;
              this.vz[i] = 0;
              this.totals.collisions++;
              this.addEvent();
            }
          }
          this.x[i] = xx;
          this.y[i] = yy;
          this.z[i] = this.offZ[i];
          break;
        }

        case PState.IMPACT: {
          const k = Math.min(age / IMPACT_TIME, 1);
          const a0 = Math.atan2(this.sy[i], this.sx[i]);
          const r0 = Math.hypot(this.sx[i], this.sy[i]);
          const r = r0 * Math.pow(1 - k, 1.35);
          const a = a0 + k * 2.4;
          this.x[i] = Math.cos(a) * r;
          this.y[i] = Math.sin(a) * r;
          this.z[i] = this.sz[i] * Math.pow(1 - k, 1.35);
          if (k >= 1) {
            this.totals.impacts++;
            this.addEvent();
            this.coreFlash = Math.min(this.coreFlash + 0.08 + Math.min(this.E[i] * 0.01, 0.12), 4);
            const kd = OBJECT_KINDS[this.kind[i]];
            this.vx[i] = this.vy[i] = 0;
            const sp = 260 + 380 * Math.min(this.E[i] / emaxUnit, 3);
            this.spawnFragments(i, kd.fragments[0] + 1, kd.fragments[1] + 2, sp, false);
            this.kill(i);
          }
          break;
        }

        case PState.COLLIDED: {
          if (age > 0.14) {
            const kd = OBJECT_KINDS[this.kind[i]];
            this.spawnFragments(i, kd.fragments[0], kd.fragments[1], 160, true);
            this.kill(i);
          }
          break;
        }

        case PState.FRAGMENT:
        case PState.DEFLECTED: {
          this.x[i] += this.vx[i] * dt;
          this.y[i] += this.vy[i] * dt;
          this.z[i] += this.vz[i] * dt;
          if (st === PState.FRAGMENT) {
            this.vx[i] *= drag;
            this.vy[i] *= drag;
            this.vz[i] *= drag;
          }
          this.life[i] -= dt;
          if (this.life[i] <= 0) this.kill(i);
          break;
        }
      }
    }

    this.coreFlash *= Math.exp(-dt * 2.2);
    this.updatesWindow += processed;

    // ventanas temporales de telemetría
    this.eventBinT += dt;
    if (this.eventBinT >= 0.1) {
      this.eventBinT -= 0.1;
      this.eventBinIdx = (this.eventBinIdx + 1) % this.eventBins.length;
      this.eventBins[this.eventBinIdx] = 0;
    }
    this.currentT += dt;
    if (this.currentT >= 1 / 30) {
      this.currentT -= 1 / 30;
      let cur = 0;
      for (let k = 0; k < SECTORS; k++) cur += sc[k];
      this.current[this.currentIdx] = cur;
      this.currentIdx = (this.currentIdx + 1) % CURRENT_LEN;
    }
  }

  // -------------------------------------------------------------- snapshot
  snapshot(): Snapshot {
    const g = this.geom;
    const byState = [0, 0, 0, 0, 0, 0, 0];
    const emaxRef = this.emaxFor(1);
    const histMax = emaxRef * 2.5;
    const hist = new Float32Array(HIST_BINS);
    const matrix = new Float32Array(MATRIX_COLS * MATRIX_ROWS);
    const rMax = g.R * 1.9;
    let sumE = 0;
    let maxE = 0;
    let nAcc = 0;
    let sumBeta = 0;

    for (let i = 0; i < CAPACITY; i++) {
      const st = this.state[i];
      if (st === PState.DEAD) continue;
      byState[st]++;
      if (st === PState.ACCEL) {
        const E = this.E[i];
        sumE += E;
        nAcc++;
        if (E > maxE) maxE = E;
        const gamma = 1 + E / this.m[i];
        sumBeta += Math.sqrt(1 - 1 / (gamma * gamma));
        const b = Math.min(HIST_BINS - 1, ((E / histMax) * HIST_BINS) | 0);
        hist[b]++;
      }
      if (st !== PState.INJECT || this.age[i] >= 0) {
        const xx = this.x[i];
        const yy = this.y[i];
        const ang = (Math.atan2(yy, xx) / (Math.PI * 2) + 1) % 1;
        const rr = Math.hypot(xx, yy) / rMax;
        if (rr < 1) {
          const c = Math.min(MATRIX_COLS - 1, (ang * MATRIX_COLS) | 0);
          const r = Math.min(MATRIX_ROWS - 1, (rr * MATRIX_ROWS) | 0);
          matrix[r * MATRIX_COLS + c]++;
        }
      }
    }

    // historia de corriente ordenada cronológicamente
    const current = new Float32Array(CURRENT_LEN);
    for (let k = 0; k < CURRENT_LEN; k++) current[k] = this.current[(this.currentIdx + k) % CURRENT_LEN];

    let events = 0;
    for (let k = 0; k < this.eventBins.length; k++) if (k !== this.eventBinIdx) events += this.eventBins[k];
    events = (events / (this.eventBins.length - 1)) * 10;

    return {
      time: this.time,
      alive: this.alive,
      capacity: CAPACITY,
      byState,
      meanE: nAcc ? sumE / nAcc : 0,
      maxE,
      emaxRef,
      hist,
      matrix,
      matrixCols: MATRIX_COLS,
      matrixRows: MATRIX_ROWS,
      current,
      eventsPerSec: events,
      updatesPerSec: this.updatesPerSec,
      totals: { ...this.totals },
      weights: Array.from(g.weights),
      modeIndex: g.dominantMode(),
      live: { radius: g.R / WORLD_PER_METER, frequency: g.f, amplitude: g.A, phase: g.phase },
      pathLength: g.length / WORLD_PER_METER,
      aperture: g.aperture / WORLD_PER_METER,
      instability: g.instability,
      meanBeta: nAcc ? sumBeta / nAcc : 0,
    };
  }

  /** Posiciones s (0..1) de los gaps RF, para el renderer y las etiquetas. */
  gapPositions(): number[] {
    const out: number[] = [];
    // los máximos de cos(GAPS·2π·s − φ) están en s = (φ/2π + k)/GAPS
    const base = this.geom.phase / (Math.PI * 2);
    for (let k = 0; k < GAPS; k++) out.push((((base + k) / GAPS) % 1 + 1) % 1);
    return out;
  }
}
