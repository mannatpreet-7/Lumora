// Shooting Star Moments - backend
// Express REST API + Socket.io realtime + atomic JSON-file database
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = path.join(__dirname, 'moments.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.disable('x-powered-by');
// Behind ngrok / Render the client IP arrives in X-Forwarded-For.
// Only trust the proxy when we are explicitly told we are behind one.
if (process.env.PUBLIC_URL || process.env.TRUST_PROXY) app.set('trust proxy', true);

app.use(express.json({ limit: '400kb' }));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: 0 }));

const MOODS = ['joy', 'love', 'thanks', 'win', 'laugh'];
const REACTIONS = ['spark', 'heart', 'laugh', 'clap'];
const MAX_TEXT = 140;
const MAX_NAME = 20;
const MAX_MOMENTS = 1000;
const CONSTELLATIONS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'constellations.json'), 'utf8')); } catch { return []; }
})();
const UPLOADS = path.join(PUBLIC_DIR, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const SLOTS = {};
for (const d of CONSTELLATIONS) for (let i = 0; i < d.stars.length; i++) (SLOTS[d.mood] = SLOTS[d.mood] || []).push({ id: d.id, i });

/* ------------------------------------------------------------------ *
 * tiny database (atomic writes, survives restarts)
 * ------------------------------------------------------------------ */
let moments = load();
assignAnchors();

function normalize(m) {
  const reactions = {};
  for (const k of REACTIONS) reactions[k] = Math.max(0, Number(m && m.reactions && m.reactions[k]) || 0);
  return {
    id: String(m.id),
    text: String(m.text || '').slice(0, MAX_TEXT),
    mood: MOODS.includes(m.mood) ? m.mood : 'joy',
    name: String(m.name || 'Anonymous').slice(0, MAX_NAME),
    x: clamp01(Number(m.x)),
    y: clamp01(Number(m.y)),
    createdAt: Number(m.createdAt) || Date.now(),
    reactions,
    wishes: Math.max(0, Number(m.wishes) || 0),
    img: typeof m.img === 'string' && m.img.startsWith('/uploads/') ? m.img : undefined,
    note: m.note ? String(m.note).slice(0, 100) : undefined,
  };
}

// Each mood owns a real constellation. The Nth star of that mood lands on the
// constellation's Nth anchor, so the pattern builds up as people post.
function assignAnchors() {
  const used = {};
  for (const m of moments) delete m.c;
  for (const m of [...moments].sort((a, b) => a.createdAt - b.createdAt)) {
    const k = used[m.mood] || 0;
    const slot = (SLOTS[m.mood] || [])[k];
    if (!slot) continue;
    used[m.mood] = k + 1;
    m.c = { id: slot.id, i: slot.i };
  }
}
function clamp01(n) {
  if (!Number.isFinite(n)) return Math.random();
  return Math.min(0.98, Math.max(0.04, n));
}

function load() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length) {
      console.log(`Loaded ${arr.length} moments from moments.json`);
      return arr.map(normalize);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read moments.json:', err.message);
  }
  console.log('Seeding a fresh sky');
  return seed();
}

