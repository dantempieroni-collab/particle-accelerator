/**
 * Catálogo de objetos inyectables y presets de escenario.
 * Partículas: unidades de simulación (masa en "GeV/c²", carga en e, energía en
 * GeV); `resonance` es la frecuencia RF (MHz) a la que se aceleran mejor.
 * Objetos cotidianos: propiedades físicas reales (Material) en SI.
 */
export type ShapeKind = 'dot' | 'square' | 'diamond' | 'ring' | 'cross';

/** Modelos 3D low-poly para objetos cotidianos (ver render/models.ts). */
export type ModelKey =
  | 'apple' | 'building' | 'car' | 'banana' | 'duck' | 'piano' | 'cow' | 'satellite'
  | 'asteroid' | 'watermelon' | 'ball' | 'rocket' | 'pizza' | 'phone' | 'tree';

export type Category = 'particle' | 'everyday';

/** Tipo de material: decide qué le pasa al calentarse. */
export type MaterialType = 'fruit' | 'organic' | 'metal' | 'rock' | 'rubber' | 'battery' | 'concrete';

/**
 * Propiedades físicas reales de un objeto macroscópico. Con ellas el motor
 * calcula cómo interactúa con el haz, los imanes y las cavidades RF.
 */
export interface Material {
  type: MaterialType;
  /** Masa en kg. */
  massKg: number;
  /** Fracción de agua (0–1): se calienta con la RF y hierve a 100 °C. */
  water: number;
  /** Fracción ferromagnética (hierro/acero, 0–1): los imanes la atraen. */
  ferro: number;
  /** Conductor eléctrico: la RF induce corrientes, calor y chispas. */
  conductive: boolean;
  /** Calor específico en J/(kg·K). */
  c: number;
  /** Espesor másico que cruza el haz, en kg/m² (= g/cm² × 10). */
  areal: number;
  /** Temperatura (°C) a la que se funde, se derrite o entra en fuga térmica. */
  melt?: number;
  /** Texto con el material, para el HUD. */
  label: string;
  /** Radio equivalente en metros (fija cuánta carga eléctrica puede retener). */
  rM: number;
  /** Velocidad de impacto (m/s) a partir de la cual se rompe; sin valor = aguanta. */
  crush?: number;
  /** Qué pasa al romperse por un golpe. */
  breakMode?: 'burst' | 'smash' | 'dent';
}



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
  /** Masa real, como texto. */
  realMass?: string;
  note?: string;
  /** Sólo objetos cotidianos: propiedades físicas reales. */
  mat?: Material;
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
    ['apple', 'Manzanas', '🍎', [214, 48, 40], 'apple', 11, '150 g',
      { type: 'fruit', massKg: 0.15, water: 0.85, ferro: 0, conductive: false, c: 3600, areal: 68, label: 'fruta · 85 % agua', rM: 0.04, crush: 12, breakMode: 'burst' },
      'No tiene carga: el acelerador no la mueve ni la acelera. El haz la atraviesa (≈8 % interactúa), la calienta y, si hierve deprisa, revienta.'],
    ['building', 'Edificios', '🏢', [150, 168, 190], 'building', 36, '50 000 t',
      { type: 'concrete', massKg: 5e7, water: 0.02, ferro: 0.05, conductive: true, c: 880, areal: 6000, melt: 1500, label: 'hormigón + acero', rM: 20 },
      'Unas 7 longitudes de interacción: absorbe todo el haz, como un «beam dump». Es tan masivo que su temperatura casi no cambia.'],
    ['car', 'Coches', '🚗', [70, 170, 190], 'car', 24, '1 200 kg',
      { type: 'metal', massKg: 1200, water: 0, ferro: 0.6, conductive: true, c: 500, areal: 270, melt: 1450, label: 'acero (ferromagnético)', rM: 1.2, crush: 15, breakMode: 'dent' },
      'El acero es ferromagnético: los imanes lo arrastran hasta dejarlo pegado. Para fundirlo harían falta cientos de MJ.'],
    ['banana', 'Plátanos', '🍌', [246, 210, 70], 'banana', 14, '120 g',
      { type: 'fruit', massKg: 0.12, water: 0.75, ferro: 0, conductive: false, c: 3350, areal: 32, label: 'fruta · 75 % agua', rM: 0.05, crush: 15, breakMode: 'burst' },
      'Fino: el haz lo atraviesa casi entero (≈4 % interactúa). Se cuece y se seca.'],
    ['duck', 'Patos de goma', '🦆', [255, 214, 40], 'duck', 12, '30 g',
      { type: 'rubber', massKg: 0.03, water: 0, ferro: 0, conductive: false, c: 2000, areal: 2, melt: 180, label: 'PVC hueco', rM: 0.06 },
      'Es hueco: el haz casi no lo nota (≈0,2 %). Con calor suficiente se derrite hacia los 180 °C.'],
    ['piano', 'Pianos', '🎹', [40, 36, 34], 'piano', 26, '300 kg',
      { type: 'organic', massKg: 300, water: 0.08, ferro: 0.3, conductive: true, c: 1500, areal: 380, label: 'madera + placa de hierro', rM: 0.7, crush: 12, breakMode: 'smash' },
      'La placa de hierro hace que los imanes lo arrastren. El haz carboniza la madera muy despacio.'],
    ['cow', 'Vacas', '🐄', [236, 232, 222], 'cow', 26, '600 kg',
      { type: 'organic', massKg: 600, water: 0.6, ferro: 0, conductive: false, c: 3500, areal: 600, label: 'tejido · 60 % agua', rM: 0.8 },
      'Absorbe cerca de la mitad del haz que la cruza, pero con 600 kg se calienta muy despacio.'],
    ['satellite', 'Satélites', '🛰️', [232, 190, 90], 'satellite', 24, '250 kg',
      { type: 'metal', massKg: 250, water: 0, ferro: 0.03, conductive: true, c: 900, areal: 200, melt: 660, label: 'aluminio + electrónica', rM: 1.0, crush: 10, breakMode: 'smash' },
      'El aluminio no es ferromagnético, pero conduce: en la cavidad RF se inducen corrientes y saltan chispas. Se funde a 660 °C.'],
    ['asteroid', 'Asteroides', '☄️', [140, 122, 104], 'asteroid', 20, '10⁹ t',
      { type: 'rock', massKg: 1e12, water: 0, ferro: 0.1, conductive: false, c: 800, areal: 25000, melt: 1200, label: 'roca y hierro', rM: 460 },
      'Frena el haz por completo y ni se inmuta: no hay acelerador capaz de calentarlo.'],
    ['watermelon', 'Sandías', '🍉', [60, 150, 70], 'watermelon', 17, '5 kg',
      { type: 'fruit', massKg: 5, water: 0.92, ferro: 0, conductive: false, c: 4000, areal: 240, label: 'fruta · 92 % agua', rM: 0.11, crush: 8, breakMode: 'burst' },
      'Es 92 % agua: la cavidad RF la calienta como un microondas. Si hierve deprisa, revienta.'],
    ['ball', 'Balones', '⚽', [240, 240, 236], 'ball', 12, '430 g',
      { type: 'rubber', massKg: 0.43, water: 0, ferro: 0, conductive: false, c: 1500, areal: 6, melt: 200, label: 'cuero/goma hueco', rM: 0.11 },
      'Es hueco: el haz lo atraviesa casi sin tocarlo.'],
    ['rocket', 'Cohetes', '🚀', [236, 236, 240], 'rocket', 28, '500 t',
      { type: 'metal', massKg: 5e5, water: 0, ferro: 0.05, conductive: true, c: 900, areal: 300, melt: 660, label: 'aluminio', rM: 5, crush: 20, breakMode: 'smash' },
      'Absorbe parte del haz, pero con 500 t no se calienta. Pesa demasiado para que el imán lo mueva.'],
    ['pizza', 'Pizzas', '🍕', [240, 176, 70], 'pizza', 14, '120 g',
      { type: 'organic', massKg: 0.12, water: 0.45, ferro: 0, conductive: false, c: 2500, areal: 8, label: 'masa · 45 % agua', rM: 0.12, crush: 25, breakMode: 'smash' },
      'Casi transparente al haz, pero en la cavidad RF se recalienta y luego se tuesta.'],
    ['phone', 'Teléfonos', '📱', [70, 120, 220], 'phone', 12, '180 g',
      { type: 'battery', massKg: 0.18, water: 0, ferro: 0.05, conductive: true, c: 800, areal: 20, melt: 150, label: 'vidrio, metal, batería Li-ion', rM: 0.06, crush: 18, breakMode: 'smash' },
      'Los imanes lo atraen y la RF lo calienta. Hacia los 150 °C la batería de litio entra en fuga térmica y explota.'],
    ['tree', 'Árboles', '🌲', [60, 130, 70], 'tree', 30, '2 t',
      { type: 'organic', massKg: 2000, water: 0.5, ferro: 0, conductive: false, c: 1700, areal: 280, label: 'madera · 50 % agua', rM: 2, crush: 35, breakMode: 'smash' },
      'En el vacío no hay oxígeno, así que no arde: con calor se seca y se carboniza.'],
  ]),
];

type EverydayRow = [string, string, string, [number, number, number], ModelKey, number, string, Material, string];

function everyday(rows: EverydayRow[]): ObjectKind[] {
  return rows.map(([key, name, short, color, model, modelSize, realMass, mat, note], i) => ({
    id: 7 + i,
    key, name, short, color, model, modelSize, realMass, note, mat,
    // los campos de partícula no se usan: un objeto neutro no se acelera
    mass: mat.massKg, charge: 0, energy0: 0, resonance: 0, crossSection: 0,
    size: 1.2,
    shape: 'square' as const,
    fragments: [6, 12] as [number, number],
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
