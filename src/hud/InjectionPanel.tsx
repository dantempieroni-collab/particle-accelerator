import { BURST_SIZES, INJECT_PRESETS, OBJECT_KINDS, STRESS_LEVELS, kindByKey } from '../presets/objects';
import type { Snapshot } from '../sim/types';
import { Btn, Panel, Section, Slider, Toggle, fmt } from './ui';

interface Props {
  preset: string;
  setPreset: (k: string) => void;
  burstSize: number;
  setBurstSize: (n: number) => void;
  rainOn: boolean;
  setRainOn: (v: boolean) => void;
  rainRate: number;
  setRainRate: (v: number) => void;
  onBurst: () => void;
  onStress: (n: number) => void;
  snap: Snapshot | null;
  frequency: number;
}

export function InjectionPanel(p: Props) {
  const kd = kindByKey(p.preset);
  const load = p.snap ? p.snap.alive / p.snap.capacity : 0;
  return (
    <Panel title="INYECCIÓN // CARGA" tag="F2" className="right">
      <Section label="Objeto / muestra">
        <div className="preset-grid">
          {INJECT_PRESETS.map((ip) => {
            const k = kindByKey(ip.key);
            const color = k ? `rgb(${k.color.join(',')})` : 'var(--cream)';
            return (
              <button key={ip.key} className={`preset ${p.preset === ip.key ? 'active' : ''}`}
                onClick={() => p.setPreset(ip.key)} title={ip.name}>
                <span className="preset-sym" style={{ color }}>{ip.short}</span>
                <span className="preset-name">{ip.name}</span>
              </button>
            );
          })}
        </div>
        {kd ? (
          <div className="kv-grid">
            <span>masa</span><b>{kd.mass} GeV/c²</b>
            <span>carga</span><b>{kd.charge > 0 ? '+' : ''}{kd.charge} e</b>
            <span>E₀</span><b>{kd.energy0} GeV</b>
            <span>f resonante</span>
            <b className={Math.abs(kd.resonance - p.frequency) < 1.5 ? 'ok' : 'warn'}>{kd.resonance} MHz</b>
          </div>
        ) : (
          <div className="hint">mezcla ponderada de {OBJECT_KINDS.length} tipos con distintas masas, cargas y resonancias.</div>
        )}
      </Section>

      <Section label="Ráfaga">
        <div className="btn-row">
          {BURST_SIZES.map((n) => (
            <Btn key={n} variant="ghost" active={p.burstSize === n} onClick={() => p.setBurstSize(n)}>{n}</Btn>
          ))}
        </div>
        <Btn variant="primary" className="wide" onClick={p.onBurst} title="B">✦ disparar ráfaga ×{p.burstSize}</Btn>
      </Section>

      <Section label="Modo lluvia / continuo">
        <Toggle label={p.rainOn ? 'inyección continua ON' : 'inyección continua OFF'} checked={p.rainOn}
          onChange={p.setRainOn} hint="Inyecta objetos de forma continua (tecla I)" />
        <Slider label="Tasa" unit="obj/s" value={p.rainRate} min={1} max={600} step={1} digits={0} onChange={p.setRainRate} />
      </Section>

      <Section label="Prueba de estrés" right={<span className="dim">vacía + inyecta</span>}>
        <div className="btn-row">
          {STRESS_LEVELS.map((n) => (
            <Btn key={n} variant="danger" onClick={() => p.onStress(n)}>{fmt(n)}</Btn>
          ))}
        </div>
        <div className="loadbar" title="ocupación del pool">
          <span style={{ width: `${Math.min(100, load * 100)}%` }} />
        </div>
        <div className="dim small">pool {p.snap ? fmt(p.snap.alive) : 0} / {p.snap ? fmt(p.snap.capacity) : 0} slots</div>
      </Section>
    </Panel>
  );
}
