// Расчёты без браузера: координаты, геометрия, маршруты, файлы. Проверяются тестами в Node.
(function (root) {
'use strict';
const R = 6371000, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const CMDS = {
  16: ['WAYPOINT', '#0284c7', 1, 'Полёт в заданную точку', ['Задержка, с', 'Радиус принятия, м', 'Проход', 'Курс, °'], [0, 0, 0, 0]],
  22: ['TAKEOFF', '#16a34a', 1, 'Взлёт на заданную высоту', ['Мин. тангаж, °', '', '', 'Курс, °'], [0, 0, 0, 0]],
  21: ['LAND', '#ef4444', 1, 'Посадка в точке', ['Высота отмены, м', 'Точность 0–2', '', 'Курс, °'], [0, 0, 0, 0]],
  20: ['RTL', '#f59e0b', 0, 'Возврат к Home и посадка', ['', '', '', ''], [0, 0, 0, 0]],
  17: ['LOITER_UNLIM', '#a78bfa', 1, 'Бесконечный круг над точкой', ['', '', 'Радиус, м', 'Курс, °'], [0, 0, 0, 0]],
  18: ['LOITER_TURNS', '#a78bfa', 1, 'Сделать N кругов', ['Кругов', '', 'Радиус, м', ''], [1, 0, 0, 0]],
  19: ['LOITER_TIME', '#a78bfa', 1, 'Круг над точкой заданное время', ['Время, с', '', 'Радиус, м', 'Курс, °'], [10, 0, 0, 0]],
  31: ['LOITER_TO_ALT', '#a78bfa', 1, 'Кружить до набора высоты', ['Выход по курсу 0/1', 'Радиус, м', '', 'Точка выхода 0/1'], [0, 0, 0, 0]],
  82: ['SPLINE_WAYPOINT', '#06b6d4', 1, 'Плавный пролёт', ['Задержка, с', '', '', ''], [0, 0, 0, 0]],
  84: ['VTOL_TAKEOFF', '#16a34a', 1, 'Вертикальный взлёт (VTOL)', ['', '', '', 'Курс, °'], [0, 0, 0, 0]],
  85: ['VTOL_LAND', '#ef4444', 1, 'Вертикальная посадка (VTOL)', ['', '', '', 'Курс, °'], [0, 0, 0, 0]],
  83: ['ALTITUDE_WAIT', '#14b8a6', 0, 'Ждать высоту или скорость снижения', ['Высота, м', 'Снижение, м/с', 'Рули каждые, с', ''], [50, 3, 0, 0]],
  93: ['DELAY', '#64748b', 0, 'Пауза', ['Задержка, с', 'Час (−1 выкл)', 'Мин (−1 выкл)', 'Сек (−1 выкл)'], [5, -1, -1, -1]],
  178: ['DO_CHANGE_SPEED', '#ec4899', 0, 'Изменить скорость', ['Тип 0 возд, 1 земля', 'Скорость, м/с', 'Газ, % (−1 нет)', ''], [1, 15, -1, 0]],
  201: ['DO_SET_ROI', '#fb923c', 1, 'Направить нос или камеру на точку', ['Режим (3 точка)', 'WP индекс', 'ROI индекс', ''], [3, 0, 0, 0]],
  206: ['DO_SET_CAM_TRIGG_DIST', '#e879f9', 0, 'Фото каждые N метров', ['Дистанция, м', 'Затвор', 'Сразу 1/0', ''], [50, 0, 1, 0]],
  203: ['DO_DIGICAM_CONTROL', '#e879f9', 0, 'Один снимок', ['Сессия', 'Зум', 'Фокус', 'Снять 1'], [0, 0, 0, 1]],
  183: ['DO_SET_SERVO', '#10b981', 0, 'Повернуть сервопривод', ['Канал', 'PWM', '', ''], [9, 1500, 0, 0]],
  181: ['DO_SET_RELAY', '#10b981', 0, 'Включить или выключить реле', ['Реле', 'Состояние 0/1', '', ''], [0, 1, 0, 0]],
  177: ['DO_JUMP', '#eab308', 0, 'Перейти к другой точке', ['Номер точки', 'Повторов (−1 ∞)', '', ''], [1, -1, 0, 0]],
  176: ['DO_SET_MODE', '#eab308', 0, 'Сменить режим полёта', ['Режим', 'Подрежим', '', ''], [0, 0, 0, 0]],
  115: ['CONDITION_YAW', '#a855f7', 0, 'Повернуть на курс', ['Угол, °', 'Скорость, °/с', 'Напр. 1/−1', '0 абс, 1 отн'], [90, 45, 1, 0]],
  112: ['CONDITION_DELAY', '#94a3b8', 0, 'Задержка перед командой', ['Задержка, с', '', '', ''], [5, 0, 0, 0]],
  114: ['CONDITION_DISTANCE', '#94a3b8', 0, 'Ждать дистанцию до точки', ['Дистанция, м', '', '', ''], [100, 0, 0, 0]],
};
const cmdName = c => CMDS[c] ? CMDS[c][0] : 'Команда ' + c;
const cmdColor = c => CMDS[c] ? CMDS[c][1] : '#64748b';
const hasCoords = c => CMDS[c] ? !!CMDS[c][2] : true;
const hasPos = w => hasCoords(w.cmd) && (w.lat !== 0 || w.lon !== 0);
let seq = 0;
const uid = () => Date.now().toString(36) + '_' + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);
const wp = (cmd, o) => Object.assign({ uid: uid(), cmd, frame: 3, lat: 0, lon: 0, alt: 0, p: (CMDS[cmd] ? CMDS[cmd][5] : [0, 0, 0, 0]).slice() }, o);

// ── геометрия ──
function dist(a, b) {
  const s = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(clamp(s, 0, 1)));
}
function bearing(a, b) {
  const dl = rad(b[1] - a[1]), p1 = rad(a[0]), p2 = rad(b[0]);
  return mod(deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))), 360);
}
function dest(p, brg, d) {
  const b = rad(brg), la = rad(p[0]), q = d / R;
  const l2 = Math.asin(Math.sin(la) * Math.cos(q) + Math.cos(la) * Math.sin(q) * Math.cos(b));
  return [deg(l2), p[1] + deg(Math.atan2(Math.sin(b) * Math.sin(q) * Math.cos(la), Math.cos(q) - Math.sin(la) * Math.sin(l2)))];
}
const pathLength = p => p.slice(1).reduce((s, b, i) => s + dist(p[i], b), 0);

