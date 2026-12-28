import { displayLabel, anchorSymbol } from "./chemistry/label-flip";
import { wedgeHalfWidth, hashMarks } from "./core/stereo-geometry";
import { atomNumberLabels } from "./chemistry/atom-numbers";
import { crossingBands, visiblePieces, insideBands } from "./core/bond-crossings";
import { Atom, Bond } from "./types";
import { wavyPoints } from "./geometry";
import { radicalCount, pairDots, lonePairDots } from "./chemistry/electrons";
import { getAtomLabel, hasValenceError } from "./chemistry";
import { calculateBondOffsetDirection, curvedBondPath } from "./geometry";
import { Graphic } from "./types";
import { paintPrims, paintHandles, Prim } from "./graphics/primitives";
import { buildPrims, zOf, graphicBounds, Bounds } from "./graphics/shapes";

// Weicher, nach außen verblassender Hof hinter einer Atombeschriftung,
// damit sie über Orbitalen/Hintergrundgrafiken lesbar bleibt
export function labelHalo(cx: number, cy: number, textWidth: number, fontSize: number, strength: number, bg = "#ffffff"): Prim {
    const rx = textWidth / 2 + fontSize * 0.45, ry = fontSize * 0.75;
    return { ellipse: { cx, cy, rx, ry }, stroke: false,
             paint: { type: "radial", cx: 0, cy: 0, r: 1, m: [rx, 0, 0, ry, cx, cy], stops: [
                 { o: 0, c: bg, a: strength }, { o: 0.45, c: bg, a: strength * 0.9 },
                 { o: 0.75, c: bg, a: strength * 0.35 }, { o: 1, c: bg, a: 0 }] } };
}

// Hintergrundgrafiken, über denen ein Hof nötig ist (auf leerem Hintergrund wäre er sinnlos,
// bei transparentem PNG sogar sichtbar)
export function backgroundBounds(graphics: Graphic[] | undefined): Bounds[] {
    return (graphics ?? []).filter(g => zOf(g) < 0).map(g => graphicBounds(g, 0)).filter((b): b is Bounds => !!b);
}
// Grafiken mit atomRefs an die aktuellen Atompositionen koppeln (mit Lücke an sichtbaren Labels);
// solche, deren Atome gelöscht wurden, fallen weg
export function liveGraphics(graphics: Graphic[], atoms: Atom[], gap: number): Graphic[] {
    if (!graphics.some(g => g.atomRefs || g.anchor != null)) return graphics;
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    // Eingerastete Orbitale: mit dem Atom verschieben (Achse bleibt). Fehlt das Atom, bleibt das Orbital stehen
    // (nach Rückgängig sitzt es wieder am Atom)
    for (const g of graphics) {
        if (g.anchor == null) continue;
        const a = byId.get(g.anchor);
        if (!a) continue;
        const dx = a.x - g.x1, dy = a.y - g.y1;
        if (dx || dy) { g.x1 += dx; g.y1 += dy; g.x2 += dx; g.y2 += dy; }
    }
    const labelled = (a: Atom) => a.element !== "DUMMY" && (a.element !== "C" || !!a.customLabel);
    return graphics.filter(g => {
        if (!g.atomRefs) return true;
        const a = byId.get(g.atomRefs[0]), b = byId.get(g.atomRefs[1]);
        if (!a || !b) return false;
        const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
        const ga = labelled(a) ? Math.min(gap, l * 0.3) : 0, gb = labelled(b) ? Math.min(gap, l * 0.3) : 0;
        g.x1 = a.x + dx / l * ga; g.y1 = a.y + dy / l * ga;
        g.x2 = b.x - dx / l * gb; g.y2 = b.y - dy / l * gb;
        return true;
    });
}

export const overlapsAny = (bs: Bounds[], x: number, y: number, rx: number, ry: number) =>
    bs.some(b => x + rx > b.minX && x - rx < b.maxX && y + ry > b.minY && y - ry < b.maxY);

