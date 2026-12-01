# Companion Panel (Satellite)

1. `npm install`
2. `config.json` anpassen (Adresse der Companion-Satellite-API, Port 16622)
3. `npm start`, dann http://<rechner-ip>:3000 öffnen

Ablage: `server.js` und `config.json` im Projektordner, `index.html` in `public/`.

Das Panel meldet sich bei Companion als eigenes Surface an. Tastenanzahl und Spaltenzahl richten sich nach `buttons`, `faders` und `surfaceColumns`.
Es erscheint im Tab "Surfaces".

## Kiosk und Webapp
- `http://<rechner-ip>:3000/?kiosk=1` blendet Cursor und Vollbild-Knopf aus, sperrt das Kontextmenü, hält den Bildschirm an und schaltet beim ersten Tippen auf Vollbild.
- Als Webapp installieren: iPhone/iPad Safari "Teilen > Zum Home-Bildschirm", Android Chrome "Zum Startbildschirm hinzufügen". Die installierte App startet immer im Kiosk-Modus (Vollbild ohne Browserleiste).
- Installieren mit Offline-Shell (Service Worker) und Bildschirm-Wachhalten gehen nur über HTTPS oder `localhost`. Über `http://<ip>` funktionieren Vollbild und "Zum Home-Bildschirm" trotzdem, der Bildschirm kann aber ausgehen.
- Reiner Kiosk-Rechner: `chromium --kiosk http://localhost:3000/?kiosk=1`.

## Konfiguration: `columns`, `surfaceColumns`, `buttons`, `faders`

- `columns` bestimmt nur die Spaltenzahl des automatisch erzeugten Standardlayouts, falls noch keine `layout.json` existiert.
- `surfaceColumns` bestimmt die Spaltenzahl des Companion-Satellite-Surfaces und damit die Zuordnung von Companion-Zeile/Spalte zu einem Tastenindex. Nachträglich `columns` zu ändern verschiebt diese Zuordnung nicht. `surfaceColumns` sollte der Spaltenzahl des Companion-Layouts entsprechen.
- `buttons` und `faders` legen die Gesamtzahl der vom Surface angemeldeten Tasten fest: `buttons + faders`. Das Standardlayout verwendet die ersten `buttons` Tasten als Buttons und die folgenden `faders` als Fader. Ein gespeichertes `layout.json` bestimmt unabhängig davon, welche Widgets angezeigt werden und welcher Taste jedes Widget zugeordnet ist.

## Overlay-Builder
Oben links auf ✎ tippen (nicht im Kiosk-Modus, also in einem normalen Browser ohne `?kiosk=1`). Dann:
- Oben wählst du, was du bearbeitest (Hauptlayout oder ein Popup). "＋ Hinzufügen" öffnet ein Menü mit Button, Fader, Popup-Button, Textfeld und Rahmen. "⚙ Raster" enthält Spalten und Zeilen, bei Popups auch Titel, "nach Tastendruck schließen" und Löschen.
- Element antippen = auswählen, ziehen = verschieben (rastet am Raster ein, keine Überlappung), Ränder ziehen = Größe ändern. Auf einer leeren Stelle ziehen zeichnet einen Rahmen mit Überschrift.
- Unten im festen Bereich stehen die Eigenschaften des gewählten Elements (Typ, Companion-Taste, bei Fadern der Button "Fader-Einstellungen …" (Antippen eines Fadern wählt ihn nur aus), bei Popup-Buttons Ziel, Name und Farbe). Das Raster bleibt dabei an derselben Stelle.
- Tastatur: Pfeiltasten verschieben das gewählte Element, Entf löscht es, Esc hebt die Auswahl auf.
- "Abbrechen" fragt nach, wenn es ungespeicherte Änderungen gibt.
- "Speichern" schreibt `layout.json` neben `server.js`. Alle verbundenen Browser, auch ein Kiosk-Panel, übernehmen das Layout sofort.
  Ohne `layout.json` gilt das Standardlayout aus `config.json`. Datei löschen = zurücksetzen.

Jedes Widget ist an eine der `buttons` + `faders` Satellite-Tasten gebunden. Ein Button zeigt Bild, Text und Farbe dieser Taste;
ein Fader sendet und empfängt seine Werte über Satellite-Variablen, sofern Companion Satellite-API 1.7.0 oder neuer unterstützt.
Bitmaps schickt der Server nur für Tasten, die als Button angezeigt werden.

