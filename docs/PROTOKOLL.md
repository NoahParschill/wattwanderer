# Protokoll

Jeder Arbeitsschritt: was, warum, was entfernt wurde und weshalb, und was geprüft ist. Neueste Einträge oben.

## 2026-12-15 – Übersichtskarte im Menü

**Was:** Beim Auswählen einer Strecke zeigt das Menü eine Karte über dem Höhenprofil (`lib/map.js`, Abruf über `/r/<id>/map.webp` und `map.json`).
- Passend auf die Strecke skaliert.
- Satellitenbild (Sentinel-2 cloudless) mit Relief aus den Höhendaten.
- Strecke mit Start und Ziel (bei Runden „Start und Ziel“), bis zu 12 Orte ohne Überlappung, Maßstab.
- Kleine Lagekarte mit mindestens 1.800 km Breite, die zeigt, wo in Europa die Strecke liegt.
- Der gewählte Startpunkt erscheint auf der Karte und lässt sich per Tippen auf die Karte setzen (nächster Streckenpunkt).

**Warum:** Wunsch: Route im Menü auf passend skalierter Weltkarte. Die Karte wird auf dem Host aus denselben Quellen wie die 3D-Welt gebaut und gespeichert. Der Browser fragt keinen fremden Kartendienst an, auch nicht für private Runden.

**Entfernt:** Hinweistext „Klick ins Profil …“, ersetzt durch „Tippe auf Karte oder Profil …“.

**Geprüft:** Im Browser am PC und in Handybreite. Tippen auf Villach setzt den Start auf km 366,4. Die Karte wird neu gebaut, wenn die Strecke neuer ist. Bauzeit 2–4 s.

## 2026-12-15 – Bergpanorama und schnellere Bildauswertung

**Was (Panorama):**
- Gelände im Mittelgrund feiner: 4.096-m-Kacheln mit 32 statt 64 m Gitter, 16.384-m-Kacheln mit 85 statt 170 m, Höhendaten eine Zoomstufe feiner.
- Felswände: steile Hänge ohne kräftiges Grün werden grauer Fels mit weichen Schichtbändern. Neigung und Höhe werden vorher geglättet, weil die Höhendaten außerhalb Bayerns gestuft sind (sonst eckige Streifenflecken).
- Waldflächen: Baumkronen als Zellmuster im Bodenshader, scharf in jeder Entfernung, ausgeblendet wo es flimmern würde.
- Bäume ab 30 m im Fernmodus: Kronen bis 30 % breiter (geschlossenes Kronendach), Stämme werden dunkles Unterholz, Laub etwas dunkler.
- Stärkerer Dunst mit der Entfernung (Nebelweite 32 statt 62 km), damit Bergketten gestaffelt wirken.
- Verfolgerkamera tiefer (2,7 statt 3,5 m) und flacher: mehr Panorama im Bild.
- Brücken-Clip startet jetzt auf der Brücke (km 432,8). Vorher endete er 60 m davor im Wald.
- Grado: Wasser aus der Landbedeckung direkt neben der Strecke wird Böschung. Wohngebiete: braune, fleckige Vorgärten werden ruhiger Rasen. Gehwege jetzt auch an der Straße, auf der die Strecke selbst verläuft.

**Warum:** Vergleich mit dem echten 360°-Foto an der Brücke bei Dogna. Echt: offener Blick auf einen bewaldeten Berg mit Felswänden. Bei uns: glatte grüne Hügel, Wald als Fläche, Blick durch einzelne Stämme.

**Was (Bildauswertung):**
- Vorprüfung mit Mapillarys eigenen Straßenumrissen, bevor ein Foto geladen und erkannt wird. Vorher wurden zwei Drittel der Fotos erst danach verworfen.
- Bildadresse kommt mit der Sammelabfrage, spart eine Abfrage je Foto.
- Speicher je Foto (Umrisse und Segmentierung) unter `data/cache/photos/seg/`. Er bleibt gültig, wenn die Strecke neu eingelesen wird oder Strecken sich überlappen.
- `tools/scan-parallel.mjs`: mehrere Prozesse in 12-km-Blöcken, Rechenkerne werden aufgeteilt (`SCAN_THREADS`).

**Warum:** Zeitmessung auf einer privaten Runde: 12,5 s je Foto, davon 38 % Netz, 25 % Erkennung, 35 % Schilder, alles nacheinander.

**Entfernt:** Feste Nebelweite 62 km und Kamerahöhe 3,5 m (Gründe oben).

**Geprüft:** 72 Tests bestanden. Testbilder an der Brücke neben dem echten Foto.

**Gemessen:** Test mit 2 Prozessen auf km 100–108 (abgebrochen für die Übergabe an den Laptop, fertige Abschnitte bleiben im Cache): ländlich 15–45 s je 300 m, an der A8 mit bis zu 1.700 Fotos und vielen Wegweisern je 300 m 90–245 s. Bremse ist dort das Lesen der Schilder.

