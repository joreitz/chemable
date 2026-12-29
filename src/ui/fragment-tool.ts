// src/ui/fragment-tool.ts
// Fragment-Werkzeug: Bindungen anklicken, um sie als gebrochen zu markieren. Über jedem Bruchstück
// stehen Summenformel, Molmasse und exakte Masse. Die Zeichnung selbst bleibt unangetastet; die
// Schnitte verschwinden, sobald ein anderes Werkzeug gewählt wird.
import { Bond } from "../types";
import { state } from "../state";
import { getBondAtCoords } from "../geometry";
import { canCut, bondKey, fragmentsOfCuts, CutMode } from "../chemistry/fragments";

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
    const labels = frags.map(f => {
        const mass = [
            f.mw != null ? `${f.mw.toFixed(2)} g/mol` : "M n/a",
            f.exact != null ? `exact ${f.exact.toFixed(4)}` : "",
        ].filter(Boolean).join(" · ");
        ctx.font = `${size}px ${o.fontFamily}`;
        const w1 = ctx.measureText(f.formula).width;
        ctx.font = `${size * 0.88}px ${o.fontFamily}`;
        const over = top.get(molOf.get(f.atomIds[0]) ?? "") ?? f.minY;
        return { f, mass, over, w: Math.max(w1, ctx.measureText(mass).width), cx: (f.minX + f.maxX) / 2, y: over - o.fontSize * 0.75 };
    });
    // Zwei Bruchstücke nebeneinander (ein zweimal geschnittener Ring) hätten ihre Schilder übereinander:
    // das unterste bleibt liegen, die anderen rücken nach oben und bekommen eine Linie zu ihrem Stück.
    labels.sort((a, b) => b.y - a.y);
    const placed: typeof labels = [];
    for (const l of labels) {
        for (let guard = 0; guard < 20; guard++) {
            const hit = placed.find(p => Math.abs(p.cx - l.cx) < (p.w + l.w) / 2 + size * 0.5 && Math.abs(p.y - l.y) < height);
            if (!hit) break;
            l.y = hit.y - height;
        }
        placed.push(l);
    }
    for (const l of placed) {
        if (l.y < l.over - o.fontSize * 1.1) {          // verschoben: zeigen, wozu das Schild gehört
            ctx.strokeStyle = MASS_COLOR;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = Math.max(0.6, o.fontSize * 0.025);
            ctx.beginPath();
            ctx.moveTo(l.cx, l.y + size * 0.3);
            ctx.lineTo(l.cx, l.over - o.fontSize * 0.35);
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        ctx.font = `${size * 0.88}px ${o.fontFamily}`;
        ctx.fillStyle = MASS_COLOR;
        ctx.fillText(l.mass, l.cx, l.y);
        ctx.font = `${size}px ${o.fontFamily}`;
        ctx.fillStyle = FORMULA_COLOR;
        ctx.fillText(l.f.formula, l.cx, l.y - size * 1.15);
    }
    ctx.restore();
}
