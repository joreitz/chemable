// src/chemistry/reaction-detect.ts
// "Autodetect" für Ansatztabellen: liest aus der Zeichnung, was links vom Reaktionspfeil steht (Edukte),
// rechts davon (Produkte), über/unter ihm (gezeichnete Reagenzien) und den Text am Pfeil
// ("n-BuLi (1.1 eq), THF (0.2 M), −78 °C, 2 h") als Reagenz-, Katalysator- und Lösungsmittelzeilen.
import { Atom, Bond, Graphic } from "../types";
import { state } from "../state";
import { getLive, syncStructures, LiveStructure } from "./structures";
import { findReagent } from "./reagents";
import type { Role } from "../io/tables";

export interface ParsedItem { name: string; role: Role; equiv?: number; c?: number; cRxn?: number; note?: string }
export interface Detection {
    structures: { s: LiveStructure; role: Role }[];
    items: ParsedItem[];             // aus dem Text am Pfeil
    conditions: string[];            // Temperatur, Zeit, Atmosphäre …
    arrows: number;                  // gefundene Reaktionspfeile
    ambiguous?: boolean;             // mehrere Pfeile, keiner markiert: nicht raten
}

interface Seg { x1: number; y1: number; x2: number; y2: number; selected: boolean }
const REACTION_ARROWS = new Set(["arrow", "arrow_dashed", "arrow_equilibrium"]);

function findArrows(atoms: Atom[], bonds: Bond[], graphics: Graphic[], selAtoms: Set<number>, selGraphics: Set<number>): Seg[] {
    const segs: Seg[] = graphics.filter(g => REACTION_ARROWS.has(g.kind))
        .map(g => ({ x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2, selected: selGraphics.has(g.id) }));
    // Ältere Pfeile: Bindung Typ 4 zwischen zwei Hilfspunkten
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    for (const b of bonds) {
        if (b.type !== 4) continue;
        const p = byId.get(b.id1), q = byId.get(b.id2);
        if (p && q) segs.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, selected: selAtoms.has(p.id) || selAtoms.has(q.id) });
    }
    return segs.filter(s => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 5);
}

// Lage eines Punkts relativ zum Pfeil: t = 0 am Anfang, 1 an der Spitze; s = seitlicher Abstand
function frame(a: Seg) {
    const dx = a.x2 - a.x1, dy = a.y2 - a.y1, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    return { L, at: (x: number, y: number) => ({ t: ((x - a.x1) * ux + (y - a.y1) * uy) / L, s: (x - a.x1) * -uy + (y - a.y1) * ux }),
             // Ausdehnung eines Rechtecks quer zum Pfeil
             across: (w: number, h: number) => Math.abs(w * uy) + Math.abs(h * ux) };
}

