// Builds dist/MC-VTuber-Setup-<version>.exe from dist/win-unpacked with NSIS.
// Uses the makensis that electron-builder downloads (Linux, macOS or Windows build),
// so no Wine is needed. Run after: electron-builder --win dir
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const src = path.join(root, 'dist', 'win-unpacked');
if (!fs.existsSync(path.join(src, 'MC VTuber.exe'))) throw new Error('dist/win-unpacked fehlt. Erst "npx electron-builder --win dir" ausführen.');

// Find the NSIS bundle in electron-builder's cache.
const cacheRoots = [process.env.ELECTRON_BUILDER_CACHE, path.join(os.homedir(), '.cache', 'electron-builder'), path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache'), path.join(os.homedir(), 'Library', 'Caches', 'electron-builder')].filter(Boolean);
let nsisDir = null;
for (const c of cacheRoots) {
  if (!fs.existsSync(c)) continue;
  for (const d of fs.readdirSync(c).filter((n) => n.startsWith('nsis-3'))) {
    for (const sub of fs.readdirSync(path.join(c, d))) {
      const p = path.join(c, d, sub);
      if (fs.existsSync(path.join(p, 'Include', 'MUI2.nsh'))) nsisDir = p;
    }
  }
}
// Otherwise a system NSIS (e.g. "apt install nsis" on the build server).
const bin = !nsisDir ? 'makensis'
  : process.platform === 'win32' ? path.join(nsisDir, 'makensis.exe') : path.join(nsisDir, process.platform === 'darwin' ? 'mac' : 'linux', 'makensis');

const out = path.join(root, 'dist', `MC-VTuber-Setup-${version}.exe`);
const def = (k, v) => (process.platform === 'win32' ? `/D${k}=${v}` : `-D${k}=${v}`);
execFileSync(bin, ['-V2', process.platform === 'win32' ? '/INPUTCHARSET' : '-INPUTCHARSET', 'UTF8', def('VERSION', version), def('SRCDIR', src), def('OUTFILE', out), path.join(root, 'build', 'installer.nsi')], {
  stdio: 'inherit',
  env: nsisDir ? { ...process.env, NSISDIR: nsisDir } : process.env,
  cwd: path.join(root, 'build'),
});
console.log(`Installer: ${path.relative(root, out)} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
