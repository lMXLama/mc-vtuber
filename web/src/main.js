import * as THREE from 'three';
import { Stage, CAMERA_PRESETS } from './scene.js';
import { Avatar } from './model.js';
import { FaceTracker, PoseFilter } from './tracking.js';
import { defaultSkin, skinFromFile, skinFromUsername, storeSkin, storedSkin, clearStoredSkin } from './skin.js';
import { loadSettings, saveSettings, mergeImported, DEFAULTS } from './settings.js';
import { buildGui } from './ui.js';
import { Mic, MouthGate, FaceMouthGate } from './audio.js';
import { FaceEditor } from './editor.js';
import { autoPatches } from './faces.js';
import { drawOverlay, drawBody, drawHands } from './overlay.js';
import { ArmFilter } from './arms.js';
import { Background, loadBackgroundFile, saveBackgroundFile } from './background.js';
import { fetchState, fetchBackground, uploadBackground, deleteBackground, Link, packPose } from './sync.js';
import { prepareSkin, loadImage } from './skin.js';
import { Shell } from './shell.js';
import { icon } from './icons.js';
import { VrmAvatar, HandSolver } from './vrm.js';
import { Home } from './home.js';
import { initI18n } from './i18n.js';
import { chooseLanguage, showTour } from './onboarding.js';

const $ = (id) => document.getElementById(id);
// /overlay = the OBS Browser Source: no UI, no webcam, just the model driven by the control page.
const OVERLAY = location.pathname.startsWith('/overlay') || new URLSearchParams(location.search).has('overlay');
// ?desktop = the app's own transparent always-on-top overlay window.
const DESKTOP_OVERLAY = OVERLAY && new URLSearchParams(location.search).has('desktop') && !!window.desktop;

class App {
  async init() {
    this.overlay = OVERLAY;
    if (OVERLAY) document.body.classList.add('overlay-mode');
    else await this.setupLanguage();
    this.shell = new Shell(this);
    if (DESKTOP_OVERLAY) this.shell.initDesktopOverlay();
    // The server holds the shared state (which avatar, its settings) so OBS sees the same setup.
    const preferLocal = false;
    const server = await fetchState();
    this.settings = mergeImported(server?.settings || {});
    this.current = server?.avatar || null;     // { id, type, name, updated }

    this.stage = new Stage($('stage'));
    this.avatar = new Avatar();                // Minecraft model
    this.vrm = new VrmAvatar();                // VRM model
    this.stage.scene.add(this.avatar.root, this.vrm.root);
    this.handSolver = new HandSolver();
    this.tracker = new FaceTracker($('video'));
    this.tracker.onEnded = () => this.reconnectCamera();
    this.filter = new PoseFilter();
    this.armFilter = new ArmFilter();
    this.mic = new Mic();
    this.gate = new MouthGate();
    this.faceGate = new FaceMouthGate();
    this.overlays = 0;

    // Background: server copy first; otherwise the browser's own copy (and share it).
    this.bg = new Background($('bg'));
    const serverBg = preferLocal ? null : await fetchBackground();
    if (serverBg) await this.bg.setFile(serverBg, !OVERLAY).catch(() => {});
    else if (!OVERLAY) {
      const local = await loadBackgroundFile();
      if (local) { await this.bg.setFile(local, false).catch(() => {}); uploadBackground(local).catch(() => {}); }
    }
    if (server?.skin) {
      try { this.skin = prepareSkin(await loadImage(server.skin)); } catch { this.skin = null; }
    }
    this.skin ||= defaultSkin();
    if (!OVERLAY) this.editor = new FaceEditor(this);
    if (OVERLAY) await this.applyRemoteState(server || {}, true);
    else {
      if (!this.settings.face.patches) this.regenerateFaces(true);
      this.rebuildModel();
    }
    this.applyLighting();
    this.applyScene();
    this.stage.setCamera(this.settings.scene.camera || CAMERA_PRESETS.upper);

    this.link = new Link(OVERLAY ? 'overlay' : 'control', (m) => this.onLink(m), DESKTOP_OVERLAY ? 'desktop' : 'obs');
    this.last = this.lastRender = this.lastPoseSent = performance.now();
    this.renderCount = 0; this.renderFps = 0; this.fpsT = this.last;
    this.applyPerf();
    this.stage.renderer.setAnimationLoop(() => this.frame());
    if (OVERLAY) return;   // the overlay only draws what the control page sends

    this.stage.controls.addEventListener('end', () => { this.settings.scene.camera = this.stage.getCamera(); this.save(); });
    this.stage.controls.addEventListener('change', () => {
      const now = performance.now();
      if (this.overlays && now - (this._camSent || 0) > 40) { this._camSent = now; this.link.send({ type: 'camera', camera: this.stage.getCamera() }); }
    });
    this.rebuildGui();
    this.shell.init();
    this.setupInput();
    this.setupBackgroundTicks();
    this.status('Bereit. Oben auf „Webcam“ klicken, um das Tracking zu starten.', 'warn');
    this.home = new Home(this);
    this.home.init();
    // Start on the home screen, or straight in the last avatar (app setting).
    const appSet = window.desktop ? await window.desktop.settings.get().catch(() => ({})) : {};
    this.appSettings = { ...appSet, ...this.appSettings };
    const list = await fetch('/api/avatars').then((r) => r.json()).catch(() => []);
    const last = list.find((a) => a.id === this.current?.id) || list.find((a) => a.lastUsed) || list[0];
    if (last) await this.openAvatar(last.id, { silent: true }).catch((e) => console.warn(e));
    if (appSet.startView === 'last' && last) this.showStudio(false); else this.showHome(false);
    if (!this.appSettings.onboarded) this.tour();

    // Load the tracking model in the background so the page appears immediately.
    this.trackerReady = this.tracker.init().then(() => this.applyArms()).catch((e) => { console.error(e); this.status(`Gesichtstracking konnte nicht laden: ${e.message}. Beim ersten Start wird eine Internetverbindung gebraucht.`, 'err'); throw e; });
    // Turn the webcam/mic back on if they were on last time.
    if (this.settings.tracking.autoStart || new URLSearchParams(location.search).has('autostart')) this.startCamera();
    if (this.settings.audio.autoStart) this.startMic();
    this.refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', () => this.refreshDevices());
  }