export function detectReaction(): Detection {
    syncStructures();
    const atoms = state.getAtoms(), bonds = state.getBonds(), graphics = state.getGraphics();
    const selAtoms = state.getSelectedAtomIds(), selGraphics = state.getSelectedGraphicIds();
    const hasSel = selAtoms.size > 0;
    let structs = getLive();
    if (hasSel) structs = structs.filter(s => s.atomIds.some(id => selAtoms.has(id)));
    const texts = atoms.filter(a => a.element === "TEXT" && (a.customLabel ?? "").trim() && (!hasSel || selAtoms.has(a.id)));

    const arrows = findArrows(atoms, bonds, graphics, selAtoms, selGraphics);
    const out: Detection = { structures: [], items: [], conditions: [], arrows: arrows.length };
    if (!arrows.length) {
        // Kein Pfeil: alles als Edukt, von links nach rechts
        out.structures = [...structs].sort((a, b) => a.minX - b.minX).map(s => ({ s, role: "reactant" as Role }));
        return out;
    }

    // Welcher Pfeil: ausgewählter > der nächste zur Auswahl. Mehrere Pfeile ohne Auswahl: nicht raten,
    // sonst landen Strukturen anderer Stufen in der Tabelle
    const mid = (a: Seg) => ({ x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2 });
    let arrow = arrows.find(a => a.selected);
    if (!arrow && !hasSel && arrows.length > 1) { out.ambiguous = true; return out; }
    if (!arrow && hasSel && structs.length) {
        const cx = structs.reduce((v, s) => v + (s.minX + s.maxX) / 2, 0) / structs.length;
        const cy = structs.reduce((v, s) => v + (s.minY + s.maxY) / 2, 0) / structs.length;
        arrow = [...arrows].sort((a, b) => Math.hypot(mid(a).x - cx, mid(a).y - cy) - Math.hypot(mid(b).x - cx, mid(b).y - cy))[0];
    }
    arrow ??= arrows[0];
    const f = frame(arrow);
    const others = arrows.filter(a => a !== arrow).map(a => f.at(mid(a).x, mid(a).y));

    for (const s of structs) {
        const p = f.at((s.minX + s.maxX) / 2, (s.minY + s.maxY) / 2);
        const half = f.across(s.maxX - s.minX, s.maxY - s.minY) / 2;
        let role: Role | null = null;
        if (p.t >= 0 && p.t <= 1) role = Math.abs(p.s) <= half + 160 ? "reagent" : null;      // über/unter dem Pfeil
        else if (Math.abs(p.s) <= half + 90) {
            // Liegt ein anderer Pfeil dazwischen, gehört die Struktur zu einem anderen Schritt
            const blocked = others.some(o => Math.abs(o.s) < 90 && (p.t < 0 ? o.t > p.t && o.t < 0 : o.t > 1 && o.t < p.t));
            if (!blocked) role = p.t < 0 ? "reactant" : "product";
        }
        if (role) out.structures.push({ s, role });
    }
    const order: Record<string, number> = { reactant: 0, reagent: 1, product: 2 };
    out.structures.sort((a, b) => order[a.role] - order[b.role] || a.s.minX - b.s.minX);

    // Text am Pfeil, von oben nach unten
    const near = texts.map(a => ({ a, p: f.at(a.x, a.y) }))
        .filter(({ p }) => p.t > -0.2 && p.t < 1.2 && Math.abs(p.s) < 140)
        .sort((x, y) => x.a.y - y.a.y || x.a.x - y.a.x);
    for (const { a } of near) {
        const r = parseConditions(plain(a.customLabel ?? ""));
        out.items.push(...r.items); out.conditions.push(...r.conditions);
    }
    return out;
}

const plain = (s: string) => s.replace(/⁠/g, "").replace(/_\((.*?)\)/g, "$1").replace(/\^\((.*?)\)/g, "$1");

// --- Text am Pfeil zerlegen ---
const NUM = String.raw`(?<![\w.])(\d+(?:[.,]\d+)?)`;      // Zahl, die nicht Teil eines Namens ist (Et3N)
const num = (s: string) => parseFloat(s.replace(",", "."));
const CONDITION = [
    /^[-−–]?\s*\d+(?:[.,]\d+)?\s*°\s*C?$/i,                       // −78 °C, 0 °C
    /°\s*C\b/i,                                                // 0 °C → rt, −78 °C to rt
    /^(rt|r\.t\.|room temp(erature)?|reflux|Δ|hν|hv|overnight|o\.n\.|microwave|µw|mw|sonication|dark)$/i,
    /^\d+(?:[.,]\d+)?\s*(h|hr|hrs|hours?|min|mins|minutes?|d|days?|s|sec)$/i,   // 2 h, 30 min
    /^(Ar|argon|N2|nitrogen|air|O2 \(?balloon\)?|H2 \(?balloon\)?)$/i,
    /^\d+(?:[.,]\d+)?\s*(bar|atm|psi)$/i,
    /^\d+(?:[.,]\d+)?\s*%$/,                                   // Ausbeute unter dem Pfeil
    /^(then|dann)$/i,
];

