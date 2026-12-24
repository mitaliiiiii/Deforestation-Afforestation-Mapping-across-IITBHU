"""Earth Engine logic for the mine vegetation-change study.

Python port of ``gee/mine_vegetation_change.js`` (sections 0–6). The settings
and rules below must stay identical to the Code Editor script, so that the web
app and the GEE script give the same numbers.

``ee.Initialize()`` must be called before any function here is used.
"""
import json
from pathlib import Path

import ee

# ---------------------------------------------------------------------------
# 0. SETTINGS (same values as section 0 of the JS script)
# ---------------------------------------------------------------------------
START_YEAR, END_YEAR = 2016, 2025
YEARS = list(range(START_YEAR, END_YEAR + 1))
PERIODS = [(2016, 2020), (2020, 2025), (2016, 2025)]

SEASON_START_MONTH = 1       # full calendar year …
SEASON_MONTHS = 12
WINDOW_HALF = 1              # … smoothed over Y-1, Y, Y+1

CRS = 'EPSG:32644'
SCALE = 10
CHART_SCALE = 30
MAX_SCENE_CLOUD = 60
CS_THRESHOLD = 0.60

TRAIN_YEAR = 2021
SAMPLES_PER_CLASS = 500
TRAIN_FRACTION = 0.7

CHANGE_NDVI = 0.12
DEGRADE_NDVI = 0.10
GAIN_MIN_EVI = 0.20
GAIN_MIN_SAVI = 0.18
CVA_MIN = 0.05
MIN_PATCH_PIXELS = 5
TREND_THRESHOLD = 0.01

RING_KM = [1, 2, 5]
GEOM_ERR = 10

# Bump when the method changes, so cached results are recomputed.
METHOD_VERSION = 'v1'

# ---------------------------------------------------------------------------
# 1. STUDY AREAS
# ---------------------------------------------------------------------------
# OpenStreetMap landuse=quarry outlines (© OpenStreetMap contributors, ODbL),
# exported from the JS script.
MINE_OUTLINES = json.loads((Path(__file__).parent / 'data' / 'mine_outlines.json').read_text())

STUDY_AREAS = {
    'ncl': {
        'name': 'NCL Singrauli – all 10 mines', 'short': 'NCL Singrauli', 'tag': 'NCL_Singrauli',
        'company': 'Northern Coalfields Ltd', 'bufferKm': 2,
        'mines': ['Amlohri', 'Bina', 'Block-B', 'Dudhichua', 'Jayant',
                  'Jhingurdah', 'Kakri', 'Khadia', 'Krishnashila', 'Nigahi'],
    },
    'kusmunda_dipka': {
        'name': 'SECL Kusmunda + Dipka', 'short': 'Kusmunda + Dipka', 'tag': 'SECL_Kusmunda_Dipka',
        'company': 'South Eastern Coalfields Ltd', 'bufferKm': 2,
        'mines': ['Kusmunda', 'Dipka'],
    },
    'gevra': {
        'name': 'SECL Gevra + 5 km surroundings', 'short': 'Gevra + 5 km', 'tag': 'SECL_Gevra',
        'company': 'South Eastern Coalfields Ltd', 'bufferKm': 5,
        'mines': ['Gevra'],
    },
}

CLASS_NAMES = ['Water', 'Tree cover', 'Other vegetation', 'Mine / bare land', 'Built-up']
CLASS_COLORS = ['29b6f6', '1b5e20', '9ccc65', '6d4c41', 'bdbdbd']
CHANGE_CLASSES = [
    {'code': 1, 'name': 'Vegetation loss → mine / bare land', 'color': 'e53935'},
    {'code': 2, 'name': 'Vegetation loss → built-up / water', 'color': 'ff80ab'},
    {'code': 3, 'name': 'Vegetation gain on mine land (reclaimed)', 'color': '0d47a1'},
    {'code': 4, 'name': 'Vegetation gain elsewhere', 'color': '42a5f5'},
    {'code': 5, 'name': 'New mine / bare land (was not vegetated)', 'color': 'ff9800'},
    {'code': 6, 'name': 'Forest degradation (trees → sparse)', 'color': 'ffeb3b'},
    {'code': 7, 'name': 'New water body (e.g. pit lake)', 'color': 'e040fb'},
]
TREND_PALETTE = ['8c510a', 'd8b365', 'f6e8c3', 'f5f5f5', 'c7eae5', '5ab4ac', '01665e']

