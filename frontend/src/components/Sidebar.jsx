import { Activity, Layers, MapPin } from 'lucide-react';
import { Card, ErrorBox, Spinner, fmt, fmtHa, fmtPct, signed } from './ui';

function Metric({ label, value, sub, tone = 'text-white' }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`text-xl font-bold leading-tight ${tone}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}

export function AreaCard({ area }) {
  return (
    <Card title={area.name} icon={MapPin}>
      <p className="text-xs text-slate-400">{area.company}</p>
      <p className="mt-2 text-xs text-slate-300">
        {area.mines.length} mine{area.mines.length > 1 ? 's' : ''}: {area.mines.join(', ')}
      </p>
      <p className="mt-1 text-xs text-slate-500">Study area = mine boundaries + {area.bufferKm} km buffer</p>
    </Card>
  );
}

export function MetricsCard({ analysis }) {
  const { data, loading, error } = analysis;
  return (
    <Card title="Key results" icon={Activity}
      right={data && <span className="text-[11px] text-slate-400">{data.start} → {data.end}</span>}>
      {loading && <Spinner label="Computing change statistics…" sub="First run for a period can take a minute; results are cached." />}
      {error && <ErrorBox message={error} />}
      {data && (() => {
        const w = data.whole;
        return (
          <div className="grid grid-cols-2 gap-x-3 gap-y-3">
            <div className="col-span-2">
              <Metric label="Vegetation cover"
                value={`${fmt(w.veg_cover_start_pct, 1)} % → ${fmt(w.veg_cover_end_pct, 1)} %`}
                sub={`${signed(fmt(w.veg_cover_change))} ha (${signed(fmt(w.veg_change_pct, 1))} %)`}
                tone={w.veg_cover_change < 0 ? 'text-rose-300' : 'text-emerald-300'} />
            </div>
            <Metric label="Vegetation loss" value={fmtHa(w.veg_loss)} sub={`to mining: ${fmtHa(w.loss_to_mining)}`} tone="text-rose-300" />
            <Metric label="Vegetation gain" value={fmtHa(w.veg_gain)} sub={`on mine land: ${fmtHa(w.reclaimed)}`} tone="text-sky-300" />
            <Metric label="Mine / bare growth" value={fmtHa(w.mine_expansion)} sub={`${fmtHa(w.mine_exp_rate_ha_yr)} per year`} tone="text-amber-300" />
            <Metric label="Reclamation ratio" value={fmt(w.reclamation_ratio, 2)} sub="ha re-greened per ha mined" />
            <Metric label="Forest degradation" value={fmtHa(w.degradation)} sub={`new water: ${fmtHa(w.new_water)}`} />
            <Metric label="Loss share" value={fmtPct(w.veg_loss_pct)} sub={`of ${data.start} vegetation`} />
          </div>
        );
      })()}
    </Card>
  );
}

const LAYER_ROWS = [
  ['change', 'Change map'],
  ['s2End', 'Sentinel-2 end year'],
  ['s2Start', 'Sentinel-2 start year'],
  ['lcEnd', 'Land cover end year'],
  ['lcStart', 'Land cover start year'],
  ['trend', 'NDVI trend 2016–2025'],
  ['mines', 'Mine boundaries'],
  ['zones', 'Impact rings'],
];

export function LayersCard({ layers, setLayers, basemap, setBasemap, period }) {
  return (
    <Card title="Map layers" icon={Layers}>
      <div className="space-y-1.5">
        {LAYER_ROWS.map(([key, label]) => (
          <label key={key} className="flex items-center justify-between text-sm cursor-pointer text-slate-300 hover:text-white">
            <span>{label.replace('end year', `(${period[1]})`).replace('start year', `(${period[0]})`)}</span>
            <input type="checkbox" className="w-4 h-4 accent-emerald-500" checked={layers[key]}
              onChange={() => setLayers({ ...layers, [key]: !layers[key] })} />
          </label>
        ))}
      </div>
      <div className="flex gap-1 p-1 mt-3 rounded-lg bg-slate-900/60">
        {['satellite', 'dark'].map((b) => (
          <button key={b} onClick={() => setBasemap(b)}
            className={`flex-1 py-1 text-xs rounded-md capitalize ${basemap === b ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'}`}>
            {b} basemap
          </button>
        ))}
      </div>
    </Card>
  );
}

export function Legend({ meta, layers }) {
  const showLc = layers.lcStart || layers.lcEnd;
  if (!layers.change && !showLc && !layers.trend) return null;
  return (
    <div className="glass-panel p-4 text-[11px] text-slate-300 space-y-2">
      {layers.change && (
        <div>
          <div className="mb-1 font-semibold text-white">Change</div>
          {meta.changeClasses.map((c) => (
            <div key={c.code} className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: c.color }} />{c.name}
            </div>
          ))}
        </div>
      )}
      {showLc && (
        <div>
          <div className="mb-1 font-semibold text-white">Land cover</div>
          {meta.classes.map((c) => (
            <div key={c.name} className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: c.color }} />{c.name}
            </div>
          ))}
        </div>
      )}
      {layers.trend && (
        <div>
          <div className="mb-1 font-semibold text-white">NDVI trend (per year)</div>
          <div className="h-2.5 rounded" style={{ background: `linear-gradient(to right, ${meta.trendPalette.join(',')})` }} />
          <div className="flex justify-between text-slate-400"><span>{meta.trendRange[0]} browning</span><span>greening +{meta.trendRange[1]}</span></div>
        </div>
      )}
    </div>
  );
}
