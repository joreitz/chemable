// src/ui/fragment-tool.ts
// Fragment-Werkzeug: Bindungen anklicken, um sie als gebrochen zu markieren. Über jedem Bruchstück
// stehen Summenformel, Molmasse und exakte Masse. Die Zeichnung selbst bleibt unangetastet; die
// Schnitte verschwinden, sobald ein anderes Werkzeug gewählt wird.
import { Bond } from "../types";
import { state } from "../state";
import { getBondAtCoords } from "../geometry";
import { canCut, bondKey, fragmentsOfCuts, CutMode } from "../chemistry/fragments";
import { getLive } from "../chemistry/structures";
import { labelsBottom } from "./name-overlay";

const CUT_COLOR = "#dc2626";
const FORMULA_COLOR = "#374151";
const MASS_COLOR = "#8e98a8";

const cuts = new Set<string>();
let mode: CutMode = "radical";
let flipped = false;

export const cutMode = () => mode;
export const cutsFlipped = () => flipped;
export const hasCuts = () => cuts.size > 0;
export function setCutMode(m: CutMode) { mode = m; }
export function flipCuts() { flipped = !flipped; }
export function clearCuts() { cuts.clear(); flipped = false; }

// Klick auf eine Bindung: Schnitt setzen oder zurücknehmen. true = Bindung getroffen
export function fragmentClick(x: number, y: number, tolerance: number): boolean {
    const b = getBondAtCoords(x, y, state.getBonds(), state.getAtoms(), tolerance);
    if (!b || !canCut(b)) return false;
    const k = bondKey(b);
    if (!cuts.delete(k)) cuts.add(k);
    return true;
}

// Schnitte an Bindungen, die es nicht mehr gibt (Rückgängig, Löschen), vergessen
function prune(bonds: Bond[]) {
    if (!cuts.size) return;
    const live = new Set<string>();
    for (const b of bonds) if (canCut(b)) live.add(bondKey(b));
    for (const k of [...cuts]) if (!live.has(k)) cuts.delete(k);
}

