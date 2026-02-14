const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const db = require('./database');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;
const ACCESS_KEY = process.env.ACCESS_KEY || 'ToFraHecNi';

function broadcast(type) {
  var msg = JSON.stringify({ type: type });
  wss.clients.forEach(function (client) {
    if (client.readyState === 1) client.send(msg);
  });
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function authMiddleware(req, res, next) {
  const key = req.headers['x-access-key'];
  if (key !== ACCESS_KEY) {
    return res.status(401).json({ error: 'Clave incorrecta' });
  }
  next();
}

// --- Auth ---
app.post('/api/auth', (req, res) => {
  const { key } = req.body;
  if (key === ACCESS_KEY) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: 'Clave incorrecta' });
});

// --- Players ---
app.get('/api/players', authMiddleware, (req, res) => {
  const map = req.query.map || 'chernarus';
  const players = db.prepare('SELECT * FROM players WHERE map = ? ORDER BY name').all(map);
  res.json(players);
});

app.post('/api/players', authMiddleware, (req, res) => {
  const { name, x, y, color, map } = req.body;
  if (!name || x == null || y == null) {
    return res.status(400).json({ error: 'Faltan campos: name, x, y' });
  }
  const stmt = db.prepare(`
    INSERT INTO players (name, x, y, color, map, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(name) DO UPDATE SET x = ?, y = ?, color = ?, map = ?, updated_at = CURRENT_TIMESTAMP
  `);
  stmt.run(name, x, y, color || '#3388ff', map || 'chernarus', x, y, color || '#3388ff', map || 'chernarus');
  broadcast('players');
  res.json({ ok: true });
});

app.delete('/api/players/:name', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM players WHERE name = ?').run(req.params.name);
  broadcast('players');
  res.json({ ok: true });
});

// --- Markers ---
app.get('/api/markers', authMiddleware, (req, res) => {
  const map = req.query.map || 'chernarus';
  const markers = db.prepare('SELECT * FROM markers WHERE map = ? ORDER BY created_at DESC').all(map);
  res.json(markers);
});

app.post('/api/markers', authMiddleware, (req, res) => {
  const { x, y, text, created_by, map, color } = req.body;
  if (x == null || y == null || !text || !created_by) {
    return res.status(400).json({ error: 'Faltan campos: x, y, text, created_by' });
  }
  const result = db.prepare(
    'INSERT INTO markers (x, y, text, created_by, map, color) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(x, y, text, created_by, map || 'chernarus', color || '#ff0000');
  broadcast('markers');
  res.json({ id: result.lastInsertRowid });
});

app.put('/api/markers/:id', authMiddleware, (req, res) => {
  const { x, y } = req.body;
  if (x == null || y == null) {
    return res.status(400).json({ error: 'Faltan campos: x, y' });
  }
  db.prepare('UPDATE markers SET x = ?, y = ? WHERE id = ?').run(x, y, req.params.id);
  broadcast('markers');
  res.json({ ok: true });
});

app.delete('/api/markers/:id', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM markers WHERE id = ?').run(req.params.id);
  broadcast('markers');
  res.json({ ok: true });
});

// --- Lines ---
app.get('/api/lines', authMiddleware, (req, res) => {
  const map = req.query.map || 'chernarus';
  const lines = db.prepare('SELECT * FROM lines WHERE map = ? ORDER BY created_at DESC').all(map);
  const parsed = lines.map(l => ({ ...l, points: JSON.parse(l.points) }));
  res.json(parsed);
});

app.post('/api/lines', authMiddleware, (req, res) => {
  const { points, color, created_by, map } = req.body;
  if (!points || !Array.isArray(points) || !created_by) {
    return res.status(400).json({ error: 'Faltan campos: points (array), created_by' });
  }
  const result = db.prepare(
    'INSERT INTO lines (points, color, created_by, map) VALUES (?, ?, ?, ?)'
  ).run(JSON.stringify(points), color || '#ff0000', created_by, map || 'chernarus');
  broadcast('lines');
  res.json({ id: result.lastInsertRowid });
});

app.delete('/api/lines/:id', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM lines WHERE id = ?').run(req.params.id);
  broadcast('lines');
  res.json({ ok: true });
});

app.get('{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`CuTOrA corriendo en http://localhost:${PORT}`);
});
