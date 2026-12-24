# Проверка интерфейса в Chromium. Внешние серверы подменены.
import io, json, re, sys, http.server, threading, functools
from PIL import Image
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots'
import os; os.makedirs(OUT, exist_ok=True)
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
import shutil, tempfile
SITE = tempfile.mkdtemp() + '/site'; shutil.copytree('.', SITE, ignore=shutil.ignore_patterns('.git'))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
def png(c):
    b = io.BytesIO(); Image.new('RGB', (256, 256), c).save(b, 'PNG'); return b.getvalue()
errors, hosts = [], set()
def route(r):
    u = r.request.url; hosts.add(u.split('/')[2]); cors = {'access-control-allow-origin': '*'}
    if 'elevation-tiles-prod' in u: r.fulfill(body=png((128, 180, 0)), content_type='image/png', headers=cors)
    elif 'open-meteo' in u: r.fulfill(json={'current': {'temperature_2m': 5, 'relative_humidity_2m': 60, 'wind_speed_10m': 6, 'wind_direction_10m': 270}}, headers=cors)
    else: r.fulfill(body=png((70, 85, 100)), content_type='image/png', headers=cors)
# Искусственный рельеф в формате dem/ua.bin
sys.path.insert(0, 'tools')
import numpy as np, build_dem
ground = lambda px, py: 300 + 200 * np.sin(px / 300) + 150 * np.cos(py / 170)
def fake(t):
    x, y = np.meshgrid(np.arange(256) + t[0] * 256, np.arange(256) + t[1] * 256); v = np.round((ground(x, y) + 32768) * 256).astype(np.int64)
    return (lambda b: (Image.fromarray(np.stack([v >> 16, (v >> 8) & 255, v & 255], -1).astype(np.uint8)).save(b, 'PNG'), b.getvalue())[1])(io.BytesIO())
build_dem.fetch = fake; kx, ky = map(int, build_dem.tile(30.52, 50.45)); build_dem.blocks = lambda: [(kx + i, ky + j) for j in (-1, 0, 1) for i in (-1, 0, 1)]
import tempfile, pathlib, gzip, math
# Искусственная векторная карта в формате map/ua.json
import mapbox_vector_tile as mvt
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, TileType, Compression
def vector(la, lo, zoom=12):
    f = io.BytesIO(); w = Writer(f); tiles = []
    for z in range(5, zoom + 1):
        r = math.radians(la); x = int((lo + 180) / 360 * 2 ** z); y = int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z)
        tiles += [(z, x + i, y + j) for i in range(-2, 3) for j in range(-2, 3)]
    for z, x, y in sorted(tiles, key=lambda t: zxy_to_tileid(*t)):
        sq = lambda a, b, c, d: f'POLYGON(({a} {b},{c} {b},{c} {d},{a} {d},{a} {b}))'
        w.write_tile(zxy_to_tileid(z, x, y), gzip.compress(mvt.encode([
            {'name': 'earth', 'features': [{'geometry': sq(0, 0, 4096, 4096), 'properties': {'kind': 'earth'}}]},
            {'name': 'water', 'features': [{'geometry': sq(300, 300, 1500, 1200), 'properties': {'kind': 'water'}}]},
            {'name': 'roads', 'features': [{'geometry': 'LINESTRING(0 2000,4096 2600)', 'properties': {'kind': 'major_road', 'kind_detail': 'primary'}}]},
            {'name': 'places', 'features': [{'geometry': 'POINT(2500 3000)', 'properties': {'kind': 'locality', 'name': 'Місто', 'name:uk': 'Місто', 'population_rank': 12, 'min_zoom': 4}}]}])))
    w.finalize({'tile_type': TileType.MVT, 'tile_compression': Compression.GZIP, 'min_zoom': 5, 'max_zoom': zoom, 'min_lon_e7': 220000000, 'min_lat_e7': 440000000, 'max_lon_e7': 410000000, 'max_lat_e7': 530000000, 'center_zoom': 8, 'center_lon_e7': 305000000, 'center_lat_e7': 504000000}, {'vector_layers': []})
    return f.getvalue()
VMAP = vector(50.45, 30.52); HALF = len(VMAP) // 2
def files(r):
    n = r.request.url.split('/')[-1].split('?')[0]
    r.fulfill(json={'date': 'x', 'zoom': 12, 'size': len(VMAP), 'parts': ['ua-x-1.bin', 'ua-x-2.bin']}) if n == 'ua.json' else r.fulfill(body=PACK if n == 'ua.bin' else VMAP[:HALF] if n == 'ua-x-1.bin' else VMAP[HALF:])