function seed() {
  const samples = [
    ['My mum called just to say she is proud of me', 'love', 'Aarav'],
    ['Got my first internship offer today!', 'win', 'Simran'],
    ['Chai on the terrace, rain starting, perfect', 'joy', 'Kabir'],
    ['A stranger paid for my bus ticket', 'thanks', 'Anonymous'],
    ['My little brother laughed so hard he got the hiccups', 'laugh', 'Meera'],
    ['Finally fixed the bug that ate my whole week', 'win', 'Dev'],
    ['Sunrise run, no one on the road, just me and the birds', 'joy', 'Harleen'],
    ['Old friend texted after 3 years', 'love', 'Rohan'],
    ['Thank you to my teacher who never gave up on me', 'thanks', 'Anonymous'],
    ['Dog learned a new trick and looked so smug about it', 'laugh', 'Tanya'],
    ['Passed my driving test on the second try', 'win', 'Jaspreet'],
    ['Mango season is back', 'joy', 'Nisha'],
    ['Grandpa told the same joke again and I loved it', 'love', 'Ishaan'],
    ['The canteen uncle remembered my order', 'thanks', 'Anonymous'],
    ['Slipped in front of the whole class, we all cried laughing', 'laugh', 'Pooja'],
    ['Shipped my first app today', 'win', 'Arjun'],
    ['Found a ten rupee note in an old jacket', 'joy', 'Karan'],
    ['She said yes to coffee', 'love', 'Anonymous'],
    ['Neighbour left homemade laddoos at the door', 'thanks', 'Gurleen'],
    ['Our group chat is a comedy show tonight', 'laugh', 'Veer'],
    ['Cleared the exam I was scared of', 'win', 'Anika'],
    ['Golden hour on the way home', 'joy', 'Samar'],
    ['Slept well for the first time in weeks', 'joy', 'Anonymous'],
    ['Thankful for the friends who stayed up helping me debug', 'thanks', 'Lakshay'],
  ];
  const now = Date.now();
  const out = samples.map((s, i) => ({
    id: 'seed' + i,
    text: s[0],
    mood: s[1],
    name: s[2],
    x: 0.06 + Math.random() * 0.88,
    y: 0.08 + Math.random() * 0.84,
    createdAt: now - (samples.length - i) * 9 * 60 * 1000,
    reactions: {
      spark: Math.floor(Math.random() * 6),
      heart: Math.floor(Math.random() * 5),
      laugh: Math.floor(Math.random() * 3),
      clap: Math.floor(Math.random() * 4),
    },
  }));
  writeNow(out);
  return out;
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeNow(moments);
  }, 150);
}
function writeNow(data) {
  try {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error('Save failed:', err.message);
  }
}

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */
const BAD = ['fuck', 'fucking', 'shit', 'bitch', 'asshole', 'bastard', 'slut', 'whore', 'fag'];
const BAD_RE = new RegExp('\\b(' + BAD.join('|') + ')\\b', 'gi');
const clean = (t) => t.replace(BAD_RE, (w) => '*'.repeat(w.length));
const strip = (t) =>
  String(t || '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// ip -> { first, last, count }
const posts = new Map();
const reacts = new Map();
// Generous enough for a room full of judges sharing one venue/NAT address,
// tight enough that a stuck button cannot flood the sky.
const WINDOW_MS = 60_000;
const MAX_POSTS = 20;
const MIN_GAP_MS = 1200;
const MAX_REACTS = 90;

function hit(map, ip, limit, minGap = 0) {
  const now = Date.now();
  let rec = map.get(ip);
  if (!rec || now - rec.first > WINDOW_MS) {
    rec = { first: now, last: 0, count: 0 };
    map.set(ip, rec);
  }
  if (minGap && now - rec.last < minGap) return { ok: false, wait: Math.ceil((minGap - (now - rec.last)) / 1000) };
  if (rec.count >= limit) return { ok: false, wait: null };
  rec.count++;
  rec.last = now;
  return { ok: true };
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of posts) if (now - rec.first > WINDOW_MS * 5) posts.delete(ip);
  for (const [ip, rec] of reacts) if (now - rec.first > WINDOW_MS * 5) reacts.delete(ip);
}, 120_000).unref();

function lanUrls() {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) urls.push(`http://${i.address}:${PORT}`);
    }
  }
  return urls;
}
function joinUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const urls = lanUrls();
  if (urls.length) return urls[0];
  return `http://localhost:${PORT}`;
}

/* ------------------------------------------------------------------ *
 * QR code (generated on the server so it works with no internet)
 * ------------------------------------------------------------------ */
let QRCode = null;
try {
  QRCode = require('qrcode');
} catch {
  console.warn('qrcode package not installed - /api/qr disabled (run npm install)');
}

/* ------------------------------------------------------------------ *
 * REST API
 * ------------------------------------------------------------------ */
app.get('/api/health', (req, res) => {
  res.json({ ok: true, moments: moments.length, online: io.engine.clientsCount, uptime: Math.round(process.uptime()) });
});

app.get('/api/moments', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(moments.slice(-300));
});

// Claude picks the mood and writes a one-line kind reply. 2.5s timeout; on any
// failure we return null and the post continues with the user's own mood.
async function askClaude(text) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2500);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
        max_tokens: 120,
        system: 'You tag happy moments. Reply with JSON only: {"mood":"joy|love|thanks|win|laugh","note":"one warm sentence under 70 characters replying to the person"}',
        messages: [{ role: 'user', content: text }],
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const raw = (j.content || []).map((b) => b.text || '').join('');
    const p = JSON.parse(raw.match(/\{[\s\S]*\}/)[0]);
    if (!MOODS.includes(p.mood)) return null;
    return { mood: p.mood, note: clean(strip(p.note)).slice(0, 100) };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function saveImage(d) {
  const mt = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(d || ''));
  if (!mt) return undefined;
  const buf = Buffer.from(mt[1], 'base64');
  if (buf.length > 200 * 1024 || buf[0] !== 0xff) return undefined;
  const name = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.jpg';
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return '/uploads/' + name;
}

