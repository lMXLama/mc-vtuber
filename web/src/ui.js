// Settings panel. Every change writes into app.settings and calls back into the app.
// Same settings as before, grouped into pages of the sidebar.
import GUI from './gui.js';

export function buildGui(app, { rail, body, onSelect }) {
  const s = app.settings;
  const gui = new GUI({ rail, body, onSelect });
  const rebuild = () => { app.rebuildModel(); app.save(); };
  const relight = () => { app.applyLighting(); app.save(); };
  const rescene = () => { app.applyScene(); app.save(); };
  const save = () => app.save();

  const vrm = app.isVrm;
  if (vrm) buildVrmPage(app, gui, s, save);
  // ---- Skin
  if (!vrm) {
  const fSkin = gui.addFolder('Skin', 'skin', 'Skin-Datei laden oder per Minecraft-Name holen.');
  fSkin.add({ upload: () => app.pickSkinFile() }, 'upload').name('Skin-PNG hochladen…').icon('upload').primary();
  fSkin.addNote('Oder ziehe eine PNG-Datei einfach ins Fenster. 64×64, alte 64×32 und HD-Skins funktionieren.');
  fSkin.addHeading('Per Benutzername');
  fSkin.add(s.skin, 'username').name('Minecraft-Name').placeholder('z. B. Notch');
  fSkin.add({ fetch: () => app.loadUsername() }, 'fetch').name('Skin laden').icon('download');
  fSkin.addHeading('Optionen');
  fSkin.add(s.skin, 'arms', { 'Automatisch erkennen': 'auto', 'Klassisch (4 px)': 'classic', 'Schmal (3 px)': 'slim' }).name('Armbreite').onChange(rebuild);
  fSkin.add({ reset: () => app.resetSkin() }, 'reset').name('Standard-Skin verwenden').icon('reset');

  // ---- Model
  const fModel = gui.addFolder('Modell', 'cube', 'Aussehen des 3D-Voxel-Modells.');
  fModel.add(s.model, 'scale', 0.3, 3, 0.01).name('Modellgröße').onChange(rebuild);
  fModel.add(s.model, 'voxelSize', 0.3, 1, 0.01).name('Voxelgröße').onFinishChange(rebuild).onChange(() => app.rebuildModel());
  fModel.add(s.model, 'shading', { 'Beleuchtet': 'lit', 'Unbeleuchtet (flache Farben)': 'unlit' }).name('Schattierung').onChange(rebuild);
  fModel.add(s.model, 'roughness', 0, 1, 0.01).name('Oberflächen-Rauheit').onChange(rebuild);
  fModel.add(s.model, 'showLegs').name('Beine anzeigen').onChange(rebuild);
  fModel.addHeading('Äußere Ebene (Hut / Jacke)');
  fModel.add(s.model, 'showOuter').name('Äußere Ebene anzeigen').onChange(rebuild);
  fModel.add(s.model, 'outerStyle', { '3D-Voxel': 'voxel', 'Flach (Vanilla)': 'flat' }).name('Stil').onChange(rebuild);
  fModel.add(s.model, 'outerThickness', 0.25, 2, 0.05).name('Tiefe').onChange(() => app.rebuildModel()).onFinishChange(rebuild);
  fModel.addHeading('Ellbogen');
  fModel.add(s.model, 'elbows').name('Biegbare Ellbogen').onChange(rebuild);
  fModel.add(s.model, 'elbowRow', 1, 10, 1).name('Gelenk-Pixelreihe (0 = Schulter)').onChange(rebuild);

  // ---- Faces
  const fFace = gui.addFolder('Gesichter', 'face', 'Eigene Gesichter für Normal, Augen zu, Reden und Laut malen.');
  fFace.add({ open: () => app.editor.toggle(true) }, 'open').name('Gesichts-Editor öffnen').icon('brush').primary();
  fFace.addNote('Gemalte Felder ersetzen den Skin an dieser Stelle, leere Felder zeigen den Skin. Startgesichter werden aus deinem Skin erraten.');
  fFace.add(s.tracking, 'winks').name('Augen getrennt (Zwinkern)').onChange(save);
  fFace.add(s.tracking, 'blinkThreshold', 0.1, 0.9, 0.01).name('Blinzel-Schwelle').onChange(save);
  }

  // ---- Microphone
  const fMic = gui.addFolder('Mund', 'mic', 'Mundbewegung über Mikrofon, Gesichtstracking oder beides.');
  app.micButton = fMic.add({ toggle: () => app.toggleMic() }, 'toggle').name('Mikrofon starten').icon('mic').primary();
  app.micDeviceCtrl = fMic.add(s.audio, 'deviceId', { 'Standard-Mikrofon': '' }).name('Mikrofon').onChange(() => { save(); app.startMic(); });
  fMic.addNote('Mikrofon wählen und „Mikrofon starten“ drücken. Der Pegel unten rechts zeigt, ob es dich hört.');
  fMic.add(s.audio, 'source', {
    'Mikro oder Gesicht (eins reicht)': 'either',
    'Mikro und Gesicht müssen passen': 'both',
    'Nur Mikrofon': 'mic',
    'Nur Gesichtstracking': 'face',
  }).name('Mund-Quelle').onChange((v) => { save(); if (v !== 'face' && !app.mic.running) app.startMic(); });
  fMic.add(s.audio, 'noiseSuppression').name('Rauschunterdrückung').onChange(() => { save(); if (app.mic.running) app.startMic(); });
  fMic.addHeading('Mikrofon-Schwellen');
  fMic.add(s.audio, 'gain', -20, 30, 0.5).name('Mikro-Verstärkung (dB)').onChange(save);
  fMic.add(s.audio, 'quietDb', -90, -5, 0.5).name('Reden ab (dB)').onChange(save);
  fMic.add(s.audio, 'loudDb', -80, 0, 0.5).name('Laut ab (dB)').onChange(save);
  fMic.add(s.audio, 'holdMs', 0, 500, 10).name('Mund offen halten (ms)').onChange(save);
  fMic.addHeading('Gesichts-Schwellen');
  fMic.add(s.audio, 'faceQuiet', 0.02, 0.9, 0.01).name('Gesicht: Reden ab').onChange(save);
  fMic.add(s.audio, 'faceLoud', 0.05, 1, 0.01).name('Gesicht: weit offen ab').onChange(save);
  fMic.addNote('Tipp: Die „Reden“-Marke im Pegel unten links knapp über dein Grundrauschen setzen.');

  // ---- Tracking
  const fTrack = gui.addFolder('Tracking', 'scan', 'Webcam, Kalibrierung und Kopfbewegung.');
  app.camButton = fTrack.add({ toggle: () => app.toggleCamera() }, 'toggle').name('Webcam starten').icon('webcam').primary();
  app.deviceCtrl = fTrack.add(s.tracking, 'deviceId', { 'Standard-Kamera': '' }).name('Kamera').onChange(() => { save(); if (app.tracker.running) app.startCamera(); });
  fTrack.add({ cal: () => app.calibrate() }, 'cal').name('Kalibrieren (geradeaus schauen) · C').icon('target');
  fTrack.addNote('Kalibrieren merkt sich deine gerade Kopfhaltung und wie offen deine Augen entspannt sind. Am besten mit normalem Licht und entspanntem Gesicht.');
  fTrack.add(s.tracking, 'filter', { 'Adaptiv (ruhig + reaktionsschnell)': 'adaptive', 'Klassisch': 'classic' }).name('Glättungsart').onChange(save);
  fTrack.addHeading('Vorschau');
  fTrack.add(s.tracking, 'showPreview').name('Webcam-Vorschau anzeigen').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'overlay', { 'Gesichtskontur': 'contours', 'Komplettes Netz': 'mesh', 'Punkte': 'points', 'Aus': 'off' }).name('Tracking-Anzeige').onChange(save);
  fTrack.add(s.tracking, 'previewSize', { 'Klein': 'small', 'Mittel': 'medium', 'Groß': 'large' }).name('Vorschau-Größe').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'previewOnStream').name('Vorschau bei ausgeblendeter UI behalten').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'mirror').name('Spiegeln (wie ein Spiegel)').onChange(save);
  fTrack.addHeading('Kopf');
  fTrack.add(s.tracking, 'smoothing', 0, 0.95, 0.01).name('Glättung').onChange(save);
  fTrack.add(s.tracking, 'headSensitivity', 0.2, 2.5, 0.05).name('Kopf-Empfindlichkeit').onChange(save);
  fTrack.add(s.tracking, 'maxSpeed', 1, 20, 0.5).name('Max. Drehgeschwindigkeit').onChange(save);
  fTrack.add(s.tracking, 'pitchInvert').name('Nicken umkehren').onChange(save);
  fTrack.add(s.tracking, 'bodyFollow', 0, 0.8, 0.01).name('Körper folgt dem Kopf').onChange(save);
  fTrack.add(s.tracking, 'lean', 0, 3, 0.05).name('Neigung').onChange(save);
  fTrack.add(s.tracking, 'returnAfter', 0, 30, 0.5).name('Gesicht weg: zurück zur Mitte nach (s, 0 = nie)').onChange(save);
  if (vrm) {
    fTrack.addHeading('Augen');
    fTrack.add(s.tracking, 'winks').name('Augen getrennt (Zwinkern)').onChange(save);
    fTrack.add(s.tracking, 'blinkThreshold', 0.1, 0.9, 0.01).name('Blinzel-Schwelle').onChange(save);
  }

  // ---- Arms
  const fArms = gui.addFolder('Arme & Hände', 'hand', 'Arm-Tracking über die Körpererkennung.');
  const reArms = () => { save(); app.applyArms(); };
  fArms.add(s.arms, 'enabled').name('Arme tracken').onChange(reArms);
  fArms.add(s.arms, 'quality', { 'Lite (schnell)': 'lite', 'Full (genauer, empfohlen)': 'full', 'Heavy (am genauesten, starke GPU)': 'heavy' }).name('Körper-Tracker').onChange(reArms);
  fArms.add(s.arms, 'hands').name('Hände + Finger tracken').onChange(reArms);
  if (!vrm) fArms.add(s.arms, 'aim', { 'Schulter → Handgelenk': 'wrist', 'Schulter → Ellbogen': 'elbow' }).name('Ohne Ellbogen zeigt der Arm auf').onChange(save);
  fArms.addHeading('Hand-Drehung');
  fArms.add(s.arms, 'handTwist').name('Handdrehung dreht den Arm').onChange(save);
  fArms.add(s.arms, 'twistAmount', 0, 1.5, 0.05).name('Drehstärke').onChange(save);
  fArms.add(s.arms, 'twistOffset', -180, 180, 5).name('Dreh-Versatz (°)').onChange(save);
  fArms.addHeading('Feineinstellung');
  fArms.add(s.arms, 'depth', 0, 1.5, 0.05).name('Reichweite vor/zurück').onChange(save);
  fArms.add(s.arms, 'smoothing', 0, 0.95, 0.01).name('Arm-Glättung').onChange(save);
  fArms.add(s.arms, 'landmarkSmoothing', 0, 1, 0.01).name('Zitter-Filter für Körperpunkte').onChange(reArms);
  fArms.add(s.arms, 'minVisibility', 0.2, 0.95, 0.01).name('Benötigte Sichtbarkeit').onChange(save);
  fArms.addNote('Setz dich weit genug von der Kamera weg, damit deine Arme im Bild sind. Verlässt ein Arm das Bild, geht er in die Ruhepose. Hand-Tracking dreht die Hand richtig mit und bewegt die Finger (bei VRM-Modellen).');

  // ---- Animation
  const fAnim = gui.addFolder('Animation', 'wave', 'Bewegung, wenn gerade nichts getrackt wird.');
  fAnim.add(s.animation, 'breathing', 0, 3, 0.05).name('Atmen').onChange(save);
  fAnim.add(s.animation, 'idleSway', 0, 3, 0.05).name('Arme schwingen').onChange(save);
  fAnim.add(s.animation, 'talkBob', 0, 3, 0.05).name('Kopfnicken beim Reden').onChange(save);
  fAnim.add(s.animation, 'elbowBend', 0, 120, 1).name('Ellbogen in Ruhe (°)').onChange(save);

  // ---- Lighting
  const fLight = gui.addFolder('Licht', 'sun', 'Belichtung, Umgebungslicht und eigene Lichtquellen.');
  fLight.add(s.lighting, 'exposure', 0.2, 2.5, 0.01).name('Belichtung').onChange(relight);
  fLight.add(s.lighting, 'shadows').name('Schatten').onChange(relight);
  fLight.add(s.lighting, 'showHelpers').name('Lichtpositionen anzeigen').onChange(relight);
  fLight.addHeading('Umgebung');
  fLight.addColor(s.lighting, 'ambientColor').name('Umgebungsfarbe').onChange(relight);
  fLight.add(s.lighting, 'ambientIntensity', 0, 3, 0.01).name('Umgebungsstärke').onChange(relight);
  fLight.addColor(s.lighting, 'skyColor').name('Himmelsfarbe').onChange(relight);
  fLight.addColor(s.lighting, 'groundColor').name('Bodenreflexion').onChange(relight);
  fLight.add(s.lighting, 'hemiIntensity', 0, 3, 0.01).name('Himmel/Boden-Stärke').onChange(relight);
  fLight.addHeading('Lichtquellen');
  fLight.add({ add: () => addLight('directional') }, 'add').name('Richtungslicht').icon('plus').half();
  fLight.add({ add: () => addLight('point') }, 'add').name('Punktlicht').icon('plus').half();
  const lightFolders = [];
  function addLight(type) {
    s.lighting.lights.push({ name: `${type === 'point' ? 'Punktlicht' : 'Richtungslicht'} ${s.lighting.lights.length + 1}`, type, color: '#ffffff', intensity: type === 'point' ? 1.5 : 1, x: 20, y: 30, z: 30, castShadow: false, range: 0 });
    relight(); renderLights();
  }
  const LIGHT_NAMES = { 'Key light': 'Hauptlicht', 'Fill light': 'Fülllicht', 'Rim light': 'Kantenlicht' };
  function renderLights() {
    while (lightFolders.length) lightFolders.pop().destroy();
    s.lighting.lights.forEach((l, i) => {
      if (l.enabled === undefined) l.enabled = true;
      const f = fLight.addFolder(LIGHT_NAMES[l.name] || l.name.replace('Directional light', 'Richtungslicht').replace('Point light', 'Punktlicht'));
      lightFolders.push(f);
      f.add(l, 'enabled').name('An').onChange(relight);
      f.addColor(l, 'color').name('Farbe').onChange(relight);
      f.add(l, 'intensity', 0, 6, 0.01).name('Stärke').onChange(relight);
      f.add(l, 'x', -100, 100, 0.5).name('Position X (links/rechts)').onChange(relight);
      f.add(l, 'y', -20, 120, 0.5).name('Position Y (Höhe)').onChange(relight);
      f.add(l, 'z', -100, 100, 0.5).name('Position Z (vorne/hinten)').onChange(relight);
      f.add(l, 'castShadow').name('Wirft Schatten').onChange(relight);
      if (l.type === 'point') f.add(l, 'range', 0, 200, 1).name('Reichweite (0 = unendlich)').onChange(relight);
      f.add({ rm: () => { s.lighting.lights.splice(i, 1); relight(); renderLights(); } }, 'rm').name('Licht entfernen').icon('trash').danger();
      f.close();
    });
  }
  app.renderLights = renderLights;
  renderLights();

  // ---- Scene
  const fScene = gui.addFolder('Szene & Kamera', 'image', 'Hintergrund, Bildausschnitt und Kamera.');
  fScene.add({ v: () => app.setView('head') }, 'v').name('Kopf').icon('head').half();
  fScene.add({ v: () => app.setView('upper') }, 'v').name('Oberkörper').icon('body').half();
  fScene.add({ v: () => app.setView('full') }, 'v').name('Ganzkörper').icon('full').half();
  fScene.add(s.scene, 'lockCamera').name('Kamera sperren (kein Ziehen)').onChange(rescene);
  fScene.add(s.scene, 'fov', 10, 70, 1).name('Sichtfeld').onChange(rescene);
  fScene.add(s.scene, 'floor').name('Bodenschatten').onChange(rescene);
  fScene.addHeading('Hintergrund');
  fScene.add(s.scene, 'background', { 'Einfarbig': 'color', 'Bild / Video': 'image', 'Greenscreen': 'green', 'Transparent': 'transparent' }).name('Hintergrund').onChange((v) => { rescene(); if (v === 'image' && !app.bg.hasSource(s.scene)) app.pickBackgroundFile(); });
  fScene.addColor(s.scene, 'bgColor').name('Hintergrundfarbe').onChange(rescene);
  fScene.add({ up: () => app.pickBackgroundFile() }, 'up').name('Bild / Video hochladen…').icon('upload');
  fScene.add(s.scene, 'bgUrl').name('…oder Bild-URL').placeholder('https://…').onFinishChange(save);
  fScene.add({ go: () => app.useBackgroundUrl() }, 'go').name('Bild-URL verwenden').icon('link').half();
  fScene.add({ rm: () => app.removeBackground() }, 'rm').name('Bild entfernen').icon('trash').half();
  fScene.add(s.scene, 'bgFit', { 'Füllen (zuschneiden)': 'cover', 'Einpassen': 'contain', 'Strecken': 'stretch', 'Mittig (Originalgröße)': 'center', 'Kacheln': 'tile' }).name('Bildanpassung').onChange(rescene);
  fScene.add(s.scene, 'bgBlur', 0, 30, 0.5).name('Unschärfe').onChange(rescene);
  fScene.add(s.scene, 'bgDim', 0, 0.9, 0.01).name('Abdunkeln').onChange(rescene);

  // ---- Stream / OBS / desktop overlay
  const fObs = gui.addFolder('Stream & Overlay', 'broadcast', 'OBS-Browserquelle und Desktop-Overlay.');
  const card = document.createElement('div');
  card.className = 'obs-card';
  card.innerHTML = `<div class="obs-row"><span class="obs-dot"></span><b class="obs-title">OBS</b><span class="obs-status">nicht verbunden</span></div>
    <code class="obs-url"></code>`;
  fObs.addElement(card);
  app.obsStatus = () => {
    const st = !app.link?.connected ? ['err', 'Server nicht erreichbar'] : app.overlays ? ['ok', `${app.overlays} verbunden`] : ['idle', 'keine Browserquelle verbunden'];
    card.querySelector('.obs-dot').className = `obs-dot ${st[0]}`;
    card.querySelector('.obs-status').textContent = st[1];
    card.querySelector('.obs-url').textContent = app.overlayUrl;
    app.shell?.update();
  };
  app.obsStatus();
  fObs.add({ copy: () => app.copyOverlayUrl() }, 'copy').name('Overlay-URL kopieren').icon('copy').primary();
  fObs.add(s.obs, 'transparent').name('Transparenter Hintergrund in OBS').onChange(save);
  fObs.addNote('In OBS: Quellen → + → Browser, URL einfügen, Breite/Höhe = Leinwandgröße (z. B. 1920 × 1080). „Quelle herunterfahren, wenn nicht sichtbar“ aus lassen.');
  if (window.desktop) {
    fObs.addHeading('Desktop-Overlay');
    fObs.addNote('Ein transparentes Fenster mit deinem Modell, das über allem schwebt, auch über Spielen im Rahmenlos-Modus. Verschieben und Größe ändern, solange es nicht fixiert ist.');
    app.overlayBtn = fObs.add({ t: () => app.shell.toggleOverlay() }, 't').name('Desktop-Overlay öffnen').icon('layers');
    app.lockBtn = fObs.add({ t: () => app.shell.toggleOverlayLock() }, 't').name('Overlay fixieren (Klicks durchlassen)').icon('lock');
    fObs.addNote('Fixieren/Lösen auch mit Strg + Umschalt + L oder über das Tray-Symbol.');
  }

  // ---- Performance
  const fPerf = gui.addFolder('Leistung', 'gauge', 'Für flüssiges Tracking auf jedem PC.');
  const restartCam = () => { save(); if (app.tracker.running) app.startCamera(); };
  const perf = () => { app.applyPerf(); save(); };
  fPerf.add({ go: () => app.fastPreset() }, 'go').name('Schnell-Preset (langsame PCs)').icon('bolt');
  fPerf.add(s.perf, 'showFps').name('FPS-Anzeige').onChange(perf);
  fPerf.addHeading('Webcam');
  fPerf.add(s.perf, 'cameraFps', { '30 fps': 30, '60 fps (falls die Webcam es kann)': 60 }).name('Bildrate').onChange(restartCam);
  fPerf.add(s.perf, 'cameraRes', { '640 × 480 (schneller)': '480p', '1280 × 720 (empfohlen)': '720p', '1920 × 1080 (Hände auf Abstand)': '1080p' }).name('Auflösung').onChange(restartCam);
  fPerf.add(s.perf, 'bodyEvery', { 'Jedes Bild': 1, 'Jedes 2. Bild': 2, 'Jedes 3. Bild': 3 }).name('Arm-Tracking läuft').onChange(perf);
  fPerf.addHeading('Rendering');
  fPerf.add(s.perf, 'renderScale', 0.25, 1, 0.05).name('Render-Auflösung').onChange(perf);
  fPerf.add(s.perf, 'maxFps', { 'Wie Bildschirm': 0, '60 fps': 60, '30 fps': 30 }).name('Max. Render-FPS').onChange(perf);
  fPerf.add(s.perf, 'shadowSize', { 'Niedrig (512)': 512, 'Mittel (1024)': 1024, 'Hoch (2048)': 2048, 'Ultra (4096)': 4096 }).name('Schattenqualität').onChange(relight);

  // ---- Presets / app
  const fPre = gui.addFolder('Profil & App', 'save', `Einstellungen von „${app.current?.name || 'Avatar'}“ sichern, laden oder zurücksetzen.`);
  fPre.addNote('Jeder Avatar hat seine eigenen Einstellungen. Sie werden automatisch gespeichert.');
  fPre.add({ x: () => app.showHome(true) }, 'x').name('Zur Avatar-Übersicht').icon('home');
  fPre.add({ x: () => app.exportSettings() }, 'x').name('Einstellungen exportieren').icon('download');
  fPre.add({ x: () => app.importSettings() }, 'x').name('Einstellungen importieren').icon('upload');
  fPre.addNote('Die Datei enthält alle Einstellungen, deinen Skin, die gemalten Gesichter und den Hintergrund.');
  if (window.desktop) fPre.add({ x: () => window.desktop.openData() }, 'x').name('Datenordner öffnen').icon('folder');
  fPre.add({ x: () => app.resetAll() }, 'x').name('Einstellungen dieses Avatars zurücksetzen').icon('reset').danger();
  const about = document.createElement('div');
  about.className = 'about';
  about.innerHTML = `<b>MC VTuber</b><span class="about-ver"></span><p>Basiert auf <a href="https://github.com/niam-n/minecraft-vtuber" target="_blank">minecraft-vtuber</a> von niam-n.</p>
    <p class="keys"><kbd>H</kbd> UI aus/an &nbsp; <kbd>C</kbd> Kalibrieren &nbsp; <kbd>Strg</kbd>+<kbd>K</kbd> Suchen</p>`;
  fPre.addElement(about);
  window.desktop?.info().then((i) => { about.querySelector('.about-ver').textContent = `Version ${i.version}`; });

  return gui;
}

