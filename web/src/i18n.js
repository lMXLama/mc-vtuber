// Language: the app is written in German; for English every text that appears on screen is
// translated on the fly (text nodes, tooltips, placeholders), including text that the code
// sets later. Entries with {placeholders} match texts with changing parts (names, numbers).
import EN from './lang-en.js';

let lang = 'de';
const exact = new Map();
const patterns = [];
const SKIP = 'script, style, code, input, textarea, .notr, .av-text b, .cat-card b, .cd-info h3, #tb-avatar, .obs-title';
const ATTRS = ['title', 'placeholder', 'aria-label'];

export function getLang() { return lang; }

/** Translate one German string (for code that needs the text itself, e.g. document.title). */
export function t(de, vars) {
  let s = de;
  if (lang === 'en') s = lookup(de) ?? de;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

function lookup(text, depth = 0) {
  const hit = exact.get(text);
  if (hit !== undefined) return hit;
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (m) {
      // Parts that vary can themselves be translatable ("vor 3 Std.", "nicht im Bild").
      return p.out.replace(/\{(\w+)\}/g, (all, k) => {
        if (!p.names.includes(k)) return all;
        const part = m[p.names.indexOf(k) + 1];
        return (depth < 2 && lookup(part.trim(), depth + 1)) || part;
      });
    }
  }
  return null;
}

function compile() {
  for (const [de, en] of Object.entries(EN)) {
    if (!de.includes('{')) { exact.set(de, en); continue; }
    const names = [];
    const src = de.split(/(\{\w+\})/).map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (m) { names.push(m[1]); return '(.+?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    patterns.push({ re: new RegExp(`^${src}$`, 's'), out: en, names });
  }
}

function translateText(node) {
  const v = node.nodeValue;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > 600) return;
  const out = lookup(trimmed);
  if (out != null && out !== trimmed) node.nodeValue = v.replace(trimmed, out);
}
function translateAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (!v) continue;
    const out = lookup(v.trim());
    if (out != null && out !== v) el.setAttribute(a, out);
  }
}
function skipped(el) { return el?.closest?.(SKIP); }

function translateTree(root) {
  if (root.nodeType === 3) { if (!skipped(root.parentElement)) translateText(root); return; }
  if (root.nodeType !== 1) return;
  if (skipped(root)) { if (!root.closest('.notr')) translateAttrs(root); return; }
  translateAttrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n;
  while ((n = w.nextNode())) { if (n.nodeType === 3) translateText(n); else translateAttrs(n); }
  // Inputs are skipped for their text, but their placeholder/tooltip still need translating.
  for (const el of root.querySelectorAll('input[placeholder], textarea[placeholder], [title]')) if (!el.closest('.notr')) translateAttrs(el);
}

/** Call once, before the UI is built. */
export function initI18n(language) {
  lang = language === 'en' ? 'en' : 'de';
  document.documentElement.lang = lang;
  if (lang !== 'en') return;
  compile();
  translateTree(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') { if (!skipped(m.target.parentElement)) translateText(m.target); }
      else if (m.type === 'attributes') { if (!m.target.closest('.notr')) translateAttrs(m.target); }
      else for (const n of m.addedNodes) translateTree(n);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