VIS = {
    'rgb': {'bands': ['red', 'green', 'blue'], 'min': 0.02, 'max': 0.25, 'gamma': 1.3},
    'lc': {'min': 0, 'max': 4, 'palette': CLASS_COLORS},
    'change': {'min': 1, 'max': 7, 'palette': [c['color'] for c in CHANGE_CLASSES]},
    'trend': {'min': -0.03, 'max': 0.03, 'palette': TREND_PALETTE},
}


def mines_fc(names):
    return ee.FeatureCollection([
        ee.Feature(ee.Geometry.Polygon([MINE_OUTLINES[n]]), {'name': n}) for n in names
    ])


# ---------------------------------------------------------------------------
# 2. SENTINEL-2 COMPOSITES + INDICES
# ---------------------------------------------------------------------------
S2_BANDS = ['B2', 'B3', 'B4', 'B8', 'B11', 'B12']
BANDS = ['blue', 'green', 'red', 'nir', 'swir1', 'swir2']
DW_BANDS = ['water', 'trees', 'grass', 'flooded_vegetation', 'crops',
            'shrub_and_scrub', 'built', 'bare']
DW_FEATURES = ['dw_' + b for b in DW_BANDS]
FEATURES = DW_FEATURES   # classifier inputs (see JS script for why)


def window_years(year):
    return list(range(year - WINDOW_HALF, min(year + WINDOW_HALF, END_YEAR) + 1))


def window_label(year):
    ys = window_years(year)
    return f'{year} (imagery {ys[0]}–{ys[-1]})' if len(ys) > 1 else str(year)


def season_filter(year):
    start = ee.Date.fromYMD(year, SEASON_START_MONTH, 1)
    return ee.Filter.date(start, start.advance(SEASON_MONTHS, 'month'))


def window_filter(year):
    filters = [season_filter(y) for y in window_years(year)]
    return filters[0] if len(filters) == 1 else ee.Filter.Or(*filters)


def s2_scenes(region, date_filter):
    """Cloud/shadow-masked Sentinel-2 scenes scaled to reflectance (0–1)."""
    csp = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED')

    def prep(img):
        clear = img.select('cs_cdf').gte(CS_THRESHOLD)
        return img.select(S2_BANDS, BANDS).divide(10000).updateMask(clear)

    return (ee.ImageCollection('COPERNICUS/S2_HARMONIZED')
            .filterBounds(region)
            .filter(date_filter)
            .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
            .linkCollection(csp, ['cs_cdf'])
            .map(prep))


def add_indices(img):
    nir, red, blue = img.select('nir'), img.select('red'), img.select('blue')
    ndvi = img.normalizedDifference(['nir', 'red']).rename('NDVI')
    evi = img.expression('2.5 * (N - R) / (N + 6 * R - 7.5 * B + 1)',
                         {'N': nir, 'R': red, 'B': blue}).clamp(-1, 1).rename('EVI')
    savi = img.expression('1.5 * (N - R) / (N + R + 0.5)', {'N': nir, 'R': red}).rename('SAVI')
    mndwi = img.normalizedDifference(['green', 'swir1']).rename('MNDWI')
    bsi = img.expression('((S + R) - (N + B)) / ((S + R) + (N + B))',
                         {'S': img.select('swir1'), 'R': red, 'N': nir, 'B': blue}).rename('BSI')
    lai = evi.multiply(3.618).subtract(0.118).clamp(0, 8).rename('LAI')   # Boegh et al. 2002
    return img.addBands(ee.Image([ndvi, evi, savi, mndwi, bsi, lai]))


def empty_image(names):
    return ee.Image.constant([0] * len(names)).float().rename(names).updateMask(0)