  /** First start: choose the language (before any UI is built). */
  async setupLanguage() {
    const D = window.desktop;
    if (D) {
      $('w-min').onclick = () => D.minimize(); $('w-close').onclick = () => D.close();
      for (const id of ['w-min', 'w-close']) { const el = $(id); el.innerHTML = icon(el.dataset.icon, 16); el.removeAttribute('data-icon'); }
    }
    let set = {};
    try { set = D ? await D.settings.get() : JSON.parse(localStorage.getItem('mcvt.app') || '{}'); } catch {}
    if (!set.language) {
      set.language = await chooseLanguage();
      if (D) await D.settings.set({ language: set.language }); else localStorage.setItem('mcvt.app', JSON.stringify(set));
    }
    initI18n(set.language);
    this.appSettings = set;
  }
  async tour() {
    await showTour();
    this.appSettings.onboarded = true;
    if (window.desktop) await window.desktop.settings.set({ onboarded: true });
    else localStorage.setItem('mcvt.app', JSON.stringify(this.appSettings));
  }

  // ---------------------------------------------------------------- OBS link
  onLink(m) {
    if (!this.overlay) {
      if (m.type === 'open') this.pushState(true);              // (re)connected: make sure the server is current
      if (m.type === 'overlays') { this.overlays = m.count; this.desktopOverlays = m.desktop || 0; this.obsStatus?.(); }
      if (m.type === 'closed') { this.overlays = 0; this.obsStatus?.(); }
      if (m.type === 'avatars' && this.home?.visible) this.home.refresh();
      if (m.type === 'download') this.home?.onDownload(m);
      return;
    }
    switch (m.type) {
      case 'open':
        // Catch up on anything that changed while disconnected.
        this.queue(async () => { const st = await fetchState(); if (st) await this.applyRemoteState(st); await this.refreshRemoteBackground(); });
        break;
      case 'state': this.queue(() => this.applyRemoteState(m.state)); break;
      case 'background': this.queue(() => this.refreshRemoteBackground()); break;
      case 'camera': this.stage.setCamera(m.camera); break;
      case 'pose': this.remotePose = m; break;
      case 'rig': this.remoteRig = m; break;
    }
  }
  queue(fn) { this._q = (this._q || Promise.resolve()).then(fn).catch((e) => console.warn(e)); }

  /** OBS overlay: follow the control window (which avatar, its settings, skin). */
  async applyRemoteState(state, first = false) {
    const next = mergeImported(state?.settings || {});
    const av = state?.avatar || { type: 'minecraft' };
    const vrmKey = av.type === 'vrm' ? `${av.id}:${av.modelVersion || ''}` : null;
    const camChanged = first || JSON.stringify(next.scene.camera) !== JSON.stringify(this.settings.scene.camera);
    if (av.type === 'vrm') {
      if (vrmKey !== this._vrmKey) {
        this._vrmKey = vrmKey;
        await this.vrm.load(`/api/avatars/${av.id}/model?v=${encodeURIComponent(av.modelVersion || '')}`, next);
      }
      this.settings = next;
      this.vrm.applySettings(next);
      this.avatar.root.visible = false;
      this.vrm.root.visible = true;
    } else {
      this._vrmKey = null;
      this.vrm.dispose();
      let skinChanged = false;
      if (state?.skin && state.skin !== this.skin?.dataURL) {
        this.skin = prepareSkin(await loadImage(state.skin));
        skinChanged = true;
      }
      const key = (s) => JSON.stringify([s.model, s.face, s.skin.arms]);
      const rebuild = first || skinChanged || key(next) !== key(this.settings) || !this.avatar.root.visible;
      this.settings = next;
      if (!this.settings.face.patches) this.settings.face.patches = autoPatches(this.skin, this.settings.model.showOuter);
      if (rebuild) this.avatar.build(this.skin, this.settings); else this.avatar.settings = next;
      this.avatar.root.visible = true;
    }
    this.current = av;
    if (first) return;
    this.applyLighting(); this.applyScene(); this.applyPerf();
    if (camChanged && next.scene.camera) this.stage.setCamera(next.scene.camera);
  }