export function parseConditions(text: string): { items: ParsedItem[]; conditions: string[] } {
    const items: ParsedItem[] = [], conditions: string[] = [];
    // Trennen an Zeilenumbruch, Semikolon und Komma – aber nicht in "1,4-Dioxan" oder innerhalb von Klammern
    const parts: string[] = [];
    let depth = 0, cur = "";
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === "(" || ch === "[") depth++;
        if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        const split = depth === 0 && (ch === "\n" || ch === ";" || (ch === "," && !/\d/.test(text[i + 1] ?? "")));
        if (split) { parts.push(cur); cur = ""; } else cur += ch;
    }
    parts.push(cur);

    for (let raw of parts) {
        // Nummerierte Schritte "1)", "ii)", "a)" weglassen
        raw = raw.trim().replace(/^(\d+|[ivx]+|[a-h])\)\s*/i, "").trim();
        if (!raw) continue;
        if (CONDITION.some(re => re.test(raw))) { conditions.push(raw); continue; }
        // Lösungsmittelgemisch "THF/H2O (4:1)"
        const mix = raw.replace(/\(\s*\d+\s*:\s*\d+(\s*:\s*\d+)?\s*\)/, "").trim();
        if (mix.includes("/") && mix.split("/").every(p => findReagent(p.trim())?.solvent)) {
            const ratio = raw.match(/\(\s*\d+\s*:\s*\d+(\s*:\s*\d+)?\s*\)/)?.[0];
            for (const p of mix.split("/")) items.push({ name: findReagent(p.trim())!.name, role: "solvent", note: ratio ? `${mix} ${ratio}` : undefined });
            continue;
        }
        const item: ParsedItem = { name: "", role: "reagent" };
        let rest = raw, extra: string[] = [];
        const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
            const m = rest.match(re); if (m) { fn(m); rest = rest.replace(m[0], " "); }
        };
        take(new RegExp(String.raw`${NUM}\s*mol\s*%`, "i"), m => { item.equiv = num(m[1]) / 100; item.role = "catalyst"; });
        take(new RegExp(String.raw`${NUM}\s*(?:equiv|eq|äq|Äq)\.?`, "i"), m => { item.equiv = num(m[1]); });
        take(new RegExp(String.raw`${NUM}\s*(?:M|mol\s*/\s*L|N)\b(?:\s+in\s+([A-Za-z][\w\-]*))?`), m => { item.c = num(m[1]); if (m[2]) extra.push(`${m[1]} M in ${m[2]}`); });
        take(/\b(cat|kat|catalytic)\b\.?/i, () => { item.role = "catalyst"; });
        // Frei stehende Klammern (z. B. Reinheit) als Notiz, leere weg – "Pd(PPh3)4" bleibt ganz
        rest = rest.replace(/(^|\s)\(([^()]*)\)/g, (_, pre: string, inner: string) => { const t = inner.replace(/[,;\s]+/g, " ").trim(); if (t) extra.push(t); return pre + " "; });
        item.name = rest.replace(/(?<!\d)[,;]+|[,;]+(?!\d)/g, " ").replace(/\s+/g, " ").trim().replace(/^[+&]\s*|\s*[+&]$/g, "");
        if (!item.name) { if (raw) conditions.push(raw); continue; }
        const known = findReagent(item.name);
        if (known) item.name = known.name;
        // Lösungsmittel – außer mit Äquivalenten, dann ist es ein Reagenz ("DMSO (3 eq)" bei der Swern-Oxidation)
        if (known?.solvent && item.equiv == null) {
            item.role = "solvent";
            if (item.c != null) { item.cRxn = item.c; item.c = undefined; }     // "THF (0.2 M)" = Reaktionskonzentration
            item.equiv = undefined;
        }
        if (extra.length) item.note = extra.join(", ");
        items.push(item);
    }
    return { items, conditions };
}