def make_composite(region, year):
    """Annual composite over the smoothing window; stays masked if no imagery."""
    wf = window_filter(year)
    col = s2_scenes(region, wf)
    n = col.size()
    median = ee.Image(ee.Algorithms.If(n.gt(0), col.median(), empty_image(BANDS)))
    ndvi_col = col.map(lambda i: i.normalizedDifference(['nir', 'red']).rename('NDVI'))
    pct = ee.Image(ee.Algorithms.If(n.gt(0), ndvi_col.reduce(ee.Reducer.percentile([10, 90])),
                                    empty_image(['NDVI_p10', 'NDVI_p90'])))
    dw_col = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1').filterBounds(region).filter(wf)
    dw = ee.Image(ee.Algorithms.If(dw_col.size().gt(0), dw_col.select(DW_BANDS, DW_FEATURES).mean(),
                                   empty_image(DW_FEATURES)))
    return add_indices(median).addBands(pct).addBands(dw).clip(region).set({'year': year, 'n_images': n})


# ---------------------------------------------------------------------------
# 3. LAND-COVER CLASSIFICATION + ACCURACY
# ---------------------------------------------------------------------------
WC_FROM = [10, 20, 30, 40, 50, 60, 80, 90, 95]
WC_TO = [1, 2, 2, 2, 4, 3, 0, 2, 1]


def reference_labels(comp):
    wc2020 = ee.ImageCollection('ESA/WorldCover/v100').first().remap(WC_FROM, WC_TO)
    wc2021 = ee.ImageCollection('ESA/WorldCover/v200').first().remap(WC_FROM, WC_TO)
    stable = wc2021.updateMask(wc2020.eq(wc2021))
    ndvi = comp.select('NDVI')
    plausible = (stable.eq(0).And(comp.select('MNDWI').gt(0))
                 .Or(stable.eq(1).And(ndvi.gte(0.40)))
                 .Or(stable.eq(2).And(comp.select('NDVI_p90').gte(0.30)))
                 .Or(stable.eq(3).And(ndvi.lt(0.25)))
                 .Or(stable.eq(4).And(ndvi.lt(0.35))))
    return stable.updateMask(plausible).rename('label').toInt()


CLASS_CODES = [0, 1, 2, 3, 4]


def reproducible_sample(image, region):
    """Same points on every run (ee.Image.stratifiedSample is not reproducible).

    Every pixel gets a fixed random number (ee.Image.random is a pure function
    of location + seed); each class keeps the SAMPLES_PER_CLASS lowest ones.
    """
    labels = image.select('label')
    hist = ee.Dictionary(labels.reduceRegion(
        reducer=ee.Reducer.frequencyHistogram(), geometry=region, crs=CRS,
        scale=SCALE, maxPixels=1e10, tileScale=4).get('label'))
    keep_fraction = [ee.Number(SAMPLES_PER_CLASS * 3).divide(ee.Number(hist.get(str(c), 0)).max(1)).min(1)
                     for c in CLASS_CODES]
    r = ee.Image.random(42).rename('r')
    candidates = (image.addBands(r).addBands(ee.Image.random(7).rename('split'))
                  .updateMask(r.lt(labels.remap(CLASS_CODES, keep_fraction)))
                  .sample(region=region, scale=SCALE, projection=CRS, geometries=True, tileScale=4))
    return ee.FeatureCollection([
        candidates.filter(ee.Filter.eq('label', c)).sort('r').limit(SAMPLES_PER_CLASS) for c in CLASS_CODES
    ]).flatten()


def train_model(comp, region):
    samples = reproducible_sample(comp.select(FEATURES).addBands(reference_labels(comp)), region)
    train = samples.filter(ee.Filter.lt('split', TRAIN_FRACTION))
    test = samples.filter(ee.Filter.gte('split', TRAIN_FRACTION))
    rf = (ee.Classifier.smileRandomForest(numberOfTrees=100, seed=42)
          .train(features=train, classProperty='label', inputProperties=FEATURES))
    tested = test.classify(rf)
    return {'rf': rf, 'train': train, 'test': tested,
            'cm': tested.errorMatrix('label', 'classification', [0, 1, 2, 3, 4])}


