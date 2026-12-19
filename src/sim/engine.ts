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
 *
 * Objetos macroscópicos (manzanas, edificios…): son eléctricamente neutros,
 * así que el acelerador NO los acelera ni los curva. Se quedan quietos dentro
 * del tubo, en la línea del haz, y es el haz el que choca contra ellos:
 *   · Cada partícula que los cruza interactúa con probabilidad
 *     1 − exp(−t/λ), t = espesor másico (kg/m²), λ ≈ 830 kg/m² (longitud de
 *     interacción nuclear). Si interactúa se absorbe y genera una lluvia de
 *     secundarias que deposita una fracción de su energía; si no, pierde
 *     ≈ 2 MeV por g/cm² por ionización y sufre dispersión múltiple.
 *   · Cada macro-partícula representa `beamN` partículas reales: la energía
 *     depositada (J) calienta el objeto según su masa y calor específico.
 *   · Termodinámica: calor sensible, ebullición del agua (calor latente),
 *     radiación térmica, y el desenlace según el material: la fruta revienta
 *     si hierve deprisa, la madera se carboniza (en vacío no hay llama), los
 *     metales se funden, una batería Li-ion entra en fuga térmica.
 *   · Las cavidades RF calientan como un microondas lo que tiene agua o
 *     conduce; los imanes arrastran lo ferromagnético hasta pegarlo.
 */