**Schilder schneller (danach):** drei Schilder gleichzeitig (Laden überlappt mit Lesen, die Texterkennung selbst bleibt der Reihe nach, weil Modus und Lesen zusammengehören), große Schilder aus der 2048-Pixel-Fassung statt aus dem Original, ein Foto mit mehreren Schildern wird nur einmal geladen. Gleiche drei Abschnitte an der A8: 249 statt 535 s, gleiche Schilder erkannt. Ein Teil davon kommt vom neuen Speicher je Foto.

**Offen:** Der Gipfel mit den Felswänden liegt im Spielbild knapp oberhalb des Bildrands. Die Bäume am Hang sind noch heller als der echte Wald.

## 2026-12-15 – Gehwege, Tankstellen, glatteres Profil, sechs Clips

**Was:** Gehwege an bebauten Nebenstraßen, Tankstellen aus OpenStreetMap, Strecke über Seen auf Land gemalt, Höhenprofil außerhalb amtlicher Höhen stärker geglättet (Alpe-Adria jetzt 2.435 statt 2.953 hm), feine Bäume nur bis 30 m. Sechs Clips gerendert.

**Warum:** Die 30-m-Höhendaten außerhalb Bayerns erzeugten kurze Schein-Wellen, die am Trainer spürbar wären. Wohnstraßen wirkten ohne Gehwege leer.

**Entfernt:** Nichts.

**Geprüft:** Neuer Test für das Höhenprofil. Anlass: ein Kommentar hatte im ersten Durchlauf eine Codezeile deaktiviert, das fiel erst im Protokoll des Durchlaufs auf. Abnahmeprüfung der vier Alpe-Abschnitte und einer privaten Runde ohne Beanstandung.

**Offen:** Wasser neben dem Damm vor Grado ist noch da (es kommt aus der Landbedeckung, nicht aus der Karte). Fleckiger Boden in Wohnstraßen. Torbogen am Stadttor.

## 2026-12-14 – Fahrten für Strava, Innenstädte mit echten Läden

**Was:**
- `public/js/fit.js`: Fahrt als FIT-Datei mit Strecke, Höhe, Puls, Trittfrequenz, Tempo und Leistung, gekennzeichnet als virtuelle Radfahrt. Knopf in der Zusammenfassung nach der Fahrt, dazu ein Link zur Upload-Seite.
- `lib/city.js`, `public/js/city.js`: Läden und Lokale aus OpenStreetMap mit Schild, Schaufenster, Markise und Cafétischen, dazu parkende Autos.
- Amtliche Höhen für den bayerischen Teil eingerechnet, Fassadenfarben aus Fotos im Schatten aufgehellt, Stadthäuser mit Gesims.

**Warum:** Virtuelle Fahrten mit echten Koordinaten dürfen nicht als Fahrt auf der Straße zählen. Innenstädte wirkten ohne Erdgeschosse leer.

**Entfernt:** Grüne Fensterläden an hohen Stadthäusern, weil sie dort nicht hingehören. Wohnungsfenster an Türmen und Stadttoren aus demselben Grund.

**Geprüft:** FIT-Datei im Test wieder eingelesen (Prüfsumme, Punkte, Leistung, Kennzeichnung). München auf zwei Bildern mit Straßenfotos verglichen.

**Offen:** Upload bei Strava noch nicht mit einer echten Fahrt ausprobiert. Stadttor ohne Bogen und Fenster, einzelne Rasenflecken und Luftbildschatten in der Altstadt.

## 2026-12-14 – Freie Sicht auf den Weg

**Was:** `clearView` in `public/js/world.js` hält Stämme und Kronen aus dem Lichtraum der Strecke: Bäume rücken etwas ab, Kronen werden schmaler. `aim` rechnet zwölf Streckenpunkte voraus in den Blickraum, Laub davor wird gerastert durchsichtig.

**Warum:** Bäume verdeckten den Weg vor dem Fahrer, vor allem in Kurven.

**Entfernt:** Nichts.

**Geprüft:** Zwei Standbilder angesehen (Allee und Waldkurve), der Weg ist auf beiden zu sehen.

**Offen:** Noch nicht in einer längeren Fahrt geprüft. Laub wird nur bis 120 m Entfernung ausgeblendet. Die Allee kommt auf 8,5 Millionen Dreiecke, das ist zu viel für schwache Geräte.

## 2026-12-14 – Saubere Fahrbahn, scharfe Straßen, Autos, Handy

**Was:**
- `lib/detail.js`: räumt jede Zelle auf (Poller, Schilder, Bäume, Zäune und Häuser auf der Strecke), zeichnet Nachbarstraßen als scharfe Flächen mit Markierung und streut Gras, Blumen und Büsche.
- `public/js/traffic.js`: gelegentliche Autos auf Straßen, die laut OpenStreetMap für Pkw frei sind. Sie fahren rechts, halten Abstand und überholen.
- `tools/check-route.mjs`: automatische Abnahmeprüfung einer Strecke.
- Handy: Umsehen per Wischen, große Knöpfe, kleinere Anzeige, sparsame Grafik.
- `tools/heights.mjs` und Download der amtlichen 1-m-Höhen für Bayern.
- Feine Bäume nur noch im Nahbereich, sonst vereinfachte.