def old_method_vegetation(region, year):
    """The interim-report rule (Jun–Sep mean, QA60, NDVI > 0.3), for comparison."""
    def mask(img):
        qa = img.select('QA60')
        return img.updateMask(qa.bitwiseAnd(1 << 10).eq(0).And(qa.bitwiseAnd(1 << 11).eq(0)))
    col = (ee.ImageCollection('COPERNICUS/S2_HARMONIZED').filterBounds(region)
           .filterDate(ee.Date.fromYMD(year, 6, 1), ee.Date.fromYMD(year, 9, 30))
           .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20)).map(mask))
    ndvi = ee.Image(ee.Algorithms.If(col.size().gt(0), col.mean().normalizedDifference(['B8', 'B4']),
                                     ee.Image.constant(0).float().updateMask(0)))
    return ndvi.focal_mean(radius=30, units='meters').gt(0.3).rename('old_veg')


def compare_with_old(test_points, region):
    def add_binary(f):
        ref, pred = ee.Number(f.get('label')), ee.Number(f.get('classification'))
        return f.set({'veg_ref': ref.eq(1).Or(ref.eq(2)).int(),
                      'veg_new': pred.eq(1).Or(pred.eq(2)).int()})
    s = old_method_vegetation(region, TRAIN_YEAR).sampleRegions(
        collection=test_points.map(add_binary), properties=['veg_ref', 'veg_new'], scale=SCALE, tileScale=4)
    return {'old': s.errorMatrix('veg_ref', 'old_veg', [0, 1]),
            'new': s.errorMatrix('veg_ref', 'veg_new', [0, 1]),
            'n': s.size()}


# ---------------------------------------------------------------------------
# 4. CHANGE DETECTION
# ---------------------------------------------------------------------------
def is_veg(cls):
    return cls.eq(1).Or(cls.eq(2))


def change_map(a, b, exact=True):
    veg_a, veg_b = is_veg(a['cls']), is_veg(b['cls'])
    mine_a, mine_b = a['cls'].eq(3), b['cls'].eq(3)
    d_ndvi = b['comp'].select('NDVI').subtract(a['comp'].select('NDVI'))
    cva = (b['comp'].select(BANDS).subtract(a['comp'].select(BANDS))
           .pow(2).reduce(ee.Reducer.sum()).sqrt())

    loss = veg_a.And(veg_b.Not()).And(d_ndvi.lte(-CHANGE_NDVI))
    gain = (veg_a.Not().And(veg_b).And(d_ndvi.gte(CHANGE_NDVI))
            .And(b['comp'].select('EVI').gt(GAIN_MIN_EVI))
            .And(b['comp'].select('SAVI').gt(GAIN_MIN_SAVI)))
    degrade = a['cls'].eq(1).And(b['cls'].eq(2)).And(d_ndvi.lte(-DEGRADE_NDVI))
    new_mine = veg_a.Not().And(mine_a.Not()).And(mine_b).And(cva.gte(CVA_MIN))
    new_water = veg_a.Not().And(a['cls'].neq(0)).And(b['cls'].eq(0)).And(cva.gte(CVA_MIN))

    code = (ee.Image(0)
            .where(new_water, 7).where(new_mine, 5).where(degrade, 6)
            .where(gain, 4).where(gain.And(mine_a), 3)
            .where(loss, 2).where(loss.And(mine_b), 1)
            .toByte().rename('change'))
    code = code.updateMask(code.gt(0))
    if not exact:
        # Screen-resolution preview: no patch filter, because at coarse zoom a
        # "5-pixel" patch would be hectares and would hide real change.
        return code
    code = code.reproject(crs=CRS, scale=SCALE)
    size = code.connectedPixelCount(MIN_PATCH_PIXELS, True)
    return code.updateMask(size.gte(MIN_PATCH_PIXELS))


