"""FastAPI backend for the mine vegetation-change web app.

Run:  .venv\\Scripts\\python -m uvicorn main:app --port 8000
Needs a saved Earth Engine login (`earthengine authenticate`) and the Cloud
project in EE_PROJECT (.env), default deforestation-494320.
"""
import json
import os
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import ee
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()
EE_PROJECT = os.getenv('EE_PROJECT', 'deforestation-494320')
ee.Initialize(project=EE_PROJECT)

import mine_analysis as ma  # noqa: E402  (needs ee initialised first)

app = FastAPI(title='Mine Vegetation Change API')
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['GET'], allow_headers=['*'])

CACHE_DIR = Path(__file__).parent / 'cache'
CACHE_DIR.mkdir(exist_ok=True)
TILE_TTL_S = 3600          # Earth Engine map ids are short-lived; refresh hourly

_locks = defaultdict(threading.Lock)
_memory = {}               # key -> (expires_at, value)
_contexts = {}
_context_lock = threading.Lock()


def context(key):
    """Earth Engine objects for an area, using the cached trained trees."""
    with _context_lock:
        if key not in _contexts:
            ctx = ma.AreaContext(key)
            ctx.use_trees(cached(f'{key}_trees', ctx.trained_trees))
            _contexts[key] = ctx
        return _contexts[key]


def cached(name, compute, ttl=None):
    """Disk cache (ttl=None, survives restarts) or memory cache with a TTL.

    A per-key lock stops two identical requests from computing twice.
    """
    with _locks[name]:
        if ttl is None:
            path = CACHE_DIR / f'{ma.METHOD_VERSION}_{name}.json'
            if path.exists():
                return json.loads(path.read_text(encoding='utf-8'))
            value = compute()
            tmp = path.with_suffix(f'.{os.getpid()}.tmp')   # atomic: never leave half a file
            tmp.write_text(json.dumps(value), encoding='utf-8')
            os.replace(tmp, path)
            return value
        hit = _memory.get(name)
        if hit and hit[0] > time.time():
            return hit[1]
        value = compute()
        _memory[name] = (time.time() + ttl, value)
        return value


def check_area(key):
    if key not in ma.STUDY_AREAS:
        raise HTTPException(404, f'Unknown study area {key!r}. Use one of {list(ma.STUDY_AREAS)}')


def check_period(start, end):
    if start not in ma.YEARS or end not in ma.YEARS or start >= end:
        raise HTTPException(400, f'start/end must be years {ma.START_YEAR}–{ma.END_YEAR} with start < end')


def run(name, compute, ttl=None):
    try:
        return cached(name, compute, ttl)
    except ee.EEException as e:
        raise HTTPException(502, f'Earth Engine error: {e}') from e


@app.get('/')
def root():
    return {'message': 'Mine vegetation change API is running', 'project': EE_PROJECT}


@app.get('/api/meta')
def meta():
    return {**ma.meta(), 'areas': [ma.area_summary(k) for k in ma.STUDY_AREAS]}


@app.get('/api/areas/{key}/geometry')
def geometry(key: str):
    check_area(key)
    return run(f'{key}_geometry', lambda: context(key).geometry())


@app.get('/api/areas/{key}/analysis')
def analysis(key: str, start: int = Query(2016), end: int = Query(2025)):
    check_area(key)
    check_period(start, end)
    return run(f'{key}_analysis_{start}_{end}', lambda: context(key).period_stats(start, end))


@app.get('/api/areas/{key}/accuracy')
def accuracy(key: str):
    check_area(key)
    return run(f'{key}_accuracy', lambda: context(key).accuracy())


@app.get('/api/areas/{key}/timeseries')
def timeseries(key: str):
    check_area(key)
    return run(f'{key}_timeseries', lambda: context(key).timeseries())


@app.get('/api/areas/{key}/tiles')
def tiles(key: str, start: int = Query(2016), end: int = Query(2025)):
    check_area(key)
    check_period(start, end)

    def compute():
        images = context(key).tile_images(start, end)

        def url(item):
            img, vis = item
            return img.getMapId(vis)['tile_fetcher'].url_format

        with ThreadPoolExecutor(max_workers=len(images)) as pool:
            urls = dict(zip(images, pool.map(url, images.values())))
        return {'start': start, 'end': end, 'layers': urls,
                'labels': {'start': ma.window_label(start), 'end': ma.window_label(end)}}

    return run(f'{key}_tiles_{start}_{end}', compute, ttl=TILE_TTL_S)


if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=8000)
