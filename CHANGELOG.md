# Änderungen

## 1.2.1
- **Flüssiger:** Das Tracking (Gesicht, Körper, Hände) läuft jetzt in einem eigenen Hintergrund-Thread. Die App hängt nicht mehr, und es gehen weniger Webcam-Bilder verloren.
- **Blinzeln:** Wieder zuverlässiger. Die Korrektur für „nach unten schauen“ hat echtes Blinzeln abgeschwächt, das ist behoben.
- **Mikrofon:** Die Mikrofon- und Kameraliste wird jetzt immer gefüllt (vorher war sie nach dem Öffnen eines Avatars leer). Beim Wechsel der Mund-Quelle auf Mikrofon startet das Mikro automatisch.
- **Updates:** „Neu starten & installieren“ hat die App geschlossen, aber nicht aktualisiert, weil sich der Installer selbst mit beendet hat. Behoben.

## 1.2.0
- **Sprache:** Beim ersten Start Deutsch oder Englisch wählen, später unter Einstellungen änderbar. Auch Installer und Tray-Menü sind zweisprachig.
- **Einführung:** Eine kurze Tour beim ersten Start zeigt, wie alles funktioniert (jederzeit unter Einstellungen erneut ansehen).
- **Minecraft-Avatare:** Neuer Ablauf mit eigenem Feld für den Minecraft-Namen. Behoben: Minecraft-Avatare ließen sich nicht anlegen. Skins werden jetzt direkt über die Mojang-API geladen.
- **Website:** Download-Seite mit Anleitung auf Deutsch und Englisch.

## 1.1.0
- **Avatar-Übersicht:** Mehrere Avatare mit jeweils eigenen Einstellungen, Vorschaubildern und einer Übergangsanimation ins Studio.
- **VRM-Modelle:** Eigene .vrm-Dateien laden (VRoid Studio, VRoid Hub, Booth …), dazu zwei Beispielmodelle. Kopf, Körper, Arme, Hände, Finger, Augen, Mundformen und Gefühle werden übertragen.
- **Entdecken:** Über 1000 kostenlose CC0-Avatare von Open Source Avatars direkt herunterladen.
- **Genaueres Tracking:** Adaptive Glättung (ruhig bei Stillstand, schnell bei Bewegung), Hand- und Fingertracking, Heavy-Körpermodell, bessere Blinzel- und Munderkennung, Kalibrierung merkt sich deine entspannten Augen.
- **Einstellungen:** Automatische Updates, Startverhalten, Mit Windows starten.
