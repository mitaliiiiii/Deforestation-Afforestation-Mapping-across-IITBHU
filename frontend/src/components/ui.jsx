import { AlertTriangle, Loader2 } from 'lucide-react';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const fmt = (v, digits = 0) =>
  isNum(v) ? v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : 'n/a';
export const fmtHa = (v) => (isNum(v) ? `${Math.round(v).toLocaleString()} ha` : 'n/a');
export const fmtPct = (v, digits = 1) => (isNum(v) ? `${v.toFixed(digits)} %` : 'n/a');
export const signed = (s) => (s.startsWith('-') ? s.replace('-', '−') : `+${s}`);

export function Card({ title, icon: Icon, right, children, className = '' }) {
  return (
    <section className={`glass-panel p-4 ${className}`}>
      {title && (
        <div className="flex items-center justify-between mb-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            {Icon && <Icon className="w-4 h-4 text-emerald-400" />}
            {title}
          </h3>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Spinner({ label = 'Loading…', sub }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
      <Loader2 className="w-6 h-6 text-emerald-400 animate-spin" />
      <p className="text-sm text-slate-300">{label}</p>
      {sub && <p className="text-xs text-slate-500 max-w-xs">{sub}</p>}
    </div>
  );
}

export function ErrorBox({ message }) {
  return (
    <div className="flex gap-2 p-3 text-xs text-rose-300 border rounded-lg bg-rose-500/10 border-rose-500/30">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span className="break-words">{message}</span>
    </div>
  );
}

export function Note({ children }) {
  return <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{children}</p>;
}

// Shared recharts styling for the dark theme
export const chart = {
  grid: 'rgba(255,255,255,0.07)',
  axis: { fill: '#94a3b8', fontSize: 11 },
  tooltip: {
    contentStyle: { background: '#0f172a', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, fontSize: 12 },
    labelStyle: { color: '#e2e8f0' },
    itemStyle: { padding: 0 },
  },
  legend: { wrapperStyle: { fontSize: 11, color: '#cbd5e1' } },
};
