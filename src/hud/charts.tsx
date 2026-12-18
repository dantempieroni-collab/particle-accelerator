/**
 * Mini-gráficos de telemetría en canvas (sin librerías).
 * Cada uno redibuja sólo cuando cambian sus datos (≈10 Hz).
 */
import { useEffect, useRef } from 'react';
import { STATE_LABELS } from '../sim/types';

const GOLD = '217,167,74';
const CREAM = '239,227,196';

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

function ChartCanvas({ draw, height, deps }: { draw: Draw; height: number; deps: unknown[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth;
    if (c.width !== Math.floor(w * dpr) || c.height !== Math.floor(height * dpr)) {
      c.width = Math.floor(w * dpr);
      c.height = Math.floor(height * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    draw(ctx, w, height);
  }, deps);
  return <canvas ref={ref} className="chart" style={{ height }} />;
}

function baseline(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = `rgba(${GOLD},0.12)`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 1; k < 4; k++) {
    const y = Math.round((h * k) / 4) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
}

export function Histogram({ data, maxLabel }: { data: Float32Array; maxLabel: string }) {
  return (
    <ChartCanvas
      height={64}
      deps={[data, maxLabel]}
      draw={(ctx, w, h) => {
        baseline(ctx, w, h);
        let max = 1;
        for (const v of data) max = Math.max(max, v);
        const bw = w / data.length;
        for (let i = 0; i < data.length; i++) {
          const v = data[i] / max;
          const bh = Math.max(v > 0 ? 1 : 0, v * (h - 12));
          ctx.fillStyle = `rgba(${GOLD},${0.35 + 0.6 * v})`;
          ctx.fillRect(i * bw + 0.5, h - 10 - bh, Math.max(1, bw - 1.5), bh);
        }
        ctx.fillStyle = `rgba(${GOLD},0.6)`;
        ctx.font = '8px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('0', 0, h - 1);
        ctx.textAlign = 'right';
        ctx.fillText(maxLabel, w, h - 1);
      }}
    />
  );
}

export function SignalCurve(props: { time: number; freq: number; amp: number; phase: number; current: Float32Array }) {
  const { time, freq, amp, phase, current } = props;
  return (
    <ChartCanvas
      height={64}
      deps={[time, freq, amp, phase, current]}
      draw={(ctx, w, h) => {
        baseline(ctx, w, h);
        const mid = h / 2;
        // onda RF (frecuencia visual comprimida)
        ctx.strokeStyle = `rgba(${CREAM},0.8)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        const cycles = 1.5 + freq * 0.9;
        for (let x = 0; x <= w; x += 1) {
          const u = x / w;
          const v = Math.sin((u * cycles - time * 0.6) * Math.PI * 2 + phase) * amp;
          const y = mid - v * (h * 0.38);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        // corriente de haz
        let max = 1;
        for (const v of current) max = Math.max(max, v);
        ctx.strokeStyle = `rgba(${GOLD},0.9)`;
        ctx.beginPath();
        for (let i = 0; i < current.length; i++) {
          const x = (i / (current.length - 1)) * w;
          const y = h - 2 - (current[i] / max) * (h - 6);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = `rgba(${GOLD},0.12)`;
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.fill();
      }}
    />
  );
}

/** Espectro (DFT de la corriente de haz, sin componente DC) + marcador RF. */
export function Spectrum({ current, freq }: { current: Float32Array; freq: number }) {
  return (
    <ChartCanvas
      height={64}
      deps={[current, freq]}
      draw={(ctx, w, h) => {
        baseline(ctx, w, h);
        const n = current.length;
        let mean = 0;
        for (const v of current) mean += v;
        mean /= n;
        const bins = 48;
        const mags = new Float32Array(bins);
        let max = 1e-6;
        for (let k = 1; k <= bins; k++) {
          let re = 0;
          let im = 0;
          for (let i = 0; i < n; i++) {
            const a = (-2 * Math.PI * k * i) / n;
            const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
            const v = (current[i] - mean) * win;
            re += v * Math.cos(a);
            im += v * Math.sin(a);
          }
          mags[k - 1] = Math.hypot(re, im);
          max = Math.max(max, mags[k - 1]);
        }
        const bw = w / bins;
        for (let i = 0; i < bins; i++) {
          const v = Math.sqrt(mags[i] / max);
          ctx.fillStyle = `rgba(${GOLD},${0.25 + 0.7 * v})`;
          ctx.fillRect(i * bw, h - v * (h - 4), Math.max(1, bw - 1), v * (h - 4));
        }
        const fx = (freq / 12) * w;
        ctx.strokeStyle = `rgba(${CREAM},0.9)`;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(fx, 0);
        ctx.lineTo(fx, h);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = `rgba(${CREAM},0.8)`;
        ctx.font = '8px ui-monospace, monospace';
        ctx.textAlign = fx > w - 40 ? 'right' : 'left';
        ctx.fillText(`f ${freq.toFixed(1)}`, fx + (fx > w - 40 ? -3 : 3), 9);
      }}
    />
  );
}

/** Matriz de celdas: ocupación ángulo (columnas) × radio (filas). */
export function CellMatrix({ data, cols, rows }: { data: Float32Array; cols: number; rows: number }) {
  return (
    <ChartCanvas
      height={64}
      deps={[data]}
      draw={(ctx, w, h) => {
        let max = 1;
        for (const v of data) max = Math.max(max, v);
        const cw = w / cols;
        const ch = h / rows;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = data[r * cols + c] / max;
            const x = c * cw + 1;
            const y = (rows - 1 - r) * ch + 1;
            if (v > 0) {
              ctx.fillStyle = `rgba(${v > 0.7 ? CREAM : GOLD},${0.15 + 0.85 * Math.sqrt(v)})`;
              ctx.fillRect(x, y, cw - 2, ch - 2);
            } else {
              ctx.strokeStyle = `rgba(${GOLD},0.12)`;
              ctx.strokeRect(x + 0.5, y + 0.5, cw - 3, ch - 3);
            }
          }
        }
      }}
    />
  );
}

const STATE_ORDER = [1, 2, 3, 4, 5, 6];

export function StateBars({ byState, total }: { byState: number[]; total: number }) {
  return (
    <div className="statebars">
      {STATE_ORDER.map((s) => {
        const v = byState[s] ?? 0;
        const pct = total ? (v / total) * 100 : 0;
        return (
          <div className={`statebar st-${s}`} key={s}>
            <span className="sb-label">{STATE_LABELS[s]}</span>
            <span className="sb-track">
              <span className="sb-fill" style={{ width: `${pct}%` }} />
            </span>
            <span className="sb-val">{v}</span>
          </div>
        );
      })}
    </div>
  );
}

export function ModeBars({ weights, names }: { weights: number[]; names: readonly string[] }) {
  return (
    <div className="modebars">
      {weights.map((w, i) => (
        <div className="modebar" key={i} title={`${names[i]} · ${(w * 100).toFixed(0)}%`}>
          <span className="mb-fill" style={{ height: `${Math.max(2, w * 100)}%`, opacity: 0.3 + w * 0.7 }} />
          <span className="mb-label">{names[i]}</span>
        </div>
      ))}
    </div>
  );
}