app.post('/api/moments', async (req, res) => {
  const body = req.body || {};
  const text = strip(body.text).slice(0, MAX_TEXT);
  const name = strip(body.name).slice(0, MAX_NAME) || 'Anonymous';
  let mood = body.mood;
  if (!MOODS.includes(mood)) mood = 'joy';
  // Validate before spending the rate-limit budget, so a rejected post
  // never blocks the user's next real attempt.
  if (!text) return res.status(400).json({ error: 'Write a happy moment first.' });

  const ip = req.ip || 'unknown';
  const limit = hit(posts, ip, MAX_POSTS, MIN_GAP_MS);
  if (!limit.ok) {
    return res.status(429).json({
      error: limit.wait ? `Easy - one star every ${limit.wait}s.` : 'That is a lot of stars. Take a breath.',
    });
  }

  let note;
  if (body.auto && process.env.ANTHROPIC_API_KEY) {
    const ai = await askClaude(text);
    if (ai) { mood = ai.mood; note = ai.note; }
  }
  const img = saveImage(body.image);

  const now = Date.now();
  const m = {
    id: now.toString(36) + Math.random().toString(36).slice(2, 6),
    text: clean(text),
    name: clean(name),
    mood,
    x: 0.06 + Math.random() * 0.88,
    y: 0.08 + Math.random() * 0.84,
    createdAt: now,
    reactions: { spark: 0, heart: 0, laugh: 0, clap: 0 },
    wishes: 0,
    img,
    note,
  };

  moments.push(m);
  assignAnchors();
  if (moments.length > MAX_MOMENTS) moments = moments.slice(-MAX_MOMENTS);
  save();
  io.emit('moment:new', m);
  res.status(201).json(m);
});

app.post('/api/moments/:id/react', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!hit(reacts, ip, MAX_REACTS).ok) return res.status(429).json({ error: 'Slow down a little.' });

  const m = moments.find((x) => x.id === req.params.id);
  const type = req.body && req.body.type;
  if (!m) return res.status(404).json({ error: 'That star has drifted away.' });
  if (!REACTIONS.includes(type)) return res.status(400).json({ error: 'Unknown reaction.' });

  m.reactions[type] = (m.reactions[type] || 0) + 1;
  save();
  io.emit('moment:react', { id: m.id, reactions: m.reactions });
  res.json(m.reactions);
});

app.post('/api/moments/:id/wish', (req, res) => {
  if (!hit(reacts, req.ip || 'unknown', MAX_REACTS).ok) return res.status(429).json({ error: 'Slow down a little.' });
  const m = moments.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'That star has drifted away.' });
  m.wishes = (m.wishes || 0) + 1;
  save();
  io.emit('moment:wish', { id: m.id, wishes: m.wishes });
  res.json({ wishes: m.wishes });
});

app.get('/api/constellations', (req, res) => res.json(CONSTELLATIONS));

app.get('/api/info', (req, res) => {
  res.json({
    publicUrl: process.env.PUBLIC_URL || null,
    urls: lanUrls(),
    joinUrl: joinUrl(req),
    port: PORT,
    ai: !!process.env.ANTHROPIC_API_KEY,
    moments: moments.length,
  });
});

app.get('/api/qr', async (req, res) => {
  let target = String(req.query.url || joinUrl(req)).trim().slice(0, 300);
  if (!/^https?:\/\//i.test(target)) target = 'http://' + target;
  if (/^http:\/\/\d+\.\d+\.\d+\.\d+\/?$/.test(target)) target = target.replace(/\/?$/, ':' + PORT);
  if (!QRCode) return res.status(503).json({ error: 'QR generator not installed.' });
  try {
    const svg = await QRCode.toString(target, {
      type: 'svg',
      margin: 0,
      width: 132,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b1030', light: '#ffffff' },
    });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'no-store');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: 'Could not build QR code.' });
  }
});

// Anything else that is not an API route gets the sky.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'), (err) => err && next(err));
});
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error('Request error:', err && err.message);
  if (res.headersSent) return;
  const code = (err && err.status) || 500;
  res.status(code).json({ error: code === 413 ? 'That photo is too big. Try a smaller one.' : 'Something went wrong. Try again.' });
});
process.on('uncaughtException', (e) => console.error('uncaught:', e && e.message));
process.on('unhandledRejection', (e) => console.error('unhandled:', e && e.message));

/* ------------------------------------------------------------------ *
 * realtime presence
 * ------------------------------------------------------------------ */
function presence() {
  io.emit('presence', io.engine.clientsCount);
}
io.on('connection', (socket) => {
  socket.emit('hello', { id: socket.id });
  presence();
  socket.on('disconnect', presence);
});

/* ------------------------------------------------------------------ *
 * lifecycle
 * ------------------------------------------------------------------ */
server.listen(PORT, () => {
  console.log(`Sky is open at http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`On your phone:  ${u}`);
  if (process.env.PUBLIC_URL) console.log(`Public:         ${process.env.PUBLIC_URL}`);
});

function shutdown() {
  if (saveTimer) clearTimeout(saveTimer);
  writeNow(moments);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