export function parseChemicalRichText(text: string): string {
    const subMap: any = {'0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉'};
    const supMap: any = {'0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹', '+': '⁺', '-': '⁻'};

    let parsed = text;

    parsed = parsed.replace(/_\((.*?)\)/g, (_, p1) => p1.split('').map((c: string) => subMap[c]||c).join(''));
    parsed = parsed.replace(/\^\((.*?)\)/g, (_, p1) => p1.split('').map((c: string) => supMap[c]||c).join(''));
    
    parsed = parsed.replace(/([A-Za-z\]\)])(\d+)/g, (_, char, digits) => {
        return char + digits.split('').map((d: string) => subMap[d]).join('');
    });

    parsed = parsed.replace(/(\d*)([+-])$/, (_, digits, sign) => {
        return digits.split('').map((d: string) => supMap[d]||d).join('') + supMap[sign];
    });

    return parsed;
}

export function isBondOnRightSide(atom: Atom, bonds: Bond[], atoms: Atom[]): boolean {
    const connected = bonds.filter(b => b.id1 === atom.id || b.id2 === atom.id);
    if (connected.length === 1) { // Ergibt nur Sinn am Ende einer Kette
        const partnerId = connected[0].id1 === atom.id ? connected[0].id2 : connected[0].id1;
        const partner = atoms.find(a => a.id === partnerId);
        if (partner) {
            // Wenn dx > 0 ist, liegt der Partner rechts vom Atom
            return (partner.x - atom.x) > 0;
        }
    }
    return false;
}

export interface DrawOptions {
    showGrid: boolean;
    panX: number; 
    panY: number; 
    zoom?: number;                      // Ansicht, Standard 1
    showValenceWarnings: boolean;
    selectedAtomId: number | null;
    dragStartAtom: Atom | null;
    mousePos: { x: number, y: number };
    lassoPath?: {x: number, y: number}[]; 
    selectedAtomIds?: Set<number>;
    fontSize?: number;
    globalBondSpacing: number;
    globalFontFamily: string;
    globalColor: string;        
    showImplicitHydrogens: boolean;
    globalLineWidth?: number;
    atomPadding?: number;
    graphics?: Graphic[];
    selectedGraphicIds?: Set<number>;
    graphicPreview?: Graphic | null;   
    labelHalo?: number;                 // 0 = aus, sonst Deckkraft des Hofs um Labels
    structureLabels?: { x: number; y: number; text: string }[];   // Namen unter den Strukturen
}

