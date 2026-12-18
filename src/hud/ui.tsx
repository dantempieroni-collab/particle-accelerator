import { useState, type ReactNode } from 'react';

export function Panel(props: {
  title: string;
  tag?: string;
  className?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(props.defaultOpen ?? true);
  return (
    <section className={`panel ${open ? 'open' : 'closed'} ${props.className ?? ''}`}>
      <button className="panel-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="panel-chev">{open ? '▾' : '▸'}</span>
        <span className="panel-title">{props.title}</span>
        {props.tag && <span className="panel-tag">{props.tag}</span>}
      </button>
      {open && <div className="panel-body">{props.children}</div>}
    </section>
  );
}

export function Section(props: { label: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="section">
      <div className="section-label">
        <span>{props.label}</span>
        {props.right}
      </div>
      {props.children}
    </div>
  );
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  digits?: number;
  live?: number;
  onChange: (v: number) => void;
}) {
  const d = props.digits ?? 2;
  return (
    <label className="slider">
      <span className="slider-row">
        <span className="slider-label">{props.label}</span>
        <span className="slider-value">
          {props.value.toFixed(d)}
          {props.unit && <em>{props.unit}</em>}
          {props.live !== undefined && Math.abs(props.live - props.value) > Math.pow(10, -d) && (
            <i title="valor vivo (interpolando)"> → {props.live.toFixed(d)}</i>
          )}
        </span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <button
      className={`toggle ${props.checked ? 'on' : ''}`}
      onClick={() => props.onChange(!props.checked)}
      title={props.hint}
      aria-pressed={props.checked}
    >
      <span className="toggle-dot" />
      {props.label}
    </button>
  );
}

export function Btn(props: {
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  variant?: 'primary' | 'danger' | 'ghost';
  title?: string;
  className?: string;
}) {
  return (
    <button
      className={`btn ${props.variant ?? ''} ${props.active ? 'active' : ''} ${props.className ?? ''}`}
      onClick={props.onClick}
      title={props.title}
    >
      {props.children}
    </button>
  );
}

export function Stat(props: { label: string; value: string; unit?: string; accent?: boolean }) {
  return (
    <div className={`stat ${props.accent ? 'accent' : ''}`}>
      <span className="stat-label">{props.label}</span>
      <span className="stat-value">
        {props.value}
        {props.unit && <em>{props.unit}</em>}
      </span>
    </div>
  );
}

export function fmt(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return n.toFixed(digits);
}
