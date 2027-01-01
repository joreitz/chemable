# Chemable analytics: data format and plugin interface

Chemable stores analytical data per compound inside the project folder. Everything is plain text (YAML) plus the
original files, so other tools (or an analytics library) can read and write it.

## Folder layout

```
<project>/
  analytics/
    overview.yaml             columns and ★ compounds of the overview table (shared by everyone using the folder)
    _rxn_<table>/             reaction control files of a reaction table (listed in the table under "control")
    <compound name>/          one folder per compound (name as in Chemable, e.g. "2" or "ethyl benzoate")
      data.yaml               the entries (format below)
      ethylbenzoate-11/       attached files, copied in: TopSpin experiment folders, .jdx, .pdf, .png, .mnova …
      11.preview.svg          preview pictures made by Chemable (spectrum plots, PDF page 1 as PNG)
```

Files from older versions (data.json, overview.json, methods as .json) are still read; Chemable writes YAML
when it saves and removes the old JSON file. YAML is a superset of JSON, so tools may also write JSON.

If a compound is renamed, Chemable finds its folder again by `key` (a hash of the canonical SMILES) and renames it.

## data.yaml

```yaml
type: chemable-analytics
version: 1
compound: '2'
key: 47e1358e0da3
smiles: CCOC(=O)c1ccccc1
formula: C₉H₁₀O₂
entries:
- id: k3j2h1
  method: nmr-1h
  values:
    freq: '400'
    solvent: CDCl3
    peaks:
    - ['8.05', d, '7.6', '2', '']
    - ['4.38', q, '7.1', '2', OCH2]
  files:
  - file: spec.pdf
    original: /home/…/spec.pdf
    kind: pdf
    preview: spec.preview.png
  created: 1766600000000
  hidden: false
```

- `values`: one string per field; table fields are rows × columns in the order of the method's `columns`.
- `files[].kind`: `image`, `pdf`, `svg`, `jcamp`, `bruker`, `mnova`, `csv`, `epr`, `other`.
- `hidden: true` keeps the entry out of the SI.
- An entry with no values and no files means "measured, not entered yet" (○ in the overview). It gives no SI line.
- `appearance`: "colourless oil", steht im SI-Satz, wo `{appearance}` steht.
- `procedureFrom`: Pfad der Ansatztabelle im Projekt, deren Durchführung ins SI kommt. Fehlt er, nimmt Chemable die
  erste Tabelle, die diese Verbindung als Produkt hat (die mit eigener SI-Durchführung zuerst).

## Die Durchführung im SI

Der Baustein **Procedure** der SI-Vorlage druckt die Durchführung der Reaktion, die diese Verbindung macht.
Zu sehen und zu ändern ist das in der obersten Karte einer Verbindung (Analytics → Compound → *Procedure*):
aus welcher Tabelle, wie die Verbindung aussieht, und was gedruckt wird.

Eine Tabelle hat zwei Durchführungen (`.chemtable`):

| Feld | wofür |
|---|---|
| `notes` | Laborbuch. Steht auf dem Reaktionsblatt (Print…), Stichpunkte sind hier richtig. |
| `si`    | fürs SI. Leer: das SI druckt `notes`. |

Im SI-Feld werden Stichpunkte zu Sätzen (`analytics/si-phrases.ts`). Gesucht wird nach Schlüsselwörtern, was
dazwischen steht, ist ihr Argument; Text ohne Schlüsselwort bleibt Wort für Wort stehen. Aus

```
MgSO4 / brine, column 10:1
```

wird mit dem Standard-Laufmittel (Rf → Shortcuts…) und den Mengen der Tabelle:

> The combined organic phases were dried over MgSO₄, filtered, and all volatiles were removed under reduced
> pressure. The combined organic phases were washed with brine. The crude product was purified by flash column
> chromatography (SiO₂, CyH/EtOAc 10:1), yielding **27** (20.8 mg, 0.056 mmol, 56 %) as a colourless oil.

Die Bausteine (`add`, `stir`, `cool`, `reflux`, `quench`, `extract`, `wash`, `brine`, `MgSO4`, `Na2SO4`, `dry`,
`evap`, `filter`, `column`, `recryst`, `distill`, `HPLC`, `crude`, `yield`, dazu Kurzformen wie `br`, `fc`, `conc`)
stehen unter *Phrases…* und lassen sich ändern. In einer Vorlage steht `{arg}` für das Argument, `{eluent}` schickt
es durch die Laufmittel-Kürzel, `[ … ]` fällt ohne Argument weg und `{yield}` setzt die Ausbeutezeile ein.
Die Platzhalter der Tabelle (`{P}`, `{P.m}`, `{SM.n}` …) werden erst danach gefüllt, `{appearance}` kommt aus der
Analytik. Fehlt ein Wert, steht `___` da – so sieht man im SI, was noch fehlt.

