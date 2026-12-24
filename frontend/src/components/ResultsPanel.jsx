import { useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { BarChart3, ShieldCheck, TrendingUp } from 'lucide-react';
import { Card, ErrorBox, Note, Spinner, chart, fmt, fmtPct } from './ui';

const ZONE_COLORS = ['#ffb300', '#ff7043', '#ab47bc', '#26c6da', '#ffffff'];
const round = (v, d = 1) => (typeof v === 'number' ? Number(v.toFixed(d)) : v);

function Section({ title, children, note }) {
  return (
    <div className="mb-5">
      <h4 className="mb-2 text-xs font-semibold tracking-wide uppercase text-slate-300">{title}</h4>
      {children}
      {note && <Note>{note}</Note>}
    </div>
  );
}

function Frame({ height = 220, children }) {
  return <div style={{ height }}><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>;
}

// ---------------------------------------------------------------- Change tab
function ChangeTab({ analysis }) {
  const { data, loading, error } = analysis;
  if (loading) return <Spinner label="Computing change statistics…" />;
  if (error) return <ErrorBox message={error} />;
  const w = data.whole, s = data.start, e = data.end;
  const rows = [
    ['Study area', fmt(w.total), 'ha'],
    [`Vegetation ${s} → ${e}`, `${fmt(w.veg_start)} → ${fmt(w.veg_end)}`, 'ha'],
    [`Tree cover ${s} → ${e}`, `${fmt(w.tree_start)} → ${fmt(w.tree_end)}`, 'ha'],
    [`Mine / bare land ${s} → ${e}`, `${fmt(w.mine_start)} → ${fmt(w.mine_end)}`, 'ha'],
    [`Built-up ${s} → ${e}`, `${fmt(w.built_start)} → ${fmt(w.built_end)}`, 'ha'],
    [`Water ${s} → ${e}`, `${fmt(w.water_start)} → ${fmt(w.water_end)}`, 'ha'],
    ['Vegetation cover change (class areas)', `${fmt(w.veg_cover_change)} (${fmt(w.veg_change_pct, 1)} %)`, 'ha'],
    ['Confirmed vegetation loss', fmt(w.veg_loss), 'ha'],
    ['  of which to mining', fmt(w.loss_to_mining), 'ha'],
    ['Confirmed vegetation gain', fmt(w.veg_gain), 'ha'],
    ['  of which reclaimed mine land', fmt(w.reclaimed), 'ha'],
    ['Net confirmed change (gain − loss)', fmt(w.net_veg_change), 'ha'],
    ['Gain : loss ratio', fmt(w.gain_loss_ratio, 2), ''],
    ['Loss rate', fmt(w.loss_rate_ha_yr, 1), 'ha/yr'],
    ['Mine / bare land expansion', fmt(w.mine_expansion), 'ha'],
    ['Mine expansion rate', fmt(w.mine_exp_rate_ha_yr, 1), 'ha/yr'],
    ['Reclamation ratio', fmt(w.reclamation_ratio, 2), ''],
    ['Forest degradation (trees → sparse)', fmt(w.degradation), 'ha'],
    ['New water bodies', fmt(w.new_water), 'ha'],
  ];
  const mines = [...data.mines].sort((a, b) => b.veg_loss - a.veg_loss).map((m) => ({
    name: m.name, 'Vegetation loss': round(m.veg_loss), 'to mining': round(m.loss_to_mining),
    'Vegetation gain': round(m.veg_gain), 'Mine / bare growth': round(m.mine_expansion),
  }));
  const zones = data.zones.map((z) => ({
    name: z.name.replace(' outside', ''), [`Cover ${s}`]: round(z.veg_cover_start_pct),
    [`Cover ${e}`]: round(z.veg_cover_end_pct), 'Confirmed loss': round(z.veg_loss_pct),
  }));

  return (
    <>
      <p className="mb-4 text-xs text-slate-400">{data.startLabel} → {data.endLabel}</p>
      <Section title="Summary" note="Confirmed change = class change AND |ΔNDVI| ≥ 0.12 (gain also needs EVI > 0.20, SAVI > 0.18), patches ≥ 0.05 ha, on a 10 m grid.">
        <table className="w-full text-xs">
          <tbody>
            {rows.map(([k, v, u]) => (
              <tr key={k} className="border-b border-white/5">
                <td className={`py-1 pr-2 ${k.startsWith('  ') ? 'pl-4 text-slate-500' : 'text-slate-300'}`}>{k.trim()}</td>
                <td className="py-1 text-right text-white tabular-nums">{v}</td>
                <td className="w-10 py-1 pl-1 text-slate-500">{u}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Impact gradient — vegetation by distance from the mine (%)"
        note="Rings exclude other mines. A steep drop from the first ring outward shows how far mining affects the surroundings.">
        <Frame height={230}>
          <BarChart data={zones} margin={{ left: -15 }}>
            <CartesianGrid stroke={chart.grid} vertical={false} />
            <XAxis dataKey="name" tick={chart.axis} interval={0} />
            <YAxis tick={chart.axis} unit="%" />
            <Tooltip {...chart.tooltip} cursor={{ fill: 'rgba(255,255,255,0.05)' }} />
            <Legend {...chart.legend} />
            <Bar dataKey={`Cover ${s}`} fill="#9ccc65" />
            <Bar dataKey={`Cover ${e}`} fill="#1b5e20" />
            <Bar dataKey="Confirmed loss" fill="#e53935" />
          </BarChart>
        </Frame>
      </Section>

      <Section title="Per mine (inside the mine boundary), ha">
        <Frame height={Math.max(180, mines.length * 46 + 60)}>
          <BarChart data={mines} layout="vertical" margin={{ left: 10 }}>
            <CartesianGrid stroke={chart.grid} horizontal={false} />
            <XAxis type="number" tick={chart.axis} />
            <YAxis type="category" dataKey="name" tick={chart.axis} width={80} />
            <Tooltip {...chart.tooltip} cursor={{ fill: 'rgba(255,255,255,0.05)' }} />
            <Legend {...chart.legend} />
            <Bar dataKey="Vegetation loss" fill="#e53935" />
            <Bar dataKey="to mining" fill="#8e0000" />
            <Bar dataKey="Vegetation gain" fill="#42a5f5" />
            <Bar dataKey="Mine / bare growth" fill="#ff9800" />
          </BarChart>
        </Frame>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- Trends tab
function TrendsTab({ timeseries, meta }) {
  const { data, loading, error } = timeseries;
  if (loading) {
    return <Spinner label="Computing 10-year time series…"
      sub="Ten annual classifications. If this area has not been computed before, this can take several minutes." />;
  }
  if (error) return <ErrorBox message={error} />;
  const zones = data.zones.filter((z) => z !== 'Whole study area');
  const series = (band) => data.indices.map((row) => {
    const out = { year: row.year };
    zones.forEach((z) => { out[z.replace(' outside', '')] = round(row[`${band}|${z}`], 3); });
    return out;
  });
  const whole = data.indices.map((row) => ({
    year: row.year,
    NDVI: round(row['NDVI|Whole study area'], 3), EVI: round(row['EVI|Whole study area'], 3),
    SAVI: round(row['SAVI|Whole study area'], 3), LAI: round(row['LAI|Whole study area'], 3),
  }));
  const lc = data.landcover.map((r) => ({ ...r, ...Object.fromEntries(meta.classes.map((c) => [c.name, Math.round(r[c.name])])) }));
  const zoneLines = () => zones.map((z, i) => (
    <Line key={z} dataKey={z.replace(' outside', '')} stroke={ZONE_COLORS[i]} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
  ));

  return (
    <>
      <Section title="Land cover by year (ha)" note="Each year uses imagery from the year before, the year itself and the year after.">
        <Frame height={240}>
          <AreaChart data={lc} margin={{ left: 0 }}>
            <CartesianGrid stroke={chart.grid} vertical={false} />
            <XAxis dataKey="year" tick={chart.axis} />
            <YAxis tick={chart.axis} />
            <Tooltip {...chart.tooltip} />
            <Legend {...chart.legend} />
            {meta.classes.map((c) => (
              <Area key={c.name} dataKey={c.name} stackId="1" stroke={c.color} fill={c.color} fillOpacity={0.85} isAnimationActive={false} />
            ))}
          </AreaChart>
        </Frame>
      </Section>

      <Section title="Mean NDVI by distance from the mine">
        <Frame><LineChart data={series('NDVI')} margin={{ left: -10 }}>
          <CartesianGrid stroke={chart.grid} /><XAxis dataKey="year" tick={chart.axis} /><YAxis tick={chart.axis} domain={['auto', 'auto']} />
          <Tooltip {...chart.tooltip} /><Legend {...chart.legend} />{zoneLines('NDVI')}
        </LineChart></Frame>
      </Section>

      <Section title="Mean LAI (leaf area index, m²/m²) by distance from the mine" note="LAI = 3.618 × EVI − 0.118 (Boegh et al., 2002).">
        <Frame><LineChart data={series('LAI')} margin={{ left: -10 }}>
          <CartesianGrid stroke={chart.grid} /><XAxis dataKey="year" tick={chart.axis} /><YAxis tick={chart.axis} domain={['auto', 'auto']} />
          <Tooltip {...chart.tooltip} /><Legend {...chart.legend} />{zoneLines('LAI')}
        </LineChart></Frame>
      </Section>

      <Section title="Vegetation indices — whole study area">
        <Frame><LineChart data={whole} margin={{ left: -10 }}>
          <CartesianGrid stroke={chart.grid} /><XAxis dataKey="year" tick={chart.axis} />
          <YAxis yAxisId="i" tick={chart.axis} domain={['auto', 'auto']} />
          <YAxis yAxisId="lai" orientation="right" tick={chart.axis} domain={['auto', 'auto']} />
          <Tooltip {...chart.tooltip} /><Legend {...chart.legend} />
          <Line yAxisId="i" dataKey="NDVI" stroke="#66bb6a" strokeWidth={2} isAnimationActive={false} />
          <Line yAxisId="i" dataKey="EVI" stroke="#29b6f6" strokeWidth={2} isAnimationActive={false} />
          <Line yAxisId="i" dataKey="SAVI" stroke="#ffca28" strokeWidth={2} isAnimationActive={false} />
          <Line yAxisId="lai" dataKey="LAI" stroke="#ef5350" strokeWidth={2} strokeDasharray="5 3" isAnimationActive={false} />
        </LineChart></Frame>
      </Section>

      <Section title={`NDVI trend ${data.years[0]}–${data.years[data.years.length - 1]} (Sen's slope)`}
        note={`Share of each zone where NDVI rose or fell by more than ${data.trendThreshold} per year.`}>
        <Frame height={200}><BarChart data={data.trendZones.map((z) => ({ name: z.name.replace(' outside', ''), Greening: round(z.greeningPct), Browning: round(z.browningPct) }))} margin={{ left: -15 }}>
          <CartesianGrid stroke={chart.grid} vertical={false} /><XAxis dataKey="name" tick={chart.axis} interval={0} /><YAxis tick={chart.axis} unit="%" />
          <Tooltip {...chart.tooltip} cursor={{ fill: 'rgba(255,255,255,0.05)' }} /><Legend {...chart.legend} />
          <Bar dataKey="Greening" fill="#01665e" /><Bar dataKey="Browning" fill="#8c510a" />
        </BarChart></Frame>
      </Section>

      <Section title="Class stability (% of area changing class from the previous year)"
        note="Real change around a mine is a few % a year; values far above that would mean classification noise.">
        <Frame height={180}><BarChart data={data.stability.map((r) => ({ ...r, changedPct: round(r.changedPct) }))} margin={{ left: -15 }}>
          <CartesianGrid stroke={chart.grid} vertical={false} /><XAxis dataKey="years" tick={{ ...chart.axis, fontSize: 9 }} interval={0} /><YAxis tick={chart.axis} unit="%" />
          <Tooltip {...chart.tooltip} cursor={{ fill: 'rgba(255,255,255,0.05)' }} /><Bar dataKey="changedPct" name="Changed class" fill="#90a4ae" />
        </BarChart></Frame>
      </Section>

      <Section title="Sentinel-2 scenes per year (< 60 % cloud)">
        <Frame height={160}><BarChart data={data.scenes} margin={{ left: -15 }}>
          <CartesianGrid stroke={chart.grid} vertical={false} /><XAxis dataKey="year" tick={chart.axis} /><YAxis tick={chart.axis} />
          <Tooltip {...chart.tooltip} cursor={{ fill: 'rgba(255,255,255,0.05)' }} /><Bar dataKey="scenes" fill="#5c6bc0" />
        </BarChart></Frame>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- Accuracy tab
function AccuracyTab({ accuracy }) {
  const { data, loading, error } = accuracy;
  if (loading) return <Spinner label="Training the classifier and scoring test points…" />;
  if (error) return <ErrorBox message={error} />;
  const max = Math.max(...data.matrix.flat());
  const compare = [
    { name: 'Old rule (NDVI > 0.3, Jun–Sep)', acc: round(data.oldOA * 100) },
    { name: 'New method', acc: round(data.newOA * 100) },
  ];
  return (
    <>
      <div className="grid grid-cols-3 gap-2 mb-5">
        {[['Overall accuracy', fmtPct(data.oa * 100)], ['Kappa', fmt(data.kappa, 2)], ['Test points', fmt(data.nTest)]].map(([k, v]) => (
          <div key={k} className="p-3 text-center rounded-lg bg-slate-900/60">
            <div className="text-lg font-bold text-white">{v}</div><div className="text-[10px] uppercase text-slate-400">{k}</div>
          </div>
        ))}
      </div>

      <Section title="Vegetation map accuracy: old rule vs new method"
        note={data.nCmp > 0 ? `Same ${data.nCmp} held-out points, vegetation vs non-vegetation, ${data.trainYear}.`
          : 'The old rule had no usable Jun–Sep image (monsoon cloud), so it could not be scored.'}>
        <div className="space-y-2">
          {compare.map((c, i) => (
            <div key={c.name}>
              <div className="flex justify-between text-xs text-slate-300"><span>{c.name}</span><span className="font-semibold text-white">{fmtPct(c.acc)}</span></div>
              <div className="h-2.5 mt-1 rounded-full bg-slate-800">
                <div className="h-full rounded-full" style={{ width: `${c.acc || 0}%`, background: i ? '#26a69a' : '#78909c' }} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Per-class accuracy (%)">
        <table className="w-full text-xs">
          <thead><tr className="text-slate-400"><th className="py-1 text-left">Class</th><th className="text-right">Producer&apos;s</th><th className="text-right">User&apos;s</th><th className="text-right">F1</th></tr></thead>
          <tbody>
            {data.classes.map((c, i) => (
              <tr key={c} className="border-t border-white/5 text-slate-300">
                <td className="py-1">{c}</td>
                <td className="text-right tabular-nums">{fmt(data.pa[i] * 100, 1)}</td>
                <td className="text-right tabular-nums">{fmt(data.ua[i] * 100, 1)}</td>
                <td className="text-right tabular-nums">{fmt(data.f1[i], 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Confusion matrix (test points)" note="Rows: reference (ESA WorldCover). Columns: classifier prediction.">
        <div className="overflow-x-auto">
          <table className="text-[11px] tabular-nums">
            <thead>
              <tr><th />{data.classes.map((c) => <th key={c} className="px-1 font-normal text-slate-400 align-bottom w-14">{c}</th>)}</tr>
            </thead>
            <tbody>
              {data.matrix.map((row, i) => (
                <tr key={i}>
                  <td className="pr-2 text-right text-slate-400 whitespace-nowrap">{data.classes[i]}</td>
                  {row.map((v, j) => (
                    <td key={j} className="text-center text-white rounded w-14 h-7"
                      style={{ background: i === j ? `rgba(38,166,154,${0.2 + 0.8 * v / max})` : v ? `rgba(229,57,53,${0.15 + 0.85 * v / max})` : 'transparent' }}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Note>
        Reference labels: ESA WorldCover 2021 pixels unchanged since 2020 and spectrally consistent ({fmt(data.nTrain)} training / {fmt(data.nTest)} test points).
        This measures agreement with an independent map, not field truth.
      </Note>
    </>
  );
}

const TABS = [
  ['change', 'Change', BarChart3],
  ['trends', '10-year trends', TrendingUp],
  ['accuracy', 'Accuracy', ShieldCheck],
];

export default function ResultsPanel({ analysis, timeseries, accuracy, meta }) {
  const [tab, setTab] = useState('change');
  return (
    <Card className="flex flex-col h-full !p-0 overflow-hidden">
      <div className="flex gap-1 p-2 border-b border-white/10">
        {TABS.map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs rounded-lg ${tab === key ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-400 hover:text-white'}`}>
            <Icon className="w-3.5 h-3.5" />{label}
          </button>
        ))}
      </div>
      <div className="flex-1 p-4 overflow-y-auto">
        {tab === 'change' && <ChangeTab analysis={analysis} />}
        {tab === 'trends' && <TrendsTab timeseries={timeseries} meta={meta} />}
        {tab === 'accuracy' && <AccuracyTab accuracy={accuracy} />}
      </div>
    </Card>
  );
}
