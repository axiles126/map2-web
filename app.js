'use strict';
const C = Core, $ = s => document.querySelector(s);
const h = (tag, props, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false));
  return e;
};

// ── хранение ──
const KEY = 'map2-web';
const newMission = (name, home, wps = []) => ({ id: C.uid(), name, home: { ...home }, wps });
const DEFAULT_HOME = { lat: 50.4501, lon: 30.5234, alt: 0 };
function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* хранилище закрыто или повреждено */ }
  const first = newMission('Миссия 1', DEFAULT_HOME);
  const missions = Array.isArray(s.missions) && s.missions.length ? s.missions : [first];
  return {
    missions, markers: Array.isArray(s.markers) ? s.markers : [], circles: Array.isArray(s.circles) ? s.circles : [],
    active: missions.some(m => m.id === s.active) ? s.active : missions[0].id,
    layer: s.layer in LAYERS ? s.layer : 'osm', fmt: s.fmt in C.FORMATS ? s.fmt : 'deg', unit: s.unit in C.UNITS ? s.unit : 'deg',
    alt: s.alt > 0 ? s.alt : 60, frame: [0, 3, 10].includes(s.frame) ? s.frame : 3, color: s.color || '#0284c7',
    craft: { speed: 15, range: 12, payload: 0, ...s.craft },
    weather: s.weather && s.weather.manual ? s.weather : { loaded: false, wind: 0, dir: 0, temp: 15, hum: 50 },
    ray: !!s.ray, az: +s.az || 0,
  };
}
const LAYERS = {
  osm: ['OSM', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', 19, '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', true],
  sat: ['Спутник', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false', 19, 'Снимки © Esri, Maxar, Earthstar Geographics', true],
  topo: ['Topo', 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', 17, '© OpenStreetMap, SRTM · © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)', false],
  ua: ['Офлайн', null, 0, '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://protomaps.com">Protomaps</a>', false],
};
const S = load();
let area = [], pivot = null, ruler = [], mode = 'pan', tab = null, me = null, selected = null, compassOn = false, busy = false, demText = '', saveFailed = false;
const mission = () => S.missions.find(m => m.id === S.active);
const homePos = () => [mission().home.lat, mission().home.lon];
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); saveFailed = false; }
  catch (e) { if (!saveFailed) toast('Браузер не даёт сохранить данные: выгрузи миссию в файл'); saveFailed = true; }
}
function commit() { save(); render(); }
function setWps(wps) { const m = mission(); m.wps = C.remapJumps(m.wps, wps); commit(); }
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; if (e.showPopover) { if (e.matches(':popover-open')) e.hidePopover(); e.showPopover(); } /* поверх открытого окна */ e.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('show'), 3500); }

// ── карта ──
const map = L.map('map', { zoomControl: false, maxZoom: 20, minZoom: 3, doubleClickZoom: false, worldCopyJump: true });
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
let base, shownLayer = 'osm';
let offlineMap = null;
function setLayer(id, remember = true) {
  if (id === 'ua' && !offlineMap) id = 'osm'; // карта ещё не открыта, вернёмся к ней после загрузки
  shownLayer = id;
  const [, url, native, attribution, cors] = LAYERS[id];
  if (base) base.remove();
  base = id === 'ua'
    ? OfflineMap.leafletLayer({ url: offlineMap.source, maxDataZoom: offlineMap.zoom, maxZoom: 20, flavor: 'light', lang: 'uk', attribution })
    : L.tileLayer(url, { maxNativeZoom: native, maxZoom: 20, attribution, crossOrigin: cors ? 'anonymous' : false });
  base.addTo(map);
  document.body.classList.toggle('dark', id === 'sat');
  if (remember) { S.layer = id; save(); }
}
const shapes = L.layerGroup().addTo(map);
const icon = (text, color, size, sel, count) => L.divIcon({ className: '', iconSize: [size, size], html: h('div', { class: 'pin' + (sel ? ' sel' : ''), style: `width:${size}px;height:${size}px;background:${color}` }, text, count > 0 && h('b', { title: 'Действий в точке: ' + count }, count)) });
const tip = (layer, text) => layer.bindTooltip(h('span', {}, text), { permanent: true, direction: 'top', offset: [0, -12], className: 'name' });
const latlng = e => { const p = e.target.getLatLng().wrap(); return { lat: p.lat, lon: p.lng }; };

