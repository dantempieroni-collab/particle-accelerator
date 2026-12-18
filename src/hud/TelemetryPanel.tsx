import type { Snapshot } from '../sim/types';
import { CellMatrix, Histogram, SignalCurve, Spectrum, StateBars } from './charts';
import { Panel } from './ui';

export function TelemetryPanel({ snap }: { snap: Snapshot | null }) {
  if (!snap) return null;
  const histMax = (snap.emaxRef * 2.5).toFixed(1) + ' GeV';
  return (
    <Panel title="TELEMETRÍA" tag="F3" className="bottom">
      <div className="tele-grid">
        <div className="tele-cell">
          <div className="tele-label">espectro de energía <em>acelerando · n={snap.byState[2]}</em></div>
          <Histogram data={snap.hist} maxLabel={histMax} />
        </div>
        <div className="tele-cell">
          <div className="tele-label">señal RF / corriente de haz <em>β̄ {snap.meanBeta.toFixed(3)}</em></div>
          <SignalCurve time={snap.time} freq={snap.live.frequency} amp={snap.live.amplitude}
            phase={snap.live.phase} current={snap.current} />
        </div>
        <div className="tele-cell">
          <div className="tele-label">espectro de frecuencia <em>DFT corriente</em></div>
          <Spectrum current={snap.current} freq={snap.live.frequency} />
        </div>
        <div className="tele-cell">
          <div className="tele-label">matriz de ocupación <em>θ × r</em></div>
          <CellMatrix data={snap.matrix} cols={snap.matrixCols} rows={snap.matrixRows} />
        </div>
        <div className="tele-cell">
          <div className="tele-label">estados <em>{snap.alive} obj</em></div>
          <StateBars byState={snap.byState} total={snap.alive} />
        </div>
      </div>
    </Panel>
  );
}
