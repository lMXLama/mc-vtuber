// MC VTuber – desktop app. Runs the local server in-process and opens the control
// window, plus an optional transparent desktop overlay window with just the model.
const { app, BrowserWindow, ipcMain, session, shell, clipboard, Tray, Menu, nativeImage, net, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { startServer } = require('./server');
const { Updater } = require('./updater');

// Keep tracking at full speed when the window is covered (e.g. by a fullscreen game)
// or minimised. Without these, Windows reports the window as hidden and Chromium
// throttles or pauses it, including the webcam.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Software WebGL as a last resort on PCs without a usable GPU driver (only our own local pages are loaded).
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.setAppUserModelId('de.lmx.mcvtuber');

const DEFAULT_PORT = Number(process.env.MCVT_PORT) || 8417;
const WEB_ROOT = path.join(__dirname, '..', 'web');
const ICON = path.join(__dirname, 'assets', 'icon.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray.png');
const OVERLAY_SHORTCUT = 'CommandOrControl+Shift+L';

let base = '';
let mainWin = null, overlayWin = null, tray = null, srv = null;
let overlayLocked = false;
let quitting = false;
let updater = null;

// ---- App settings (not per avatar) ----------------------------------------------------------
const APP_DEFAULTS = { language: '', onboarded: false, startView: 'home', autoCheck: true, autoDownload: true, installOnQuit: true, openAtLogin: false, animations: true };
const appSettingsFile = () => path.join(app.getPath('userData'), 'app-settings.json');
let appSettings = { ...APP_DEFAULTS };
function loadAppSettings() { try { appSettings = { ...APP_DEFAULTS, ...JSON.parse(fs.readFileSync(appSettingsFile(), 'utf8')) }; } catch {} }
function saveAppSettings() { try { fs.writeFileSync(appSettingsFile(), JSON.stringify(appSettings, null, 2)); } catch {} }

/** Download via Chromium's network stack (system proxy etc.), with progress. */
async function download(url, onProgress) {
  const r = await net.fetch(url, { headers: { 'User-Agent': 'MC-VTuber' } });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0;
  const reader = r.body.getReader();
  const chunks = []; let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    chunks.push(Buffer.from(value)); done += value.length;
    onProgress?.(done, total);
  }
  return Buffer.concat(chunks);
}

// ---- Small persisted window/overlay state -------------------------------------------
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
let winState = {};
function loadWinState() { try { winState = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { winState = {}; } }
let saveT = null;
function saveWinState() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(stateFile(), JSON.stringify(winState)); } catch {} }, 300); }
function onScreen(b) {
  if (!b) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
  });
}

// ---- Single instance -------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); } });
  app.whenReady().then(boot);
}

function isLocal(url) {
  try { const u = new URL(url); return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.protocol === 'http:'; } catch { return false; }
}

async function boot() {
  loadWinState();
  loadAppSettings();
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const bundled = app.isPackaged ? path.join(process.resourcesPath, 'models') : path.join(__dirname, '..', 'models');
  const bundledAvatars = app.isPackaged ? path.join(process.resourcesPath, 'avatars') : path.join(__dirname, '..', 'avatars');

  // Webcam + mic for our own pages without asking each time.
  const allow = new Set(['media', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(allow.has(perm) && isLocal(details.requestingUrl || wc.getURL())));
  // MediaPipe tries to send usage statistics to Google; the app doesn't.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['*://odml.pa.googleapis.com/*'] }, (_d, cb) => cb({ cancel: true }));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => allow.has(perm) && isLocal(origin || ''));

  srv = await startServer({
    webRoot: WEB_ROOT,
    dataDir,
    port: DEFAULT_PORT,
    bundledModels: bundled,
    bundledAvatars,
    download,
    log: (m) => console.log('[server]', m),
  });
  base = `http://localhost:${srv.port}`;

  createMainWindow();
  createTray();
  if (winState.overlayOpen) setOverlay({ open: true });
  // Updates
  updater = new Updater();
  updater.on('state', (st) => { mainWin?.webContents.send('update:state', st); });
  if (appSettings.autoCheck && updater.state.supported) {
    setTimeout(async () => {
      const st = await updater.check();
      if (st.status === 'available' && appSettings.autoDownload) updater.download();
    }, 6000);
    setInterval(() => { if (['idle', 'none', 'error'].includes(updater.state.status)) updater.check(); }, 6 * 3600e3);
  }
  globalShortcut.register(OVERLAY_SHORTCUT, () => { if (overlayWin) setOverlay({ locked: !overlayLocked }); });
}

// ---- Main (control) window --------------------------------------------------------------
function createMainWindow() {
  const b = onScreen(winState.main) ? winState.main : { width: 1440, height: 900 };
  mainWin = new BrowserWindow({
    ...b,
    minWidth: 980, minHeight: 620,
    frame: false,
    backgroundColor: '#0a0b0e',
    show: false,
    icon: ICON,
    title: 'MC VTuber',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  if (winState.mainMax) mainWin.maximize();
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.loadURL(base + '/');
  const remember = () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    winState.mainMax = mainWin.isMaximized();
    if (!winState.mainMax && !mainWin.isMinimized()) winState.main = mainWin.getBounds();
    saveWinState();
    mainWin.webContents.send('win:state', { maximized: mainWin.isMaximized() });
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) mainWin.on(ev, remember);
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  mainWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(base)) { e.preventDefault(); shell.openExternal(url); } });
  mainWin.on('close', () => { quitting = true; });
  mainWin.on('closed', () => { mainWin = null; app.quit(); });
}

