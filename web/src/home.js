// Home screen: your avatars (each with its own settings), the free avatar gallery, and
// app settings with updates. Opening an avatar flies into the studio.
import * as THREE from 'three';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { Avatar } from './model.js';
import { VrmAvatar } from './vrm.js';
import { defaultSkin, prepareSkin, loadImage, skinFromUsername, skinFromFile } from './skin.js';
import { mergeImported, DEFAULT_LIGHTS } from './settings.js';
import { autoPatches } from './faces.js';

const $ = (id) => document.getElementById(id);
const D = window.desktop;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (url, opts = {}) => {
  const r = await fetch(url, { ...opts, headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : opts.headers });
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`);
  return r.status === 204 ? null : r.json();
};
const ago = (t) => {
  if (!t) return 'noch nie benutzt';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'gestern' : `vor ${d} Tagen`;
};
const TYPE_LABEL = { minecraft: 'Minecraft', vrm: 'VRM' };

export class Home {
  constructor(app) {
    this.app = app;
    this.avatars = [];
    this.tab = 'avatars';
    this.catalog = { projects: null, lists: {}, current: '100avatars-r1', voxel: false, query: '' };
    this.thumbs = new ThumbMaker();
  }

  init() {
    const el = $('home');
    el.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => this.showTab(b.dataset.tab)));
    $('home-new').onclick = () => this.newAvatarDialog();
    $('home-grid').addEventListener('click', (e) => this.onGridClick(e));
    $('home-hero').addEventListener('click', (e) => this.onGridClick(e));
    $('cat-search').addEventListener('input', (e) => { this.catalog.query = e.target.value.trim().toLowerCase(); this.renderCatalog(); });
    $('cat-voxel').onchange = (e) => { this.catalog.voxel = e.target.checked; };
    $('file-vrm').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.createFromVrmFile(f); e.target.value = ''; });
    document.addEventListener('click', (e) => { if (!e.target.closest('.card-menu, .menu-btn')) this.closeMenus(); });
    this.initSettings();
    this.refresh();
  }

  get visible() { return document.body.classList.contains('view-home'); }

  showTab(tab) {
    this.tab = tab;
    document.querySelectorAll('#home [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('#home .home-tab').forEach((s) => s.classList.toggle('on', s.id === `tab-${tab}`));
    if (tab === 'discover') this.loadCatalog();
    if (tab === 'settings') this.refreshUpdate();
  }

  // ------------------------------------------------------------------ library
  async refresh() {
    try { this.avatars = await api('/api/avatars'); } catch (e) { this.app.toast(`Avatare konnten nicht geladen werden: ${e.message}`, true); return; }
    this.render();
    this.makeMissingThumbs();
  }

  thumbUrl(a) { return a.thumb ? `/api/avatars/${a.id}/thumb?v=${a.thumb}` : null; }

  cardHtml(a, i, hero = false) {
    const thumb = this.thumbUrl(a);
    const credit = a.source?.credit ? `<span class="card-credit">${esc(a.source.credit)}</span>` : '';
    return `<article class="av-card${hero ? ' hero' : ''}${a.id === this.app.current?.id ? ' current' : ''}" data-id="${a.id}" data-cta="${t('Weitermachen')} →" style="--i:${i}">
      <div class="av-thumb">${thumb ? `<img src="${thumb}" alt="" draggable="false">` : `<div class="av-ph">${icon(a.type === 'vrm' ? 'user' : 'cube', 42)}</div>`}
        <span class="av-type ${a.type}">${TYPE_LABEL[a.type] || a.type}</span>
        <span class="av-open">${hero ? 'Weitermachen' : 'Öffnen'} ${icon('chevron', 15)}</span>
      </div>
      <div class="av-info"><div class="av-text"><b>${esc(a.name)}</b><span>${ago(a.lastUsed)}</span>${credit}</div>
        <button class="menu-btn" title="Mehr" data-menu="${a.id}">${icon('more', 18)}</button></div>
    </article>`;
  }

  render() {
    const list = this.avatars;
    const last = list.find((a) => a.lastUsed);
    const hero = $('home-hero');
    hero.innerHTML = last ? `<div class="hero-label">Zuletzt verwendet</div>${this.cardHtml(last, 0, true)}` : '';
    hero.hidden = !last;
    $('home-grid').innerHTML = list.map((a, i) => this.cardHtml(a, i + 1)).join('')
      + `<button class="av-card add" id="home-add" style="--i:${list.length + 1}">${icon('plus', 30)}<b>Neuer Avatar</b><span>Minecraft-Skin, VRM-Datei oder aus der Galerie</span></button>`;
    $('home-add').onclick = () => this.newAvatarDialog();
    $('home-count').textContent = `${list.length} ${list.length === 1 ? 'Avatar' : 'Avatare'}`;
  }

  onGridClick(e) {
    const menuBtn = e.target.closest('[data-menu]');
    if (menuBtn) { e.stopPropagation(); return this.openMenu(menuBtn); }
    const card = e.target.closest('.av-card[data-id]');
    if (card) this.enter(card.dataset.id, card);
  }

  closeMenus() { document.querySelectorAll('.card-menu').forEach((m) => m.remove()); }
  openMenu(btn) {
    this.closeMenus();
    const id = btn.dataset.menu, a = this.avatars.find((x) => x.id === id);
    const m = document.createElement('div');
    m.className = 'card-menu';
    m.innerHTML = `<button data-a="open">${icon('chevron', 15)}Öffnen</button><button data-a="rename">${icon('brush', 15)}Umbenennen</button>
      <button data-a="dup">${icon('copy', 15)}Duplizieren</button><button data-a="del" class="danger">${icon('trash', 15)}Löschen</button>`;
    const r = btn.getBoundingClientRect();
    m.style.left = `${Math.min(innerWidth - 200, r.right - 180)}px`;
    m.style.top = `${r.bottom + 6}px`;
    document.body.appendChild(m);
    m.onclick = async (e) => {
      const act = e.target.closest('[data-a]')?.dataset.a;
      if (!act) return;
      this.closeMenus();
      if (act === 'open') this.enter(id, document.querySelector(`.av-card[data-id="${id}"]`));
      if (act === 'rename') {
        const name = await this.app.shell.prompt('Avatar umbenennen', a.name, 'Speichern');
        if (name) { await api(`/api/avatars/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }); if (this.app.current?.id === id) this.app.current.name = name; this.refresh(); }
      }
      if (act === 'dup') { await api(`/api/avatars/${id}/duplicate`, { method: 'POST' }); this.refresh(); this.app.toast(`„${a.name}“ dupliziert`); }
      if (act === 'del') {
        if (!(await this.app.shell.confirm(`„${a.name}“ mit allen Einstellungen löschen?`, 'Löschen', true))) return;
        await api(`/api/avatars/${id}`, { method: 'DELETE' });
        if (this.app.current?.id === id) this.app.current = null;
        this.refresh();
      }
    };
  }

  /** Avatars without a preview picture get one rendered in the background. */
  async makeMissingThumbs() {
    if (this._making) return;
    this._making = true;
    try {
      for (const a of this.avatars.filter((x) => !x.thumb)) {
        try {
          const full = await api(`/api/avatars/${a.id}`);
          const blob = await this.thumbs.make(full);
          if (blob) await fetch(`/api/avatars/${a.id}/thumb`, { method: 'PUT', body: blob });
        } catch (e) { console.warn('thumb', a.id, e); }
      }
    } finally { this._making = false; }
    const fresh = await api('/api/avatars').catch(() => null);
    if (fresh && fresh.some((x, i) => x.thumb !== this.avatars[i]?.thumb)) { this.avatars = fresh; this.render(); }
  }

  /** Update the preview of the avatar that was just used. */
  async updateThumb(id) {
    try {
      const full = await api(`/api/avatars/${id}`);
      const blob = await this.thumbs.make(full);
      if (blob) await fetch(`/api/avatars/${id}/thumb`, { method: 'PUT', body: blob });
      this.refresh();
    } catch (e) { console.warn('thumb', e); }
  }

  // ------------------------------------------------------------------ transitions
  async enter(id, card) {
    if (this._entering) return;
    this._entering = true;
    const app = this.app;
    const anim = app.appSettings?.animations !== false;
    const thumb = card?.querySelector('.av-thumb');
    const body = document.body;
    let ghost = null;
    const loading = app.openAvatar(id).then(() => true, (e) => { app.toast(`Avatar konnte nicht geladen werden: ${e.message}`, true); return false; });
    if (anim && thumb) {
      const r = thumb.getBoundingClientRect();
      ghost = document.createElement('div');
      ghost.className = 'fly-ghost';
      ghost.innerHTML = thumb.innerHTML;
      ghost.querySelectorAll('.av-type, .av-open').forEach((n) => n.remove());
      Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      body.appendChild(ghost);
      card.classList.add('flying');
      body.classList.add('home-leaving');
      const vp = $('home').getBoundingClientRect();
      const tw = Math.min(vp.width * 0.42, vp.height * 0.9 * (r.width / r.height));
      const th = tw * (r.height / r.width);
      await ghost.animate([
        { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: '14px' },
        { left: `${vp.left + (vp.width - tw) / 2}px`, top: `${vp.top + (vp.height - th) / 2}px`, width: `${tw}px`, height: `${th}px`, borderRadius: '22px' },
      ], { duration: 620, easing: 'cubic-bezier(.7,0,.2,1)', fill: 'forwards' }).finished;
      ghost.classList.add('charged');
    }
    const ok = await loading;
    if (!ok) { ghost?.remove(); body.classList.remove('home-leaving'); card?.classList.remove('flying'); this._entering = false; return; }
    app.showStudio(anim);
    if (ghost) {
      ghost.animate([{ opacity: 1, transform: 'scale(1)', filter: 'blur(0) brightness(1)' }, { opacity: 0, transform: 'scale(1.6)', filter: 'blur(14px) brightness(1.8)' }],
        { duration: 650, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'forwards' }).finished.then(() => ghost.remove());
    }
    body.classList.remove('home-leaving');
    card?.classList.remove('flying');
    this._entering = false;
  }

  /** Back from the studio. */
  async show(fromStudio) {
    const body = document.body;
    if (fromStudio && this.app.current) this.updateThumb(this.app.current.id);
    body.classList.remove('view-studio', 'studio-entering');
    body.classList.add('view-home', 'home-returning');
    setTimeout(() => body.classList.remove('home-returning'), 900);
    this.showTab(this.tab === 'discover' || this.tab === 'settings' ? this.tab : 'avatars');
    await this.refresh();
  }

  // ------------------------------------------------------------------ new avatar
  async newAvatarDialog() {
    const m = $('modal');
    m.innerHTML = `<div class="modal-card wide new-av"><h3>Neuer Avatar</h3>
      <div class="choices">
        <button data-c="minecraft">${icon('cube', 28)}<b>Minecraft-Skin</b><span>Skin per Minecraft-Name oder PNG, Voxel-Modell mit eigenen Gesichtern</span></button>
        <button data-c="vrm">${icon('user', 28)}<b>VRM-Datei laden</b><span>Eigenes 3D-Modell, z. B. aus VRoid Studio, VRoid Hub oder Booth</span></button>
        <button data-c="gallery">${icon('globe', 28)}<b>Aus der Galerie</b><span>Über 1000 kostenlose CC0-Avatare zum Herunterladen</span></button>
      </div>
      <div class="modal-btns"><button class="btn ghost" data-c="x">Abbrechen</button></div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; m.innerHTML = ''; };
    m.onclick = (e) => {
      const c = e.target.closest('[data-c]')?.dataset.c;
      if (e.target === m || c === 'x') return close();
      if (c === 'gallery') { close(); return this.showTab('discover'); }
      if (c === 'vrm') { this._pendingName = ''; close(); return $('file-vrm').click(); }
      if (c === 'minecraft') this.minecraftDialog();
    };
  }

  /** Step 2 for a Minecraft avatar: Minecraft name (loads the skin) or a skin PNG. */
  minecraftDialog() {
    const m = $('modal');
    m.innerHTML = `<div class="modal-card wide new-av"><h3>Minecraft-Avatar</h3>
      <label class="field"><span>Minecraft-Name – dein Skin wird automatisch geladen</span><input id="mc-user" type="text" placeholder="z. B. _maxilama" maxlength="16" spellcheck="false"></label>
      <div class="or"><span>oder</span></div>
      <button class="row-btn" id="mc-file" type="button">${icon('upload', 16)}<span id="mc-file-label">Skin-PNG auswählen…</span></button>
      <label class="field" style="margin-top:16px"><span>Name des Avatars (optional)</span><input id="mc-name" type="text" placeholder="z. B. Stream-Avatar" maxlength="60" spellcheck="false"></label>
      <p class="mc-msg" id="mc-msg"></p>
      <div class="modal-btns"><button class="btn ghost" data-c="back">Zurück</button><button class="btn primary" data-c="create">Avatar erstellen</button></div></div>`;
    m.hidden = false;
    const user = $('mc-user'), msg = $('mc-msg');
    user.focus();
    let file = null;
    const picker = document.createElement('input');
    picker.type = 'file'; picker.accept = 'image/png';
    picker.onchange = () => { file = picker.files[0] || null; $('mc-file-label').textContent = file ? file.name : 'Skin-PNG auswählen…'; if (file) user.value = ''; };
    $('mc-file').onclick = () => picker.click();
    const create = async () => {
      const mcName = user.value.trim();
      const btn = m.querySelector('[data-c="create"]');
      btn.disabled = true; msg.className = 'mc-msg'; msg.textContent = mcName ? 'Skin wird geladen…' : '';
      try {
        let skin = null;
        if (mcName) skin = await skinFromUsername(mcName);
        else if (file) skin = await skinFromFile(file);
        const settings = this.app.carryOverSettings('minecraft');
        if (mcName) settings.skin.username = mcName;
        const name = $('mc-name').value.trim() || mcName || (file ? file.name.replace(/\.png$/i, '') : 'Minecraft-Avatar');
        const a = await api('/api/avatars', { method: 'POST', body: JSON.stringify({ name, type: 'minecraft', settings, skin: skin?.dataURL || null }) });
        m.hidden = true; m.innerHTML = '';
        await this.refresh();
        this.enter(a.id, document.querySelector(`.av-card[data-id="${a.id}"]`));
      } catch (e) {
        msg.className = 'mc-msg err';
        msg.textContent = e.message;
        btn.disabled = false;
      }
    };
    user.onkeydown = (e) => { if (e.key === 'Enter') create(); };
    m.onclick = (e) => {
      const c = e.target.closest('[data-c]')?.dataset.c;
      if (c === 'back') return this.newAvatarDialog();
      if (c === 'create') return create();
      if (e.target === m) { m.hidden = true; m.innerHTML = ''; }
    };
  }

  async createFromVrmFile(file) {
    if (!/\.(vrm|glb)$/i.test(file.name)) return this.app.toast('Bitte eine .vrm-Datei auswählen', true);
    try {
      this.app.toast('VRM wird importiert…');
      const a = await api('/api/avatars', { method: 'POST', body: JSON.stringify({ name: this._pendingName || file.name.replace(/\.(vrm|glb)$/i, ''), type: 'vrm', settings: this.app.carryOverSettings('vrm') }) });
      const r = await fetch(`/api/avatars/${a.id}/model`, { method: 'PUT', body: file });
      if (!r.ok) { await api(`/api/avatars/${a.id}`, { method: 'DELETE' }); throw new Error(await r.text()); }
      this._pendingName = '';
      await this.refresh();
      this.app.toast(`„${a.name}“ hinzugefügt`);
      if (this.visible) this.enter(a.id, document.querySelector(`.av-card[data-id="${a.id}"]`));
      else await this.app.openAvatar(a.id);
    } catch (e) { this.app.toast(`Import fehlgeschlagen: ${e.message}`, true); }
  }

  // ------------------------------------------------------------------ gallery
  async loadCatalog() {
    const c = this.catalog;
    if (!c.projects) {
      $('cat-grid').innerHTML = '<p class="cat-msg">Galerie wird geladen…</p>';
      try {
        const all = await api('/api/catalog/projects.json');
        c.projects = all.filter((p) => p.is_public !== false && /^CC0$/i.test(p.license));
      } catch (e) { $('cat-grid').innerHTML = `<p class="cat-msg err">Galerie nicht erreichbar. Bist du online?<br><small>${esc(e.message)}</small></p>`; return; }
      $('cat-chips').innerHTML = c.projects.map((p) => `<button data-p="${esc(p.id)}">${esc(p.name)}</button>`).join('');
      $('cat-chips').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { c.current = b.dataset.p; this.loadList(); } };
      if (!c.projects.some((p) => p.id === c.current)) c.current = c.projects[0]?.id;
    }
    this.loadList();
  }

  async loadList() {
    const c = this.catalog;
    $('cat-chips').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === c.current));
    const p = c.projects.find((x) => x.id === c.current);
    if (!p) return;
    $('cat-voxel-wrap').hidden = !/^100avatars/.test(p.id);
    if (!c.lists[p.id]) {
      $('cat-grid').innerHTML = '<p class="cat-msg">Lädt…</p>';
      try { c.lists[p.id] = (await api(`/api/catalog/${p.avatar_data_file}`)).filter((a) => a.is_public !== false && !a.is_draft && a.model_file_url); }
      catch (e) { $('cat-grid').innerHTML = `<p class="cat-msg err">Sammlung nicht erreichbar.<br><small>${esc(e.message)}</small></p>`; return; }
    }
    $('cat-desc').textContent = `${p.description || ''} · ${c.lists[p.id].length} Avatare · Lizenz ${p.license}${p.creator_id ? ` · von ${p.creator_id}` : ''}`;
    this.renderCatalog();
  }

  renderCatalog() {
    const c = this.catalog, list = c.lists[c.current];
    if (!list) return;
    const q = c.query;
    const shown = (q ? list.filter((a) => `${a.name} ${a.description || ''}`.toLowerCase().includes(q)) : list).slice(0, 400);
    $('cat-grid').innerHTML = shown.length ? shown.map((a, i) => `<button class="cat-card" data-i="${list.indexOf(a)}" style="--i:${Math.min(i, 24)}">
        <div class="cat-thumb">${a.thumbnail_url ? `<img src="${esc(a.thumbnail_url)}" loading="lazy" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${icon('user', 32)}</div>
        <b>${esc(a.name)}</b></button>`).join('') : '<p class="cat-msg">Nichts gefunden.</p>';
    $('cat-grid').onclick = (e) => { const b = e.target.closest('.cat-card'); if (b) this.catalogDetail(list[+b.dataset.i]); };
  }

  catalogDetail(a) {
    const c = this.catalog, p = c.projects.find((x) => x.id === c.current);
    const voxelUrl = a.metadata?.alternateModels?.voxel_vrm;
    const m = $('modal');
    m.innerHTML = `<div class="modal-card wide cat-detail">
      <div class="cd-thumb">${icon('user', 60)}${a.thumbnail_url ? `<img src="${esc(a.thumbnail_url)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>
      <div class="cd-info"><span class="cd-coll">${esc(p?.name)}</span><h3>${esc(a.name)}</h3><p>${esc(a.description || '')}</p>
        <div class="cd-lic">${icon('info', 15)}Lizenz ${esc(p?.license)}: frei nutzbar, auch für Streams und kommerziell, ohne Namensnennung.</div>
        ${voxelUrl ? `<label class="row row-toggle"><span class="r-name">Voxel-Version (Minecraft-Look)</span><input type="checkbox" class="switch" id="cd-voxel" ${c.voxel ? 'checked' : ''}></label>` : ''}
        <div class="cd-progress" hidden><div class="bar"><i></i></div><span>Lädt…</span></div>
        <div class="modal-btns"><button class="btn ghost" data-c="x">Schließen</button><button class="btn" data-c="add">Hinzufügen</button><button class="btn primary" data-c="open">Hinzufügen & öffnen</button></div>
      </div></div>`;
    m.hidden = false;
    m.onclick = async (e) => {
      const act = e.target.closest('[data-c]')?.dataset.c;
      if (e.target === m || act === 'x') { if (!this._downloading) { m.hidden = true; m.innerHTML = ''; } return; }
      if (!act || this._downloading) return;
      const voxel = $('cd-voxel')?.checked;
      const job = `dl-${Date.now()}`;
      this._downloading = job;
      m.querySelector('.cd-progress').hidden = false;
      m.querySelectorAll('[data-c]').forEach((b) => (b.disabled = true));
      try {
        const av = await api('/api/avatars/import', { method: 'POST', body: JSON.stringify({
          job, url: voxel ? voxelUrl : a.model_file_url, thumb: a.thumbnail_url,
          name: voxel ? `${a.name} (Voxel)` : a.name,
          source: { collection: p?.name, license: p?.license, credit: p?.creator_id ? `von ${p.creator_id}` : '', url: 'https://www.opensourceavatars.com' },
        }) });
        // New avatars start with your current tracking setup.
        await api(`/api/avatars/${av.id}`, { method: 'PATCH', body: JSON.stringify({ settings: this.app.carryOverSettings('vrm') }) });
        m.hidden = true; m.innerHTML = '';
        this.app.toast(`„${av.name}“ zu deinen Avataren hinzugefügt`);
        if (act === 'open') { this.showTab('avatars'); await this.refresh(); this.enter(av.id, document.querySelector(`.av-card[data-id="${av.id}"]`)); }
      } catch (err) {
        this.app.toast(`Download fehlgeschlagen: ${err.message}`, true);
        m.querySelectorAll('[data-c]').forEach((b) => (b.disabled = false));
        m.querySelector('.cd-progress').hidden = true;
      } finally { this._downloading = null; }
    };
  }

  onDownload(msg) {
    if (msg.job !== this._downloading) return;
    const box = document.querySelector('.cd-progress');
    if (!box) return;
    const p = msg.total ? msg.done / msg.total : 0;
    box.querySelector('i').style.width = `${Math.round(p * 100)}%`;
    box.querySelector('span').textContent = msg.finished ? 'Fertig' : msg.total ? `${(msg.done / 1e6).toFixed(1)} / ${(msg.total / 1e6).toFixed(1)} MB` : `${(msg.done / 1e6).toFixed(1)} MB`;
  }

  // ------------------------------------------------------------------ settings
  async initSettings() {
    const box = $('tab-settings');
    if (!D) { box.querySelector('.set-desktop').hidden = true; }
    const s = D ? await D.settings.get() : {};
    this.app.appSettings = s;
    box.querySelectorAll('[data-set]').forEach((inp) => {
      const k = inp.dataset.set;
      if (inp.type === 'checkbox') inp.checked = !!s[k]; else inp.value = s[k] ?? '';
      inp.onchange = async () => {
        const v = inp.type === 'checkbox' ? inp.checked : inp.value;
        this.app.appSettings = await D?.settings.set({ [k]: v });
        if (k === 'language') { location.reload(); return; }
        document.body.classList.toggle('no-anim', this.app.appSettings?.animations === false);
      };
    });
    document.body.classList.toggle('no-anim', s.animations === false);
    $('upd-check').onclick = async () => this.renderUpdate(await D?.update.check());
    $('upd-download').onclick = async () => this.renderUpdate(await D?.update.download());
    $('upd-install').onclick = () => D?.update.install();
    $('set-data').onclick = () => D?.openData();
    $('set-tour').onclick = () => this.app.tour();
    D?.update.onState((st) => this.renderUpdate(st));
    D?.info().then((i) => { $('set-version').textContent = i.version; $('home-version').textContent = `Version ${i.version}`; });
    this.refreshUpdate();
  }

  async refreshUpdate() { if (D) this.renderUpdate(await D.update.get()); }

  renderUpdate(st) {
    if (!st) return;
    this.updateState = st;
    const txt = $('upd-status'), bar = $('upd-bar');
    const show = (id, on) => { $(id).hidden = !on; };
    show('upd-download', st.status === 'available');
    show('upd-install', st.status === 'ready');
    show('upd-check', !['checking', 'downloading'].includes(st.status));
    bar.hidden = st.status !== 'downloading';
    bar.querySelector('i').style.width = `${Math.round((st.progress || 0) * 100)}%`;
    const map = {
      idle: 'Noch nicht gesucht.',
      checking: 'Suche nach Updates…',
      none: `Du hast die neueste Version${st.checkedAt ? ` (geprüft ${ago(st.checkedAt)})` : ''}.`,
      available: `Version ${st.latest} ist verfügbar${st.size ? ` (${(st.size / 1e6).toFixed(0)} MB)` : ''}.`,
      downloading: `Version ${st.latest} wird geladen… ${Math.round((st.progress || 0) * 100)} %`,
      ready: `Version ${st.latest} ist bereit. ${this.app.appSettings?.installOnQuit ? 'Wird beim Beenden installiert, oder jetzt neu starten.' : 'Zum Installieren neu starten.'}`,
      error: `Fehler: ${st.error}`,
    };
    txt.textContent = st.supported === false && st.status === 'idle' ? 'Automatische Updates gibt es nur in der installierten Windows-App.' : map[st.status] || '';
    txt.className = `upd-status ${st.status}`;
    const notes = $('upd-notes');
    notes.hidden = !(st.notes && ['available', 'downloading', 'ready'].includes(st.status));
    if (!notes.hidden) notes.innerHTML = `<b>Neu in ${esc(st.latest)}</b>${mdLite(st.notes)}`;
    // Badge on the settings button + a hint in the studio.
    document.querySelectorAll('[data-tab="settings"]').forEach((b) => b.classList.toggle('badge', st.status === 'ready' || st.status === 'available'));
    if (st.status === 'ready' && !this._announced) { this._announced = true; this.app.shell.updateReady(st.latest); }
  }
}

/** Tiny markdown for release notes: headings, bullets, bold, line breaks. */
function mdLite(md) {
  const lines = esc(md).split(/\r?\n/);
  let html = '', inList = false;
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^\s*[-*] /.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${l.replace(/^\s*[-*] /, '')}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^#+ /.test(l)) html += `<h4>${l.replace(/^#+ /, '')}</h4>`;
    else if (l.trim()) html += `<p>${l}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

/**
 * Renders preview pictures of avatars off-screen (its own small renderer), so cards
 * always show the avatar the same way, whatever camera the studio was left at.
 */
class ThumbMaker {
  constructor() { this.queue = Promise.resolve(); }
  setup() {
    if (this.renderer) return;
    const canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setSize(480, 600, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, 480 / 600, 1, 1000);
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x30343c, 1.4));
    for (const l of DEFAULT_LIGHTS()) {
      const d = new THREE.DirectionalLight(l.color, l.intensity);
      d.position.set(l.x, l.y, l.z);
      this.scene.add(d);
    }
  }
  make(a) { const p = this.queue.then(() => this._make(a)); this.queue = p.catch(() => {}); return p; }
  async _make(a) {
    this.setup();
    const settings = mergeImported(a.settings || {});
    let model, vrm = null;
    const pose = { headYaw: 0.12, headPitch: 0.05, headRoll: 0, lean: 0, blinkL: false, blinkR: false, blinkLv: 0, blinkRv: 0, mouthLevel: 0, mouthOpen: 0, talk: 0, t: 0.6, arms: null, gaze: { x: 0, y: 0 }, expr: { happy: 0.25 }, visemes: {} };
    if (a.type === 'vrm') {
      vrm = new VrmAvatar();
      await vrm.load(`/api/avatars/${a.id}/model?t=${a.updated}`, settings);
      vrm.update(pose, settings, 1 / 30, null);
      for (let i = 0; i < 30; i++) vrm.tick(1 / 30);   // let hair settle
      model = vrm.root;
    } else {
      let skin;
      try { skin = a.skin ? prepareSkin(await loadImage(a.skin)) : defaultSkin(); } catch { skin = defaultSkin(); }
      if (!settings.face.patches) settings.face.patches = autoPatches(skin, settings.model.showOuter);
      const av = new Avatar();
      av.build(skin, settings);
      av.update(pose, settings);
      model = av.root;
    }
    this.scene.add(model);
    // Frame head + upper body.
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const h = box.max.y - box.min.y;
    const target = new THREE.Vector3(0, box.max.y - h * 0.27, 0);
    this.camera.position.set(h * 0.28, target.y + h * 0.03, h * 1.22);
    this.camera.lookAt(target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.render(this.scene, this.camera);
    const blob = await new Promise((r) => this.renderer.domElement.toBlob(r, 'image/png'));
    this.scene.remove(model);
    vrm?.dispose();
    return blob;
  }
}
