/**
 * Geometría acoplada radio/frecuencia.
 *
 * La guía del acelerador es una curva cerrada que se obtiene mezclando cinco
 * "modos" geométricos con pesos continuos que dependen de la frecuencia:
 *
 *   f ≈ 1 MHz    → anillo circular clásico
 *   f ≈ 3 MHz    → órbita elíptica (excentricidad creciente)
 *   f ≈ 5.5 MHz  → cavidad RF lobulada con onda estacionaria
 *   f ≈ 8 MHz    → espiral de inyección (doble espiral cerrada)
 *   f ≈ 10.5 MHz → patrón de interferencia / Lissajous
 *
 * Como los pesos son funciones suaves y los parámetros "vivos" persiguen al
 * objetivo con un filtro exponencial, mover los sliders nunca produce saltos.
 * La curva se re-muestrea por longitud de arco en una LUT para que las
 * partículas avancen a velocidad uniforme sobre ella.
 */
import type { FieldParams } from './types';

export const MODE_NAMES = [
  'ANILLO CIRCULAR',
  'ÓRBITA ELÍPTICA',
  'CAVIDAD RF LOBULADA',
  'ESPIRAL DE INYECCIÓN',
  'INTERFERENCIA LISSAJOUS',
] as const;
export const MODE_SHORT = ['RING', 'ELLIP', 'RF-LOBE', 'SPIRAL', 'LISSAJ'] as const;

const CENTERS = [1, 3, 5.5, 8, 10.5];
const WIDTH = 1.75;
const TAU = Math.PI * 2;

/** Metros → unidades de mundo. */
export const WORLD_PER_METER = 2.5;

/** Pesos (normalizados) de cada modo para una frecuencia dada. */
export function modeWeights(f: number, out: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < CENTERS.length; i++) {
    const d = Math.abs(f - CENTERS[i]) / WIDTH;
    const w = d < 1 ? (1 - d * d) * (1 - d * d) : 0;
    out[i] = w;
    sum += w;
  }
  if (sum < 1e-6) {
    out.fill(0);
    out[f < CENTERS[0] ? 0 : CENTERS.length - 1] = 1;
    return out;
  }
  for (let i = 0; i < CENTERS.length; i++) out[i] /= sum;
  return out;
}

const smooth01 = (x: number) => {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c * c * (3 - 2 * c);
};

export class Geometry {
  static readonly N = 720;

  /** Valores vivos (suavizados) */
  R = 100 * WORLD_PER_METER;
  f = 1;
  A = 0.6;
  phase = 0;

  readonly weights = new Float32Array(5);
  /** Curva re-muestreada por longitud de arco: índice 0..N (N == 0). */
  readonly x = new Float32Array(Geometry.N + 1);
  readonly y = new Float32Array(Geometry.N + 1);
  readonly nx = new Float32Array(Geometry.N + 1);
  readonly ny = new Float32Array(Geometry.N + 1);
  length = 1;
  /** Índice de inestabilidad transversal (0..~1.2) del régimen actual. */
  instability = 0.1;
  /** Semiancho de la guía en unidades de mundo. */
  aperture = 25;

  private readonly rawX = new Float32Array(Geometry.N + 1);
  private readonly rawY = new Float32Array(Geometry.N + 1);
  private readonly cum = new Float32Array(Geometry.N + 1);
  private t = 0;

  // salida de sample()
  sx = 0;
  sy = 0;
  snx = 0;
  sny = 0;

  constructor(params: FieldParams) {
    this.snap(params);
  }

  /** Copia los parámetros sin interpolar (reset). */
  snap(p: FieldParams) {
    this.R = p.radius * WORLD_PER_METER;
    this.f = p.frequency;
    this.A = p.amplitude;
    this.phase = p.phase;
    this.rebuild();
  }

  update(target: FieldParams, dt: number) {
    this.t += dt;
    const k = 1 - Math.exp(-dt * 4.5);
    this.R += (target.radius * WORLD_PER_METER - this.R) * k;
    this.f += (target.frequency - this.f) * k;
    this.A += (target.amplitude - this.A) * k;
    let dp = target.phase - this.phase;
    dp = Math.atan2(Math.sin(dp), Math.cos(dp));
    this.phase += dp * k;
    this.rebuild();
  }

