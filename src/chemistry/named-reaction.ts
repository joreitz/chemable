// src/chemistry/named-reaction.ts
// "Name reaction": Welches benannte Reaktionsmuster macht aus den gezeichneten Edukten genau das gezeichnete Produkt?
//
// Der Abgleich läuft über den Graphen, nicht über Text, und zwar in reaction_name.py: jedes Muster aus
// data/named-reactions.yaml wird vorwärts angewendet, ein Treffer zählt nur, wenn wirklich das gezeichnete Produkt
// herauskommt. Hier werden die Moleküle der Zeichnung eingesammelt und die Atomindizes der Engine wieder auf die
// Atom-IDs der Zeichnung abgebildet, damit die Oberfläche Kern und geänderte Bindungen markieren kann.
// Alles, was das Muster nicht beansprucht, ist Rest und bleibt unangetastet.
import * as fs from "fs";
import * as path from "path";
import { parseYaml } from "../io/yaml";
import { state } from "../state";
import { generateSmiles } from "../smiles";
import { detectReaction } from "./reaction-detect";
import { getRecords } from "./structures";
import { runReactionQuery } from "./rdkit-3d";
import { expandForEngine, placeholderMessage, lostWarning, Expansion } from "./label-expand";

export interface Pair { a: number; b: number }                    // Atom-IDs der Zeichnung
export interface NamedHit {
    name: string;
    own: boolean;                                                 // aus der eigenen Reaktionsdatei
    used: { id: string; label: string; atoms: number[] }[];       // Edukte mit ihren Kernatomen
    product: { id: string; label: string; atoms: number[] };
    formed: Pair[];                                               // neue Bindungen, im Produkt
    order: Pair[];                                                // Bindungsordnung geändert, im Produkt
    broken: { id: string; bonds: Pair[] }[];                      // gebrochene Bindungen, im jeweiligen Edukt
    stereo: boolean;                                              // Stereochemie stimmt, nicht nur die Konstitution
}
export interface NameResult {
    hits: NamedHit[];
    warning: string;                                              // abgekürzte Gruppen fehlen im SMILES
    changed: { lost: string[]; gained: string[] };
    scanned: number;
    ms: number;
    more: number;
}

interface Template { name: string; smirks: string; own?: boolean }
interface Group { name: string; pattern: string }
let db: { templates: Template[]; groups: Group[] } | null = null;
let ownFile = "";

// Eigene Reaktionen: <Benutzerdaten>/named-reactions.yaml, gleiche Form wie die mitgelieferte Datei
// (- name: … / smirks: …). Sie kommen zu den mitgelieferten dazu und werden als "your reaction" ausgewiesen.
const OWN_HEADER = `# Eigene benannte Reaktionen für Chemable ("Name reaction" und "Suggest precursors").
# Je Eintrag ein Name und ein Reaktions-SMARTS (vorwärts geschrieben, wie in der mitgelieferten
# data/named-reactions.yaml). Die Atomnummern (:1) verbinden Edukt- und Produktseite; alles, was im Muster nicht
# vorkommt, ist Rest und fährt unverändert mit.
#
# Zwei Beispiele zum Auskommentieren. Das erste ist die Silylierung mit TBSOTf: die mitgelieferte Datenbank
# kennt nur das Silylchlorid, und Reagenzien, die als Text am Pfeil stehen, sind fuer den Abgleich keine
# Molekuele - ein Muster mit einem Edukt trifft deshalb besser.
#
# - name: "TBS protection (TBSOTf)"
#   smirks: "[O;H1;D1;+0:1]-[#6:2]>>C[Si](C)(C(C)(C)C)-[O;H0;D2;+0:1]-[#6:2]"
# - name: "TBS deprotection"
#   smirks: "C[Si](C)(C(C)(C)C)-[O;H0;D2;+0:1]-[#6:2]>>[O;H1;D1;+0:1]-[#6:2]"
#
# Probe: Edukt und Produkt zeichnen, Data -> Name reaction. Steht der Name da, stimmt das Muster.
# Findet Chemable nichts, ist meist die Klammerung schuld - "[Si](C)(C)C(C)(C)C-O" haengt das O an das
# letzte Kohlenstoffatom statt an das Silicium.
`;

export function initOwnReactions(userData: string) {
    ownFile = path.join(userData, "named-reactions.yaml");
    try { if (!fs.existsSync(ownFile)) fs.writeFileSync(ownFile, OWN_HEADER, "utf8"); }
    catch { /* nicht schreibbar: dann eben nur lesen */ }
    db = null;
}
export const ownReactionFile = () => ownFile;