// ── MGRS ──
const N1 = (1 / 298.257223563) / (2 - 1 / 298.257223563), K0 = 0.9996;
const AA = 6378137 / (1 + N1) * (1 + N1 ** 2 / 4 + N1 ** 4 / 64);
const AL = [N1 / 2 - 2 * N1 ** 2 / 3 + 5 * N1 ** 3 / 16, 13 * N1 ** 2 / 48 - 3 * N1 ** 3 / 5, 61 * N1 ** 3 / 240];
const BE = [N1 / 2 - 2 * N1 ** 2 / 3 + 37 * N1 ** 3 / 96, N1 ** 2 / 48 + N1 ** 3 / 15, 17 * N1 ** 3 / 480];
const DE = [2 * N1 - 2 * N1 ** 2 / 3 - 2 * N1 ** 3, 7 * N1 ** 2 / 3 - 8 * N1 ** 3 / 5, 56 * N1 ** 3 / 15];
const BANDS = 'CDEFGHJKLMNPQRSTUVWX', ROWS = 'ABCDEFGHJKLMNPQRSTUV', COLS = ['STUVWXYZ', 'ABCDEFGH', 'JKLMNPQR'];
const meridian = z => z * 6 - 183, rowShift = z => z % 2 ? 0 : 5;
function zoneOf(lat, lon) {
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) return 32;
  if (lat >= 72 && lon >= 0 && lon < 42) return lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;
  return clamp(Math.floor((lon + 180) / 6) + 1, 1, 60);
}
function toUtm(lat, lon, z) {
  const s = Math.sin(rad(lat)), q = 2 * Math.sqrt(N1) / (1 + N1), t = Math.sinh(Math.atanh(s) - q * Math.atanh(q * s));
  const dl = rad(lon - meridian(z)), xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  AL.forEach((a, i) => { const j = 2 * (i + 1); x += a * Math.cos(j * xi) * Math.sinh(j * eta); y += a * Math.sin(j * xi) * Math.cosh(j * eta); });
  return [500000 + K0 * AA * x, K0 * AA * y];
}
function fromUtm(e, n, z) {
  const x0 = n / (K0 * AA), e0 = (e - 500000) / (K0 * AA);
  let xi = x0, eta = e0;
  BE.forEach((b, i) => { const j = 2 * (i + 1); xi -= b * Math.sin(j * x0) * Math.cosh(j * e0); eta -= b * Math.cos(j * x0) * Math.sinh(j * e0); });
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
  let phi = chi;
  DE.forEach((d, i) => { phi += d * Math.sin(2 * (i + 1) * chi); });
  return [deg(phi), mod(meridian(z) + deg(Math.atan2(Math.sinh(eta), Math.cos(xi))) + 180, 360) - 180];
}
function toMgrs(lat, lon) {
  if (lat < -80 || lat > 84) return 'вне MGRS';
  const z = zoneOf(lat, lon);
  let [e, n] = toUtm(lat, lon, z);
  if (n < 0) n += 1e7;
  const p5 = v => String(Math.floor(v % 1e5)).padStart(5, '0');
  return `${String(z).padStart(2, '0')}${BANDS[clamp(Math.floor((lat + 80) / 8), 0, 19)]} ${COLS[z % 3][Math.floor(e / 1e5) - 1]}${ROWS[(Math.floor(n / 1e5) + rowShift(z)) % 20]} ${p5(e)} ${p5(n)}`;
}
function fromMgrs(text) {
  const cyr = 'АВСЕНКМРТХУ', lat = 'ABCEHKMPTXY'; // те же буквы из русской раскладки
  const clean = [...text.toUpperCase().replace(/[\s-]/g, '')].map(c => cyr.includes(c) ? lat[cyr.indexOf(c)] : c).join('');
  const m = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z])([A-HJ-NP-V])(\d{4,10})$/.exec(clean);
  if (!m || m[5].length % 2) return null;
  const z = +m[1], col = COLS[z % 3].indexOf(m[3]);
  if (z < 1 || z > 60 || col < 0) return null;
  const h = m[5].length / 2, cell = 10 ** (5 - h);
  // Полметра внутрь квадрата, чтобы повторная запись дала те же цифры
  const e = (col + 1) * 1e5 + +m[5].slice(0, h) * cell + 0.5;
  const base = mod(ROWS.indexOf(m[4]) - rowShift(z), 20) * 1e5 + +m[5].slice(h) * cell + 0.5;
  const b = BANDS.indexOf(m[2]), lo = -80 + b * 8, hi = b === 19 ? 84 : lo + 8;
  for (let k = 0; k <= 4; k++) {
    const n = base + k * 2e6, p = fromUtm(e, b < 10 ? n - 1e7 : n, z);
    if (p[0] >= lo - 0.1 && p[0] <= hi + 0.1) return p;
  }
  return null;
}