# ---------------------------------------------------------------------------
# 5. METRICS
# ---------------------------------------------------------------------------
def area_bands(a, b, chg):
    c = chg.unmask(0)
    ca, cb = a['cls'], b['cls']
    return ee.Image([
        ee.Image(1).rename('total'),
        is_veg(ca).rename('veg_start'), is_veg(cb).rename('veg_end'),
        ca.eq(1).rename('tree_start'), cb.eq(1).rename('tree_end'),
        ca.eq(3).rename('mine_start'), cb.eq(3).rename('mine_end'),
        ca.eq(4).rename('built_start'), cb.eq(4).rename('built_end'),
        ca.eq(0).rename('water_start'), cb.eq(0).rename('water_end'),
        c.eq(1).Or(c.eq(2)).rename('veg_loss'),
        c.eq(1).rename('loss_to_mining'),
        c.eq(3).Or(c.eq(4)).rename('veg_gain'),
        c.eq(3).rename('reclaimed'),
        c.eq(1).Or(c.eq(5)).rename('mine_expansion'),
        c.eq(6).rename('degradation'),
        c.eq(7).rename('new_water'),
    ]).unmask(0).multiply(ee.Image.pixelArea().divide(1e4))


def _ratio(a, b):
    return ee.Algorithms.If(b.gt(0), a.divide(b), None)


def with_derived(f, n_years):
    f = ee.Feature(f)
    g = lambda k: ee.Number(f.get(k))
    yrs = ee.Number(n_years)
    return f.set({
        'years': yrs,
        'veg_cover_start_pct': _ratio(g('veg_start').multiply(100), g('total')),
        'veg_cover_end_pct': _ratio(g('veg_end').multiply(100), g('total')),
        'veg_cover_change': g('veg_end').subtract(g('veg_start')),
        'net_veg_change': g('veg_gain').subtract(g('veg_loss')),
        'veg_change_pct': _ratio(g('veg_end').subtract(g('veg_start')).multiply(100), g('veg_start')),
        'veg_loss_pct': _ratio(g('veg_loss').multiply(100), g('veg_start')),
        'loss_rate_ha_yr': g('veg_loss').divide(yrs),
        'gain_rate_ha_yr': g('veg_gain').divide(yrs),
        'mine_exp_rate_ha_yr': g('mine_expansion').divide(yrs),
        'reclamation_ratio': _ratio(g('reclaimed'), g('mine_expansion')),
        'gain_loss_ratio': _ratio(g('veg_gain'), g('veg_loss')),
    })