import { Geometry, WORLD_PER_METER } from './geometry';
import { RNG } from './rng';
import { PState, TStatus, type FieldParams, type Snapshot, type TargetKindSummary, type Totals } from './types';
import { MIXES, OBJECT_KINDS, kindByKey, type Material } from '../presets/objects';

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
/** Longitud de interacción nuclear (kg/m²) — ≈ 83 g/cm² para materia común. */
const LAMBDA_I = 830;
const J_PER_GEV = 1.602e-10;
const LATENT = 2.26e6; // J/kg, vaporización del agua
const SIGMA_SB = 5.67e-8;
const T_AMB = 20;
const TBINS = 512;
/** Potencia de ebullición por kg a partir de la cual la fruta revienta. */
const BURST_W_PER_KG = 15000;
/** 1 GeV/c en kg·m/s. */
const KGMS_PER_GEV = 5.344e-19;
/** Velocidad de salida del vapor (m/s): su retroceso empuja al objeto. */
const V_VAPOR = 450;
/** Aceleración diamagnética máxima del agua en el gradiente de un cuadrupolo (m/s²). */
const DIA_ACC = 2;
const V_MAX = 150;
const EPS0 = 8.854e-12;
const E_CHARGE = 1.602e-19;
/** Tensión del inyector electrostático (V): da el empujón inicial. */
const V_INJ = 1.5e5;
/** Tensión de pico de cada gap RF a amplitud 1 (V). */
const V_GAP = 2.5e5;
/** Campo máximo de los imanes superconductores (T). */
const B_MAX = 8.3;
/** Potencial máximo que aguanta un objeto en vacío antes de descargarse (V). */
const V_LIMIT = 5e6;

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

  // ---- blancos (objetos macroscópicos) ----
  /** Temperatura en °C. */
  readonly temp = new Float32Array(CAPACITY);
  /** Agua restante, fracción de la masa. */
  readonly water = new Float32Array(CAPACITY);
  /** Masa real en kg (con variación por ejemplar). */
  readonly massKg = new Float32Array(CAPACITY);
  /** Potencia depositada suavizada (W). */
  readonly power = new Float32Array(CAPACITY);
  /** Energía depositada en este paso (J), se vacía cada paso. */
  private readonly qStep = new Float32Array(CAPACITY);
  readonly tstatus = new Uint8Array(CAPACITY);
  /** 1 = pegado a un imán. */
  readonly stuck = new Uint8Array(CAPACITY);
  private readonly steamAcc = new Float32Array(CAPACITY);
  /** Impulso recibido del haz en este paso (kg·m/s, a lo largo del haz). */
  private readonly pStep = new Float32Array(CAPACITY);
  /** Carga eléctrica actual y máxima del objeto (C). */
  readonly charge = new Float32Array(CAPACITY);
  readonly qmax = new Float32Array(CAPACITY);
  /** Golpe pendiente (velocidad de impacto, m/s) para procesar en el próximo paso. */
  private readonly impact = new Float32Array(CAPACITY);
  /** Cargador electrostático: mantiene los objetos cargados a su máximo. */
  charger = true;
  private readonly kindLastDestroy = new Uint8Array(OBJECT_KINDS.length);
  private readonly binHead = new Int32Array(TBINS);
  private readonly binNext = new Int32Array(CAPACITY);
  private targetCount = 0;
  /** Partículas reales que representa cada macro-partícula del haz. */
  beamN = 1e14;
  /** Protección de máquina: si el haz pierde mucho contra objetos, se descarga. */
  protection = false;
  private readonly absorbBins = new Float32Array(10);
  private readonly kindEnergy = new Float64Array(OBJECT_KINDS.length);
  private readonly kindDestroyed = new Uint32Array(OBJECT_KINDS.length);

  private readonly free = new Int32Array(CAPACITY);
  private freeTop = 0;
  alive = 0;

  // ---- telemetría ----
  totals: Totals = { injected: 0, collisions: 0, impacts: 0, lost: 0, fragments: 0, absorbed: 0, dumps: 0, destroyed: 0 };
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
    this.totals = { injected: 0, collisions: 0, impacts: 0, lost: 0, fragments: 0, absorbed: 0, dumps: 0, destroyed: 0 };
    this.absorbBins.fill(0);
    this.kindEnergy.fill(0);
    this.kindDestroyed.fill(0);
    this.kindLastDestroy.fill(0);
    this.lastDumpTime = -1;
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
      if (kd.mat) {
        this.off[i] = rng.gauss() * g.aperture * 0.05;
        this.offZ[i] = rng.gauss() * g.aperture * 0.05;
        this.offV[i] = this.offZV[i] = 0;
      }
      this.injS[i] = rng.range(-0.012, 0.012);
      const mat = kd.mat;
      if (mat) {
        // objeto macroscópico: neutro, no se acelera; se coloca en la línea
        // del haz en un punto al azar del anillo y queda ahí como blanco
        this.q[i] = 0;
        this.E[i] = 0;
        this.injS[i] = rng.range(0.03, 0.97);
        this.massKg[i] = mat.massKg * rng.range(0.85, 1.15);
        this.temp[i] = T_AMB;
        this.water[i] = mat.water;
        this.power[i] = 0;
        this.qStep[i] = 0;
        this.pStep[i] = 0;
        this.impact[i] = 0;
        // carga máxima: limitada por el campo en la superficie (emisión de
        // campo / ruptura superficial) y por el potencial total en vacío
        const cond = mat.conductive || mat.water > 0.3;
        const V = Math.min((cond ? 1e9 : 2e8) * mat.rM, V_LIMIT);
        this.qmax[i] = 4 * Math.PI * EPS0 * mat.rM * V;
        this.charge[i] = 0;
        this.tstatus[i] = TStatus.OK;
        this.stuck[i] = 0;
        this.steamAcc[i] = 0;
      }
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
    this.buildTargetBins();
    this.updateGapCache();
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
            state[i] = OBJECT_KINDS[this.kind[i]].mat ? PState.TARGET : PState.ACCEL;
            s[i] = this.injS[i] - Math.floor(this.injS[i]);
            this.vx[i] = 0;
            if (state[i] === PState.TARGET && this.charger) {
              // el inyector electrostático lo carga y le da su primer empujón: ½mv² = qV
              this.charge[i] = this.qmax[i];
              this.vx[i] = Math.min(V_MAX, Math.sqrt((2 * this.qmax[i] * V_INJ) / this.massKg[i]));
            }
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
          const s0 = s[i];
          s[i] += (beta * C_WORLD * dt) / L;
          if (s[i] >= 1) s[i] -= 1;
          if (this.targetCount > 0 && this.beamHits(i, s0, s[i], L)) break;
          E = this.E[i];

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

        case PState.TARGET: {
          this.updateTarget(i, dt, L);
          break;
        }

        case PState.STEAM: {
          this.x[i] += this.vx[i] * dt;
          this.y[i] += this.vy[i] * dt;
          this.z[i] += this.vz[i] * dt;
          this.vz[i] += 18 * dt;
          this.vx[i] *= drag;
          this.vy[i] *= drag;
          this.life[i] -= dt;
          if (this.life[i] <= 0) this.kill(i);
          break;
        }

        case PState.SPARK:
        case PState.FRAGMENT:
        case PState.DEFLECTED: {
          this.x[i] += this.vx[i] * dt;
          this.y[i] += this.vy[i] * dt;
          this.z[i] += this.vz[i] * dt;
          if (st === PState.FRAGMENT || st === PState.SPARK) {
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
      this.absorbBins[this.eventBinIdx] = 0;
      if (this.protection) this.checkProtection();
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
    const byState = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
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
      ...this.targetSummary(),
      beamN: this.beamN,
    };
  }

  // ------------------------------------------------------------- blancos
  private readonly gapCache = [0, 0, 0, 0];
  private fxBudget = 0;
  /** Tiempo de simulación del último beam dump (para el aviso del HUD). */
  lastDumpTime = -1;

  private updateGapCache() {
    const gp = this.gapPositions();
    for (let k = 0; k < GAPS; k++) this.gapCache[k] = gp[k];
    // límite de partículas visuales (vapor/chispas) por paso
    this.fxBudget = this.alive < CAPACITY * 0.85 ? 40 : 0;
  }

  /** Indexa los blancos por posición s (lista enlazada por bin). */
  private buildTargetBins() {
    this.binHead.fill(-1);
    let n = 0;
    const { state, s } = this;
    for (let i = 0; i < CAPACITY; i++) {
      if (state[i] !== PState.TARGET) continue;
      const b = ((s[i] - Math.floor(s[i])) * TBINS) | 0;
      this.binNext[i] = this.binHead[b];
      this.binHead[b] = i;
      n++;
    }
    this.targetCount = n;
  }

  /**
   * La partícula i avanzó de s0 a s1: ¿cruzó algún blanco? Devuelve true si
   * quedó absorbida.
   */
  private beamHits(i: number, s0: number, s1: number, L: number): boolean {
    const a = s0;
    const b = s1 < s0 ? s1 + 1 : s1;
    const b0 = Math.floor(a * TBINS);
    const b1 = Math.floor(b * TBINS);
    for (let bb = b0; bb <= b1; bb++) {
      let t = this.binHead[bb % TBINS];
      while (t >= 0) {
        let st = this.s[t];
        if (st < a) st += 1;
        // el slot pudo liberarse y reutilizarse durante este mismo paso
        if (st > a && st <= b && this.state[t] === PState.TARGET) {
          // aceptancia geométrica: ¿el objeto tapa la posición transversal de la partícula?
          const half = (OBJECT_KINDS[this.kind[t]].modelSize ?? 12) * 0.45;
          if (Math.abs(this.off[i] - this.off[t]) < half && Math.abs(this.offZ[i] - this.offZ[t]) < half) {
            if (this.hitTarget(i, t, L)) return true;
          }
        }
        t = this.binNext[t];
      }
    }
    return false;
  }

  private hitTarget(i: number, t: number, L: number): boolean {
    const mat = OBJECT_KINDS[this.kind[t]].mat!;
    const areal = this.tstatus[t] === TStatus.MELTED ? mat.areal * 0.7 : mat.areal;
    const E = this.E[i];
    const N = this.beamN;
    if (this.rng.next() < 1 - Math.exp(-areal / LAMBDA_I)) {
      // interacción nuclear → lluvia hadrónica. Un blanco fino deja escapar
      // casi todas las secundarias; uno grueso las contiene (beam dump).
      const fdep = 0.08 + 0.85 * (1 - Math.exp(-areal / 2500));
      this.deposit(t, E * fdep * J_PER_GEV * N);
      // la partícula absorbida le entrega todo su momento (p ≈ E/c)
      this.pStep[t] += Math.sqrt(E * E + 2 * E * Math.max(this.m[i], 0)) * KGMS_PER_GEV * N;
      // los protones absorbidos lo cargan positivamente
      this.charge[t] = Math.min(this.qmax[t], this.charge[t] + N * E_CHARGE * Math.max(this.q[i], 0));
      this.spawnSparks(t, 2 + ((this.rng.next() * 3) | 0), L, 1);
      this.totals.absorbed++;
      this.absorbBins[this.eventBinIdx]++;
      this.addEvent();
      this.kill(i);
      return true;
    }
    if (this.q[i] !== 0) {
      // ionización (≈ 2 MeV por g/cm²) + dispersión múltiple de Coulomb
      const dE = Math.min(E * 0.5, 0.0002 * areal);
      this.E[i] = E - dE;
      this.deposit(t, dE * J_PER_GEV * N);
      this.pStep[t] += dE * KGMS_PER_GEV * N;
      const kick = (6 * Math.sqrt(areal)) / Math.max(E, 0.3);
      this.offV[i] += this.rng.gauss() * kick;
      this.offZV[i] += this.rng.gauss() * kick;
    }
    return false;
  }

  private deposit(t: number, J: number) {
    this.qStep[t] += J;
    this.kindEnergy[this.kind[t]] += J;
  }

  /** Chispas (secundarias) que salen del blanco t, sobre todo hacia delante. */
  private spawnSparks(t: number, n: number, L: number, fwd: number) {
    if (this.fxBudget <= 0) return;
    const g = this.geom;
    const rng = this.rng;
    g.sample(this.s[t]);
    const tx = -g.sny;
    const ty = g.snx;
    for (let k = 0; k < n && this.fxBudget > 0; k++) {
      const j = this.alloc();
      if (j < 0) return;
      this.fxBudget--;
      this.kind[j] = this.kind[t];
      this.state[j] = PState.SPARK;
      this.q[j] = 0;
      this.E[j] = 0;
      const sp = rng.range(120, 360);
      const a = rng.gauss() * 0.7;
      const ca = Math.cos(a) * fwd;
      const sa = Math.sin(a);
      this.vx[j] = (tx * ca + g.snx * sa) * sp;
      this.vy[j] = (ty * ca + g.sny * sa) * sp;
      this.vz[j] = rng.gauss() * sp * 0.35;
      this.x[j] = this.px[j] = this.x[t];
      this.y[j] = this.py[j] = this.y[t];
      this.z[j] = this.z[t];
      this.age[j] = 0;
      this.life[j] = rng.range(0.2, 0.55);
    }
    void L;
  }

  private spawnSteam(t: number, n: number, smoke: boolean) {
    const rng = this.rng;
    const size = OBJECT_KINDS[this.kind[t]].modelSize ?? 12;
    for (let k = 0; k < n && this.fxBudget > 0; k++) {
      const j = this.alloc();
      if (j < 0) return;
      this.fxBudget--;
      this.kind[j] = this.kind[t];
      this.state[j] = PState.STEAM;
      // m < 0 marca humo (oscuro) en lugar de vapor (blanco)
      this.m[j] = smoke ? -1 : 1;
      this.q[j] = 0;
      this.E[j] = 0;
      this.vx[j] = rng.gauss() * 14;
      this.vy[j] = rng.gauss() * 14;
      this.vz[j] = rng.range(10, 30);
      this.x[j] = this.px[j] = this.x[t] + rng.gauss() * size * 0.2;
      this.y[j] = this.py[j] = this.y[t] + rng.gauss() * size * 0.2;
      this.z[j] = this.z[t] + size * 0.3;
      this.age[j] = 0;
      this.life[j] = rng.range(0.8, 1.8);
    }
  }

  /** Destrucción violenta (fruta que revienta, batería que explota). */
  private destroyTarget(i: number, status: number) {
    this.tstatus[i] = status;
    const explode = status === TStatus.EXPLODED;
    const smash = status === TStatus.SMASHED;
    const mat = OBJECT_KINDS[this.kind[i]].mat!;
    this.fxBudget += 40;
    this.spawnSteam(i, explode ? 10 : smash ? 0 : 18, explode);
    this.spawnSparks(i, explode ? 26 : smash && mat.conductive ? 10 : 0, this.geom.length, 0);
    this.E[i] = 0;
    this.spawnFragments(i, 10, 18, explode ? 260 : smash ? 120 : 150, false);
    // energía mecánica de la explosión (la mayor parte de la química se va en calor)
    if (!smash) this.blast(i, explode ? 600 : 60 * Math.min(this.massKg[i], 5));
    this.kindLastDestroy[this.kind[i]] = status;
    this.totals.destroyed++;
    this.kindDestroyed[this.kind[i]]++;
    this.addEvent();
    this.kill(i);
  }

  private updateTarget(i: number, dt: number, L: number) {
    const kd = OBJECT_KINDS[this.kind[i]];
    const mat = kd.mat!;
    if (this.impact[i] > 0) {
      const vi = this.impact[i];
      this.impact[i] = 0;
      if (this.handleImpact(i, vi, mat, L)) return;
    }
    const g = this.geom;
    const rng = this.rng;
    const m = this.massKg[i];
    const s = this.s[i];

    // --- calor que entra: haz (acumulado en qStep) + cavidades RF
    let Qin = this.qStep[i];
    const Qbeam = Qin;
    let dmBoil = 0;
    this.qStep[i] = 0;
    const absorb = this.water[i] + (mat.conductive ? 0.6 : 0);
    if (absorb > 0 && g.A > 0.01) {
      let w = 0;
      for (let k = 0; k < GAPS; k++) {
        let d = Math.abs(s - this.gapCache[k]);
        d = Math.min(d, 1 - d) * L;
        const u = d / (g.aperture * 3);
        w += Math.exp(-u * u);
      }
      if (w > 0.01) {
        // como un microondas: hasta ≈2,5 kW, menos si el objeto es diminuto
        const P = 2500 * g.A * g.A * Math.min(absorb, 1) * w * Math.min(1, m / 0.05);
        Qin += P * dt;
        this.kindEnergy[this.kind[i]] += P * dt;
        if (mat.conductive && rng.next() < w * g.A * dt * 5) this.spawnSparks(i, 4, L, 0);
      }
    }
    const Pin = Qin / dt;
    this.power[i] += (Pin - this.power[i]) * Math.min(1, dt * 2);

    // --- calor que sale: radiación térmica (en vacío no hay convección)
    let T = this.temp[i];
    const Tk = T + 273.15;
    const area = 6 * Math.pow(m / 1200, 2 / 3);
    const Prad = 0.8 * SIGMA_SB * area * (Tk * Tk * Tk * Tk - 293.15 ** 4);
    const Q = Qin - Prad * dt;

    let st = this.tstatus[i];
    const C = m * mat.c;
    if (this.water[i] > 0.002 && T >= 100 && Q > 0) {
      // ebullición: el calor se va en evaporar agua (calor latente)
      const dm = Q / LATENT;
      dmBoil = dm;
      this.water[i] = Math.max(0, this.water[i] - dm / m);
      const pPerKg = this.power[i] / m;
      if (st !== TStatus.CHARRED && st !== TStatus.MELTED) st = TStatus.BOILING;
      // la presión del vapor dentro de la piel revienta la fruta si hierve deprisa
      if ((mat.type === 'fruit' || (mat.type === 'organic' && m < 1)) && pPerKg > BURST_W_PER_KG) {
        this.destroyTarget(i, TStatus.BURST);
        return;
      }
      this.steamAcc[i] += dt * Math.min(20, 2 + pPerKg / 300);
    } else {
      T = Math.max(T_AMB, T + Q / C);
    }
    this.temp[i] = T;

    // --- desenlace según el material
    if (mat.type === 'battery' && T >= (mat.melt ?? 150)) {
      this.destroyTarget(i, TStatus.EXPLODED);
      return;
    }
    if (st === TStatus.DENTED) {
      if (mat.melt !== undefined && mat.type !== 'battery' && T >= mat.melt) st = TStatus.MELTED;
    } else if (st !== TStatus.CHARRED && st !== TStatus.MELTED) {
      if ((mat.type === 'fruit' || mat.type === 'organic') && T >= 300) st = TStatus.CHARRED;
      else if (mat.melt !== undefined && mat.type !== 'battery' && T >= mat.melt) st = TStatus.MELTED;
      else if (st === TStatus.BOILING && (this.water[i] <= 0.002 || T < 99)) st = mat.water > 0 && this.water[i] < mat.water * 0.5 ? TStatus.DRY : TStatus.WARM;
      else if (st !== TStatus.BOILING && st !== TStatus.DRY) st = T > 35 ? TStatus.WARM : TStatus.OK;
    }
    this.tstatus[i] = st;
    if (st === TStatus.CHARRED && T > 200) this.steamAcc[i] += dt * 2;
    if (this.steamAcc[i] >= 1) {
      const n = Math.floor(this.steamAcc[i]);
      this.steamAcc[i] -= n;
      this.spawnSteam(i, n, st === TStatus.CHARRED || mat.type === 'rubber');
    }

    // --- dinámica a lo largo del tubo (vx = velocidad en m/s)
    this.moveTarget(i, dt, L, mat, st, Qbeam, Qin, dmBoil);

    // --- posición: lo fundido escurre hasta el fondo del tubo
    if (st === TStatus.MELTED) this.offZ[i] += (-g.aperture * 0.75 - this.offZ[i]) * Math.min(1, dt * 1.5);
    g.sample(this.s[i]);
    this.x[i] = g.sx + g.snx * this.off[i];
    this.y[i] = g.sy + g.sny * this.off[i];
    this.z[i] = this.offZ[i];
  }

  /**
   * Cómo actúa el acelerador sobre un objeto macroscópico.
   *
   * Carga: el inyector electrostático (o los protones del haz que absorbe)
   * lo carga hasta el máximo que aguanta su superficie en vacío:
   * Q = 4πε₀·r·V, con V limitado por el campo superficial (≈ 1 GV/m en
   * conductores, 0,2 GV/m en aislantes) y por ≈ 5 MV en total. La relación
   * carga/masa cae como 1/(ρ·r²): un pato de goma tiene ≈ 10⁻³ C/kg, una
   * manzana ≈ 10⁻⁴, un coche ≈ 10⁻⁷ y un edificio ≈ 10⁻¹⁰.
   *
   * Aceleración: cada gap RF que cruza le da ΔE = q·V_gap·A (sincronizado,
   * como en un acelerador de polvo). Lo ligero sale disparado; lo pesado
   * apenas se mueve.
   *
   * Curvatura: para seguir el anillo necesita B = m·v/(q·R). Los imanes dan
   * como mucho 8,3 T, así que casi ningún objeto se puede curvar: se va
   * hacia la pared exterior por inercia, rebota, se descarga en parte al
   * tocarla y, si el golpe es fuerte, se rompe según su material.
   *
   * Además: imanes (el hierro es atraído y se pega; el agua y la madera son
   * diamagnéticas y se repelen), impulso del haz, retroceso del vapor,
   * explosiones vecinas, choques entre objetos y rozamiento.
   */
  private moveTarget(i: number, dt: number, L: number, mat: Material, st: number, Qbeam: number, Qin: number, dmBoil: number) {
    const kd = OBJECT_KINDS[this.kind[i]];
    const g = this.geom;
    const m = this.massKg[i];
    const s = this.s[i];
    const pBeam = this.pStep[i];
    this.pStep[i] = 0;
    const size = kd.modelSize ?? 12;
    const W = WORLD_PER_METER;

    // cargador electrostático
    if (this.charger) this.charge[i] += (this.qmax[i] - this.charge[i]) * Math.min(1, dt / 0.7);
    const q = this.charge[i];

    if (st === TStatus.MELTED) this.vx[i] *= Math.exp(-dt * 6);
    if (m > 1e5) {
      // un edificio o un asteroide no cabe: queda atascado en el tubo
      this.vx[i] = 0;
      return;
    }
    if (this.stuck[i]) {
      // pegado al imán: sólo lo despega un golpe muy fuerte
      if (Math.abs(this.vx[i]) > 15) this.stuck[i] = 0;
      else {
        this.vx[i] = 0;
        return;
      }
    }
    let v = this.vx[i];

    // --- imanes (fuerzas sobre el material)
    const sq = Math.round((s - 1 / 24) * 12) / 12 + 1 / 24;
    if (mat.ferro >= 0.1 && m < 20000) {
      let d = sq + (((i % 7) - 3) * size * 0.55) / L - s;
      d -= Math.round(d);
      const dist = d * L; // mundo
      if (Math.abs(dist) < 2 && Math.abs(v) < 40) {
        // se estrella contra el imán (como un objeto metálico junto a una resonancia)
        if (Math.abs(v) > 3) this.impact[i] = Math.max(this.impact[i], Math.abs(v));
        this.stuck[i] = 1;
        this.s[i] = s + d - Math.floor(s + d);
        this.vx[i] = 0;
        return;
      }
      const acc = (5 + 80 * mat.ferro) / (1 + m / 3000); // m/s²
      v += Math.sign(dist) * acc * dt;
    } else {
      const chi =
        mat.type === 'fruit' || mat.type === 'organic'
          ? mat.water + (1 - mat.water) * 0.7
          : mat.type === 'rubber'
            ? 0.9
            : mat.type === 'rock' || mat.type === 'concrete'
              ? 0
              : mat.type === 'metal'
                ? -0.15
                : 0.3;
      let d = s - sq;
      d -= Math.round(d);
      const u = (d * L) / (g.aperture * 2.5);
      const f = u * Math.exp(0.5 - u * u) * Math.SQRT2;
      v += DIA_ACC * chi * f * dt;
    }

    // --- impulso del haz y retroceso del vapor
    v += pBeam / m;
    if (dmBoil > 0) {
      const beamFrac = Qin > 0 ? Qbeam / Qin : 0;
      const side = ((i * 2654435761) >>> 0) % 2 ? 1 : -1;
      v += ((dmBoil * V_VAPOR) / m) * (beamFrac + (1 - beamFrac) * 0.3 * side);
    }

    // --- campo eléctrico de los gaps RF (sólo si tiene carga)
    const dir = v >= 0 ? 1 : -1;
    const ns0 = s + (v * W * dt) / L;
    if (q > 0 && g.A > 0.01) {
      const dE = q * V_GAP * g.A;
      for (let k = 0; k < GAPS; k++) {
        const gp = this.gapCache[k];
        let d0 = gp - s;
        d0 -= Math.round(d0);
        let d1 = gp - ns0;
        d1 -= Math.round(d1);
        const halfGap = (g.aperture * 0.6) / L;
        if (Math.abs(v) > 0.4 && d0 * d1 < 0 && Math.abs(d0) < 0.05) {
          // cruzó el gap: ½mv² += q·V
          v = dir * Math.min(V_MAX, Math.sqrt(v * v + (2 * dE) / m));
          if (dE / m > 20) this.spawnSparks(i, 1, L, 0);
        } else if (Math.abs(v) <= 0.4 && Math.abs(d0) < halfGap) {
          // quieto dentro del gap: el campo lo empuja hacia delante
          v += (dE / (m * 2)) * dt;
        }
      }
    }

    // --- curvatura: ¿pueden los imanes mantenerlo en la órbita?
    const Rm = g.R / W;
    const ac = (v * v) / Rm; // aceleración centrípeta necesaria
    let bend = 0;
    if (q > 0 && v !== 0) bend = Math.min(1, (B_MAX * q * Rm) / (m * Math.abs(v)));
    const aOut = ac * (1 - bend); // lo que los imanes no consiguen curvar
    let ov = this.offV[i];
    ov += aOut * W * dt;
    if (bend > 0.99) ov += (-4 * this.off[i] - 2 * ov) * dt; // los cuadrupolos lo enfocan
    let off = this.off[i] + ov * dt;
    const lim = Math.max(0, g.aperture - size * 0.35);
    let contact = false;
    if (Math.abs(off) >= lim) {
      off = Math.sign(off) * lim;
      const vPerp = Math.abs(ov) / W;
      const e = mat.type === 'rubber' ? 0.8 : 0.3;
      if (vPerp > 1.5) {
        // golpe contra la pared del tubo: rebota y se descarga en parte
        this.impact[i] = Math.max(this.impact[i], vPerp);
        ov = -e * ov;
        // rozamiento durante el golpe: frena la marcha (μ ≈ 0,3)
        const dv = 0.3 * (1 + e) * vPerp;
        v = Math.abs(v) <= dv ? 0 : v - Math.sign(v) * dv;
        this.charge[i] *= 0.6;
        if (mat.conductive && vPerp > 5) this.spawnSparks(i, 3, L, 0);
      } else {
        ov = 0;
        contact = true;
      }
    }
    this.off[i] = off;
    this.offV[i] = ov;

    // --- rozamiento: soporte (μ≈0,03) y pared cuando la roza (μ≈0,15)
    let fr = 0.3 * dt;
    if (contact) {
      fr += 0.15 * aOut * dt;
      this.charge[i] *= Math.exp(-dt * 0.3); // tocar la pared lo descarga
    }
    v = Math.abs(v) <= fr ? 0 : v - Math.sign(v) * fr;
    v = Math.max(-V_MAX, Math.min(V_MAX, v));

    if (v !== 0) v = this.collideTargets(i, v, s, L, size, m);
    this.vx[i] = v;
    if (v !== 0) {
      const ns = s + (v * W * dt) / L;
      this.s[i] = ns - Math.floor(ns);
    }
  }

  /** Efecto de un golpe (contra la pared u otro objeto). Devuelve true si lo destruyó. */
  private handleImpact(i: number, vImp: number, mat: Material, L: number): boolean {
    const m = this.massKg[i];
    // parte de la energía del golpe se vuelve calor
    this.temp[i] += (0.25 * m * vImp * vImp) / (m * mat.c);
    if (mat.type === 'battery' && vImp > 35) {
      this.destroyTarget(i, TStatus.EXPLODED);
      return true;
    }
    if (mat.crush !== undefined && vImp >= mat.crush) {
      if (mat.breakMode === 'burst') {
        this.destroyTarget(i, TStatus.BURST);
        return true;
      }
      if (mat.breakMode === 'smash' || (mat.breakMode === 'dent' && vImp >= mat.crush * 3)) {
        this.destroyTarget(i, TStatus.SMASHED);
        return true;
      }
      if (mat.breakMode === 'dent' && this.tstatus[i] !== TStatus.MELTED) this.tstatus[i] = TStatus.DENTED;
    }
    if (vImp > 4) this.spawnSparks(i, mat.conductive ? 4 : 1, L, 0);
    return false;
  }

  /** Choque 1D (inelástico, e = 0,3) contra el primer objeto que tenga delante. */
  private collideTargets(i: number, v: number, s: number, L: number, size: number, m: number): number {
    const span = Math.ceil(((size * 0.5 + 20) / L) * TBINS);
    const b0 = Math.floor(s * TBINS);
    const dir = Math.sign(v);
    for (let k = 0; k <= span; k++) {
      const bb = (((b0 + dir * k) % TBINS) + TBINS) % TBINS;
      let j = this.binHead[bb];
      while (j >= 0) {
        if (j !== i && this.state[j] === PState.TARGET) {
          let d = this.s[j] - s;
          d -= Math.round(d);
          const gap = d * L * dir;
          const reach = (size + (OBJECT_KINDS[this.kind[j]].modelSize ?? 12)) * 0.42;
          if (gap > 0 && gap < reach && Math.abs(this.off[j] - this.off[i]) < reach) {
            const vj = this.vx[j];
            if ((v - vj) * dir > 0) {
              const mj = this.stuck[j] ? 1e9 : this.massKg[j];
              const e = 0.3;
              const rel = Math.abs(v - vj);
              if (rel > 2) {
                this.impact[i] = Math.max(this.impact[i], rel);
                this.impact[j] = Math.max(this.impact[j], rel);
              }
              const vcm = (m * v + mj * vj) / (m + mj);
              const nv = vcm - e * (v - vcm);
              if (!this.stuck[j]) this.vx[j] = vcm - e * (vj - vcm);
              return nv;
            }
          }
        }
        j = this.binNext[j];
      }
    }
    return v;
  }

  /** Onda expansiva: empuja a los objetos cercanos, más cuanto más ligeros y cerca. */
  private blast(i: number, energyJ: number) {
    const L = this.geom.length;
    const s = this.s[i];
    const R = 90; // mundo
    const m0 = Math.max(this.massKg[i], 0.05);
    const J0 = Math.sqrt(2 * energyJ * m0);
    for (let j = 0; j < CAPACITY; j++) {
      if (j === i || this.state[j] !== PState.TARGET) continue;
      let d = this.s[j] - s;
      d -= Math.round(d);
      const dist = Math.abs(d * L);
      if (dist > R) continue;
      const sz = OBJECT_KINDS[this.kind[j]].modelSize ?? 12;
      const frac = Math.min(0.06, (sz * sz) / (16 * Math.max(dist, sz * 0.5) ** 2));
      const dv = Math.min(25, (J0 * frac) / this.massKg[j]);
      this.vx[j] = Math.max(-V_MAX, Math.min(V_MAX, this.vx[j] + Math.sign(d || 1) * dv));
      if (dv > 15) this.stuck[j] = 0;
    }
  }

  /** Protección de máquina: demasiadas partículas perdidas contra objetos → beam dump. */
  private checkProtection() {
    let abs = 0;
    for (let k = 0; k < this.absorbBins.length; k++) if (k !== this.eventBinIdx) abs += this.absorbBins[k];
    abs = (abs / (this.absorbBins.length - 1)) * 10;
    let nAcc = 0;
    for (let i = 0; i < CAPACITY; i++) if (this.state[i] === PState.ACCEL) nAcc++;
    if (nAcc > 20 && abs > Math.max(25, nAcc * 0.2)) {
      for (let i = 0; i < CAPACITY; i++) if (this.state[i] === PState.ACCEL) this.kill(i);
      this.totals.dumps++;
      this.absorbBins.fill(0);
      this.lastDumpTime = this.time;
    }
  }

  private targetSummary(): { targets: TargetKindSummary[]; depositW: number; absorbRate: number; moving: number } {
    const nk = OBJECT_KINDS.length;
    const cnt = new Int32Array(nk);
    const sumT = new Float64Array(nk);
    const maxT = new Float32Array(nk);
    const stuck = new Int32Array(nk);
    const pw = new Float64Array(nk);
    const stc = new Int32Array(nk * 10);
    const maxV = new Float32Array(nk);
    const qm = new Float64Array(nk);
    const chf = new Float64Array(nk);
    let depositW = 0;
    let moving = 0;
    for (let i = 0; i < CAPACITY; i++) {
      if (this.state[i] !== PState.TARGET) continue;
      if (Math.abs(this.vx[i]) > 0.3) moving++;
      const k = this.kind[i];
      cnt[k]++;
      sumT[k] += this.temp[i];
      if (this.temp[i] > maxT[k]) maxT[k] = this.temp[i];
      stuck[k] += this.stuck[i];
      pw[k] += this.power[i];
      depositW += this.power[i];
      stc[k * 10 + this.tstatus[i]]++;
      const av = Math.abs(this.vx[i]);
      if (av > maxV[k]) maxV[k] = av;
      qm[k] += this.qmax[i] / this.massKg[i];
      chf[k] += this.qmax[i] > 0 ? this.charge[i] / this.qmax[i] : 0;
    }
    const targets: TargetKindSummary[] = [];
    for (let k = 0; k < nk; k++) {
      const mat = OBJECT_KINDS[k].mat;
      if (!mat || (cnt[k] === 0 && this.kindDestroyed[k] === 0)) continue;
      let status = 0;
      let best = -1;
      // el estado "más grave" presente gana si afecta a ≥ 1 ejemplar
      for (const sId of [TStatus.MELTED, TStatus.CHARRED, TStatus.DENTED, TStatus.BOILING, TStatus.DRY, TStatus.WARM, TStatus.OK]) {
        if (stc[k * 10 + sId] > 0 && best < 0) {
          status = sId;
          best = sId;
        }
      }
      if (cnt[k] === 0) status = this.kindLastDestroy[k] || TStatus.BURST;
      targets.push({
        kind: k,
        count: cnt[k],
        destroyed: this.kindDestroyed[k],
        maxT: cnt[k] ? maxT[k] : 0,
        meanT: cnt[k] ? sumT[k] / cnt[k] : 0,
        status,
        stuck: stuck[k],
        energyJ: this.kindEnergy[k],
        powerW: pw[k],
        pInt: 1 - Math.exp(-mat.areal / LAMBDA_I),
        maxV: maxV[k],
        qm: cnt[k] ? qm[k] / cnt[k] : 0,
        chargeFrac: cnt[k] ? chf[k] / cnt[k] : 0,
      });
    }
    let abs = 0;
    for (let k = 0; k < this.absorbBins.length; k++) if (k !== this.eventBinIdx) abs += this.absorbBins[k];
    return { targets, depositW, absorbRate: (abs / (this.absorbBins.length - 1)) * 10, moving };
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