## Popups

Ein Popup ist ein kleines eigenes Raster, das über dem Panel aufgeht. Es wird nur im Browser geöffnet, Companion bekommt davon nichts, und alle Tasten und Fader darin laufen live weiter.

- Im Builder legt "+ Popup-Button" einen Button und ein neues Popup an. Oben bei "Bearbeiten" wechselst du zwischen Hauptlayout und Popups. Ein Popup baust du wie das Hauptlayout (Buttons, Fader, weitere Popup-Buttons, Spalten und Zeilen), dazu Titel und "nach Tastendruck schließen".
- Der Button-Picker zeigt die aktuell aktive Companion-Seite. Ein Popup-Button zeigt seinen Namen (mit Farbe) oder, wenn du eine Taste auswählst, deren Bild und Text aus Companion. Diese Taste wird nicht gedrückt, der Button öffnet nur das Popup.
- Schließen mit ✕, Tipp neben das Popup oder Esc. Mit "nach Tastendruck schließen" geht es nach jedem Tastendruck von selbst zu (Fader schließen nicht). Popups lassen sich bis zu 4 Ebenen tief stapeln.
- Löschst du ein Popup, verschwinden auch die Popup-Buttons, die darauf zeigen.

### Mehr Tasten für die Popups

Alle Popup-Tasten kommen vom selben Companion-Surface und liegen auf derselben Seite. Dafür brauchst du mehr Tasten: Gesamtzahl = `buttons` + `faders` in config.json. `surfaceColumns` muss dem Companion-Seitenraster entsprechen, damit bisherige Tasten an ihrer Position bleiben und zusätzliche darunter liegen. Beispiel für 32 Tasten: `"buttons": 28, "faders": 4`. Prüf, ob das Seitenraster der Companion-Seite groß genug ist. Bei vielen Tasten mit `bitmapSize` 256 wird viel übertragen, 128 oder 72 sind leichter.

## Tasten
Bild, Beschriftung und Farbe der Tasten kommen aus Companion
(`bitmapSize` in config.json, Standard 72).

## Fader
`faders` reserviert zusätzliche Tasten für das Satellite-Surface und erzeugt im Standardlayout Fader-Widgets auf diesen Tasten. In einem gespeicherten Layout kannst du Fader-Widgets unabhängig davon an eine beliebige verfügbare Taste binden.

- Fader-Einstellungen wie Name, Minimum, Maximum und Schrittweite bearbeitest du im Edit-Modus über das Fader-Widget.
- Ab Satellite-API 1.7.0 meldet das Panel für jeden Fader eine Input-Variable (`fader_1`, `fader_2` usw.) an Companion an und sendet beim Ziehen den absoluten Wert mit maximal 25 Updates pro Sekunde. Nutze die Surface-Input-Variable in Companion als benutzerdefinierte Variable und löse bei Änderungen die passende Mischpult-Aktion zum Setzen des absoluten Pegels aus. Das Modul muss Variablen oder Ausdrücke im Wertfeld unterstützen.
- Zusätzlich wird eine Output-Variable (`fader_1_value` usw.) registriert. Ist dafür in Companion ein Ausdruck konfiguriert, bewegt dessen Rückmeldung den Fader direkt; der Button-Text ist dann nicht erforderlich. Ohne Rückmeldung kann der Button-Text weiterhin den aktuellen Wert liefern: z. B. `$(mischpult:fader_ch_01)`. Bei mehrzeiligem Text zählt die letzte Zeile mit einer Zahl; `-inf`/`-oo` steht für das Minimum.
- Bei älteren Satellite-APIs bleiben die bisherigen relativen Encoder-Rasten verfügbar. Aktiviere dafür am Encoder-Button in Companion die Rotary-Aktionen und belege Rotate-left / Rotate-right.
- Die Variablen-IDs (`fader_1` usw.) bleiben beim Speichern stabil, damit Companion-Zuordnungen nicht kaputtgehen. Der Zähler `nextFaderId` in `layout.json` sorgt dafür, dass die ID eines gelöschten Faders nicht neu vergeben wird. Das Panel meldet das Surface nur dann neu an, wenn sich die Fader-Variablen ändern (neuer oder gelöschter Fader, neuer Name).
- Der Server merkt sich die letzten Rückmeldewerte, ein neu geladener Browser zeigt die Fader also sofort richtig an.
- Fader-Icon oder Beschriftung antippen = die zugeordnete Companion-Taste drücken.

