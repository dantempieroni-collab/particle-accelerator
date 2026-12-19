# Particle Accelerator · SIM-01

Simulador interactivo **3D** de acelerador de partículas en el navegador, hecho con **React + TypeScript + Vite + three.js (WebGL)**.

El build genera **un único `dist/index.html`** con todo dentro (three.js incluido): se abre con doble clic, sin servidor ni instalación.
Estética de consola técnica: fondo obsidiana, líneas doradas/ámbar, núcleo luminoso con bloom y telemetría en tiempo real.

![stack](https://img.shields.io/badge/React-19-d9a74a?style=flat-square) ![stack](https://img.shields.io/badge/TypeScript-strict-d9a74a?style=flat-square) ![stack](https://img.shields.io/badge/Vite-8-d9a74a?style=flat-square) ![stack](https://img.shields.io/badge/three.js-r187-d9a74a?style=flat-square)

## Características

- **Geometría acoplada a radio y frecuencia.** La guía del acelerador es una curva cerrada que mezcla cinco modos con pesos continuos según `f`:

  | f (MHz) | régimen |
  |---|---|
  | ≈ 1 | anillo circular clásico |
  | ≈ 3 | órbita elíptica (excentricidad creciente, rotada por la fase) |
  | ≈ 5.5 | cavidad RF lobulada con onda estacionaria (3 → 6 lóbulos, con número de lóbulos continuo) |
  | ≈ 8 | espiral de inyección (doble espiral cerrada) |
  | ≈ 10.5 | patrón de interferencia / Lissajous (3:2 → 5:4) |

  Los parámetros vivos persiguen al slider con un filtro exponencial y la curva se re-muestrea por longitud de arco en cada paso, así que los cambios de forma no producen saltos. El radio escala la geometría, la apertura de la guía y la energía máxima confinable.
- **Física simplificada pero acoplada:** rigidez magnética (`Emax = |q|·R·k`), ganancia RF según amplitud, resonancia de cada tipo con `f` y ventanas de gap según la fase, velocidad relativista (`γ = 1 + E/m`), oscilación betatrón con ruido según la inestabilidad del régimen, choques por densidad de sector, extracción hacia el núcleo, impacto y fragmentación.
- **Inyección masiva:** pool SoA con `TypedArray`s (16 384 slots, sin basura por frame), con ráfagas, modo lluvia continuo y pruebas de estrés de 500, 2 000 y 5 000 objetos.
- **Presets de objetos:** electrones, protones, iones pesados, esferas metálicas, cubos/fragmentos, micro-sondas, neutros y enjambre mixto. Cada objeto tiene masa, carga, energía y estado (`inyectando`, `acelerando`, `impacto`, `colisionado`, `fragmentado`, `deflectado`).
- **Objetos cotidianos:** manzanas, edificios, coches, plátanos, patos de goma, pianos, vacas, satélites, asteroides, sandías, balones, cohetes, pizzas, teléfonos y árboles, más una "mezcla de todo". Cada uno es un modelo 3D low-poly hecho con primitivas de three.js (`src/render/models.ts`) y dibujado con `InstancedMesh`, así que caben miles.
- **Interacción realista con los objetos:** cada objeto tiene propiedades físicas reales (masa en kg, radio, material, fracción de agua y de hierro, calor específico, espesor másico en la línea del haz, resistencia a los golpes).
  - **El acelerador actúa sobre ellos a través de su carga**, como en un acelerador de polvo real. Un cargador electrostático (o los protones del haz que absorben) los carga hasta lo que aguanta su superficie en vacío, Q = 4πε₀·r·V, con V limitado por el campo superficial y unos 5 MV en total. La relación carga/masa cae como 1/(ρ·r²): ≈ 10⁻³ C/kg para un pato de goma, 10⁻⁴ para una manzana, 10⁻⁷ para un coche y 10⁻¹⁰ para un edificio.
  - El inyector les da un empujón (½mv² = qV), y cada gap RF que cruzan les suma q·V_gap·A. Para seguir la curva necesitarían B = m·v/(q·R), y los imanes dan como mucho 8,3 T. Por eso casi nada se puede curvar: se van contra la pared exterior, rebotan, se descargan en parte al tocarla y, si el golpe supera su resistencia, se rompen según su material (la fruta revienta, el teléfono se hace pedazos y su batería puede explotar, el coche se abolla, el pato y el balón rebotan). Lo pesado apenas se mueve y un edificio queda atascado.
  - Los objetos chocan entre sí según su masa. Con el cargador apagado son neutros: el acelerador sólo los mueve si el haz los golpea y los carga.
  - Cada partícula que cruza un objeto interactúa con probabilidad `1 − exp(−t/λ)` (λ ≈ 83 g/cm², la longitud de interacción nuclear). Si interactúa, se absorbe y genera una lluvia de secundarias (chispas); si no, pierde ≈ 2 MeV por g/cm² por ionización y se dispersa. Un pato de goma hueco frena el 0,2 % del haz, una manzana el 8 %, un árbol el 29 % y un edificio el 100 % (funciona como un *beam dump*).
  - La energía depositada calienta el objeto según su masa y calor específico, con ebullición del agua (calor latente) y radiación térmica. El desenlace depende del material: la fruta revienta si hierve deprisa, la madera y el tejido se carbonizan (en vacío no hay llama), los metales se funden y escurren al fondo del tubo, la batería de un teléfono entra en fuga térmica y explota, y un edificio o un asteroide casi no se calientan.
  - Las cavidades RF calientan como un microondas lo que tiene agua o conduce (los conductores sueltan chispas).
  - **Movimiento con fuerzas reales:** los imanes arrastran lo ferromagnético (coches, pianos, teléfonos) hasta dejarlo pegado y repelen lo diamagnético (agua, madera, plástico; el efecto que hace levitar una rana a 16 T), que se desliza hasta la zona sin campo entre dos imanes. Además: el impulso del haz absorbido (p ≈ E/c, notable a alta intensidad), el retroceso del chorro de vapor cuando algo hierve, la onda expansiva de las explosiones y el rozamiento con el soporte y con la pared.
  - Panel **Interacción con objetos**: intensidad del haz (partículas reales por punto, de 10¹⁰ a 10¹⁶), protección de máquina (*beam dump* automático), potencia depositada y, por tipo de objeto, temperatura máxima, estado y qué fracción del haz frena. Sobre la escena, etiquetas con la temperatura y el estado de los objetos más calientes (etiqueta `objetos`).
- **Presets de campo:** Sincrotrón, Elíptico, Cavidad RF, Espiral y Lissajous.
- **HUD de telemetría:** FPS, objetos, eventos/s, colisiones, impactos, pérdidas, energía media y máxima, y actualizaciones/s. También incluye histograma de energía, señal RF + corriente de haz, espectro (DFT), matriz de ocupación θ×r, barras de estado y pesos de cada modo geométrico.
- **Etiquetas flotantes** `inject · focus · accel · impact · decay`, que se pueden activar u ocultar una a una.
- **Escena 3D:** el anillo está en un plano horizontal; los objetos oscilan también en vertical (betatrón vertical), el inyector está elevado y los fragmentos salen en 3D. La guía se dibuja como un tubo (paredes, carriles superior/inferior y soportes en los cuadrupolos) y hay una columna de luz sobre el núcleo.
- **Funciona en celular:** en pantallas estrechas los paneles pasan a un dock inferior con pestañas (Campo, Inyectar, Datos) más ráfaga y pausa a mano. Un dedo gira la cámara y dos dedos hacen zoom y desplazan. La cámara se aleja sola en vertical para que el anillo entre a lo ancho. Los controles son más grandes y hay un botón para ocultar el HUD. En pantallas táctiles la resolución máxima se limita a 1.5×.
- **Control de tiempo y cámara:** pausa, cámara lenta, cámara orbital (arrastrar para girar, clic derecho para desplazar, rueda para zoom, órbita automática con `O`), seed reproducible, reset y limpiar.
- **Render WebGL con three.js:** todas las cabezas de partícula en un único `THREE.Points` con shader propio (glow + forma por tipo); estelas como `LineSegments` con alpha por vértice, construidas desde un ring buffer de posiciones en espacio de mundo (sobreviven al zoom y al pan); guías actualizadas cada frame desde la LUT de la geometría; bloom real con `UnrealBloomPass`; ganancia por densidad para que miles de objetos no saturen a blanco y **resolución dinámica** que baja la escala interna si el FPS cae de 40.

## Uso rápido

```bash
npm install
npm run dev        # servidor de desarrollo → http://localhost:5173
npm run build      # typecheck + build: dist/index.html autocontenido (ábrelo con doble clic)
npm run preview    # sirve dist/ localmente
```

Requiere Node.js ≥ 20.19 (recomendado 22).

### Atajos de teclado

| tecla | acción |
|---|---|
| `Espacio` | pausa / reanudar |
| `B` | disparar ráfaga |
| `I` | inyección continua on/off |
| `S` | alternar cámara lenta (×0.1) |
| `C` | limpiar el acelerador |
| `R` | reset reproducible con la seed |
| `V` / doble clic | volver a la vista inicial |
| `O` | órbita automática de la cámara |
| `L` | mostrar/ocultar todas las etiquetas |
| `H` | ocultar el HUD |

## Arquitectura

```
src/
├── sim/                 # motor de simulación (TS puro, sin React ni DOM)
│   ├── engine.ts        # pool SoA, paso fijo 1/120 s, estados, colisiones, haz contra objetos, termodinámica, telemetría
│   ├── geometry.ts      # modos geométricos, pesos por frecuencia, LUT por longitud de arco
│   ├── rng.ts           # PRNG mulberry32 + seed desde texto
│   └── types.ts         # estados, parámetros y snapshot
├── render/              # renderer visual (three.js / WebGL)
│   ├── renderer.ts      # escena 3D + OrbitControls, shaders de partículas y núcleo, estelas, guías,
│   │                    # bloom (UnrealBloomPass) y overlay 2D de etiquetas
├── hud/                 # HUD y controles (React)
│   ├── TopBar.tsx       # contadores en tiempo real
│   ├── ControlPanel.tsx # R, f, A, φ, tiempo, seed, display, etiquetas
│   ├── InjectionPanel.tsx # presets de objetos, ráfagas, lluvia, estrés
│   ├── ObjectsPanel.tsx # intensidad del haz, protección, temperatura y estado de cada objeto
│   ├── TelemetryPanel.tsx # paneles de gráficos
│   ├── charts.tsx       # histograma, señal, espectro, matriz, barras
│   └── ui.tsx           # primitivas (Panel colapsable, Slider, Toggle…)
├── presets/
│   └── objects.ts       # tipos de objeto, materiales reales, mezcla del enjambre, presets de campo
├── App.tsx              # cableado: loop rAF, input, atajos
├── main.tsx
└── styles.css
```

- El **motor** no conoce el DOM: se puede testear o mover a un Web Worker sin cambios.
- El **renderer** sólo lee los arrays del motor y los vuelca a buffers de GPU; React no se re-renderiza a 60 fps. El HUD recibe un `Snapshot` agregado a ~10 Hz.
- Cada aspecto se ajusta en un único sitio: las constantes físicas al inicio de `engine.ts`, los modos en `geometry.ts`, los objetos en `presets/objects.ts` y la paleta en `styles.css` y `renderer.ts`.

## Publicar en GitHub Pages

El repositorio incluye `.github/workflows/deploy.yml`, que compila y publica en cada push a `main`.

```bash
git init
git add .
git commit -m "Particle accelerator simulator"
git branch -M main
git remote add origin https://github.com/<tu-usuario>/<tu-repo>.git
git push -u origin main
```

Después, en GitHub ve a **Settings → Pages → Build and deployment → Source: GitHub Actions**. Al terminar el workflow, la app queda en `https://<tu-usuario>.github.io/<tu-repo>/`.

> `vite.config.ts` usa `base: './'` (rutas relativas), así que funciona con cualquier nombre de repositorio. Si necesitas una base absoluta: `BASE_PATH=/mi-repo/ npm run build`.

## Licencia

MIT
