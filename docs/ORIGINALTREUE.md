# Wie die 3D-Strecken dem Original näherkommen

**Entwicklungsplan vom 15. Dezember 2026** · [Projektübersicht](../README.md) · [Entwicklungsprotokoll](PROTOKOLL.md)

Wer eine Strecke kennt, soll sie aus der Fahrradperspektive wiedererkennen, auch wenn der Ortsname ausgeblendet ist. Dafür zählen zuerst der Verlauf des Wegs, der Abstand zur Straße, die Baumreihen und die Gebäudesilhouetten. Fassadendetails und Licht folgen, sobald diese Orientierungspunkte stimmen.

**Erster Schritt:** Einen Abschnitt mit parallel verlaufendem Radweg und Straße aus zwei Blickrichtungen prüfen. Dort lassen sich drei häufige Fehler gut unterscheiden. Die Kamera kann auf der Nachbarstraße stehen, die Markierung kann vom falschen Straßenstück stammen oder eine Baumreihe kann beim Freihalten des Wegs verschwunden sein.

## Was heute schon funktioniert

| Bereich | Vorhandene Grundlage | Bekannte Grenze |
|---|---|---|
| Gelände und Bewuchs | [Amtliche Daten](../lib/official.js) liefern regional DGM1 sowie Baumhöhen, Kronenradien und Hecken aus nDOM50. [Der Kartengenerator](../lib/bake.js) ergänzt Luftbilder und Landbedeckung. | Die Mitte einer gemessenen Krone kann neben dem Stamm liegen. Unter dichtem Laub bleibt der Boden schwer zu beurteilen. |
| Wege und Straßen | [OSM-Auswertung](../lib/osm.js), [Straßengeometrie](../lib/detail.js) und [Gehwege](../lib/city.js) liefern Verlauf, Breite, Belag und Straßenklasse. | Breiten, Gehwege und Markierungen sind teilweise aus Regeln abgeleitet. Benachbarte Wege können verwechselt werden. |
| Gebäude | Wo verfügbar, geben LoD2-Daten Baukörper und Dachform vor. Der Generator nutzt Luftbilder für Dächer und ordnet gemessene Fassadenfarben Gebäuden zu. | [Fenster und Türen](../public/js/world.js) sind überwiegend prozedural. Eine geschätzte Farbe kann eine ganze Häuserreihe zu einheitlich wirken lassen. |
| Straßenfotos | [Fotoauswertung](../lib/photos.js) und [Scan-Skript](../tools/scan-photos.js) unterstützen Mapillary-Erkennungen, optional SegFormer, Triangulation und Schilderkennung. | Abdeckung, Aufnahmedatum, Kameraposition und Blickrichtung variieren. Ohne lokale Modelldatei stehen weniger Auswertungsmöglichkeiten zur Verfügung. |

Die folgenden Arbeitsschritte und Abnahmekriterien sind Vorschläge. Der aktuelle Code ist oben verlinkt.

## Original und Simulation vergleichen

Für den ersten Durchlauf vier feste Referenzstellen wählen. Die Auswahl zusammen mit dem Datenstand lokal speichern, damit spätere Durchläufe dieselben Stellen verwenden.

| Szene | Worauf beim Vergleich achten? |
|---|---|
| Radweg neben einer Hauptstraße | Reihenfolge von Fahrbahn, Grünstreifen, Radweg und Bäumen. Breite und Markierungen getrennt prüfen. |
| Wohnstraße | Abstand der Häuser zur Straße, Dachfirste, Einfahrten, Heckenlücken und Gehweganschlüsse. |
| Waldrand oder Allee | Zahl und Seite der Stammgruppen, geschlossene Kronen, Lichtungen und freie Sicht durch die Kurve. |
| Bergstrecke | Horizont, Staffelung der Bergrücken, Böschungen, Brücken und Tunnelportale. |

