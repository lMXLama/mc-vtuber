// Settings panel with the same API the app used with lil-gui (add, addColor, addFolder,
// name, onChange, onFinishChange, options, disable, updateDisplay, controllersRecursive),
// drawn as an app sidebar: top-level folders become pages in the left navigation,
// nested folders become collapsible cards.
import { icon } from './icons.js';

const h = (tag, cls, html) => { const el = document.createElement(tag); if (cls) el.className = cls; if (html != null) el.innerHTML = html; return el; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const decimals = (step) => { const s = String(step); return s.includes('.') ? s.split('.')[1].length : 0; };

class Controller {
  constructor(parent, object, property) {
    this.parent = parent; this.object = object; this.property = property;
    this._name = property; this._onChange = null; this._onFinish = null; this._disabled = false;
    this.domElement = null;
  }
  get label() { return this._name; }
  name(n) { this._name = n; this.renderName(); return this; }
  renderName() { const l = this.domElement?.querySelector('.r-name'); if (l) l.textContent = this._name; }
  onChange(fn) { this._onChange = fn; return this; }
  onFinishChange(fn) { this._onFinish = fn; return this; }
  getValue() { return this.object[this.property]; }
  setValue(v, finish = true) {
    this.object[this.property] = v;
    this._onChange?.call(this, v);
    if (finish) this._onFinish?.call(this, v);
    this.updateDisplay();
    return this;
  }
  disable(d = true) { this._disabled = d; this.domElement.classList.toggle('disabled', d); this.domElement.querySelectorAll('input,select,button').forEach((e) => (e.disabled = d)); return this; }
  enable(e = true) { return this.disable(!e); }
  show(s = true) { this.domElement.style.display = s ? '' : 'none'; this._hidden = !s; return this; }
  hide() { return this.show(false); }
  /** Two controls side by side. */
  half() { this.domElement.classList.add('half'); return this; }
  tip(text) { this.domElement.title = text; return this; }
  updateDisplay() {}
  destroy() { this.domElement.remove(); this.parent.controllers = this.parent.controllers.filter((c) => c !== this); }
  matches(q) { return this._name.toLowerCase().includes(q); }
}

class NumberController extends Controller {
  constructor(parent, obj, prop, min, max, step) {
    super(parent, obj, prop);
    this.min = min; this.max = max; this.step = step ?? (max - min > 10 ? 1 : 0.01);
    const slider = min !== undefined && max !== undefined;
    const el = (this.domElement = h('div', `row row-number${slider ? ' row-slider' : ''}`));
    el.innerHTML = `<div class="r-top"><span class="r-name"></span><input class="r-num" type="number" step="${this.step}"></div>${slider ? `<input class="r-range" type="range" min="${min}" max="${max}" step="${this.step}">` : ''}`;
    this.num = el.querySelector('.r-num');
    this.range = el.querySelector('.r-range');
    this.range?.addEventListener('input', () => { this.object[prop] = +this.range.value; this._onChange?.call(this, +this.range.value); this.paint(); });
    this.range?.addEventListener('change', () => this._onFinish?.call(this, this.getValue()));
    this.num.addEventListener('change', () => {
      let v = +this.num.value;
      if (Number.isNaN(v)) return this.updateDisplay();
      if (slider) v = Math.min(max, Math.max(min, v));
      this.setValue(v);
    });
    this.renderName(); this.updateDisplay();
  }
  paint() {
    const v = this.getValue();
    this.num.value = (+v).toFixed(decimals(this.step));
    if (this.range) {
      this.range.value = v;
      this.range.style.setProperty('--p', `${((v - this.min) / (this.max - this.min)) * 100}%`);
    }
  }
  updateDisplay() { this.paint(); }
}

class BooleanController extends Controller {
  constructor(parent, obj, prop) {
    super(parent, obj, prop);
    const el = (this.domElement = h('label', 'row row-toggle'));
    el.innerHTML = `<span class="r-name"></span><input type="checkbox" class="switch">`;
    this.input = el.querySelector('input');
    this.input.addEventListener('change', () => this.setValue(this.input.checked));
    this.renderName(); this.updateDisplay();
  }
  updateDisplay() { this.input.checked = !!this.getValue(); }
}

class OptionController extends Controller {
  constructor(parent, obj, prop, options) {
    super(parent, obj, prop);
    const el = (this.domElement = h('div', 'row row-select'));
    el.innerHTML = `<span class="r-name"></span><div class="select"><select></select>${icon('chevron')}</div>`;
    this.select = el.querySelector('select');
    this.select.addEventListener('change', () => this.setValue(this.values[this.select.selectedIndex]));
    this.options(options);
    this.renderName();
  }
  options(options) {
    const entries = Array.isArray(options) ? options.map((o) => [o, o]) : Object.entries(options);
    this.values = entries.map((e) => e[1]);
    this.select.innerHTML = entries.map(([k]) => `<option>${esc(k)}</option>`).join('');
    this.updateDisplay();
    return this;
  }
  updateDisplay() {
    const i = this.values.findIndex((v) => v === this.getValue() || String(v) === String(this.getValue()));
    this.select.selectedIndex = i < 0 ? 0 : i;
  }
}

class StringController extends Controller {
  constructor(parent, obj, prop) {
    super(parent, obj, prop);
    const el = (this.domElement = h('div', 'row row-text'));
    el.innerHTML = `<span class="r-name"></span><input type="text" spellcheck="false">`;
    this.input = el.querySelector('input');
    this.input.addEventListener('input', () => { this.object[prop] = this.input.value; this._onChange?.call(this, this.input.value); });
    this.input.addEventListener('change', () => this._onFinish?.call(this, this.input.value));
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.input.blur(); });
    this.renderName(); this.updateDisplay();
  }
  placeholder(p) { this.input.placeholder = p; return this; }
  disable(d = true) { super.disable(d); this.input.disabled = false; this.input.readOnly = d; return this; }
  updateDisplay() { if (document.activeElement !== this.input) this.input.value = this.getValue() ?? ''; }
}