  async refreshRemoteBackground() {
    const blob = await fetchBackground();
    if (blob) await this.bg.setFile(blob, false); else await this.bg.clearFile();
    this.applyScene();
  }

  /** Send settings + skin to the server (saved there and passed to OBS overlays). */
  pushState(now = false) {
    if (this.overlay || !this.link) return;
    clearTimeout(this._pushT);
    if (!this.current) return;
    const go = () => this.link.send({ type: 'state', state: {
      avatar: { id: this.current.id, type: this.current.type, name: this.current.name, modelVersion: this.current.modelVersion },
      settings: this.settings,
      skin: this.isVrm ? null : this.skin.dataURL,
    } });
    if (now) go(); else this._pushT = setTimeout(go, 250);
  }

  /** The OBS overlay URL, and copying it. */
  get overlayUrl() { return `${location.origin}/overlay`; }
  async copyOverlayUrl() {
    try {
      if (window.desktop) await window.desktop.copy(this.overlayUrl); else await navigator.clipboard.writeText(this.overlayUrl);
      this.toast(`${this.overlayUrl} kopiert. In OBS eine Browserquelle hinzufügen und einfügen.`);
    } catch { this.toast(`Bitte manuell kopieren: ${this.overlayUrl}`, true); }
  }

  /**
   * Browsers stop animation frames when the window is minimised or covered (e.g. by OBS).
   * A worker timer keeps tracking and sending poses to OBS while the page is hidden.
   */
  setupBackgroundTicks() {
    const src = 'let t=null;onmessage=(e)=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data);};';
    this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.ticker.onmessage = () => { if (document.hidden) this.frame(); };
    const update = () => this.ticker.postMessage(document.hidden ? 1000 / 30 : 0);
    document.addEventListener('visibilitychange', update);
    update();
  }

  frame() {
    const now = performance.now();
    if (this.overlay) return this.overlayFrame(now);
    const hidden = document.hidden;
    // Tracking runs every display frame, so no webcam frames are missed even when rendering is capped.
    if (this.tracker.running && this.tracker.poll()) this.freshTrack = true;
    const cap = this.settings.perf.maxFps;
    if (cap) {
      const interval = 1000 / cap, elapsed = now - this.lastRender;
      if (elapsed < interval - 0.5) return;
      this.lastRender = now - (elapsed % interval);   // keeps an even cadence on 120/144 Hz screens
    }
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const fresh = this.freshTrack;
    this.freshTrack = false;
    let pose = this.filter.update(this.tracker.running ? this.tracker.raw : null, this.settings, dt, now, this.tracker.seq);
    pose.arms = this.armFilter.update(this.tracker.running ? this.tracker.poseImage : null, this.tracker.poseWorld, this.settings, dt);
    if (this.tracker.running) {
      const seen = !!this.tracker.raw;
      const armsTxt = this.settings.arms.enabled
        ? ` · Arme: ${[pose.arms.left.seen && 'L', pose.arms.right.seen && 'R'].filter(Boolean).join(' ') || 'nicht im Bild'}` : '';
      const msg = seen ? `Tracking · ${this.tracker.fps.toFixed(0)} fps${armsTxt}`
        : pose.lost ? 'Gesicht verloren: letzte Pose wird gehalten' : 'Kein Gesicht erkannt. Licht prüfen und in die Kamera schauen.';
      this.status(msg, seen ? 'ok' : 'warn', true);
      if (fresh && !hidden) this.drawPreview(pose);
    }
    this.updateMouth(pose, now, dt);
    const showing = !hidden && !document.body.classList.contains('view-home');
    if (this.isVrm) {
      const hands = this.handSolver.update(this.tracker.running ? this.tracker.hands : null, this.settings, dt);
      this.vrm.update(pose, this.settings, dt, hands);
      if (this.overlays && now - this.lastPoseSent > 15) { this.lastPoseSent = now; this.link.send(this.vrm.packRig()); }
      if (!showing) return;
      this.stage.render();
      this.countFps(now);
      return;
    }
    const forced = this.editor.previewState();
    if (forced) pose = { ...pose, blinkR: forced.eyeR, blinkL: forced.eyeL, mouthLevel: forced.mouth, talk: 0 };
    // Stream the pose to OBS overlays (at most ~60 times a second).
    if (this.overlays && now - this.lastPoseSent > 15) { this.lastPoseSent = now; this.link.send(packPose(pose)); }
    if (!showing) return;   // nobody can see the 3D view: skip drawing, keep tracking
    this.avatar.update(pose, this.settings);
    this.stage.render();
    this.countFps(now);
  }