class AreaContext:
    """Geometry, impact zones, composites and the trained model for one study area."""

    def __init__(self, key):
        cfg = STUDY_AREAS[key]
        self.key, self.cfg = key, cfg
        self.mines = mines_fc(cfg['mines'])
        self.core = self.mines.geometry(GEOM_ERR).dissolve(GEOM_ERR)
        self.aoi = self.core.buffer(cfg['bufferKm'] * 1000, GEOM_ERR)
        all_mines = mines_fc(list(MINE_OUTLINES)).geometry(GEOM_ERR).dissolve(GEOM_ERR)

        zones = [ee.Feature(self.core, {'name': 'Inside mine boundary'})]
        inner, inner_km = self.core, 0
        for km in RING_KM:
            if km > cfg['bufferKm']:
                continue
            outer = self.core.buffer(km * 1000, GEOM_ERR)
            zones.append(ee.Feature(outer.difference(inner, GEOM_ERR).difference(all_mines, GEOM_ERR),
                                    {'name': f'{inner_km}–{km} km outside'}))
            inner, inner_km = outer, km
        self.zones = ee.FeatureCollection(zones)

        self._comp, self._layer = {}, {}
        self.model = train_model(self.comp(TRAIN_YEAR), self.aoi)
        self.classifier = self.model['rf']
        self.trend = self._ndvi_trend()
        self.old_vs_new = compare_with_old(self.model['test'], self.aoi)

    def trained_trees(self):
        """The trained forest as text (one string per tree). Needs one server call."""
        return self.model['rf'].explain().get('trees').getInfo()

    def use_trees(self, trees):
        """Classify with the already-trained trees instead of retraining in every request.

        Same trees → same classification, but tiles and statistics no longer
        recompute the training sample and the forest each time.
        """
        self.classifier = ee.Classifier.decisionTreeEnsemble(trees)
        self._layer = {}

    def comp(self, year):
        if year not in self._comp:
            self._comp[year] = make_composite(self.aoi, year)
        return self._comp[year]

    def layer(self, year):
        if year not in self._layer:
            c = self.comp(year)
            self._layer[year] = {'year': year, 'comp': c,
                                 'cls': c.select(FEATURES).classify(self.classifier).rename('class')}
        return self._layer[year]

    def _ndvi_trend(self):
        stack = ee.ImageCollection([
            ee.Image.constant(y).float().rename('t').addBands(self.comp(y).select('NDVI')) for y in YEARS
        ])
        return stack.reduce(ee.Reducer.sensSlope()).select('slope').rename('ndvi_slope').clip(self.aoi)

    # ---- results (each method returns plain Python data) ----
    def period_stats(self, start, end):
        a, b = self.layer(start), self.layer(end)
        chg = change_map(a, b, exact=True)
        img = area_bands(a, b, chg)

        def summarise(fc, level):
            return (img.reduceRegions(collection=fc, reducer=ee.Reducer.sum(), crs=CRS,
                                      scale=SCALE, tileScale=4)
                    .map(lambda f: with_derived(f, end - start).set('level', level).setGeometry(None)))

        fc = (summarise(ee.FeatureCollection([ee.Feature(self.aoi, {'name': 'Whole study area'})]), 'area')
              .merge(summarise(self.zones, 'zone'))
              .merge(summarise(self.mines, 'mine')))
        rows = [f['properties'] for f in fc.getInfo()['features']]
        return {
            'start': start, 'end': end,
            'startLabel': window_label(start), 'endLabel': window_label(end),
            'whole': next(r for r in rows if r['level'] == 'area'),
            'zones': [r for r in rows if r['level'] == 'zone'],
            'mines': [r for r in rows if r['level'] == 'mine'],
        }

    def tile_images(self, start, end):
        a, b = self.layer(start), self.layer(end)
        return {
            's2_start': (a['comp'], VIS['rgb']),
            's2_end': (b['comp'], VIS['rgb']),
            'lc_start': (a['cls'], VIS['lc']),
            'lc_end': (b['cls'], VIS['lc']),
            'change_preview': (change_map(a, b, exact=False), VIS['change']),
            'change_exact': (change_map(a, b, exact=True), VIS['change']),
            'trend': (self.trend, VIS['trend']),
        }

    def accuracy(self):
        cm, cmp = self.model['cm'], self.old_vs_new
        r = ee.Dictionary({
            'oa': cm.accuracy(), 'kappa': cm.kappa(), 'matrix': cm.array(),
            'pa': cm.producersAccuracy().project([0]).toList(),
            'ua': cm.consumersAccuracy().project([1]).toList(),
            'f1': cm.fscore().toList(),
            'nTrain': self.model['train'].size(), 'nTest': self.model['test'].size(),
            'oldOA': cmp['old'].accuracy(), 'newOA': cmp['new'].accuracy(), 'nCmp': cmp['n'],
        }).getInfo()
        r['classes'] = CLASS_NAMES
        r['trainYear'] = TRAIN_YEAR
        return r

    def geometry(self):
        simplify = lambda f: f.setGeometry(f.geometry().simplify(20))
        return {
            'mines': self.mines.map(simplify).getInfo(),
            'zones': self.zones.map(simplify).getInfo(),
            'aoi': self.aoi.simplify(20).getInfo(),
        }

    def timeseries(self):
        ha = ee.Image.pixelArea().divide(1e4)

        # land cover by year: one grouped reduction per year, all in one image
        lc_img = ee.Image([
            ee.Image([self.layer(y)['cls'].eq(c).rename(f'c{c}_{y}') for c in range(5)]) for y in YEARS
        ]).unmask(0).multiply(ha)
        lc = lc_img.reduceRegion(reducer=ee.Reducer.sum(), geometry=self.aoi, crs=CRS,
                                 scale=CHART_SCALE, maxPixels=1e10, tileScale=8).getInfo()
        landcover = [{'year': y, **{CLASS_NAMES[c]: lc[f'c{c}_{y}'] for c in range(5)}} for y in YEARS]

        stab_img = ee.Image([self.layer(y)['cls'].neq(self.layer(y - 1)['cls']).rename(f'd{y}')
                             for y in YEARS[1:]])
        st = stab_img.reduceRegion(reducer=ee.Reducer.mean(), geometry=self.aoi, crs=CRS,
                                   scale=CHART_SCALE, maxPixels=1e10, tileScale=8).getInfo()
        stability = [{'years': f'{y - 1}→{y}', 'changedPct': 100 * st[f'd{y}']} for y in YEARS[1:]]

        regions = self.zones.merge(ee.FeatureCollection([ee.Feature(self.aoi, {'name': 'Whole study area'})]))
        idx_img = ee.Image([self.comp(y).select(['NDVI', 'EVI', 'SAVI', 'LAI'],
                                                [f'NDVI_{y}', f'EVI_{y}', f'SAVI_{y}', f'LAI_{y}'])
                            for y in YEARS])
        idx_rows = [f['properties'] for f in idx_img.reduceRegions(
            collection=regions, reducer=ee.Reducer.mean(), crs=CRS, scale=CHART_SCALE, tileScale=8
        ).map(lambda f: f.setGeometry(None)).getInfo()['features']]
        indices = [{'year': y, **{f"{band}|{r['name']}": r.get(f'{band}_{y}')
                                  for r in idx_rows for band in ['NDVI', 'EVI', 'SAVI', 'LAI']}}
                   for y in YEARS]

        s = self.trend
        trend_img = ee.Image([s.gt(TREND_THRESHOLD).rename('greening'),
                              s.lt(-TREND_THRESHOLD).rename('browning'),
                              s.mask().rename('valid')]).unmask(0).multiply(ha)
        tz = [f['properties'] for f in trend_img.reduceRegions(
            collection=self.zones, reducer=ee.Reducer.sum(), crs=CRS, scale=CHART_SCALE, tileScale=8
        ).map(lambda f: f.setGeometry(None)).getInfo()['features']]
        trend_zones = [{'name': z['name'],
                        'greeningPct': 100 * z['greening'] / z['valid'] if z['valid'] else None,
                        'browningPct': 100 * z['browning'] / z['valid'] if z['valid'] else None}
                       for z in tz]

        scenes = ee.Dictionary({str(y): s2_scenes(self.aoi, season_filter(y)).size() for y in YEARS}).getInfo()
        return {
            'years': YEARS, 'zones': [r['name'] for r in idx_rows],
            'landcover': landcover, 'stability': stability, 'indices': indices,
            'trendZones': trend_zones, 'trendThreshold': TREND_THRESHOLD,
            'scenes': [{'year': y, 'scenes': scenes[str(y)]} for y in YEARS],
        }


