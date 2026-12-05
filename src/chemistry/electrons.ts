// src/chemistry/electrons.ts
// Freie Elektronenpaare und Radikale: Einfluss auf die Valenz (→ implizite H, Summenformel, M)
// und die Lage der Punkte beim Zeichnen.
//
// Regel: gezeichnete Elektronenpaare zählen nur, soweit sie über die normalen eines Elements hinausgehen.
// O mit 2 gezeichneten Paaren bleibt O; C mit einem Paar ist ein Carben (2 Bindungen frei weniger),
// N mit zwei Paaren ein Nitren. Jedes Radikal-Elektron kostet eine Bindung.
import { Atom, Bond } from "../types";

// Valenzelektronen der Hauptgruppen-Elemente; andere Elemente (Metalle) bleiben unberührt
const VALENCE_ELECTRONS: Record<string, number> = {
    H: 1, Li: 1, Na: 1, K: 1, Be: 2, Mg: 2, B: 3, Al: 3, Ga: 3, C: 4, Si: 4, Ge: 4, Sn: 4,
    N: 5, P: 5, As: 5, Sb: 5, O: 6, S: 6, Se: 6, Te: 6, F: 7, Cl: 7, Br: 7, I: 7,
};

export const radicalCount = (a: Atom): number => a.radical === true ? 1 : typeof a.radical === "number" ? a.radical : 0;
// Radikal-Werkzeug: keins → 1 → 2 → keins (rückwärts mit Rechtsklick)
export function cycleRadical(a: Atom, dir = 1) {
    const n = (radicalCount(a) + dir + 3) % 3;
    a.radical = n === 0 ? undefined : n === 1 ? true : 2;
}

// Elektronenpaar-Werkzeug. angle = Richtung des Klicks (null = automatisch freie Stelle).
// Gibt den Index des neuen/verschobenen Paars zurück, oder -1, wenn eines entfernt wurde.
export function toggleLonePair(a: Atom, atoms: Atom[], bonds: Bond[], angle: number | null, remove = false): number {
    const lps = a.lonePairs ? [...a.lonePairs] : [];
    const diff = (p: number, q: number) => Math.abs(Math.atan2(Math.sin(p - q), Math.cos(p - q)));
    let idx = -1;
    if (remove) {
        if (lps.length) {
            const ref = angle ?? lps[lps.length - 1];
            let best = 0; lps.forEach((p, i) => { if (diff(p, ref) < diff(lps[best], ref)) best = i; });
            lps.splice(best, 1);
        }
    } else {
        const near = angle === null ? -1 : lps.findIndex(p => diff(p, angle) < 0.45);
        if (near >= 0) lps.splice(near, 1);
        else { lps.push(angle ?? freeAngle(a, atoms, bonds)); idx = lps.length - 1; }
    }
    a.lonePairs = lps.length ? lps : undefined;
    return idx;
}

export const lonePairCount = (a: Atom): number => a.lonePairs?.length ?? 0;

// Valenz nach Abzug von Radikalen und zusätzlichen Elektronenpaaren
export function electronAdjustedValence(a: Atom, valence: number): number {
    let v = valence - radicalCount(a);
    const ve = VALENCE_ELECTRONS[a.element];
    const lp = lonePairCount(a);
    if (ve !== undefined && lp) {
        const normal = Math.max(0, Math.floor((ve - (a.charge || 0) - valence) / 2));
        v -= 2 * Math.max(0, lp - normal);
    }
    return v;
}

// Richtung mit dem meisten Platz um ein Atom (Bindungen, vorhandene Paare, H-Beschriftung)
export function freeAngle(a: Atom, atoms: Atom[], bonds: Bond[], extra: number[] = []): number {
    const used: number[] = [...extra, ...(a.lonePairs ?? [])];
    for (const b of bonds) {
        if (b.id1 !== a.id && b.id2 !== a.id) continue;
        const o = atoms.find(q => q.id === (b.id1 === a.id ? b.id2 : b.id1));
        if (o) used.push(Math.atan2(o.y - a.y, o.x - a.x));
    }
    if (!used.length) return -Math.PI / 2;
    const s = used.map(x => (x % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)).sort((p, q) => p - q);
    let best = -1, at = 0;
    for (let i = 0; i < s.length; i++) {
        const next = i + 1 < s.length ? s[i + 1] : s[0] + 2 * Math.PI;
        if (next - s[i] > best) { best = next - s[i]; at = s[i] + best / 2; }
    }
    return at;
}

export interface Dot { x: number; y: number; r: number }

// Punkte eines Elektronenpaars (zwei nebeneinander, quer zur Richtung)
export function pairDots(cx: number, cy: number, angle: number, rx: number, ry: number, fs: number, spread = 0.3): Dot[] {
    const px = cx + Math.cos(angle) * rx, py = cy + Math.sin(angle) * ry;
    const nx = -Math.sin(angle), ny = Math.cos(angle), h = fs * spread / 2;
    const r = Math.max(1.6, fs * 0.1);
    return [{ x: px + nx * h, y: py + ny * h, r }, { x: px - nx * h, y: py - ny * h, r }];
}

// Alle Elektronenpaar-Punkte eines Atoms. cx/cy = Mitte des Elementsymbols.
export function lonePairDots(a: Atom, cx: number, cy: number, hidden: boolean, bgRadiusX: number, bgRadiusY: number, fs: number): Dot[] {
    if (!a.lonePairs?.length) return [];
    const rx = hidden ? fs * 0.42 : bgRadiusX * 0.95, ry = hidden ? fs * 0.42 : bgRadiusY * 0.92;
    return a.lonePairs.flatMap(ang => pairDots(cx, cy, ang, rx, ry, fs));
}
