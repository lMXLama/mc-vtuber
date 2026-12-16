// App frame around the 3D view: title bar with quick actions and window buttons,
// sidebar navigation + search, bottom dock, dialogs, and the desktop overlay frame.
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const D = window.desktop;   // only present inside the desktop app (not in OBS)

export class Shell {
  constructor(app) {
    this.app = app;
    this.overlayState = { open: false, locked: false };
  }

  /** Control window. */
  init() {
    const app = this.app;
    document.body.classList.toggle('is-desktop', !!D);
    $('tb-logo').innerHTML = LOGO;

    // Icons in static markup
    document.querySelectorAll('[data-icon]').forEach((el) => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, +el.dataset.size || 18)); });

    // Home
    $('q-home').onclick = () => app.showHome(true);
    $('tb-brand').onclick = () => { if (document.body.classList.contains('view-studio')) app.showHome(true); };
    // Quick actions
    $('q-cam').onclick = () => app.toggleCamera();
    $('q-mic').onclick = () => app.toggleMic();
    $('q-cal').onclick = () => app.calibrate();
    $('q-overlay').onclick = () => this.toggleOverlay();
    $('q-obs').onclick = () => { app.gui.select(app.gui.folders.find((f) => f.isPage && f._title.startsWith('Stream')), false); this.setCollapsed(false); };
    $('q-hide').onclick = () => this.toggleHide();
    for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { app.setView(b.dataset.view); this.markView(b.dataset.view); };

    // Window buttons
    if (D) {
      $('w-min').onclick = () => D.minimize();
      $('w-max').onclick = () => D.maximize();
      $('w-close').onclick = () => D.close();
      D.onWindowState((s) => this.setMaximized(s.maximized));
      D.info().then((i) => this.setMaximized(i.maximized));
      D.overlay.onState((s) => { this.overlayState = s; this.update(); });
      D.overlay.get().then((s) => { this.overlayState = s; this.update(); });
      $('titlebar').addEventListener('dblclick', (e) => { if (!e.target.closest('button,input')) D.maximize(); });
    }

    // Search (Ctrl+K)
    const input = $('search');
    input.addEventListener('input', () => {
      const n = app.gui.search(input.value);
      $('search-empty').hidden = !input.value.trim() || n > 0;
      $('panel').classList.toggle('searching', !!input.value.trim());
      if (input.value.trim()) this.setCollapsed(false);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; input.dispatchEvent(new Event('input')); input.blur(); } });
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); this.setCollapsed(false); input.focus(); input.select(); }
    });
    $('panel-collapse').onclick = () => this.setCollapsed(true);

    try { this.setCollapsed(localStorage.getItem('mcvt.panelCollapsed') === '1'); } catch {}
    this.update();
    setInterval(() => this.update(), 400);
  }

  /** Sidebar page clicked: clicking the open page again collapses the sidebar. */
  onSelect(page, again) {
    if (again) return this.setCollapsed(!document.body.classList.contains('panel-collapsed'));
    this.setCollapsed(false);
    $('panel-body').scrollTop = 0;
  }
  setCollapsed(c) {
    document.body.classList.toggle('panel-collapsed', c);
    try { localStorage.setItem('mcvt.panelCollapsed', c ? '1' : '0'); } catch {}
  }
  setMaximized(m) {
    document.body.classList.toggle('maximized', m);
    $('w-max').innerHTML = icon(m ? 'restore' : 'max', 16);
  }
  markView(name) { document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name)); }

  toggleHide() {
    const on = document.body.classList.toggle('hide-ui');
    if (on) this.app.toast('Oberfläche ausgeblendet. H drückt sie wieder ein.');
  }

  async toggleOverlay() {
    if (!D) return this.app.toast('Das Desktop-Overlay gibt es nur in der Desktop-App', true);
    this.overlayState = await D.overlay.set({ open: !this.overlayState.open });
    this.update();
    if (this.overlayState.open) this.app.toast('Desktop-Overlay geöffnet. Zum Verschieben an der oberen Leiste ziehen.');
  }
  async toggleOverlayLock() {
    if (!D) return;
    if (!this.overlayState.open) this.overlayState = await D.overlay.set({ open: true });
    this.overlayState = await D.overlay.set({ locked: !this.overlayState.locked });
    this.update();
    this.app.toast(this.overlayState.locked ? 'Overlay fixiert: Klicks gehen durch. Lösen mit Strg + Umschalt + L.' : 'Overlay gelöst: verschieben und Größe ändern möglich.');
  }

  /** Sync the title bar and buttons with what's running. */
  update() {
    const app = this.app;
    if (!app.tracker) return;
    const cam = app.tracker.running, mic = app.mic.running;
    $('q-cam').classList.toggle('on', cam);
    $('q-cam').querySelector('span').textContent = cam ? 'Webcam an' : 'Webcam';
    $('q-mic').classList.toggle('on', mic);
    $('q-mic').querySelector('span').textContent = mic ? 'Mikro an' : 'Mikro';
    app.camButton?.name(cam ? 'Webcam stoppen' : 'Webcam starten').active(cam);
    app.micButton?.name(mic ? 'Mikrofon stoppen' : 'Mikrofon starten').active(mic);
    const ov = this.overlayState;
    $('q-overlay').classList.toggle('on', !!ov.open);
    app.overlayBtn?.name(ov.open ? 'Desktop-Overlay schließen' : 'Desktop-Overlay öffnen').active(!!ov.open);
    app.lockBtn?.name(ov.locked ? 'Overlay lösen' : 'Overlay fixieren (Klicks durchlassen)').icon(ov.locked ? 'unlock' : 'lock').active(!!ov.locked);
    const obs = $('q-obs');
    const connected = app.link?.connected;
    obs.classList.toggle('on', !!app.overlays);
    obs.classList.toggle('err', !connected);
    obs.querySelector('span').textContent = !connected ? 'OBS offline' : app.overlays ? `OBS · ${app.overlays}` : 'OBS';
    obs.title = !connected ? 'Interner Server nicht erreichbar' : app.overlays ? `${app.overlays} OBS-Browserquelle(n) verbunden` : 'Keine OBS-Browserquelle verbunden. Klicken für die Einrichtung.';
  }

  setAvatarName(name, type) {
    $('tb-avatar').textContent = name || '';
    $('tb-avatar').dataset.type = type || '';
  }

  /** "Update ready" notice with a restart button. */
  updateReady(version) {
    const t = $('update-toast');
    t.innerHTML = `${icon('sparkle', 16)}<span>Update <b>${version}</b> ist bereit</span><button class="btn primary sm">Jetzt neu starten</button><button class="x" title="Später">${icon('close', 14)}</button>`;
    t.hidden = false;
    requestAnimationFrame(() => t.classList.add('show'));
    t.querySelector('.btn').onclick = () => D?.update.install();
    t.querySelector('.x').onclick = () => { t.classList.remove('show'); setTimeout(() => (t.hidden = true), 300); };
  }

  /** Text input dialog. Resolves with the text, or null when cancelled. */
  prompt(title, value = '', okLabel = 'OK') {
    return new Promise((resolve) => {
      const m = $('modal');
      m.innerHTML = `<div class="modal-card"><h3></h3><input class="modal-input" type="text" maxlength="60" spellcheck="false"><div class="modal-btns"><button class="btn ghost" data-r="0">Abbrechen</button><button class="btn primary" data-r="1"></button></div></div>`;
      m.querySelector('h3').textContent = title;
      m.querySelector('[data-r="1"]').textContent = okLabel;
      const inp = m.querySelector('input');
      inp.value = value;
      m.hidden = false;
      inp.focus(); inp.select();
      const done = (ok) => { const v = inp.value.trim(); m.hidden = true; m.innerHTML = ''; resolve(ok && v ? v : null); };
      inp.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      m.onclick = (e) => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === m) done(false); };
    });
  }

  /** Small in-app dialog instead of the browser's confirm(). */
  confirm(text, okLabel = 'OK', danger = false) {
    return new Promise((resolve) => {
      const m = $('modal');
      m.innerHTML = `<div class="modal-card"><p></p><div class="modal-btns"><button class="btn ghost" data-r="0">Abbrechen</button><button class="btn ${danger ? 'danger' : 'primary'}" data-r="1"></button></div></div>`;
      m.querySelector('p').textContent = text;
      m.querySelector('[data-r="1"]').textContent = okLabel;
      m.hidden = false;
      const done = (r) => { m.hidden = true; m.innerHTML = ''; window.removeEventListener('keydown', key); resolve(r); };
      const key = (e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
      window.addEventListener('keydown', key);
      m.onclick = (e) => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === m) done(false); };
      m.querySelector('[data-r="1"]').focus();
    });
  }

  /** Desktop overlay window: a slim frame to drag/close that hides when locked. */
  initDesktopOverlay() {
    document.body.classList.add('desktop-overlay');
    const bar = $('ov-chrome');
    bar.hidden = false;
    bar.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, 15)));
    $('ov-lock').onclick = () => D.overlay.set({ locked: true });
    $('ov-close').onclick = () => D.close();
    const apply = (s) => document.body.classList.toggle('ov-locked', !!s.locked);
    D?.overlay.onState(apply);
    D?.overlay.get().then(apply);
  }
}

// Pixel-art app logo (original design).
const LOGO = `<svg viewBox="0 0 16 16" width="22" height="22" shape-rendering="crispEdges" aria-hidden="true">
<rect width="16" height="16" rx="3.5" fill="#3ee08f"/>
<rect x="3" y="3" width="10" height="10" fill="#0c1410"/>
<rect x="3" y="3" width="10" height="3" fill="#1d2b23"/>
<rect x="5" y="8" width="2" height="2" fill="#3ee08f"/><rect x="9" y="8" width="2" height="2" fill="#3ee08f"/>
<rect x="6" y="11" width="4" height="1" fill="#3ee08f"/></svg>`;
