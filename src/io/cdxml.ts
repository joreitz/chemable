// src/io/cdxml.ts
// Import von ChemDraw-CDXML: Strukturen (Atome, Bindungen, Keile, Ladungen, Abkürzungen wie TBS/OTBS),
// freie Texte, Reaktions- und gebogene Pfeile. Koordinaten werden auf die Chemable-Bindungslänge skaliert.
import { Atom, Bond, Graphic } from "../types";
import { getAtomLabel, getImplicitHydrogens } from "../chemistry";
import { freeAngle } from "../chemistry/electrons";
import elements from "../elements.json";

export interface CdxmlResult { atoms: Atom[]; bonds: Bond[]; graphics: Graphic[]; structures: number; warnings: string[] }

const SYMBOL_BY_Z: Record<number, string> = {};
for (const [sym, d] of Object.entries(elements as Record<string, { atomicNumber: number }>)) SYMBOL_BY_Z[d.atomicNumber] = sym;

const num = (s: string | null | undefined) => (s == null ? NaN : parseFloat(s));
const pt = (s: string | null) => (s ?? "").trim().split(/\s+/).map(Number);
const textOf = (t: Element) => Array.from(t.getElementsByTagName("s")).map(s => s.textContent ?? "").join("");
// Freier Text: ChemDraw-Formatierung je Abschnitt (face-Bits: 32 tief, 64 hoch, 96 = Formel) übernehmen.
// Normaler Text wird vor Chemables automatischer Formel-Formatierung geschützt (unsichtbarer Word Joiner),
// sonst würde aus "DOI: 10.1039/d0cs" ein "d₀cs".
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "(": "₍", ")": "₎" };
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "(": "⁽", ")": "⁾" };
const WJ = "\u2060";
function richTextOf(t: Element): string {
    return Array.from(t.getElementsByTagName("s")).map(s => {
        const txt = s.textContent ?? "", face = parseInt(s.getAttribute("face") ?? "0", 10) || 0;
        if ((face & 96) === 96) return txt;                                   // Formel: Chemable formatiert selbst
        if (face & 32) return txt.split("").map(c => SUB[c] ?? c).join("");
        if (face & 64) return txt.split("").map(c => SUP[c] ?? c).join("");
        return txt.replace(/([A-Za-z\])])(?=\d)/g, "$1" + WJ).replace(/(\d*[+-])$/, WJ + "$1");
    }).join("");
}

// Tiefgestellte/Unicode-Ziffern wieder normalisieren, um Labels vergleichen zu können
const plain = (s: string) => s.replace(/[₀-₉]/g, c => String(c.charCodeAt(0) - 0x2080)).replace(/\s+/g, "");

// Fragmente der Seite einsammeln, aber nicht die inneren Fragmente von Abkürzungen (n > fragment)
function topFragments(el: Element, out: Element[] = []): Element[] {
    for (const c of Array.from(el.children)) {
        if (c.tagName === "fragment") out.push(c);
        else if (c.tagName === "group" || c.tagName === "page") topFragments(c, out);
    }
    return out;
}
function topTexts(el: Element, out: Element[] = []): Element[] {
    for (const c of Array.from(el.children)) {
        if (c.tagName === "t") out.push(c);
        else if (c.tagName === "group" || c.tagName === "page") topTexts(c, out);
    }
    return out;
}

