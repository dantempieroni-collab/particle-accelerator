import { BURST_SIZES, INJECT_PRESETS, OBJECT_KINDS, STRESS_LEVELS, kindByKey } from '../presets/objects';
import type { Snapshot } from '../sim/types';
import type { InjectPreset } from '../presets/objects';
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
      <Section label="Partículas">
        <PresetGrid items={INJECT_PRESETS.filter((ip) => ip.category === 'particle')} value={p.preset} onPick={p.setPreset} />
      </Section>
      <Section label="Objetos cotidianos" right={<span className="dim">blancos en el tubo</span>}>
        <PresetGrid items={INJECT_PRESETS.filter((ip) => ip.category === 'everyday')} value={p.preset} onPick={p.setPreset} />
      </Section>
      <Section label={kd ? kd.name : 'Mezcla'}>
        {kd ? (
          <>
            {kd.note && <div className="hint note">{kd.note}</div>}
            {kd.mat ? (
              <div className="kv-grid">
                <span>masa real</span><b>{kd.realMass}</b>
                <span>material</span><b>{kd.mat.label}</b>
                <span>carga máx.</span><b>{qmaxOf(kd.mat).toExponential(1)} C</b>
                <span>carga/masa</span><b>{(qmaxOf(kd.mat) / kd.mat.massKg).toExponential(1)} C/kg</b>
                <span>espesor para el haz</span><b>{(kd.mat.areal / 10).toFixed(kd.mat.areal < 100 ? 1 : 0)} g/cm²</b>
                <span>frena al haz</span><b>{((1 - Math.exp(-kd.mat.areal / 830)) * 100).toFixed(1)} %</b>
                <span>calor específico</span><b>{kd.mat.c} J/kg·K</b>
                {kd.mat.ferro >= 0.1 && (<><span>imanes</span><b className="warn">lo atraen</b></>)}
                {kd.mat.melt !== undefined && (<><span>{kd.mat.type === 'battery' ? 'fuga térmica' : 'se funde a'}</span><b>{kd.mat.melt} °C</b></>)}
              </div>
            ) : (
              <div className="kv-grid">
                <span>masa (sim)</span><b>{kd.mass} GeV/c²</b>
                <span>carga</span><b>{kd.charge > 0 ? '+' : ''}{kd.charge} e</b>
                <span>E₀</span><b>{fmtE(kd.energy0)} GeV</b>
                <span>f resonante</span>
                <b className={Math.abs(kd.resonance - p.frequency) < 1.5 ? 'ok' : 'warn'}>{kd.resonance} MHz</b>
              </div>
            )}
          </>
        ) : (
          <div className="hint">
            {p.preset === 'everyday'
              ? 'Mezcla de todos los objetos cotidianos. Son neutros: quedan quietos en el tubo y el haz choca contra ellos.'
              : `Mezcla ponderada de los ${OBJECT_KINDS.filter((k) => k.category === 'particle').length} tipos de partícula, con distintas masas, cargas y resonancias.`}
          </div>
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

/** Carga máxima en vacío: Q = 4πε₀·r·V, V limitado por el campo superficial y ≈ 5 MV. */
function qmaxOf(m: { rM: number; conductive: boolean; water: number }) {
  const V = Math.min((m.conductive || m.water > 0.3 ? 1e9 : 2e8) * m.rM, 5e6);
  return 4 * Math.PI * 8.854e-12 * m.rM * V;
}

const fmtE = (e: number) => (e < 1 ? e.toFixed(2) : e.toFixed(1));

function PresetGrid({ items, value, onPick }: { items: InjectPreset[]; value: string; onPick: (k: string) => void }) {
  return (
    <div className="preset-grid">
      {items.map((ip) => {
        const k = kindByKey(ip.key);
        const color = k ? `rgb(${k.color.join(',')})` : 'var(--cream)';
        return (
          <button key={ip.key} className={`preset ${value === ip.key ? 'active' : ''}`}
            onClick={() => onPick(ip.key)} title={ip.name}>
            <span className={`preset-sym ${ip.category === 'everyday' ? 'emoji' : ''}`} style={{ color }}>{ip.short}</span>
            <span className="preset-name">{ip.name}</span>
          </button>
        );
      })}
    </div>
  );
}