function drawMap() {
  shapes.clearLayers();
  if (area.length) {
    L.polygon(area, { color: '#a855f7', weight: 3, fillOpacity: .15, interactive: false }).addTo(shapes);
    area.forEach((p, i) => L.marker(p, { icon: icon('', '#a855f7', 20), draggable: true, zIndexOffset: 3000 }).on('dragend', e => { const q = latlng(e); area[i] = [q.lat, q.lon]; drawMap(); }).addTo(shapes));
  }
  S.circles.forEach(drawCircle);
  if (ruler.length) drawRuler();
  if (pivot) L.marker(pivot, { icon: icon('', '#0f172a', 14), interactive: false, zIndexOffset: 3000 }).addTo(shapes);
  const m = mission(), hp = homePos();
  for (const k of S.markers) if (k.r > 0) L.circle([k.lat, k.lon], { radius: k.r, color: '#ef4444', weight: 2, fillOpacity: .12, interactive: false }).addTo(shapes);
  if (S.ray) L.polyline([hp, C.dest(hp, S.az, 3000)], { color: '#f59e0b', weight: 3, dashArray: '8 6', interactive: false }).addTo(shapes);
  let line = [hp];
  const flush = () => { if (line.length > 1) L.polyline(line, { color: '#0284c7', weight: 4, interactive: false }).addTo(shapes); };
  for (const w of m.wps) {
    if (w.cmd === 20) {
      flush();
      L.polyline([line[line.length - 1], hp], { color: '#f59e0b', weight: 3, dashArray: '9 7', interactive: false }).addTo(shapes);
      line = [hp];
    } else if (C.hasPos(w) && w.cmd !== 201) line.push([w.lat, w.lon]);
  }
  flush();
  if (me) {
    L.circle([me.lat, me.lon], { radius: me.acc, color: '#2563eb', weight: 1, fillOpacity: .15, interactive: false }).addTo(shapes);
    L.circleMarker([me.lat, me.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).on('click', () => toolTap([me.lat, me.lon]) || positionDialog()).addTo(shapes);
  }
  for (const k of S.markers) {
    const red = k.color === '#ef4444';
    tip(L.marker([k.lat, k.lon], { icon: icon(red ? '!' : '', k.color, 22), draggable: !k.locked }), k.name)
      .on('click', () => toolTap(posOf(k)) || markerDialog(k)).on('dragend', e => { Object.assign(k, latlng(e)); commit(); }).addTo(shapes);
  }
  const acts = C.actionsAt(m.wps);
  L.marker(hp, { icon: icon('H', '#16a34a', 30, false, acts.get(-1).length), draggable: true, zIndexOffset: 2000 })
    .on('click', () => toolTap(hp) || homeDialog()).on('dragend', e => { Object.assign(m.home, latlng(e)); commit(); refreshHomeAlt(); }).addTo(shapes);
  m.wps.forEach((w, i) => {
    if (!C.hasPos(w)) return;
    L.marker([w.lat, w.lon], { icon: icon(i + 1, C.cmdColor(w.cmd), 26, w.uid === selected, (acts.get(i) || []).length), draggable: true, zIndexOffset: 1000 })
      .on('click', () => toolTap([w.lat, w.lon]) || wpDialog(w)).on('dragend', e => { Object.assign(w, latlng(e)); commit(); }).addTo(shapes);
  });
}
map.on('click', e => {
  const { lat, lng: lon } = e.latlng.wrap(), m = mission();
  if (mode === 'wp') setWps([...m.wps, C.wp(16, { lat, lon, alt: S.alt, frame: S.frame })]);
  else if (mode === 'marker') { S.markers.push({ uid: C.uid(), lat, lon, name: nextMarkerName(), color: S.color, r: 0, locked: false }); commit(); }
  else if (toolTap([lat, lon])) return;
  else if (mode === 'area') { area.push([lat, lon]); drawMap(); drawAreaBar(); }
  else if (mode === 'home') { m.home.lat = lat; m.home.lon = lon; mode = 'pan'; commit(); refreshHomeAlt(); }
});
const nextMarkerName = () => 'Метка ' + (Math.max(0, ...S.markers.map(k => +(/^Метка (\d+)$/.exec(k.name) || [])[1] || 0)) + 1);
map.on('moveend', drawStatus);
function fit() {
  const m = mission(), pts = [homePos(), ...m.wps.filter(C.hasPos).map(w => [w.lat, w.lon])];
  if (pts.length > 1) map.fitBounds(pts, { padding: [50, 70], maxZoom: 17 }); else map.setView(pts[0], 15);
}

// ── верхняя панель и строка состояния ──
function drawTop() {
  $('#compasses').classList.toggle('on', mode === 'circle'); $('#ruler').classList.toggle('on', mode === 'ruler');
  const b = (t, on, f, title) => h('button', { class: on ? 'on' : '', onclick: f, title, 'aria-pressed': String(!!on) }, t);
  const pick = k => () => { if (mode === 'area') snakeStop(); circleStop(); rulerStop(); mode = mode === k ? 'pan' : k; drawTop(); if (mode !== 'pan') toast({ wp: 'Нажимай на карту: добавятся точки маршрута', marker: 'Нажимай на карту: добавятся метки', home: 'Нажми на карту: туда встанет Home' }[mode]); };
  $('#top').replaceChildren(
    h('button', { onclick: () => openTab(tab || 'mission'), 'aria-label': 'Меню' }, '☰'),
    b('ТОЧКА', mode === 'wp', pick('wp')), b('МЕТКА', mode === 'marker', pick('marker')), b('HOME', mode === 'home', pick('home')),
    b(LAYERS[shownLayer][0].toUpperCase(), false, () => { const k = Object.keys(LAYERS).filter(x => x !== 'ua' || offlineMap); setLayer(k[(k.indexOf(shownLayer) + 1) % k.length]); drawTop(); }, 'Сменить карту'));
}
$('#side').append(
  h('button', { onclick: locate, title: 'Моя позиция', 'aria-label': 'Моя позиция' }, '◎'),
  h('button', { id: 'compasses', onclick: () => mode === 'circle' ? circleStop() : circleStart(), title: 'Циркуль', 'aria-label': 'Циркуль' }),
  h('button', { id: 'ruler', onclick: () => mode === 'ruler' ? rulerStop() : rulerStart(), title: 'Линейка', 'aria-label': 'Линейка' }),
  h('button', { onclick: fit, title: 'Показать маршрут', 'aria-label': 'Показать маршрут' }, '⛶'),
  h('button', { onclick: () => map.zoomIn(), 'aria-label': 'Приблизить' }, '+'), h('button', { onclick: () => map.zoomOut(), 'aria-label': 'Отдалить' }, '−'));
// Значок циркуля: две ножки и шарнир
$('#compasses').innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="5" r="2.2"/><path d="M11 7.2 5.5 20M13 7.2 18.5 20M7.6 15.5a9 9 0 0 0 8.8 0M12 2.8V1"/></svg>';
$('#ruler').innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16.5 16.5 2 22 7.5 7.5 22zM6 12.5l2.5 2.5M9.5 9l2 2M13 5.5l2.5 2.5"/></svg>';
const getStats = () => C.stats(mission().home, mission().wps, S.weather, S.craft);
function drawStatus() {
  const s = getStats(), c = map.getCenter().wrap();
  $('#status').replaceChildren(...[h('span', { class: s.badge.level }, 'Погода: ' + s.badge.text), h('span', { class: 'warn' }, 'Азм ' + C.formatAngle(S.az, S.unit)),
    s.total ? h('span', {}, C.formatDist(s.total) + ' · ' + C.formatTime(s.time)) : null, h('span', { class: 'dim' }, C.formatCoord([c.lat, c.lng], S.fmt))].filter(Boolean));
}
function render() { drawTop(); drawMap(); drawStatus(); drawPanel(); }

// ── поля и окна ──
const hint = t => h('p', { class: 'hint' }, t);
const btn = (t, f, cls) => h('button', { type: 'button', class: cls, onclick: f }, t);
const field = (label, input) => h('label', {}, h('span', {}, label), input);
/** Числовое поле: value() вернёт null, пока введено неверно. */
function num(label, v, min, max, onChange) {
  const input = h('input', { inputMode: 'decimal', autocomplete: 'off', value: String(v), oninput: () => { const x = read(); input.classList.toggle('wrong', x === null); onChange && onChange(x); } });
  const read = () => { const t = input.value.trim().replace(',', '.'); return /^[-+]?\d*\.?\d+$/.test(t) && +t >= min && +t <= max ? +t : null; };
  return { el: field(label, input), value: read, input };
}
const chips = (options, cur, f) => h('div', { class: 'wrap' }, Object.entries(options).map(([k, v]) => btn(Array.isArray(v) ? v[0] : v, () => f(k), String(cur) === k ? 'on' : '')));
/** Координата с выбором формата; общий выбор на все поля окна. */
function coordFields(list, choose) {
  const points = list.map(([, p]) => p.slice()), okay = list.map(() => true), box = h('div', { style: 'display:flex;flex-direction:column;gap:8px' });
  const draw = () => box.replaceChildren(chips(C.FORMATS, S.fmt, k => { S.fmt = k; save(); drawStatus(); okay.fill(true); draw(); }),
    ...list.map(([label], i) => {
      const input = h('input', { value: C.formatCoord(points[i], S.fmt), autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, oninput: () => {
        const p = C.parseCoord(input.value, S.fmt); okay[i] = !!p; if (p) points[i] = p; input.classList.toggle('wrong', !p);
      } });
      const take = choose && h('select', { 'aria-label': label + ': взять из меток', onchange: () => {
        const k = take.value === 'home' ? mission().home : S.markers.find(x => x.uid === take.value); if (!k) return;
        points[i] = [k.lat, k.lon]; okay[i] = true; input.value = C.formatCoord(points[i], S.fmt); input.classList.remove('wrong');
      } }, h('option', { value: '' }, 'Взять из меток…'), h('option', { value: 'home' }, 'Home'), S.markers.map(x => h('option', { value: x.uid }, x.name)));
      return h('div', { class: 'pick' }, field(label, input), take);
    }), hint(C.FORMATS[S.fmt][1]));
  draw();
  return { el: box, value: () => okay.every(Boolean) ? points : null };
}
function dialog(title, body, actions, cancel = 'Отмена') {
  const d = h('dialog', { onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } });
  const form = h('form', { onsubmit: e => { e.preventDefault(); const m = form.querySelector('.acts .main'); if (m) m.click(); } }, h('h2', {}, title), body,
    h('div', { class: 'acts' }, cancel && btn(cancel, () => d.close()), actions.map(([t, f, cls]) => btn(t, async () => { if (await f() !== false) d.close(); }, cls))));
  d.append(form); document.body.append(d); d.showModal(); d.scrollTop = 0;
  if (document.activeElement && d.contains(document.activeElement)) document.activeElement.blur(); // не открывать клавиатуру сразу
  return d;
}
const confirmBox = (title, text, action, f) => dialog(title, [hint(text)], [[action, f, 'bad']]);
const invalid = () => { toast('Проверь поля, выделенные красным'); return false; };

