# MC VTuber

VTuber-App für Windows: dein Minecraft-Skin oder ein VRM-Modell, gesteuert über deine Webcam (Kopf, Augen, Mund, Arme, Hände, Finger) und dein Mikrofon. Mit OBS-Overlay und Desktop-Overlay.
Basiert auf [minecraft-vtuber](https://github.com/niam-n/minecraft-vtuber) von niam-n.

**Website:** https://lmxlama.github.io/mc-vtuber/ (Ordner `docs/`, über GitHub Pages)

## Installieren
Neueste `MC-VTuber-Setup.exe` unter **Releases** oder auf der Website herunterladen und ausführen (keine Admin-Rechte nötig). Danach aktualisiert sich die App selbst (Einstellungen → Updates).

## Benutzen
- **Avatare:** Mehrere Avatare, jeder mit eigenen Einstellungen. „Neuer Avatar“: Minecraft-Skin, eigene .vrm-Datei oder aus der Galerie.
- **Entdecken:** kostenlose CC0-Avatare von [Open Source Avatars](https://www.opensourceavatars.com).
- **Studio:** Webcam starten, geradeaus schauen, Kalibrieren (C). H blendet die Oberfläche aus, Strg+K sucht Einstellungen.
- **OBS:** Browserquelle mit `http://localhost:8417/overlay`.
- **Desktop-Overlay:** transparentes Fenster mit dem Modell, immer im Vordergrund. Strg+Umschalt+L fixiert es.

Beim ersten Start lädt die App die Tracking-Modelle von Google (ca. 30 MB) und speichert sie.

## Neue Version veröffentlichen
1. Version in `package.json` erhöhen und in `CHANGELOG.md` einen Abschnitt `## x.y.z` schreiben.
2. Auf `main` pushen.
3. GitHub Actions baut den Installer und legt das Release `vx.y.z` an. Die App findet es automatisch (Einstellungen → Updates).

## Selbst bauen
Node.js 20.19+: `npm install`, dann `npm start` (Entwicklung) oder `npm run dist` (Installer in `dist/`, unter Linux/macOS mit NSIS aus dem electron-builder-Cache oder `apt install nsis`).

## Lizenzen der Beispielmodelle
- Seed-san model by VirtualCast, Inc. – VRM Public License 1.0
- VRM1_Constraint_Twist_Sample (c) 2022 pixiv Inc. – VRM Public License 1.0
