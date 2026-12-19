import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine } from './sim/engine';
import { seedFromString } from './sim/rng';
import type { FieldParams, Snapshot } from './sim/types';
import { Renderer, DEFAULT_RENDER_OPTIONS, LABEL_KEYS, type RenderOptions } from './render/renderer';
import { ControlPanel, type UIParams } from './hud/ControlPanel';
import { ObjectsPanel } from './hud/ObjectsPanel';
import { InjectionPanel } from './hud/InjectionPanel';
import { TelemetryPanel } from './hud/TelemetryPanel';
import { TopBar } from './hud/TopBar';
import { useIsMobile } from './hud/useIsMobile';
import { kindByKey } from './presets/objects';

type Tab = 'campo' | 'inyeccion' | 'objetos' | 'telemetria';
const TABS: { id: Tab; label: string }[] = [
  { id: 'campo', label: 'Campo' },
  { id: 'inyeccion', label: 'Cargar' },
  { id: 'objetos', label: 'Objetos' },
  { id: 'telemetria', label: 'Datos' },
];

/** Estado que sobrevive a una recarga del visor (window.claude.hot, si existe). */
interface HotState { params?: UIParams }
interface HotApi { data?: HotState; snapshot?: (fn: () => HotState) => void }
const hot = (globalThis as unknown as { claude?: { hot?: HotApi } }).claude?.hot;
const saved: HotState = hot?.data ?? {};

const INITIAL_PARAMS: UIParams = { radius: 110, frequency: 1, amplitude: 0.7, phaseDeg: 0 };
const INITIAL_SEED = '1337';

