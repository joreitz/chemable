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

export interface Pair { a: number; b: number }                    // Atom-IDs der Zeichnung
export interface NamedHit {
    name: string;
    used: { id: string; label: string; atoms: number[] }[];       // Edukte mit ihren Kernatomen
    product: { id: string; label: string; atoms: number[] };
    formed: Pair[];                                               // neue Bindungen, im Produkt
    order: Pair[];                                                // Bindungsordnung geändert, im Produkt
    broken: { id: string; bonds: Pair[] }[];                      // gebrochene Bindungen, im jeweiligen Edukt
    stereo: boolean;                                              // Stereochemie stimmt, nicht nur die Konstitution
}
export interface NameResult {
    hits: NamedHit[];
    changed: { lost: string[]; gained: string[] };
    scanned: number;
    ms: number;
    more: number;
}

interface Template { name: string; smirks: string }
interface Group { name: string; pattern: string }
let db: { templates: Template[]; groups: Group[] } | null = null;

export function database() {
    if (!db) {
        const dir = path.join(__dirname, "..", "..", "data");
        const read = (f: string) => {
            try { return parseYaml(fs.readFileSync(path.join(dir, f), "utf8")) ?? []; }
            catch { return []; }
        };
        db = { templates: read("named-reactions.yaml"), groups: read("functional-groups.yaml") };
    }
    return db;
}
export const reactionCount = () => database().templates.length;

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
    for (const { s, role } of det.structures) {
        const ids = new Set(s.atomIds);
        const order: number[] = [];
        const smiles = generateSmiles(atoms.filter(a => ids.has(a.id)),
                                      bonds.filter(b => ids.has(b.id1) && ids.has(b.id2)), order);
        if (!smiles) continue;
        orders.set(s.id, order);
        molecules.push({ id: s.id, role, smiles });
    }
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
    const at = (id: string, i: number) => orders.get(id)?.[i] ?? -1;
    const pairs = (id: string, list: { a: number; b: number }[] = []): Pair[] =>
        list.map(p => ({ a: at(id, p.a), b: at(id, p.b) })).filter(p => p.a >= 0 && p.b >= 0);
    const hits: NamedHit[] = (res?.hits ?? []).map((h: any) => ({
        name: h.name,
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
        changed: { lost: res?.changed?.lost ?? [], gained: res?.changed?.gained ?? [] },
        scanned: res?.scanned ?? 0, ms: res?.ms ?? 0, more: res?.more ?? 0,
    };
}
