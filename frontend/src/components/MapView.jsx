import { useEffect, useState } from 'react';
import { GeoJSON, MapContainer, TileLayer, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import { Loader2 } from 'lucide-react';

const BASEMAPS = {
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    maxNativeZoom: 17,   // deeper zooms re-use z17 tiles (no imagery there in rural India)
  },
  dark: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '© OpenStreetMap contributors © CARTO',
  },
};

// Fit the study area once the map has a real size. If the page loads while the
// map box is still 0×0 (layout not settled, background tab), fitBounds would
// zoom to the maximum, so we wait for the first non-zero size and re-measure on
// every resize.
function FitBounds({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (!bounds) return undefined;
    let fitted = false;
    const tryFit = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      if (!fitted && x > 0 && y > 0) {
        // keep the study area clear of the floating sidebar (w-80) on wide maps
        const left = x > 760 ? 350 : 20;
        map.fitBounds(bounds, { paddingTopLeft: [left, 20], paddingBottomRight: [20, 20] });
        fitted = true;
      }
    };
    const observer = new ResizeObserver(tryFit);
    observer.observe(map.getContainer());
    tryFit();
    return () => observer.disconnect();
  }, [map, bounds]);
  return null;
}

function ZoomWatcher({ onZoom }) {
  const map = useMapEvents({ zoomend: () => onZoom(map.getZoom()) });
  useEffect(() => onZoom(map.getZoom()), [map, onZoom]);
  return null;
}

// Earth Engine tile layer; `key` forces a fresh layer whenever the URL changes.
const EeLayer = ({ url, opacity = 1 }) =>
  url ? <TileLayer key={url} url={url} opacity={opacity} maxZoom={19} attribution="Google Earth Engine" /> : null;

export default function MapView({ area, tiles, tilesLoading, geometry, layers, basemap, exactZoom, onZoomChange }) {
  const [zoom, setZoom] = useState(12);
  const handleZoom = (z) => { setZoom(z); onZoomChange?.(z); };
  const L = tiles?.layers || {};
  const exact = zoom >= exactZoom;

  return (
    <div className="relative w-full h-full">
      <MapContainer bounds={area.bounds} zoomControl={false} className="w-full h-full" minZoom={9}>
        <ZoomControl position="bottomright" />
        <TileLayer key={basemap} {...BASEMAPS[basemap]} maxZoom={19} />

        {layers.s2Start && <EeLayer url={L.s2_start} />}
        {layers.s2End && <EeLayer url={L.s2_end} />}
        {layers.lcStart && <EeLayer url={L.lc_start} opacity={0.8} />}
        {layers.lcEnd && <EeLayer url={L.lc_end} opacity={0.8} />}
        {layers.trend && <EeLayer url={L.trend} opacity={0.85} />}
        {layers.change && <EeLayer url={exact ? L.change_exact : L.change_preview} />}

        {geometry && layers.zones && (
          <GeoJSON
            key={`${area.key}-zones`}
            data={geometry.zones}
            style={{ color: '#ffffff', weight: 1, dashArray: '4 4', fill: false, opacity: 0.8 }}
            onEachFeature={(f, l) => l.bindTooltip(f.properties.name, { sticky: true })}
          />
        )}
        {geometry && layers.mines && (
          <GeoJSON
            key={`${area.key}-mines`}
            data={geometry.mines}
            style={{ color: '#ffeb3b', weight: 2, fill: true, fillOpacity: 0 }}
            onEachFeature={(f, l) => l.bindTooltip(`${f.properties.name} mine`, { sticky: true })}
          />
        )}

        <FitBounds bounds={area.bounds} />
        <ZoomWatcher onZoom={handleZoom} />
      </MapContainer>

      {layers.change && (
        <div className="absolute z-[1000] top-3 right-3 max-w-[16rem] px-3 py-1.5 text-[11px] rounded-xl glass-panel text-slate-300">
          {exact ? 'Change layer: exact 10 m grid' : `Change layer: fast preview — zoom in to ${exactZoom}+ for the exact 10 m layer`}
        </div>
      )}
      {tilesLoading && (
        <div className="absolute z-[1000] top-16 right-3 flex items-center gap-2 px-3 py-1.5 text-xs rounded-full glass-panel text-slate-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" /> Preparing Earth Engine layers…
        </div>
      )}
    </div>
  );
}