export function drawScene(
    ctx: CanvasRenderingContext2D, 
    width: number, 
    height: number,
    atoms: Atom[], 
    bonds: Bond[],
    options: DrawOptions
) {
    ctx.resetTransform(); 
    ctx.clearRect(0, 0, width, height);
    
    ctx.save(); 
    const zoom = options.zoom ?? 1;
    ctx.translate(options.panX, options.panY);
    if (zoom !== 1) ctx.scale(zoom, zoom);
    if (options.graphics) options = { ...options, graphics: liveGraphics(options.graphics, atoms, (options.fontSize || 16) * 0.55) };
    
    if (options.graphics) for (const g of options.graphics.filter(q => zOf(q) < 0)) {
        paintPrims(ctx, buildPrims(g), g.color || options.globalColor, g.lineWidth ?? (options.globalLineWidth ?? 2));
        if (options.selectedGraphicIds?.has(g.id)) paintHandles(ctx, g);
    }

    if (options.showGrid) {
        ctx.save();
        ctx.strokeStyle = "#e0e0e0"; 
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]); 
        const gridSize = 30; 
        
        const left = -options.panX / zoom;
        const right = (width - options.panX) / zoom;
        const top = -options.panY / zoom;
        const bottom = (height - options.panY) / zoom;

        ctx.beginPath();
        const startX = Math.floor(left / gridSize) * gridSize;
        for (let x = startX; x < right; x += gridSize) {
            ctx.moveTo(x, top);
            ctx.lineTo(x, bottom);
        }
        const startY = Math.floor(top / gridSize) * gridSize;
        for (let y = startY; y < bottom; y += gridSize) {
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
        }
        ctx.stroke();
        ctx.restore();
    }

    // --- PAINTER'S ALGORITHM ---
    const drawables: any[] = [];
    const atomData = new Map<number, any>();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (const atom of atoms) {
        if (atom.element.toUpperCase() === "DUMMY") continue;
        
        const z = atom.z || 0;
        const scale = Math.max(0.7, Math.min(1.3, 1 + (z * 0.005))); 
        const currentFontSize = (options.fontSize || 16) * scale;
        const fontToUse = atom.fontFamily || options.globalFontFamily;
        ctx.font = `${currentFontSize}px ${fontToUse}`;

        let label = "";
        let bondOnRight = false;
        const isTextElement = (atom.element === "TEXT");

        if (isTextElement) {
            label = parseChemicalRichText(atom.customLabel || "");
        } else {
            bondOnRight = isBondOnRightSide(atom, bonds, atoms);
            let rawLabel = atom.customLabel || getAtomLabel(atom, bonds, bondOnRight, options.showImplicitHydrogens);
            if (atom.customLabel) rawLabel = displayLabel(rawLabel, !!atom.autoFlip && bondOnRight);   // OTBS → TBSO, ohne ~
            label = parseChemicalRichText(rawLabel);
        }

        const isHidden = label === "";
        const isError = options.showValenceWarnings && hasValenceError(atom, bonds);
        const textWidth = ctx.measureText(label || "C").width;
        
        // Symbol, an dem die Bindung ansetzt (OTBS: O, auch gespiegelt als TBSO)
        const anchor = atom.customLabel && !isTextElement ? anchorSymbol(atom.customLabel) : label.charAt(0);
        const elemWidth = ctx.measureText(atom.customLabel ? anchor : atom.element).width;
        const bgRadiusX = Math.max(currentFontSize * 0.75, (elemWidth / 2) + (currentFontSize * 0.25));
        const bgRadiusY = currentFontSize * 0.85; 

        let shiftX = 0;
        if (!isHidden && ((atom.customLabel && atom.alignFirstLetter) || (!atom.customLabel && label.length > atom.element.length))) {
            const elementWidth = ctx.measureText(atom.customLabel ? anchor : (isTextElement ? label.charAt(0) : atom.element)).width;
            const offset = (textWidth / 2) - (elementWidth / 2);
            shiftX = bondOnRight ? -offset : offset;
        }

        const drawX = atom.x + shiftX;

        atomData.set(atom.id, {
            label, isHidden, isError, currentFontSize, scale, fontToUse,
            textWidth, bgRadiusX, bgRadiusY, shiftX, drawX, z, elemWidth
        });

        const skipCompletely = isHidden && !isError && options.selectedAtomId !== atom.id && !atom.charge && !atom.radical && !atom.lonePairs?.length;
        if (!skipCompletely) {
            drawables.push({ type: 'atom', z: z, atom });
        }
    }

    for (const bond of bonds) {
        const a1 = atoms.find(a => a.id === bond.id1);
        const a2 = atoms.find(a => a.id === bond.id2);
        if (!a1 || !a2) continue;

        const z1 = a1.z || 0;
        const z2 = a2.z || 0;
        const avgZ = (z1 + z2) / 2;

        drawables.push({ type: 'bond', z: avgZ, bond, a1, a2 });
    }

    // --- HÖFE um Labels, die über Hintergrundgrafiken (z. B. Orbitalen) liegen ---
    const haloStrength = options.labelHalo ?? 0;
    if (haloStrength > 0) {
        const backs = backgroundBounds(options.graphics);
        if (backs.length) {
            const halos: Prim[] = [];
            for (const atom of atoms) {
                const d = atomData.get(atom.id);
                if (!d || d.isHidden) continue;
                const h = labelHalo(d.drawX, atom.y, d.textWidth, d.currentFontSize, haloStrength);
                if (overlapsAny(backs, d.drawX, atom.y, h.ellipse!.rx, h.ellipse!.ry)) halos.push(h);
            }
            if (halos.length) paintPrims(ctx, halos, "#ffffff", 1);
        }
    }

    drawables.sort((a, b) => a.z - b.z);
    const crossings = crossingBands(bonds, atoms, { lineWidth: options.globalLineWidth ?? 2, spacing: options.globalBondSpacing });

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const item of drawables) {
        if (item.type === 'bond') {
            //BINDUNGEN
            const { bond, a1, a2 } = item;
            const dx = a2.x - a1.x;
            const dy = a2.y - a1.y;
            const len = Math.sqrt(dx*dx + dy*dy);
            if (len === 0) continue;

            const data1 = atomData.get(a1.id);
            const data2 = atomData.get(a2.id);
            
            //clipping
            const absCos = Math.abs(dx / len);
            const absSin = Math.abs(dy / len);
            
            const pad = options.atomPadding ?? 4;
            const r1 = (data1 && !data1.isHidden) ? (absCos * (data1.elemWidth / 2 + pad) + absSin * (data1.currentFontSize * 0.6)) : 0;
            const r2 = (data2 && !data2.isHidden) ? (absCos * (data2.elemWidth / 2 + pad) + absSin * (data2.currentFontSize * 0.6)) : 0;

            // Wenn die Atome extrem nah aneinander liegen, brechen wir ab
            if (len <= r1 + r2) continue; 

            const ux = dx / len;
            const uy = dy / len;
            const nx = -dy / len;
            const ny = dx / len;

            // VERSCHOBENE START- UND ENDPUNKTE (Die Lücke zum Atom)
            const sx = a1.x + ux * r1;
            const sy = a1.y + uy * r1;
            const ex = a2.x - ux * r2;
            const ey = a2.y - uy * r2;

            ctx.globalAlpha = 1.0; 

            const lw = options.globalLineWidth ?? 2;
            ctx.lineWidth = Math.min(lw * 3, Math.max(0.5, lw + (item.z * 0.06)));
            ctx.strokeStyle = bond.color || options.globalColor;
            
            let offset = bond.spacing || options.globalBondSpacing;
            if (bond.type === 2 || bond.type === 3) {
                const direction = calculateBondOffsetDirection(a1, a2, bonds, atoms);
                offset = offset * direction; 
            }

            // Linie mit Lücken, wo eine vordere Bindung kreuzt
            const bands = crossings.get(bond);
            const seg = (x1: number, y1: number, x2: number, y2: number) => {
                if (!bands) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); return; }
                for (const [t0, t1] of visiblePieces(x1, y1, x2, y2, bands)) {
                    ctx.moveTo(x1 + (x2 - x1) * t0, y1 + (y2 - y1) * t0);
                    ctx.lineTo(x1 + (x2 - x1) * t1, y1 + (y2 - y1) * t1);
                }
            };

            ctx.beginPath();
            if (bond.type === 1 && bond.bow) {
                const c = curvedBondPath(a1.x, a1.y, a2.x, a2.y, bond.bow, r1, r2);
                ctx.moveTo(c.sx, c.sy);
                ctx.quadraticCurveTo(c.cx, c.cy, c.ex, c.ey);
                ctx.stroke();
            } else if (bond.type === 1) {
                seg(sx, sy, ex, ey);
                ctx.stroke(); 
            } else if (bond.type === 8) { // Koordination (Ligand → Metall): gestrichelt, zählt nicht zur Valenz
                ctx.setLineDash([lw * 2.2, lw * 1.8]);
                seg(sx, sy, ex, ey);
                ctx.stroke();
                ctx.setLineDash([]);
            } else if (bond.type === 7) { // Anknüpfungspunkt: Bindung + Wellenlinie am Ende
                seg(sx, sy, a2.x, a2.y);
                const w = wavyPoints(a2.x, a2.y, ux, uy, len);
                ctx.moveTo(w[0].x, w[0].y);
                for (const p of w) ctx.lineTo(p.x, p.y);
                ctx.stroke();
            } else if (bond.type === 2) {
                const a1Connections = bonds.filter(b => b.id1 === a1.id || b.id2 === a1.id).length;
                const a2Connections = bonds.filter(b => b.id1 === a2.id || b.id2 === a2.id).length;
                const isTerminal = a1Connections === 1 || a2Connections === 1;

                if (isTerminal) {
                    const halfOffset = offset / 2;
                    seg(sx + nx * halfOffset, sy + ny * halfOffset, ex + nx * halfOffset, ey + ny * halfOffset);
                    seg(sx - nx * halfOffset, sy - ny * halfOffset, ex - nx * halfOffset, ey - ny * halfOffset);
                    ctx.stroke();
                } else {
                    seg(sx, sy, ex, ey);
                    const shiftX = nx * offset;
                    const shiftY = ny * offset;
                    const padding = 3; 
                    seg(sx + shiftX + ux * padding, sy + shiftY + uy * padding, ex + shiftX - ux * padding, ey + shiftY - uy * padding);
                    ctx.stroke(); 
                }
            } else if (bond.type === 3) {
                seg(sx, sy, ex, ey);
                const o = 4; 
                seg(sx + nx * o, sy + ny * o, ex + nx * o, ey + ny * o);
                seg(sx - nx * o, sy - ny * o, ex - nx * o, ey - ny * o);
                ctx.stroke(); 
            } else if (bond.type === 4) { // Reaktionspfeil
                ctx.moveTo(sx, sy);
                ctx.lineTo(ex, ey);
                ctx.stroke();
                const headlen = 12;
                const angle = Math.atan2(dy, dx);
                ctx.beginPath();
                ctx.moveTo(ex, ey);
                ctx.lineTo(ex - headlen * Math.cos(angle - Math.PI / 6), ey - headlen * Math.sin(angle - Math.PI / 6));
                ctx.moveTo(ex, ey);
                ctx.lineTo(ex - headlen * Math.cos(angle + Math.PI / 6), ey - headlen * Math.sin(angle + Math.PI / 6));
                ctx.stroke();
            } else if (bond.type === 5) { // Keil
                const endWidth = wedgeHalfWidth(len, lw, item.z);
                const startWidth = Math.min(1.0, endWidth * 0.3);
                ctx.fillStyle = bond.color || options.globalColor;
                ctx.lineJoin = "round"; 
                ctx.beginPath();
                ctx.moveTo(sx + nx * startWidth, sy + ny * startWidth);
                ctx.lineTo(sx - nx * startWidth, sy - ny * startWidth);
                ctx.lineTo(ex - nx * endWidth, ey - ny * endWidth);
                ctx.lineTo(ex + nx * endWidth, ey + ny * endWidth);
                ctx.closePath();
                ctx.fill();
            } else if (bond.type === 6) { // Gestrichelt
                ctx.fillStyle = bond.color || options.globalColor; 
                ctx.lineCap = "butt";
                ctx.beginPath();
                for (const { t, half: currentWidth } of hashMarks(len, Math.hypot(ex - sx, ey - sy), lw, item.z)) {
                    const cx = sx + (ex - sx) * t;
                    const cy = sy + (ey - sy) * t;
                    if (bands && insideBands(cx, cy, bands)) continue;
                    ctx.moveTo(cx + nx * currentWidth, cy + ny * currentWidth);
                    ctx.lineTo(cx - nx * currentWidth, cy - ny * currentWidth);
                }
                ctx.stroke();
            }
        } else {
            // --- ATOME ZEICHNEN ---
            const { atom } = item;
            const data = atomData.get(atom.id);
            if (!data) continue;

            ctx.globalAlpha = 1.0;
            ctx.font = `${data.currentFontSize}px ${data.fontToUse}`;

            // Wenn es einen Fehler gibt, zeichnen wir den roten Warndunst
            if (data.isError) {
                ctx.beginPath();
                ctx.ellipse(data.drawX, atom.y, data.bgRadiusX + (data.currentFontSize * 0.2), data.bgRadiusY + (data.currentFontSize * 0.2), 0, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(255, 0, 0, 0.5)";
                ctx.fill();
            }

            if (!data.isHidden) {
                ctx.fillStyle = atom.color || options.globalColor;
                ctx.fillText(data.label, data.drawX, atom.y);
            }

            if (atom.charge) {
                const isPositive = atom.charge > 0;
                const absCharge = Math.abs(atom.charge);
                const signStr = isPositive ? "+" : "−";
                
                let angle = atom.chargeAngle;
                if (angle === undefined) angle = data.isHidden ? -Math.PI / 2 : -Math.PI * 0.25;

                const orbitPadding = data.currentFontSize * 0.25;
                const badgeX = data.drawX + Math.cos(angle) * (data.bgRadiusX + orbitPadding);
                const badgeY = atom.y + Math.sin(angle) * (data.bgRadiusY + orbitPadding);
                const badgeRadius = Math.max(7 * data.scale, data.currentFontSize * 0.42);
                
                ctx.beginPath();
                ctx.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
                ctx.fillStyle = "#FFFFFF";
                ctx.fill();
                ctx.lineWidth = Math.max(1, 1.5 * data.scale);
                ctx.strokeStyle = atom.color || options.globalColor;
                ctx.stroke();

                ctx.fillStyle = atom.color || options.globalColor;
                ctx.font = `bold ${Math.max(10 * data.scale, data.currentFontSize * 0.6)}px Arial`;
                ctx.fillText(signStr, badgeX, badgeY + (1 * data.scale));

                if (absCharge > 1) {
                    ctx.textAlign = "right";
                    ctx.font = `bold ${Math.max(12 * data.scale, data.currentFontSize * 0.7)}px Arial`;
                    ctx.fillText(absCharge.toString(), badgeX - badgeRadius - (data.currentFontSize * 0.1), badgeY + (1 * data.scale));
                }
                ctx.textAlign = "center"; 
            }

            if (atom.radical) {
                let angle = atom.chargeAngle;
                if (angle === undefined) angle = data.isHidden ? -Math.PI / 2 : -Math.PI * 0.25;
                
                const orbitPadding = data.currentFontSize * 0.25;
                const chargeOffset = atom.charge ? (data.currentFontSize * 0.85) : 0;
                
                const radX = data.drawX + Math.cos(angle) * (data.bgRadiusX + orbitPadding + chargeOffset);
                const radY = atom.y + Math.sin(angle) * (data.bgRadiusY + orbitPadding + chargeOffset);
                
                ctx.fillStyle = atom.color || options.globalColor;
                const r = Math.max(2, data.currentFontSize * 0.15);
                // Zwei ungepaarte Elektronen (Triplett): zwei Punkte quer zur Richtung, weiter auseinander als ein Paar
                const dots = radicalCount(atom) >= 2 ? pairDots(radX, radY, angle, 0, 0, data.currentFontSize, 0.55) : [{ x: radX, y: radY }];
                for (const d of dots) { ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, Math.PI * 2); ctx.fill(); }
            }

            if (atom.lonePairs?.length) {
                ctx.fillStyle = atom.color || options.globalColor;
                for (const d of lonePairDots(atom, atom.x, atom.y, data.isHidden, data.bgRadiusX, data.bgRadiusY, data.currentFontSize)) {
                    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
                }
            }
        }
    }

    ctx.globalAlpha = 1.0; 

    // --- VORSCHAU ---
    if (options.dragStartAtom) {
        ctx.beginPath();
        ctx.moveTo(options.dragStartAtom.x, options.dragStartAtom.y);
        ctx.lineTo(options.mousePos.x, options.mousePos.y);
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#888888";
        ctx.setLineDash([5, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    if (options.graphics) for (const g of options.graphics.filter(q => zOf(q) >= 0)) {
        paintPrims(ctx, buildPrims(g), g.color || options.globalColor, g.lineWidth ?? (options.globalLineWidth ?? 2));
        if (options.selectedGraphicIds?.has(g.id)) paintHandles(ctx, g);
    }
    // Atomnummern (klein, auf der freien Seite der C-Atome)
    const numLabels = atomNumberLabels(atoms, bonds, options.fontSize || 16);
    if (numLabels.length) {
        ctx.save();
        ctx.font = `${(options.fontSize || 16) * 0.55}px ${options.globalFontFamily || "Arial"}`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.lineJoin = "round";
        ctx.fillStyle = options.globalColor || "#000";
        for (const l of numLabels) { ctx.strokeText(l.text, l.x, l.y); ctx.fillText(l.text, l.x, l.y); }
        ctx.restore();
    }
    if (options.structureLabels?.length) {
        ctx.save();
        ctx.font = `${(options.fontSize || 16) * 0.8}px ${options.globalFontFamily || "Arial"}`;
        ctx.fillStyle = options.globalColor || "#000";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        for (const l of options.structureLabels) ctx.fillText(l.text, l.x, l.y);
        ctx.restore();
    }
    if (options.graphicPreview) {
        ctx.save(); ctx.globalAlpha = 0.55;
        paintPrims(ctx, buildPrims(options.graphicPreview), "#007bff", options.graphicPreview.lineWidth ?? 2);
        ctx.restore();
    }
    
    // --- SELEKTION ---
    if (options.selectedAtomIds && options.selectedAtomIds.size > 0) {
        ctx.save(); 
        ctx.strokeStyle = "#0088ff"; 
        ctx.lineWidth = 3;
        for (const atom of atoms) {
            if (options.selectedAtomIds.has(atom.id)) {
                ctx.beginPath();
                ctx.arc(atom.x, atom.y, 16, 0, Math.PI * 2); 
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    // --- LASSO ---
    if (options.lassoPath && options.lassoPath.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(options.lassoPath[0].x, options.lassoPath[0].y);
        for (let i = 1; i < options.lassoPath.length; i++) {
            ctx.lineTo(options.lassoPath[i].x, options.lassoPath[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = "rgba(0, 136, 255, 0.1)"; 
        ctx.fill();
        ctx.strokeStyle = "rgba(0, 136, 255, 0.8)";
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 5]); 
        ctx.stroke();
        ctx.restore();
    }

    ctx.restore();
}