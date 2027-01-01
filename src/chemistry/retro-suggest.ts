// src/chemistry/retro-suggest.ts
// "Suggest precursors": Aus welchen zwei Bausteinen lässt sich das gezeichnete Zielmolekül mit einer benannten
// Reaktion zusammensetzen?
//
// Die Gegenrichtung zu named-reaction.ts und derselbe Abgleich über den Graphen. Gerechnet wird in retro_suggest.py:
// jedes Muster aus data/named-reactions.yaml wird rückwärts auf das Ziel angewendet, die Reste des Moleküls wandern
// dabei von selbst in die passende Vorstufe, und jede Route muss die Gegenprobe bestehen - dasselbe Muster muss
// vorwärts aus genau diesen Vorstufen wieder das Ziel liefern. Hier wird das Zielmolekül aus der Zeichnung geholt
// und die Atomreihenfolge der Engine wieder auf die Atom-IDs der Zeichnung abgebildet.
import { state } from "../state";
import { generateSmiles } from "../smiles";
import { detectReaction } from "./reaction-detect";
import { database } from "./named-reaction";
import { getLive, getRecords, syncStructures } from "./structures";
import { runRetroQuery } from "./rdkit-3d";
import { expandForEngine, placeholderMessage, lostWarning } from "./label-expand";

export interface RetroPart {
    smiles: string;
    atoms: number[];        // Atom-IDs des Ziels, die in diese Vorstufe wandern
    added: number;          // Atome, die das Muster als Reagenz dazutut (Br, B(OH)2 …)
    heavy: number;
}
export interface RetroRoute {
    score: number;          // Plausibilität 0-100, Heuristik - keine Ausbeutevorhersage
    names: string[];        // benannte Reaktionen, die genau diesen Schnitt mit diesen Vorstufen vorschlagen
    parts: RetroPart[];
    cut: { a: number; b: number }[];   // Bindungen des Ziels, die aufgetrennt werden (Atom-IDs)
    balance: number;
    detail: number;
    unusual: string[];      // ungewöhnliche Elemente in den Vorstufen (Sn, Zn, Mg …)
    kind: "cut" | "fgi";    // Schnitt in zwei Bausteine oder Umwandlung aus einer Vorstufe
    centre: number[];       // Umwandlung: Atom-IDs des Reaktionszentrums im Ziel
    sites: number;          // Umwandlung: an so vielen Stellen des Ziels passt sie (gezeigt wird die beste)
    own: boolean;           // aus der eigenen Reaktionsdatei des Nutzers
}
export interface RetroResult {
    target: { id: string; label: string };
    warning: string;             // abgekürzte Gruppen (OTBS, OMe): im SMILES steht nur das Atom darunter
    routes: RetroRoute[];        // Schnitte in zwei Bausteine
    transforms: RetroRoute[];    // Umwandlungen aus einer Vorstufe (Keton → Alkohol …)
    scanned: number;
    ms: number;
    more: number;
    moreTransforms: number;
    partial: boolean;
}

/** Welches Molekül ist gemeint? Erst die Auswahl, dann das Produkt am Pfeil, dann das einzige der Zeichnung. */
function pickTarget(): { id: string; atomIds: number[] } {
    syncStructures();
    const sel = state.getSelectedAtomIds();
    const all = getLive();
    if (!all.length) throw new Error("Nothing drawn yet.");
    if (sel.size) {
        const hit = all.filter(s => s.atomIds.some(id => sel.has(id)));
        if (hit.length === 1) return hit[0];
        if (hit.length > 1) throw new Error("Several structures selected: pick the one you want to make.");
    }
    const det = detectReaction();
    if (det.arrows && !det.ambiguous) {
        const prod = det.structures.filter(s => s.role === "product");
        if (prod.length === 1) return prod[0].s;
        if (prod.length > 1) throw new Error("Several products at the arrow: select the one you want to make.");
    }
    if (all.length === 1) return all[0];
    throw new Error("Select the structure you want to make.");
}

/** Vorstufen für das gezeichnete Ziel vorschlagen. Wirft mit einem Satz, der in die Oberfläche passt. */
export async function suggestPrecursors(limit = 10): Promise<RetroResult> {
    const target = pickTarget();
    const atoms = state.getAtoms(), bonds = state.getBonds();
    const ids = new Set(target.atomIds);
    // Beschriftungen (OMe, OTBS) ausschreiben; Platzhalter (R, Ar) liest RDKit gar nicht
    const ex = expandForEngine(atoms.filter(a => ids.has(a.id)), bonds.filter(b => ids.has(b.id1) && ids.has(b.id2)));
    const stop = placeholderMessage(ex, "the target");
    if (stop) throw new Error(stop);
    const order: number[] = [];
    const smiles = generateSmiles(ex.atoms, ex.bonds, order);
    if (!smiles) throw new Error("Could not read that structure.");
    if (!database().templates.length) {
        throw new Error("The reaction database (data/named-reactions.yaml) is missing.");
    }

    const res = await runRetroQuery({ ...database(), target: { id: target.id, smiles }, limit });
    if (res?.error) throw new Error(res.error);

    // Atomindizes der Engine (Reihenfolge im SMILES) zurück auf die Atom-IDs der Zeichnung.
    // Atome, die erst beim Ausschreiben entstanden sind, gibt es dort nicht: -1, sie werden überall weggefiltert.
    const at = (i: number) => { const id = order[i]; return id === undefined || ex.phantom.has(id) ? -1 : id; };
    const route = (r: any, kind: "cut" | "fgi"): RetroRoute => ({
        score: r.score ?? 0,
        names: r.names ?? [],
        parts: (r.parts ?? []).map((p: any): RetroPart => ({
            smiles: p.smiles, added: p.added ?? 0, heavy: p.heavy ?? 0,
            atoms: (p.atoms ?? []).map(at).filter((i: number) => i >= 0),
        })),
        cut: (r.cut ?? []).map((c: any) => ({ a: at(c.a), b: at(c.b) })).filter((c: any) => c.a >= 0 && c.b >= 0),
        balance: r.balance ?? 0, detail: r.detail ?? 0, unusual: r.unusual ?? [],
        kind, centre: (r.centre ?? []).map(at).filter((i: number) => i >= 0),
        sites: r.sites ?? 1, own: !!r.own,
    });
    const rec = getRecords().get(target.id);
    return {
        target: { id: target.id, label: rec?.name || rec?.formula || target.id },
        warning: lostWarning(ex),
        routes: (res?.routes ?? []).map((r: any) => route(r, "cut")),
        transforms: (res?.transforms ?? []).map((r: any) => route(r, "fgi")),
        scanned: res?.scanned ?? 0, ms: res?.ms ?? 0, more: res?.more ?? 0,
        moreTransforms: res?.moreTransforms ?? 0, partial: !!res?.partial,
    };
}
