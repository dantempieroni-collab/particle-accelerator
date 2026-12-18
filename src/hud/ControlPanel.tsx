import { MODE_NAMES, MODE_SHORT } from '../sim/geometry';
import type { Snapshot } from '../sim/types';
import { FIELD_PRESETS } from '../presets/objects';
import { LABEL_KEYS, type LabelKey, type RenderOptions } from '../render/renderer';
import { ModeBars } from './charts';
import { Btn, Panel, Section, Slider, Toggle } from './ui';

export interface UIParams {
  radius: number;
  frequency: number;
  amplitude: number;
  phaseDeg: number;
}

interface Props {
  params: UIParams;
  setParams: (p: UIParams) => void;
  snap: Snapshot | null;
  paused: boolean;
  setPaused: (v: boolean) => void;
  timeScale: number;
  setTimeScale: (v: number) => void;
  seedText: string;
  setSeedText: (v: string) => void;
  onReset: () => void;
  onClear: () => void;
  onResetView: () => void;
  options: RenderOptions;
  setOptions: (o: RenderOptions) => void;
  autoRotate: boolean;
  setAutoRotate: (v: boolean) => void;
}

export function ControlPanel(p: Props) {
  const { params, snap } = p;
  const set = (patch: Partial<UIParams>) => p.setParams({ ...params, ...patch });
  const live = snap?.live;
  const labelsOn = LABEL_KEYS.every((k) => p.options.labels[k]);

  return (
    <Panel title="CAMPO // CONTROL" tag="F1" className="left">
      <Section label="Geometría acoplada" right={<span className="mode-name">{MODE_NAMES[snap?.modeIndex ?? 0]}</span>}>
        <Slider label="Radio R" unit="m" value={params.radius} min={40} max={160} step={1} digits={0}
          live={live?.radius} onChange={(v) => set({ radius: v })} />
        <Slider label="Frecuencia f" unit="MHz" value={params.frequency} min={0.5} max={12} step={0.01}
          live={live?.frequency} onChange={(v) => set({ frequency: v })} />
        <Slider label="Amplitud A" unit="" value={params.amplitude} min={0} max={1} step={0.01}
          live={live?.amplitude} onChange={(v) => set({ amplitude: v })} />
        <Slider label="Fase φ" unit="°" value={params.phaseDeg} min={0} max={360} step={1} digits={0}
          onChange={(v) => set({ phaseDeg: v })} />
        <ModeBars weights={snap?.weights ?? [1, 0, 0, 0, 0]} names={MODE_SHORT} />
        <div className="chip-row">
          {FIELD_PRESETS.map((fp) => (
            <Btn key={fp.name} variant="ghost"
              active={Math.abs(params.frequency - fp.frequency) < 0.05 && params.radius === fp.radius}
              onClick={() => p.setParams({ radius: fp.radius, frequency: fp.frequency, amplitude: fp.amplitude, phaseDeg: fp.phaseDeg })}>
              {fp.name}
            </Btn>
          ))}
        </div>
        <div className="kv-grid">
          <span>L guía</span><b>{snap ? snap.pathLength.toFixed(0) : '—'} m</b>
          <span>apertura</span><b>±{snap ? snap.aperture.toFixed(1) : '—'} m</b>
          <span>inestab.</span><b>{snap ? snap.instability.toFixed(2) : '—'}</b>
          <span>Emax(q=1)</span><b>{snap ? snap.emaxRef.toFixed(2) : '—'} GeV</b>
        </div>
      </Section>

      <Section label="Tiempo">
        <div className="btn-row">
          <Btn variant="primary" active={p.paused} onClick={() => p.setPaused(!p.paused)} title="Espacio">
            {p.paused ? '▶ reanudar' : '❚❚ pausa'}
          </Btn>
          {[0.1, 0.25, 1].map((v) => (
            <Btn key={v} variant="ghost" active={p.timeScale === v} onClick={() => p.setTimeScale(v)}>
              ×{v}
            </Btn>
          ))}
        </div>
        <Slider label="Escala temporal" unit="×" value={p.timeScale} min={0.02} max={2} step={0.01}
          onChange={p.setTimeScale} />
      </Section>

      <Section label="Seed / reset">
        <div className="btn-row">
          <input className="seed" value={p.seedText} onChange={(e) => p.setSeedText(e.target.value)}
            spellCheck={false} aria-label="seed" onKeyDown={(e) => e.key === 'Enter' && p.onReset()} />
          <Btn variant="ghost" title="Seed aleatoria"
            onClick={() => p.setSeedText(String(Math.floor(Math.random() * 1e6)))}>⟳</Btn>
        </div>
        <div className="btn-row">
          <Btn variant="danger" onClick={p.onReset} title="Reinicio reproducible con la seed (R)">reset</Btn>
          <Btn onClick={p.onClear} title="Vaciar el acelerador (C)">limpiar</Btn>
          <Btn variant="ghost" onClick={p.onResetView} title="Centrar cámara (V)">vista</Btn>
        </div>
      </Section>

      <Section label="Display">
        <div className="toggle-grid">
          <Toggle label="estelas" checked={p.options.trails} onChange={(v) => p.setOptions({ ...p.options, trails: v })} />
          <Toggle label="bloom" checked={p.options.bloom} onChange={(v) => p.setOptions({ ...p.options, bloom: v })} />
          <Toggle label="guías" checked={p.options.guides} onChange={(v) => p.setOptions({ ...p.options, guides: v })} />
          <Toggle label="retícula" checked={p.options.grid} onChange={(v) => p.setOptions({ ...p.options, grid: v })} />
          <Toggle label="órbita auto" checked={p.autoRotate} onChange={p.setAutoRotate} hint="La cámara gira sola (O)" />
          <Toggle label="res. dinámica" checked={p.options.dynamicRes} hint="Baja la resolución interna si el FPS cae de 40"
            onChange={(v) => p.setOptions({ ...p.options, dynamicRes: v })} />
        </div>
        <div className="section-sub">
          etiquetas
          <button className="link" onClick={() => {
            const labels = { ...p.options.labels };
            LABEL_KEYS.forEach((k) => (labels[k] = !labelsOn));
            p.setOptions({ ...p.options, labels });
          }}>{labelsOn ? 'ocultar todas' : 'mostrar todas'}</button>
        </div>
        <div className="toggle-grid">
          {LABEL_KEYS.map((k: LabelKey) => (
            <Toggle key={k} label={k} checked={p.options.labels[k]}
              onChange={(v) => p.setOptions({ ...p.options, labels: { ...p.options.labels, [k]: v } })} />
          ))}
        </div>
      </Section>
    </Panel>
  );
}