// ---- Desktop overlay window ----------------------------------------------------------------
function createOverlayWindow() {
  const primary = screen.getPrimaryDisplay().workArea;
  const def = { width: 420, height: 560, x: primary.x + primary.width - 460, y: primary.y + primary.height - 600 };
  const b = onScreen(winState.overlay) ? winState.overlay : def;
  overlayWin = new BrowserWindow({
    ...b,
    minWidth: 160, minHeight: 160,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: ICON,
    title: 'MC VTuber – Overlay',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.loadURL(base + '/overlay?desktop=1');
  const remember = () => { if (overlayWin && !overlayWin.isDestroyed()) { winState.overlay = overlayWin.getBounds(); saveWinState(); } };
  overlayWin.on('resize', remember);
  overlayWin.on('move', remember);
  overlayWin.on('closed', () => {
    overlayWin = null;
    if (!quitting) { winState.overlayOpen = false; saveWinState(); }
    broadcastOverlayState();
  });
  applyLock();
}

function applyLock() {
  if (!overlayWin) return;
  overlayWin.setIgnoreMouseEvents(overlayLocked, { forward: true });
  overlayWin.setFocusable(!overlayLocked);
  overlayWin.webContents.send('overlay:state', overlayState());
}

function overlayState() { return { open: !!overlayWin, locked: overlayLocked, shortcut: appSettings.language === 'en' ? 'Ctrl+Shift+L' : 'Strg+Umschalt+L' }; }
function broadcastOverlayState() {
  const st = overlayState();
  mainWin?.webContents.send('overlay:state', st);
  overlayWin?.webContents.send('overlay:state', st);
  updateTrayMenu();
}

function setOverlay({ open, locked } = {}) {
  if (typeof locked === 'boolean') { overlayLocked = locked; applyLock(); }
  if (open === true && !overlayWin) { createOverlayWindow(); winState.overlayOpen = true; saveWinState(); }
  if (open === false && overlayWin) { winState.overlayOpen = false; saveWinState(); overlayWin.close(); }
  broadcastOverlayState();
  return overlayState();
}

// ---- Tray ------------------------------------------------------------------------------
function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(TRAY_ICON));
    tray.setToolTip('MC VTuber');
    tray.on('click', showMain);
    updateTrayMenu();
  } catch (e) { console.warn('Tray not available', e); }
}
function showMain() { if (!mainWin) return; if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); }
const TRAY_TEXT = {
  de: ['MC VTuber öffnen', 'Desktop-Overlay anzeigen', 'Overlay fixieren (Klicks durchlassen)', 'OBS-Overlay-URL kopieren', 'Datenordner öffnen', 'Beenden'],
  en: ['Open MC VTuber', 'Show desktop overlay', 'Lock overlay (click-through)', 'Copy OBS overlay URL', 'Open data folder', 'Quit'],
};
function updateTrayMenu() {
  if (!tray) return;
  const T = TRAY_TEXT[appSettings.language === 'en' ? 'en' : 'de'];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: T[0], click: showMain },
    { type: 'separator' },
    { label: T[1], type: 'checkbox', checked: !!overlayWin, click: (i) => setOverlay({ open: i.checked }) },
    { label: T[2], type: 'checkbox', checked: overlayLocked, enabled: !!overlayWin, click: (i) => setOverlay({ locked: i.checked }) },
    { label: T[3], click: () => clipboard.writeText(base + '/overlay') },
    { type: 'separator' },
    { label: T[4], click: () => shell.openPath(app.getPath('userData')) },
    { label: T[5], click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---- IPC ---------------------------------------------------------------------------------
ipcMain.on('win', (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (action === 'minimize') w.minimize();
  if (action === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
  if (action === 'close') { if (w === overlayWin) setOverlay({ open: false }); else w.close(); }
});
ipcMain.handle('overlay:set', (_e, o) => setOverlay(o || {}));
ipcMain.handle('overlay:get', () => overlayState());
ipcMain.handle('clipboard', (_e, text) => { clipboard.writeText(String(text)); return true; });
ipcMain.handle('open-external', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('open-data', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('update:get', () => updater?.state);
ipcMain.handle('update:check', async () => { const st = await updater.check(); if (st.status === 'available' && appSettings.autoDownload) updater.download(); return updater.state; });
ipcMain.handle('update:download', () => updater.download());
ipcMain.handle('update:install', () => updater.install());
ipcMain.handle('settings:get', () => ({ ...appSettings, openAtLogin: process.platform === 'win32' ? app.getLoginItemSettings().openAtLogin : appSettings.openAtLogin }));
ipcMain.handle('settings:set', (_e, patch) => {
  for (const [k, v] of Object.entries(patch || {})) if (k in APP_DEFAULTS && typeof v === typeof APP_DEFAULTS[k]) appSettings[k] = v;
  if ('openAtLogin' in (patch || {}) && process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: !!patch.openAtLogin });
  saveAppSettings();
  if ('language' in (patch || {})) updateTrayMenu();
  return appSettings;
});
ipcMain.handle('app:info', () => ({ version: app.getVersion(), port: srv?.port, base, dataPath: app.getPath('userData'), maximized: !!mainWin?.isMaximized() }));

app.on('before-quit', () => {
  quitting = true;
  // A downloaded update installs itself quietly when you close the app.
  if (updater && !updater.installing && appSettings.installOnQuit && updater.state.status === 'ready' && updater.state.supported) {
    updater.installing = true;
    require('child_process').spawn(updater.file, ['/S', '--norun'], { detached: true, stdio: 'ignore' }).unref();
  }
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); srv?.close(); });
app.on('window-all-closed', () => app.quit());