const toField = (p: UIParams): FieldParams => ({
  radius: p.radius,
  frequency: p.frequency,
  amplitude: p.amplitude,
  phase: (p.phaseDeg * Math.PI) / 180,
});

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const rendererRef = useRef<Renderer | null>(null);

  const [params, setParams] = useState<UIParams>(saved.params ?? INITIAL_PARAMS);
  const [paused, setPaused] = useState(false);
  const [timeScale, setTimeScale] = useState(1);
  const [seedText, setSeedText] = useState(INITIAL_SEED);
  const [options, setOptions] = useState<RenderOptions>(() =>
    // pantallas chicas (celular): sólo las etiquetas de los objetos, para no amontonar texto
    typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 560
      ? { ...DEFAULT_RENDER_OPTIONS, labels: { inject: false, focus: false, accel: false, impact: false, decay: false, objetos: true } }
      : DEFAULT_RENDER_OPTIONS,
  );
  const [preset, setPreset] = useState('proton');
  const [burstSize, setBurstSize] = useState<number>(200);
  const [rainOn, setRainOn] = useState(false);
  const [rainRate, setRainRate] = useState(40);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [fps, setFps] = useState(60);
  const [resScale, setResScale] = useState(1);
  const [hudVisible, setHudVisible] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const [beamLog, setBeamLog] = useState(14);
  const [protection, setProtection] = useState(false);
  const [charger, setCharger] = useState(true);
  const isMobile = useIsMobile();
  const hotRef = useRef<HotState>({});
  hotRef.current = { params };

  // refs leídas por el loop (evitan re-crear el rAF)
  useEffect(() => {
    hot?.snapshot?.(() => hotRef.current);
  }, []);
  const pausedRef = useRef(paused);
  const timeScaleRef = useRef(timeScale);
  pausedRef.current = paused;
  timeScaleRef.current = timeScale;

  if (!engineRef.current) {
    engineRef.current = new Engine(toField(saved.params ?? INITIAL_PARAMS), seedFromString(INITIAL_SEED));
    engineRef.current.inject('proton', 240, 1.6);
  }

  // ---- sincronización UI → motor / renderer
  useEffect(() => engineRef.current?.setParams(toField(params)), [params]);
  useEffect(() => {
    if (rendererRef.current) rendererRef.current.options = options;
  }, [options]);
  useEffect(() => {
    const e = engineRef.current!;
    e.rainOn = rainOn;
    e.rainRate = rainRate;
    e.rainPreset = preset;
  }, [rainOn, rainRate, preset]);

  useEffect(() => {
    const e = engineRef.current!;
    e.beamN = Math.pow(10, beamLog);
    e.protection = protection;
    e.charger = charger;
  }, [beamLog, protection, charger]);

  useEffect(() => {
    if (rendererRef.current) rendererRef.current.controls.autoRotate = autoRotate;
  }, [autoRotate]);

  // ---- loop principal
  useEffect(() => {
    const canvas = canvasRef.current!;
    const engine = engineRef.current!;
    const renderer = new Renderer(canvas, overlayRef.current!, engine.capacity);
    renderer.options = options;
    rendererRef.current = renderer;

    let raf = 0;
    let last = performance.now();
    let snapT = 0;
    let frames = 0;
    let fpsT = 0;
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      engine.beginFrame();
      if (!pausedRef.current) engine.update(dt, timeScaleRef.current);
      renderer.render(engine, dt);

      frames++;
      fpsT += dt;
      if (fpsT >= 0.5) {
        const f = frames / fpsT;
        // resolución dinámica con histéresis
        if (renderer.options.dynamicRes) {
          if (f < 40) renderer.resolutionScale = Math.max(0.5, renderer.resolutionScale - 0.1);
          else if (f > 57) renderer.resolutionScale = Math.min(1, renderer.resolutionScale + 0.05);
        }
        setResScale(renderer.options.dynamicRes ? renderer.resolutionScale : 1);
        setFps(f);
        frames = 0;
        fpsT = 0;
      }
      snapT += dt;
      if (snapT >= 0.1) {
        snapT = 0;
        setSnap(engine.snapshot());
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
    };
  }, []);

  // ---- acciones
  const onBurst = useCallback(() => engineRef.current?.inject(preset, burstSize), [preset, burstSize]);
  const onStress = useCallback(
    (n: number) => {
      const e = engineRef.current!;
      e.clear();
      e.inject(preset, n);
      rendererRef.current?.clearTrails();
    },
    [preset],
  );
  const onClear = useCallback(() => {
    engineRef.current?.clear();
    rendererRef.current?.clearTrails();
  }, []);
  const onReset = useCallback(() => {
    const e = engineRef.current!;
    e.reset(seedFromString(seedText), toField(params));
    rendererRef.current?.clearTrails();
  }, [seedText, params]);
  const onResetView = useCallback(() => rendererRef.current?.resetView(), []);

  // ---- cámara: OrbitControls (renderer) + doble clic para centrar
  useEffect(() => {
    const canvas = canvasRef.current!;
    const onDbl = () => rendererRef.current?.resetView();
    canvas.addEventListener('dblclick', onDbl);
    return () => canvas.removeEventListener('dblclick', onDbl);
  }, []);

  // ---- atajos de teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;

      switch (e.key.toLowerCase()) {
        case ' ':
          e.preventDefault();
          setPaused((v) => !v);
          break;
        case 'b':
          onBurst();
          break;
        case 'c':
          onClear();
          break;
        case 'r':
          onReset();
          break;
        case 'v':
          onResetView();
          break;
        case 'o': {
          setAutoRotate((v) => !v);
          break;
        }
        case 'h':
          setHudVisible((v) => !v);
          break;
        case 'i':
          setRainOn((v) => !v);
          break;
        case 's':
          setTimeScale((v) => (v < 1 ? 1 : 0.1));
          break;
        case 'l':
          setOptions((o) => {
            const on = !LABEL_KEYS.every((k) => o.labels[k]);
            const labels = { ...o.labels };
            LABEL_KEYS.forEach((k) => (labels[k] = on));
            return { ...o, labels };
          });
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBurst, onClear, onReset, onResetView]);

  const engine = engineRef.current;

  const controlPanel = (
    <ControlPanel
      params={params} setParams={setParams} snap={snap}
      paused={paused} setPaused={setPaused}
      timeScale={timeScale} setTimeScale={setTimeScale}
      seedText={seedText} setSeedText={setSeedText}
      onReset={onReset} onClear={onClear} onResetView={onResetView}
      options={options} setOptions={setOptions}
      autoRotate={autoRotate} setAutoRotate={setAutoRotate}
    />
  );
  const injectionPanel = (
    <InjectionPanel
      preset={preset} setPreset={setPreset}
      burstSize={burstSize} setBurstSize={setBurstSize}
      rainOn={rainOn} setRainOn={setRainOn}
      rainRate={rainRate} setRainRate={setRainRate}
      onBurst={onBurst} onStress={onStress}
      snap={snap} frequency={params.frequency}
    />
  );

  const objectsPanel = (
    <ObjectsPanel snap={snap} beamLog={beamLog} setBeamLog={setBeamLog} protection={protection} setProtection={setProtection} charger={charger} setCharger={setCharger} />
  );
  const hasTargets = (snap?.targets.length ?? 0) > 0;
  const showObjects = preset === 'everyday' || !!kindByKey(preset)?.mat;

  return (
    <div className={`app ${isMobile ? 'is-mobile' : ''}`}>
      <canvas ref={canvasRef} className="stage" />
      <canvas ref={overlayRef} className="overlay" />
      {hudVisible && (
        <div className="hud">
          <TopBar snap={snap} fps={fps} paused={paused} timeScale={timeScale} seed={engine.seed} resScale={resScale} />
          {isMobile ? (
            <div className="mobile-dock">
              {tab && (
                <div className="sheet">
                  {tab === 'campo' && controlPanel}
                  {tab === 'inyeccion' && injectionPanel}
                  {tab === 'objetos' && objectsPanel}
                  {tab === 'telemetria' && <TelemetryPanel snap={snap} />}
                </div>
              )}
              <nav className="dock-bar">
                {TABS.map((t) => (
                  <button key={t.id} className={`dock-btn ${tab === t.id ? 'active' : ''}`}
                    onClick={() => setTab(tab === t.id ? null : t.id)} aria-pressed={tab === t.id}>
                    {t.label}
                  </button>
                ))}
                <button className="dock-btn accent" onClick={onBurst} aria-label={`Disparar ráfaga de ${burstSize}`}>✦ {burstSize}</button>
                <button className="dock-btn" onClick={() => setPaused((v) => !v)} aria-label={paused ? 'Reanudar' : 'Pausar'}>
                  {paused ? '▶' : '❚❚'}
                </button>
              </nav>
            </div>
          ) : (
            <>
              <div className="side side-left">{controlPanel}</div>
              <div className="side side-right">
                {/* con objetos en el tubo, su interacción va primero */}
                {hasTargets && objectsPanel}
                {injectionPanel}
                {!hasTargets && showObjects && objectsPanel}
              </div>
              <div className="bottom-dock">
                <TelemetryPanel snap={snap} />
              </div>
            </>
          )}
        </div>
      )}
      <button className="hud-fab" onClick={() => setHudVisible((v) => !v)} aria-pressed={!hudVisible}
        title="Mostrar/ocultar paneles (H)">
        {hudVisible ? 'ocultar HUD' : 'mostrar HUD'}
      </button>
      {!isMobile && (
        <div className="keys">
          <span>[espacio] pausa</span><span>[B] ráfaga</span><span>[I] lluvia</span><span>[S] lento</span>
          <span>[C] limpiar</span><span>[R] reset</span><span>[L] etiquetas</span><span>[H] HUD</span>
          <span>[O] órbita</span><span>arrastrar: girar · clic der.: desplazar · rueda: zoom · doble clic: centrar</span>
        </div>
      )}
    </div>
  );
}