let ownMtime = -1;
export function database() {
    // Die eigene Datei wird von Hand bearbeitet: geändert sie sich, gilt sie sofort, ohne Neustart
    const mtime = (() => { try { return ownFile ? fs.statSync(ownFile).mtimeMs : 0; } catch { return 0; } })();
    if (db && mtime !== ownMtime) db = null;
    ownMtime = mtime;
    if (!db) {
        const dir = path.join(__dirname, "..", "..", "data");
        const read = (p: string) => {
            try { const d = parseYaml(fs.readFileSync(p, "utf8")); return Array.isArray(d) ? d : []; }
            catch { return []; }
        };
        const own: Template[] = (ownFile ? read(ownFile) : [])
            .filter((t: Template) => t && typeof t.name === "string" && typeof t.smirks === "string")
            .map((t: Template) => ({ name: t.name, smirks: t.smirks, own: true }));
        db = { templates: [...read(path.join(dir, "named-reactions.yaml")), ...own], groups: read(path.join(dir, "functional-groups.yaml")) };
    }
    return db;
}
export const reactionCount = () => database().templates.length;
export const ownReactionCount = () => database().templates.filter(t => t.own).length;

const labelOf = (id: string) => {
    const r = getRecords().get(id);
    return r?.name || r?.formula || id;
};

/** Die Reaktion am ausgewählten Pfeil benennen. Wirft mit einem Satz, der in die Oberfläche passt. */
export async function nameDrawnReaction(): Promise<NameResult> {
    const det = detectReaction();
    if (det.ambiguous) return Promise.reject(new Error("Several arrows in the drawing: select the one you mean."));
    if (!det.arrows) return Promise.reject(new Error("No reaction arrow: draw one between educts and product."));

    const atoms = state.getAtoms(), bonds = state.getBonds();
    const orders = new Map<string, number[]>();
    const molecules: { id: string; role: string; smiles: string }[] = [];
    // Beschriftungen (OMe, OTBS) ausschreiben; Platzhalter (R, Ar) liest RDKit gar nicht
    const all: Expansion = { atoms: [], bonds: [], phantom: new Set(), placeholders: [], lost: [] };
    const phantom = new Map<string, Set<number>>();
    for (const { s, role } of det.structures) {
        const ids = new Set(s.atomIds);
        const ex = expandForEngine(atoms.filter(a => ids.has(a.id)), bonds.filter(b => ids.has(b.id1) && ids.has(b.id2)));
        all.placeholders.push(...ex.placeholders.filter(x => !all.placeholders.includes(x)));
        all.lost.push(...ex.lost.filter(x => !all.lost.includes(x)));
        phantom.set(s.id, ex.phantom);
        const order: number[] = [];
        const smiles = generateSmiles(ex.atoms, ex.bonds, order);
        if (!smiles) continue;
        orders.set(s.id, order);
        molecules.push({ id: s.id, role, smiles });
    }
    const stop = placeholderMessage(all, "the reaction");
    if (stop) return Promise.reject(new Error(stop));
    if (!molecules.some(m => m.role === "product")) {
        return Promise.reject(new Error("Nothing on the product side of the arrow."));
    }
    if (!molecules.some(m => m.role !== "product")) {
        return Promise.reject(new Error("Nothing on the educt side of the arrow."));
    }

    if (!database().templates.length) {
        return Promise.reject(new Error("The reaction database (data/named-reactions.yaml) is missing."));
    }
    const res = await runReactionQuery({ ...database(), molecules, limit: 12 });
    if (res?.error) return Promise.reject(new Error(res.error));

    // Atomindizes der Engine (Reihenfolge im SMILES) zurück auf die Atom-IDs der Zeichnung
    const at = (id: string, i: number) => {
        const k = orders.get(id)?.[i];
        return k === undefined || phantom.get(id)?.has(k) ? -1 : k;      // beim Ausschreiben entstanden: nicht markierbar
    };
    const pairs = (id: string, list: { a: number; b: number }[] = []): Pair[] =>
        list.map(p => ({ a: at(id, p.a), b: at(id, p.b) })).filter(p => p.a >= 0 && p.b >= 0);
    const hits: NamedHit[] = (res?.hits ?? []).map((h: any) => ({
        name: h.name,
        own: !!h.own,
        used: (h.used ?? []).map((u: any) => ({
            id: u.id, label: labelOf(u.id), atoms: (u.core ?? []).map((i: number) => at(u.id, i)).filter((i: number) => i >= 0),
        })),
        product: {
            id: h.product.id, label: labelOf(h.product.id),
            atoms: (h.product.core ?? []).map((i: number) => at(h.product.id, i)).filter((i: number) => i >= 0),
        },
        formed: pairs(h.product.id, h.formed),
        order: pairs(h.product.id, h.order),
        broken: (h.broken ?? []).map((b: any) => ({ id: b.id, bonds: pairs(b.id, b.bonds) })).filter((b: any) => b.bonds.length),
        stereo: !!h.stereo,
    }));
    return {
        hits,
        warning: lostWarning(all),
        changed: { lost: res?.changed?.lost ?? [], gained: res?.changed?.gained ?? [] },
        scanned: res?.scanned ?? 0, ms: res?.ms ?? 0, more: res?.more ?? 0,
    };
}