export function parseCdxml(xml: string, targetBondLength: number, nextId: () => number): CdxmlResult {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("not a valid XML file");
    const root = doc.documentElement;
    if (root.tagName !== "CDXML") throw new Error("not a ChemDraw CDXML file");

    const atoms: Atom[] = [], bonds: Bond[] = [], graphics: Graphic[] = [], warnings: string[] = [];
    const idMap = new Map<string, number>();
    const singlets: Atom[] = [];
    const placedSinglet = new Set<Atom>();
    const labelInfo = new Map<number, { text: string; numH: number | null }>();

    // --- Strukturen ---
    const frags = topFragments(root);
    const rawBonds: { b: Element }[] = [];
    let lenSum = 0, lenN = 0;
    const pos = new Map<string, [number, number]>();
    for (const f of frags) {
        for (const n of Array.from(f.children).filter(c => c.tagName === "n")) {
            const type = n.getAttribute("NodeType");
            if (type === "ExternalConnectionPoint") continue;
            const [x, y] = pt(n.getAttribute("p"));
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            const id = nextId();
            idMap.set(n.getAttribute("id")!, id);
            pos.set(n.getAttribute("id")!, [x, y]);
            const t = Array.from(n.children).find(c => c.tagName === "t");
            const text = t ? textOf(t) : "";
            const z = num(n.getAttribute("Element"));
            const atom: Atom = { id, element: Number.isFinite(z) ? (SYMBOL_BY_Z[z] ?? "C") : "C", x, y };
            const charge = num(n.getAttribute("Charge"));
            if (Number.isFinite(charge) && charge) atom.charge = charge;
            // ChemDraw: Singlet = Elektronenpaar (Carben), Doublet = Radikal, Triplet = zwei ungepaarte Elektronen
            const rad = n.getAttribute("Radical");
            if (rad === "Singlet") singlets.push(atom);
            else if (rad === "Triplet") atom.radical = 2;
            else if (rad && rad !== "None") atom.radical = true;
            if (type === "Nickname" || type === "Fragment" || type === "GenericNickname" || type === "Unspecified") {
                // Abkürzung (TBS, OTBS, Ph, R …): als Label übernehmen, keine Valenzprüfung
                atom.element = text && /^[A-Z][a-z]?$/.test(text) && Object.values(SYMBOL_BY_Z).includes(text) ? text : "R";
                atom.customLabel = text || "R";
                if (atom.customLabel.length > 1) atom.alignFirstLetter = true;
            } else if (text) {
                const h = num(n.getAttribute("NumHydrogens"));
                labelInfo.set(id, { text, numH: Number.isFinite(h) ? h : null });
            }
            atoms.push(atom);
        }
        for (const b of Array.from(f.children).filter(c => c.tagName === "b")) rawBonds.push({ b });
    }

    for (const { b } of rawBonds) {
        const B = b.getAttribute("B")!, E = b.getAttribute("E")!;
        let id1 = idMap.get(B), id2 = idMap.get(E);
        if (id1 === undefined || id2 === undefined) continue;
        const order = b.getAttribute("Order") ?? "1";
        const display = b.getAttribute("Display") ?? "";
        let type = order === "2" ? 2 : order === "3" ? 3 : 1;
        if (order === "1.5") { type = 2; warnings.push("aromatic bonds imported as double bonds"); }
        if (type === 1 && /^Wedge(Begin|End)$/.test(display)) type = 5;
        if (type === 1 && /^WedgedHash(Begin|End)$/.test(display)) type = 6;
        if (type === 1 && /^Hash$|^Dash$/.test(display)) type = 6;
        // Chemable: Keil beginnt schmal bei id1
        if (/End$/.test(display)) [id1, id2] = [id2, id1];
        bonds.push({ id1, id2, type });
        const p1 = pos.get(B)!, p2 = pos.get(E)!;
        lenSum += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]); lenN++;
    }

    // Singulett-Carbene: Elektronenpaar an die freieste Stelle (ein Lone-Pair-Symbol weiter unten kann es verschieben)
    for (const a of singlets) a.lonePairs = [freeAngle(a, atoms, bonds)];

    // Wasserstoffe/Beschriftungen: ChemDraws Text gewinnt, wenn Chemable etwas anderes anzeigen würde
    for (const a of atoms) {
        const info = labelInfo.get(a.id);
        if (!info) continue;
        const ours = plain(getAtomLabel(a, bonds, false, true));
        const theirs = plain(info.text);
        const hOk = info.numH === null || info.numH === getImplicitHydrogens(a, bonds) || a.element === "C";
        if (ours !== theirs && plain(getAtomLabel(a, bonds, true, true)) !== theirs || !hOk) {
            a.customLabel = info.text;
            if (info.text.length > 1) a.alignFirstLetter = true;
        }
    }

    // --- Maßstab: mittlere Bindungslänge -> Chemable-Bindungslänge ---
    const docLen = lenN ? lenSum / lenN : num(root.getAttribute("BondLength")) || 14.4;
    const k = targetBondLength / docLen;
    const S = (v: number) => v * k;
    atoms.forEach(a => { a.x = S(a.x); a.y = S(a.y); });

    // --- Ladungssymbole (⊕/⊖), die nur die Ladung eines Atoms darstellen, überspringen ---
    const charged = atoms.filter(a => a.charge);
    for (const g of Array.from(root.getElementsByTagName("graphic"))) {
        if (g.getAttribute("SupersededBy")) continue;
        const type = g.getAttribute("GraphicType");
        const bb = pt(g.getAttribute("BoundingBox")).map(S);
        if (type === "Symbol") {
            const sym = g.getAttribute("SymbolType") ?? "";
            if (sym === "LonePair" || sym === "Electron") {
                // Gezeichnete Elektronen gehören zum nächsten Atom
                const cx = bb.length >= 4 ? (bb[0] + bb[2]) / 2 : bb[0], cy = bb.length >= 4 ? (bb[1] + bb[3]) / 2 : bb[1];
                let owner: Atom | null = null, best = targetBondLength * 0.6;
                for (const a of atoms) {
                    if (a.element === "TEXT") continue;
                    const d = Math.hypot(a.x - cx, a.y - cy);
                    if (d < best) { best = d; owner = a; }
                }
                if (!owner) continue;
                const ang = Math.atan2(cy - owner.y, cx - owner.x);
                if (sym === "Electron") { if (!owner.radical) owner.radical = true; if (owner.radical === true) owner.chargeAngle ??= ang; continue; }
                if (singlets.includes(owner) && !placedSinglet.has(owner)) { owner.lonePairs = [ang]; placedSinglet.add(owner); }
                else owner.lonePairs = [...(owner.lonePairs ?? []), ang];
                continue;
            }
            const sign = /Plus/.test(sym) ? 1 : /Minus/.test(sym) ? -1 : 0;
            const cx = bb[0], cy = bb[1];
            const owner = charged.some(a => Math.sign(a.charge!) === sign && Math.hypot(a.x - cx, a.y - cy) < targetBondLength * 0.9);
            if (sign && !owner) atoms.push({ id: nextId(), element: "TEXT", customLabel: sign > 0 ? "⊕" : "⊖", x: cx, y: cy });
            continue;
        }
        if (type === "Line" && g.getAttribute("ArrowType")) {
            graphics.push(arrowGraphic(nextId(), bb[2], bb[3], bb[0], bb[1], 0));
        } else if (type === "Line") {
            graphics.push({ id: nextId(), kind: "line", x1: bb[0], y1: bb[1], x2: bb[2], y2: bb[3] });
        } else if (type === "Rectangle") {
            graphics.push({ id: nextId(), kind: "box", x1: bb[0], y1: bb[1], x2: bb[2], y2: bb[3] });
        }
    }

    // --- Pfeile (neues <arrow>-Element, auch gebogen) ---
    for (const ar of Array.from(root.getElementsByTagName("arrow"))) {
        const head = pt(ar.getAttribute("Head3D")).map(S), tail = pt(ar.getAttribute("Tail3D")).map(S);
        if (head.length < 2 || tail.length < 2 || head.some(v => !Number.isFinite(v))) continue;
        let bow = 0;
        const ang = Math.abs(num(ar.getAttribute("AngularSize")));
        const c = pt(ar.getAttribute("Center3D")).map(S);
        if (Number.isFinite(ang) && ang > 0 && c.length >= 2) {
            // Bogenmitte bestimmen und daraus die Krümmung des Chemable-Pfeils
            const r = Math.hypot(tail[0] - c[0], tail[1] - c[1]);
            let mx = (tail[0] - c[0]) + (head[0] - c[0]), my = (tail[1] - c[1]) + (head[1] - c[1]);
            const ml = Math.hypot(mx, my) || 1;
            const dir = ang > 180 ? -1 : 1;
            const px = c[0] + dir * mx / ml * r, py = c[1] + dir * my / ml * r;
            const dx = head[0] - tail[0], dy = head[1] - tail[1], l = Math.hypot(dx, dy) || 1;
            bow = 2 * ((px - (tail[0] + head[0]) / 2) * (-dy / l) + (py - (tail[1] + head[1]) / 2) * (dx / l)) / l;
            bow = Math.max(-1.5, Math.min(1.5, bow));
        }
        const both = ar.getAttribute("ArrowheadTail") === "Full";
        const half = /^Half/.test(ar.getAttribute("ArrowheadHead") ?? "");
        const g = arrowGraphic(nextId(), tail[0], tail[1], head[0], head[1], bow);
        // Gebogene Pfeile = Elektronenschiebepfeile (Mechanismen), halbe Spitze = Fishhook
        if (bow) g.kind = half ? "arrow_fishhook" : both ? "arrow_curved_dbl" : "arrow_curved";
        else if (both) g.kind = "arrow_resonance";
        graphics.push(g);
    }

    // --- Freie Texte (Beschriftungen, Bedingungen, Verbindungsnummern) ---
    for (const t of topTexts(root)) {
        const text = richTextOf(t).trim();
        if (!text) continue;
        const bb = pt(t.getAttribute("BoundingBox"));
        let x: number, y: number;
        if (bb.length === 4 && bb.every(Number.isFinite)) { x = (bb[0] + bb[2]) / 2; y = (bb[1] + bb[3]) / 2; }
        else { const p = pt(t.getAttribute("p")); x = p[0]; y = p[1]; }
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        // Mehrzeilige Texte zeilenweise untereinander
        const lines = text.split(/\r?\n/).filter(Boolean);
        const lh = targetBondLength * 0.45;
        lines.forEach((line, i) => atoms.push({ id: nextId(), element: "TEXT", customLabel: line,
            x: S(x), y: S(y) + (i - (lines.length - 1) / 2) * lh }));
    }

    return { atoms, bonds, graphics, structures: frags.length, warnings: [...new Set(warnings)] };
}

function arrowGraphic(id: number, x1: number, y1: number, x2: number, y2: number, bow: number): Graphic {
    return { id, kind: "arrow", x1, y1, x2, y2, bow };
}

// Ergebnis so verschieben, dass seine linke obere Ecke bei (x0, y0) liegt
export function placeAt(r: CdxmlResult, x0: number, y0: number) {
    const xs = [...r.atoms.map(a => a.x), ...r.graphics.flatMap(g => [g.x1, g.x2])];
    const ys = [...r.atoms.map(a => a.y), ...r.graphics.flatMap(g => [g.y1, g.y2])];
    if (!xs.length) return;
    const dx = x0 - Math.min(...xs), dy = y0 - Math.min(...ys);
    r.atoms.forEach(a => { a.x += dx; a.y += dy; });
    r.graphics.forEach(g => { g.x1 += dx; g.x2 += dx; g.y1 += dy; g.y2 += dy; });
}
