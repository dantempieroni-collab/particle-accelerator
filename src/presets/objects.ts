/**
 * Catálogo de objetos inyectables y presets de escenario.
 * Las unidades son arbitrarias pero coherentes: masa en "GeV/c²", carga en e,
 * energía en GeV. `resonance` es la frecuencia RF (MHz) a la que el objeto
 * se acelera mejor: ligeros → alta frecuencia, pesados → baja frecuencia.
 */
export type ShapeKind = 'dot' | 'square' | 'diamond' | 'ring' | 'cross';

/** Modelos 3D low-poly para objetos cotidianos (ver render/models.ts). */
export type ModelKey =
  | 'apple' | 'building' | 'car' | 'banana' | 'duck' | 'piano' | 'cow' | 'satellite'
  | 'asteroid' | 'watermelon' | 'ball' | 'rocket' | 'pizza' | 'phone' | 'tree';

export type Category = 'particle' | 'everyday';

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
  category: Category;
  /** Sólo objetos cotidianos: modelo 3D y su tamaño en unidades de mundo. */
  model?: ModelKey;
  modelSize?: number;
  /** Masa real, como texto (la masa de simulación es una escala jugable). */
  realMass?: string;
  note?: string;
}

export const OBJECT_KINDS: ObjectKind[] = [
  {
    id: 0, key: 'electron', name: 'Electrones', short: 'e⁻',
    mass: 0.05, charge: -1, energy0: 0.05, resonance: 10.2, crossSection: 0.35,
    size: 0.8, color: [255, 244, 214], shape: 'dot', fragments: [1, 2], category: 'particle',
  },
  {
    id: 1, key: 'proton', name: 'Protones', short: 'p⁺',
    mass: 0.94, charge: 1, energy0: 0.1, resonance: 6.2, crossSection: 0.8,
    size: 1, color: [255, 190, 92], shape: 'dot', fragments: [2, 4], category: 'particle',
  },
  {
    id: 2, key: 'ion', name: 'Iones pesados', short: 'Pb⁸²',
    mass: 14, charge: 6, energy0: 0.4, resonance: 2.4, crossSection: 2.2,
    size: 1.45, color: [255, 128, 46], shape: 'ring', fragments: [4, 8], category: 'particle',
  },
  {
    id: 3, key: 'sphere', name: 'Esferas metálicas', short: 'Fe●',
    mass: 40, charge: 3, energy0: 0.2, resonance: 1.2, crossSection: 3,
    size: 1.8, color: [212, 214, 218], shape: 'ring', fragments: [5, 9], category: 'particle',
  },
  {
    id: 4, key: 'cube', name: 'Cubos / fragmentos', short: '■',
    mass: 18, charge: 0.6, energy0: 0.3, resonance: 4.2, crossSection: 2.6,
    size: 1.5, color: [232, 204, 128], shape: 'square', fragments: [3, 6], category: 'particle',
  },
  {
    id: 5, key: 'probe', name: 'Micro-sondas', short: '◆',
    mass: 2.4, charge: 1.6, energy0: 0.15, resonance: 8.2, crossSection: 0.6,
    size: 1.2, color: [150, 228, 206], shape: 'diamond', fragments: [2, 3], category: 'particle',
  },
  {
    id: 6, key: 'neutral', name: 'Neutros (sin carga)', short: 'n⁰',
    mass: 1, charge: 0, energy0: 0.6, resonance: 6, crossSection: 0.5,
    size: 1, color: [180, 170, 150], shape: 'cross', fragments: [1, 2], category: 'particle',
  },
  ...everyday([
    // key, nombre, símbolo, masa sim, carga inducida, f resonante, sección eficaz, color, modelo, tamaño, masa real, nota
    ['apple', 'Manzanas', '🍎', 22, 2.4, 2.8, 3.2, [214, 48, 40], 'apple', 11, '≈ 150 g', 'Se parte en trozos rojos al chocar. Mejor con f baja.'],
    ['building', 'Edificios', '🏢', 260, 12, 0.8, 9, [150, 168, 190], 'building', 36, '≈ 50 000 t', 'Enorme y lento: más ancho que la guía. Necesita R grande y f muy baja.'],
    ['car', 'Coches', '🚗', 90, 6, 1.6, 6, [70, 170, 190], 'car', 24, '≈ 1 200 kg', 'Pesado. Gira sobre sí mismo mientras orbita.'],
    ['banana', 'Plátanos', '🍌', 16, 2, 3.6, 2.6, [246, 210, 70], 'banana', 14, '≈ 120 g', 'Ligero para su tamaño; resuena hacia 3–4 MHz.'],
    ['duck', 'Patos de goma', '🦆', 6, 1.6, 5.2, 2, [255, 214, 40], 'duck', 12, '≈ 30 g', 'Muy ligero: acelera rápido en la cavidad RF.'],
    ['piano', 'Pianos', '🎹', 140, 7, 1.1, 7, [40, 36, 34], 'piano', 26, '≈ 300 kg', 'Al impactar suelta muchos fragmentos.'],
    ['cow', 'Vacas', '🐄', 110, 5, 1.3, 7, [236, 232, 222], 'cow', 26, '≈ 600 kg', 'Sí, una vaca. Esférica no: low-poly.'],
    ['satellite', 'Satélites', '🛰️', 70, 8, 2.2, 5, [232, 190, 90], 'satellite', 24, '≈ 250 kg', 'Mucha carga inducida en los paneles: se enfoca bien.'],
    ['asteroid', 'Asteroides', '☄️', 180, 4, 0.9, 8, [140, 122, 104], 'asteroid', 20, '≈ 10⁹ t', 'Roca densa: difícil de acelerar, se pierde con facilidad.'],
    ['watermelon', 'Sandías', '🍉', 45, 3, 2.2, 4.5, [60, 150, 70], 'watermelon', 17, '≈ 5 kg', 'Fragmentos verdes y rojos por todas partes.'],
    ['ball', 'Balones', '⚽', 12, 2.2, 4.4, 2.4, [240, 240, 236], 'ball', 12, '≈ 430 g', 'Ligero y estable en el anillo circular.'],
    ['rocket', 'Cohetes', '🚀', 75, 6, 2.6, 5, [236, 236, 240], 'rocket', 28, '≈ 500 t', 'Alineado o no, acaba en el núcleo.'],
    ['pizza', 'Pizzas', '🍕', 9, 1.8, 4.8, 2.2, [240, 176, 70], 'pizza', 14, '≈ 120 g por porción', 'Porciones que giran en el haz.'],
    ['phone', 'Teléfonos', '📱', 8, 3.5, 6.4, 1.8, [70, 120, 220], 'phone', 12, '≈ 180 g', 'Mucha carga para su masa: resuena alto (≈ 6 MHz).'],
    ['tree', 'Árboles', '🌲', 120, 5, 1.0, 7.5, [60, 130, 70], 'tree', 30, '≈ 2 t', 'Grande y frondoso: alta sección eficaz.'],
  ]),
];