1. **Referenz prüfen.** Foto-ID, Quelle, Datum, Position, Blickrichtung und Kameratyp festhalten. Ein älteres Foto kann einen früheren Bauzustand zeigen. Bei einer Aufnahme aus einem Auto den seitlichen Abstand zum Radweg bestimmen.
2. **Kamera ausrichten.** In der Simulation die Ich-Perspektive wählen und das HUD ausblenden. Bei Panoramen denselben Bildausschnitt wählen. Kamerahöhe, Blickwinkel und Horizont anhand sichtbarer Fixpunkte abgleichen. Bei unbekanntem Sichtfeld die Unsicherheit vermerken.
3. **Ursache eingrenzen.** Ein Objekt vom Original über die Quelldaten, die gebaute Kachel und die geladene Szene bis zum sichtbaren Bild verfolgen. Auch Ausblendung, Detailstufe und Cache prüfen. Liegt der gesamte Bildausschnitt versetzt, zuerst die Kameraposition prüfen.
4. **Änderung kontrollieren.** Vorher und nachher mit gleicher Kamera, Auflösung und Qualität aufnehmen. Zusätzlich in Bewegung und aus der Gegenrichtung prüfen, ob Objekte springen, flimmern oder doppelt erscheinen.

**Geplantes Vergleichswerkzeug:** Eine lokale Ansicht zeigt Referenzfoto und Simulation nebeneinander und speichert die Kameraparameter. Pro Abweichung werden Objektklasse, Quelle, geschätzte oder gemessene Position, Fehlerursache und Prüfergebnis festgehalten. Für eine Positionsabweichung in Metern braucht es einen räumlichen Bezugspunkt. Andernfalls nur die sichtbare Abweichung beschreiben.

Private Strecken, Koordinaten, Originalfotos, Vergleichsbilder und Zugangsdaten bleiben lokal. Für öffentliche Tests synthetische Geometrien verwenden.

## Reihenfolge der Verbesserungen

### 1. Baumreihen, Hecken und Unterholz

- Wo ein normalisiertes Oberflächenmodell vorliegt, dessen Höhen direkt verwenden. Bei getrennten Oberflächen- und Geländemodellen zuerst Koordinaten, Höhenbezug und Raster angleichen, dann die Geländehöhe von der Oberflächenhöhe abziehen.
- Kronen an Kachelgrenzen zusammenführen. Bei Konflikten mit dem Weg die Stammposition und den Platz unter der Krone getrennt prüfen. Geschätzte Stammverschiebungen dokumentieren.
- Lücken in Hecken mit Luftbildern und Straßenfotos abgleichen. Einfahrten, Tore und Sichtachsen offen halten. Unterholz nur auf plausiblen Vegetationsflächen ergänzen.

**Abnahme:** Auf dem Referenzabschnitt bleiben bestätigte Baumreihen und Heckenlücken erhalten. Kein Stamm steht auf dem befahrbaren Weg. Beim Wechsel der Detailstufe verschwindet keine ganze Baumreihe.

### 2. Straßen, Gehwege und Grundstücksgrenzen

- Parallele Wege anhand von Richtung, Abstand, Verlauf und Anschluss an die nächsten Kreuzungen zuordnen. Bei isolierten Sprüngen von Radweg zu Hauptstraße die Zuordnung vor der Glättung prüfen.
- Fahrbahnränder aus klar erkennbaren Luftbildabschnitten messen. Bei Schatten oder Verdeckung auf die kartierte Breite oder einen gekennzeichneten Schätzwert zurückgreifen.
- Bordsteine, abgesenkte Einfahrten, Bankette und Belagwechsel entlang der erkannten Grenzen ausrichten. Materialdetails wie Asphaltflicken erst nach der Geometrie ergänzen.

**Abnahme:** Radweg und Straße behalten ihre eigenen Markierungen. An Kreuzungen, Zellgrenzen und am Rundenschluss entstehen keine Lücken oder quer über den Weg laufenden Bordsteine.

### 3. Individuelle Gebäude

- Gebäudekontur und Dachform aus LoD2 erhalten. Dachfarben an mehreren Stellen innerhalb der Dachfläche abtasten und Schatten, Bäume sowie Dachfenster aussortieren.
- Fassadenmessungen der tatsächlich sichtbaren Wand zuordnen. Bei Reihenhäusern prüfen, ob die Blickrichtung und die erste getroffene Wand zur Messung passen.
- Fensterachsen, Garagen, Balkone und Hauseingänge nur bei ausreichender Bildabdeckung übernehmen. Für unbekannte Fassaden dezente, pro Gebäude reproduzierbare Varianten verwenden.

