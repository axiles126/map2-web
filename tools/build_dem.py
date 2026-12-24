"""Собирает высоты Украины в один файл dem/ua.bin для работы без сети.

Источник: Terrain Tiles (Terrarium, z11, пиксель около 50 м). Клетка файла — 4×4 пикселя, около 200 м.
Для каждой клетки хранится самая высокая и самая низкая точка: маршрут считается по верхней,
высота Home — по нижней, поэтому ошибка всегда в сторону запаса.

Формат: 'M2D1', uint32 длина JSON-указателя, JSON {"zoom":9,"size":256,"blocks":{"x/y":[смещение,длина]}}, сжатые блоки.
Блок (deflate): младшие байты разностей верхней высоты, старшие байты, затем (верх−низ)/2 с округлением вверх.
"""
import io, json, math, pathlib, struct, sys, time, urllib.error, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/11/{}/{}.png'
# Грубый контур с запасом 20–30 км (долгота, широта), вся Украина с Крымом
AREA = [(21.8, 47.9), (21.8, 48.9), (22.2, 49.5), (23.1, 50.6), (23.2, 52.0), (25, 52.3), (27, 52.2), (30.2, 51.9), (31.5, 52.5), (33.9, 52.8),
        (34.8, 52.2), (35.9, 51.4), (36.6, 51), (38.4, 50.4), (40.6, 50), (40.7, 49), (40.3, 47.6), (38.6, 46.7), (37, 46.4), (37.1, 44.8),
        (35, 44.4), (33.4, 44), (32, 45.1), (31, 45.8), (30.3, 45), (28, 44.9), (27.6, 46), (26.4, 47.9), (24.8, 47.4), (23, 47.6)]
Z9 = 512

def lonlat(x, y):
    return x / Z9 * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / Z9))))
def tile(lon, lat):
    r = math.radians(lat)
    return (lon + 180) / 360 * Z9, (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * Z9
def inside(lon, lat):
    c = False
    for (x1, y1), (x2, y2) in zip(AREA, AREA[1:] + AREA[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1: c = not c
    return c
def blocks():
    xs, ys = zip(*(tile(*p) for p in AREA))
    return [(x, y) for y in range(int(min(ys)), int(max(ys)) + 1) for x in range(int(min(xs)), int(max(xs)) + 1)
            if any(inside(*lonlat(x + i / 8, y + j / 8)) for i in range(9) for j in range(9))]
def fetch(t):
    for n in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL.format(*t), headers={'User-Agent': 'map2-web-dem-builder'}), timeout=40) as r: return r.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if n == 5: raise RuntimeError(f'{t}: {e}')
            time.sleep(2 ** n)
def heights(data):
    a = np.asarray(Image.open(io.BytesIO(data)).convert('RGB')).astype(np.float64)
    assert a.shape == (256, 256, 3), a.shape
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
def encode(h):
    c = h.reshape(256, 4, 256, 4)
    top = np.clip(np.ceil(c.max((1, 3))), -100, 9000).astype(np.int32)
    low = np.floor(np.clip(c.min((1, 3)), -100, 9000)).astype(np.int32)
    span = np.minimum((top - low + 1) // 2, 255).astype(np.uint8)
    d = (np.diff(top.ravel(), prepend=0) & 0xFFFF).astype(np.uint16)
    return zlib.compress((d & 255).astype(np.uint8).tobytes() + (d >> 8).astype(np.uint8).tobytes() + span.tobytes(), 9)

def main(out):
    todo, body, index = blocks(), [], {}
    print('блоков', len(todo), 'плиток', len(todo) * 16, flush=True)
    with ThreadPoolExecutor(16) as pool:
        for n, (x, y) in enumerate(todo):
            parts = list(pool.map(fetch, [(x * 4 + i, y * 4 + j) for j in range(4) for i in range(4)]))
            h = np.block([[heights(parts[j * 4 + i]) for i in range(4)] for j in range(4)])
            b = encode(h)
            index[f'{x}/{y}'] = [sum(map(len, body[-1:])) + (index[last][0] if n else 0), len(b)]
            last = f'{x}/{y}'
            body.append(b)
            if n % 20 == 0: print(n, last, int(h.min()), int(h.max()), flush=True)
    head = json.dumps({'zoom': 9, 'size': 256, 'blocks': index}, separators=(',', ':')).encode()
    p = pathlib.Path(out); p.parent.mkdir(exist_ok=True)
    p.write_bytes(b'M2D1' + struct.pack('<I', len(head)) + head + b''.join(body))
    print('готово', p, round(p.stat().st_size / 1e6, 1), 'МБ')
if __name__ == '__main__': main(sys.argv[1] if len(sys.argv) > 1 else 'dem/ua.bin')
