"""Вырезает Украину из свежей сборки Protomaps (данные OpenStreetMap, ODbL) в map/.

Берёт самый подробный масштаб, при котором карта не больше LIMIT, и режет её на части:
GitHub не принимает файлы больше 100 МБ.
"""
import datetime, json, pathlib, subprocess, sys, urllib.error, urllib.request
from area import AREA
LIMIT, PART = 190_000_000, 90_000_000

def newest():
    for back in range(0, 12):
        d = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=back)).strftime('%Y%m%d')
        url = f'https://build.protomaps.com/{d}.pmtiles'
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'Range': 'bytes=0-6', 'User-Agent': 'map2-web-map-builder'}), timeout=30) as r:
                if r.status == 206 and r.read(7) == b'PMTiles': return d, url
        except urllib.error.HTTPError as e:
            if e.code not in (403, 404): raise
    raise SystemExit('свежая сборка Protomaps не найдена')

def main(tool, out):
    date, url = newest(); print('сборка', date, flush=True)
    region = pathlib.Path('/tmp/ua.geojson'); region.write_text(json.dumps({'type': 'Polygon', 'coordinates': [AREA + AREA[:1]]}))
    def extract(z):
        p = pathlib.Path(f'/tmp/ua-{z}.pmtiles')
        subprocess.run([tool, 'extract', url, str(p), f'--region={region}', f'--maxzoom={z}'], check=True)
        print('масштаб', z, round(p.stat().st_size / 1e6, 1), 'МБ', flush=True); return p
    z = 12; best = extract(z)
    while best.stat().st_size > LIMIT and z > 9: z -= 1; best = extract(z)
    while z >= 12 and z < 15 and best.stat().st_size * 1.7 < LIMIT:
        p = extract(z + 1)
        if p.stat().st_size > LIMIT: break
        z, best = z + 1, p
    data = best.read_bytes(); d = pathlib.Path(out); d.mkdir(exist_ok=True)
    for old in d.glob('ua-*'): old.unlink()
    parts = []
    for i in range(0, len(data), PART):
        n = f'ua-{date}-{len(parts) + 1}.bin'; (d / n).write_bytes(data[i:i + PART]); parts.append(n)
    (d / 'ua.json').write_text(json.dumps({'date': date, 'zoom': z, 'size': len(data), 'parts': parts}))
    print('готово: масштаб', z, round(len(data) / 1e6, 1), 'МБ, частей', len(parts))
if __name__ == '__main__': main(*sys.argv[1:3])