class ColorController extends Controller {
  constructor(parent, obj, prop) {
    super(parent, obj, prop);
    const el = (this.domElement = h('div', 'row row-color'));
    el.innerHTML = `<span class="r-name"></span><label class="swatch"><input type="color"><i></i><code></code></label>`;
    this.input = el.querySelector('input');
    this.input.addEventListener('input', () => { this.object[prop] = this.input.value; this._onChange?.call(this, this.input.value); this.paint(); });
    this.input.addEventListener('change', () => this._onFinish?.call(this, this.input.value));
    this.renderName(); this.updateDisplay();
  }
  paint() {
    const v = this.getValue();
    this.domElement.querySelector('i').style.background = v;
    this.domElement.querySelector('code').textContent = String(v).toUpperCase();
  }
  updateDisplay() { this.input.value = this.getValue(); this.paint(); }
}

class FunctionController extends Controller {
  constructor(parent, obj, prop) {
    super(parent, obj, prop);
    const el = (this.domElement = h('button', 'row-btn'));
    el.innerHTML = `<span class="r-icon"></span><span class="r-name"></span>`;
    el.addEventListener('click', () => { if (!this._disabled) { this.getValue().call(this.object); this._onChange?.call(this); } });
    this.renderName();
  }
  icon(name) { if (this._icon === name) return this; this._icon = name; this.domElement.querySelector('.r-icon').innerHTML = name ? icon(name) : ''; this.domElement.classList.toggle('has-icon', !!name); return this; }
  primary(on = true) { this.domElement.classList.toggle('primary', on); return this; }
  danger(on = true) { this.domElement.classList.toggle('danger', on); return this; }
  active(on = true) { this.domElement.classList.toggle('active', on); return this; }
  disable(d = true) { this._disabled = d; this.domElement.disabled = d; this.domElement.classList.toggle('disabled', d); return this; }
}

/** A text note or a sub-heading between controls. */
class Note {
  constructor(parent, html, cls) { this.parent = parent; this.domElement = h('div', cls, html); }
  matches() { return false; }
  updateDisplay() {}
  destroy() { this.domElement.remove(); }
}

class Folder {
  constructor(parent, title, iconName, desc) {
    this.parent = parent;
    this.root = parent ? parent.root : this;
    this._title = title;
    this.controllers = [];
    this.folders = [];
    this.children = [];
    if (!parent) return;
    const page = parent === this.root;
    this.isPage = page;
    if (page) {
      // A page in the sidebar + a button in the navigation rail.
      this.domElement = h('section', 'page');
      this.domElement.innerHTML = `<header class="page-head"><h2></h2><p></p></header><div class="page-body"></div>`;
      this.domElement.querySelector('h2').textContent = title;
      this.domElement.querySelector('p').textContent = desc || '';
      this.$children = this.domElement.querySelector('.page-body');
      this.navButton = h('button', 'rail-btn', `${icon(iconName || 'dot')}<span class="rail-tip"></span>`);
      this.navButton.querySelector('.rail-tip').textContent = title;
      this.navButton.addEventListener('click', () => this.root.select(this));
      this.root.rail.appendChild(this.navButton);
      this.root.body.appendChild(this.domElement);
    } else {
      this.domElement = h('div', 'card open');
      this.domElement.innerHTML = `<button class="card-head"><span class="card-title"></span>${icon('chevron')}</button><div class="card-body"></div>`;
      this.domElement.querySelector('.card-title').textContent = title;
      this.domElement.querySelector('.card-head').addEventListener('click', () => (this._closed ? this.open() : this.close()));
      this.$children = this.domElement.querySelector('.card-body');
      parent.$children.appendChild(this.domElement);
    }
  }
  title(t) { this._title = t; (this.domElement.querySelector('h2') || this.domElement.querySelector('.card-title')).textContent = t; return this; }