  /** OBS overlay: animate the model from the latest pose the control page sent. */
  overlayFrame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.current?.type === 'vrm') {
      this.vrm.applyRig(this.remoteRig, dt);
      this.remoteRig = null;
      this.stage.render();
      return;
    }
    const r = this.remotePose;
    const p = (this._rp ||= {
      headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, blinkL: false, blinkR: false, mouthLevel: 0, talk: 0, t: 0,
      arms: { left: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false }, right: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false } },
    });
    p.t += dt;
    if (r) {
      for (const k of ['headYaw', 'headPitch', 'headRoll', 'lean', 'blinkL', 'blinkR', 'mouthLevel', 'talk']) p[k] = r[k];
      for (const side of ['left', 'right']) {
        const src = r.arms?.[side], dst = p.arms[side];
        if (!src) { dst.w = 0; continue; }
        dst.q.fromArray(src.q); dst.qe.fromArray(src.qe); dst.w = src.w; dst.seen = src.seen;
      }
    }
    this.avatar.update(p, this.settings);
    this.stage.render();
  }

  countFps(now) {
    this.renderCount++;
    if (now - this.fpsT < 500) return;
    this.renderFps = (this.renderCount * 1000) / (now - this.fpsT);
    this.renderCount = 0; this.fpsT = now;
    const el = $('fps');
    if (!this.settings.perf.showFps) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    const t = this.tracker, cam = t.cameraInfo;
    const parts = [`Render <b>${this.renderFps.toFixed(0)}</b> fps`];
    if (this.overlays || this.desktopOverlays) parts.push(`Overlays <b>${(this.overlays || 0) + (this.desktopOverlays || 0)}</b>`);
    if (t.running) {
      parts.push(`Tracking <b>${t.fps.toFixed(0)}</b> fps`);
      if (cam) parts.push(`Webcam ${cam.width}×${cam.height} @ ${Math.round(cam.fps)}`);
      parts.push(`Gesicht ${t.faceMs.toFixed(1)} ms` + (t.pose ? ` · Körper ${t.poseMs.toFixed(1)} ms` : '') + (t.handLm ? ` · Hände ${t.handMs.toFixed(1)} ms` : ''));
    }
    el.innerHTML = parts.join('<span class="sep">|</span>');
  }

  /** Apply the Performance settings that don't need a restart. */
  applyPerf() {
    const p = this.settings.perf;
    this.stage.setRenderScale(p.renderScale);
    this.tracker.bodyEvery = Math.max(1, p.bodyEvery | 0);
    if (!p.showFps) $('fps').style.display = 'none';
  }

  /** One click: the cheap options for slower PCs. */
  fastPreset() {
    const s = this.settings;
    Object.assign(s.perf, { bodyEvery: 2, renderScale: 0.75, shadowSize: 1024, showFps: true });
    s.arms.quality = 'lite';
    s.lighting.shadows = false;
    s.tracking.overlay = s.tracking.overlay === 'mesh' ? 'contours' : s.tracking.overlay;
    this.applyPerf(); this.applyLighting(); this.applyArms(); this.save();
    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
    this.toast('Schnell-Preset aktiv: Lite-Körpertracker, Arme jedes 2. Bild, 75 % Auflösung, keine Schatten');
  }

  // ---------------------------------------------------------------- model / scene
  get isVrm() { return this.current?.type === 'vrm'; }
  /** Camera views. VRM heads are smaller than Minecraft heads, so frame around the real head. */
  preset(name) {
    const head = this.isVrm && this.vrm.headY?.();
    if (!head) return CAMERA_PRESETS[name];
    if (name === 'head') return { pos: [0, head + 0.3, 27], target: [0, head - 0.8, 0] };
    if (name === 'upper') return { pos: [0, head - 2, 40], target: [0, head - 4.5, 0] };
    return CAMERA_PRESETS.full;
  }
  rebuildModel() {
    if (this.isVrm) { this.vrm.applySettings(this.settings); return; }
    this.avatar.build(this.skin, this.settings);
    this.editor?.refresh();
  }

  /** Settings for a new avatar: defaults, plus your current tracking/mic/scene setup. */
  carryOverSettings(type) {
    const d = DEFAULTS(), s = this.settings;
    if (!s) return d;
    const copy = (o) => JSON.parse(JSON.stringify(o));
    for (const k of ['tracking', 'audio', 'perf', 'obs', 'arms', 'lighting', 'animation']) d[k] = copy(s[k]);
    d.scene = { ...copy(s.scene), camera: null };
    return d;
  }

  /** Load an avatar from the library into the studio (its model and its settings). */
  async openAvatar(id, { silent = false } = {}) {
    const r = await fetch(`/api/avatars/${id}`);
    if (!r.ok) throw new Error(`Avatar nicht gefunden (${r.status})`);
    const a = await r.json();
    const settings = mergeImported(a.settings || this.carryOverSettings(a.type));
    // Devices and calibration are about you and your PC, not the avatar: keep them.
    if (this.settings && a.settings) {
      settings.tracking.deviceId = this.settings.tracking.deviceId;
      settings.audio.deviceId = this.settings.audio.deviceId;
    }
    this.status(`Lade ${a.name}…`, 'warn');
    if (a.type === 'vrm') {
      await this.vrm.load(`/api/avatars/${a.id}/model?v=${a.updated}`, settings);
      this.avatar.root.visible = false;
      this.vrm.root.visible = true;
      this.editor?.toggle(false);
    } else {
      this.vrm.dispose();
      try { this.skin = a.skin ? prepareSkin(await loadImage(a.skin)) : defaultSkin(); } catch { this.skin = defaultSkin(); }
      this.avatar.root.visible = true;
    }
    this.current = { id: a.id, type: a.type, name: a.name, modelVersion: a.type === 'vrm' ? String(a.updated) : '', source: a.source, meta: this.vrm.meta };
    this.settings = settings;
    if (a.type !== 'vrm') { if (!settings.face.patches) this.regenerateFaces(true); this.rebuildModel(); }
    this.filter.reset(); this.armFilter.reset(); this.handSolver.reset();
    this.rebuildGui();
    this.applyLighting(); this.applyScene(); this.applyPerf(); this.applyArms();
    this.stage.setCamera(settings.scene.camera || this.preset('upper'));
    this.shell?.setAvatarName(a.name, a.type);
    if (!silent) fetch(`/api/avatars/${a.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lastUsed: Date.now() }) }).catch(() => {});
    this.pushState(true);
    if (this.tracker.running) this.status('Tracking läuft', 'ok'); else this.status('Bereit. Oben auf „Webcam“ klicken, um das Tracking zu starten.', 'warn');
    return a;
  }

  rebuildGui() {
    if (this.overlay) return;
    $('rail').innerHTML = '';
    $('panel-body').querySelectorAll('.page').forEach((p) => p.remove());
    this.overlayBtn = this.lockBtn = null;
    this.gui = buildGui(this, { rail: $('rail'), body: $('panel-body'), onSelect: (p, again) => this.shell.onSelect(p, again) });
    this.applyDeviceLists();
    this.shell?.update();
  }

  showStudio(animate = true) {
    const b = document.body;
    b.classList.remove('view-home', 'home-returning');
    b.classList.add('view-studio');
    if (animate) {
      b.classList.add('studio-entering');
      clearTimeout(this._enterT);
      this._enterT = setTimeout(() => b.classList.remove('studio-entering'), 1600);
      this.stage.flyIn(this.settings.scene.camera || this.preset('upper'));
    }
    this.stage.resize();
    this.shell?.update();
  }
  showHome(fromStudio = true) { this.home.show(fromStudio); this.shell?.update(); }
  /** Re-guess the expression faces from the skin (unless the user has painted their own). */
  regenerateFaces(force = false) {
    const f = this.settings.face;
    if (!force && !f.autoGenerated) return false;
    f.patches = autoPatches(this.skin, this.settings.model.showOuter);
    f.autoGenerated = true;
    this.avatar.invalidateFaces();   // head is rebuilt on the next frame
    this.save();
    return true;
  }
  applyLighting() { this.stage.applyLighting(this.settings); }
  applyScene() {
    // In OBS the background is usually transparent so the model sits on top of your scene.
    const s = this.settings;
    const eff = this.overlay && (s.obs.transparent || DESKTOP_OVERLAY) ? { ...s, scene: { ...s.scene, background: 'transparent' } } : s;
    this.stage.applyScene(eff);
    this.bg?.apply(eff.scene);
    if (this.overlay) { this.stage.controls.enabled = false; return; }
    const tr = this.settings.tracking, pv = $('preview');
    pv.style.display = this.tracker?.running && tr.showPreview ? 'block' : 'none';
    pv.classList.toggle('mirror', tr.mirror);
    pv.classList.toggle('keep', tr.previewOnStream);
    pv.style.width = { small: '240px', medium: '320px', large: '460px' }[tr.previewSize] || '320px';
    if (this.tracker && !tr.showPreview) $('overlay').getContext('2d').clearRect(0, 0, 1e4, 1e4);
  }
  setView(name) {
    this.shell?.markView(name);
    this.stage.setCamera(this.preset(name));
    this.settings.scene.camera = this.stage.getCamera();
    this.save();
  }
  save() {
    if (this.overlay) return;
    saveSettings(this.settings);
    this.pushState();
    $('preview').classList.toggle('mirror', this.settings.tracking.mirror);
  }

  // ---------------------------------------------------------------- skins
  setSkin(skin, label) {
    this.skin = skin;
    const regenerated = this.regenerateFaces();
    this.rebuildModel();
    this.save();
    this.toast(`${label} geladen${skin.slim ? ' (schmale Arme erkannt)' : ''}${regenerated ? '' : '. Deine gemalten Gesichter bleiben erhalten (im Gesichts-Editor neu generieren)'}`);
  }
  pickSkinFile() { $('file-skin').click(); }

  // ---------------------------------------------------------------- background image
  pickBackgroundFile() { $('file-bg').click(); }
  async setBackgroundFile(file) {
    try {
      await this.bg.setFile(file);
      uploadBackground(file).catch((e) => this.toast(`OBS bekommt diesen Hintergrund nicht: ${e.message}`, true));
      this.settings.scene.background = 'image';
      this.applyScene(); this.save(); this.refreshGui();
      this.toast(`Hintergrund: ${file.name || 'Bild'}`);
    } catch (e) { this.toast(`Hintergrund nicht nutzbar: ${e.message}`, true); }
  }
  useBackgroundUrl() {
    const url = this.settings.scene.bgUrl.trim();
    if (!/^https?:\/\//i.test(url) && !url.startsWith('data:image')) return this.toast('Bitte einen Link mit http:// oder https:// einfügen', true);
    // A URL only takes effect when there's no uploaded file, so drop the file.
    deleteBackground();
    this.bg.clearFile().then(() => {
      this.settings.scene.background = 'image';
      this.applyScene(); this.save(); this.refreshGui();
      this.toast('Hintergrund aus Link gesetzt');
    });
  }
  async removeBackground() {
    await this.bg.clearFile();
    await deleteBackground();
    this.settings.scene.bgUrl = '';
    this.settings.scene.background = 'color';
    this.applyScene(); this.save(); this.refreshGui();
    this.toast('Hintergrundbild entfernt');
  }
  refreshGui() { for (const c of this.gui?.controllersRecursive() ?? []) c.updateDisplay(); }

  /** Dropped/picked image: a skin if it has skin dimensions, otherwise a background. */
  async loadImageFile(file) {
    if (file.name.endsWith('.json')) return this.applyImported(file);
    if (/\.(vrm|glb)$/i.test(file.name)) return this.home.createFromVrmFile(file);
    if (this.isVrm && file.type.startsWith('image/')) return this.setBackgroundFile(file);
    if (file.type.startsWith('video/')) return this.setBackgroundFile(file);
    try { this.setSkin(await skinFromFile(file), file.name); }
    catch (e) {
      if (/Kein Minecraft-Skin/.test(e.message)) return this.setBackgroundFile(file);
      this.toast(e.message, true);
    }
  }
  async loadSkinFile(file) {
    try { this.setSkin(await skinFromFile(file), file.name); } catch (e) { this.toast(e.message, true); }
  }
  async loadUsername() {
    const name = this.settings.skin.username;
    if (!name) return this.toast('Bitte zuerst einen Namen eingeben', true);
    try { this.setSkin(await skinFromUsername(name), `Skin von ${name}`); this.save(); } catch (e) { this.toast(e.message, true); }
  }
  resetSkin() { this.skin = defaultSkin(); this.regenerateFaces(); this.rebuildModel(); this.save(); this.toast('Standard-Skin wird verwendet'); }

  // ---------------------------------------------------------------- webcam
  async toggleCamera() { if (this.tracker.running) this.stopCamera(); else this.startCamera(); }
  async startCamera() {
    try {
      this.status('Webcam startet…', 'warn');
      await this.trackerReady;
      const p = this.settings.perf;
      await this.tracker.start(this.settings.tracking.deviceId, { fps: p.cameraFps, res: p.cameraRes });
      const cam = this.tracker.cameraInfo;
      if (cam && p.cameraFps > 30 && cam.fps && cam.fps < p.cameraFps - 1) {
        this.toast(`Deine Webcam läuft mit ${Math.round(cam.fps)} fps. ${p.cameraFps} fps bietet sie bei dieser Auflösung nicht an`);
      }
      this.settings.tracking.autoStart = true; this.save();
      this.shell.update();
      this.applyScene();
      this.refreshDevices();
      return true;
    } catch (e) {
      console.error(e);
      const msg = e.name === 'NotAllowedError' ? 'Kein Zugriff auf die Webcam. In Windows unter Datenschutz → Kamera den Zugriff für Desktop-Apps erlauben.'
        : e.name === 'NotReadableError' ? 'Webcam wird gerade von einer anderen App benutzt (Discord, Teams, OBS…).' : `Webcam-Fehler: ${e.message}`;
      this.status(msg, 'err');
      return false;
    }
  }
  /** The camera was switched off from outside (Windows, another app): keep trying to get it back. */
  async reconnectCamera() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.tracker.stop();
    this.toast('Die Webcam wurde von Windows oder einer anderen App abgeschaltet. Verbinde neu…', true);
    while (this.settings.tracking.autoStart && !this.tracker.running) {
      await new Promise((r) => setTimeout(r, 2000));
      if (!this.settings.tracking.autoStart || this.tracker.running) break;   // stopped or restarted by hand
      if (await this.startCamera()) { this.toast('Webcam wieder verbunden'); break; }
    }
    this.reconnecting = false;
  }
  stopCamera() {
    this.tracker.stop();
    this.filter.reset();
    this.armFilter.reset();
    this.settings.tracking.autoStart = false; this.save();
    this.shell.update();
    this.applyScene();
    this.status('Webcam gestoppt', 'warn');
  }
  // ---------------------------------------------------------------- microphone
  toggleMic() { if (this.mic.running) this.stopMic(); else this.startMic(); }
  async startMic() {
    try {
      const a = this.settings.audio;
      await this.mic.start(a.deviceId, a.noiseSuppression);
      a.autoStart = true; this.save();
      this.shell.update();
      this.applyScene();
      this.refreshDevices();
      if (this.mic.suspended) this.toast('Einmal irgendwo ins Fenster klicken, um das Mikro einzuschalten');
    } catch (e) {
      console.error(e);
      this.toast(e.name === 'NotAllowedError' ? 'Kein Zugriff aufs Mikrofon. In Windows unter Datenschutz → Mikrofon erlauben.' : `Mikrofon-Fehler: ${e.message}`, true);
    }
  }
  /**
   * Webcams and microphones for the two drop-downs. Kept in a list, because the settings
   * panel is rebuilt whenever you open an avatar; refreshed when devices are plugged in.
   */
  async refreshDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = { 'Standard-Kamera': '' }, mics = { 'Standard-Mikrofon': '' };
      let c = 0, m = 0;
      for (const d of all) {
        if (!d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications') continue;
        if (d.kind === 'videoinput') cams[d.label || `Kamera ${++c}`] = d.deviceId;
        if (d.kind === 'audioinput') mics[d.label || `Mikrofon ${++m}`] = d.deviceId;
      }
      this.deviceLists = { cams, mics };
    } catch (e) { console.warn('devices', e); }
    this.applyDeviceLists();
  }
  applyDeviceLists() {
    if (!this.deviceLists) return;
    this.deviceCtrl?.options(this.deviceLists.cams);
    this.micDeviceCtrl?.options(this.deviceLists.mics);
  }

  stopMic() {
    this.mic.stop();
    this.settings.audio.autoStart = false; this.save();
    this.shell.update();
    this.applyScene();
  }
  /** Mouth level from the mic, the face tracker, or a combination of the two. */
  updateMouth(pose, now, dt) {
    const a = this.settings.audio;
    const micOn = this.mic.running && !this.mic.suspended;
    const faceOn = this.tracker.running && !!this.tracker.raw;   // a face is actually visible
    const mic = micOn ? this.gate.update(this.mic.levelDb(), a, now, dt) : 0;
    const face = faceOn ? this.faceGate.update(this.tracker.raw.jaw, a, now, dt) : 0;
    const micT = micOn ? this.gate.talk : 0, faceT = faceOn ? this.faceGate.talk : 0;
    let level = 0, talk = 0;
    if (a.source === 'mic') { level = mic; talk = micT; }
    else if (a.source === 'face') { level = face; talk = faceT; }
    else if (a.source === 'either') { level = Math.max(mic, face); talk = Math.max(micT, faceT); }
    else if (micOn && faceOn) { level = Math.min(mic, face); talk = Math.min(micT, faceT); }   // both must agree
    else { level = micOn ? mic : face; talk = micOn ? micT : faceT; }   // only one available: use it
    pose.mouthLevel = level;
    pose.talk = talk;
    // Continuous openness for 3D models (VRM).
    const c01 = (v) => Math.max(0, Math.min(1, v));
    const micOpen = micOn && level > 0 ? 0.35 + 0.65 * c01((this.gate.db - a.quietDb) / Math.max(3, a.loudDb - a.quietDb)) : 0;
    const faceOpen = faceOn ? c01((this.faceGate.jaw - a.faceQuiet * 0.5) / Math.max(0.05, a.faceLoud - a.faceQuiet * 0.5)) : 0;
    let open = a.source === 'mic' ? micOpen : a.source === 'face' ? faceOpen
      : a.source === 'either' ? Math.max(micOpen, faceOpen)
      : micOn && faceOn ? Math.min(micOpen, faceOpen) : (micOn ? micOpen : faceOpen);
    if (level === 0 && a.source !== 'face') open = Math.min(open, faceOn && a.source !== 'mic' ? faceOpen : 0);
    pose.mouthOpen = (pose.mouthOpen || 0) + (open - (pose.mouthOpen || 0)) * Math.min(1, dt * (open > (pose.mouthOpen || 0) ? 30 : 14));
    this.drawMouthMeter(level, this.mic.running, this.tracker.running);
  }
  drawMouthMeter(level, micRunning, faceRunning) {
    const a = this.settings.audio, el = $('mic');
    const showMic = micRunning && a.source !== 'face', showFace = faceRunning && a.source !== 'mic';
    el.style.display = showMic || showFace ? 'block' : 'none';
    if (!showMic && !showFace) return;
    const clamp = (v) => `${Math.max(0, Math.min(100, v))}%`;
    const set = (name, show, value, quiet, loud) => {
      const row = el.querySelector(`[data-m="${name}"]`);
      row.style.display = show ? 'flex' : 'none';
      if (!show) return;
      row.querySelector('.fill').style.width = clamp(value);
      row.querySelector('.tick.quiet').style.left = clamp(quiet);
      row.querySelector('.tick.loud').style.left = clamp(loud);
    };
    const db = (v) => ((v + 80) / 80) * 100;
    set('mic', showMic, db(this.gate.db), db(a.quietDb), db(a.loudDb));
    set('face', showFace, this.faceGate.jaw * 100, a.faceQuiet * 100, a.faceLoud * 100);
    const label = this.mic.suspended && showMic ? 'klicken für Mikro' : ['zu', 'redet', 'laut'][level];
    if (label !== this._micLabel) { $('mic-state').textContent = label; this._micLabel = label; }
  }

  /** Load / unload the body tracker to match the arm settings. */
  async applyArms() {
    const a = this.settings.arms;
    try {
      if (a.enabled) this.status(`Arm-Tracking lädt (${a.quality})…`, 'warn');
      const ls = Math.max(0, Math.min(1, a.landmarkSmoothing ?? 0.5));
      this.tracker.smooth = { cutoff: 4 - ls * 3.4, beta: 12 - ls * 8 };
      if (!this.tracker.fileset) return;   // tracker still loading: called again when it's ready
      // Hands load independently, so one failing model doesn't take the other down.
      const hands = this.tracker.setHands(a.enabled && a.hands).catch((e) => { console.error(e); this.toast(`Hand-Tracking konnte nicht laden: ${e.message}`, true); });
      await this.tracker.setPose(a.enabled ? a.quality : null);
      await hands;
      if (!a.enabled) { this.armFilter.reset(); this.handSolver.reset(); }
      if (a.enabled && !this.tracker.running) this.status('Bereit. Oben auf „Webcam“ klicken, um das Tracking zu starten.', 'warn');
    } catch (e) {
      console.error(e);
      this.toast(`Arm-Tracking konnte nicht laden: ${e.message}`, true);
    }
  }

  drawPreview(pose) {
    const tr = this.settings.tracking;
    if (!tr.showPreview) return;
    const t = this.tracker;
    const lost = !t.landmarks;
    drawOverlay($('overlay'), t.video, lost ? t.lastLandmarks : t.landmarks, { style: tr.overlay, lost });
    if (this.settings.arms.enabled && tr.overlay !== 'off') {
      drawBody($('overlay'), t.poseImage, { minVisibility: this.settings.arms.minVisibility, arms: pose.arms, mirror: tr.mirror });
      drawHands($('overlay'), t.hands);
    }
    const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
    const tag = $('preview-tag');
    const text = !lost
      ? `● Tracking  ·  Drehen ${deg(pose.headYaw)}  Nicken ${deg(pose.headPitch)}  Neigen ${deg(pose.headRoll)}${pose.blinkL || pose.blinkR ? '  ·  Blinzeln' : ''}`
      : pose.lost ? '◌ Gesicht verloren: Pose gehalten' : '◌ kein Gesicht';
    if (tag.textContent !== text) tag.textContent = text;
    tag.classList.toggle('lost', lost);
  }

  calibrate() {
    const r = this.tracker.raw;
    if (!r) return this.toast('Erst die Webcam starten und in die Kamera schauen', true);
    // Also remember how open your eyes are when relaxed (some people's look half-closed to the tracker).
    this.settings.tracking.neutral = { yaw: r.yaw, pitch: r.pitch, roll: r.roll, x: r.x, y: r.y, blinkL: Math.min(0.5, r.blinkL), blinkR: Math.min(0.5, r.blinkR) };
    this.save();
    this.toast('Kalibriert: Das ist jetzt deine Grundhaltung');
  }

  // ---------------------------------------------------------------- settings files
  async exportSettings() {
    const out = { settings: this.settings, skin: this.isVrm ? undefined : this.skin.dataURL, avatar: this.current?.name };
    // Include an uploaded background if it's a reasonable size.
    if (this.bg.blob && this.bg.blob.size <= 20e6) {
      out.background = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(this.bg.blob); });
    }
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mc-vtuber-einstellungen.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  importSettings() { $('file-settings').click(); }
  async applyImported(file) {
    try {
      const json = JSON.parse(await file.text());
      const imported = mergeImported(json.settings ?? json);
      Object.assign(this.settings, imported);
      if (json.background) {
        const blob = await (await fetch(json.background)).blob();
        await saveBackgroundFile(blob);
        await uploadBackground(blob).catch(() => {});
        await this.bg.setFile(blob, false).catch(() => {});
      }
      await this.replaceSettings(imported, !this.isVrm && json.skin ? json.skin : undefined);
      this.toast('Einstellungen importiert');
    } catch (e) { this.toast(`Import fehlgeschlagen: ${e.message}`, true); }
  }
  async resetAll() {
    if (!(await this.shell.confirm(`Alle Einstellungen von „${this.current?.name}“ auf Standard zurücksetzen? Skin bzw. Modell bleiben erhalten.`, 'Zurücksetzen', true))) return;
    const d = DEFAULTS();
    d.tracking.deviceId = this.settings.tracking.deviceId; d.audio.deviceId = this.settings.audio.deviceId;
    await this.replaceSettings(d);
    this.toast('Einstellungen zurückgesetzt');
  }
  /** Store new settings (and skin) for the current avatar and reload it. */
  async replaceSettings(settings, skin) {
    if (!this.current) return;
    await fetch(`/api/avatars/${this.current.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings, ...(skin ? { skin } : {}) }) });
    this.settings = null;
    await this.openAvatar(this.current.id, { silent: true });
  }

  // ---------------------------------------------------------------- input & HUD
  setupInput() {
    $('file-skin').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.loadSkinFile(f); e.target.value = ''; });
    $('file-settings').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.applyImported(f); e.target.value = ''; });
    $('file-bg').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.setBackgroundFile(f); e.target.value = ''; });
    let depth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('drop').classList.add('show'); });
    window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').classList.remove('show'); } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault(); depth = 0; $('drop').classList.remove('show');
      const f = e.dataTransfer.files[0];
      if (f) this.loadImageFile(f);
    });
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!document.body.classList.contains('view-studio')) return;
      if (e.key === 'h' || e.key === 'H') this.shell.toggleHide();
      if (e.key === 'c' || e.key === 'C') this.calibrate();
    });
  }
  status(text, level = 'ok', quiet = false) {
    if (quiet && this._statusText === text) return;
    this._statusText = text;
    $('status-text').textContent = text;
    $('status').className = `status-pill ${level}`;
  }
  toast(text, error = false) {
    const t = $('toast');
    t.textContent = text;
    t.style.color = error ? '#ff9aa4' : '';
    t.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('show'), Math.max(2600, text.length * 55));
  }
}

const app = new App();
window.app = app;
app.init().catch((e) => { console.error(e); document.getElementById('status-text').textContent = `Fehler: ${e.message}`; });