// ── координаты и углы ──
const FORMATS = { deg: ['Градусы', 'Например 49.807430, 30.104200'], dms: ['Град. мин. сек.', 'Можно без значков: 49 48 26.7 30 06 15.1'], mgrs: ['MGRS', 'Например 36U TA 91653 21243. Десять цифр — точность 1 м'] };
function dms(v, plus, minus) {
  const t = Math.round(Math.abs(v) * 360000);
  return `${Math.floor(t / 360000)}°${String(Math.floor(t / 6000) % 60).padStart(2, '0')}'${(t % 6000 / 100).toFixed(2).padStart(5, '0')}"${v < 0 ? minus : plus}`;
}
const formatCoord = (p, f) => f === 'mgrs' ? toMgrs(p[0], p[1]) : f === 'dms' ? dms(p[0], 'N', 'S') + ' ' + dms(p[1], 'E', 'W') : p[0].toFixed(6) + ', ' + p[1].toFixed(6);
function parseCoord(text, f) {
  let p = null;
  if (f === 'mgrs') p = fromMgrs(text);
  else if (f === 'dms') {
    const n = (text.match(/\d+(?:[.,]\d+)?/g) || []).map(s => +s.replace(',', '.'));
    if (n.length === 6 && [n[1], n[2], n[4], n[5]].every(v => v < 60)) {
      const up = text.toUpperCase();
      p = [n[0] + n[1] / 60 + n[2] / 3600, n[3] + n[4] / 60 + n[5] / 3600];
      if (/[SЮ]/.test(up) || /^\s*-/.test(text)) p[0] = -p[0];
      if (/[WЗ]/.test(up)) p[1] = -p[1];
    }
  } else {
    const s = text.trim().split(/[,;\s]+/);
    if (s.length === 2 && s.every(v => /^-?\d+(\.\d+)?$/.test(v))) p = s.map(Number);
  }
  return p && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 ? p : null;
}
const UNITS = { deg: ['Градусы', 360], mil60: ['Тысячные 60-00', 6000], mil64: ['Тысячные 6400 (НАТО)', 6400] };
function formatAngle(d, u) {
  const v = mod(Math.round(d / 360 * UNITS[u][1]), UNITS[u][1]);
  if (u === 'mil60') return String(Math.floor(v / 100)).padStart(2, '0') + '-' + String(v % 100).padStart(2, '0');
  return u === 'mil64' ? v + ' тыс.' : v + '°';
}
function parseAngle(text, u) {
  const t = text.trim().replace(/(тыс\.|°)$/, '').trim().replace(',', '.');
  const m = u === 'mil60' && /^(\d{1,2})-(\d{2})$/.exec(t);
  const v = m ? +m[1] * 100 + +m[2] : /^\d+(\.\d+)?$/.test(t) ? +t : NaN;
  return v >= 0 && v <= UNITS[u][1] ? v / UNITS[u][1] * 360 % 360 : null;
}
const formatDist = m => m < 1000 ? Math.round(m) + ' м' : (m / 1000).toFixed(2).replace('.', ',') + ' км';
const formatTime = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = v => String(v).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };

