/** Estados posibles de cada objeto dentro del acelerador. */
export const PState = {
  DEAD: 0,
  INJECT: 1, // viajando desde el inyector hacia la guía
  ACCEL: 2, // capturado en la guía y ganando energía
  IMPACT: 3, // extraído, cae en espiral hacia el núcleo
  COLLIDED: 4, // choque dentro del anillo (flash breve)
  FRAGMENT: 5, // producto de una colisión / decaimiento
  DEFLECTED: 6, // perdió el enfoque y escapa de la guía
  TARGET: 7, // objeto macroscópico detenido en la línea del haz (blanco)
  STEAM: 8, // vapor / humo que sale de un blanco (sólo visual)
  SPARK: 9, // chispas de una lluvia de partículas secundarias (sólo visual)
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
  'blanco',
  'vapor',
  'chispas',
] as const;

/** Estado físico de un objeto macroscópico sometido al acelerador. */
export const TStatus = {
  OK: 0,
  WARM: 1,
  BOILING: 2,
  BURST: 3,
  CHARRED: 4,
  MELTED: 5,
  EXPLODED: 6,
  DRY: 7,
  SMASHED: 8,
  DENTED: 9,
} as const;
export const TSTATUS_LABELS = ['intacto', 'calentándose', 'hirviendo', 'reventó', 'carbonizado', 'fundido', 'explotó', 'seco/cocido', 'hecho pedazos', 'abollado'] as const;

/** Resumen por tipo de objeto para el HUD. */
export interface TargetKindSummary {
  kind: number;
  count: number;
  /** Destruidos (reventados/explotados) desde el inicio. */
  destroyed: number;
  maxT: number;
  meanT: number;
  /** Estado más frecuente (TStatus). */
  status: number;
  stuck: number;
  /** Energía depositada acumulada (J). */
  energyJ: number;
  /** Potencia depositada ahora (W). */
  powerW: number;
  /** Fracción de partículas que lo cruzan y quedan absorbidas. */
  pInt: number;
  /** Velocidad máxima actual (m/s). */
  maxV: number;
  /** Relación carga/masa máxima (C/kg). */
  qm: number;
  /** Carga media actual respecto del máximo (0–1). */
  chargeFrac: number;
}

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
  /** Partículas del haz absorbidas por objetos. */
  absorbed: number;
  /** Disparos del sistema de protección (beam dump). */
  dumps: number;
  /** Objetos destruidos. */
  destroyed: number;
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
  targets: TargetKindSummary[];
  /** Potencia total depositada en objetos (W). */
  depositW: number;
  /** Partículas absorbidas por segundo. */
  absorbRate: number;
  /** Objetos que se están desplazando por el tubo. */
  moving: number;
  beamN: number;
}