  _push(c) { this.controllers.push(c); this.children.push(c); this.$children.appendChild(c.domElement); return c; }
  add(obj, prop, a, b, c) {
    const v = obj[prop];
    if (typeof v === 'function') return this._push(new FunctionController(this, obj, prop));
    if (a !== null && typeof a === 'object') return this._push(new OptionController(this, obj, prop, a));
    if (typeof v === 'boolean') return this._push(new BooleanController(this, obj, prop));
    if (typeof v === 'number') return this._push(new NumberController(this, obj, prop, a, b, c));
    return this._push(new StringController(this, obj, prop));
  }
  addColor(obj, prop) { return this._push(new ColorController(this, obj, prop)); }
  addFolder(title, iconName, desc) { const f = new Folder(this, title, iconName, desc); this.folders.push(f); this.children.push(f); return f; }
  /** Small explanatory text. */
  addNote(text) { const n = new Note(this, esc(text), 'note'); this.children.push(n); this.$children.appendChild(n.domElement); return n; }
  /** Sub-heading inside a page. */
  addHeading(text) { const n = new Note(this, esc(text), 'subhead'); this.children.push(n); this.$children.appendChild(n.domElement); return n; }
  /** Custom element (status cards etc.). */
  addElement(el) { const n = new Note(this, ''); n.domElement = el; this.children.push(n); this.$children.appendChild(el); return n; }

  open(o = true) { if (!this.isPage && this.domElement) { this._closed = !o; this.domElement.classList.toggle('open', o); } return this; }
  close() { return this.open(false); }
  destroy() {
    this.domElement?.remove();
    this.navButton?.remove();
    if (this.parent) { this.parent.folders = this.parent.folders.filter((f) => f !== this); this.parent.children = this.parent.children.filter((f) => f !== this); }
  }
  controllersRecursive() { return [...this.controllers, ...this.folders.flatMap((f) => f.controllersRecursive())]; }
  foldersRecursive() { return [...this.folders, ...this.folders.flatMap((f) => f.foldersRecursive())]; }

  /** Search: show only matching rows; returns how many matched. */
  filter(q) {
    let n = 0;
    for (const c of this.children) {
      if (c instanceof Folder) {
        const m = q && c._title.toLowerCase().includes(q) ? (c.filter(''), 1) : c.filter(q);
        c.domElement.style.display = !q || m ? '' : 'none';
        if (q && m) c.domElement.classList.add('open'); else if (!q) c.domElement.classList.toggle('open', !c._closed);
        n += m;
      } else {
        const show = !q || c.matches(q);
        if (!c._hidden) c.domElement.style.display = show ? '' : 'none';
        if (c instanceof Note) c.domElement.style.display = q ? 'none' : '';
        if (q && show) n++;
      }
    }
    return n;
  }
}

export default class GUI extends Folder {
  /** opts: { rail, body, onSelect(page) } */
  constructor(opts) {
    super(null, opts.title || '');
    this.rail = opts.rail;
    this.body = opts.body;
    this.onSelect = opts.onSelect || (() => {});
    this.$children = this.body;
    this.current = null;
  }
  addFolder(title, iconName, desc) {
    const f = super.addFolder(title, iconName, desc);
    if (!this.current) this.select(f);
    else f.domElement.hidden = true;
    return f;
  }
  select(page, toggle = true) {
    if (toggle && page === this.current && !this.searching) return this.onSelect(page, true);
    this.current = page;
    for (const f of this.folders) {
      f.navButton.classList.toggle('on', f === page);
      if (!this.searching) f.domElement.hidden = f !== page;
    }
    this.onSelect(page, false);
  }
  search(q) {
    q = q.trim().toLowerCase();
    this.searching = !!q;
    let total = 0;
    for (const f of this.folders) {
      const n = f.filter(q);
      total += n;
      f.domElement.hidden = q ? n === 0 : f !== this.current;
      f.domElement.classList.toggle('searching', !!q);
    }
    return total;
  }
}
