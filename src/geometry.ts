import { Atom, Bond } from "./types";

export function getDistance(x1: number, y1: number, x2: number, y2: number): number {
    return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
}

export function getAngle(from: { x: number, y: number }, to: { x: number, y: number }): number {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    return Math.atan2(dy, dx);
}

// Findet ein Atom in der Nähe von (x,y)
export function findAtomNearPosition(x: number, y: number, atoms: Atom[], tolerance: number, excludeId: number = -1): Atom | null {
    for (const atom of atoms) {
        if (atom.id === excludeId) continue;
        if (getDistance(atom.x, atom.y, x, y) < tolerance) {
            return atom;
        }
    }
    return null;
}

// Prüft, ob ein Klick auf einer Bindung war
// --- Gekrümmte Einfachbindungen (quadratische Bézierkurve) ---
export const isCurvedBond = (b: Bond) => b.type === 1 && !!b.bow;

// Kontrollpunkt + an den Labels (r1/r2) gekürzte Endpunkte entlang der Kurventangente
export function curvedBondPath(x1: number, y1: number, x2: number, y2: number, bow: number, r1 = 0, r2 = 0) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const cx = (x1 + x2) / 2 - dy / len * bow * len, cy = (y1 + y2) / 2 + dx / len * bow * len;
    const d1 = Math.hypot(cx - x1, cy - y1) || 1, d2 = Math.hypot(cx - x2, cy - y2) || 1;
    return { sx: x1 + (cx - x1) / d1 * r1, sy: y1 + (cy - y1) / d1 * r1, cx, cy,
             ex: x2 + (cx - x2) / d2 * r2, ey: y2 + (cy - y2) / d2 * r2 };
}

// Krümmung so wählen, dass die Kurvenmitte auf dem Punkt (px, py) liegt; nahe gerade -> 0
export function bowFromPoint(a1: Atom, a2: Atom, px: number, py: number): number {
    const dx = a2.x - a1.x, dy = a2.y - a1.y, len = Math.hypot(dx, dy) || 1;
    const bow = 2 * ((px - (a1.x + a2.x) / 2) * (-dy / len) + (py - (a1.y + a2.y) / 2) * (dx / len)) / len;
    return Math.abs(bow) < 0.04 ? 0 : Math.max(-1.5, Math.min(1.5, bow));
}

// Punkte auf gekrümmten Bindungen (für Bounding Boxes beim Export)
export function curvedBondPoints(bonds: Bond[], atoms: Atom[]): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (const b of bonds) {
        if (!isCurvedBond(b)) continue;
        const a1 = atoms.find(a => a.id === b.id1), a2 = atoms.find(a => a.id === b.id2);
        if (!a1 || !a2) continue;
        const c = curvedBondPath(a1.x, a1.y, a2.x, a2.y, b.bow!);
        for (let i = 1; i < 12; i++) {
            const t = i / 12, u = 1 - t;
            out.push({ x: u * u * a1.x + 2 * u * t * c.cx + t * t * a2.x, y: u * u * a1.y + 2 * u * t * c.cy + t * t * a2.y });
        }
    }
    return out;
}

export function getBondAtCoords(x: number, y: number, bonds: Bond[], atoms: Atom[], tolerance: number = 10): Bond | undefined {
    return bonds.find(bond => {
        const atom1 = atoms.find(a => a.id === bond.id1);
        const atom2 = atoms.find(a => a.id === bond.id2);

        if (!atom1 || !atom2) return false;

        if (isCurvedBond(bond)) {
            const c = curvedBondPath(atom1.x, atom1.y, atom2.x, atom2.y, bond.bow!);
            let best = Infinity;
            for (let i = 0; i <= 24; i++) {
                const t = i / 24, u = 1 - t;
                const px = u * u * atom1.x + 2 * u * t * c.cx + t * t * atom2.x;
                const py = u * u * atom1.y + 2 * u * t * c.cy + t * t * atom2.y;
                best = Math.min(best, Math.hypot(x - px, y - py));
            }
            return best < tolerance;
        }

        const distX = x - atom1.x;
        const distY = y - atom1.y;
        const distAtomX = atom2.x - atom1.x;
        const distAtomY = atom2.y - atom1.y;

        const lenSQ = distAtomX ** 2 + distAtomY ** 2;
        const skalarprodukt = distX * distAtomX + distY * distAtomY;

        let param = -1;
        if (lenSQ !== 0) param = skalarprodukt / lenSQ;

        let X, Y;
        if (param < 0) {
            X = atom1.x;
            Y = atom1.y;
        } else if (param > 1) {
            X = atom2.x;
            Y = atom2.y;
        } else {
            X = atom1.x + param * distAtomX;
            Y = atom1.y + param * distAtomY;
        }
        
        return getDistance(x, y, X, Y) < tolerance;
    });
}

