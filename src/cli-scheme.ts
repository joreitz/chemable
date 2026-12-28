// src/cli-scheme.ts
// Kommandozeile: "chemable --scheme schema.json --out bild.png" zeichnet ein Schema ohne sichtbares Fenster.
// Gedacht für Skripte und KI-Assistenten; das Format beschreibt "chemable --scheme-help".
// Läuft mit eigenem Chromium-Profil (<userData>/cli-profile, geht also auch, während Chemable offen ist) und liest
// den Stil des Nutzers aus <userData>/style.yaml. Die Beschreibung darf YAML oder JSON sein.
import { app, BrowserWindow } from "electron";
import * as fs from "fs";
import * as path from "path";
import { parseYaml, readYamlFile, firstExisting } from "./io/yaml";

export const SCHEME_HELP = `Chemable scheme CLI: draws structures and reaction schemes from a YAML or JSON description.

Usage
  chemable --scheme <file.yaml | file.json | - | '<text>'> [--out <file>]... [--report <file.json>]
  chemable --scheme-help

  --scheme   the description: a YAML or JSON file, "-" for stdin, or the text itself
  --out      output file; the extension sets the format (repeat for several):
               .png   print-size picture at 768 dpi, like "Copy for Word"
               .svg   vector graphic
               .chem  Chemable drawing
             PNG and SVG carry the drawing, so Chemable (Open, Ctrl+V) and the Office add-ins can edit them later.
             Default: <scheme file>.png, or scheme.png for stdin and inline text.
  --report   also write the report (see below) to a file

Description
  {
    "items": [ ... ],      drawn left to right on one line
    "names": true,         compound names under the structures (default true)
    "transparent": false,  PNG background
    "style": { "fontSize": 27, "bondLength": 60, "lineWidth": 2, "font": "Arial", "color": "#000000" }
  }
  Without "style", the style saved in Chemable (Styles panel) is used. All keys except "items" are optional.

Items
  {"smiles": "CC(=O)c1ccccc1", "name": "Acetophenone", "label": "1"}
      A compound. "name" and "label" (compound number) are optional and appear below the structure.
  {"name": "caffeine"}
      Without "smiles", the structure is looked up by name: Chemable's KnowItAll database, then PubChem (online).
  "+"
      A plus sign.
  {"arrow": "forward", "above": "NaBH4 (1.2 eq)", "below": ["MeOH", "0 °C, 2 h"]}
      An arrow: forward, equilibrium, retro, resonance or dashed. "above"/"below" are optional:
      one string ("\\n" breaks lines) or a list of lines. Digits in formulas (NaBH4) become subscripts.
  Shorthand: a plain string is a SMILES, "->" a forward arrow without text.

Example (YAML)
  items:
    - smiles: CC(=O)c1ccccc1
      name: Acetophenone
    - arrow: forward
      above: NaBH4 (1.2 eq)
      below: MeOH, 0 °C
    - smiles: CC(O)c1ccccc1
      name: 1-Phenylethanol

The same in JSON
  {"items": [
    {"smiles": "CC(=O)c1ccccc1", "name": "Acetophenone"},
    {"arrow": "forward", "above": "NaBH4 (1.2 eq)", "below": "MeOH, 0 °C"},
    {"smiles": "CC(O)c1ccccc1", "name": "1-Phenylethanol"}
  ]}

Report (stdout, JSON)
  {"ok": true, "files": [...], "widthMm": ..., "heightMm": ...,
   "compounds": [{"item": 0, "name": ..., "smiles": <canonical>, "formula": "C8H8O", "mw": 120.15, "source": "smiles"}],
   "warnings": [], "errors": []}
  Exit code 0 on success, 1 on errors (unreadable description, unknown item, SMILES RDKit cannot read, name not found).

Tips for AI assistants
  - Check "formula" in the report against the compound you meant; fix the SMILES if it differs.
  - For well-known compounds "name" avoids SMILES mistakes; for anything else give SMILES.
  - Stereocentres: @/@@ in the SMILES, wedges are drawn automatically. Charges and radicals also come
    from the SMILES ([NH4+], [O-], [CH3]).
  - Several steps: compound, arrow, compound, arrow, compound ...
`;

export const isSchemeCli = (argv = process.argv) => argv.includes("--scheme") || argv.includes("--scheme-help");

export interface CliPrep { realUserData: string }

// Vor app.ready: eigenes Profil (Chromium sperrt das Profil eines laufenden Chemable), weniger Konsolen-Rauschen
export function prepareSchemeCli(): CliPrep {
    const realUserData = app.getPath("userData");
    app.setPath("userData", path.join(realUserData, "cli-profile"));   // wiederverwendet, nichts sammelt sich an
    app.commandLine.appendSwitch("log-level", "3");
    return { realUserData };
}

