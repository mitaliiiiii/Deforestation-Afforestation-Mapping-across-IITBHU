import { useState } from 'react';
import { Mountain } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

import { getAccuracy, getAnalysis, getGeometry, getMeta, getTiles, getTimeseries, useApi } from './api';
import MapView from './components/MapView';
import ResultsPanel from './components/ResultsPanel';
import { AreaCard, Legend, LayersCard, MetricsCard } from './components/Sidebar';
import { ErrorBox, Spinner } from './components/ui';

const DEFAULT_LAYERS = {
  change: true, s2End: false, s2Start: false, lcEnd: false, lcStart: false,
  trend: false, mines: true, zones: true,
};

function Workspace({ meta }) {
  const [areaKey, setAreaKey] = useState(meta.areas[0].key);
  const [period, setPeriod] = useState(meta.periods[meta.periods.length - 1]);
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const [basemap, setBasemap] = useState('satellite');
  const [start, end] = period;
  const area = meta.areas.find((a) => a.key === areaKey);

  const analysis = useApi(() => getAnalysis(areaKey, start, end), [areaKey, start, end]);
  const tiles = useApi(() => getTiles(areaKey, start, end), [areaKey, start, end]);
  const geometry = useApi(() => getGeometry(areaKey), [areaKey]);
  const accuracy = useApi(() => getAccuracy(areaKey), [areaKey]);
  const timeseries = useApi(() => getTimeseries(areaKey), [areaKey]);

  return (
    <div className="flex flex-col w-full h-screen bg-[#0a0c10] text-slate-200 overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 m-3 mb-0 shrink-0 glass-panel z-[1100]">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-500/20"><Mountain className="w-6 h-6 text-emerald-400" /></div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">EcoGuard · Mine Vegetation Monitor</h1>
            <p className="text-[10px] uppercase tracking-widest text-slate-400">Sentinel-2 · {meta.years[0]}–{meta.years[meta.years.length - 1]} · Opencast coal mines</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1 p-1 rounded-full bg-slate-900/60 border border-white/5">
            {meta.areas.map((a) => (
              <button key={a.key} onClick={() => setAreaKey(a.key)}
                className={`px-3 py-1.5 text-xs rounded-full ${a.key === areaKey ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'}`}>
                {a.short}
              </button>
            ))}
          </div>
          <div className="flex gap-1 p-1 rounded-full bg-slate-900/60 border border-white/5">
            {meta.periods.map((p) => (
              <button key={p.join('-')} onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs rounded-full ${p[0] === start && p[1] === end ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'}`}>
                {p[0]} → {p[1]}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="flex flex-col flex-1 min-h-0 gap-3 p-3 lg:flex-row">
        <div className="relative flex-1 min-h-[420px] overflow-hidden glass-panel">
          <MapView area={area} tiles={tiles.data} tilesLoading={tiles.loading} geometry={geometry.data}
            layers={layers} basemap={basemap} exactZoom={meta.settings.exactZoom} />
          <aside className="absolute z-[1000] top-3 left-3 w-80 max-h-[calc(100%-1.5rem)] overflow-y-auto space-y-3 pr-1">
            <AreaCard area={area} />
            <MetricsCard analysis={analysis} />
            <LayersCard layers={layers} setLayers={setLayers} basemap={basemap} setBasemap={setBasemap} period={period} />
            <Legend meta={meta} layers={layers} />
            {tiles.error && <ErrorBox message={`Map layers: ${tiles.error}`} />}
          </aside>
        </div>
        <div className="lg:w-[470px] shrink-0 min-h-0 h-[60vh] lg:h-auto">
          <ResultsPanel analysis={analysis} timeseries={timeseries} accuracy={accuracy} meta={meta} />
        </div>
      </main>

      <footer className="flex justify-between px-5 pb-2 text-[10px] text-slate-500">
        <span>Mine outlines © OpenStreetMap contributors · Land cover: Dynamic World + ESA WorldCover · Imagery: Copernicus Sentinel-2</span>
        <span>Dept. of Mining Engineering, IIT (BHU) Varanasi</span>
      </footer>
    </div>
  );
}

export default function App() {
  const meta = useApi(getMeta, []);
  if (meta.data) return <Workspace meta={meta.data} />;
  return (
    <div className="flex items-center justify-center w-full h-screen bg-[#0a0c10]">
      <div className="w-[28rem] p-6 glass-panel">
        {meta.loading ? <Spinner label="Connecting to the analysis server…" /> : <ErrorBox message={meta.error} />}
      </div>
    </div>
  );
}