function homeDialog() {
  const m = mission(), c = coordFields([['Где стоит', homePos()]]), alt = num('Высота над морем, м', m.home.alt, -500, 9000);
  dialog('Home', [c.el, alt.el, hint('Место взлёта и возврата.')], [
    ['Высота земли', async () => { const p = c.value(); if (!p) return invalid(); const g = await elevations(p); if (g) alt.input.value = g[0].toFixed(1); else toast('Высоту получить не удалось'); return false; }],
    ['Сохранить', () => { const p = c.value(), a = alt.value(); if (!p || a === null) return invalid(); m.home = { lat: p[0][0], lon: p[0][1], alt: a }; commit(); }, 'main']]);
}
const QUICK = [183, 93]; // серво и пауза: отдельно от общего списка
const isAction = w => !C.hasCoords(w.cmd) || w.cmd === 201;
const byUid = uid => mission().wps.find(x => x.uid === uid);
/** Новое действие после точки hostUid и её прежних действий; без точки — в конец. Отмена его убирает. */
function addAction(hostUid, cmd) {
  const wps = mission().wps, i = wps.findIndex(x => x.uid === hostUid), w = C.wp(cmd);
  const at = i < 0 ? wps.length : i + 1 + C.actionsAt(wps).get(i).length;
  setWps([...wps.slice(0, at), w, ...wps.slice(at)]);
  wpDialog(w, { back: hostUid, fresh: true });
}
/** back — точка, к которой вернуться после окна действия; fresh — действие ещё не сохранено. */
function wpDialog(w, { back, fresh } = {}) {
  selected = w.uid; drawMap();
  const action = isAction(w), index = mission().wps.indexOf(w), acts = C.actionsAt(mission().wps).get(index) || [];
  let cmd = w.cmd, frame = w.frame, p = w.p.slice(), height = w.alt, alt, c, params, saved = false, leave = false;
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:10px' }), host = byUid(back);
  const near = host || w, at = C.hasPos(near) ? [near.lat, near.lon] : [map.getCenter().wrap().lat, map.getCenter().wrap().lng];
  const option = (k, v) => h('option', { value: k, selected: +k === cmd }, v[0] + ' — ' + v[3]);
  const groups = list => [['Частые действия', list.filter(([k]) => QUICK.includes(+k))], ['Другие действия', list.filter(([k]) => !QUICK.includes(+k))]]
    .filter(([, l]) => l.length).map(([label, l]) => h('optgroup', { label }, l.map(([k, v]) => option(k, v))));
  const store = () => {
    const point = c && c.value(), a = alt && alt.value(), vals = params.map((x, i) => x ? x.value() : p[i]);
    if ((c && !point) || (alt && a === null) || vals.includes(null)) return invalid();
    setWps(mission().wps.map(x => x.uid !== w.uid ? x : { ...x, cmd, frame, p: vals, ...(c ? { lat: point[0][0], lon: point[0][1], alt: a } : {}) }));
    return saved = true;
  };
  const leaveTo = f => { if (store() === false) return draw(); leave = true; d.close(); f(); };
  const draw = () => {
    const known = C.CMDS[cmd] || [C.cmdName(cmd), '', 1, 'Неизвестная команда, сохранится как есть', ['P1', 'P2', 'P3', 'P4']];
    const own = Object.entries(C.CMDS).filter(([k]) => action === (!C.hasCoords(+k) || +k === 201));
    if (!C.CMDS[cmd]) own.unshift([cmd, known]);
    const extra = action ? [] : Object.entries(C.CMDS).filter(([k]) => !C.hasCoords(+k) || +k === 201);
    const sel = h('select', { onchange: () => {
      const k = +sel.value;
      if (extra.some(([x]) => +x === k)) return leaveTo(() => addAction(w.uid, k)); // точка остаётся, действие добавляется к ней
      cmd = k; p = (C.CMDS[cmd] ? C.CMDS[cmd][5] : w.p).slice(); draw();
    } }, action ? groups(own) : own.map(([k, v]) => option(k, v)), groups(extra));
    alt = c = null;
    const parts = [action && h('div', { class: 'row' }, QUICK.map(k => btn({ 183: 'Серво', 93: 'Пауза' }[k], () => { cmd = k; p = C.CMDS[k][5].slice(); draw(); }, cmd === k ? 'on' : ''))), field(action ? 'Действие' : 'Команда', sel)].filter(Boolean);
    if (known[2]) {
      alt = num('Высота, м', height, -500, 9000, v => { if (v !== null) height = v; }); c = coordFields([['Точка', at]]);
      parts.push(chips({ 3: 'Над Home', 0: 'Над морем', 10: 'Над землёй' }, frame, k => { frame = +k; draw(); }), alt.el, c.el);
    }
    params = known[4].map((n, i) => n ? num(n, p[i], -1e6, 1e6) : null);
    const shown = params.filter(Boolean).map(x => x.el);
    for (let i = 0; i < shown.length; i += 2) parts.push(h('div', { class: 'row' }, shown.slice(i, i + 2)));
    if (!action) parts.push(h('h3', {}, `ДЕЙСТВИЯ В ТОЧКЕ (${acts.length})`),
      ...acts.map(x => h('div', { class: 'item' }, h('div', { onclick: () => leaveTo(() => wpDialog(byUid(x.uid), { back: w.uid })) }, C.cmdName(x.cmd), h('small', {}, (C.CMDS[x.cmd] || [])[3] || '')))),
      h('div', { class: 'row' }, btn('+ Серво', () => leaveTo(() => addAction(w.uid, 183))), btn('+ Пауза', () => leaveTo(() => addAction(w.uid, 93)))),
      btn('+ Другое действие', () => leaveTo(() => addAction(w.uid, 206))));
    body.replaceChildren(...parts);
  };
  const remove = () => {
    const gone = new Set([w.uid, ...(action ? [] : acts.map(x => x.uid))]), drop = () => { saved = true; setWps(mission().wps.filter(x => !gone.has(x.uid))); };
    if (gone.size === 1) return drop();
    // Без точки её действия сработали бы в соседней, поэтому удаляем их вместе
    confirmBox(`Удалить точку ${index + 1}?`, `Вместе с ней удалятся действия: ${gone.size - 1}.`, 'Удалить', drop);
  };
  draw();
  const where = host ? ` в точке ${mission().wps.indexOf(host) + 1}` : '';
  const d = dialog(action ? 'Действие' + where : 'Точка ' + (index + 1), [body], [['Удалить', remove, 'bad'], ['Сохранить', () => store(), 'main']]);
  d.addEventListener('close', () => {
    if (fresh && !saved) setWps(mission().wps.filter(x => x.uid !== w.uid));
    if (leave) return;
    selected = null; drawMap();
    if (back && byUid(back)) wpDialog(byUid(back));
  });
}
const COLORS = ['#0284c7', '#16a34a', '#eab308', '#a855f7', '#ef4444'];
const swatches = (cur, f) => h('div', { class: 'wrap' }, COLORS.map(c => h('button', { type: 'button', class: 'sw' + (c === cur ? ' on' : ''), style: 'background:' + c, 'aria-label': 'Цвет ' + c, onclick: e => { f(c); [...e.target.parentNode.children].forEach(x => x.classList.toggle('on', x === e.target)); } })));
function markerDialog(k) {
  let color = k.color;
  const name = h('input', { value: k.name, maxLength: 60 }), r = num('Радиус облёта, м', k.r || 0, 0, 50000), c = coordFields([['Где', [k.lat, k.lon]]]);
  const lock = h('input', { type: 'checkbox', checked: k.locked });
  dialog('Метка', [btn('Маршрут сюда', e => { e.target.closest('dialog').close(); routeDialog(k); }, 'main'),
    field('Название', name), swatches(color, x => { color = x; }), r.el, hint('Маршрут обойдёт метку на этом расстоянии. 0 — не обходить.'), c.el,
    h('label', { class: 'check' }, lock, h('span', {}, 'Не двигать пальцем'))], [
    ['Удалить', () => { S.markers = S.markers.filter(x => x !== k); commit(); }, 'bad'],
    ['Сохранить', () => {
      const p = c.value(), rv = r.value(); if (!p || rv === null) return invalid();
      Object.assign(k, { name: name.value.trim() || 'Метка', color, r: rv, lat: p[0][0], lon: p[0][1], locked: lock.checked }); commit();
    }, 'main']]);
}

// ── маршруты ──
const zonesFor = (except = []) => S.markers.filter(k => !except.includes(k) && k.r > 0).map(k => ({ lat: k.lat, lon: k.lon, r: k.r + S.weather.wind * 3, name: k.name })); // запас на снос в повороте
const check = (text, on) => { const i = h('input', { type: 'checkbox', checked: on }); return { el: h('label', { class: 'check' }, i, h('span', {}, text)), get on() { return i.checked; } }; };
const blockedText = () => S.weather.wind >= S.craft.speed ? 'Ветер не слабее скорости борта: против него не долететь.' : 'Метки перекрыли проход. Уменьши радиус облёта.';
function abDialog() {
  const hp = homePos(), c = coordFields([['Точка A', hp], ['Точка B', C.dest(hp, 45, 1000)]], true);
  const alt = num('Высота над Home, м', S.alt, 1, 9000), steps = num('Пром. точек', 2, 0, 30);
  const t = check('Начать со взлёта (TAKEOFF)', true), l = check('Сесть в точке B (LAND)', false), r = check('Вернуться к Home (RTL)', true);
  dialog('Маршрут A → B', [hint('Заменит текущий маршрут и перенесёт Home в A. Метки с радиусом облёта обойдёт.'), c.el, h('div', { class: 'row' }, alt.el, steps.el), t.el, l.el, r.el], [
    ['Создать', async () => {
      const p = c.value(), a = alt.value(), n = steps.value(); if (!p || a === null || n === null) return invalid();
      const ends = S.markers.filter(k => p.some(q => C.dist(q, [k.lat, k.lon]) < 2)); // метки, между которыми летим, не обходим
      const z = C.fitZones(zonesFor(ends), p), w = S.weather, sp = S.craft.speed;
      const there = z.length ? C.findPath(p[0], p[1], z, sp, w.wind, w.dir) : p, back = z.length ? C.findPath(p[1], p[0], z, sp, w.wind, w.dir) : [p[1], p[0]];
      if (!there || !back) { toast(blockedText()); return false; }
      Object.assign(mission().home, { lat: p[0][0], lon: p[0][1] });
      setWps(C.buildAB(there, back, a, Math.round(n), { takeoff: t.on, land: l.on, rtl: r.on })); fit(); refreshHomeAlt();
    }, 'main']]);
}
const posOf = k => [k.lat, k.lon];
const avoidHint = list => hint(list.length ? 'Обойдёт: ' + list.map(x => `${x.name} (${x.r} м)`).join(', ') + '. К радиусу добавится запас на снос ветром.' : 'Обходить нечего: у остальных меток не задан радиус облёта.');
async function once(f) { if (busy) return false; busy = true; toast('Считаю…'); try { return await f(); } finally { busy = false; } }
/** Маршрут по меткам: старт и метки в том порядке, в каком их нажали. */
function routeDialog(k) {
  if (!S.markers.length) return toast('Сначала поставь метку на карту');
  const picked = k ? [k] : [], list = h('div', { class: 'picks' }), note = h('div', {});
  const start = h('select', { onchange: () => { const i = picked.indexOf(from()); if (i >= 0) picked.splice(i, 1); draw(); } }, h('option', { value: '' }, 'Home'), S.markers.map(x => h('option', { value: x.uid }, x.name)));
  const from = () => S.markers.find(x => x.uid === start.value) || null;
  const agl = num('Высота над землёй, м', S.alt, 10, 1000), back = check('Вернуться к старту, тоже в обход', true);
  const draw = () => {
    list.replaceChildren(...S.markers.filter(x => x !== from()).map(x => {
      const n = picked.indexOf(x);
      return h('button', { type: 'button', class: n < 0 ? '' : 'on', 'aria-pressed': String(n >= 0), onclick: () => { if (n < 0) picked.push(x); else picked.splice(n, 1); draw(); } }, h('b', {}, n < 0 ? '+' : n + 1), ' ', x.name);
    }));
    note.replaceChildren(h('p', { class: 'read' }, [from() ? from().name : 'Home', ...picked.map(x => x.name)].join(' → ')), from() && hint('Home новой миссии встанет на эту метку.'),
      avoidHint(S.markers.filter(x => x.r > 0 && x !== from() && !picked.includes(x))));
    for (const e of [...note.childNodes]) if (e.nodeType === 3) e.remove();
  };
  draw();
  dialog('Маршрут по меткам', [field('Откуда', start), h('span', { class: 'dim' }, 'Куда: нажимай метки по порядку'), list, note, agl.el, hint('Создаст новую миссию, текущая сохранится. Ветер и рельеф подставятся сами. Деревья, здания и провода в рельеф не входят.'), back.el], [
    ['Построить', () => {
      const a = agl.value(); if (a === null) return invalid();
      if (!picked.length) { toast('Выбери хотя бы одну метку'); return false; }
      const st = from(), stops = [st ? posOf(st) : homePos(), ...picked.map(posOf)];
      if (stops.some((p, i) => i && C.dist(stops[i - 1], p) < 30)) { toast('Соседние точки ближе 30 м друг к другу'); return false; }
      const name = (st ? st.name + ' → ' : 'К метке ') + picked.map(x => x.name).join(' → ');
      return once(() => buildRoute(stops, a, back.on, name.slice(0, 60), [st, ...picked]));
    }, 'main']]);
}
/** Маршрут через stops в обход меток с радиусом, кроме except. */
async function buildRoute(stops, agl, wantBack, name, except = [], area = null) {
  const m = mission(), hp = stops[0], warn = [];
  if (!S.weather.manual && !(await fetchWeather(hp))) warn.push(S.weather.loaded ? 'Погоду обновить не удалось, взята прошлая.' : 'Погоды нет: ветер не учтён.');
  const w = S.weather, sp = S.craft.speed;
  if (area) { // площадь режем уже с учётом свежего ветра
    const line = C.snake(area.points, area.gap, area.course, zonesFor(except), hp);
    if (!line) { toast('Проходов больше 500: увеличь шаг'); return false; }
    if (!line.length) { toast('В площадь не помещается ни одного прохода: уменьши шаг или радиусы меток'); return false; }
    stops = [hp, ...line];
  }
  const ends = area ? [hp] : stops, wanted = zonesFor(except), z = C.fitZones(wanted, ends);
  const small = z.filter(x => x.reduced).map(x => x.name), dropped = wanted.filter(x => !z.some(y => y.lat === x.lat && y.lon === x.lon)).map(x => x.name);
  if (small.length + dropped.length) warn.push('Слишком близко к точкам маршрута, радиус облёта уменьшен: ' + [...small, ...dropped].join(', ') + '.');
  const path = [hp];
  for (const [i, to] of [...stops.slice(1), ...(wantBack ? [hp] : [])].entries()) {
    const at = i < stops.length - 1 ? stops[i] : stops[stops.length - 1];
    if (C.dist(at, to) < 1) continue;
    const leg = C.findPath(at, to, z, sp, w.wind, w.dir);
    if (!leg) { dialog('Маршрут не построен', [hint(blockedText())], [], 'Понятно'); return; }
    path.push(...leg.slice(1));
  }
  const { points, corners } = C.samplePath(path, Math.max(50, C.pathLength(path) / 6000)), ground = await elevations(points);
  if (!ground) warn.push('Рельефа нет: высота взята над Home, холмы не учтены.');
  const g = ground || points.map(() => m.home.alt), base = (g.low || g)[0], r = C.withAltitudes(points, corners, g, base, agl, sp + w.wind);
  const wps = [C.wp(22, r[0]), ...r.slice(1).map(x => C.wp(16, x))]; if (wantBack) wps.push(C.wp(20));
  const nm = newMission(name, { lat: hp[0], lon: hp[1], alt: base }, wps);
  S.missions.push(nm); S.active = nm.id; commit(); fit();
  const s = getStats();
  if (w.loaded && s.badge.level !== 'ok') warn.push('Погода: ' + s.badge.text + '.');
  if (s.range > 0 && s.reserve < 0) warn.push(`Дальности не хватает: нужно ${C.formatDist(s.round)}, расчётная ${C.formatDist(s.range)}.`);
  if (wps.length > 700) warn.push(`В миссии ${wps.length} точек: проверь, сколько принимает твой полётный контроллер.`);
  if (!wantBack) warn.push('В конце нет посадки и возврата: добавь LAND или RTL.');
  const line = t => h('div', {}, t);
  dialog(nm.name, [line(`Путь ${C.formatDist(s.total)}, время ${C.formatTime(s.time)}, точек ${wps.length}`), w.loaded && line(`Ветер ${Math.round(w.wind)} м/с, дует с ${C.formatAngle(w.dir, S.unit)}`),
    line(`Высота над Home от ${Math.min(...r.map(x => x.alt))} до ${Math.max(...r.map(x => x.alt))} м`), z.length > 0 && line('Обойдено меток: ' + z.length), g.low && line('Высоты встроенные, с запасом вверх'), ...warn.map(t => h('div', { class: 'warn' }, t))], [], 'Показать на карте');
}

