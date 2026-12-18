import type { Snapshot } from '../sim/types';
import { Stat, fmt } from './ui';

export function TopBar({ snap, fps, paused, timeScale, seed, resScale }: {
  snap: Snapshot | null; fps: number; paused: boolean; timeScale: number; seed: number; resScale: number;
}) {
  const t = snap?.totals;
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">◎</span>
        <div>
          <div className="brand-title">PARTICLE ACCELERATOR <span>// SIM-01</span></div>
          <div className="brand-sub">
            <span className={`dot ${paused ? 'paused' : 'live'}`} />
            {paused ? 'PAUSADO' : 'EN VIVO'} · t={snap ? snap.time.toFixed(1) : '0.0'}s · ×{timeScale.toFixed(2)} · seed {seed} · res {(resScale * 100).toFixed(0)}%
          </div>
        </div>
      </div>
      <div className="stats">
        <Stat label="FPS" value={fps.toFixed(0)} accent={fps < 40} />
        <Stat label="OBJ" value={fmt(snap?.alive ?? 0)} />
        <Stat label="EVT/s" value={fmt(snap?.eventsPerSec ?? 0, 1)} />
        <Stat label="COLIS" value={fmt(t?.collisions ?? 0)} />
        <Stat label="IMPACT" value={fmt(t?.impacts ?? 0)} />
        <Stat label="PERDIDOS" value={fmt(t?.lost ?? 0)} />
        <Stat label="Ē" value={(snap?.meanE ?? 0).toFixed(2)} unit="GeV" />
        <Stat label="E max" value={(snap?.maxE ?? 0).toFixed(2)} unit="GeV" />
        <Stat label="UPD/s" value={fmt(snap?.updatesPerSec ?? 0)} />
      </div>
    </header>
  );
}