type EverydayRow = [string, string, string, number, number, number, number, [number, number, number], ModelKey, number, string, string];

function everyday(rows: EverydayRow[]): ObjectKind[] {
  return rows.map(([key, name, short, mass, charge, resonance, crossSection, color, model, modelSize, realMass, note], i) => ({
    id: 7 + i,
    key, name, short, mass, charge, resonance, crossSection, color, model, modelSize, realMass, note,
    energy0: mass * 0.004,
    size: 1.2,
    shape: 'square' as const,
    fragments: [Math.max(3, Math.round(Math.sqrt(mass) * 0.5)), Math.max(5, Math.round(Math.sqrt(mass) * 0.9))] as [number, number],
    category: 'everyday' as const,
  }));
}

/** Mezclas: no son tipos, sino pesos sobre varios tipos. */
export const MIXES: Record<string, { key: string; w: number }[]> = {
  swarm: [
    { key: 'electron', w: 0.3 }, { key: 'proton', w: 0.25 }, { key: 'ion', w: 0.1 }, { key: 'sphere', w: 0.06 },
    { key: 'cube', w: 0.09 }, { key: 'probe', w: 0.15 }, { key: 'neutral', w: 0.05 },
  ],
  everyday: OBJECT_KINDS.filter((k) => k.category === 'everyday').map((k) => ({ key: k.key, w: 1 })),
};

export interface InjectPreset {
  key: string;
  name: string;
  short: string;
  category: Category;
}

export const INJECT_PRESETS: InjectPreset[] = [
  ...OBJECT_KINDS.map((k) => ({ key: k.key, name: k.name, short: k.short, category: k.category })),
  { key: 'swarm', name: 'Enjambre mixto', short: '⁂', category: 'particle' },
  { key: 'everyday', name: 'Mezcla de todo', short: '🎲', category: 'everyday' },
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
