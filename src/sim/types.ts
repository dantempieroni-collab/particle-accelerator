/** Estados posibles de cada objeto dentro del acelerador. */
export const PState = {
  DEAD: 0,
  INJECT: 1, // viajando desde el inyector hacia la guía
  ACCEL: 2, // capturado en la guía y ganando energía
  IMPACT: 3, // extraído, cae en espiral hacia el núcleo
  COLLIDED: 4, // choque dentro del anillo (flash breve)
  FRAGMENT: 5, // producto de una colisión / decaimiento
  DEFLECTED: 6, // perdió el enfoque y escapa de la guía
} as const;
export type PStateId = (typeof PState)[keyof typeof PState];

export const STATE_LABELS = [
  'libre',
  'inyectando',
  'acelerando',
  'impacto',
  'colisionado',
  'fragmentado',
  'deflectado',
] as const;

/** Parámetros de campo controlados desde el HUD. */
export interface FieldParams {
  /** Radio nominal en metros (40–160). */
  radius: number;
  /** Frecuencia RF en MHz (0.5–12). */
  frequency: number;
  /** Amplitud RF normalizada (0–1). */
  amplitude: number;
  /** Fase RF en radianes. */
  phase: number;
}

export interface Totals {
  injected: number;
  collisions: number;
  impacts: number;
  lost: number;
  fragments: number;
}

/** Foto agregada (≈10 Hz) que consume el HUD. */
export interface Snapshot {
  time: number;
  alive: number;
  capacity: number;
  byState: number[];
  meanE: number;
  maxE: number;
  emaxRef: number;
  hist: Float32Array;
  matrix: Float32Array;
  matrixCols: number;
  matrixRows: number;
  current: Float32Array;
  eventsPerSec: number;
  updatesPerSec: number;
  totals: Totals;
  weights: number[];
  modeIndex: number;
  live: FieldParams;
  pathLength: number;
  aperture: number;
  instability: number;
  meanBeta: number;
}
