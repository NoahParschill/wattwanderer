# Wattwanderer

Indoor-Radfahren durch echte Landschaften: Die App baut aus einer GPX-Datei eine 3D-Strecke im Cartoon-Look und steuert dazu einen Bluetooth-Rollentrainer. Mitgeliefert wird die GPX-Datei des Alpe-Adria-Radwegs von München nach Grado.

> In Arbeit. Die Trainersteuerung ist bisher nur gegen einen simulierten Trainer getestet, nicht an echter Hardware.

## Was sie macht

- Gelände, Häuser, Straßen und Wald aus freien Geodaten, Ortsschilder an ihren kartierten oder aus Fotos gemessenen Positionen
- Widerstand nach Steigung über Bluetooth (FTMS), dazu Puls, Watt und Trittfrequenz im Overlay
- Zwei Ansichten: schwebend von hinten und Ich-Perspektive, Umsehen mit Controller oder Pfeiltasten
- Eigene Strecken per GPX-Import
- Gemeinsam fahren über WebSocket

## Starten

Voraussetzung: aktuelles Node.js (entwickelt mit Version 26) und Edge oder Chrome, weil nur diese Web Bluetooth können.

```
npm install
npm start
```

Danach http://localhost:8080 öffnen. Fertig gebaute Strecken und Kartendaten liegen wegen ihrer Größe nicht im Repo; Strecken entstehen über den GPX-Import.

Für die Auswertung von Straßenfotos braucht es einen eigenen Mapillary-Token in einer Datei `.env`:

```
MAPILLARY_TOKEN=...
```

## Tasten

| Taste | Funktion |
|---|---|
| C | Ansicht wechseln |
| Pfeiltasten | umsehen |
| A / D | Spur wechseln |
| B | bremsen |
| W | winken |
| Leertaste | Pause |

## Datenquellen

© OpenStreetMap-Mitwirkende (ODbL, über Geofabrik), ESA WorldCover, Sentinel-2 cloudless von EOX, AWS Terrain Tiles, Geobasis NRW, Bayerische Vermessungsverwaltung, basemap.at, Geoportale Nazionale (Italien), Mapillary, Panoramax. Für die Daten gelten die Lizenzen der jeweiligen Anbieter.

## Originaltreue der 3D-Strecken

Der [Entwicklungsplan für die 3D-Strecken](docs/ORIGINALTREUE.md) beschreibt, welche Details aus Messdaten stammen, wie wir Lücken schließen wollen und wie sich die Darstellung mit Straßenfotos vergleichen lässt.

## 3D-Benchmark

Benötigt Edge und eine lokal gebaute Strecke mit Kacheln und Gebäuden (Name in der Umgebungsvariable `BENCH_ROUTE`, sonst `alpe-adria`). Port 18187 muss frei sein. Die Skripte starten und beenden den Testserver selbst.

```
node tools/bench-3d.mjs vorher bbb3fbd
node tools/bench-3d.mjs nachher
```

Das zweite Argument lädt world.js und worker.js aus dem genannten Git-Stand. Alle anderen Dateien bleiben aktuell. Das Skript misst nach der Ladephase je dreimal 120 Bilder mit fester Kamerafahrt über 48 m, mittlerer Qualität und 1280 × 720 Pixeln. Es deaktiviert die Bildbegrenzung und liest pro Bild ein Pixel zurück, um auf die GPU zu warten. Die Ausgabe umfasst FPS, 95. Perzentil der Bildzeit in ms, Dreiecke und Zeichenaufrufe. Die Vergleichsbilder liegen als watt-<Name>-<Meter>.png im temporären Verzeichnis.

Messung vom 14.12.2026 auf einer Radeon RX 460 mit Edge und Direct3D 11. Die Werte zeigen den Median der drei Durchläufe. Die Einzelwerte schwankten besonders bei Kilometer 10. Das Laden während einer längeren Fahrt ist nicht Teil dieses Tests.

| Abschnitt | FPS vorher | FPS nachher | Dreiecke je Bild vorher | nachher |
|---|---:|---:|---:|---:|
| Testrunde, Start | 35,2 | 73,7 | 8.747.503 | 1.181.664 |
| Kilometer 10 | 94,2 | 113,5 | 1.715.765 | 464.999 |
