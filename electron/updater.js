// Updates from GitHub Releases: checks the latest release, downloads its installer,
// verifies it and runs it silently (the installer restarts the app afterwards).
const { app, net } = require('electron');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REPO = 'lMXLama/mc-vtuber';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;

const parse = (v) => String(v).replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
function newer(a, b) {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Start the installer via cmd's "start", so it is not a child process of this app. */
function runDetached(file, args) {
  spawn('cmd.exe', ['/d', '/c', `start "" "${file}" ${args}`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

class Updater extends EventEmitter {
  constructor() {
    super();
    this.state = { status: 'idle', current: app.getVersion(), supported: process.platform === 'win32' && app.isPackaged };
    this.release = null;
    this.file = null;
  }
  set(patch) { this.state = { ...this.state, ...patch }; this.emit('state', this.state); }

  async check() {
    if (this.state.status === 'downloading') return this.state;
    this.set({ status: 'checking', error: null, checkedAt: Date.now() });
    try {
      const r = await net.fetch(API, { headers: { 'User-Agent': 'MC-VTuber', Accept: 'application/vnd.github+json' } });
      if (r.status === 404) { this.set({ status: 'none' }); return this.state; }
      if (!r.ok) throw new Error(`GitHub antwortet mit ${r.status}`);
      const rel = await r.json();
      const version = String(rel.tag_name || '').replace(/^v/i, '');
      const asset = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name));
      if (!version || !asset || !newer(version, app.getVersion())) { this.set({ status: 'none', latest: version || null }); return this.state; }
      this.release = { version, url: asset.browser_download_url, size: asset.size, digest: asset.digest || null, name: asset.name };
      const ready = this.file && fs.existsSync(this.file) && this.readyVersion === version;
      this.set({ status: ready ? 'ready' : 'available', latest: version, notes: rel.body || '', date: rel.published_at, size: asset.size, url: rel.html_url });
    } catch (e) {
      this.set({ status: 'error', error: e.message });
    }
    return this.state;
  }

  async download() {
    if (!this.release) await this.check();
    if (!this.release || this.state.status === 'none') return this.state;
    if (this.state.status === 'downloading' || this.state.status === 'ready') return this.state;
    const { version, url, size, digest } = this.release;
    const out = path.join(app.getPath('temp'), `MC-VTuber-Setup-${version}.exe`);
    this.set({ status: 'downloading', progress: 0, error: null });
    try {
      const r = await net.fetch(url, { headers: { 'User-Agent': 'MC-VTuber' } });
      if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status})`);
      const total = Number(r.headers.get('content-length')) || size || 0;
      const hash = crypto.createHash('sha256');
      const ws = fs.createWriteStream(out + '.part');
      const reader = r.body.getReader();
      let done = 0, lastEmit = 0;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        hash.update(value);
        if (!ws.write(value)) await new Promise((res) => ws.once('drain', res));
        done += value.length;
        const now = Date.now();
        if (now - lastEmit > 120) { lastEmit = now; this.set({ progress: total ? done / total : 0, done, total }); }
      }
      await new Promise((res, rej) => ws.end((e) => (e ? rej(e) : res())));
      if (digest && digest.startsWith('sha256:') && digest.slice(7) !== hash.digest('hex')) {
        fs.rmSync(out + '.part', { force: true });
        throw new Error('Die heruntergeladene Datei ist beschädigt (Prüfsumme stimmt nicht).');
      }
      fs.renameSync(out + '.part', out);
      this.file = out; this.readyVersion = version;
      this.set({ status: 'ready', progress: 1 });
    } catch (e) {
      this.set({ status: 'error', error: e.message });
    }
    return this.state;
  }

  /** Run the downloaded installer silently; it closes this app and starts the new version. */
  install() {
    if (this.state.status !== 'ready' || !this.file) return false;
    if (!this.state.supported) { this.set({ status: 'error', error: 'Updates gehen nur in der installierten Windows-App.' }); return false; }
    // Started through cmd's "start" so the installer isn't a child of this app.
    runDetached(this.file, '/S');
    this.installing = true;
    setTimeout(() => app.quit(), 300);
    return true;
  }
}

module.exports = { Updater, newer, runDetached };