// ── маршрут в обход зон ──
const CLIMB = 3;
/** Путевая скорость на курсе (ux, uy); null — ветер не пускает. */
function groundSpeed(ux, uy, air, wind, from) {
  const to = rad(from + 180), along = wind * (Math.sin(to) * ux + Math.cos(to) * uy), left = air * air - (wind * wind - along * along);
  if (left <= 0) return null;
  const v = along + Math.sqrt(left);
  return v >= 1 ? v : null;
}
/** Старт или цель внутри зоны: уменьшаем её, иначе пути не будет. */
const fitZones = (zones, ends) => zones.map(z => {
  const d = Math.min(...ends.map(e => dist([z.lat, z.lon], e)));
  return d > z.r * 1.05 ? z : { ...z, r: d * 0.8, reduced: true };
}).filter(z => !z.reduced || z.r >= 15);

/** Самый быстрый путь с учётом ветра; null — не пройти. */
function findPath(start, end, zones, air, wind, from) {
  const mLat = 111320, mLon = mLat * Math.cos(rad(start[0]));
  const pts = [[0, 0], [(end[1] - start[1]) * mLon, (end[0] - start[0]) * mLat]];
  const zs = zones.map(z => [(z.lon - start[1]) * mLon, (z.lat - start[0]) * mLat, z.r]);
  const n = zones.length > 60 ? 8 : 16;
  for (const [zx, zy, zr] of zs) {
    const r = zr * 1.03 / Math.cos(Math.PI / n); // многоугольник описан вокруг круга
    for (let k = 0; k < n; k++) {
      const a = 2 * Math.PI * k / n, x = zx + r * Math.cos(a), y = zy + r * Math.sin(a);
      if (!zs.some(z => Math.hypot(x - z[0], y - z[1]) < z[2])) pts.push([x, y]);
    }
  }
  const blocked = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    return zs.some(([x, y, r]) => {
      const t = l ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l, 0, 1) : 0;
      return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) < r;
    });
  };
  const best = pts.map(() => Infinity), prev = pts.map(() => -1), done = pts.map(() => false);
  const rest = pts.map(p => Math.hypot(pts[1][0] - p[0], pts[1][1] - p[1]) / (air + wind));
  best[0] = 0;
  for (;;) {
    let cur = -1;
    for (let i = 0; i < pts.length; i++) if (!done[i] && best[i] < Infinity && (cur < 0 || best[i] + rest[i] < best[cur] + rest[cur])) cur = i;
    if (cur < 0) return null;
    if (cur === 1) break;
    done[cur] = true;
    for (let i = 0; i < pts.length; i++) {
      if (done[i]) continue;
      const dx = pts[i][0] - pts[cur][0], dy = pts[i][1] - pts[cur][1], d = Math.hypot(dx, dy);
      if (d < 0.01) continue;
      const v = groundSpeed(dx / d, dy / d, air, wind, from);
      if (v === null) continue;
      const t = best[cur] + d / v;
      if (t >= best[i] || blocked(pts[cur], pts[i])) continue;
      best[i] = t; prev[i] = cur;
    }
  }
  const order = [];
  for (let i = 1; i >= 0; i = prev[i]) order.unshift(i);
  return order.map(i => i === 0 ? start : i === 1 ? end : [start[0] + pts[i][1] / mLat, start[1] + pts[i][0] / mLon]);
}
function samplePath(path, step) {
  const points = [path[0]], corners = [0];
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k], n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let i = 1; i <= n; i++) points.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
    corners.push(points.length - 1);
  }
  return { points, corners };
}
/** Высоты над Home, при которых борт нигде не ниже agl над землёй. Набор начинается заранее. */
function withAltitudes(points, corners, ground, homeGround, agl, maxSpeed) {
  const d = [0];
  for (let i = 1; i < points.length; i++) d.push(d[i - 1] + dist(points[i - 1], points[i]));
  const slope = CLIMB / Math.max(1, maxSpeed), need = ground.map(g => Math.max(g - homeGround + agl, agl));
  for (let i = need.length - 2; i >= 0; i--) need[i] = Math.max(need[i], need[i + 1] - (d[i + 1] - d[i]) * slope);
  for (let i = 1; i < need.length; i++) need[i] = Math.max(need[i], need[i - 1] - (d[i] - d[i - 1]) * slope);
  for (let spare = 3; ; spare *= 2) {
    const keep = new Set(corners);
    const split = (a, b) => {
      let worst = -1, gap = 0;
      for (let i = a + 1; i < b; i++) {
        const g = need[i] - (need[a] + spare + (need[b] - need[a]) * (d[i] - d[a]) / (d[b] - d[a]));
        if (g > gap) { gap = g; worst = i; }
      }
      if (worst < 0) return;
      keep.add(worst); split(a, worst); split(worst, b);
    };
    for (let i = 1; i < corners.length; i++) split(corners[i - 1], corners[i]);
    if (keep.size <= Math.max(100, corners.length) || spare > 200) {
      return [...keep].sort((a, b) => a - b).map(i => ({ lat: points[i][0], lon: points[i][1], alt: Math.ceil(need[i] + spare) }));
    }
  }
}
/** Курс самой длинной стороны площади. */
function longestSide(area) {
  let best = [0, 0];
  area.forEach((a, i) => { const b = area[(i + 1) % area.length], d = dist(a, b); if (d > best[0]) best = [d, bearing(a, b)]; });
  return best[1] % 180;
}
/** Змейка: проходы через gap метров по курсу course внутри многоугольника, мимо зон. Начинается с ближнего к start угла. */
function snake(area, gap, course, zones, start) {
  const mLat = 111320, o = area[0], mLon = mLat * Math.cos(rad(o[0])), s = Math.sin(rad(course)), c = Math.cos(rad(course));
  // u — вдоль прохода, v — поперёк
  const to = p => { const x = (p[1] - o[1]) * mLon, y = (p[0] - o[0]) * mLat; return [x * s + y * c, x * c - y * s]; };
  const from = (u, v) => [o[0] + (u * c - v * s) / mLat, o[1] + (u * s + v * c) / mLon];
  const pts = area.map(to), zs = zones.map(z => [...to([z.lat, z.lon]), z.r * 1.06]);
  const lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1])), n = Math.max(1, Math.ceil((hi - lo) / gap - 0.05)), first = lo + (hi - lo - (n - 1) * gap) / 2;
  if (n > 500) return null;
  const rows = [];
  for (let k = 0; k < n; k++) {
    const v = first + k * gap, cut = [];
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; if ((a[1] > v) !== (b[1] > v)) cut.push(a[0] + (v - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); });
    cut.sort((a, b) => a - b);
    let parts = [];
    for (let i = 0; i + 1 < cut.length; i += 2) parts.push([cut[i], cut[i + 1]]);
    for (const [zu, zv, r] of zs) if (Math.abs(v - zv) < r) {
      const q = Math.sqrt(r * r - (v - zv) ** 2), a = zu - q, b = zu + q;
      parts = parts.flatMap(([x, y]) => b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]].filter(([g, t]) => t > g));
    }
    parts = parts.filter(([x, y]) => y - x >= 5);
    if (parts.length) rows.push([v, parts]);
  }
  const walk = (list, back) => list.flatMap(([v, parts], k) => {
    const rev = back !== (k % 2 === 1), line = parts.flatMap(([x, y]) => [from(x, v), from(y, v)]);
    return rev ? line.reverse() : line;
  });
  if (!rows.length) return [];
  return [rows, rows.slice().reverse()].flatMap(r => [walk(r, false), walk(r, true)]).sort((a, b) => dist(start, a[0]) - dist(start, b[0]))[0];
}
/** Площадь многоугольника, м². */
function areaOf(area) {
  const mLat = 111320, mLon = mLat * Math.cos(rad(area[0][0]));
  return Math.abs(area.reduce((s, a, i) => { const b = area[(i + 1) % area.length]; return s + (a[1] - area[0][1]) * mLon * (b[0] - area[0][0]) * mLat - (b[1] - area[0][1]) * mLon * (a[0] - area[0][0]) * mLat; }, 0)) / 2;
}
function betweenPoints(path, steps) {
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + dist(path[i - 1], path[i]));
  const total = at[at.length - 1], all = path.slice(1, -1).map((p, i) => [at[i + 1], p]);
  for (let i = 1; i <= steps; i++) {
    const d = total * i / (steps + 1);
    if (path.length > 2 && at.some(v => Math.abs(v - d) < 30)) continue;
    let k = 0;
    while (k < path.length - 2 && at[k + 1] <= d) k++;
    const t = at[k + 1] === at[k] ? 0 : (d - at[k]) / (at[k + 1] - at[k]);
    all.push([d, [path[k][0] + (path[k + 1][0] - path[k][0]) * t, path[k][1] + (path[k + 1][1] - path[k][1]) * t]]);
  }
  return all.sort((x, y) => x[0] - y[0]).map(x => x[1]);
}
function buildAB(there, back, alt, steps, o) {
  const a = there[0], b = there[there.length - 1], out = [];
  if (o.takeoff) out.push(wp(22, { lat: a[0], lon: a[1], alt: Math.min(alt, 20) }));
  betweenPoints(there, steps).forEach(([lat, lon], i) =>
    out.push(wp(16, { lat, lon, alt: i === 0 && o.takeoff ? Math.round(Math.min(alt, 20) + (alt - Math.min(alt, 20)) * 0.6) : alt })));
  out.push(wp(16, { lat: b[0], lon: b[1], alt }));
  if (o.land) out.push(wp(21, { lat: b[0], lon: b[1], alt: 0 }));
  if (o.rtl) {
    back.slice(1, -1).forEach(([lat, lon]) => out.push(wp(16, { lat, lon, alt })));
    out.push(wp(20));
  }
  return out;
}