/** Settings page for VRM avatars (replaces Skin / Modell / Gesichter). */
function buildVrmPage(app, gui, s, save) {
  const f = gui.addFolder('VRM-Modell', 'user', 'Größe, Physik, Gesicht und Hände deines 3D-Modells.');
  const meta = app.vrm.meta || {};
  const src = app.current?.source || {};
  const card = document.createElement('div');
  card.className = 'obs-card';
  const name = meta.name || meta.title || app.current?.name || 'VRM';
  const authors = (meta.authors || (meta.author ? [meta.author] : [])).join(', ');
  const lic = src.license || meta.licenseUrl || meta.licenseName || '';
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  card.innerHTML = `<div class="obs-row"><b class="obs-title">${esc(name)}</b><span class="obs-status">VRM ${app.vrm.vrm?.meta?.metaVersion === '0' ? '0.x' : '1.0'}</span></div>
    <p class="vrm-meta">${authors ? `von ${esc(authors)}<br>` : ''}${src.credit ? `${esc(src.credit)}<br>` : ''}${lic ? `Lizenz: ${esc(lic)}` : ''}</p>`;
  f.addElement(card);
  const re = () => { app.vrm.applySettings(s); save(); };
  f.add(s.vrm, 'scale', 0.3, 2.5, 0.01).name('Modellgröße').onChange(re);
  f.add(s.vrm, 'springBones').name('Haar- & Kleidungsphysik').onChange(re);
  f.addHeading('Gesicht');
  f.add(s.vrm, 'eyes').name('Augen folgen deinem Blick').onChange(save);
  f.add(s.vrm, 'eyeGain', 0, 2.5, 0.05).name('Blick-Stärke').onChange(save);
  f.add(s.vrm, 'emotions', 0, 1.5, 0.05).name('Gefühle übertragen (Lächeln, Staunen …)').onChange(save);
  f.add(s.vrm, 'visemes').name('Mundformen (A, I, U, E, O)').onChange(save);
  f.add(s.vrm, 'mouthGain', 0.3, 2.5, 0.05).name('Mund-Öffnung').onChange(save);
  f.addHeading('Körper');
  f.add(s.vrm, 'fingers').name('Finger bewegen').onChange(save);
  f.add(s.vrm, 'armDown', 40, 85, 1).name('Armhaltung in Ruhe (°)').onChange(save);
  f.addNote('Neues Modell? In der Avatar-Übersicht auf „Neuer Avatar“ → „VRM-Datei laden“, oder eine .vrm-Datei einfach ins Fenster ziehen.');
}