  private point(u: number, out: { x: number; y: number }) {
    const { R, f, A, phase, weights: w, t } = this;
    const th = u * TAU;
    let x = 0;
    let y = 0;

    // 0. anillo circular
    if (w[0] > 1e-4) {
      x += w[0] * R * Math.cos(th);
      y += w[0] * R * Math.sin(th);
    }
    // 1. órbita elíptica rotada por la fase
    if (w[1] > 1e-4) {
      const ecc = 0.16 + 0.24 * smooth01((f - 1.8) / 2.6);
      const a = R * (1 + ecc);
      const b = R * (1 - ecc);
      const ex = a * Math.cos(th);
      const ey = b * Math.sin(th);
      const c = Math.cos(phase * 0.5 + 0.4);
      const s = Math.sin(phase * 0.5 + 0.4);
      x += w[1] * (ex * c - ey * s);
      y += w[1] * (ex * s + ey * c);
    }
    // 2. cavidad RF lobulada (número de lóbulos continuo, onda estacionaria)
    if (w[2] > 1e-4) {
      const nf = 3 + smooth01((f - 3.8) / 3.6) * 3; // 3 → 6 lóbulos
      const n0 = Math.floor(nf);
      const fr = nf - n0;
      const standing = 0.72 + 0.28 * Math.sin(t * TAU * (0.25 + f * 0.04));
      const amp = 0.17 * standing * (0.55 + 0.45 * A);
      const lobes = (1 - fr) * Math.cos(n0 * th + phase) + fr * Math.cos((n0 + 1) * th + phase);
      const r = R * (1 + amp * lobes);
      x += w[2] * r * Math.cos(th);
      y += w[2] * r * Math.sin(th);
    }
    // 3. espiral de inyección: sale y vuelve a entrar (curva cerrada)
    if (w[3] > 1e-4) {
      const tri = 1 - Math.abs(2 * u - 1);
      const r = R * (0.42 + 0.62 * smooth01(tri));
      const a = th * 3 + phase;
      x += w[3] * r * Math.cos(a);
      y += w[3] * r * Math.sin(a);
    }
    // 4. interferencia radial / Lissajous (3:2 → 5:4)
    if (w[4] > 1e-4) {
      const fl = smooth01((f - 9.4) / 2.6);
      const lx = (1 - fl) * Math.sin(3 * th + phase + Math.PI / 2) + fl * Math.sin(5 * th + phase + Math.PI / 2);
      const ly = (1 - fl) * Math.sin(2 * th) + fl * Math.sin(4 * th);
      const ripple = 1 + 0.06 * Math.sin(th * 14 + t * 3) * A;
      x += w[4] * R * 1.05 * lx * ripple;
      y += w[4] * R * 1.05 * ly * ripple;
    }
    out.x = x;
    out.y = y;
  }

  private rebuild() {
    const N = Geometry.N;
    modeWeights(this.f, this.weights);
    const p = { x: 0, y: 0 };
    const { rawX, rawY, cum, x, y, nx, ny } = this;

    for (let i = 0; i <= N; i++) {
      if (i === N) {
        rawX[N] = rawX[0];
        rawY[N] = rawY[0];
      } else {
        this.point(i / N, p);
        rawX[i] = p.x;
        rawY[i] = p.y;
      }
    }
    cum[0] = 0;
    for (let i = 1; i <= N; i++) {
      cum[i] = cum[i - 1] + Math.hypot(rawX[i] - rawX[i - 1], rawY[i] - rawY[i - 1]);
    }
    const L = Math.max(cum[N], 1);
    this.length = L;

    // re-muestreo uniforme por longitud de arco
    let j = 0;
    for (let i = 0; i < N; i++) {
      const target = (i / N) * L;
      while (j < N - 1 && cum[j + 1] < target) j++;
      const seg = cum[j + 1] - cum[j];
      const fr = seg > 1e-9 ? (target - cum[j]) / seg : 0;
      x[i] = rawX[j] + (rawX[j + 1] - rawX[j]) * fr;
      y[i] = rawY[j] + (rawY[j + 1] - rawY[j]) * fr;
    }
    x[N] = x[0];
    y[N] = y[0];

    // normales; orientadas "hacia afuera" según el área con signo
    let area = 0;
    for (let i = 0; i < N; i++) area += x[i] * y[i + 1] - x[i + 1] * y[i];
    const sign = area >= 0 ? 1 : -1;
    for (let i = 0; i < N; i++) {
      const a = i === 0 ? N - 1 : i - 1;
      const b = i + 1;
      const tx = x[b] - x[a];
      const ty = y[b] - y[a];
      const len = Math.hypot(tx, ty) || 1;
      nx[i] = (ty / len) * sign;
      ny[i] = (-tx / len) * sign;
    }
    nx[N] = nx[0];
    ny[N] = ny[0];

    const w = this.weights;
    const radiusM = this.R / WORLD_PER_METER;
    this.instability =
      (w[0] * 0.1 + w[1] * 0.22 + w[2] * 0.45 + w[3] * 0.38 + w[4] * 0.8) *
      (1 + Math.max(0, this.f / 12 - radiusM / 160) * 0.8);
    this.aperture = 10 + this.R * 0.06;
  }

  /** Muestra la curva en s ∈ [0,1) (fracción de longitud de arco). */
  sample(s: number) {
    const N = Geometry.N;
    const u = s - Math.floor(s);
    const fi = u * N;
    const i = fi | 0;
    const fr = fi - i;
    const { x, y, nx, ny } = this;
    this.sx = x[i] + (x[i + 1] - x[i]) * fr;
    this.sy = y[i] + (y[i + 1] - y[i]) * fr;
    this.snx = nx[i] + (nx[i + 1] - nx[i]) * fr;
    this.sny = ny[i] + (ny[i + 1] - ny[i]) * fr;
  }

  dominantMode(): number {
    let best = 0;
    for (let i = 1; i < 5; i++) if (this.weights[i] > this.weights[best]) best = i;
    return best;
  }
}
