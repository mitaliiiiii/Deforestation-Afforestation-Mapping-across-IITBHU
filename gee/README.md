# Google Earth Engine scripts

| File | What it is |
|---|---|
| `mine_vegetation_change.js` | **Current work.** Vegetation and land-cover change around opencast coal mines, 2016–2025: NCL Singrauli (10 mines), SECL Kusmunda + Dipka, SECL Gevra + 5 km. |
| `campus_baseline_iitbhu.js` | Interim-report version (IIT-BHU campus), kept unchanged for comparison. |

## How to run

1. Open <https://code.earthengine.google.com>, select the Cloud project `deforestation-494320`.
2. **NEW → File**, paste the whole of `mine_vegetation_change.js`, click **Run**.
3. Use the panel on the map:
   - **Study area**: NCL Singrauli (all 10 mines), SECL Kusmunda + Dipka, SECL Gevra + 5 km surroundings
   - **Change period**: 2016 → 2020, 2020 → 2025, 2016 → 2025
4. The right-hand **Results** panel shows the metrics table, per-mine and impact-ring charts, and classifier accuracy.
   Click **Load 10-year charts** for land cover by year, class stability, NDVI / EVI / SAVI / LAI trends and the NDVI trend summary.
5. **Export tables + maps to Google Drive** creates tasks in the **Tasks** tab. Click **RUN** on each. Files land in Drive folder `GEE_mine_vegetation`.

Map tips:
- The change layer is an exact 10 m layer from **zoom 14** upward.
- Further out it shows a fast preview with no minimum-patch filter.
- The area numbers always use the exact 10 m layer.
- Switching study area retrains the classifier, so wait about 30 s.
- Training points are drawn reproducibly from a fixed per-pixel random image, so every run gives the same numbers. The web app (`backend/`) uses identical code and gives identical results.

## Method in one paragraph

Sentinel-2 L1C scenes are used, with Cloud Score+ masking clouds and shadows. They are combined into annual median composites, each smoothed over a 3-year window.

Land cover has five classes: water, tree cover, other vegetation, mine / bare land and built-up. It comes from a Random Forest that calibrates Google Dynamic World class probabilities to these classes. The forest is trained and tested (70 / 30 split) on ESA WorldCover pixels that are stable 2020→2021 and spectrally plausible. Up to 500 reproducibly chosen points are used per class.

A pixel counts as **vegetation loss** or **gain** only if its class changes *and* |ΔNDVI| ≥ 0.12. Gain must also pass EVI > 0.20 and SAVI > 0.18. Patches smaller than 5 pixels are dropped.

Metrics are reported:
- for the whole study area;
- for each mine;
- for impact rings at 0–1, 1–2 and 2–5 km outside the mine boundary.

They include mine-expansion rate, loss to mining, reclamation of mine land, reclamation ratio, forest degradation, new pit water, LAI and the NDVI Sen's-slope trend.

All thresholds are in section 0 (SETTINGS) at the top of the script.

## Data sources

- Sentinel-2 L1C: `COPERNICUS/S2_HARMONIZED`
- Cloud Score+: `GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED`
- Dynamic World: `GOOGLE/DYNAMICWORLD/V1` (Brown et al., 2022)
- ESA WorldCover 2020 / 2021: `ESA/WorldCover/v100`, `v200`
- Mine outlines: OpenStreetMap `landuse=quarry`, © OpenStreetMap contributors (ODbL), retrieved Nov 2026. Replace them with official lease boundaries if available.