## System an/aus (Sperre)

Das Panel kann ein System (Mischpult, Licht, ...) ein- und ausschalten und bleibt gesperrt, bis es an ist. Dafür gibt es in Companion je eine Taste, die die nötigen Aktionen ausführt, das Panel drückt sie nur.

- Im Builder unter "⏻ System": "An/Aus-Sperre aktiv", Name, Einschalten-Taste, Ausschalten-Taste (Auswahl wie bei Buttons), "Ausschalten bestätigen". Gespeichert wird das in `layout.json` (`power`). Solange die Sperre aus ist, ändert sich nichts.
- Ist das System aus, deckt ein Sperrbildschirm das ganze Panel ab: großer Knopf "Einschalten", beim Hochfahren und Herunterfahren ein Wartezustand. Im Editor (✎) ist die Sperre aus, damit man das Layout bearbeiten kann.
- Ist das System an, steht über dem Layout eine kleine Leiste "<Name> an – Ausschalten" (mit Rückfrage, wenn eingestellt).
- Der Server setzt die Sperre auch selbst durch: Solange das System nicht an ist, werden Tastendrücke, Fader und Rasten aus dem Browser verworfen (Loslassen bleibt erlaubt). Das gilt für alle verbundenen Browser.

### Woher kommt der Zustand?

1. **Rückmeldung aus Companion (empfohlen).** Bei aktivierter Sperre meldet das Panel eine Output-Variable `system_state` ("<Name> – Zustand") an. Setzt du in Companion dafür einen Ausdruck, z. B. `$(custom:system)`, gilt dessen Wert: `an`, `aus`, `startet`, `stoppt` (auch `on`, `off`, `1`, `0`). Lass die Einschalten- und Ausschalten-Taste die benutzerdefinierte Variable setzen, z. B. erst `startet`, dann die Aktionen mit Pausen, am Ende `an`. Das Panel zeigt dann genau den Ablauf, und auch eine Companion-Taste an anderer Stelle hält das Panel synchron. Das braucht Satellite-API 1.7.0 oder neuer.
2. **Ohne Rückmeldung** merkt sich das Panel, was es selbst geschaltet hat. "Hochfahren (s)" und "Herunterfahren (s)" im Builder bestimmen, wie lange der Wartezustand angezeigt wird (0 = sofort fertig).

Der letzte Zustand (an/aus) liegt in `power-state.json` neben `server.js`, damit ein Neustart des Servers mitten im Betrieb nicht sperrt. Ohne Datei startet das Panel gesperrt. Stimmt der Zustand nicht (z. B. System läuft schon), hilft auf dem Sperrbildschirm "Ist bereits an".

## Ansicht als Raum-Panel

- **Kopfzeile** oben: Raumname, bei Bedarf Verbindungshinweis, die System-Leiste (an, Ausschalten) und Uhr mit Datum. Einstellbar im Builder unter "⚙ Raster" (Hauptlayout): Kopfzeile anzeigen, Raumname, Uhr anzeigen. Ohne Kopfzeile bleiben Verbindungsfehler und "Ausschalten" trotzdem sichtbar. Im Editor ist die Kopfzeile ausgeblendet.
- **Bildschirm füllen**: Die Zellen dürfen breiter als hoch bis zum 1,6-fachen und höher als breit bis zum 1,25-fachen werden, damit das Layout auch bei 16:10 oder 16:9 den Bildschirm nutzt statt links und rechts leere Ränder zu lassen. Tasten-Bilder werden dabei nicht verzerrt, sondern mittig eingepasst. Ausschalten ("Zellen dürfen Bildschirm füllen") bringt die quadratischen Zellen zurück. Popups bleiben quadratisch.
- **Bereiche (Rahmen)** sind jetzt Karten mit leicht abgesetzter Fläche und einem Titel-Schild links oben.