// ── линейка ──
/** Нажатие на карту, метку, Home или точку, пока выбран циркуль или линейка. */
function toolTap(p) {
  if (mode === 'circle') circleTap(p);
  else if (mode === 'ruler') { ruler.push(p); drawMap(); drawAreaBar(); }
  else return false;
  return true;
}
function rulerStart() { if (mode === 'area') snakeStop(); circleStop(); mode = 'ruler'; ruler = []; if (innerWidth < 760) closePanel(); drawTop(); drawMap(); drawAreaBar(); toast('Линейка: нажимай точки по порядку. Можно на метки и Home'); }
function rulerStop() { if (mode !== 'ruler') return; mode = 'pan'; ruler = []; drawTop(); drawMap(); drawAreaBar(); }
function drawRuler() {
  const legs = L.layerGroup().addTo(shapes), line = L.polyline(ruler, { color: '#db2777', weight: 3, dashArray: '8 5', interactive: false }).addTo(shapes);
  const labels = () => {
    legs.clearLayers(); line.setLatLngs(ruler);
    ruler.slice(1).forEach((b, i) => { const a = ruler[i]; L.tooltip([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { permanent: true, direction: 'center', className: 'name', content: h('span', {}, `${C.formatDist(C.dist(a, b))} · ${C.formatAngle(C.bearing(a, b), S.unit)}`) }).addTo(legs); });
  };
  labels();
  ruler.forEach((p, i) => L.marker(p, { icon: icon(i + 1, '#db2777', 22), draggable: true, zIndexOffset: 3000 })
    .on('drag', e => { const q = latlng(e); ruler[i] = [q.lat, q.lon]; labels(); drawAreaBar(); }).on('dragend', drawMap).addTo(shapes));
}

// ── циркуль ──
/** Круг строим по точкам на сфере: на больших радиусах карта иначе искажает его. */
const ring = c => Array.from({ length: 180 }, (_, i) => C.dest([c.lat, c.lon], i * 2, c.r));
const circleText = c => `${C.formatDist(c.r)} · ${C.formatAngle(c.az, S.unit)}`;
function drawCircle(c) {
  const at = [c.lat, c.lon], line = L.polygon(ring(c), { smoothFactor: 0, color: c.color, weight: 3, fillOpacity: .04, interactive: false }).addTo(shapes);
  const leg = L.polyline([at, C.dest(at, c.az, c.r)], { color: c.color, weight: 2, dashArray: '4 5', interactive: false }).addTo(shapes);
  const open = () => toolTap(at) || circleDialog(c);
  const shape = () => { line.setLatLngs(ring(c)); leg.setLatLngs([[c.lat, c.lon], C.dest([c.lat, c.lon], c.az, c.r)]); };
  const end = tip(L.marker(C.dest(at, c.az, c.r), { icon: icon('', c.color, 18), draggable: true, zIndexOffset: 400 }), circleText(c));
  const center = L.marker(at, { icon: icon('+', c.color, 20), draggable: true, zIndexOffset: 300 });
  end.on('click', open).on('drag', e => {
    const p = latlng(e), to = [p.lat, p.lon], from = [c.lat, c.lon];
    c.r = Math.max(1, C.dist(from, to)); c.az = C.bearing(from, to); shape(); end.setTooltipContent(h('span', {}, circleText(c)));
  }).on('dragend', commit).addTo(shapes);
  center.on('click', open).on('drag', e => { Object.assign(c, latlng(e)); shape(); end.setLatLng(C.dest([c.lat, c.lon], c.az, c.r)); }).on('dragend', commit).addTo(shapes);
}
function circleStart() { if (mode === 'area') snakeStop(); rulerStop(); mode = 'circle'; pivot = null; if (innerWidth < 760) closePanel(); drawTop(); drawMap(); drawAreaBar(); toast('Циркуль: нажми, где центр. Можно на метку или Home'); }
function circleStop() { if (mode !== 'circle') return; mode = 'pan'; pivot = null; drawTop(); drawMap(); drawAreaBar(); }
function circleTap(p) {
  if (!pivot) { pivot = p; drawMap(); drawAreaBar(); return toast('Теперь нажми, до куда раскрыть'); }
  const d = C.dist(pivot, p); if (d < 1) return;
  const c = { uid: C.uid(), lat: pivot[0], lon: pivot[1], r: d, az: C.bearing(pivot, p), color: S.color };
  S.circles.push(c); circleStop(); commit(); toast('Радиус ' + circleText(c));
}
function circleDialog(c, fresh) {
  let color = c.color;
  const r = num('Радиус, м', Math.round(c.r), 1, 1000000), at = coordFields([['Центр', [c.lat, c.lon]]], true);
  dialog('Циркуль', [r.el, at.el, swatches(color, x => { color = x; }), hint('На карте тяни точку на краю, чтобы раскрыть шире, или + в центре, чтобы передвинуть. Подпись: радиус и азимут от центра на эту точку.')], [
    ...(fresh ? [] : [['Удалить', () => { S.circles = S.circles.filter(x => x !== c); commit(); }, 'bad']]),
    ['Сохранить', () => {
      const p = at.value(), v = r.value(); if (!p || v === null) return invalid();
      Object.assign(c, { lat: p[0][0], lon: p[0][1], color, r: v === Math.round(c.r) ? c.r : v });
      if (fresh) { c.uid = C.uid(); S.circles.push(c); }
      commit(); if (fresh) map.fitBounds(ring(c), { padding: [40, 60] });
    }, 'main']]);
}

// ── змейка ──
const drawBar = h('div', { id: 'drawbar', hidden: true });
document.body.append(drawBar);
function snakeStart() { circleStop(); rulerStop(); area = []; mode = 'area'; if (innerWidth < 760) closePanel(); drawTop(); drawMap(); drawAreaBar(); toast('Нажимай на карту: углы площади по кругу'); }
function snakeStop() { area = []; mode = 'pan'; drawTop(); drawMap(); drawAreaBar(); }
function drawAreaBar() {
  drawBar.hidden = !['area', 'circle', 'ruler'].includes(mode);
  if (mode === 'ruler') return drawBar.replaceChildren(h('button', { onclick: rulerStop }, 'Закрыть'), h('button', { disabled: !ruler.length, onclick: () => { ruler.pop(); drawMap(); drawAreaBar(); } }, '↶ Точка'),
    h('strong', { id: 'total' }, C.formatDist(C.pathLength(ruler))));
  if (mode === 'circle') return drawBar.replaceChildren(h('button', { onclick: circleStop }, 'Отмена'), h('button', { class: 'main', onclick: () => { const c = pivot || [map.getCenter().wrap().lat, map.getCenter().wrap().lng]; circleStop(); circleDialog({ lat: c[0], lon: c[1], r: 1000, az: 90, color: S.color }, true); } }, 'Ввести числом'));
  drawBar.replaceChildren(h('button', { onclick: snakeStop }, 'Отмена'), h('button', { disabled: !area.length, onclick: () => { area.pop(); drawMap(); drawAreaBar(); } }, '↶ Угол'),
    h('button', { class: 'main', disabled: area.length < 3, onclick: snakeDialog }, `Готово (${area.length})`));
}
function snakeDialog() {
  const pts = area.slice(), size = C.areaOf(pts), gap = num('Шаг между проходами, м', 50, 5, 5000, () => info()), agl = num('Высота над землёй, м', S.alt, 10, 1000), back = check('Вернуться к Home, тоже в обход', true);
  let course = C.longestSide(pts); const text = h('p', { class: 'read' });
  const dir = h('input', { value: C.formatAngle(course, S.unit), autocomplete: 'off', oninput: () => { const v = C.parseAngle(dir.value, S.unit); dir.classList.toggle('wrong', v === null); if (v !== null) course = v; info(v === null); } });
  const info = bad => {
    const g = gap.value(), line = g === null || bad === true ? null : C.snake(pts, g, course, zonesFor(), homePos());
    text.textContent = `Площадь ${size < 1e4 ? Math.round(size) + ' м²' : (size / 1e4).toFixed(1).replace('.', ',') + ' га'}` + (line && line.length ? `, путь внутри ${C.formatDist(C.pathLength(line))}` : g !== null && !line ? ', проходов больше 500: увеличь шаг' : '');
  };
  info();
  dialog('Змейка', [text, gap.el, field('Курс проходов', dir), hint('Сразу стоит вдоль самой длинной стороны: так меньше разворотов.'), agl.el, avoidHint(S.markers.filter(x => x.r > 0)), hint('Создаст новую миссию от Home, текущая сохранится. Рельеф и ветер подставятся сами.'), back.el], [
    ['Построить', async () => {
      const g = gap.value(), a = agl.value(); if (g === null || a === null || dir.classList.contains('wrong')) return invalid();
      const n = S.missions.filter(x => x.name.startsWith('Змейка')).length + 1;
      const ok = await once(() => buildRoute([homePos()], a, back.on, 'Змейка ' + n, [], { points: pts, gap: g, course }));
      if (ok !== false) snakeStop();
      return ok;
    }, 'main']]);
}

// ── график высот ──
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
const LOW = 20; // ниже этого над землёй — предупреждение
async function profileDialog() {
  const m = mission(), path = C.profilePath(m.home, m.wps);
  if (!path.legs.length) return toast('Поставь хотя бы одну точку маршрута');
  toast('Считаю рельеф…');
  const g = await elevations(path.points);
  if (!g) return dialog('График высот', [hint('Рельефа для этого места нет. Подключи интернет или скачай высоты Украины во вкладке ОФЛАЙН.')], [], 'Понятно');
  const p = C.profile(m.home, m.wps, path, g, g.low && g.low[0]), low = p.min && p.min.clear < LOW, m0 = v => Math.round(v) + ' м';
  const box = h('div', { class: 'chart' }), read = h('p', { class: 'read', 'aria-live': 'polite' });
  const idle = () => read.replaceChildren('Веди пальцем по графику');
  const draw = () => {
    const W = Math.max(280, box.clientWidth), H = Math.min(300, Math.max(170, innerHeight * 0.36)), L = 44, R = 12, T = 22, B = 24;
    const all = [...p.ground, ...p.flight.map(f => f.alt)], lo0 = Math.min(...all), hi0 = Math.max(...all), pad = Math.max(8, (hi0 - lo0) * 0.12), lo = lo0 - pad, hi = hi0 + pad;
    const X = d => L + d / p.total * (W - L - R), Y = a => T + (hi - a) / (hi - lo) * (H - T - B), pt = (d, a) => X(d).toFixed(1) + ',' + Y(a).toFixed(1);
    const root = svg('svg', { width: W, height: H, role: 'img', 'aria-label': `График высот: путь ${C.formatDist(p.total)}, наименьшая высота над землёй ${p.min ? m0(p.min.clear) : 'не определена'}` });
    const text = (x, y, t, a) => svg('text', { x, y, 'text-anchor': a, fill: '#94a3b8', 'font-size': 11 }, t);
    for (const v of C.ticks(lo, hi, 4)) root.append(svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: '#1e293b' }), text(L - 6, Y(v) + 4, v, 'end'));
    const km = p.total >= 2000;
    for (const v of C.ticks(0, km ? p.total / 1000 : p.total, 4)) { const x = X(km ? v * 1000 : v); root.append(text(x, H - 6, String(v).replace('.', ',') + (v ? km ? ' км' : ' м' : ''), v === 0 ? 'start' : x > W - 40 ? 'end' : 'middle')); }
    const edge = p.d.map((d, i) => pt(d, p.ground[i])).join(' ');
    root.append(svg('polygon', { points: `${X(0)},${H - B} ${edge} ${X(p.total)},${H - B}`, fill: '#b45309', 'fill-opacity': .35 }), svg('polyline', { points: edge, fill: 'none', stroke: '#b45309', 'stroke-width': 2 }));
    root.append(svg('polyline', { points: [pt(0, p.marks[0].alt), ...p.flight.map(f => pt(f.d, f.alt))].join(' '), fill: 'none', stroke: '#3987e5', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    let last = -99;
    for (const k of p.marks) {
      const x = X(k.d), y = Y(k.alt);
      root.append(svg('circle', { cx: x, cy: y, r: 4, fill: '#3987e5', stroke: '#0b1120', 'stroke-width': 2 }));
      if (x - last > 18) { root.append(svg('text', { x: C.clamp(x, L + 4, W - R - 4), y: y - 9, 'text-anchor': 'middle', fill: '#e2e8f0', 'font-size': 11 }, k.label)); last = x; }
    }
    if (low) { const x = X(p.min.d), y = Y(C.flightAt(p.flight, p.min.d)); root.append(svg('circle', { cx: x, cy: y, r: 9, fill: 'none', stroke: '#ef4444', 'stroke-width': 2 })); }
    const cursor = svg('g', { visibility: 'hidden' }, svg('line', { y1: T, y2: H - B, stroke: '#e2e8f0', 'stroke-dasharray': '3 3' }), svg('circle', { r: 5, fill: '#3987e5', stroke: '#fff', 'stroke-width': 2 }), svg('circle', { r: 4, fill: '#b45309', stroke: '#fff', 'stroke-width': 2 }));
    root.append(cursor);
    const scrub = e => {
      const d = C.clamp((e.clientX - root.getBoundingClientRect().left - L) / (W - L - R), 0, 1) * p.total;
      let i = 0; while (i < p.d.length - 2 && p.d[i + 1] < d) i++;
      const t = p.d[i + 1] > p.d[i] ? C.clamp((d - p.d[i]) / (p.d[i + 1] - p.d[i]), 0, 1) : 0, gr = p.ground[i] + (p.ground[i + 1] - p.ground[i]) * t, f = C.flightAt(p.flight, d);
      cursor.setAttribute('visibility', 'visible'); cursor.children[0].setAttribute('x1', X(d)); cursor.children[0].setAttribute('x2', X(d));
      [[1, f], [2, gr]].forEach(([k, v]) => { cursor.children[k].setAttribute('cx', X(d)); cursor.children[k].setAttribute('cy', Y(v)); });
      read.replaceChildren(h('b', {}, `${m0(f - gr)} над землёй`), ` · ${C.formatDist(d)} · борт ${m0(f)} · земля ${m0(gr)}`);
    };
    root.addEventListener('pointerdown', scrub); root.addEventListener('pointermove', scrub);
    root.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { cursor.setAttribute('visibility', 'hidden'); idle(); } });
    box.replaceChildren(root);
  };
  const dlg = dialog('График высот', [
    h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'background:#3987e5' }), 'Борт'), h('span', {}, h('i', { style: 'background:#b45309' }), 'Земля'), h('span', { class: 'dim' }, 'м над морем')), box, read,
    p.min && h('div', { class: p.min.clear < 10 ? 'err' : low ? 'warn' : '' }, `${low ? '⚠ ' : ''}Ниже всего: ${m0(p.min.clear)} над землёй на ${C.formatDist(p.min.d)}`),
    g.low && hint('Высоты встроенные, земля показана с запасом вверх.'), hint('Деревья, здания и провода не показаны. RTL нарисован на высоте последней точки: настоящую задаёт RTL_ALT на борту.'),
    h('details', {}, h('summary', {}, 'Таблица по точкам'), h('table', {}, h('tr', {}, ['Точка', 'Путь', 'Борт', 'Земля', 'Над землёй'].map(t => h('th', {}, t))),
      p.marks.map(k => h('tr', {}, [k.label, C.formatDist(k.d), m0(k.alt), m0(k.ground), m0(k.alt - k.ground)].map(t => h('td', {}, t))))))], [], 'Закрыть');
  dlg.classList.add('wide'); idle(); draw();
  addEventListener('resize', draw); dlg.addEventListener('close', () => removeEventListener('resize', draw));
}

