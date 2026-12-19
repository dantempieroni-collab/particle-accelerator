import { OBJECT_KINDS } from '../presets/objects';
import { TSTATUS_LABELS, TStatus, type Snapshot } from '../sim/types';
import { Panel, Section, Slider, Stat, Toggle, fmt } from './ui';

interface Props {
  snap: Snapshot | null;
  beamLog: number;
  setBeamLog: (v: number) => void;
  protection: boolean;
  setProtection: (v: boolean) => void;
}

const J_PER_GEV = 1.602e-10;

/** Formatea con prefijo SI: 1234 W → "1.23 kW". */
export function si(v: number, unit: string) {
  const a = Math.abs(v);
  const pre: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, '']];
  for (const [k, p] of pre) {
    if (a >= k) return `${(v / k).toFixed(a / k >= 100 ? 0 : a / k >= 10 ? 1 : 2)} ${p}${unit}`;
  }
  if (a === 0) return `0 ${unit}`;
  if (a >= 1e-3) return `${(v * 1e3).toFixed(1)} m${unit}`;
  return `${v.toExponential(1)} ${unit}`;
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** 3.2e14 → "3.2·10¹⁴" */
function sci(v: number) {
  const e = Math.floor(Math.log10(v));
  const m = v / Math.pow(10, e);
  const exp = String(e).split('').map((d) => SUP[+d]).join('');
  return `${m.toFixed(m < 9.95 ? 1 : 0)}·10${exp}`;
}

const fmtT = (t: number) => (t >= 1000 ? `${(t / 1000).toFixed(2)}k` : t.toFixed(0));

export function ObjectsPanel(p: Props) {
  const s = p.snap;
  const N = Math.pow(10, p.beamLog);
  const stored = s ? s.meanE * s.byState[2] * N * J_PER_GEV : 0;
  const targets = s?.targets ?? [];
  return (
    <Panel title="INTERACCIÓN CON OBJETOS" tag="F4" className="right">
      <Section label="Haz" right={<span className="dim">energía almacenada {si(stored, 'J')}</span>}>
        <Slider label="Intensidad · log₁₀ N" value={p.beamLog} min={10} max={16} step={0.1} digits={1} onChange={p.setBeamLog} />
        <div className="hint">
          Cada punto del haz representa {sci(N)} protones. Más intensidad = más energía depositada en lo que se cruce. (El
          LHC guarda ≈ 360 MJ con 3·10¹⁴ protones.)
        </div>
        <Toggle label={p.protection ? 'protección de máquina ON' : 'protección de máquina OFF'} checked={p.protection}
          onChange={p.setProtection} hint="Si el haz pierde demasiadas partículas contra un objeto, se descarga (beam dump)" />
      </Section>

      <Section label="Depósito de energía">
        <div className="stat-grid">
          <Stat label="potencia en objetos" value={si(s?.depositW ?? 0, 'W')} />
          <Stat label="absorbidas/s" value={fmt(Math.round(s?.absorbRate ?? 0))} />
          <Stat label="absorbidas" value={fmt(s?.totals.absorbed ?? 0)} />
          <Stat label="destruidos" value={fmt(s?.totals.destroyed ?? 0)} />
          <Stat label="en movimiento" value={fmt(s?.moving ?? 0)} />
          {p.protection && <Stat label="beam dumps" value={fmt(s?.totals.dumps ?? 0)} />}
        </div>
      </Section>

      <Section label="Objetos en el tubo" right={<span className="dim">{targets.reduce((a, t) => a + t.count, 0)} blancos</span>}>
        {targets.length === 0 ? (
          <div className="hint">
            Inyecta objetos cotidianos. No tienen carga, así que el acelerador no los hace orbitar: es el haz el que choca contra
            ellos. Los mueven fuerzas reales: los imanes (atraen el hierro y repelen el agua), el empuje del haz, el chorro de vapor
            cuando hierven y las explosiones de sus vecinos.
          </div>
        ) : (
          <div className="obj-table">
            <div className="obj-row head">
              <span />
              <span>n</span>
              <span>T máx</span>
              <span>estado</span>
              <span>potencia</span>
              <span title="probabilidad de que una partícula que lo cruza quede absorbida">frena</span>
            </div>
            {targets.map((t) => {
              const kd = OBJECT_KINDS[t.kind];
              const hot = t.maxT > 100 || t.status === TStatus.MELTED || t.status === TStatus.CHARRED || t.count === 0;
              return (
                <div className="obj-row" key={t.kind} title={`${kd.name} · ${kd.mat?.label} · energía recibida ${si(t.energyJ, 'J')}`}>
                  <span className="emoji">{kd.short}</span>
                  <span>{t.count}{t.destroyed ? <em className="warn"> −{t.destroyed}</em> : null}</span>
                  <span className={hot ? 'warn' : ''}>{t.count ? `${fmtT(t.maxT)}°` : '—'}</span>
                  <span className={hot ? 'warn' : ''}>
                    {TSTATUS_LABELS[t.status]}
                    {t.stuck ? ' 🧲' : ''}
                  </span>
                  <span>{t.count ? si(t.powerW, 'W') : '—'}</span>
                  <span>{(t.pInt * 100).toFixed(t.pInt < 0.1 ? 1 : 0)}%</span>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </Panel>
  );
}