export function calculateBondOffsetDirection(
    a1: any,
    a2: any,
    bonds: any[],
    atoms: any[]
): number {
    const dx = a2.x - a1.x;
    const dy = a2.y - a1.y;
    const nx = -dy;
    const ny = dx;

    // --- 1. PROFI-RING-ERKENNUNG (BFS-Algorithmus) ---
    // Wir suchen den kürzesten Weg von a1 nach a2, ohne die direkte Bindung zu nutzen.
    const queue: { id: number, path: number[] }[] = [{ id: a1.id, path: [a1.id] }];
    const visited = new Set<number>();
    visited.add(a1.id);

    let ringPath: number[] | null = null;

    while (queue.length > 0) {
        const current = queue.shift()!;
        
        // Ring gefunden! (Muss aus mind. 3 Atomen bestehen)
        if (current.id === a2.id && current.path.length > 2) {
            ringPath = current.path;
            break;
        }

        for (const b of bonds) {
            // Die direkte Doppelbindung zwischen a1 und a2 ignorieren wir für die Wegsuche
            if ((b.id1 === a1.id && b.id2 === a2.id) || (b.id1 === a2.id && b.id2 === a1.id)) continue;

            let nextId = null;
            if (b.id1 === current.id) nextId = b.id2;
            else if (b.id2 === current.id) nextId = b.id1;

            if (nextId && !visited.has(nextId)) {
                visited.add(nextId);
                queue.push({ id: nextId, path: [...current.path, nextId] });
            }
        }
    }

    // Wenn die Bindung in einem Ring liegt -> Doppelbindung zeigt IMMER exakt zur Ring-Mitte!
    if (ringPath) {
        let cx = 0, cy = 0;
        for (const id of ringPath) {
            const atom = atoms.find(a => a.id === id);
            if (atom) {
                cx += atom.x;
                cy += atom.y;
            }
        }
        cx /= ringPath.length;
        cy /= ringPath.length;

        const midX = (a1.x + a2.x) / 2;
        const midY = (a1.y + a2.y) / 2;
        
        // Vektor von der Bindung zur Ring-Mitte
        const vx = cx - midX;
        const vy = cy - midY;
        
        const dot = nx * vx + ny * vy;
        return dot >= 0 ? 1 : -1;
    }

    // --- 2. FALLBACK FÜR NORMALE KETTEN ---
    let votes = 0;
    const neighbors = [];
    for (const b of bonds) {
        if (b.id1 === a1.id && b.id2 !== a2.id) neighbors.push(atoms.find(a => a.id === b.id2));
        else if (b.id2 === a1.id && b.id1 !== a2.id) neighbors.push(atoms.find(a => a.id === b.id1));
        else if (b.id1 === a2.id && b.id2 !== a1.id) neighbors.push(atoms.find(a => a.id === b.id2));
        else if (b.id2 === a2.id && b.id1 !== a1.id) neighbors.push(atoms.find(a => a.id === b.id1));
    }

    for (const n of neighbors) {
        if (!n) continue;
        const vnx = n.x - a1.x;
        const vny = n.y - a1.y;
        const dot = nx * vnx + ny * vny;
        if (dot > 0.001) votes++;
        else if (dot < -0.001) votes--;
    }

    return votes >= 0 ? 1 : -1;
}
// Ray-Casting-Algorithmus

export function isPointInPolygon(p: {x: number, y: number}, polygon: {x: number, y: number}[]): boolean {
    let isInside = false;
    
    // Sicherheit: Wenn das Polygon leer ist, raus hier
    if (polygon.length < 3) return false;

    let minX = polygon[0].x, maxX = polygon[0].x;
    let minY = polygon[0].y, maxY = polygon[0].y;
    
    // 1. Bounding Box Check
    for (const point of polygon) {
        minX = Math.min(point.x, minX);
        maxX = Math.max(point.x, maxX);
        minY = Math.min(point.y, minY);
        maxY = Math.max(point.y, maxY);
    }

    if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
        return false;
    }

    // 2. Ray-Casting Algorithmus (Korrigierte Schleife)
    // Wir definieren i und j direkt im Loop-Header
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const pi = polygon[i];
        const pj = polygon[j];

        const intersect = ((pi.y > p.y) !== (pj.y > p.y)) &&
            (p.x < (pj.x - pi.x) * (p.y - pi.y) / (pj.y - pi.y) + pi.x);

        if (intersect) isInside = !isInside;
    }
    
    return isInside;
}

export function rotatePoint(point: {x: number, y: number}, center: {x: number, y: number}, angle: number) {
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);

    const xtemp = point.x - center.x;
    const ytemp = point.y - center.y;

    const rotatedX = cos * xtemp - sin * ytemp;
    const rotatedY = sin * xtemp + cos * ytemp;

    return { x: rotatedX + center.x, y: rotatedY + center.y };
}

export function centerOfPoints(points: {x: number, y: number}[]): {x: number, y: number} {
    let xi = 0; let yi = 0;
    for (const p of points) {
        xi += p.x; yi += p.y;
    }
    return {x: xi / points.length, y: yi / points.length};
}

export function angleOfMouseMovement(start: {x: number, y: number}, center: {x: number, y: number}): number {
    const angleStart = Math.atan2(start.y - center.y, start.x - center.x);
    return angleStart;   
}
// --- Anknüpfungsbindung (Typ 7): Bindung mit Wellenlinie am Ende (id2 = Platzhalter, zählt nicht) ---
export const ATTACH_BOND = 7;
export const isAttachStub = (atomId: number, bonds: Bond[]) => bonds.some(b => b.type === ATTACH_BOND && b.id2 === atomId);

// Punkte der Wellenlinie quer zur Bindung, zentriert am Bindungsende (x, y); u = Bindungsrichtung
export function wavyPoints(x: number, y: number, ux: number, uy: number, len: number): { x: number; y: number }[] {
    const nx = -uy, ny = ux, w = Math.max(10, len * 0.32), amp = Math.max(2, len * 0.07), pts = [];
    for (let i = 0; i <= 32; i++) {
        const t = i / 32 * 2 - 1;
        const s = Math.sin(t * Math.PI * 2) * amp;
        pts.push({ x: x + nx * t * w + ux * s, y: y + ny * t * w + uy * s });
    }
    return pts;
}
