# Benannte Reaktionen (Data → Name reaction…)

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

Eigene Einträge kann man von Hand anhängen; sie überleben allerdings kein erneutes Erzeugen durch das
Skript. Für eine dauerhaft eigene Sammlung gehört eine zweite Datei daneben, die `database()` in
`chemistry/named-reaction.ts` mitlädt.

## Grenzen

Das Ergebnis ist ein Vorschlag, keine Bewertung. Die Erkennung sagt nichts darüber, ob der Schritt
chemoselektiv ist, ob er sterisch geht, welches Enantiomer entsteht oder ob es Literatur dazu gibt.
Sie findet außerdem nur, was in der Datenbank steht. Schritte über mehrere Stufen erkennt sie nicht,
weil jedes Muster genau einen Schritt beschreibt.

## Tests

`test/named-reaction.test.js` prüft die Datenbank und fährt fünf Reaktionen durch die echte Engine
(Suzuki mit und ohne große Reste, Ketonreduktion, Diels-Alder, ein Fall ohne Treffer). Ohne `.venv`
mit RDKit werden die Engine-Tests übersprungen.