`overview.yaml`:

```yaml
columns: [nmr-1h, nmr-13c, hrms, ir, rf, mp]
starred: ['2', 3a]
onlyStarred: false
```

`starred` holds compound keys (name, lower case, spaces trimmed).

## Style

The look of the SI lines is set once in Analytics → Style… and stored with the layout in `<userData>/si-layout.yaml`
under `style`:

```yaml
decimal: ','
nmrHyphen: true
deltaEq: true
colon: true
assignments: true
sep: <br>
order: [nmr-1h, nmr-13c, ir, hrms, mp, rf]
hzEach: true          # "J = 8.0 Hz, 2.0 Hz" instead of "J = 8.0, 2.0 Hz"; couplings with nuclei (³J₂,₃) always
ionFormula: adduct    # HRMS "C3H6OH" instead of "C3H7O" for [M+H]+
```

It is applied after a method's `line` template: decimal comma (number lists then use ";"), "¹H-NMR", "δ =",
a colon after the bracket, assignments from table columns `assign`/`note` on or off, the separator between methods
and their order. Method templates therefore stay in the international form. Number and unit, "J = 8.0", "H-2" and
"DMSO-d6" are joined by non-breaking spaces and hyphens.

## Methods

A method describes the fields of a measurement and the SI line. Built-in ids: `nmr-1h`, `nmr-13c`, `nmr-x`,
`nmr-2d`, `ir`, `hrms`, `ms`, `uvvis`, `fluor`, `cd`, `epr`, `mp`, `rf`, `rotation`, `ea`, `xray`, `other`.
Your own methods are YAML files in `<user data>/analytics-methods/` (Analytics → Methods… → Open folder) and
replace built-in methods with the same id.

```yaml
id: my-dsc
label: DSC
group: Thermal
fields:
- key: rate
  label: Heating rate
  type: number
  unit: K/min
- key: tg
  label: Tg
  type: text
- key: events
  label: Events
  type: table
  columns:
  - key: t
    label: T (°C)
  - key: kind
    label: Event
    options: [endo, exo]
  row: '{t}[ ({kind})]'
  join: ', '
- key: trace
  label: Thermogram
  type: image
line: DSC ({rate} K/min) <i>T</i><sub>g</sub> = {tg} °C[, {events}]
```

Field types: `text`, `number`, `choice` (with `options`), `table` (with `columns`, `row`, `join`), `image`.
Optional: `unit`, `placeholder`, `format` (`solvent`, `formula`, `ion`, `nucleus`) and `auto`
(`formula`, `ms-formula`, `ms-calcd`, `ea-calcd` – calculated from the structure when left empty).

SI line template: `{key}` inserts a value, `[ … ]` is left out when a value directly inside is empty,
`<i> <b> <sup> <sub>` are kept as formatting, `\[` and `\]` give square brackets.

## Plugin interface

Plugins get a context with `analytics`:

```ts
onLoad(ctx) {
  ctx.analytics.registerMethod({ id: "gpc", label: "GPC", fields: [...], line: "GPC (THF) M<sub>n</sub> = {mn}" });
  ctx.analytics.registerImporter({
    id: "my-raman", label: "Raman (.spc)",
    test: p => p.toLowerCase().endsWith(".spc"),
    run: async (p, io) => {
      const file = io.copy(p);                                   // copy into the compound folder
      const preview = io.write("raman.preview.svg", svgText);    // optional preview picture
      return { method: "raman", values: { laser: "785" }, file: { file, kind: "other", preview } };
    },
  });
}
```

Importers run before the built-in ones, so a plugin can take over a format (e.g. better peak picking for
JCAMP files).

## What Chemable reads itself

| Source | Read |
| --- | --- |
| Pasted SI text, MestReNova multiplet report | 1H/13C/other nuclei NMR, 2D correlations, IR, HRMS, MS, UV/Vis, mp, Rf, [α], EA |
| Bruker TopSpin experiment folder | nucleus, frequency, solvent, temperature, 1D spectrum (1r), 2D spectrum (2rr), peaklist.xml, 2D type from the pulse program |
| JCAMP-DX (.jdx/.dx) | XYDATA (AFFN, ASDF compressed), XYPOINTS, PEAK TABLE; IR band picking, 13C peak picking, MS peaks |
| Bruker EPR (.DSC + .DTA) | field axis, microwave frequency, temperature, g at the zero crossing |
| CSV/TXT (two columns) | spectrum preview |
| PDF | page 1 as preview picture |
| PNG/JPG/SVG | as picture |
| MestReNova .mnova | attached only (closed format) |