packfile = os.path.join(tempfile.mkdtemp(), 'ua.bin'); build_dem.main(packfile); PACK = pathlib.Path(packfile).read_bytes()
def exact(la, lo):
    x, y = build_dem.tile(lo, la); return float(ground(int(x * 1024), int(y * 1024)))
with sync_playwright() as p:
    b = p.chromium.launch()
    cx = b.new_context(viewport={'width': 411, 'height': 860}, has_touch=True, is_mobile=True, device_scale_factor=1.5, geolocation={'latitude': 50.46, 'longitude': 30.53, 'accuracy': 9}, permissions=['geolocation'], service_workers='block', accept_downloads=True)
    pg = cx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: m.type == 'error' and '404' not in m.text and errors.append(m.text))
    pg.route(lambda u: '127.0.0.1' not in u, route); pg.route('**/dem/ua*', lambda r: r.fulfill(status=404)); pg.route('**/map/ua*', lambda r: r.fulfill(status=404))
    url = f'http://127.0.0.1:{srv.server_port}/'; pg.goto(url); pg.wait_for_timeout(500)
    shot = lambda n: (pg.wait_for_timeout(300), pg.screenshot(path=f'{OUT}/{n}.png'))
    state = lambda: json.loads(pg.evaluate("localStorage.getItem('map2-web')"))
    act = lambda: next(m for m in state()['missions'] if m['id'] == state()['active'])
    B = lambda t: pg.get_by_role('button', name=t, exact=True)
    assert 'null' not in pg.locator('body').inner_text()
    B('ТОЧКА').click()
    for x, y in [(120, 300), (300, 260), (330, 560)]: pg.touchscreen.tap(x, y); pg.wait_for_timeout(120)
    assert len(act()['wps']) == 3, act()
    B('МЕТКА').click(); pg.touchscreen.tap(80, 600); pg.touchscreen.tap(140, 520); B('МЕТКА').click()
    assert len(state()['markers']) == 2
    shot('1-map')
    # радиус у второй метки
    pg.touchscreen.tap(140, 520); pg.wait_for_selector('dialog'); pg.get_by_label('Радиус облёта, м').fill('120'); shot('2-marker')
    pg.locator('dialog').get_by_role('button', name='MGRS').click(); print('MGRS', pg.locator('dialog').get_by_label('Где').input_value())
    B('Сохранить').click(); assert state()['markers'][1]['r'] == 120
    pg.touchscreen.tap(80, 600); pg.wait_for_selector('dialog'); B('Маршрут сюда').click(); shot('3-route')
    B('Построить').click(); pg.wait_for_selector('text=Обойдено меток'); shot('4-report'); B('Показать на карте').click(); shot('5-built')
    m = act(); assert m['name'].startswith('К метке') and m['wps'][0]['cmd'] == 22 and m['wps'][-1]['cmd'] == 20 and abs(m['home']['alt'] - 180) < .1, m
    # по меткам: от второй к первой
    B('Меню').click(); shot('6-menu'); n = len(state()['missions']); keep = state()['active']; B('Маршрут по меткам').click(); names = [k['name'] for k in state()['markers']]
    pg.get_by_label('Откуда').select_option(label=names[1]); pg.locator('.picks button').first.click(); shot('22-chain'); B('Построить').click(); pg.wait_for_selector('text=Путь'); B('Показать на карте').click()
    a = act(); assert a['name'] == f'{names[1]} → {names[0]}' and abs(a['home']['lat'] - state()['markers'][1]['lat']) < 1e-9 and a['wps'][-1]['cmd'] == 20, a
    # циркуль: два нажатия, потом растянуть за край и ввести число
    B('Циркуль').click(); pg.touchscreen.tap(150, 330); pg.wait_for_timeout(150); pg.touchscreen.tap(230, 330); pg.wait_for_timeout(200); q = state()['circles']; assert len(q) == 1 and abs(q[0]['az'] - 90) < 1, q
    pg.mouse.move(230, 330); pg.mouse.down(); pg.mouse.move(270, 330, steps=5); pg.mouse.up(); pg.wait_for_timeout(200); z = state()['circles'][0]; assert abs(z['r'] / q[0]['r'] - 1.5) < .08, (q, z); shot('27-circle')
    B('Циркуль').click(); B('Ввести числом').click(); pg.get_by_label('Радиус, м').fill('300'); shot('28-circle'); B('Сохранить').click(); assert state()['circles'][1]['r'] == 300; shot('29-circles')
    B('Меню').click(); B('МЕТКИ').click(); shot('30-list'); B('Удалить все круги').click(); B('Удалить').click(); assert state()['circles'] == []; B('МИССИЯ').click()
    # линейка: три точки, вторая ровно на Home, сумма в полоске
    B('Закрыть').click(); B('Линейка').click(); pg.touchscreen.tap(90, 250); pg.wait_for_timeout(120); pg.locator('.pin', has_text='H').tap(); pg.wait_for_timeout(120); pg.touchscreen.tap(200, 560); pg.wait_for_timeout(200)
    rl = pg.evaluate('ruler'); assert len(rl) == 3 and abs(rl[1][0] - act()['home']['lat']) < 1e-9; one = pg.locator('#total').inner_text(); shot('31-ruler')
    pg.mouse.move(200, 560); pg.mouse.down(); pg.mouse.move(120, 600, steps=5); pg.mouse.up(); pg.wait_for_timeout(150); assert pg.locator('#total').inner_text() != one
    B('↶ Точка').click(); assert pg.evaluate('ruler.length') == 2; B('Закрыть').click(); assert not pg.locator('#drawbar').is_visible(); B('Меню').click()
    # змейка
    B('Змейка').click(); [(pg.touchscreen.tap(x, y), pg.wait_for_timeout(120)) for x, y in [(100, 250), (320, 230), (300, 480), (90, 520)]]; shot('23-area'); B('Готово (4)').click(); shot('24-snake'); B('Построить').click(); pg.wait_for_selector('text=Путь 1', timeout=9000) if False else pg.wait_for_selector('text=Показать на карте'); shot('25-snake'); B('Показать на карте').click(); shot('26-snake')
    assert act()['name'] == 'Змейка 1' and len(act()['wps']) > 10 and not pg.locator('#drawbar').is_visible() and len(state()['missions']) == n + 2
    pg.evaluate("id => { S.active = id; commit(); fit(); }", keep); B('Меню').click()
    with pg.expect_download() as d: B('Сохранить файл').click()
    path = d.value.path(); txt = open(path).read(); assert txt.startswith('QGC WPL 110'); print(d.value.suggested_filename); print(txt[:260])
    n = len(state()['missions']); pg.locator('input[type=file]').set_input_files({'name': 'полёт.waypoints', 'mimeType': 'text/plain', 'buffer': txt.encode()}); pg.wait_for_timeout(300)
    assert len(state()['missions']) == n + 1 and act()['name'] == 'полёт' and len(act()['wps']) == len(m['wps'])
    B('График высот').click(); pg.wait_for_selector('.chart svg'); bb = pg.locator('.chart svg').bounding_box(); pg.touchscreen.tap(bb['x'] + bb['width'] * .4, bb['y'] + 90); assert 'над землёй' in pg.locator('.read').inner_text(); shot('21-chart'); B('Закрыть').last.click()
    B('Маршрут A → B').click(); pg.get_by_label('Точка A: взять из меток').select_option(label=names[1]); assert pg.get_by_label('Точка A', exact=True).input_value().startswith('36U'); pg.get_by_label('Точка A: взять из меток').select_option('home'); shot('7-ab'); pg.get_by_label('Точка B', exact=True).fill('ерунда'); B('Создать').click(); assert pg.locator('dialog').count() == 1
    pg.get_by_label('Точка B', exact=True).fill('36U UA 25000 92000'); B('Создать').click(); pg.wait_for_timeout(300); assert pg.locator('dialog').count() == 0; assert act()['wps'][0]['cmd'] == 22
    B('МЕТКИ').click(); shot('8-markers'); B('ПОГОДА').click(); shot('9-weather')
    B('КОМПАС').click(); B('Тысячные 60-00').click(); pg.get_by_placeholder('Например 36-00').fill('15-00'); B('Задать').click(); assert abs(state()['az'] - 90) < 1e-6; shot('10-compass')
    B('МИССИЯ').click(); shot('10b'); print(errors, pg.locator('.item').count()); pg.locator('.item small').nth(2).click(timeout=4000); shot('11-wp'); pg.locator('dialog select').select_option('19'); pg.get_by_label('Время, с').fill('30'); B('Сохранить').click(); assert act()['wps'][1]['cmd'] == 19 and act()['wps'][1]['p'][0] == 30
    # действие добавляется к точке, а не заменяет её
    n = len(act()['wps']); pg.locator('.item small').nth(2).click(); pg.locator('dialog select').select_option('183'); pg.wait_for_selector('text=Действие в точке 2'); shot('17-action'); pg.get_by_label('PWM').fill('1900'); B('Сохранить').click()
    pg.wait_for_selector('text=ДЕЙСТВИЯ В ТОЧКЕ (1)'); B('+ Пауза').click(); pg.wait_for_selector('text=Действие в точке 2'); assert pg.locator('dialog select').input_value() == '93'; B('Отмена').click(); pg.wait_for_selector('text=ДЕЙСТВИЯ В ТОЧКЕ (1)'); B('+ Другое действие').click(); B('Сохранить').click(); pg.wait_for_selector('text=ДЕЙСТВИЯ В ТОЧКЕ (2)'); shot('18-point'); B('Отмена').click()
    w = act()['wps']; assert len(w) == n + 2 and [x['cmd'] for x in w[1:4]] == [19, 183, 206] and w[2]['p'][1] == 1900, w
    assert pg.locator('.pin b').all_inner_texts() == ['2']; shot('19-list')
    B('Закрыть').click(); shot('20-badge'); B('Моя позиция').click(); pg.wait_for_selector('text=Точность'); shot('12-pos'); B('Перенести Home сюда').click(); pg.wait_for_timeout(300); assert abs(act()['home']['lat'] - 50.46) < 1e-9
    pg.reload(); pg.wait_for_timeout(400); assert act()['wps'][1]['cmd'] == 19
    pg.set_viewport_size({'width': 860, 'height': 400}); pg.wait_for_timeout(300); B('Меню').click(); shot('13-land')
    # новая версия ставится сама, но не посреди открытого окна; подмена запросов мешает браузеру перечитать sw.js, поэтому без неё
    cx3 = b.new_context(); p3 = cx3.new_page(); p3.goto(url); p3.wait_for_timeout(1200); p3.reload(); p3.wait_for_function('navigator.serviceWorker.controller'); p3.wait_for_timeout(800)
    p3.evaluate('window.old = 1; map.setView([50.5, 30.6], 13); homeDialog()')
    def rewrite(name, f):
        t = open(f'{SITE}/{name}').read()
        with open(f'{SITE}/{name}', 'w') as o: o.write(f(t))
    rewrite('sw.js', lambda t: re.sub(r'map2-app-\d+', 'map2-app-999', t)); rewrite('app.js', lambda t: t + '\nwindow.fresh = 1;')
    p3.evaluate('navigator.serviceWorker.getRegistration().then(r => r.update()).then(() => 1)'); p3.wait_for_timeout(4500); assert p3.evaluate('window.old') == 1
    p3.evaluate("document.querySelector('dialog').close()"); p3.wait_for_function('window.fresh && !window.old', timeout=9000); assert abs(p3.evaluate('map.getCenter().lat') - 50.5) < .01; print('update ok'); cx3.close()
    # без сети
    cx2 = b.new_context(); p2 = cx2.new_page(); p2.on('pageerror', lambda e: errors.append(str(e))); cx2.route(lambda u: '127.0.0.1' not in u, lambda r: r.abort()); cx2.route('**/dem/ua*', files); cx2.route('**/map/ua*', files); p2.on('console', lambda m: m.type == 'error' and 'ERR_' not in m.text and errors.append(m.text)); p2.set_viewport_size({'width': 411, 'height': 860}); p2.goto(url); p2.evaluate('navigator.serviceWorker.ready.then(()=>1)'); p2.wait_for_timeout(800)
    srv.shutdown(); srv.server_close(); p2.wait_for_function("packText.includes('на устройстве') && mapText.includes('на устройстве')"); p2.wait_for_timeout(500)
    cx2.unroute_all(); cx2.set_offline(True); p2.goto(url); p2.wait_for_selector('#top button'); p2.wait_for_function('pack && offlineMap'); assert p2.evaluate('shownLayer') == 'ua'; p2.wait_for_timeout(1500); p2.screenshot(path=f'{OUT}/16-offline.png')
    for la, lo in [(50.45, 30.52), (50.6, 30.2), (50.3, 30.9)]:
        top, low = p2.evaluate('async p => { const g = await elevations([p]); return [g[0], g.low[0]]; }', [la, lo]); assert low - 1 <= exact(la, lo) <= top + 1 and top - low < 30, (top, low, exact(la, lo))
    assert p2.evaluate('elevations([[10, 10]])') is None
    p2.click('#top button'); p2.wait_for_selector('text=Установить приложение'); p2.screenshot(path=f'{OUT}/14-install.png'); p2.locator('#panel .tabs').get_by_role('button', name='ОФЛАЙН').click(); p2.screenshot(path=f'{OUT}/15-pack.png'); print('offline ok', top, low)
    b.close()
print('hosts', hosts); print('errors', errors); assert not errors