**Abnahme:** Markante Häuser stimmen in Lage, Dachform und sichtbarer Hauptfarbe mit den jeweils belastbaren Quellen überein. Fenster enden unter der Traufe. Nachbarhäuser übernehmen keine fremden Messwerte.

### 4. Straßenfotos gezielter auswerten

Zuerst die vorhandene Segmentierung und Triangulation an den Referenzstellen auswerten. Danach zwei mögliche Erweiterungen getrennt testen.

| Kandidat | Aufgabe | Bedingung für die Übernahme |
|---|---|---|
| Depth Anything | Relative Tiefen für Verdeckungen und die Reihenfolge von Objekten schätzen | Entfernungen erst mit bekannten Maßen oder mehreren geeigneten Ansichten in Meter umrechnen. |
| YOLO mit passenden Objektklassen | Laternen, Leitpfosten und weitere Straßenobjekte erkennen | An manuell geprüften Bildern Treffer, Fehlalarme und Doppelungen mit dem bisherigen Verfahren vergleichen. |

Für jedes erkannte Objekt Quelle, Aufnahmedatum, Blickrichtung und Unsicherheit speichern. Widersprüche zur Vermessung zur Prüfung markieren. Die Bildauswertung läuft beim Streckenbau. Eine Fahrt muss auch ohne installierte Modelle funktionieren.

### 5. Licht und Atmosphäre

Zuerst Kontaktverschattung unter Bäumen, Fahrzeugen und Gebäuden sowie weichere Schatten im Nahbereich testen. Danach Dunst anhand der Bergsilhouetten abstimmen. Sonnenstand nach Ort und Uhrzeit sowie jahreszeitliche Vegetation bleiben optional. Für Vergleichsbilder Licht und Jahreszeit fest einstellen.

## Detailstufen und Performance

Die folgenden Entfernungen sind Startwerte für Versuche. Große Landmarken und markante Baumreihen brauchen eine andere Sichtweite als Grashalme. Die Umschaltung sollte zusätzlich die sichtbare Größe und beim Gelände den Höhenfehler berücksichtigen.

| Abstand | Vorgeschlagene Darstellung |
|---|---|
| 0–40 m | Detaillierte Stämme, Unterholz, Bordsteine, Fassaden und Schatten |
| 40–150 m | Vereinfachte Kronen und Gebäude, kleinere Details im Material |
| 150–500 m | Instanzgruppen mit reduzierter Geometrie, klare Silhouetten |
| 500–2.000 m | Vereinfachte Baukörper und Baumgruppen, bei Bedarf vorberechnete Ansichten |
| Ab 2 km | Gelände, Luftbilder und weithin sichtbare Landmarken |

**Entwicklungsziel:** 60 FPS bei mittlerer Qualität und 1280 × 720 auf der Radeon RX 460. Dafür stehen rund 16,7 ms pro Bild zur Verfügung. Zusätzlich zum FPS-Median das 95. Perzentil der Bildzeit, Dreiecke und Zeichenaufrufe dokumentieren.

1. Mit `node --test` die automatisierten Tests ausführen. Für jeden reproduzierten Logikfehler einen kleinen Testfall ergänzen.
2. Den [3D-Benchmark](../README.md#3d-benchmark) mit identischem Streckenstand vor und nach der Änderung ausführen. Er misst am Start und bei Kilometer 10. Eine ausreichend lange Strecke wählen.
3. Der Git-Vergleich im [Benchmark-Skript](../tools/bench-3d.mjs) tauscht nur `world.js` und `worker.js` aus. Bei Änderungen am Generator, an der Kamera oder an weiteren Modulen beide vollständigen Projektstände mit denselben Quelldaten und getrennten Kachelbeständen messen.
4. Eine längere Fahrt mit laufendem Nachladen ergänzen. Ruckler an Zellgrenzen, Speicherentwicklung, fehlende Objekte und sichtbare Detailwechsel getrennt vom Test der geladenen Szene protokollieren.

Eine Änderung ist bereit zur Übernahme, wenn die betreffende Referenzstelle erkennbar besser passt, die Kontrollstellen keine neuen Fehler zeigen und die Messwerte den zusätzlichen Aufwand nachvollziehbar machen.
