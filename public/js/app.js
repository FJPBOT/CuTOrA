(function () {
    'use strict';

    var TILE_VERSION = '1.26.0';
    var MERC_R = 6378137;
    var MERC_MAX = MERC_R * Math.PI;
    var MERC_SIZE = MERC_MAX * 2;

    var MAP_CONFIGS = {
        chernarus: {
            name: 'Chernarus',
            size: 15360,
            mapCoverage: 0.9644165039,
            flipYAxis: true,
            fitBounds: [[-82, -178], [84, 160]],
            citiesFile: '/data/chernarus-cities.json',
            tiles: {
                topo: 'https://maps.izurvive.com/maps/ChernarusPlus-Top/' + TILE_VERSION + '/tiles/{z}/{x}/{y}.webp',
                sat: 'https://maps.izurvive.com/maps/ChernarusPlus-Sat/' + TILE_VERSION + '/tiles/{z}/{x}/{y}.webp'
            }
        },
        livonia: {
            name: 'Livonia',
            size: 12800,
            mapCoverage: 1.0,
            flipYAxis: false,
            fitBounds: [[-84, -165], [84, 168]],
            citiesFile: '/data/livonia-cities.json',
            tiles: {
                topo: 'https://maps.izurvive.com/maps/Livonia-Top/' + TILE_VERSION + '/tiles/{z}/{x}/{y}.webp',
                sat: 'https://maps.izurvive.com/maps/Livonia-Sat/' + TILE_VERSION + '/tiles/{z}/{x}/{y}.webp'
            }
        }
    };

    var PLAYER_COLORS = [
        '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4',
        '#42d4f4', '#f032e6', '#bfef45', '#fabed4', '#469990'
    ];

    var accessKey = '';
    var currentMapId = 'chernarus';
    var currentView = 'topo';
    var playerName = localStorage.getItem('cutora_name') || '';
    var playerColor = '';
    var myGps = { x: 0, y: 0 };

    var map = null;
    var currentTileLayer = null;
    var mode = 'normal';
    var drawingLinePoints = [];
    var drawingLine = null;
    var rightDragging = false;
    var rightDragStart = null;

    var playerLayerGroup = null;
    var markerLayerGroup = null;
    var lineLayerGroup = null;
    var cityLayerGroup = null;
    var coordLabelLayerGroup = null;

    function cfgNow() {
        return MAP_CONFIGS[currentMapId];
    }

    function gameToLatLng(loc1, loc2) {
        var c = cfgNow();
        var k = c.size / (MERC_SIZE * c.mapCoverage);
        var d = MERC_MAX * k;
        var mercX = (loc1 - d) / k;
        var mercY = (loc2 - d) / k;
        var deg = 180 / Math.PI;
        var lat = (2 * Math.atan(Math.exp(mercY / MERC_R)) - Math.PI / 2) * deg;
        var lng = mercX / MERC_R * deg;
        return L.latLng(lat, lng);
    }

    function latLngToGame(latlng) {
        var c = cfgNow();
        var k = c.size / (MERC_SIZE * c.mapCoverage);
        var d = MERC_MAX * k;
        var rad = Math.PI / 180;
        var mercX = MERC_R * latlng.lng * rad;
        var sinLat = Math.sin(latlng.lat * rad);
        var mercY = MERC_R * Math.log((1 + sinLat) / (1 - sinLat)) / 2;
        return {
            loc1: mercX * k + d,
            loc2: mercY * k + d
        };
    }

    function gpsToLatLng(gpsX, gpsY) {
        var c = cfgNow();
        var loc1 = parseFloat(gpsX) * 100;
        var loc2 = parseFloat(gpsY) * 100;
        if (c.flipYAxis) {
            loc2 = c.size - loc2;
        }
        return gameToLatLng(loc1, loc2);
    }

    function latLngToGps(latlng) {
        var c = cfgNow();
        var game = latLngToGame(latlng);
        var gpsX = game.loc1 / 100;
        var gpsY;
        if (c.flipYAxis) {
            gpsY = (c.size - game.loc2) / 100;
        } else {
            gpsY = game.loc2 / 100;
        }
        return {
            x: Math.max(0, gpsX).toFixed(1),
            y: Math.max(0, gpsY).toFixed(1)
        };
    }

    function distMeters(a, b) {
        var c = cfgNow();
        var loc1a = parseFloat(a.x) * 100;
        var loc2a = parseFloat(a.y) * 100;
        var loc1b = parseFloat(b.x) * 100;
        var loc2b = parseFloat(b.y) * 100;
        if (c.flipYAxis) {
            loc2a = c.size - loc2a;
            loc2b = c.size - loc2b;
        }
        var dx = loc1b - loc1a;
        var dy = loc2b - loc2a;
        return Math.round(Math.sqrt(dx * dx + dy * dy));
    }

    function bearingDeg(from, to) {
        var c = cfgNow();
        var loc1a = parseFloat(from.x) * 100;
        var loc2a = parseFloat(from.y) * 100;
        var loc1b = parseFloat(to.x) * 100;
        var loc2b = parseFloat(to.y) * 100;
        if (c.flipYAxis) {
            loc2a = c.size - loc2a;
            loc2b = c.size - loc2b;
        }
        var dx = loc1b - loc1a;
        var dy = loc2b - loc2a;
        var angle = Math.atan2(dx, dy) * 180 / Math.PI;
        return ((angle % 360) + 360) % 360;
    }

    function bearingCompass(deg) {
        var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        return dirs[Math.round(deg / 45) % 8];
    }

    function fmtDist(m) {
        if (m >= 1000) return (m / 1000).toFixed(1) + ' km';
        return m + ' m';
    }

    function hdrs() {
        return { 'Content-Type': 'application/json', 'X-Access-Key': accessKey };
    }

    function nameToColor(name) {
        var hash = 0;
        for (var i = 0; i < name.length; i++) {
            hash = name.charCodeAt(i) + ((hash << 5) - hash);
        }
        return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
    }

    function escapeHtml(str) {
        var div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    async function login() {
        var keyInput = document.getElementById('access-key');
        var key = keyInput.value;
        try {
            var res = await fetch('/api/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key: key })
            });
            if (res.ok) {
                accessKey = key;
                localStorage.setItem('cutora_key', key);
                document.getElementById('login-overlay').style.display = 'none';
                document.getElementById('app').style.display = 'flex';
                setTimeout(initApp, 50);
            } else {
                document.getElementById('login-error').textContent = 'Clave incorrecta';
            }
        } catch (e) {
            document.getElementById('login-error').textContent = 'Error de conexion';
        }
    }

    function initMap() {
        var c = cfgNow();

        map = L.map('map', {
            minZoom: 2,
            maxZoom: 8,
            zoomSnap: 0,
            zoomDelta: 0.5,
            wheelPxPerZoomLevel: 120,
            zoomControl: true,
            attributionControl: false,
            dragging: false,
            doubleClickZoom: false,
            maxBounds: L.latLngBounds([-86, -200], [86, 200]),
            maxBoundsViscosity: 1.0
        });

        playerLayerGroup = L.layerGroup().addTo(map);
        markerLayerGroup = L.layerGroup().addTo(map);
        lineLayerGroup = L.layerGroup().addTo(map);
        cityLayerGroup = L.layerGroup().addTo(map);
        coordLabelLayerGroup = L.layerGroup().addTo(map);

        updateTileLayer();
        loadCities();

        map.invalidateSize();
        map.fitBounds(c.fitBounds);

        setTimeout(function () {
            updateCoordLabels();
        }, 100);

        map.on('mousemove', function (e) {
            var gps = latLngToGps(e.latlng);
            document.getElementById('cursor-coords').textContent =
                'X: ' + gps.x + ' | Y: ' + gps.y;
        });

        map.on('click', function (e) {
            if (mode === 'marker') {
                createMarkerAt(e.latlng);
            } else if (mode === 'line') {
                addLinePoint(e.latlng);
            }
        });

        map.on('dblclick', function () {
            if (mode === 'line') {
                finishLine();
            }
        });

        map.on('moveend zoomend', updateCoordLabels);

        var mapEl = map.getContainer();

        mapEl.addEventListener('contextmenu', function (e) {
            e.preventDefault();
        });

        mapEl.addEventListener('mousedown', function (e) {
            if (e.button === 2) {
                rightDragging = true;
                rightDragStart = { x: e.clientX, y: e.clientY };
                mapEl.style.cursor = 'grabbing';
                e.preventDefault();
            }
        });

        document.addEventListener('mousemove', function (e) {
            if (!rightDragging) return;
            var dx = e.clientX - rightDragStart.x;
            var dy = e.clientY - rightDragStart.y;
            map.panBy([-dx, -dy], { animate: false });
            rightDragStart = { x: e.clientX, y: e.clientY };
        });

        document.addEventListener('mouseup', function (e) {
            if (e.button === 2 && rightDragging) {
                rightDragging = false;
                rightDragStart = null;
                mapEl.style.cursor = '';
                updateCoordLabels();
            }
        });
    }

    function updateTileLayer() {
        if (currentTileLayer) {
            map.removeLayer(currentTileLayer);
        }
        var c = cfgNow();
        currentTileLayer = L.tileLayer(c.tiles[currentView], {
            minZoom: 2,
            maxNativeZoom: 8,
            maxZoom: 8,
            tms: false,
            noWrap: true,
            bounds: L.latLngBounds([-85.05, -180], [85.05, 180])
        }).addTo(map);
    }

    function updateCoordLabels() {
        if (!map || rightDragging) return;
        coordLabelLayerGroup.clearLayers();

        var mapBounds = map.getBounds();
        var c = cfgNow();
        var gps1 = latLngToGps(L.latLng(mapBounds.getNorth(), mapBounds.getWest()));
        var gps2 = latLngToGps(L.latLng(mapBounds.getSouth(), mapBounds.getEast()));

        var minGpsX = Math.min(parseFloat(gps1.x), parseFloat(gps2.x));
        var maxGpsX = Math.max(parseFloat(gps1.x), parseFloat(gps2.x));
        var minGpsY = Math.min(parseFloat(gps1.y), parseFloat(gps2.y));
        var maxGpsY = Math.max(parseFloat(gps1.y), parseFloat(gps2.y));

        var maxGps = Math.ceil(c.size / 100);
        var startX = Math.max(0, Math.floor(minGpsX / 10) * 10);
        var endX = Math.min(maxGps, Math.ceil(maxGpsX / 10) * 10);
        var startY = Math.max(0, Math.floor(minGpsY / 10) * 10);
        var endY = Math.min(maxGps, Math.ceil(maxGpsY / 10) * 10);

        var zoom = map.getZoom();
        var step = 10;
        if (zoom >= 5) step = 5;
        if (zoom >= 7) step = 2;

        for (var x = startX; x <= endX; x += step) {
            var ll = gpsToLatLng(x, startY);
            var icon = L.divIcon({
                className: 'coord-label coord-label-x',
                html: '<span>' + String(x).padStart(3, '0') + '</span>',
                iconSize: [30, 16],
                iconAnchor: [15, -4]
            });
            L.marker([mapBounds.getSouth(), ll.lng], { icon: icon, interactive: false }).addTo(coordLabelLayerGroup);
        }

        for (var y = startY; y <= endY; y += step) {
            var ll2 = gpsToLatLng(startX, y);
            var icon2 = L.divIcon({
                className: 'coord-label coord-label-y',
                html: '<span>' + String(y).padStart(3, '0') + '</span>',
                iconSize: [30, 16],
                iconAnchor: [34, 8]
            });
            L.marker([ll2.lat, mapBounds.getWest()], { icon: icon2, interactive: false }).addTo(coordLabelLayerGroup);
        }
    }

    async function loadCities() {
        cityLayerGroup.clearLayers();
        var c = cfgNow();
        try {
            var res = await fetch(c.citiesFile);
            var cities = await res.json();
            cities.forEach(function (city) {
                var icon = L.divIcon({
                    className: 'city-label city-type-' + (city.type || 'Village').toLowerCase(),
                    html: '<span>' + escapeHtml(city.nameEN) + '</span>',
                    iconSize: [120, 16],
                    iconAnchor: [60, 8]
                });
                var marker = L.marker([city.lat, city.lng], {
                    icon: icon,
                    interactive: false
                });
                marker._cityMinZoom = city.minZoom || 3;
                cityLayerGroup.addLayer(marker);
            });
            updateCityVisibility();
            map.on('zoomend', updateCityVisibility);
        } catch (e) {
            console.error('Error loading cities:', e);
        }
    }

    function updateCityVisibility() {
        var zoom = map.getZoom();
        cityLayerGroup.eachLayer(function (layer) {
            var el = layer.getElement && layer.getElement();
            if (!el) return;
            el.style.display = zoom >= (layer._cityMinZoom || 3) ? '' : 'none';
        });
    }

    async function updateMyPosition() {
        var nameEl = document.getElementById('player-name');
        var xEl = document.getElementById('player-x');
        var yEl = document.getElementById('player-y');

        playerName = nameEl.value.trim();
        if (!playerName) { alert('Ingresa tu nombre'); return; }

        localStorage.setItem('cutora_name', playerName);
        playerColor = nameToColor(playerName);

        myGps = {
            x: parseFloat(xEl.value) || 0,
            y: parseFloat(yEl.value) || 0
        };

        try {
            await fetch('/api/players', {
                method: 'POST',
                headers: hdrs(),
                body: JSON.stringify({
                    name: playerName,
                    x: myGps.x,
                    y: myGps.y,
                    color: playerColor,
                    map: currentMapId
                })
            });
            refreshAll();
        } catch (e) {
            alert('Error al actualizar posicion');
        }
    }

    async function savePlayerPosition(name, gpsX, gpsY, color) {
        await fetch('/api/players', {
            method: 'POST',
            headers: hdrs(),
            body: JSON.stringify({
                name: name,
                x: gpsX,
                y: gpsY,
                color: color,
                map: currentMapId
            })
        });
    }

    async function refreshPlayers() {
        try {
            var res = await fetch('/api/players?map=' + currentMapId, { headers: hdrs() });
            var players = await res.json();

            playerLayerGroup.clearLayers();
            var listEl = document.getElementById('players-list');
            listEl.innerHTML = '';

            players.forEach(function (p) {
                var latlng = gpsToLatLng(p.x, p.y);

                var icon = L.divIcon({
                    className: 'player-marker-icon',
                    html: '<div style="background:' + p.color + ';width:48px;height:48px;border-radius:50%;border:3px solid #fff;"></div>',
                    iconSize: [48, 48],
                    iconAnchor: [24, 24]
                });

                var marker = L.marker(latlng, {
                    icon: icon,
                    draggable: true
                });

                marker.bindTooltip(escapeHtml(p.name), {
                    permanent: true,
                    direction: 'top',
                    offset: [0, -26],
                    className: 'leaflet-tooltip'
                });

                marker.on('dragend', function (e) {
                    var newLatLng = e.target.getLatLng();
                    var newGps = latLngToGps(newLatLng);
                    savePlayerPosition(p.name, parseFloat(newGps.x), parseFloat(newGps.y), p.color).then(function () {
                        if (p.name === playerName) {
                            myGps = { x: parseFloat(newGps.x), y: parseFloat(newGps.y) };
                            document.getElementById('player-x').value = newGps.x;
                            document.getElementById('player-y').value = newGps.y;
                        }
                        refreshPlayers();
                    });
                });

                playerLayerGroup.addLayer(marker);

                var div = document.createElement('div');
                div.className = 'player-item';

                var html = '<span class="player-dot" style="background:' + p.color + '"></span>' +
                    '<span class="player-name">' + escapeHtml(p.name) + '</span>' +
                    '<span class="player-coords">(' + parseFloat(p.x).toFixed(1) + ', ' + parseFloat(p.y).toFixed(1) + ')</span>';

                if (playerName && (myGps.x || myGps.y) && p.name !== playerName) {
                    var dist = distMeters(myGps, { x: p.x, y: p.y });
                    var bear = bearingDeg(myGps, { x: p.x, y: p.y });
                    html += '<span class="player-dist">' + fmtDist(dist) + ' ' + bearingCompass(bear) + ' (' + Math.round(bear) + ')</span>';
                }

                div.innerHTML = html;
                div.addEventListener('click', function () {
                    map.setView(latlng, 6);
                });
                listEl.appendChild(div);
            });
        } catch (e) {
            console.error('Error refreshing players:', e);
        }
    }

    function enterMarkerMode() {
        mode = 'marker';
        document.getElementById('map').style.cursor = 'crosshair';
        document.getElementById('mode-indicator').textContent = 'Click en el mapa para crear marca';
        document.getElementById('mode-indicator').style.display = 'block';
        document.getElementById('cancel-mode-btn').style.display = 'block';
    }

    async function createMarkerAt(latlng) {
        var text = prompt('Texto de la marca:');
        if (!text) { cancelMode(); return; }

        var gps = latLngToGps(latlng);

        try {
            await fetch('/api/markers', {
                method: 'POST',
                headers: hdrs(),
                body: JSON.stringify({
                    x: parseFloat(gps.x),
                    y: parseFloat(gps.y),
                    text: text,
                    created_by: playerName || 'Anonimo',
                    map: currentMapId
                })
            });
            refreshMarkers();
        } catch (e) {
            alert('Error al crear marca');
        }
        cancelMode();
    }

    async function saveMarkerPosition(id, gpsX, gpsY) {
        await fetch('/api/markers/' + id, {
            method: 'PUT',
            headers: hdrs(),
            body: JSON.stringify({ x: gpsX, y: gpsY })
        });
    }

    async function refreshMarkers() {
        try {
            var res = await fetch('/api/markers?map=' + currentMapId, { headers: hdrs() });
            var markers = await res.json();

            markerLayerGroup.clearLayers();
            var listEl = document.getElementById('markers-list');
            listEl.innerHTML = '';

            markers.forEach(function (m) {
                var latlng = gpsToLatLng(m.x, m.y);

                var icon = L.divIcon({
                    className: 'custom-marker',
                    html: '<div class="marker-pin" style="background:#e74c3c;"></div>',
                    iconSize: [60, 60],
                    iconAnchor: [30, 60]
                });

                var marker = L.marker(latlng, {
                    icon: icon,
                    draggable: true
                });

                marker.on('dragend', function (e) {
                    var newLatLng = e.target.getLatLng();
                    var newGps = latLngToGps(newLatLng);
                    saveMarkerPosition(m.id, parseFloat(newGps.x), parseFloat(newGps.y)).then(function () {
                        refreshMarkers();
                    });
                });

                var popup = '<b>' + escapeHtml(m.text) + '</b><br>' +
                    'Pos: ' + parseFloat(m.x).toFixed(1) + ', ' + parseFloat(m.y).toFixed(1) + '<br>' +
                    'Por: ' + escapeHtml(m.created_by) + '<br>';

                if (playerName && (myGps.x || myGps.y)) {
                    var dist = distMeters(myGps, { x: m.x, y: m.y });
                    var bear = bearingDeg(myGps, { x: m.x, y: m.y });
                    popup += 'Dist: ' + fmtDist(dist) + ' ' + bearingCompass(bear) +
                        ' (' + Math.round(bear) + ')<br>';
                }

                popup += '<button onclick="window._cutora.delMarker(' + m.id + ')" class="delete-btn">Borrar</button>';

                marker.bindPopup(popup);
                marker.bindTooltip(escapeHtml(m.text), { direction: 'top', offset: [0, -60] });
                markerLayerGroup.addLayer(marker);

                var div = document.createElement('div');
                div.className = 'marker-item';
                var distInfo = '';
                if (playerName && (myGps.x || myGps.y)) {
                    var d = distMeters(myGps, { x: m.x, y: m.y });
                    var b = bearingDeg(myGps, { x: m.x, y: m.y });
                    distInfo = ' - ' + fmtDist(d) + ' ' + bearingCompass(b);
                }
                div.innerHTML = '<span class="marker-text">' + escapeHtml(m.text) + '</span>' +
                    '<span class="marker-info">(' + parseFloat(m.x).toFixed(1) + ', ' + parseFloat(m.y).toFixed(1) + ')' + distInfo + '</span>';
                div.addEventListener('click', function () {
                    map.setView(latlng, 6);
                    marker.openPopup();
                });
                listEl.appendChild(div);
            });
        } catch (e) {
            console.error('Error refreshing markers:', e);
        }
    }

    function enterLineMode() {
        mode = 'line';
        drawingLinePoints = [];
        document.getElementById('map').style.cursor = 'crosshair';
        document.getElementById('mode-indicator').textContent = 'Click para agregar puntos. Doble click o boton para terminar.';
        document.getElementById('mode-indicator').style.display = 'block';
        document.getElementById('finish-line-btn').style.display = 'block';
        document.getElementById('cancel-mode-btn').style.display = 'block';
    }

    function addLinePoint(latlng) {
        drawingLinePoints.push(latlng);
        if (drawingLine) map.removeLayer(drawingLine);
        drawingLine = L.polyline(drawingLinePoints, {
            color: '#e74c3c', weight: 3, dashArray: '8, 8'
        }).addTo(map);
    }

    async function finishLine() {
        if (drawingLinePoints.length < 2) { cancelMode(); return; }
        var gpsPoints = drawingLinePoints.map(function (ll) {
            var gps = latLngToGps(ll);
            return { x: parseFloat(gps.x), y: parseFloat(gps.y) };
        });
        try {
            await fetch('/api/lines', {
                method: 'POST',
                headers: hdrs(),
                body: JSON.stringify({
                    points: gpsPoints, color: '#e74c3c',
                    created_by: playerName || 'Anonimo', map: currentMapId
                })
            });
            refreshLines();
        } catch (e) { alert('Error al crear linea'); }
        if (drawingLine) { map.removeLayer(drawingLine); drawingLine = null; }
        drawingLinePoints = [];
        cancelMode();
    }

    async function refreshLines() {
        try {
            var res = await fetch('/api/lines?map=' + currentMapId, { headers: hdrs() });
            var lines = await res.json();
            lineLayerGroup.clearLayers();
            var listEl = document.getElementById('lines-list');
            listEl.innerHTML = '';
            lines.forEach(function (l) {
                var latlngs = l.points.map(function (p) { return gpsToLatLng(p.x, p.y); });
                var polyline = L.polyline(latlngs, { color: l.color || '#e74c3c', weight: 3 });
                polyline.bindPopup(
                    'Por: ' + escapeHtml(l.created_by) + ' (' + l.points.length + ' puntos)<br>' +
                    '<button onclick="window._cutora.delLine(' + l.id + ')" class="delete-btn">Borrar</button>'
                );
                lineLayerGroup.addLayer(polyline);
                var div = document.createElement('div');
                div.className = 'line-item';
                div.innerHTML = '<span>Linea de ' + escapeHtml(l.created_by) + ' (' + l.points.length + ' pts)</span>';
                div.addEventListener('click', function () {
                    map.fitBounds(polyline.getBounds().pad(0.1));
                    polyline.openPopup();
                });
                listEl.appendChild(div);
            });
        } catch (e) { console.error('Error refreshing lines:', e); }
    }

    function cancelMode() {
        mode = 'normal';
        document.getElementById('map').style.cursor = '';
        document.getElementById('mode-indicator').style.display = 'none';
        document.getElementById('finish-line-btn').style.display = 'none';
        document.getElementById('cancel-mode-btn').style.display = 'none';
        if (drawingLine) { map.removeLayer(drawingLine); drawingLine = null; }
        drawingLinePoints = [];
    }

    async function deleteMarker(id) {
        try {
            await fetch('/api/markers/' + id, { method: 'DELETE', headers: hdrs() });
            refreshMarkers();
        } catch (e) { alert('Error al borrar marca'); }
    }

    async function deleteLine(id) {
        try {
            await fetch('/api/lines/' + id, { method: 'DELETE', headers: hdrs() });
            refreshLines();
        } catch (e) { alert('Error al borrar linea'); }
    }

    function switchMap(mapId) {
        currentMapId = mapId;
        var c = cfgNow();
        updateTileLayer();
        loadCities();
        refreshAll();
        map.fitBounds(c.fitBounds);
        document.querySelectorAll('.map-btn').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.map === mapId);
        });
    }

    function switchView(view) {
        currentView = view;
        updateTileLayer();
        document.querySelectorAll('.view-btn').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.view === view);
        });
    }

    function refreshAll() {
        refreshPlayers();
        refreshMarkers();
        refreshLines();
    }

    var ws = null;

    function connectWs() {
        var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(proto + '//' + location.host);
        ws.onmessage = function (e) {
            try {
                var data = JSON.parse(e.data);
                if (data.type === 'players') refreshPlayers();
                else if (data.type === 'markers') refreshMarkers();
                else if (data.type === 'lines') refreshLines();
                else refreshAll();
            } catch (_) {
                refreshAll();
            }
        };
        ws.onclose = function () {
            setTimeout(connectWs, 3000);
        };
    }

    function initApp() {
        if (playerName) {
            document.getElementById('player-name').value = playerName;
        }
        initMap();
        refreshAll();
        connectWs();
    }

    document.addEventListener('DOMContentLoaded', function () {
        var savedKey = localStorage.getItem('cutora_key');
        if (savedKey) {
            document.getElementById('access-key').value = savedKey;
        }

        document.getElementById('login-btn').addEventListener('click', login);
        document.getElementById('access-key').addEventListener('keypress', function (e) {
            if (e.key === 'Enter') login();
        });
        document.getElementById('update-pos-btn').addEventListener('click', updateMyPosition);
        document.getElementById('refresh-btn').addEventListener('click', refreshAll);
        document.querySelectorAll('.map-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { switchMap(this.dataset.map); });
        });
        document.querySelectorAll('.view-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { switchView(this.dataset.view); });
        });
        document.getElementById('add-marker-btn').addEventListener('click', enterMarkerMode);
        document.getElementById('add-line-btn').addEventListener('click', enterLineMode);
        document.getElementById('finish-line-btn').addEventListener('click', finishLine);
        document.getElementById('cancel-mode-btn').addEventListener('click', cancelMode);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') cancelMode();
        });
    });

    window._cutora = {
        delMarker: deleteMarker,
        delLine: deleteLine
    };
})();
