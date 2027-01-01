# Benannte Reaktionen (Data → Name reaction…, Suggest precursors…)

Chemable erkennt, welche benannte Reaktion aus den gezeichneten Edukten das gezeichnete Produkt macht.
Der Abgleich läuft über den Graphen, nicht über Text.

## Wie der Abgleich arbeitet

1. `chemistry/reaction-detect.ts` liest am ausgewählten Pfeil ab, was Edukt ist, was Reagenz und was Produkt.
2. `chemistry/named-reaction.ts` erzeugt pro Struktur einen SMILES samt Atomreihenfolge und schickt alles
   zusammen mit der Datenbank an die Engine.
3. `reaction_name.py` wendet jedes Muster **vorwärts** auf alle Kombinationen der Edukte an. Ein Treffer zählt
   nur, wenn dabei wirklich das gezeichnete Produkt herauskommt (kanonischer SMILES ohne Stereochemie;
   stimmt die Stereochemie auch, wird das angezeigt). Damit gibt es keinen Rateschritt.
4. Aus dem Treffer fallen die Kernatome ab (alles, was das Muster abbildet), die neuen Bindungen, die
   Bindungen mit geänderter Ordnung und die gebrochenen. Alles andere am Molekül ist Rest und wird nicht angefasst.
5. Ohne Treffer bleibt der Vergleich der funktionellen Gruppen: was ist verschwunden, was ist dazugekommen.

Die Reihenfolge der Treffer: erst, wie viele der gezeichneten Strukturen das Muster benutzt, dann ob die
Stereochemie passt, dann wie viel des Moleküls das Muster abdeckt.

## Die Datenbank