// ── миссия ──
const NAV = new Set([16, 17, 18, 19, 20, 21, 22, 31, 82, 84, 85]);
function stats(home, wps, weather, craft) {
  const wind = Math.max(0, weather.wind || 0), to = (weather.dir || 0) + 180;
  let speed = Math.max(1, craft.speed), total = 0, time = 0, prev = [home.lat, home.lon], alt = 0;
  const rel = w => w.frame === 0 ? w.alt - home.alt : w.alt;
  const cruise = (wps.filter(w => w.cmd === 178 && w.p[1] > 0).pop() || { p: [0, speed] }).p[1];
  for (const w of wps) {
    if (w.cmd === 178 && w.p[1] > 0) speed = w.p[1];
    else if (w.cmd === 93) time += Math.max(0, w.p[0]);
    else if (NAV.has(w.cmd)) {
      const cur = w.cmd === 20 ? [home.lat, home.lon] : hasPos(w) ? [w.lat, w.lon] : prev;
      const d = dist(prev, cur);
      total += d;
      if (d > 0) time += d / Math.max(1.5, speed + wind * Math.cos(rad(bearing(prev, cur) - to)));
      const a = w.cmd === 20 ? 0 : rel(w);
      if (w.cmd !== 20) time += Math.abs(a - alt) / CLIMB;
      prev = cur; alt = a;
    }
  }
  const badge = weatherBadge(weather, craft);
  let range = 0;
  if (badge.level !== 'err') {
    const t = weather.loaded ? weather.temp : 15, hum = weather.loaded ? weather.hum : 50;
    range = Math.max(1, craft.range) * 1000 * Math.max(0.45, 1 - wind / (cruise * 2.2)) * (t < 0 ? Math.max(0.65, 1 + t * 0.015) : 1) *
      (hum > 80 ? (t <= 3 ? 0.88 : 0.94) : hum > 65 ? 0.97 : 1) * Math.max(0.5, 1 - Math.max(0, craft.payload) / 250);
  }
  const round = wps.some(w => w.cmd === 20) ? total : total * 2;
  return { total, round, time, range, reserve: range - round, badge };
}
function weatherBadge(w, craft) {
  if (!w.loaded) return { level: 'warn', text: 'НЕТ ДАННЫХ' };
  if (w.wind >= 15 || w.temp < -10) return { level: 'err', text: 'ЗАПРЕТ' };
  if (w.wind > 10 || w.temp < 0 || w.temp > 35 || (craft.payload > 70 && w.wind > 8)) return { level: 'warn', text: 'ОСТОРОЖНО' };
  return { level: 'ok', text: 'OK' };
}
/** Действия без своего места на карте → точка, в которой они выполнятся. Ключ — номер точки, −1 — Home. */
function actionsAt(wps) {
  const out = new Map([[-1, []]]);
  let host = -1;
  wps.forEach((w, i) => {
    if (w.cmd === 20) host = -1; // после RTL борт уже у Home
    else if (hasPos(w) && w.cmd !== 201) out.set(host = i, []);
    else out.get(host).push(w);
  });
  return out;
}
/** Цели DO_JUMP после вставки, удаления и перестановки точек. */
function remapJumps(old, now) {
  const oldBy = new Map(old.map(w => [w.uid, w])), idx = new Map(now.map((w, i) => [w.uid, i]));
  return now.map(w => {
    const b = oldBy.get(w.uid);
    if (w.cmd !== 177 || !b || b.cmd !== 177 || b.p[0] !== w.p[0]) return w;
    const t = Math.trunc(w.p[0]) - 1;
    if (!old[t]) return w;
    const alive = old.slice(t).find(o => idx.has(o.uid)) || old.slice(0, t).reverse().find(o => idx.has(o.uid));
    return alive ? { ...w, p: [idx.get(alive.uid) + 1, ...w.p.slice(1)] } : w;
  });
}
function buildFile(home, wps) {
  const line = (i, cur, f, c, p, la, lo, al) => [i, cur, f, c, ...p, la.toFixed(7), lo.toFixed(7), al.toFixed(2), 1].join('\t');
  const out = ['QGC WPL 110', line(0, 1, 0, 16, [0, 0, 0, 0], home.lat, home.lon, home.alt)];
  wps.forEach((w, i) => {
    const c = hasCoords(w.cmd);
    out.push(line(i + 1, 0, w.frame, w.cmd, w.p.map(v => (+v || 0).toFixed(6)), c ? w.lat : 0, c ? w.lon : 0, c ? w.alt : 0));
  });
  return out.join('\n') + '\n';
}
function parseFile(text, fallback) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length || !lines[0].startsWith('QGC WPL')) return { error: 'Это не файл миссии Mission Planner: первая строка должна быть QGC WPL 110' };
  let home = { ...fallback }, zero = false, skipped = 0;
  const num = s => s !== undefined && s !== '' && isFinite(s) ? +s : NaN, raw = [];
  for (const l of lines.slice(1)) {
    const p = l.split(/\s+/), i = num(p[0]), lat = num(p[8]), lon = num(p[9]), alt = num(p[10]) || 0;
    if (p.length < 12 || !Number.isInteger(i) || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { skipped++; continue; }
    if (i === 0) {
      if (lat === 0 && lon === 0) { zero = true; home = { ...fallback, alt }; } else home = { lat, lon, alt };
      continue;
    }
    const cmd = num(p[3]);
    if (!cmd) { skipped++; continue; }
    const fr = p[2] === '' || isNaN(num(p[2])) ? 3 : num(p[2]);
    raw.push([i, { uid: uid(), cmd, frame: { 5: 0, 6: 3, 11: 10 }[fr] ?? fr, lat, lon, alt, p: [4, 5, 6, 7].map(k => num(p[k]) || 0) }]);
  }
  raw.sort((a, b) => a[0] - b[0]);
  // Пропущенные строки сдвигают номера, поэтому цели DO_JUMP переводим на новые
  const wps = raw.map(([, w]) => {
    if (w.cmd !== 177 || w.p[0] < 1) return w;
    const k = raw.findIndex(r => r[0] >= Math.trunc(w.p[0]));
    return k >= 0 ? { ...w, p: [k + 1, ...w.p.slice(1)] } : w;
  });
  if (zero) { const f = wps.find(hasPos); if (f) { home.lat = f.lat; home.lon = f.lon; } }
  return { home, wps, skipped };
}

