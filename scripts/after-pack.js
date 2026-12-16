// electron-builder afterPack hook: puts the app icon and version info into the Windows
// .exe with resedit (pure JavaScript), so building on Linux/macOS needs no Wine.
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const PELibrary = require('pe-library');
  const ResEdit = require('resedit');
  const info = ctx.packager.appInfo;
  const exePath = path.join(ctx.appOutDir, `${ctx.packager.platformSpecificBuildOptions.executableName || info.productFilename}.exe`);
  const exe = PELibrary.NtExecutable.from(fs.readFileSync(exePath));
  const res = PELibrary.NtExecutableResource.from(exe);

  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.ico')));
  for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, iconFile.icons.map((i) => i.data));
  }

  const [major, minor, patch] = info.version.split('.').map((n) => parseInt(n, 10) || 0);
  for (const vi of ResEdit.Resource.VersionInfo.fromEntries(res.entries)) {
    const langs = vi.getAllLanguagesForStringValues();
    for (const l of langs) {
      vi.setFileVersion(major, minor, patch, 0, l.lang);
      vi.setProductVersion(major, minor, patch, 0, l.lang);
      vi.setStringValues(l, {
        FileDescription: info.productName,
        ProductName: info.productName,
        InternalName: info.productName,
        OriginalFilename: path.basename(exePath),
        CompanyName: 'L_MX_',
        LegalCopyright: info.copyright || '',
      });
    }
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • afterPack: icon + version info written to ${path.basename(exePath)}`);
};
