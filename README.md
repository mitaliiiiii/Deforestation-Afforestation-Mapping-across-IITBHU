# Vegetation change around opencast coal mines (Sentinel-2, 2016–2025)

B.Tech project, Dept. of Mining Engineering, IIT (BHU) Varanasi.

The study maps vegetation loss and gain, mine expansion and reclamation for three areas:
- **NCL Singrauli**: all 10 opencast mines
- **SECL Kusmunda + Dipka**
- **SECL Gevra** plus a 5 km surrounding zone

## Results (2016 to 2025)

![Vegetation change around the NCL Singrauli mines](docs/images/change_ncl.jpg)

| | NCL Singrauli | Kusmunda + Dipka | Gevra + 5 km |
|---|---|---|---|
| Vegetation cover | 52.8% to 43.1% | 53.9% to 42.2% | 68.3% to 58.2% |
| Vegetation lost to mining (ha) | 2,398 | 416 | 569 |
| Mine expansion (ha / year) | 317 | 69 | 95 |
| Five-class accuracy | 93.6% | 93.9% | 94.5% |
| Kappa | 0.92 | 0.92 | 0.93 |

- **Vegetation / non-vegetation accuracy** is 97.0-97.8%, against 79.1-87.9% for a simple NDVI > 0.3 rule on the same test points.
- **Impact is concentrated near the mines:** 16-27% of vegetation was lost within 1 km of the boundary, against 1.5-3.6% at 1-2 km.

![Vegetation loss by distance from the mine](docs/images/impact_gradient.png)

### Web app

![Web app](docs/images/app.jpg)

## Method

![Workflow](docs/images/workflow.png)

A Random Forest maps five land-cover classes from Google Dynamic World probabilities, which are derived from Sentinel-2. A change counts only when the class changes and the vegetation indices agree. Details are in [gee/README.md](gee/README.md).

## Limitations

- Accuracy is agreement with the ESA WorldCover map, not field checks.
- Training and test points are a random split within each study area, so accuracy on a new area is not known.
- Mine outlines come from OpenStreetMap, not official lease maps.

## Repository

| Folder | What |
|---|---|
| `gee/` | Google Earth Engine Code Editor scripts. The mine study is `mine_vegetation_change.js`; the interim-report campus version is kept for comparison. See [gee/README.md](gee/README.md). |
| `backend/` | FastAPI server. `mine_analysis.py` is the Python port of the GEE script, with the same settings and rules. |
| `frontend/` | React + Leaflet web app (EcoGuard · Mine Vegetation Monitor). |

## Run the web app (Windows / PowerShell)

### 1. One-time setup

```powershell
cd backend
py -3.10 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\earthengine authenticate
copy .env.example .env
```

- Python 3.10 or newer is needed.
- `earthengine authenticate` signs in with the Google account that owns the Earth Engine project.
- Edit `EE_PROJECT` in `.env` if your project is different.

```powershell
cd ..\frontend
npm install
```

### 2. Fill the result cache (optional, about 20 min, makes the app open instantly)

```powershell
cd backend
.venv\Scripts\python precompute.py
```

### 3. Start the servers in two terminals

```powershell
cd backend; .venv\Scripts\python -m uvicorn main:app --port 8000
```

```powershell
cd frontend; npm run dev
```

Then open <http://localhost:5173>.

## How the backend stays fast

- Results are cached as JSON in `backend/cache/`, so each area and period is computed once.
- Map tiles are re-issued hourly.
- The Random Forest is trained once per area. Its trees are saved (`*_trees.json`), and later requests classify with `ee.Classifier.decisionTreeEnsemble`, which gives the identical result without retraining each time.
- Training points are chosen reproducibly from a fixed per-pixel random image. The GEE script and the web app therefore produce the same accuracy and areas, and reruns give the same numbers.

If you change a setting or rule, change it in **both** `gee/mine_vegetation_change.js` and `backend/mine_analysis.py`. Then bump `METHOD_VERSION` in `mine_analysis.py` so cached results are recomputed.
