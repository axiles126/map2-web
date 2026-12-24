const test = require('node:test'), assert = require('node:assert'), C = require('../core.js');
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const A = [50, 30], B = C.dest(A, 90, 4000);
test('MGRS как у эталонной библиотеки', () => {
  for (const [la, lo, m] of [[49.80743, 30.1042, '36UTA9165321243'], [50.45, 30.52, '36UUA2394091604'], [48.0159, 37.8028, '37UDP1072218760'], [46.4825, 30.7233, '36TUS2525050177'], [-33.8568, 151.2153, '56HLH3490052288'], [60.39, 5.32, '32VKN9723000510'], [78.22, 15.65, '33XWG1481383004'], [-0.001, -0.001, '30MZE3386799889'], [40.6892, -74.0445, '18TWL8073504695']]) {
    assert.ok(C.dist([la, lo], C.parseCoord(m, 'mgrs')) < 1.6, m);
    const own = C.formatCoord([la, lo], 'mgrs'), back = C.parseCoord(own, 'mgrs');
    assert.equal(own.replace(/ /g, '').slice(0, -10), m.slice(0, -10));
    assert.ok(C.dist([la, lo], back) < 1); assert.equal(C.formatCoord(back, 'mgrs'), own);
  }
  assert.deepEqual(C.parseCoord('36u та 9165321243', 'mgrs'), C.parseCoord('36U TA 91653 21243', 'mgrs'));
  for (const s of ['', '36UTA', '36UTA123', '61UTA9165321243', '36UAA9165321243']) assert.equal(C.parseCoord(s, 'mgrs'), null);
});
test('градусы, минуты, секунды и углы', () => {
  assert.equal(C.formatCoord([49.80743, 30.1042], 'dms'), `49°48'26.75"N 30°06'15.12"E`);
  const p = C.parseCoord('49 48 26.75 30 6 15,12', 'dms'); near(p[0], 49.80743, 1e-5); near(p[1], 30.1042, 1e-5);
  assert.equal(C.parseCoord('49,5 30,1', 'deg'), null);
  assert.equal(C.formatAngle(216, 'mil60'), '36-00'); assert.equal(C.formatAngle(359.99, 'mil60'), '00-00');
  near(C.parseAngle('36-00', 'mil60'), 216, 1e-9); near(C.parseAngle('3840', 'mil64'), 216, 1e-9); assert.equal(C.parseAngle('400', 'deg'), null);
});
test('путь огибает зоны', () => {
  assert.deepEqual(C.findPath(A, B, [], 15, 5, 45), [A, B]);
  const z = [1000, 1500, 2600].map(d => { const p = C.dest(A, 90, d); return { lat: p[0], lon: p[1], r: 300 }; });
  const path = C.findPath(A, B, z, 15, 0, 0);
  C.samplePath(path, 5).points.forEach(p => z.forEach(q => assert.ok(C.dist(p, [q.lat, q.lon]) >= 298)));
  assert.ok(C.pathLength(path) < 4400);
  const ring = [...Array(12)].map((_, i) => { const p = C.dest(A, i * 30, 1000); return { lat: p[0], lon: p[1], r: 400 }; });
  assert.equal(C.findPath(A, B, ring, 15, 0, 0), null);
  assert.equal(C.findPath(A, B, [], 10, 12, 90), null); assert.ok(C.findPath(A, B, [], 10, 12, 270));
  const wps = C.buildAB(path, C.findPath(B, A, z, 15, 0, 0), 60, 2, { takeoff: true, rtl: true });
  assert.equal(wps.at(-1).cmd, 20);
  C.samplePath(wps.filter(C.hasPos).map(w => [w.lat, w.lon]).concat([A]), 10).points.forEach(p => z.forEach(q => assert.ok(C.dist(p, [q.lat, q.lon]) >= 298)));
});
test('высота над холмом не ниже заданной', () => {
  const { points, corners } = C.samplePath([A, B], 50), g = points.map(p => 100 + Math.max(0, 150 - Math.abs(C.dist(A, p) - 2000) * 0.3));
  const r = C.withAltitudes(points, corners, g, 100, 60, 20), ds = r.map(w => C.dist(A, [w.lat, w.lon]));
  assert.ok(r.length <= 12);
  points.forEach((p, i) => { const d = C.dist(A, p); let k = 0; while (k < r.length - 2 && d > ds[k + 1]) k++; assert.ok(100 + r[k].alt + (r[k + 1].alt - r[k].alt) * (d - ds[k]) / (ds[k + 1] - ds[k]) - g[i] >= 59.5); });
});
test('файл .waypoints туда и обратно', () => {
  const home = { lat: 49.8, lon: 30.1, alt: 180 }, w = [C.wp(22, { lat: 49.8, lon: 30.1, alt: 20 }), C.wp(16, { lat: 49.81, lon: 30.11, alt: 60.5 }), C.wp(177, { p: [2, 3, 0, 0] }), C.wp(20)];
  const r = C.parseFile(C.buildFile(home, w), { lat: 0, lon: 0, alt: 0 });
  assert.deepEqual(r.home, home); assert.deepEqual(r.wps.map(x => [x.cmd, x.frame, x.lat, x.lon, x.alt, x.p]), w.map(x => [x.cmd, x.frame, x.lat, x.lon, x.alt, x.p]));
  assert.ok(C.parseFile('hello', home).error);
  const s = C.parseFile('QGC WPL 110\r\n0\t1\t0\t16\t0\t0\t0\t0\t0\t0\t0\t1\r\n1\t0\t6\t16\t0\t0\t0\t0\t49.5\t30.5\t50\t1\r\n2\tbad\r\n4\t0\t3\t177\t1\t2\t0\t0\t0\t0\t0\t1', home);
  assert.equal(s.home.lat, 49.5); assert.equal(s.wps[0].frame, 3); assert.equal(s.skipped, 1); assert.equal(s.wps[1].p[0], 1);
});
test('DO_JUMP следует за точкой', () => {
  const w = [C.wp(16), C.wp(16), C.wp(16), C.wp(177, { p: [3, 1, 0, 0] })];
  assert.equal(C.remapJumps(w, w.slice(1)).at(-1).p[0], 2); assert.equal(C.remapJumps(w, [w[0], w[1], w[3]]).at(-1).p[0], 3 );
});
test('рельеф и время', () => {
  assert.deepEqual(C.demTile(50.45, 30.52), [2395, 1381]); assert.equal(C.demDecode(128, 180, 128), 180.5);
  const n = C.demTilesAround([50, 30], 30).length; assert.ok(n >= 80 && n <= 144);
  const s = C.stats({ lat: 50, lon: 30, alt: 100 }, [C.wp(16, { lat: B[0], lon: B[1], alt: 0 }), C.wp(20)], { loaded: true, wind: 5, dir: 270, temp: 15, hum: 50 }, { speed: 15, range: 12, payload: 0 });
  near(s.total, 8000, 1); near(s.time, 4000 / 20 + 4000 / 10, 1);
});
test('действия привязаны к своей точке', () => {
  const at = o => C.wp(16, { lat: 50, lon: 30, ...o }), w = [C.wp(178), C.wp(22, { lat: 50, lon: 30 }), at(), C.wp(183), C.wp(201, { lat: 50, lon: 31 }), at(), C.wp(20), C.wp(181)];
  assert.deepEqual([...C.actionsAt(w)].map(([k, v]) => [k, v.length]), [[-1, 2], [1, 0], [2, 2], [5, 0]]);
});
test('график высот', () => {
  const home = { lat: A[0], lon: A[1], alt: 100 }, at = (cmd, p, alt, frame = 3) => C.wp(cmd, { lat: p[0], lon: p[1], alt, frame }), M = C.dest(A, 90, 2000);
  const wps = [at(22, A, 50), at(16, M, 80), C.wp(183), at(16, B, 60), C.wp(20), at(16, M, 5)], path = C.profilePath(home, wps);
  assert.deepEqual(path.nodes.map(n => n.label), ['H', '1', '2', '4', '5']);
  const hill = path.points.map(p => 100 + Math.max(0, 70 - Math.abs(C.dist(A, p) - 3000) * 0.1)), r = C.profile(home, wps, path, hill);
  near(r.total, 8000, 2); near(C.flightAt(r.flight, 2000), 180, 1); near(C.flightAt(r.flight, 3000), 170, 1); near(r.min.clear, -10, 1.5); near(r.min.d % 2000, 1000, 40);
  const t = C.profile(home, [at(22, A, 50, 10), at(16, B, 50, 10)], C.profilePath(home, [at(22, A, 50, 10), at(16, B, 50, 10)]), hill.slice(0, C.profilePath(home, [at(22, A, 50, 10), at(16, B, 50, 10)]).points.length).map(() => 120));
  near(t.min.clear, 50, .01);
  const flat = C.profilePath(home, [at(16, M, 60), at(21, B, 0)]), f = C.profile(home, [at(16, M, 60), at(21, B, 0)], flat, flat.points.map(() => 100));
  near(f.min.clear, 60, .01); assert.equal(f.flight.at(-1).alt, 100);
  assert.deepEqual(C.ticks(0, 8, 4), [0, 2, 4, 6, 8]);
});
test('змейка покрывает площадь и обходит зоны', () => {
  const o = [50, 30], q = (n, e) => C.dest(C.dest(o, 0, n), 90, e), sq = [q(0, 0), q(0, 1000), q(600, 1000), q(600, 0)];
  near(C.areaOf(sq), 600000, 2000); near(C.longestSide(sq), 90, .1);
  const p = C.snake(sq, 100, 90, [], o); assert.equal(p.length, 12); near(C.dist(o, p[0]), 50, 2);
  for (let i = 0; i < 12; i += 2) near(C.dist(p[i], p[i + 1]), 1000, 3);
  for (let i = 1; i < 11; i += 2) near(C.dist(p[i], p[i + 1]), 100, 2);
  near(C.dist(C.snake(sq, 100, 90, [], q(700, 1000))[0], q(600, 1000)), 50, 3);
  const mid = q(300, 500), z = [{ lat: mid[0], lon: mid[1], r: 120 }], w = C.snake(sq, 50, 90, z, o);
  for (let i = 0; i < w.length; i += 2) C.samplePath([w[i], w[i + 1]], 5).points.forEach(x => assert.ok(C.dist(x, mid) >= 120));
  for (let i = 0; i + 1 < w.length; i++) assert.ok(C.findPath(w[i], w[i + 1], z, 15, 0, 0));
  assert.equal(C.snake(sq, 100, 0, [], o).length, 20); assert.equal(C.snake(sq, 1, 90, [], o), null);
});
