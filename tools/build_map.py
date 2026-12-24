"""Вырезает Украину из свежей сборки Protomaps (данные OpenStreetMap, ODbL) в map/.

Убирает поля, имена на других языках и мелкие объекты, которых на карте не видно, берёт самый
подробный масштаб, при котором карта не больше LIMIT, и режет её на части: GitHub не принимает файлы больше 100 МБ.
"""
import datetime, gzip, json, pathlib, subprocess, sys, urllib.error, urllib.request
from multiprocessing import Pool
from area import AREA
from mapbox_vector_tile.Mapbox import vector_tile_pb2 as vt
from pmtiles.reader import MmapSource, Reader, all_tiles
from pmtiles.tile import zxy_to_tileid
from pmtiles.writer import Writer
LIMIT, PART = 240_000_000, 90_000_000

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

KEEP_LAYERS = {'earth', 'landcover', 'landuse', 'water', 'roads', 'places', 'boundaries'}
KEEP_LANDUSE = {'forest', 'wood', 'residential', 'industrial', 'military', 'aerodrome', 'airfield', 'runway', 'taxiway', 'nature_reserve', 'national_park', 'park', 'beach', 'wetland', 'cemetery', 'railway'}
KEEP_KEYS = {'kind', 'kind_detail', 'name', 'name:uk', 'ref', 'shield_text', 'network', 'population_rank', 'min_zoom', 'sort_rank', 'sort_key', 'is_bridge', 'is_tunnel', 'is_link', 'disputed', 'capital', 'script', 'pgf:name', 'pgf:name:uk'}

def strip(job):
    tid, raw = job
    src, out = vt.tile(), vt.tile(); src.ParseFromString(gzip.decompress(raw))
    for l in src.layers:
        if l.name not in KEEP_LAYERS: continue
        n = out.layers.add(name=l.name, version=l.version, extent=l.extent); keys, vals = {}, {}
        names, values = list(l.keys), [v.SerializeToString() for v in l.values]
        for f in l.features:
            tags = [(names[f.tags[i]], values[f.tags[i + 1]]) for i in range(0, len(f.tags), 2)]
            kind = next((vt.tile.value.FromString(v).string_value for k, v in tags if k == 'kind'), '')
            if l.name == 'landuse' and kind not in KEEP_LANDUSE: continue
            g = n.features.add(type=f.type); g.geometry.extend(f.geometry)
            for k, v in tags:
                if k in KEEP_KEYS: g.tags.extend((keys.setdefault(k, len(keys)), vals.setdefault(v, len(vals))))
        if not n.features: del out.layers[-1]; continue
        n.keys.extend(keys)
        for v in vals: n.values.add().ParseFromString(v)
    return tid, gzip.compress(out.SerializeToString(), 9, mtime=0)

def shrink(p, q):
    with open(p, 'rb') as f, open(q, 'wb') as o:
        src = MmapSource(f); r = Reader(src); h = r.header(); w = Writer(o)
        with Pool() as pool:
            for tid, data in pool.imap(strip, ((zxy_to_tileid(*c), t) for c, t in all_tiles(src)), 32): w.write_tile(tid, data)
        w.finalize({k: h[k] for k in ('tile_type', 'tile_compression', 'min_zoom', 'max_zoom', 'min_lon_e7', 'min_lat_e7', 'max_lon_e7', 'max_lat_e7', 'center_zoom', 'center_lon_e7', 'center_lat_e7')}, r.metadata())
    print(p, round(p.stat().st_size / 1e6, 1), '->', round(q.stat().st_size / 1e6, 1), 'МБ', flush=True); return q

def main(tool, out):
    date, url = newest(); print('сборка', date, flush=True)
    region = pathlib.Path('/tmp/ua.geojson'); region.write_text(json.dumps({'type': 'Polygon', 'coordinates': [AREA + AREA[:1]]}))
    for z in (12, 11, 10):
        p, q = pathlib.Path(f'/tmp/ua-{z}.pmtiles'), pathlib.Path(f'/tmp/ua-{z}-small.pmtiles')
        subprocess.run([tool, 'extract', url, str(p), f'--region={region}', f'--maxzoom={z}'], check=True)
        best = shrink(p, q); p.unlink()
        if best.stat().st_size <= LIMIT: break
    data = best.read_bytes(); d = pathlib.Path(out); d.mkdir(exist_ok=True)
    for old in d.glob('ua-*'): old.unlink()
    parts = []
    for i in range(0, len(data), PART):
        n = f'ua-{date}-z{z}-{len(data)}-{len(parts) + 1}.bin'; (d / n).write_bytes(data[i:i + PART]); parts.append(n)
    (d / 'ua.json').write_text(json.dumps({'date': date, 'zoom': z, 'size': len(data), 'parts': parts}))
    print('готово: масштаб', z, round(len(data) / 1e6, 1), 'МБ, частей', len(parts))
if __name__ == '__main__': main(*sys.argv[1:3])