export function drawFragmentOverlay(ctx: CanvasRenderingContext2D, o: { zoom: number; panX: number; panY: number; fontSize: number; fontFamily: string }) {
    const bonds = state.getBonds();
    prune(bonds);
    if (!cuts.size) return;
    const atoms = state.getAtoms();
    const frags = fragmentsOfCuts(atoms, bonds, cuts, mode, flipped);

    ctx.save();
    ctx.setTransform(o.zoom, 0, 0, o.zoom, o.panX, o.panY);

    // Schnittmarke: zwei kurze Striche quer über die Bindungsmitte
    const byId = new Map(atoms.map(a => [a.id, a] as const));
    ctx.strokeStyle = CUT_COLOR;
    ctx.lineWidth = Math.max(1.2, o.fontSize * 0.07);
    ctx.lineCap = "round";
    const half = o.fontSize * 0.4, gap = o.fontSize * 0.17;
    for (const b of bonds) {
        if (!cuts.has(bondKey(b))) continue;
        const p = byId.get(b.id1), q = byId.get(b.id2);
        if (!p || !q) continue;
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;    // längs der Bindung
        const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        for (const s of [-1, 1]) {
            const cx = mx + ux * gap * s, cy = my + uy * gap * s;
            ctx.beginPath();
            ctx.moveTo(cx + uy * half, cy - ux * half);
            ctx.lineTo(cx - uy * half, cy + ux * half);
            ctx.stroke();
        }
    }

    // Beschriftung über jedem Bruchstück (die Strukturnamen stehen darunter)
    const size = o.fontSize * 0.55;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const height = size * 2.4;
    // Oberkante des ganzen Moleküls: Die Schilder stehen darüber, damit keines auf der Zeichnung liegt.
    const molOf = new Map<number, string>(atoms.map(a => [a.id, a.mol ?? ""] as [number, string]));
    const top = new Map<string, number>();
    for (const f of frags) {
        const m = molOf.get(f.atomIds[0]) ?? "";
        top.set(m, Math.min(top.get(m) ?? Infinity, f.minY));
    }
    // Steht das Molekül oben am Bildrand, ist über ihm kein Platz: dann stehen die Schilder unter der
    // Struktur, unter Namen und IUPAC-Name, und rücken nach unten statt nach oben.
    const live = getLive();
    const count = new Map<string, number>();
    for (const f of frags) { const m = molOf.get(f.atomIds[0]) ?? ""; count.set(m, (count.get(m) ?? 0) + 1); }
    const box = visibleBox(ctx, o);
    const under = new Map<string, number>();            // Molekül -> Höhe, ab der es unten weitergeht
    for (const [m, n] of count) {
        const over = top.get(m) ?? 0;
        const need = n * height + size * 1.2;
        if (over - need >= box.y0) continue;            // oben ist Platz: alles bleibt, wie es war
        const s = live.find(q => q.id === m);
        const start = (s ? labelsBottom(s, ctx, o.fontSize, o.fontFamily) : over) + height;
        if (box.y1 - start >= need - height || box.y1 - start > over - box.y0) under.set(m, start);
    }

    const labels = frags.map(f => {
        const mass = [
            f.mw != null ? `${f.mw.toFixed(2)} g/mol` : "M n/a",
            f.exact != null ? `exact ${f.exact.toFixed(4)}` : "",
        ].filter(Boolean).join(" · ");
        ctx.font = `${size}px ${o.fontFamily}`;
        const w1 = ctx.measureText(f.formula).width;
        ctx.font = `${size * 0.88}px ${o.fontFamily}`;
        const mol = molOf.get(f.atomIds[0]) ?? "";
        const over = top.get(mol) ?? f.minY;
        const below = under.get(mol);
        const w = Math.max(w1, ctx.measureText(mass).width);
        const cx = (f.minX + f.maxX) / 2;
        // Am Rand der Zeichenfläche rutscht der Text nach innen, der Strich bleibt am Bruchstück
        const tx = Math.min(Math.max(cx, box.x0 + w / 2), Math.max(box.x0 + w / 2, box.x1 - w / 2));
        return { f, mass, over, below: below != null, w, cx, tx, y: below ?? over - o.fontSize * 0.75 };
    });
    // Zwei Bruchstücke nebeneinander (ein zweimal geschnittener Ring) hätten ihre Schilder übereinander:
    // das erste bleibt liegen, die anderen rücken weg und bekommen eine Linie zu ihrem Stück.
    labels.sort((a, b) => (a.below ? a.y - b.y : b.y - a.y));
    const placed: typeof labels = [];
    for (const l of labels) {
        for (let guard = 0; guard < 40; guard++) {
            // Alle Treffer auf einmal, und eine Haaresbreite Spiel: sonst gilt ein Schild, das genau eine
            // Zeile entfernt steht, durch die Rundung wieder als Treffer und das nächste landet darauf.
            const hits = placed.filter(p => Math.abs(p.tx - l.tx) < (p.w + l.w) / 2 + size * 0.5
                                         && Math.abs(p.y - l.y) < height - 0.01);
            if (!hits.length) break;
            const ys = hits.map(p => p.y);
            l.y = l.below ? Math.max(...ys) + height : Math.min(...ys) - height;
        }
        placed.push(l);
    }
    for (const l of placed) {
        // verschoben oder unter der Struktur: zeigen, wozu das Schild gehört
        const far = l.below ? l.y - height - size : l.y + size * 0.3;
        const at = l.below ? l.f.maxY + o.fontSize * 0.35 : l.over - o.fontSize * 0.35;
        if (l.below || l.y < l.over - o.fontSize * 1.1) {
            ctx.strokeStyle = MASS_COLOR;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = Math.max(0.6, o.fontSize * 0.025);
            ctx.beginPath();
            ctx.moveTo(l.tx, far);
            ctx.lineTo(l.cx, at);
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        ctx.font = `${size * 0.88}px ${o.fontFamily}`;
        ctx.fillStyle = MASS_COLOR;
        ctx.fillText(l.mass, l.tx, l.y);
        ctx.font = `${size}px ${o.fontFamily}`;
        ctx.fillStyle = FORMULA_COLOR;
        ctx.fillText(l.f.formula, l.tx, l.y - size * 1.15);
    }
    ctx.restore();
}

// Der Teil der Zeichenfläche, den man wirklich sieht: die angedockten Leisten liegen darüber.
// In Weltkoordinaten, damit die Schilder darin bleiben.
function visibleBox(ctx: CanvasRenderingContext2D, o: { zoom: number; panX: number; panY: number; fontSize: number }) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    const k = w / Math.max(1, window.innerWidth);        // Oberflächen-Zoom: CSS-Pixel -> Leinwand
    let x0 = 0, y0 = 0, x1 = w, y1 = h;
    for (const id of ["menubar", "toolbar", "side-panel"]) {
        const el = document.getElementById(id);
        if (!el || !el.offsetWidth || !el.offsetHeight || getComputedStyle(el).display === "none") continue;
        const r = el.getBoundingClientRect();
        if (r.width > r.height) {                        // quer: oben oder unten angedockt
            if (r.top < window.innerHeight / 2) y0 = Math.max(y0, r.bottom * k);
            else y1 = Math.min(y1, r.top * k);
        } else {                                         // hochkant: links oder rechts
            if (r.left < window.innerWidth / 2) x0 = Math.max(x0, r.right * k);
            else x1 = Math.min(x1, r.left * k);
        }
    }
    const m = o.fontSize * 0.4 * o.zoom;
    return { x0: (x0 + m - o.panX) / o.zoom, x1: (x1 - m - o.panX) / o.zoom,
             y0: (y0 + m - o.panY) / o.zoom, y1: (y1 - m - o.panY) / o.zoom };
}
