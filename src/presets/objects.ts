/**
 * Catálogo de objetos inyectables y presets de escenario.
 * Las unidades son arbitrarias pero coherentes: masa en "GeV/c²", carga en e,
 * energía en GeV. `resonance` es la frecuencia RF (MHz) a la que el objeto
 * se acelera mejor: ligeros → alta frecuencia, pesados → baja frecuencia.
 */
export type ShapeKind = 'dot' | 'square' | 'diamond' | 'ring' | 'cross';

export interface ObjectKind {
  id: number;
  key: string;
  name: string;
  short: string;
  mass: number;
  charge: number;
  energy0: number;
  resonance: number;
  /** Sección eficaz relativa (probabilidad de choque dentro del anillo). */
  crossSection: number;
  size: number;
  color: [number, number, number];
  shape: ShapeKind;
  fragments: [number, number];
}

export const OBJECT_KINDS: ObjectKind[] = [
  {
    id: 0, key: 'electron', name: 'Electrones', short: 'e⁻',
    mass: 0.05, charge: -1, energy0: 0.05, resonance: 10.2, crossSection: 0.35,
    size: 0.8, color: [255, 244, 214], shape: 'dot', fragments: [1, 2],
  },
  {
    id: 1, key: 'proton', name: 'Protones', short: 'p⁺',
    mass: 0.94, charge: 1, energy0: 0.1, resonance: 6.2, crossSection: 0.8,
    size: 1, color: [255, 190, 92], shape: 'dot', fragments: [2, 4],
  },
  {
    id: 2, key: 'ion', name: 'Iones pesados', short: 'Pb⁸²',
    mass: 14, charge: 6, energy0: 0.4, resonance: 2.4, crossSection: 2.2,
    size: 1.45, color: [255, 128, 46], shape: 'ring', fragments: [4, 8],
  },
  {
    id: 3, key: 'sphere', name: 'Esferas metálicas', short: 'Fe●',
    mass: 40, charge: 3, energy0: 0.2, resonance: 1.2, crossSection: 3,
    size: 1.8, color: [212, 214, 218], shape: 'ring', fragments: [5, 9],
  },
  {
    id: 4, key: 'cube', name: 'Cubos / fragmentos', short: '■',
    mass: 18, charge: 0.6, energy0: 0.3, resonance: 4.2, crossSection: 2.6,
    size: 1.5, color: [232, 204, 128], shape: 'square', fragments: [3, 6],
  },
  {
    id: 5, key: 'probe', name: 'Micro-sondas', short: '◆',
    mass: 2.4, charge: 1.6, energy0: 0.15, resonance: 8.2, crossSection: 0.6,
    size: 1.2, color: [150, 228, 206], shape: 'diamond', fragments: [2, 3],
  },
  {
    id: 6, key: 'neutral', name: 'Neutros (sin carga)', short: 'n⁰',
    mass: 1, charge: 0, energy0: 0.6, resonance: 6, crossSection: 0.5,
    size: 1, color: [180, 170, 150], shape: 'cross', fragments: [1, 2],
  },
];

/** "Enjambre" no es un tipo: es una mezcla ponderada de todos. */
export const SWARM_KEY = 'swarm';
export const SWARM_MIX = [0.3, 0.25, 0.1, 0.06, 0.09, 0.15, 0.05];

export interface InjectPreset {
  key: string;
  name: string;
  short: string;
}

export const INJECT_PRESETS: InjectPreset[] = [
  ...OBJECT_KINDS.map((k) => ({ key: k.key, name: k.name, short: k.short })),
  { key: SWARM_KEY, name: 'Enjambre mixto', short: '⁂' },
];

export const STRESS_LEVELS = [500, 2000, 5000] as const;
export const BURST_SIZES = [10, 50, 200, 1000] as const;

export interface FieldPreset {
  name: string;
  radius: number;
  frequency: number;
  amplitude: number;
  phaseDeg: number;
}

/** Presets de campo: saltan a cada régimen geométrico. */
export const FIELD_PRESETS: FieldPreset[] = [
  { name: 'Sincrotrón', radius: 110, frequency: 1, amplitude: 0.7, phaseDeg: 0 },
  { name: 'Elíptico', radius: 100, frequency: 3.2, amplitude: 0.6, phaseDeg: 40 },
  { name: 'Cavidad RF', radius: 95, frequency: 5.6, amplitude: 0.85, phaseDeg: 0 },
  { name: 'Espiral', radius: 120, frequency: 8, amplitude: 0.6, phaseDeg: 90 },
  { name: 'Lissajous', radius: 105, frequency: 10.8, amplitude: 0.5, phaseDeg: 0 },
];

export function kindByKey(key: string): ObjectKind | undefined {
  return OBJECT_KINDS.find((k) => k.key === key);
}