// ── погода и рельеф ──
async function getJson(url) { const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function fetchWeather(p) {
  try {
    const c = (await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${p[0].toFixed(3)}&longitude=${p[1].toFixed(3)}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms`)).current;
    S.weather = { loaded: true, wind: c.wind_speed_10m, dir: c.wind_direction_10m, temp: c.temperature_2m, hum: c.relative_humidity_2m };
    save(); return true;
  } catch (e) { return false; }
}
// Плитки высот остаются в браузере навсегда и второй раз не качаются
const demMem = new Map(), demUrl = t => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${C.DZ}/${t[0]}/${t[1]}.png`;
async function demBlob(t) {
  const url = demUrl(t), store = 'caches' in window ? await caches.open('map2-dem').catch(() => null) : null, hit = store && await store.match(url);
  if (hit) return hit.blob();
  const r = await fetch(url, { signal: AbortSignal.timeout(pack ? 6000 : 20000) }); // есть встроенные высоты — долго не ждём
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (store) await store.put(url, r.clone()).catch(() => {});
  return r.blob();
}
async function demData(t) {
  const key = t.join('/');
  if (!demMem.has(key)) {
    const bmp = await createImageBitmap(await demBlob(t), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = h('canvas', { width: 256, height: 256 }), x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) out[i] = C.demDecode(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    if (demMem.size > 40) demMem.delete(demMem.keys().next().value);
    demMem.set(key, out);
  }
  return demMem.get(key);
}
// Высоты всей Украины одним файлом: качаются один раз и остаются на устройстве
const PACK_URL = 'dem/ua.bin';
let pack = null, packText = 'Высоты Украины: ещё не скачаны', packLoading = false;
const showPack = t => { packText = t; const e = $('#pack'); if (e) e.textContent = t; };
async function openPack(blob) {
  const head = new DataView(await blob.slice(0, 8).arrayBuffer()), size = head.getUint32(4, true);
  if (head.getUint32(0) !== 0x4d324431) throw new Error('не тот файл');
  const meta = JSON.parse(await blob.slice(8, 8 + size).text());
  const end = Math.max(...Object.values(meta.blocks).map(b => b[0] + b[1])) + 8 + size;
  if (blob.size !== end) throw new Error('файл скачан не полностью');
  pack = { blob, from: 8 + size, blocks: meta.blocks, mem: new Map() };
  showPack(`Высоты Украины на устройстве, ${Math.round(blob.size / 1e6)} МБ. Маршруты считаются без сети.`);
}
async function loadPack(force) {
  if (pack || packLoading) return;
  packLoading = true;
  try {
    const store = await caches.open('map2-ua'), hit = await store.match(PACK_URL);
    if (hit) { try { return await openPack(await hit.blob()); } catch (e) { await store.delete(PACK_URL); } }
    if (!force && navigator.connection && navigator.connection.saveData) return showPack('Высоты Украины не скачаны: включена экономия трафика');
    const r = await fetch(PACK_URL);
    if (!r.ok) return showPack('Высоты Украины пока недоступны');
    const total = +r.headers.get('content-length'), rd = r.body.getReader(), parts = [];
    for (let got = 0; ;) {
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); got += value.length;
      showPack(`Качаю высоты Украины: ${(got / 1e6).toFixed(1)}${total ? ' из ' + (total / 1e6).toFixed(1) : ''} МБ`);
    }
    const blob = new Blob(parts);
    await openPack(blob);
    await store.put(PACK_URL, new Response(blob)).catch(() => showPack('Высоты Украины скачаны, но браузер не дал их сохранить'));
  } catch (e) { if (!pack) showPack('Высоты Украины скачать не удалось, проверь сеть'); } finally { packLoading = false; }
}
// Карта Украины: векторная, тоже качается один раз
let mapText = 'Карта Украины: ещё не скачана', mapLoading = false, mapWaits = false;
const showMap = t => { mapText = t; const e = $('#uamap'); if (e) e.textContent = t; };
class BlobSource {
  constructor(blob) { this.blob = blob; }
  getKey() { return 'ua'; }
  async getBytes(from, length) { return { data: await this.blob.slice(from, from + length).arrayBuffer() }; }
}
async function openMap(meta, blobs) {
  const blob = new Blob(blobs);
  if (blob.size !== meta.size) throw new Error('карта скачана не полностью');
  const source = new OfflineMap.PMTiles(new BlobSource(blob)); await source.getHeader();
  offlineMap = { source, zoom: meta.zoom }; mapWaits = false;
  showMap(`Карта Украины на устройстве, ${Math.round(meta.size / 1e6)} МБ. Слой «Офлайн».`);
  if (wantOffline || !navigator.onLine || shownLayer === 'ua') setLayer('ua', S.layer === 'ua' || wantOffline);
  drawTop(); drawPanel();
}
const onCellular = () => { const c = navigator.connection; return !!c && (c.saveData || c.type === 'cellular'); };
async function loadMap(force) {
  if (mapLoading) return;
  mapLoading = true;
  try {
    const store = await caches.open('map2-ua'), saved = await store.match('map/ua.json').then(r => r && r.json());
    if (saved && !offlineMap) {
      const hits = await Promise.all(saved.parts.map(p => store.match('map/' + p)));
      if (hits.every(Boolean)) await openMap(saved, await Promise.all(hits.map(x => x.blob())));
    }
    const m = await fetch('map/ua.json', { cache: 'no-cache' }).catch(e => { if (offlineMap) return null; throw e; });
    if (!m || !m.ok) { if (!offlineMap) showMap('Карта Украины пока недоступна'); return; }
    const meta = await m.json(), mb = Math.round(meta.size / 1e6);
    if (offlineMap && saved.parts.join() === meta.parts.join() && saved.size === meta.size) return;
    if (!force && onCellular()) { mapWaits = true; showMap(`${offlineMap ? 'Есть новая карта Украины' : 'Карта Украины'}, ${mb} МБ: мобильный интернет, поэтому ждёт твоего нажатия`); return; }
    const blobs = [];
    let got = 0;
    for (const p of meta.parts) {
      const hit = await store.match('map/' + p); // уже скачанную часть второй раз не берём
      if (hit) { const b = await hit.blob(); blobs.push(b); got += b.size; continue; }
      const r = await fetch('map/' + p); if (!r.ok) throw new Error('HTTP ' + r.status);
      const rd = r.body.getReader(), chunks = [];
      for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; showMap(`Качаю карту Украины: ${Math.round(got / 1e6)} из ${mb} МБ`); }
      const b = new Blob(chunks); blobs.push(b); await store.put('map/' + p, new Response(b));
    }
    await openMap(meta, blobs);
    await store.put('map/ua.json', new Response(JSON.stringify(meta)));
    if (saved) for (const p of saved.parts) if (!meta.parts.includes(p)) await store.delete('map/' + p); // старую карту убираем только после новой
    toast('Карта Украины скачана');
  } catch (e) {
    showMap(e.name === 'QuotaExceededError' ? 'Для карты Украины не хватает места на устройстве' : 'Карту Украины скачать не удалось, проверь сеть и нажми ещё раз'); mapWaits = true;
  } finally { mapLoading = false; drawPanel(); }
}
addEventListener('offline', () => { if (offlineMap && shownLayer !== 'ua') { setLayer('ua', false); drawTop(); toast('Сети нет: показываю офлайн-карту'); } });
/** Верхние высоты клеток, в .low — нижние; null — файла нет или место за его границей. */
async function packHeights(points) {
  if (!pack) return null;
  const cells = points.map(p => C.packCell(p[0], p[1]));
  for (const key of new Set(cells.map(c => c[0]))) {
    if (pack.mem.has(key)) continue;
    const b = pack.blocks[key]; if (!b) return null;
    const raw = pack.blob.slice(pack.from + b[0], pack.from + b[0] + b[1]).stream().pipeThrough(new DecompressionStream('deflate'));
    pack.mem.set(key, C.packDecode(new Uint8Array(await new Response(raw).arrayBuffer())));
  }
  // Источник усредняет вершины, поэтому на неровных местах добавляем запас: треть перепада внутри клетки
  const out = cells.map(([k, i]) => { const b = pack.mem.get(k); return b.top[i] + (b.top[i] - b.low[i]) * 0.33; });
  out.low = cells.map(([k, i]) => pack.mem.get(k).low[i]);
  if (pack.mem.size > 60) pack.mem.clear();
  return out;
}
async function elevations(points) {
  try {
    const tiles = new Map(points.map(p => { const t = C.demTile(p[0], p[1]); return [t.join('/'), t]; })), data = new Map();
    await Promise.all([...tiles].map(async ([k, t]) => data.set(k, await demData(t))));
    return points.map(p => { const t = C.demTile(p[0], p[1]); return C.demSample(data.get(t.join('/')), t, p[0], p[1]); });
  } catch (e) {
    const own = await packHeights(points).catch(() => null);
    if (own) return own;
    if (points.length > 500) return null;
    try { // запасной источник, до 100 точек за раз
      const out = [];
      for (let i = 0; i < points.length; i += 100) {
        const q = points.slice(i, i + 100);
        out.push(...(await getJson(`https://api.open-meteo.com/v1/elevation?latitude=${q.map(p => p[0].toFixed(5))}&longitude=${q.map(p => p[1].toFixed(5))}`)).elevation);
      }
      return out.length === points.length && out.every(Number.isFinite) ? out : null;
    } catch (e2) { return null; }
  }
}
async function refreshHomeAlt() {
  const m = mission(), at = homePos(), g = await elevations([at]);
  if (g && m.home.lat === at[0] && m.home.lon === at[1]) { m.home.alt = Math.round((g.low ? (g[0] + g.low[0]) / 2 : g[0]) * 10) / 10; commit(); }
}
async function downloadDem() {
  if (demText.startsWith('Скачиваю')) return;
  const tiles = C.demTilesAround(homePos(), 30); let done = 0, next = 0;
  const show = t => { demText = t; const e = $('#dem'); if (e) e.textContent = t; };
  show(`Скачиваю: 0 из ${tiles.length}`);
  await Promise.all([0, 1, 2, 3].map(async () => { while (next < tiles.length) { const t = tiles[next++]; try { await demBlob(t); show(`Скачиваю: ${++done} из ${tiles.length}`); } catch (e) { /* посчитаем как нескачанную */ } } }));
  show(done === tiles.length ? 'Готово: рельеф 30 км вокруг Home сохранён' : `Скачано ${done} из ${tiles.length}. Проверь сеть и нажми ещё раз`);
}

// ── моя позиция и компас ──
function locate() {
  if (!navigator.geolocation) return toast('Браузер не даёт геолокацию');
  toast('Ищу спутники, до 30 секунд…');
  navigator.geolocation.getCurrentPosition(p => {
    me = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; map.setView([me.lat, me.lon], Math.max(16, map.getZoom())); drawMap(); positionDialog();
  }, e => toast(e.code === 1 ? 'Нет разрешения на геолокацию' : 'Позиция не найдена: включи геолокацию и выйди под открытое небо'), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function positionDialog() {
  const go = f => () => { f(); commit(); refreshHomeAlt(); };
  dialog('Моя позиция', [h('div', {}, C.formatCoord([me.lat, me.lon], S.fmt)), h('div', { class: me.acc > 30 ? 'warn' : 'dim' }, `Точность ±${Math.round(me.acc)} м`)], [
    ['Сохранить метку', () => { S.markers.push({ uid: C.uid(), lat: me.lat, lon: me.lon, name: 'Моя позиция', color: '#0284c7', r: 0, locked: false }); commit(); }],
    ['Новая миссия отсюда', go(() => { const m = newMission('Миссия ' + (S.missions.length + 1), { lat: me.lat, lon: me.lon, alt: mission().home.alt }); S.missions.push(m); S.active = m.id; })],
    ['Перенести Home сюда', go(() => Object.assign(mission().home, { lat: me.lat, lon: me.lon })), 'main']], 'Закрыть');
}
const compassEvent = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
let lastCompass = 0;
function onCompass(e) {
  const raw = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null);
  if (raw === null || Date.now() - lastCompass < 200) return;
  lastCompass = Date.now();
  // Датчик даёт магнитный азимут, луч строим от истинного севера
  S.az = C.mod(raw + (screen.orientation ? screen.orientation.angle : 0) + magneticDeclination(...homePos()), 360);
  drawStatus(); drawMap(); const el = $('#az'); if (el) el.textContent = C.formatAngle(S.az, S.unit);
}
async function toggleCompass() {
  if (compassOn) { removeEventListener(compassEvent, onCompass); compassOn = false; save(); return drawPanel(); }
  try { if (window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') return toast('Нет разрешения на компас'); } catch (e) { return toast('Нет разрешения на компас'); }
  addEventListener(compassEvent, onCompass); compassOn = true; lastCompass = 0; drawPanel();
  setTimeout(() => { if (compassOn && !lastCompass) { toast('Компас в этом устройстве не отвечает'); toggleCompass(); } }, 3000);
}

// ── файлы ──
const picker = h('input', { type: 'file', style: 'display:none', onchange: async () => {
  const f = picker.files[0]; picker.value = ''; if (!f) return;
  const r = C.parseFile(await f.text(), mission().home);
  if (r.error) return dialog('Файл не открыт', [hint(r.error)], [], 'Понятно');
  const m = newMission(f.name.replace(/\.(waypoints|txt)$/i, '') || 'Из файла', r.home, r.wps);
  S.missions.push(m); S.active = m.id; commit(); fit(); toast(`Открыто точек: ${r.wps.length}` + (r.skipped ? `, пропущено строк: ${r.skipped}` : ''));
} });
document.body.append(picker);
function saveFile() {
  const m = mission(), url = URL.createObjectURL(new Blob([C.buildFile(m.home, m.wps)], { type: 'application/octet-stream' }));
  h('a', { href: url, download: (m.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'mission') + '.waypoints' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ── установка ──
let installEvent = null;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
addEventListener('appinstalled', () => { installEvent = null; toast('Приложение установлено'); drawPanel(); });
async function install() {
  if (installEvent) { const e = installEvent; installEvent = null; await e.prompt(); return; }
  dialog('Установить приложение', [hint(/iPhone|iPad/.test(navigator.userAgent) ? 'В Safari нажми «Поделиться» → «На экран Домой».' : 'В меню браузера ⋮ выбери «Добавить на главный экран» → «Установить».')], [], 'Понятно');
}

// ── меню ──
const TABS = { mission: 'МИССИЯ', markers: 'МЕТКИ', weather: 'ПОГОДА', compass: 'КОМПАС', offline: 'ОФЛАЙН' };
function openTab(t) { tab = t; $('#panel').hidden = false; drawPanel(true); }
function closePanel() { $('#panel').hidden = true; }
function drawPanel(top) {
  const p = $('#panel'); if (p.hidden) return;
  const old = p.querySelector('.body'), y = old && !top ? old.scrollTop : 0, body = h('div', { class: 'body' }, PANELS[tab]());
  p.replaceChildren(h('div', { class: 'tabs' }, Object.entries(TABS).map(([k, v]) => btn(v, () => openTab(k), k === tab ? 'on' : '')), h('button', { onclick: closePanel, 'aria-label': 'Закрыть' }, '✕')), body);
  body.scrollTop = y;
}
const go = (lat, lon) => { if (innerWidth < 760) closePanel(); map.setView([lat, lon], Math.max(15, map.getZoom())); };
const move = (i, d) => { const a = mission().wps.slice(), j = i + d; if (!a[j]) return; [a[i], a[j]] = [a[j], a[i]]; setWps(a); };
const PANELS = {
  mission() {
    const m = mission(), s = getStats(), acts = C.actionsAt(m.wps);
    const sel = h('select', { onchange: () => { S.active = sel.value; commit(); fit(); } }, S.missions.map(x => h('option', { value: x.id, selected: x.id === m.id }, x.name)));
    const alt = num('Высота новых точек, м', S.alt, 1, 9000, v => { if (v !== null) { S.alt = v; save(); } });
    const rename = () => { const i = h('input', { value: m.name, maxLength: 60 }); dialog('Название миссии', [i], [['Сохранить', () => { m.name = i.value.trim() || m.name; commit(); }, 'main']]); };
    return [!installed() && btn('Установить приложение', install, 'main'), field('Миссия', sel),
      h('div', { class: 'wrap' }, btn('Новая', () => { const n = newMission('Миссия ' + (S.missions.length + 1), m.home); S.missions.push(n); S.active = n.id; commit(); }), btn('Имя', rename),
        btn('Удалить', () => confirmBox('Удалить миссию?', `«${m.name}» пропадёт без возможности вернуть.`, 'Удалить', () => { S.missions = S.missions.filter(x => x !== m); if (!S.missions.length) S.missions.push(newMission('Миссия 1', m.home)); S.active = S.missions[0].id; commit(); fit(); }), 'bad')),
      h('div', { class: 'row' }, btn('Открыть файл', () => picker.click()), btn('Сохранить файл', saveFile)), hint('Файлы .waypoints открываются в Mission Planner и в приложении Map2.'),
      h('div', { class: 'row' }, btn('Маршрут по меткам', () => routeDialog()), btn('Маршрут A → B', abDialog)), h('div', { class: 'row' }, btn('Змейка', snakeStart), btn('График высот', profileDialog)),
      s.total > 0 && h('div', {}, `Путь ${C.formatDist(s.total)} · ${C.formatTime(s.time)}`, h('br'), s.range ? h('span', { class: s.reserve < 0 ? 'err' : 'dim' }, `Дальность ${C.formatDist(s.range)}, запас ${s.reserve < 0 ? '−' : ''}${C.formatDist(Math.abs(s.reserve))}`) : h('span', { class: 'err' }, 'Погода не позволяет лететь')),
      h('h3', {}, 'НОВЫЕ ТОЧКИ'), chips({ 3: 'Над Home', 0: 'Над морем', 10: 'Над землёй' }, S.frame, k => { S.frame = +k; commit(); }), alt.el,
      h('h3', {}, `МАРШРУТ (${m.wps.length})`),
      h('div', { class: 'item' }, h('span', { class: 'num', style: 'background:#16a34a' }, 'H'), h('div', { onclick: homeDialog }, 'Home', h('small', {}, `${Math.round(m.home.alt)} м над морем`)), btn('Где', () => go(m.home.lat, m.home.lon))),
      m.wps.map((w, i) => h('div', { class: 'item' + (C.hasPos(w) || w.cmd === 20 ? '' : ' sub') }, h('span', { class: 'num', style: 'background:' + C.cmdColor(w.cmd) }, i + 1),
        h('div', { onclick: () => wpDialog(w) }, C.cmdName(w.cmd), (acts.get(i) || []).length > 0 && h('b', { class: 'count' }, acts.get(i).length), h('small', {}, C.hasCoords(w.cmd) ? `${Math.round(w.alt)} м ${{ 0: 'над морем', 10: 'над землёй' }[w.frame] || 'над Home'}` : (C.CMDS[w.cmd] || [])[3] || '')),
        h('button', { onclick: () => move(i, -1), disabled: !i, 'aria-label': 'Выше' }, '↑'), h('button', { onclick: () => move(i, 1), disabled: i === m.wps.length - 1, 'aria-label': 'Ниже' }, '↓'))),
      h('div', { class: 'wrap' }, btn('+ Команда', () => addAction(null, 178)), btn('+ RTL', () => setWps([...m.wps, C.wp(20)])),
        m.wps.length > 0 && btn('Очистить', () => confirmBox('Очистить маршрут?', 'Все точки этой миссии будут удалены.', 'Очистить', () => setWps([])), 'bad'))];
  },
  markers() {
    const hp = homePos();
    return [h('span', { class: 'dim' }, 'Цвет новых меток'), swatches(S.color, c => { S.color = c; save(); }),
      btn('+ Метка по координатам', () => { const c = map.getCenter().wrap(), f = coordFields([['Где', [c.lat, c.lng]]]), n = h('input', { value: nextMarkerName(), maxLength: 60 });
        dialog('Новая метка', [field('Название', n), f.el], [['Добавить', () => { const p = f.value(); if (!p) return invalid(); S.markers.push({ uid: C.uid(), lat: p[0][0], lon: p[0][1], name: n.value.trim() || 'Метка', color: S.color, r: 0, locked: false }); commit(); map.panTo(p[0]); }, 'main']]); }),
      hint('Азимут — от Home на метку, обратный — с метки на Home, от истинного севера.'),
      S.markers.map(k => { const b = C.bearing(hp, [k.lat, k.lon]);
        return h('div', { class: 'item' }, h('span', { class: 'num', style: 'background:' + k.color }, k.color === '#ef4444' ? '!' : ''),
          h('div', { onclick: () => markerDialog(k) }, k.name, h('small', {}, `Аз ${C.formatAngle(b, S.unit)} · обр ${C.formatAngle(b + 180, S.unit)} · ${C.formatDist(C.dist(hp, [k.lat, k.lon]))}` + (k.r > 0 ? ` · облёт ${k.r} м` : ''))), btn('Где', () => go(k.lat, k.lon))); }),
      h('h3', {}, 'ЦИРКУЛЬ'), btn('+ Круг', circleStart),
      S.circles.map(c => h('div', { class: 'item' }, h('span', { class: 'num', style: 'background:' + c.color }, '○'), h('div', { onclick: () => circleDialog(c) }, C.formatDist(c.r), h('small', {}, C.formatCoord([c.lat, c.lon], S.fmt))),
        btn('Где', () => { if (innerWidth < 760) closePanel(); map.fitBounds(ring(c), { padding: [40, 60] }); }))),
      S.circles.length > 1 && btn('Удалить все круги', () => confirmBox('Удалить все круги?', 'Вернуть их будет нельзя.', 'Удалить', () => { S.circles = []; commit(); }), 'bad'),
      S.markers.length > 0 && btn('Удалить все метки', () => confirmBox('Удалить все метки?', 'Вернуть их будет нельзя.', 'Удалить', () => { S.markers = []; commit(); }), 'bad')];
  },
  weather() {
    const w = S.weather, c = S.craft;
    const set = k => v => { if (v === null) return; S.weather = { ...S.weather, [k]: v, loaded: true, manual: true }; save(); drawStatus(); };
    const setC = k => v => { if (v === null) return; c[k] = v; save(); drawStatus(); };
    return [btn('Загрузить погоду у Home', async () => { toast(await fetchWeather(homePos()) ? 'Погода обновлена' : 'Погоду загрузить не удалось'); render(); }, 'main'),
      hint(w.manual ? 'Введено вручную. Маршруты берут эти числа.' : w.loaded ? 'Текущая погода, Open-Meteo.' : 'Погода не загружена. Можно ввести вручную.'),
      h('div', { class: 'row' }, num('Ветер, м/с', w.wind, 0, 60, set('wind')).el, num('Дует с, °', Math.round(w.dir), 0, 360, set('dir')).el),
      h('div', { class: 'row' }, num('Температура, °C', w.temp, -60, 60, set('temp')).el, num('Влажность, %', w.hum, 0, 100, set('hum')).el),
      h('h3', {}, 'БОРТ'), h('div', { class: 'row' }, num('Скорость, м/с', c.speed, 1, 100, setC('speed')).el, num('Дальность, км', c.range, 1, 1000, setC('range')).el), num('Нагрузка, %', c.payload, 0, 100, setC('payload')).el,
      hint('Дальность — сколько борт пролетает в штиль без нагрузки.')];
  },
  offline() {
    return [h('h3', {}, 'КАРТА'), h('p', { class: 'hint', id: 'uamap' }, mapText), (!offlineMap || mapWaits) && btn('Скачать карту Украины', () => loadMap(true), mapWaits ? 'main' : ''),
      hint('Дороги, населённые пункты, вода, леса. Включается сама, когда пропадает сеть. Спутник без сети виден только там, где ты его уже смотрел.'),
      h('h3', {}, 'ВЫСОТЫ'), h('p', { class: 'hint', id: 'pack' }, packText), !pack && btn('Скачать высоты Украины', () => loadPack(true)), btn('Точные высоты 30 км вокруг Home', downloadDem),
      h('p', { class: 'hint', id: 'dem' }, demText || 'Около 10 МБ. С ними высота Home и маршрут точнее. Источник: Terrain Tiles (Mapzen, SRTM, USGS и другие).')];
  },
  compass() {
    const exact = h('input', { placeholder: S.unit === 'mil60' ? 'Например 36-00' : 'Число', autocomplete: 'off', oninput: () => exact.classList.toggle('wrong', C.parseAngle(exact.value, S.unit) === null) });
    const ray = h('input', { type: 'checkbox', checked: S.ray, onchange: () => { S.ray = ray.checked; save(); drawMap(); } });
    return [chips(C.UNITS, S.unit, k => { S.unit = k; commit(); }), hint('60-00 — советская буссоль и компас, 6400 — НАТО.'),
      h('div', { id: 'az', class: 'warn', style: 'font-size:34px;text-align:center' }, C.formatAngle(S.az, S.unit)),
      btn(compassOn ? 'Остановить компас' : 'Взять с компаса', toggleCompass, compassOn ? 'on' : ''),
      h('input', { type: 'range', min: 0, max: 359, value: Math.round(S.az) % 360, 'aria-label': 'Азимут', disabled: compassOn, oninput: e => { S.az = +e.target.value; $('#az').textContent = C.formatAngle(S.az, S.unit); drawStatus(); if (S.ray) drawMap(); }, onchange: save }),
      h('div', { class: 'row' }, exact, btn('Задать', () => { const v = C.parseAngle(exact.value, S.unit); if (v === null) return toast('Не понял число'); S.az = v; commit(); })),
      h('label', { class: 'check' }, ray, h('span', {}, 'Луч от Home на карте')), hint(`Отсчёт от истинного севера. Магнитное склонение у Home ${magneticDeclination(...homePos()).toFixed(1).replace('.', ',')}°, для компаса уже учтено.`)];
  },
};

const wantOffline = S.layer === 'ua';
fit(); setLayer(S.layer, !wantOffline); render();
addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('dialog')) closePanel(); });
// ── само обновление ──
// Новая версия проверяется при запуске, при возвращении в приложение и раз в полчаса
if ('serviceWorker' in navigator && isSecureContext) {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  let ready = false;
  const apply = () => { // не перезагружаем посреди ввода и скачивания
    if (!ready || ['area', 'circle', 'ruler'].includes(mode) || document.querySelector('dialog') || mapLoading || packLoading || busy || demText.startsWith('Скачиваю') || /INPUT|SELECT/.test(document.activeElement.tagName)) return;
    ready = false;
    const c = map.getCenter();
    try { sessionStorage.setItem('map2-view', JSON.stringify([c.lat, c.lng, map.getZoom()])); } catch (e) { /* не страшно, откроется весь маршрут */ }
    location.reload();
  };
  sw.addEventListener('controllerchange', () => { if (had) { ready = true; apply(); } });
  setInterval(apply, 3000);
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    addEventListener('online', check);
    setInterval(check, 30 * 60000);
  }).catch(() => {});
}
try {
  const v = JSON.parse(sessionStorage.getItem('map2-view'));
  if (v) { sessionStorage.removeItem('map2-view'); map.setView([v[0], v[1]], v[2]); toast('Приложение обновлено'); }
} catch (e) { /* обычный запуск */ }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
loadPack().then(() => loadMap());
