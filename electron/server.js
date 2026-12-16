// Local server inside the desktop app: serves the UI, stores shared state, caches the
// tracking models and relays live tracking from the control window to OBS overlays.
//
//   http://localhost:<port>/          control page (the app window)
//   http://localhost:<port>/overlay   OBS Browser Source (just the model, transparent)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { AvatarStore } = require('./avatars');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.map': 'application/json',
  '.vrm': 'model/gltf-binary',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};
const MAX_BACKGROUND = 200e6;

// Tracking models: downloaded from Google once, then served from the app's data folder.
const MODELS = {
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'pose_landmarker_lite.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  'pose_landmarker_full.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  'pose_landmarker_heavy.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
  'hand_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};
const MAX_VRM = 300e6;
// Free avatar registry (Open Source Avatars, CC0 collections) and the hosts its files live on.
const CATALOG = 'https://raw.githubusercontent.com/ToxSam/open-source-avatars/main/data/';
const DOWNLOAD_HOSTS = /^(arweave\.net|[a-z0-9-]+\.arweave\.net|dweb\.link|ipfs\.io|[a-z0-9]+\.ipfs\.w3s\.link|w3s\.link|[a-z0-9]+\.ipfs\.dweb\.link|gateway\.pinata\.cloud|nftstorage\.link|[a-z0-9]+\.ipfs\.nftstorage\.link|raw\.githubusercontent\.com)$/;

/**
 * opts: { webRoot, dataDir, port, bundledModels?, download(url) -> Promise<Buffer>, log? }
 * Resolves with { port, close() } once listening. Tries the next ports if one is taken.
 */
function startServer(opts) {
  const { webRoot, dataDir, download } = opts;
  const log = opts.log || (() => {});
  const STATE_FILE = path.join(dataDir, 'state.json');
  const BG_FILE = path.join(dataDir, 'background.bin');
  const BG_META = path.join(dataDir, 'background.json');
  const MODEL_DIR = path.join(dataDir, 'models');
  const CATALOG_DIR = path.join(dataDir, 'catalog');
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  fs.mkdirSync(CATALOG_DIR, { recursive: true });
  const store = new AvatarStore(path.join(dataDir, 'avatars'));
  try { store.migrate({ stateFile: STATE_FILE, bundledDir: opts.bundledAvatars }); } catch (e) { log(`Avatar migration failed: ${e.message}`); }
  let PORT = opts.port;
  const pending = new Map();

  function send(res, code, body = '', type = 'text/plain') {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  }
  function serveFile(req, res, file, type) {
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'Not found');
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  // ---- Models ---------------------------------------------------------------------
  function findModel(name) {
    for (const dir of [opts.bundledModels, MODEL_DIR]) {
      if (!dir) continue;
      const f = path.join(dir, name);
      try { if (fs.statSync(f).size > 1000) return f; } catch {}
    }
    return null;
  }
  function ensureModel(name) {
    const have = findModel(name);
    if (have) return Promise.resolve(have);
    if (!pending.has(name)) {
      log(`Downloading tracking model ${name}…`);
      const p = download(MODELS[name]).then((buf) => {
        const out = path.join(MODEL_DIR, name);
        fs.writeFileSync(out + '.tmp', buf);
        fs.renameSync(out + '.tmp', out);
        log(`Saved ${name} (${(buf.length / 1e6).toFixed(1)} MB)`);
        return out;
      }).finally(() => pending.delete(name));
      pending.set(name, p);
    }
    return pending.get(name);
  }
  function handleModel(req, res, name) {
    if (!MODELS[name]) return send(res, 404, 'Unknown model');
    if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': TYPES['.task'] }); return res.end(); }
    ensureModel(name)
      .then((file) => serveFile(req, res, file, TYPES['.task']))
      .catch((e) => { log(`Model download failed: ${e.message}`); send(res, 502, `Download failed: ${e.message}`); });
  }

  // ---- Shared background image/video (raw bytes + content type) --------------------
  function handleBackground(req, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      let meta;
      try { meta = JSON.parse(fs.readFileSync(BG_META, 'utf8')); } catch { return send(res, 404, 'No background'); }
      return serveFile(req, res, BG_FILE, meta.type);
    }
    if (req.method === 'PUT') {
      const type = String(req.headers['content-type'] || '');
      if (!/^(image|video)\/[\w.+-]+$/.test(type)) return send(res, 415, 'Only images and videos');
      const tmp = BG_FILE + '.tmp';
      const out = fs.createWriteStream(tmp);
      let size = 0, aborted = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BACKGROUND && !aborted) { aborted = true; req.unpipe(out); out.destroy(); fs.rm(tmp, () => {}); send(res, 413, 'Too large'); req.destroy(); }
      });
      req.pipe(out);
      out.on('finish', () => {
        if (aborted) return;
        fs.renameSync(tmp, BG_FILE);
        fs.writeFileSync(BG_META, JSON.stringify({ type, size, updated: Date.now() }));
        broadcast({ type: 'background' });
        send(res, 204);
      });
      return;
    }
    if (req.method === 'DELETE') {
      fs.rmSync(BG_FILE, { force: true });
      fs.rmSync(BG_META, { force: true });
      broadcast({ type: 'background' });
      return send(res, 204);
    }
    send(res, 405, 'Method not allowed');
  }

  // ---- Avatar library ---------------------------------------------------------------
  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('Too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json');

  async function handleAvatars(req, res, parts) {
    const [id, sub] = parts;
    const m = req.method;
    if (!id) {
      if (m === 'GET') return json(res, 200, store.list());
      if (m === 'POST') return json(res, 200, store.create(JSON.parse((await readBody(req, 5e6)).toString() || '{}')));
      return send(res, 405);
    }
    if (id === 'import' && m === 'POST') return importAvatar(req, res);
    if (!sub) {
      if (m === 'GET') return json(res, 200, store.read(id));
      if (m === 'PATCH') { const a = store.update(id, JSON.parse((await readBody(req, 5e6)).toString())); broadcast({ type: 'avatars' }); return json(res, 200, a); }
      if (m === 'DELETE') { store.remove(id); broadcast({ type: 'avatars' }); return send(res, 204); }
      return send(res, 405);
    }
    if (sub === 'duplicate' && m === 'POST') { const a = store.duplicate(id); broadcast({ type: 'avatars' }); return json(res, 200, a); }
    if (sub === 'model' || sub === 'thumb') {
      let file = store.file(id, sub === 'model' ? 'model.vrm' : 'thumb.png');
      if (sub === 'thumb' && m === 'GET' && !fs.existsSync(file) && fs.existsSync(store.file(id, 'catalog-thumb'))) file = store.file(id, 'catalog-thumb');
      if (m === 'GET' || m === 'HEAD') return serveFile(req, res, file, sub === 'model' ? TYPES['.vrm'] : 'image/png');
      if (m === 'PUT') {
        store.read(id);   // must exist
        const buf = await readBody(req, sub === 'model' ? MAX_VRM : 8e6);
        if (sub === 'model' && buf.toString('latin1', 0, 4) !== 'glTF') return send(res, 415, 'Not a VRM/GLB file');
        fs.writeFileSync(file + '.tmp', buf); fs.renameSync(file + '.tmp', file);
        if (sub === 'thumb') broadcast({ type: 'avatars' });
        return send(res, 204);
      }
    }
    send(res, 404, 'Not found');
  }

  /** Download a free avatar (VRM + preview) from the registry's hosts and add it. */
  async function importAvatar(req, res) {
    const body = JSON.parse((await readBody(req, 1e5)).toString());
    const ok = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && DOWNLOAD_HOSTS.test(x.hostname); } catch { return false; } };
    if (!ok(body.url)) return send(res, 400, 'Host not allowed');
    const job = body.job || 'import';
    let last = 0;
    const progress = (done, total) => { const now = Date.now(); if (now - last > 150) { last = now; broadcast({ type: 'download', job, done, total }); } };
    const vrm = await download(body.url, progress);
    if (vrm.length > MAX_VRM || vrm.toString('latin1', 0, 4) !== 'glTF') return send(res, 415, 'Not a VRM file');
    const a = store.create({ name: String(body.name || 'Avatar').slice(0, 60), type: 'vrm', settings: null, source: body.source || null });
    fs.writeFileSync(store.file(a.id, 'model.vrm'), vrm);
    if (body.thumb && ok(body.thumb)) {
      try {
        const t = await download(body.thumb);
        if (t.length < 8e6) fs.writeFileSync(store.file(a.id, 'catalog-thumb'), t);
      } catch {}
    }
    broadcast({ type: 'download', job, done: 1, total: 1, finished: true });
    broadcast({ type: 'avatars' });
    json(res, 200, a);
  }

  /** Minecraft skin by player name: Mojang's API first, mc-heads.net as a fallback. */
  async function handleSkin(req, res, name) {
    if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return send(res, 400, 'Ungültiger Name');
    let png = null, slim = false, notFound = false;
    try {
      const prof = JSON.parse((await download(`https://api.mojang.com/users/profiles/minecraft/${name}`)).toString());
      const full = JSON.parse((await download(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`)).toString());
      const prop = (full.properties || []).find((p) => p.name === 'textures');
      const tex = JSON.parse(Buffer.from(prop.value, 'base64').toString());
      const skin = tex.textures?.SKIN;
      if (skin?.url) { png = await download(skin.url.replace(/^http:/, 'https:')); slim = skin.metadata?.model === 'slim'; }
    } catch (e) { if (/HTTP (404|204)/.test(e.message) || e instanceof SyntaxError) notFound = true; log(`skin ${name} (Mojang): ${e.message}`); }
    if (!png && !notFound) {
      try { png = await download(`https://mc-heads.net/skin/${name}`); } catch (e) { log(`skin ${name} (mc-heads): ${e.message}`); }
    }
    if (!png || png.toString('latin1', 1, 4) !== 'PNG') return send(res, notFound ? 404 : 502, notFound ? 'Not found' : 'Skin download failed');
    res.writeHead(200, { 'Content-Type': 'image/png', 'X-Skin-Model': slim ? 'slim' : 'classic', 'Cache-Control': 'no-store' });
    res.end(png);
  }

  /** Registry JSON from GitHub, cached so the gallery still opens offline. */
  async function handleCatalog(req, res, name) {
    if (!/^(projects|avatars\/[\w.-]+)\.json$/.test(name)) return send(res, 400);
    const file = path.join(CATALOG_DIR, name.replace('/', '__'));
    try {
      const buf = await download(CATALOG + name);
      JSON.parse(buf.toString());
      fs.writeFileSync(file, buf);
      send(res, 200, buf, 'application/json');
    } catch (e) {
      if (fs.existsSync(file)) return serveFile(req, res, file, 'application/json');
      send(res, 502, `Galerie nicht erreichbar: ${e.message}`);
    }
  }

  function allowedOrigin(origin, requirePresent = false) {
    if (!origin) return !requirePresent;   // OBS and same-page requests may omit it
    try {
      const u = new URL(origin);
      return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && Number(u.port || 80) === PORT;
    } catch { return false; }
  }

  const server = http.createServer((req, res) => {
    let urlPath;
    try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad request'); }
    // Writes only from our own pages (blocks other websites from changing your setup).
    if (req.method !== 'GET' && req.method !== 'HEAD' && !allowedOrigin(req.headers.origin, true)) return send(res, 403, 'Forbidden');
    if (urlPath === '/api/state') {
      if (req.method !== 'GET') return send(res, 405);
      return serveFile(req, res, STATE_FILE, 'application/json');
    }
    if (urlPath === '/api/background') return handleBackground(req, res);
    if (urlPath === '/api/avatars' || urlPath.startsWith('/api/avatars/')) {
      return handleAvatars(req, res, urlPath.slice(13).split('/').filter(Boolean))
        .catch((e) => { log(`avatars: ${e.message}`); if (!res.headersSent) send(res, e.code || 500, e.message); });
    }
    if (urlPath.startsWith('/api/skin/')) return handleSkin(req, res, urlPath.slice(10)).catch((e) => send(res, 502, e.message));
    if (urlPath.startsWith('/api/catalog/')) return handleCatalog(req, res, urlPath.slice(13)).catch((e) => send(res, 500, e.message));
    if (urlPath.startsWith('/models/')) return handleModel(req, res, urlPath.slice(8));
    if (urlPath === '/' || urlPath === '/overlay' || urlPath === '/overlay/') urlPath = '/index.html';
    const file = path.normalize(path.join(webRoot, urlPath));
    if (!file.startsWith(webRoot + path.sep)) return send(res, 403, 'Forbidden');
    serveFile(req, res, file, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });

  // ---- Live relay --------------------------------------------------------------------
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32e6, verifyClient: ({ origin }) => allowedOrigin(origin) });

  function broadcast(msg, except, role) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const c of wss.clients) {
      if (c !== except && c.readyState === 1 && (!role || c.role === role)) c.send(data);
    }
  }
  function announceOverlays() {
    let obs = 0, desktop = 0;
    for (const c of wss.clients) if (c.role === 'overlay') { if (c.kind === 'desktop') desktop++; else obs++; }
    broadcast({ type: 'overlays', count: obs, desktop }, null, 'control');
  }

  wss.on('connection', (ws) => {
    ws.role = 'unknown';
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      switch (msg.type) {
        case 'hello':
          ws.role = msg.role === 'overlay' ? 'overlay' : 'control';
          ws.kind = msg.kind === 'desktop' ? 'desktop' : 'obs';
          announceOverlays();
          break;
        case 'state':           // full settings + skin from the control page: save and pass on
          if (ws.role !== 'control' || !msg.state) return;
          fs.writeFile(STATE_FILE + '.tmp', JSON.stringify(msg.state), (err) => {
            if (!err) fs.rename(STATE_FILE + '.tmp', STATE_FILE, () => {});
          });
          // Keep the avatar's own copy of its settings in step.
          if (msg.state.avatar?.id && store.exists(msg.state.avatar.id)) {
            try { store.update(msg.state.avatar.id, { settings: msg.state.settings, ...(msg.state.skin ? { skin: msg.state.skin } : {}) }); } catch (e) { log(e.message); }
          }
          broadcast(raw.toString(), ws, 'overlay');
          break;
        case 'pose':            // live tracking, many times a second: just pass on
        case 'rig':
        case 'camera':
          if (ws.role === 'control') broadcast(raw.toString(), ws, 'overlay');
          break;
      }
    });
    ws.on('close', () => { if (ws.role === 'overlay') announceOverlays(); });
  });

  return new Promise((resolve, reject) => {
    const last = PORT + 10;
    const tryListen = () => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && PORT < last) { log(`Port ${PORT} is busy, trying ${PORT + 1}`); PORT++; tryListen(); }
        else reject(e);
      });
      server.listen(PORT, '127.0.0.1', () => {
        log(`Server on http://localhost:${PORT}`);
        resolve({ port: PORT, close: () => { for (const c of wss.clients) c.terminate(); wss.close(); server.close(); } });
      });
    };
    tryListen();
  });
}

module.exports = { startServer, MODELS };