`data/named-reactions.yaml` (Muster) und `data/functional-groups.yaml` (funktionelle Gruppen) werden von
`scripts/build_reaction_db.js` aus den Daten von [Rxn-INSIGHT](https://github.com/mrodobbe/Rxn-INSIGHT)
erzeugt (MIT, siehe THIRD-PARTY-NOTICES.md). Aktualisieren:

```
curl -O https://raw.githubusercontent.com/mrodobbe/Rxn-INSIGHT/master/src/rxn_insight/data/smirks.json
curl -O https://raw.githubusercontent.com/mrodobbe/Rxn-INSIGHT/master/src/rxn_insight/data/functional_groups.json
node scripts/build_reaction_db.js <ordner mit den beiden Dateien>
```

Ein Eintrag besteht aus zwei Feldern:

```yaml
- name: "Suzuki coupling with boronic acids"
  smirks: "[c:1]-[Br].[c:2]-[B](-[OH])-[OH]>>[c:1]-[c:2]"
```

`smirks` ist ein Reaktions-SMARTS in Vorwärtsrichtung, wie RDKit ihn mit `ReactionFromSmarts` liest.
Die Atomnummern (`:1`) markieren den Kern: nur diese Atome gelten als beansprucht und werden in der
Zeichnung markiert. Muster mit mehr als drei Edukten werden übersprungen.

### Eigene Reaktionen

`named-reactions.yaml` im Benutzerordner (derselbe Ordner wie `residues/` und `reactions/`; in beiden
Fenstern führt der Link *your reactions* dorthin) nimmt eigene Muster auf. Die Datei hat dieselbe Form wie
die mitgelieferte und wird von `database()` dazugeladen, beim Benennen wie beim Vorschlagen. Treffer daraus
sind in der Liste mit *your reaction* gekennzeichnet. Die Datei wird beim ersten Start angelegt und bleibt
bei Updates stehen - anders als Einträge, die man von Hand in `data/named-reactions.yaml` schreibt: die
überleben kein erneutes Erzeugen durch das Skript.

```yaml
- name: "My TBS protection"
  smirks: "[O;H1;D1;+0:1]-[#6:2]>>C[Si](C)(C(C)(C)C)-[O;H0;D2;+0:1]-[#6:2]"
```

Beim Schreiben eines Musters hilft die Gegenprobe: Chemable nimmt einen Vorschlag nur, wenn das Muster
vorwärts aus den Vorstufen wirklich das Ziel liefert. Ein Muster, das nichts findet, ist meist falsch
geklammert - `[Si](C)(C)C(C)(C)C-O` hängt das O an das letzte Kohlenstoffatom, nicht an das Silicium.

## Beschriftungen

Im SMILES steht nur das Element unter dem Atom: "OTBS" waere ein nacktes O, also ein freier Alkohol, und ein
Atom, das Chemable als Traeger einer Beschriftung fuehrt (Element "R" mit der Beschriftung OMe), waere "[R]" -
das liest RDKit gar nicht erst. Vor jeder Anfrage an die Engine schreibt deshalb
`chemistry/label-expand.ts` die Beschriftungen aus: dieselbe Tabelle wie beim IUPAC-Namen (Me, OMe, Boc, Ts,
TBS, CO2Et …, auch umgedreht geschrieben: TBSO), dazu die eigenen Reste aus dem Residues-Ordner. Die neuen Atome
gibt es nur fuer die Rechnung; in der Zeichnung markiert wird nur, was es dort wirklich gibt.

Was uebrig bleibt, wird gesagt statt verschwiegen:

* **R, Ar, X** und unbekannte Beschriftungen auf einem Traegeratom haben keine Struktur - die Suche bricht mit
  einem Satz ab, der das Zeichen nennt.
* Eine unbekannte Beschriftung auf einem echten Atom (ein eigenes Kuerzel, das nicht im Residues-Ordner steht)
  fehlt im SMILES: die Karte zeigt oben einen Hinweis, gerechnet wird trotzdem.

## Grenzen

Das Ergebnis ist ein Vorschlag, keine Bewertung. Die Erkennung sagt nichts darüber, ob der Schritt
chemoselektiv ist, ob er sterisch geht, welches Enantiomer entsteht oder ob es Literatur dazu gibt.
Sie findet außerdem nur, was in der Datenbank steht. Schritte über mehrere Stufen erkennt sie nicht,
weil jedes Muster genau einen Schritt beschreibt.

Reagenzien, die nur als Text am Pfeil stehen, sind keine Moleküle: ein Muster mit zwei Edukten kann deshalb
nicht greifen. Die Silylierung mit TBSOTf findet die mitgelieferte Datenbank auch deshalb nicht - sie kennt nur
das Silylchlorid. Für solche Fälle ist die eigene Datei da; zwei passende Muster stehen als Beispiel darin.

## Die Gegenrichtung (Data → Suggest precursors…)

Dieselbe Datenbank, rückwärts: aus welchen zwei Bausteinen lässt sich das markierte Zielmolekül bauen?
Gerechnet wird in `retro_suggest.py`, angebunden über `chemistry/retro-suggest.ts` und `ui/retro-suggest.ts`.

Jedes Muster wird umgedreht (`A.B>>C` wird zu `C>>A.B`) und auf das Ziel angewendet. Die Reste sind dabei
geschenkt: RDKit nimmt jeden nicht markierten Nachbarn eines getroffenen Atoms automatisch in die passende
Vorstufe mit. Das Produktseiten-Muster einer Suzuki ist nur `[#6:1]-[#6:2]`, also zwei Kohlenstoffe - Ester,
Ether, Ring und alles andere wandern von selbst an die richtige Hälfte.

Rückwärts entsteht allerdings viel Lärm. Ein Ziel mit 20 Atomen liefert roh über 150 Vorschläge, weil jedes
Muster, das vorwärts nur eine Gruppe entfernt, rückwärts zu "häng irgendwo am Ring eine Boronsäure an" wird.
Deshalb wird in dieser Reihenfolge gefiltert:

1. nur Muster, die vorwärts zwei Bausteine zu **einem** Produkt verbinden,
2. mehrdeutige Atomlisten (`[Cl,Br,I]`) werden vorher auf einen Vertreter festgelegt, sonst erzeugt RDKit ein
   Platzhalteratom; am Säure- und Sulfonylhalogenid wird das Chlorid gesetzt, sonst Brom,
3. kein Platzhalter, kein Radikal, keine kaputte Valenz, keine Abfrage-Bindung (`~`) in einer Vorstufe,
4. jede Vorstufe mindestens drei Schweratome und mindestens eine bekannte funktionelle Gruppe,
5. der Schnitt muss das Ziel wirklich in so viele Teile zerlegen, wie es Vorstufen gibt - sonst lag er in einem
   Ring und trennt nichts,
6. **die Gegenprobe**: dasselbe Muster muss vorwärts aus genau diesen Vorstufen wieder das Ziel liefern.

Schritt 6 ist der wichtigste. RDKit prüft beim Erzeugen keine Abfragen auf der Produktseite eines Musters, also
gehen beim Umdrehen alle Einschränkungen der Eduktseite verloren. Erst die Gegenprobe holt sie zurück, und
nebenbei passt das Ergebnis damit zu *Name reaction*: wer die Vorstufen einfügt und benennen lässt, bekommt
denselben Namen zurück.

Übrig bleiben 70 bis 80 Vorschläge, die nach Schnitt und Vorstufenpaar zusammengefasst und sortiert werden.
Der Score (0-100) hat fünf Teile, siehe `_score` in `retro_suggest.py`:

| Teil | Punkte | wofür |
|---|---|---|
| names   | 40 | wie viele verschiedene benannte Reaktionen denselben Schnitt mit denselben Vorstufen vorschlagen |
| balance | 20 | wie gleichmäßig das Ziel zerfällt (ein abgeschnittenes Methyl ist kein Baustein) |
| simple  | 20 | wie wenig Reagenzatome dazukommen (ein Bromid ist käuflich, ein Triflat muss erst gemacht werden) |
| usual   | 10 | nur gewöhnliche Elemente, also kein Sn, Zn, Mg, Hg |
| detail  | 10 | das Muster legt das Zentrum genauer fest als nur "irgendein Kohlenstoff" |

Der Score ist eine Heuristik und **keine Ausbeutevorhersage**. Er ordnet nur, welcher Vorschlag zuerst
angesehen werden sollte.

### Umwandlungen

Unter den Schnitten steht die zweite Gruppe: Muster mit genau einem Edukt und einem Produkt, also Schritte,
die keine Bindung zum Gerüst knüpfen, sondern eine funktionelle Gruppe ändern - Keton zu Alkohol, Benzylether
zu Alkohol, Bromid zu Alkohol. Für Isopropanol ist das der Punkt: über das Grignard geht es auch, aus Aceton
ist es einfacher.

Rückwärts sind gerade diese Muster die lautesten, weil "entferne eine Gruppe" umgedreht zu "häng irgendwo eine
Gruppe an" wird. Deshalb gelten zusätzlich drei Regeln (`_transform` in `retro_suggest.py`):

1. Das Reaktionszentrum muss im Ziel eine **bekannte funktionelle Gruppe** treffen. Ein aromatisches C-H ist
   keine - damit fallen "Deboronierung" und "Dehalogenierung" weg, die sonst an jedem Ring-H ansetzen.
2. Das Muster muss **mindestens zwei Atome** des Ziels festlegen (`MIN_MATCH`). Muster, die nur "irgendein
   Atom" erkennen, sagen nichts.
3. Die Vorstufe darf kein Motiv **dazubekommen**, das es als Flasche nicht gibt: Enol, gem-Diol, Halbaminal,
   Carbamidsäure, gespanntes Alken, Allen (`_UNSTABLE`). Gezählt wird gegen das Ziel, ein Ziel, das selbst ein
   Enol ist, bleibt also erlaubt. Dieselbe Prüfung gilt auch für die Bausteine eines Schnitts.

Der Score hat hier andere Teile (`_score_fgi`): names 25, match 35 (wie viel vom Ziel das Muster erkennt),
detail 20, usual 10, simple 10. Passt dieselbe Umwandlung an mehreren Stellen des Moleküls, steht sie einmal
in der Liste, mit der Zahl der Stellen ("6 places") - sonst füllt ein Molekül mit sechs Alkoholen die ganze
Liste mit derselben Zeile.

### Einfügen

Unter der Liste steht, was beim Einfügen entsteht: ein Namensfeld je Vorstufe und eins fürs Ziel, dazu zwei
Felder für den Text am Pfeil. Die Namen sind der Hebel für alles andere - gleicher Name heißt in Chemable
gleiche Verbindung, also finden Ansatztabelle und Analytik die Vorstufe wieder. Vorgeschlagen wird der Name
derselben Struktur im Projekt, sonst der Name aus der KnowItAll-Datenbank, sonst der gängige Name von PubChem,
sonst die nächste freie Nummer - dieselbe Reihenfolge wie bei *Fill from drawing*.

Der Text am Pfeil kommt aus einer eigenen Reaktionsvorlage, wenn eine so heißt wie die Reaktion
(`reactions/*.chemreaction`, Tabelle → More → Save as reaction template), sonst aus
`data/reaction-conditions.yaml`: Lehrbuchbedingungen zu rund 60 Familien, nach Namensteilen zugeordnet. Das
ist ein Startpunkt und keine Vorschrift; Äquivalente, Temperatur und Zeit hängen am Substrat. Das `+` neben
einer Vorstufe setzt nur diesen Baustein in die Zeichnung, ohne Pfeil.

### Grenzen der Gegenrichtung

* Die Gegenprobe macht den Vorschlag bewusst vorsichtig: Routen, die das Muster enger fasst als die Chemie,
  fallen heraus. Beispiel: `sulfon amide` verlangt `!$(N[c,O])`, also ein aliphatisches Amin - das
  N-Arylsulfonamid aus Sulfonylchlorid und Anilin wird deshalb nicht vorgeschlagen, obwohl es funktioniert.
* Manche Muster der Quelle beschreiben den metallorganischen Partner nur als Halogenid. Negishi und Stille
  erscheinen dann mit zwei Bromiden statt mit Zinkat oder Stannan.
* Ob eine Vorstufe haltbar, käuflich oder sinnvoll ist, prüft niemand. `BrCOc1ccccc1` steht genauso in der
  Liste wie ein Bromid, das es wirklich gibt.
* Es bleibt bei einem Schritt. Eine Route über mehrere Stufen findet die Suche nicht.

## Tests

`test/named-reaction.test.js` prüft die Datenbank und fährt fünf Reaktionen durch die echte Engine
(Suzuki mit und ohne große Reste, Ketonreduktion, Diels-Alder, ein Fall ohne Treffer).
`test/retro-suggest.test.js` fährt neun Ziele rückwärts durch die Engine (Suzuki-Schnitt mit Resten, Amid,
Williamson, Sortierung und Sauberkeit aller Routen, ein Ziel ohne Route, dazu die Umwandlungen: Aceton zu
Isopropanol schlägt das Grignard, keine Enole und keine angehängten Gruppen, eine Umwandlung an mehreren
Stellen bleibt eine Zeile, eine eigene Reaktion zählt mit). Ohne `.venv` mit RDKit werden die Engine-Tests
übersprungen.
