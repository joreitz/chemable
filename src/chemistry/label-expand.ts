// src/chemistry/label-expand.ts
// Beschriftungen ausschreiben, bevor eine Struktur an die Engine geht.
//
// Im SMILES steht nur das Element unter dem Atom: aus "OTBS" wird ein nacktes O, also ein freier Alkohol, und
// ein Atom, das Chemable als Platzhalter trägt ("R" mit der Beschriftung OMe), wird zu "[R]" - das liest RDKit
// gar nicht erst. "Name reaction" und "Suggest precursors" rechneten damit am falschen Molekül oder brachen ab.
// Hier wird jede Beschriftung, die eine bekannte Gruppe ist, in echte Atome aufgelöst: dieselbe Tabelle wie beim
// IUPAC-Namen (Me, OMe, Boc, Ts, TBS, CO2Et …) und dazu die eigenen Reste aus dem Residues-Ordner.
//
// Die neuen Atome gibt es nur für die Rechnung, nicht in der Zeichnung: sie bekommen frische IDs, und die
// Oberfläche erfährt über "phantom", welche Atome nicht zum Markieren taugen. Das erste Atom eines Fragments
// behält die ID des beschrifteten Atoms, damit Bindungen und Markierung weiter stimmen.
import { Atom, Bond } from "../types";
import { labelSmiles, parseFrag } from "./iupac/graph";
import { getResidues } from "./residues";
import { cleanLabel, ATOMIC_MASS } from "./formula";
import { isAttachStub } from "../geometry";
import { flipLabel } from "./label-flip";

export interface Expansion {
    atoms: Atom[];
    bonds: Bond[];
    phantom: Set<number>;     // Atome, die es in der Zeichnung nicht gibt
    placeholders: string[];   // R, Ar, X …: ohne Struktur, die Engine kann nichts damit anfangen
    lost: string[];           // Beschriftung auf einem echten Atom, die niemand kennt: sie fehlt im SMILES
}

/** Label wie "OMe", "Ph", "OTf": Atome und Bindungen des Fragments, Anknüpfungsatom zuerst. */
function fragmentFor(label: string): { els: string[]; bonds: [number, number, number][] } | null {
    const smi = labelSmiles(label);
    const frag = smi ? parseFrag(smi) : null;
    if (frag) return frag;
    // eigene Reste: Zeichnung mit dem Anknüpfungsatom an erster Stelle
    let res;
    try { res = getResidues().find(r => !r.ligand && r.names.includes(label)); } catch { res = undefined; }
    if (!res) return null;
    const idx = new Map(res.atoms.map((a, i) => [a.id, i] as const));
    const order = (b: Bond) => (b.type === 2 ? 2 : b.type === 3 ? 3 : 1);
    return {
        els: res.atoms.map(a => a.element),
        bonds: res.bonds.filter(b => idx.has(b.id1) && idx.has(b.id2))
            .map(b => [idx.get(b.id1)!, idx.get(b.id2)!, order(b)] as [number, number, number]),
    };
}

// Zeichen, die für "irgendein Rest" stehen (wie in parseLabel): sie haben keine Struktur
const PLACEHOLDER = /^(R\d*'*|Ar|Het|X|Y|Nu|E|L|M)$/;

/** Eine Beschriftung, die nur ein Element meint ("I", "Br", "NH2" auf einem Trägeratom). */
function elementOf(label: string): string | null {
    const m = /^([A-Z][a-z]?)(?:H\d*)?$/.exec(label);
    return m && ATOMIC_MASS[m[1]] ? m[1] : null;
}

/** Struktur für die Engine vorbereiten. atoms/bonds bleiben unangetastet. */
export function expandForEngine(atoms: Atom[], bonds: Bond[]): Expansion {
    let next = atoms.reduce((m, a) => Math.max(m, a.id), 0) + 1;
    const out: Atom[] = [], extra: Bond[] = [], phantom = new Set<number>();
    const placeholders: string[] = [], lost: string[] = [];
    const note = (list: string[], s: string) => { if (s && !list.includes(s)) list.push(s); };

    for (const a of atoms) {
        if (a.element === "TEXT" || a.element === "DUMMY" || isAttachStub(a.id, bonds)) { out.push(a); continue; }
        // "TBSO" ist dasselbe wie "OTBS": beide Schreibrichtungen probieren (wie beim IUPAC-Namen)
        const label = a.customLabel ? cleanLabel(a.customLabel) : "";
        const flipped = a.customLabel ? cleanLabel(flipLabel(a.customLabel)) : "";
        const carrier = !ATOMIC_MASS[a.element];            // Trägeratom eines Labels ("R")
        if (!label) {
            if (carrier) note(placeholders, a.element);
            out.push(a);
            continue;
        }
        if (label === a.element) { out.push(a); continue; }

        const el = elementOf(label);
        if (el) { out.push({ ...a, element: el, customLabel: undefined }); continue; }

        const frag = fragmentFor(label) ?? (flipped !== label ? fragmentFor(flipped) : null);
        if (!frag || !frag.els.length) {
            // "R", "Ar" und ein Trägeratom haben keine Struktur; sonst fehlt die Beschriftung nur im SMILES
            note(carrier || PLACEHOLDER.test(label) ? placeholders : lost, label);
            out.push(a);
            continue;
        }
        const ids = frag.els.map((_, k) => (k === 0 ? a.id : next++));
        frag.els.forEach((e, k) => {
            if (k > 0) phantom.add(ids[k]);
            out.push(k === 0
                ? { ...a, element: e, customLabel: undefined }
                : { id: ids[k], element: e, x: a.x, y: a.y, mol: a.mol });
        });
        for (const [i, j, o] of frag.bonds) extra.push({ id1: ids[i], id2: ids[j], type: o });
    }
    return { atoms: out, bonds: [...bonds, ...extra], phantom, placeholders, lost };
}

const list = (xs: string[], max = 3) =>
    xs.slice(0, max).join(", ") + (xs.length > max ? ` and ${xs.length - max} more` : "");

/** Satz für die Oberfläche, wenn etwas ohne Struktur übrig bleibt - sonst leer. */
export function placeholderMessage(e: Expansion, what: string): string {
    if (!e.placeholders.length) return "";
    return `${list(e.placeholders)} ${e.placeholders.length === 1 ? "is a placeholder" : "are placeholders"} without a structure, ` +
        `so ${what} cannot be read. Draw the group out, save it as a residue, or work on a piece without it.`;
}

/** Hinweis, dass eine unbekannte Beschriftung im SMILES fehlt - sonst leer. */
export function lostWarning(e: Expansion): string {
    if (!e.lost.length) return "";
    return `${list(e.lost)} ${e.lost.length === 1 ? "is" : "are"} not a group Chemable knows, so ${e.lost.length === 1 ? "it is" : "they are"} ` +
        `read as the plain atom underneath – check the result.`;
}