function readStdin(): Promise<string> {
    return new Promise((res, rej) => {
        let buf = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", c => buf += c);
        process.stdin.on("end", () => res(buf));
        process.stdin.on("error", rej);
    });
}

export async function runSchemeCli(indexHtml: string, prep: CliPrep) {
    const argv = process.argv;
    let win: BrowserWindow | null = null;
    const finish = (code: number) => {
        try { win?.destroy(); } catch { /* egal */ }
        setTimeout(() => app.exit(code), 50);
    };
    const report = (r: object, file?: string) => {
        const json = JSON.stringify(r, null, 2);
        process.stdout.write(json + "\n");
        if (file) try { fs.writeFileSync(file, json + "\n"); } catch (e) { process.stderr.write(`chemable: cannot write report: ${(e as Error).message}\n`); }
    };
    const fail = (msg: string) => {
        process.stderr.write("chemable: " + msg + "\n");
        report({ ok: false, files: [], errors: [msg] }, reportFile);
        finish(1);
    };
    const values = (flag: string) => argv.flatMap((a, i) => a === flag && argv[i + 1] !== undefined ? [argv[i + 1]] : []);
    const base = process.env.OWD || process.cwd();          // AppImage: Arbeitsordner des Aufrufs
    const reportFile = values("--report")[0] ? path.resolve(base, values("--report")[0]) : undefined;

    if (argv.includes("--scheme-help")) { process.stdout.write(SCHEME_HELP); return finish(0); }
    setTimeout(() => fail("timed out after 120 s"), 120000);

    const src = values("--scheme")[0];
    if (!src) return fail("--scheme needs a YAML or JSON file, - for stdin, or the description itself (see --scheme-help)");
    // Text statt Dateiname: JSON-Klammer, mehrere Zeilen oder "schlüssel: wert" ohne passende Datei
    const inline = /^\s*[{[]/.test(src) || src.includes("\n") || (/^\s*\w+\s*:\s/.test(src) && !fs.existsSync(path.resolve(base, src)));
    let text: string;
    try { text = src === "-" ? await readStdin() : inline ? src : fs.readFileSync(path.resolve(base, src), "utf8"); }
    catch (e) { return fail(`cannot read ${src}: ${(e as Error).message}`); }
    let spec: unknown;
    try { spec = parseYaml(text); } catch (e) { return fail("the description is neither valid YAML nor JSON: " + (e as Error).message); }

    let outs = values("--out").map(o => path.resolve(base, o));
    if (!outs.length) outs = [src === "-" || inline ? path.resolve(base, "scheme.png") : path.resolve(base, src).replace(/\.(json|ya?ml)$/i, "") + ".png"];
    const kindOf = (f: string) => path.extname(f).slice(1).toLowerCase();
    const bad = outs.find(o => !["png", "svg", "chem"].includes(kindOf(o)));
    if (bad) return fail(`unknown output type for ${bad} (use .png, .svg or .chem)`);

    let style: unknown = null;
    try {
        const sf = firstExisting(path.join(prep.realUserData, "style.yaml"), path.join(prep.realUserData, "style.json"));
        if (sf) style = readYamlFile(sf);
    } catch { /* Standardstil */ }

    win = new BrowserWindow({ show: false, width: 1200, height: 800,
        webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
    try { await win.loadFile(indexHtml, { query: { cli: "1" } }); }
    catch (e) { return fail("cannot load Chemable: " + (e as Error).message); }
    let r: any;
    try {
        const kinds = [...new Set(outs.map(kindOf))];
        r = await win.webContents.executeJavaScript(`window.chemableCli.runScheme(${JSON.stringify(spec)}, ${JSON.stringify(kinds)}, ${JSON.stringify(style)})`);
    } catch (e) { return fail("drawing failed: " + (e as Error).message); }

    const files: string[] = [];
    if (r.ok) {
        for (const o of outs) {
            const data = r.outputs[kindOf(o)];
            try {
                fs.mkdirSync(path.dirname(o), { recursive: true });
                fs.writeFileSync(o, kindOf(o) === "png" ? Buffer.from(data, "base64") : data);
                files.push(o);
            } catch (e) { r.errors.push(`cannot write ${o}: ${(e as Error).message}`); r.ok = false; }
        }
    }
    for (const e of r.errors) process.stderr.write("chemable: " + e + "\n");
    report({ ok: r.ok, files, widthMm: r.widthMm, heightMm: r.heightMm, compounds: r.compounds, warnings: r.warnings, errors: r.errors }, reportFile);
    finish(r.ok ? 0 : 1);
}
