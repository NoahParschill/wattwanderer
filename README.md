# Wattwanderer

Indoor-Radfahren durch echte Landschaften: Die App baut aus einer GPX-Datei eine 3D-Strecke im Cartoon-Look und steuert dazu einen Bluetooth-Rollentrainer. Mitgeliefert wird die GPX-Datei des Alpe-Adria-Radwegs von München nach Grado.

> In Arbeit. Die Trainersteuerung ist bisher nur gegen einen simulierten Trainer getestet, nicht an echter Hardware. In der Oberfläche heißt die App noch „Radwelt“.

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
