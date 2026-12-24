
https://axiles126.github.io/map2-web/

# Map2 Web

Планировщик миссий ArduPilot в браузере, без установки и без сервера.

- Карты OSM, спутник Esri, OpenTopoMap. Просмотренные места OSM и спутника открываются без сети.
- Точки маршрута, метки с радиусом облёта, маршрут к метке с учётом ветра и рельефа, маршрут A → B.
- Координаты: градусы, градусы-минуты-секунды, MGRS. Углы: градусы, 60-00, 6400.
- Файлы `.waypoints` совместимы с Mission Planner.

Миссии и метки хранятся только в браузере на твоём устройстве.

Проверка: `node --test test/core.test.js` и `python3 test/ui.py`.

Используются Leaflet (BSD-2) и geomagnetism (Apache-2.0). Погода: Open-Meteo. Рельеф: Terrain Tiles (Mapzen, SRTM, USGS и другие).