def area_summary(key):
    """Static info about a study area (no Earth Engine call)."""
    cfg = STUDY_AREAS[key]
    pts = [p for n in cfg['mines'] for p in MINE_OUTLINES[n]]
    lons, lats = [p[0] for p in pts], [p[1] for p in pts]
    pad = cfg['bufferKm'] / 111.0 * 1.1
    return {
        'key': key, 'name': cfg['name'], 'short': cfg['short'], 'company': cfg['company'],
        'bufferKm': cfg['bufferKm'], 'mines': cfg['mines'],
        'bounds': [[min(lats) - pad, min(lons) - pad], [max(lats) + pad, max(lons) + pad]],
        'center': [(min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2],
    }


def meta():
    return {
        'years': YEARS, 'periods': [list(p) for p in PERIODS],
        'classes': [{'name': n, 'color': '#' + c} for n, c in zip(CLASS_NAMES, CLASS_COLORS)],
        'changeClasses': [{**c, 'color': '#' + c['color']} for c in CHANGE_CLASSES],
        'trendPalette': ['#' + c for c in TREND_PALETTE], 'trendRange': [-0.03, 0.03],
        'settings': {
            'changeNdvi': CHANGE_NDVI, 'degradeNdvi': DEGRADE_NDVI, 'gainMinEvi': GAIN_MIN_EVI,
            'gainMinSavi': GAIN_MIN_SAVI, 'minPatchPixels': MIN_PATCH_PIXELS, 'scale': SCALE,
            'windowHalf': WINDOW_HALF, 'trainYear': TRAIN_YEAR, 'exactZoom': 14,
        },
        'methodVersion': METHOD_VERSION,
    }
