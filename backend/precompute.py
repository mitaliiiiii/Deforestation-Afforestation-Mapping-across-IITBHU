"""Fill the disk cache for every study area and period, so the web app opens fast.

Run once (takes roughly 15–25 minutes):  .venv\\Scripts\\python precompute.py
Re-run after changing METHOD_VERSION in mine_analysis.py.
"""
import time

import main
import mine_analysis as ma

for key in ma.STUDY_AREAS:
    jobs = [('geometry', lambda: main.geometry(key)),
            ('accuracy', lambda: main.accuracy(key))]
    jobs += [(f'analysis {s}-{e}', (lambda s=s, e=e: main.analysis(key, s, e))) for s, e in ma.PERIODS]
    jobs.append(('timeseries', lambda: main.timeseries(key)))
    for name, job in jobs:
        t = time.time()
        job()
        print(f'{key:15s} {name:22s} {time.time() - t:6.1f} s', flush=True)
print('cache ready')