// ── рельеф Terrarium ──
const DZ = 12, DT = 1 << DZ;
function demPixel(lat, lon) {
  const r = rad(clamp(lat, -85, 85));
  return [(lon + 180) / 360 * DT * 256, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * DT * 256];
}
const demTile = (lat, lon) => demPixel(lat, lon).map(v => clamp(Math.floor(v / 256), 0, DT - 1));
const demDecode = (r, g, b) => r * 256 + g + b / 256 - 32768;
function demSample(data, tile, lat, lon) {
  const [gx, gy] = demPixel(lat, lon), px = clamp(gx - tile[0] * 256 - 0.5, 0, 255), py = clamp(gy - tile[1] * 256 - 0.5, 0, 255);
  const x = Math.min(Math.floor(px), 254), y = Math.min(Math.floor(py), 254), fx = px - x, fy = py - y, at = (a, b) => data[b * 256 + a];
  return (at(x, y) * (1 - fx) + at(x + 1, y) * fx) * (1 - fy) + (at(x, y + 1) * (1 - fx) + at(x + 1, y + 1) * fx) * fy;
}
function demTilesAround(p, km) {
  const dy = km / 111.32, dx = dy / Math.max(0.05, Math.cos(rad(p[0]))), a = demTile(p[0] + dy, p[1] - dx), b = demTile(p[0] - dy, p[1] + dx), out = [];
  for (let y = a[1]; y <= b[1]; y++) for (let x = a[0]; x <= b[0]; x++) out.push([x, y]);
  return out;
}

