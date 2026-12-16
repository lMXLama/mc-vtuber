// First start: pick the language, then a short tour of how the app works.
import { icon } from './icons.js';

const LOGO = `<svg viewBox="0 0 16 16" width="88" height="88" shape-rendering="crispEdges" aria-hidden="true">
<rect width="16" height="16" rx="3.5" fill="#3ee08f"/><rect x="3" y="3" width="10" height="10" fill="#0c1410"/>
<rect x="3" y="3" width="10" height="3" fill="#1d2b23"/><rect x="5" y="8" width="2" height="2" fill="#3ee08f"/>
<rect x="9" y="8" width="2" height="2" fill="#3ee08f"/><rect x="6" y="11" width="4" height="1" fill="#3ee08f"/></svg>`;

const FLAG_DE = '<svg class="flag" viewBox="0 0 5 3"><rect width="5" height="1" fill="#000"/><rect y="1" width="5" height="1" fill="#D00"/><rect y="2" width="5" height="1" fill="#FFCE00"/></svg>';
const FLAG_EN = '<svg class="flag" viewBox="0 0 60 30"><clipPath id="ukc"><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z"/></clipPath><path d="M0,0 v30 h60 v-30 z" fill="#012169"/><path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" stroke-width="6"/><path d="M0,0 L60,30 M60,0 L0,30" clip-path="url(#ukc)" stroke="#C8102E" stroke-width="4"/><path d="M30,0 v30 M0,15 h60" stroke="#fff" stroke-width="10"/><path d="M30,0 v30 M0,15 h60" stroke="#C8102E" stroke-width="6"/></svg>';

function layer() {
  let el = document.getElementById('onboard');
  if (!el) { el = document.createElement('div'); el.id = 'onboard'; document.body.appendChild(el); }
  return el;
}

/** Resolves with 'de' or 'en'. Shown in both languages, before anything else. */
export function chooseLanguage() {
  return new Promise((resolve) => {
    const el = layer();
    el.className = 'ob-lang';
    el.innerHTML = `<div class="ob-card notr">
      <div class="ob-logo">${LOGO}</div>
      <h1>MC VTuber</h1>
      <p>Sprache wählen · Choose your language</p>
      <div class="ob-langs">
        <button data-l="de">${FLAG_DE}<b>Deutsch</b><small>Deutsch als Sprache</small></button>
        <button data-l="en">${FLAG_EN}<b>English</b><small>Use English</small></button>
      </div>
      <p class="ob-hint">Später änderbar unter Einstellungen · You can change this later in Settings</p>
    </div>`;
    el.hidden = false;
    el.onclick = (e) => {
      const b = e.target.closest('[data-l]');
      if (!b) return;
      el.classList.add('out');
      setTimeout(() => { el.hidden = true; el.innerHTML = ''; el.className = ''; resolve(b.dataset.l); }, 350);
    };
  });
}

const STEPS = [
  {
    icon: null, title: 'Willkommen bei MC VTuber',
    text: 'Dein Minecraft-Skin oder ein 3D-Modell bewegt sich wie du: über deine Webcam und dein Mikrofon. Zeig ihn in OBS oder als Overlay auf dem Desktop.',
    visual: () => `<div class="ob-hero">${LOGO}</div>`,
  },
  {
    icon: 'user', title: 'Deine Avatare',
    points: [
      'Hier siehst du alle deine Avatare. Jeder hat seine eigenen Einstellungen, alles wird automatisch gespeichert.',
      'Mit „Neuer Avatar“ gibst du deinen Minecraft-Namen ein, lädst eine eigene VRM-Datei oder holst dir ein kostenloses Modell aus „Entdecken“.',
      'Klick auf eine Karte, um den Avatar im Studio zu öffnen.',
    ],
    visual: () => `<div class="ob-cards">${['cube', 'user', 'globe'].map((i, n) => `<div class="ob-mini" style="--n:${n}">${icon(i, 26)}<i></i><i class="s"></i></div>`).join('')}</div>`,
  },
  {
    icon: 'webcam', title: 'Im Studio',
    points: [
      'Oben auf „Webcam“ klicken. Das Tracking startet.',
      'Geradeaus schauen und „Kalibrieren“ drücken (Taste C). So weiß die App, wie du normal sitzt.',
      '„Mikro“ einschalten, damit der Mund beim Reden aufgeht.',
      'Links findest du alle Einstellungen. Mit Strg + K suchst du darin.',
    ],
    visual: () => `<div class="ob-bar"><span class="on">${icon('webcam', 15)}Webcam</span><span>${icon('mic', 15)}Mikro</span><span class="pulse">${icon('target', 15)}Kalibrieren</span></div>`,
  },
  {
    icon: 'broadcast', title: 'In OBS zeigen',
    points: [
      'In OBS eine Browserquelle hinzufügen und diese Adresse eintragen. Der Hintergrund ist dort durchsichtig.',
      'Oder das Desktop-Overlay öffnen: Dein Avatar schwebt über allem, auch über Spielen. Strg + Umschalt + L fixiert es.',
    ],
    visual: () => `<div class="ob-url notr">${icon('link', 15)}<code>http://localhost:8417/overlay</code></div>`,
  },
  {
    icon: 'sparkle', title: 'Fertig!',
    points: [
      'H blendet die Oberfläche aus, nochmal H holt sie zurück.',
      'Updates kommen automatisch, du musst nichts neu herunterladen.',
      'Diese Einführung findest du jederzeit unter Einstellungen.',
    ],
    visual: () => `<div class="ob-hero small">${icon('sparkle', 54)}</div>`,
  },
];

/** The tour. Resolves when it's closed. */
export function showTour() {
  return new Promise((resolve) => {
    const el = layer();
    el.className = 'ob-tour';
    el.hidden = false;
    let i = 0;
    const render = (dir = 1) => {
      const s = STEPS[i];
      el.innerHTML = `<div class="ob-card wide" style="--dir:${dir}">
        <button class="ob-skip" data-a="skip">Überspringen</button>
        <div class="ob-visual">${s.visual()}</div>
        <div class="ob-body">
          <div class="ob-step">${i + 1} / ${STEPS.length}</div>
          <h2>${s.icon ? icon(s.icon, 22) : ''}${s.title}</h2>
          ${s.text ? `<p>${s.text}</p>` : ''}
          ${s.points ? `<ul>${s.points.map((p) => `<li>${p}</li>`).join('')}</ul>` : ''}
        </div>
        <div class="ob-nav">
          <div class="ob-dots">${STEPS.map((_, n) => `<i class="${n === i ? 'on' : ''}"></i>`).join('')}</div>
          ${i > 0 ? '<button class="btn ghost" data-a="back">Zurück</button>' : ''}
          <button class="btn primary" data-a="next">${i === STEPS.length - 1 ? 'Los geht’s' : 'Weiter'}</button>
        </div>
      </div>`;
    };
    const finish = () => {
      el.classList.add('out');
      setTimeout(() => { el.hidden = true; el.innerHTML = ''; el.className = ''; window.removeEventListener('keydown', key); resolve(); }, 350);
    };
    const go = (d) => { const n = i + d; if (n < 0) return; if (n >= STEPS.length) return finish(); i = n; render(d); };
    const key = (e) => { if (e.key === 'ArrowRight' || e.key === 'Enter') go(1); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'Escape') finish(); };
    window.addEventListener('keydown', key);
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'next') go(1);
      if (a === 'back') go(-1);
      if (a === 'skip') finish();
    };
    render();
  });
}