**Warum:** Nachbarstraßen waren unscharf, Dinge standen auf der Fahrbahn, und in München schwebten Dächer. Ursache der Dächer: 43 % der geprüften Wandflächen waren falsch herum orientiert und wurden nicht gezeichnet. Das Gelände lag in München stellenweise rund 12 m zu hoch, weil die freien Höhendaten dort Gebäude enthalten.

**Entfernt:**
- Aufgemalte Straßenränder in den nahen Kacheln, weil die neuen Straßenflächen sie ersetzen.
- OSM-Umrisse, wo Gebäudeteile oder amtliche Modelle dasselbe Haus zeigen, weil sonst zwei Häuser ineinander stehen.
- Der Titel „Radwelt“ in der Oberfläche, weil die App jetzt Wattwanderer heißt.

**Geprüft:** 64 Tests bestanden. Abnahmeprüfung einer privaten Testrunde mit 8.633 Häusern ohne Beanstandung. Testbilder aus München und von der Brücke bei Dogna angesehen. Dreiecke an der Brücke nach der Baum-Änderung: 5,6 Millionen.

**Offen:** Alpe-Adria noch nicht vollständig geprüft. Autos und Handy-Bedienung noch nicht im laufenden Spiel getestet. Uferlinien sind zackig, Flüsse können über Land gemalt sein. Schilder, die auf der Fahrbahn lagen, stehen jetzt am Rand und damit etwas neben der kartierten Stelle.

## 2026-12-14 – Bäume, Licht und Anzeige überarbeitet

**Was:** Baumkronen bestehen jetzt aus vielen kleinen Laubballen statt weniger großer Klumpen, unten dunkler, oben heller. Stämme sind schlanker, haben Äste und eine feste Rindenfarbe. Laub zwischen Kamera und Fahrer wird ausgeblendet. Licht heller, Schatten weicher. Boden in Kameranähe bekommt eine feine Körnung, Straßen werden in der nächsten Kachelstufe doppelt so fein gezeichnet. Das Höhenprofil sitzt zwischen den beiden Anzeigeblöcken.

**Warum:** Testbilder zeigten grobe Kronen, die die Sicht versperrten, olivgrüne Stämme (die Laubfarbe färbte sie mit), unscharfen Boden und ein Profilfeld, das die Trittfrequenz verdeckte.

**Entfernt:** die alten Kronen aus fünf großen Kugeln und die feste Profilbreite, beides aus den genannten Gründen.

**Geprüft:** Drei Testbilder im echten Spiel. Sicht auf die Strecke frei, Rinde richtig gefärbt, Anzeigen überlappen nicht mehr. Das gerasterte Ausblenden von nahem Laub sah unruhig aus, deshalb wurde der Übergang danach verkürzt; diese letzte Änderung ist noch nicht im Bild geprüft. Nachteil: rund doppelt so viele Dreiecke wie vorher (bis 4,7 Millionen), das muss wieder runter.

**Offen:** Boden und Nachbarstraßen nah an der Kamera, harte Belagwechsel, kantige Hecken.

## 2026-12-14 – Öffentliches Repo vorbereitet

**Was:** `.gitignore` als Positivliste, README, dieses Protokoll.

**Warum:** Der Code soll öffentlich sein, private Daten nicht. Bei einer Positivliste rutscht eine neue Datei nicht versehentlich mit hinein.

**Nicht im Repo:** private Heimrunden samt Bauskript, Zugangsdaten, heruntergeladene Karten und fertig gebaute Strecken (mehrere Gigabyte, wieder erzeugbar).

**Entfernt:** einmalige Hilfs- und Umbauskripte (`tools/_*`), weil ihre Änderungen längst im Code stecken. Ortsbezogene Testkoordinaten wurden durch neutrale ersetzt.

**Geprüft:** Alle Dateien auf Zugangsdaten, Adresse und E-Mail durchsucht. Den betroffenen Geodaten-Test angepasst, er besteht.

## 2026-12-14 – Alpe-Adria: Kartendaten für alle drei Länder

**Was:** `tools/extract-alpe.mjs` liest Straßen, Gebäude, Brücken, Tunnel und Schilder entlang der Strecke aus den Auszügen für Oberbayern, Österreich und Nordost-Italien.

**Warum:** Bisher war nur der bayerische Abschnitt ausgelesen, noch mit einer alten Regel, die Ortsschilder schätzte. Schilder sollen nur dort stehen, wo sie kartiert oder auf Fotos gemessen sind.

**Geprüft:** Der Lauf ist noch nicht abgeschlossen.

## Grundentscheidungen bis hierher

- **Geofabrik-Auszüge statt Overpass:** Der öffentliche Overpass-Dienst hat die Anfragen gesperrt. Die Auszüge funktionieren außerdem offline.
- **Keine Google-Street-View-Bilder:** Die Nutzungsbedingungen verbieten es, daraus 3D-Modelle abzuleiten.
- **Panoramax nicht für die Heimrunden:** Die 360°-Bilder dort liegen fast nur auf der Autobahn.
- **Italienischer Landesdienst statt Regionaldienst für Luftbilder:** Der Regionaldienst lieferte nur die Blattübersicht.