// ── график высот ──
/** Точки, над которыми пройдёт борт, до первого RTL включительно. Шаг подбирается под длину. */
function profilePath(home, wps) {
  const nodes = [{ at: [home.lat, home.lon], label: 'H', start: true }];
  for (let i = 0; i < wps.length; i++) {
    const w = wps[i];
    if (w.cmd === 20) { nodes.push({ at: [home.lat, home.lon], label: String(i + 1), rtl: true }); break; }
    if (NAV.has(w.cmd) && hasPos(w)) nodes.push({ at: [w.lat, w.lon], label: String(i + 1), w });
  }
  const step = Math.max(30, pathLength(nodes.map(n => n.at)) / 600), points = [nodes[0].at], legs = [];
  for (let k = 1; k < nodes.length; k++) {
    const a = nodes[k - 1].at, b = nodes[k].at, n = Math.max(1, Math.ceil(dist(a, b) / step)), from = points.length - 1;
    for (let i = 1; i <= n; i++) points.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
    legs.push([from, points.length - 1]);
  }
  return { nodes, points, legs };
}
/** Высоты борта и земли вдоль пути, м над морем. low — нижняя граница высоты у Home, если источник её знает. */
function profile(home, wps, path, ground, low) {
  const d = [0];
  for (let i = 1; i < path.points.length; i++) d.push(d[i - 1] + dist(path.points[i - 1], path.points[i]));
  const base = low === undefined ? ground[0] : low, flight = [], marks = [{ d: 0, alt: base, label: 'H', ground: base }];
  // Встроенные высоты дают у Home самую низкую и самую высокую точку клетки: рядом с ним запас по ним не судим
  const home0 = [home.lat, home.lon], near = i => low !== undefined && dist(home0, path.points[i]) < 250;
  let alt = base, up = false, min = null;
  path.legs.forEach(([from, to], k) => {
    const n = path.nodes[k + 1], g = ground[to];
    const land = n.w && (n.w.cmd === 21 || n.w.cmd === 85), lift = n.w && (n.w.cmd === 22 || n.w.cmd === 84), terrain = n.w && n.w.frame === 10 && !land;
    const target = n.rtl || land ? alt : n.w.frame === 0 ? n.w.alt : terrain ? g + n.w.alt : base + n.w.alt;
    const prevTerrain = k > 0 && path.nodes[k].w && path.nodes[k].w.frame === 10, start = alt;
    for (let i = from; i <= to; i++) {
      const t = d[to] === d[from] ? 1 : (d[i] - d[from]) / (d[to] - d[from]);
      const v = lift && !up ? target : terrain && prevTerrain ? ground[i] + (start - ground[from]) * (1 - t) + (target - g) * t : start + (target - start) * t;
      flight.push({ d: d[i], alt: v });
      // Набор с земли без команды взлёта в запас не считаем: там борт и должен быть низко
      if ((up || lift) && !near(i)) { const c = v - ground[i]; if (!min || c < min.clear) min = { clear: c, d: d[i], i }; }
    }
    if (lift || !up) up = true;
    alt = target; marks.push({ d: d[to], alt, label: n.label, ground: dist(home0, n.at) < 1 ? base : g, land: land || n.rtl });
    if (land) { flight.push({ d: d[to], alt: g }); alt = g; up = false; }
    if (n.rtl) flight.push({ d: d[to], alt: ground[to] });
  });
  return { d, ground, flight, marks, min, total: d[d.length - 1] };
}
/** Высота борта на расстоянии x. */
function flightAt(flight, x) {
  for (let i = 1; i < flight.length; i++) {
    const a = flight[i - 1], b = flight[i];
    if (x <= b.d && b.d > a.d) return a.alt + (b.alt - a.alt) * clamp((x - a.d) / (b.d - a.d), 0, 1);
  }
  return flight.length ? flight[flight.length - 1].alt : 0;
}
/** Круглые деления оси. */
function ticks(lo, hi, count) {
  const raw = (hi - lo) / count || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * p).find(s => s >= raw), out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

