// Avatar library on disk: one folder per avatar with its settings, skin or VRM model and
// a preview picture. Used by the server's /api/avatars routes.
//
//   avatars/<id>/avatar.json   { id, name, type: 'minecraft' | 'vrm', settings, skin?, source?, created, updated, lastUsed }
//   avatars/<id>/model.vrm     (VRM avatars)
//   avatars/<id>/thumb.png     preview picture
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class AvatarStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }
  newId() { return crypto.randomBytes(6).toString('hex'); }
  folder(id) {
    if (!/^[a-z0-9-]{4,40}$/.test(id)) throw Object.assign(new Error('Bad id'), { code: 400 });
    return path.join(this.dir, id);
  }
  file(id, name) { return path.join(this.folder(id), name); }
  exists(id) { try { return fs.statSync(this.file(id, 'avatar.json')).isFile(); } catch { return false; } }

  read(id) {
    try { return JSON.parse(fs.readFileSync(this.file(id, 'avatar.json'), 'utf8')); }
    catch { throw Object.assign(new Error('Avatar not found'), { code: 404 }); }
  }
  write(a) {
    fs.mkdirSync(this.folder(a.id), { recursive: true });
    const f = this.file(a.id, 'avatar.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify(a));
    fs.renameSync(f + '.tmp', f);
    return a;
  }

  list() {
    const out = [];
    for (const id of fs.readdirSync(this.dir)) {
      if (!this.exists(id)) continue;
      try {
        const a = this.read(id);
        let thumb = 0;
        for (const f of ['thumb.png', 'catalog-thumb']) { try { thumb = Math.floor(fs.statSync(this.file(id, f)).mtimeMs); break; } catch {} }
        out.push({ id: a.id, name: a.name, type: a.type, created: a.created, updated: a.updated, lastUsed: a.lastUsed || 0, source: a.source || null, thumb, builtin: !!a.builtin });
      } catch {}
    }
    return out.sort((x, y) => (y.lastUsed || 0) - (x.lastUsed || 0) || (x.created - y.created));
  }

  create(fields) {
    const now = Date.now();
    const a = { id: this.newId(), name: 'Neuer Avatar', type: 'minecraft', settings: null, created: now, updated: now, lastUsed: 0, ...fields };
    a.id = fields.id && /^[a-z0-9-]{4,40}$/.test(fields.id) && !this.exists(fields.id) ? fields.id : this.newId();
    return this.write(a);
  }

  update(id, fields) {
    const a = this.read(id);
    for (const k of ['name', 'settings', 'skin', 'lastUsed', 'source']) if (k in fields) a[k] = fields[k];
    a.updated = Date.now();
    if (typeof a.name === 'string') a.name = a.name.slice(0, 60).trim() || 'Avatar';
    return this.write(a);
  }

  duplicate(id) {
    const a = this.read(id);
    const copy = this.create({ ...a, id: undefined, name: `${a.name} (Kopie)`, builtin: false, lastUsed: 0 });
    for (const f of ['model.vrm', 'thumb.png']) {
      try { fs.copyFileSync(this.file(id, f), this.file(copy.id, f)); } catch {}
    }
    return copy;
  }

  remove(id) { fs.rmSync(this.folder(id), { recursive: true, force: true }); }

  /**
   * First start of this version: turn the old single setup into "My Minecraft skin" and
   * add the bundled sample VRMs.
   */
  migrate({ stateFile, bundledDir }) {
    if (fs.readdirSync(this.dir).some((id) => this.exists(id))) return false;
    let state = null;
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
    const mc = this.create({ id: 'minecraft', name: 'Mein Minecraft-Skin', type: 'minecraft', settings: state?.settings || null, skin: state?.skin || null, lastUsed: state ? Date.now() : 0 });
    const samples = [
      { id: 'seed-san', file: 'Seed-san.vrm', name: 'Seed-san', source: { credit: 'Seed-san model by VirtualCast, Inc.', license: 'VRM Public License 1.0', url: 'https://github.com/vrm-c/vrm-specification/tree/master/samples/Seed-san' } },
      { id: 'vrm-sample', file: 'VRM1_Constraint_Twist_Sample.vrm', name: 'VRM-Beispiel (pixiv)', source: { credit: '(c) 2022 pixiv Inc.', license: 'VRM Public License 1.0', url: 'https://github.com/vrm-c/vrm-specification/tree/master/samples/VRM1_Constraint_Twist_Sample' } },
    ];
    for (const s of samples) {
      const src = bundledDir && path.join(bundledDir, s.file);
      if (!src || !fs.existsSync(src)) continue;
      const a = this.create({ id: s.id, name: s.name, type: 'vrm', settings: null, source: s.source, builtin: true });
      fs.copyFileSync(src, this.file(a.id, 'model.vrm'));
    }
    return mc;
  }
}

module.exports = { AvatarStore };