// ── встроенные высоты Украины (tools/build_dem.py) ──
/** Блок и номер клетки в нём. */
function packCell(lat, lon) {
  const [x, y] = demPixel(lat, lon).map(v => Math.floor(v / 8)); // z12 → z9, 256 клеток на блок
  return [(x >> 8) + '/' + (y >> 8), (y & 255) * 256 + (x & 255)];
}
/** Распакованный блок → верх и низ каждой клетки, м. */
function packDecode(b) {
  const n = 65536, top = new Int16Array(n), low = new Int16Array(n);
  for (let i = 0, v = 0; i < n; i++) { v = (v + b[i] + (b[n + i] << 8)) & 65535; top[i] = v; low[i] = top[i] - 2 * b[2 * n + i]; }
  return { top, low };
}

const api = { snake, longestSide, areaOf, profilePath, profile, flightAt, ticks, actionsAt, packCell, packDecode, CMDS, FORMATS, UNITS, DZ, cmdName, cmdColor, hasCoords, hasPos, uid, wp, mod, clamp, dist, bearing, dest, pathLength, formatCoord, parseCoord, formatAngle, parseAngle, formatDist, formatTime, groundSpeed, fitZones, findPath, samplePath, withAltitudes, buildAB, stats, weatherBadge, remapJumps, buildFile, parseFile, demTile, demDecode, demSample, demTilesAround };
if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
