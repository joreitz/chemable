// src/export.ts
import { displayLabel, anchorSymbol } from "./chemistry/label-flip";
import { wedgeHalfWidth, hashMarks } from "./core/stereo-geometry";
import { crossingBands, visiblePieces, insideBands } from "./core/bond-crossings";
import { Atom, Bond } from "./types";
import { wavyPoints } from "./geometry";
import { radicalCount, pairDots, lonePairDots } from "./chemistry/electrons";
import { getAtomLabel } from "./chemistry";
import { calculateBondOffsetDirection, curvedBondPath, curvedBondPoints } from "./geometry";
import { parseChemicalRichText, isBondOnRightSide, labelHalo, backgroundBounds, overlapsAny, liveGraphics } from "./draw";
import { uiState } from "./core/ui-state";
import { jsPDF } from "jspdf";
import { drawScene } from "./draw";
import { state } from "./state";
import { primsToSVG, SHADOW_DEF, Prim } from "./graphics/primitives";
import { Graphic } from "./types";
import { buildPrims, zOf, graphicBounds } from "./graphics/shapes";
import { structureLabels, serializeStructures, StructureLabel } from "./chemistry/structures";
import { atomNumberLabels } from "./chemistry/atom-numbers";

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Grobe Ausdehnung eines Strukturnamens (für Bildgrenzen)
const labelBox = (l: StructureLabel, fs: number) => ({ hw: l.text.length * fs * 0.8 * 0.3 + 4, hh: fs * 0.55 });

function buildSvgRichText(text: string, baseFontSize: number): string {
    const normalizeMap: Record<string, string> = {
        '₀':'0','₁':'1','₂':'2','₃':'3','₄':'4','₅':'5','₆':'6','₇':'7','₈':'8','₉':'9',
        '⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9',
        '⁺':'+','⁻':'-'
    };
    let normalized = text.split('').map(c => normalizeMap[c] || c).join('');

    const subFontSize = baseFontSize * 0.60; 
    const subDy = baseFontSize * 0.30;  
    const supDy = -baseFontSize * 0.30; 

    let parsed = normalized;
    parsed = parsed.replace(/_\((.*?)\)/g, `<tspan dy="${subDy}px" font-size="${subFontSize}px">$1</tspan><tspan dy="${-subDy}px" font-size="${baseFontSize}px">&#8203;</tspan>`);
    parsed = parsed.replace(/\^\((.*?)\)/g, `<tspan dy="${supDy}px" font-size="${subFontSize}px">$1</tspan><tspan dy="${-supDy}px" font-size="${baseFontSize}px">&#8203;</tspan>`);
    parsed = parsed.replace(/([A-Za-z\]\)])(\d+)/g, `$1<tspan dy="${subDy}px" font-size="${subFontSize}px">$2</tspan><tspan dy="${-subDy}px" font-size="${baseFontSize}px">&#8203;</tspan>`);
    
    parsed = parsed.replace(/(\d*)([+-])$/, (_, digits, sign) => {
        if (sign === '−') sign = '-'; 
        return `<tspan dy="${supDy}px" font-size="${subFontSize}px">${digits}${sign}</tspan><tspan dy="${-supDy}px" font-size="${baseFontSize}px">&#8203;</tspan>`;
    });
    return parsed;
}

export interface SvgOptions {
    labels?: boolean; graphics?: boolean;   // false: für Vorschaubilder weglassen
    graphicsList?: Graphic[];               // Grafiken einer anderen (nicht geöffneten) Zeichnung, z. B. für die Druckansicht
    onBounds?: (b: { minX: number; minY: number; maxX: number; maxY: number }) => void;   // Ausdehnung samt Labels (Weltkoordinaten)
    padding?: number;                       // Rand um die Atome (Standard 20)
}

export function generateSVG(allAtoms: Atom[], allBonds: Bond[], selectedIds: Set<number>, fontSize: number = 16, opts: SvgOptions = {}): string {
    const isSelection = selectedIds.size > 0;
    const exportAtoms = isSelection ? allAtoms.filter(a => selectedIds.has(a.id)) : allAtoms;
    const selG = state.getSelectedGraphicIds();
    const exportGraphics = opts.graphics === false ? [] : liveGraphics(opts.graphicsList ?? state.getGraphics(), allAtoms, fontSize * 0.55)
        .filter(g => isSelection ? selG.has(g.id) || (!!g.atomRefs && g.atomRefs.every(id => selectedIds.has(id))) : true);
    
    if (exportAtoms.length === 0 && exportGraphics.length === 0) return ""; 

    const exportAtomIds = new Set(exportAtoms.map(a => a.id));
    const exportBonds = allBonds.filter(b => exportAtomIds.has(b.id1) && exportAtomIds.has(b.id2));

    const tempCanvas = document.createElement('canvas');
    const ctx = tempCanvas.getContext('2d');
    if (!ctx) return ""; 
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const atomData = new Map<number, any>();
    exportAtoms.forEach(atom => {
        const z = atom.z || 0;
        const scale = Math.max(0.7, Math.min(1.3, 1 + (z * 0.005))); 
        const currentFontSize = fontSize * scale;
        const fontToUse = atom.fontFamily || (uiState ? uiState.globalFontFamily : "Arial");
        ctx.font = `${currentFontSize}px ${fontToUse}`;

        const bondOnRight = isBondOnRightSide(atom, allBonds, allAtoms);
        const showH = uiState ? uiState.showImplicitHydrogens : true;
        
        let rawLabel = atom.customLabel || getAtomLabel(atom, allBonds, bondOnRight, showH);
        if (atom.customLabel && atom.element !== "TEXT") rawLabel = displayLabel(rawLabel, !!atom.autoFlip && bondOnRight);
        
        const unicodeLabel = parseChemicalRichText(rawLabel);
        const isHidden = unicodeLabel === "";
        
        const textWidth = ctx.measureText(unicodeLabel || "C").width;
        const bgRadiusX = Math.max(currentFontSize * 0.75, (textWidth / 2) + (currentFontSize * 0.25));
        const bgRadiusY = currentFontSize * 0.85;

        let shiftX = 0;
        const isTextElement = atom.element === "TEXT";
        if (!isHidden && ((atom.customLabel && atom.alignFirstLetter) || (!atom.customLabel && unicodeLabel.length > atom.element.length))) {
            const firstChar = atom.customLabel ? (isTextElement ? unicodeLabel.charAt(0) : anchorSymbol(atom.customLabel)) : atom.element;
            const elementWidth = ctx.measureText(firstChar).width;
            const offset = (textWidth / 2) - (elementWidth / 2);
            shiftX = bondOnRight ? -offset : offset;
        }

        // Breite des Element-Symbols: bestimmt die Lücke zwischen Bindung und Label (wie im Canvas)
        const elemWidth = ctx.measureText(atom.customLabel ? (isTextElement ? unicodeLabel.charAt(0) : anchorSymbol(atom.customLabel)) : atom.element).width;

        atomData.set(atom.id, {
            rawLabel, unicodeLabel, isHidden, textWidth, bgRadiusX, bgRadiusY, 
            shiftX, currentFontSize, scale, fontToUse, bondOnRight, elemWidth
        });
    });

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    [...exportAtoms, ...curvedBondPoints(exportBonds, exportAtoms)].forEach(a => {
        if (a.x < minX) minX = a.x;
        if (a.y < minY) minY = a.y;
        if (a.x > maxX) maxX = a.x;
        if (a.y > maxY) maxY = a.y;
    });

    // Grafiken haben schon ihre volle Ausdehnung; Atome bekommen den üblichen Rand
    const padding = opts.padding ?? 20;
    if (exportAtoms.length) { minX -= padding; minY -= padding; maxX += padding; maxY += padding; }
    // Ladungs-/Radikal-Badges stehen weiter vom Atom ab als der Rand – sonst werden sie abgeschnitten
    for (const atom of exportAtoms) {
        const d = atomData.get(atom.id); if (!d) continue;
        // Lange Labels (OTBS, CO2Me …) ragen über den Rand hinaus
        if (!d.isHidden) {
            const cx = atom.x + d.shiftX;
            minX = Math.min(minX, cx - d.textWidth / 2 - 4); maxX = Math.max(maxX, cx + d.textWidth / 2 + 4);
        }
        if (atom.lonePairs?.length) for (const p of lonePairDots(atom, atom.x, atom.y, d.isHidden, d.bgRadiusX, d.bgRadiusY, d.currentFontSize)) {
            minX = Math.min(minX, p.x - p.r - 2); maxX = Math.max(maxX, p.x + p.r + 2); minY = Math.min(minY, p.y - p.r - 2); maxY = Math.max(maxY, p.y + p.r + 2);
        }
        if (!atom.charge && !atom.radical) continue;
        const angle = atom.chargeAngle !== undefined ? atom.chargeAngle : (d.bondOnRight ? -Math.PI * 0.8 : -Math.PI * 0.2);
        const reach = d.currentFontSize * 0.25 + (atom.charge && atom.radical ? d.currentFontSize * 0.85 : 0);
        const cx = atom.x + d.shiftX + Math.cos(angle) * (d.bgRadiusX + reach), cy = atom.y + Math.sin(angle) * (d.bgRadiusY + reach);
        const r = Math.max(7 * d.scale, d.currentFontSize * 0.42) + 3;
        minX = Math.min(minX, cx - r); maxX = Math.max(maxX, cx + r); minY = Math.min(minY, cy - r); maxY = Math.max(maxY, cy + r);
    }
    for (const g of exportGraphics) {
        const b = graphicBounds(g); if (!b) continue;
        minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    const nameLabels = opts.labels === false ? [] : structureLabels(fontSize, isSelection ? selectedIds : undefined);
    for (const l of nameLabels) {
        const { hw, hh } = labelBox(l, fontSize);
        minX = Math.min(minX, l.x - hw); maxX = Math.max(maxX, l.x + hw); maxY = Math.max(maxY, l.y + hh);
    }
    const numLabels = atomNumberLabels(exportAtoms, exportBonds, fontSize);
    for (const l of numLabels) {
        const r = fontSize * 0.4;
        minX = Math.min(minX, l.x - r); maxX = Math.max(maxX, l.x + r); minY = Math.min(minY, l.y - r); maxY = Math.max(maxY, l.y + r);
    }
    if (!Number.isFinite(minX)) return "";
    opts.onBounds?.({ minX, minY, maxX, maxY });
    const width = maxX - minX;
    const height = maxY - minY;
    const offX = -minX;
    const offY = -minY;

    const color = uiState ? uiState.globalColor : "#000";
    const lwDefault = uiState ? uiState.globalLineWidth : 2;
    const graphicsSVG = (gs: Graphic[]) => gs.length
        ? `  <g transform="translate(${offX} ${offY})">\n` +
          gs.map(g => primsToSVG(buildPrims(g), g.color || color, g.lineWidth ?? lwDefault)).join("") + `  </g>\n`
        : "";

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n`;
    svg += `  <style>
    .bond { stroke: #000; stroke-linecap: round; }
    .atom-text { font-weight: bold; text-anchor: middle; dominant-baseline: central; }   /* Farbe: fill am Element (CSS würde es überstimmen) */
  </style>\n`;
    if (exportGraphics.some(g => buildPrims(g).some(p => p.shadow))) svg += SHADOW_DEF;
    svg += graphicsSVG(exportGraphics.filter(g => zOf(g) < 0));

    const haloStrength = uiState ? uiState.labelHalo : 0;
    if (haloStrength > 0) {
        const backs = backgroundBounds(exportGraphics);
        const halos: Prim[] = [];
        if (backs.length) exportAtoms.forEach(atom => {
            const d = atomData.get(atom.id);
            if (!d || d.isHidden || atom.element === "DUMMY") return;
            const cx = atom.x + d.shiftX;
            const h = labelHalo(cx, atom.y, d.textWidth, d.currentFontSize, haloStrength);
            if (!overlapsAny(backs, cx, atom.y, h.ellipse!.rx, h.ellipse!.ry)) return;
            halos.push(labelHalo(cx + offX, atom.y + offY, d.textWidth, d.currentFontSize, haloStrength));
        });
        svg += primsToSVG(halos, "#ffffff", 1);
    }

    const drawables: any[] = [];
    exportBonds.forEach(bond => {
        const a1 = exportAtoms.find(a => a.id === bond.id1)!;
        const a2 = exportAtoms.find(a => a.id === bond.id2)!;
        drawables.push({ type: 'bond', z: ((a1.z || 0) + (a2.z || 0)) / 2, bond, a1, a2 });
    });

    exportAtoms.forEach(atom => {
        if (atom.element !== "DUMMY") drawables.push({ type: 'atom', z: (atom.z || 0), atom });
    });

    drawables.sort((a, b) => a.z - b.z);
    const crossings = crossingBands(exportBonds, exportAtoms, { lineWidth: 2, spacing: uiState ? uiState.globalBondSpacing : 6, offX, offY });

    drawables.forEach(item => {
        if (item.type === 'bond') {
            const { bond, a1, a2 } = item;
            const data1 = atomData.get(a1.id);
            const data2 = atomData.get(a2.id);
            if (!data1 || !data2) return;

            const x1 = a1.x + offX, y1 = a1.y + offY;
            const x2 = a2.x + offX, y2 = a2.y + offY;
            const dx = x2 - x1, dy = y2 - y1;
            const len = Math.sqrt(dx*dx + dy*dy);
            if (len === 0) return;

            const nx = -dy / len, ny = dx / len;
            const strokeWidth = Math.min(6, Math.max(0.5, 2 + (item.z * 0.06)));
            const styleObj = `stroke-width: ${strokeWidth}; stroke: ${bond.color || '#000'};`;

            const absCos = Math.abs(dx / len);
            const absSin = Math.abs(dy / len);
            const r1 = (data1 && !data1.isHidden) ? (absCos * (data1.elemWidth / 2 + 4) + absSin * (data1.currentFontSize * 0.6)) : 0;
            const r2 = (data2 && !data2.isHidden) ? (absCos * (data2.elemWidth / 2 + 4) + absSin * (data2.currentFontSize * 0.6)) : 0;
            
            if (len <= r1 + r2) return; 
            
            const sx = x1 + (dx / len) * r1;
            const sy = y1 + (dy / len) * r1;
            const ex = x2 - (dx / len) * r2;
            const ey = y2 - (dy / len) * r2;

            const offset = bond.spacing || (uiState ? uiState.globalBondSpacing : 6);
            // Linie mit Lücken, wo eine vordere Bindung kreuzt
            const bands = crossings.get(bond);
            const line = (ax: number, ay: number, bx: number, by: number) =>
                (bands ? visiblePieces(ax, ay, bx, by, bands) : [[0, 1]]).map(([t0, t1]) =>
                    `  <line class="bond" x1="${ax + (bx - ax) * t0}" y1="${ay + (by - ay) * t0}" x2="${ax + (bx - ax) * t1}" y2="${ay + (by - ay) * t1}" style="${styleObj}" />\n`).join("");

            if (bond.type === 1 && bond.bow) {
                const c = curvedBondPath(x1, y1, x2, y2, bond.bow, r1, r2);
                svg += `  <path class="bond" d="M ${c.sx} ${c.sy} Q ${c.cx} ${c.cy} ${c.ex} ${c.ey}" fill="none" style="${styleObj}" />\n`;
            } else if (bond.type === 1) {
                svg += line(sx, sy, ex, ey);
            } else if (bond.type === 8) {
                svg += line(sx, sy, ex, ey).replace(/style="/g, `stroke-dasharray="${(strokeWidth * 2.2).toFixed(1)} ${(strokeWidth * 1.8).toFixed(1)}" style="`);
            } else if (bond.type === 7) {
                const w = wavyPoints(x2, y2, dx / len, dy / len, len);
                svg += line(sx, sy, x2, y2);
                svg += `  <polyline points="${w.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")}" fill="none" style="${styleObj}" />\n`;
            } else if (bond.type === 2) {
                const a1Conns = allBonds.filter(b => b.id1 === a1.id || b.id2 === a1.id).length;
                const a2Conns = allBonds.filter(b => b.id1 === a2.id || b.id2 === a2.id).length;
                
                if (a1Conns === 1 || a2Conns === 1) {
                    const hOff = offset / 2;
                    svg += line(sx + nx * hOff, sy + ny * hOff, ex + nx * hOff, ey + ny * hOff);
                    svg += line(sx - nx * hOff, sy - ny * hOff, ex - nx * hOff, ey - ny * hOff);
                } else {
                    const dir = calculateBondOffsetDirection(a1, a2, allBonds, allAtoms);
                    const shX = nx * (offset * dir), shY = ny * (offset * dir);
                    const px = (dx / len) * 3, py = (dy / len) * 3; 
                    svg += line(sx, sy, ex, ey);
                    svg += line(sx + shX + px, sy + shY + py, ex + shX - px, ey + shY - py);
                }
            } else if (bond.type === 3) {
                svg += line(sx, sy, ex, ey);
                svg += line(sx + nx * offset, sy + ny * offset, ex + nx * offset, ey + ny * offset);
                svg += line(sx - nx * offset, sy - ny * offset, ex - nx * offset, ey - ny * offset);
            } else if (bond.type === 4) { 
                svg += `  <line class="bond" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" style="${styleObj}" />\n`;
                const headlen = 12;
                const angle = Math.atan2(dy, dx);
                const h1x = ex - headlen * Math.cos(angle - Math.PI / 6);
                const h1y = ey - headlen * Math.sin(angle - Math.PI / 6);
                const h2x = ex - headlen * Math.cos(angle + Math.PI / 6);
                const h2y = ey - headlen * Math.sin(angle + Math.PI / 6);
                svg += `  <line class="bond" x1="${ex}" y1="${ey}" x2="${h1x}" y2="${h1y}" style="${styleObj}" />\n`;
                svg += `  <line class="bond" x1="${ex}" y1="${ey}" x2="${h2x}" y2="${h2y}" style="${styleObj}" />\n`;
            } else if (bond.type === 5) { 
                const ew = wedgeHalfWidth(len, 2, item.z), sw = Math.min(1.0, ew * 0.3);
                svg += `  <polygon points="${sx + nx * sw},${sy + ny * sw} ${sx - nx * sw},${sy - ny * sw} ${ex - nx * ew},${ey - ny * ew} ${ex + nx * ew},${ey + ny * ew}" fill="${bond.color || '#000'}" />\n`;
            } else if (bond.type === 6) { 
                for (const { t: frac, half: cw } of hashMarks(len, Math.hypot(ex - sx, ey - sy), 2, item.z)) {
                    const cx = sx + (ex - sx) * frac, cy = sy + (ey - sy) * frac;
                    if (bands && insideBands(cx, cy, bands)) continue;
                    svg += `  <line class="bond" x1="${cx + nx * cw}" y1="${cy + ny * cw}" x2="${cx - nx * cw}" y2="${cy - ny * cw}" style="${styleObj}" />\n`;
                }
            }
        } else {
            // --- ATOME ZEICHNEN ---
            const { atom } = item;
            const data = atomData.get(atom.id);
            if (!data) return;
            const fill = atom.color || '#000';
            const lpDots = lonePairDots(atom, atom.x + offX, atom.y + offY, data.isHidden, data.bgRadiusX, data.bgRadiusY, data.currentFontSize)
                .map(d => `  <circle cx="${d.x}" cy="${d.y}" r="${d.r}" fill="${fill}" />\n`).join("");
            if (data.isHidden) {
                // Unbeschriftetes C (z. B. Carben im Ring): nur Elektronen zeichnen
                svg += lpDots;
                if (atom.radical) {
                    const angle = atom.chargeAngle !== undefined ? atom.chargeAngle : -Math.PI / 2;
                    const rr = data.currentFontSize * 0.45, r = Math.max(2, data.currentFontSize * 0.15);
                    const cx = atom.x + offX + Math.cos(angle) * rr, cy = atom.y + offY + Math.sin(angle) * rr;
                    const dots = radicalCount(atom) >= 2 ? pairDots(cx, cy, angle, 0, 0, data.currentFontSize, 0.55) : [{ x: cx, y: cy }];
                    svg += dots.map(d => `  <circle cx="${d.x}" cy="${d.y}" r="${r}" fill="${fill}" />\n`).join("");
                }
                return;
            }

            const ax = atom.x + offX + data.shiftX; 
            const ay = atom.y + offY;
            
            let additions = lpDots;
            if (atom.charge) {
                const isPositive = atom.charge > 0;
                const absCharge = Math.abs(atom.charge);
                const angle = atom.chargeAngle !== undefined ? atom.chargeAngle : (data.bondOnRight ? -Math.PI * 0.8 : -Math.PI * 0.2);
                
                const badgeX = ax + Math.cos(angle) * (data.bgRadiusX + data.currentFontSize * 0.25);
                const badgeY = ay + Math.sin(angle) * (data.bgRadiusY + data.currentFontSize * 0.25);
                const badgeRadius = Math.max(7 * data.scale, data.currentFontSize * 0.42);

                additions += `  <circle cx="${badgeX}" cy="${badgeY}" r="${badgeRadius}" fill="#fff" stroke="${atom.color || '#000'}" stroke-width="${1.5 * data.scale}" />\n`;
                
                const chargeFontSize = Math.max(10 * data.scale, fontSize * 0.6);
                const textCenterY = badgeY + (chargeFontSize * 0.12);
                
                additions += `  <text font-family="${data.fontToUse}" font-weight="bold" font-size="${chargeFontSize}px" fill="${atom.color || '#000'}" x="${badgeX}" y="${textCenterY}" text-anchor="middle" dominant-baseline="central">${isPositive ? "+" : "-"}</text>\n`;
                
                if (absCharge > 1) {
                    const numFontSize = Math.max(12 * data.scale, fontSize * 0.7);
                    additions += `  <text font-family="${data.fontToUse}" font-weight="bold" font-size="${numFontSize}px" fill="${atom.color || '#000'}" x="${badgeX - badgeRadius - (fontSize * 0.1)}" y="${badgeY + (numFontSize * 0.12)}" text-anchor="end" dominant-baseline="central">${absCharge}</text>\n`;
                }
            }
            if (atom.radical) {
                const angle = atom.chargeAngle !== undefined ? atom.chargeAngle : (data.bondOnRight ? -Math.PI * 0.8 : -Math.PI * 0.2);
                const chargeOffset = atom.charge ? (data.currentFontSize * 0.85) : 0;
                const radX = ax + Math.cos(angle) * (data.bgRadiusX + data.currentFontSize * 0.25 + chargeOffset);
                const radY = ay + Math.sin(angle) * (data.bgRadiusY + data.currentFontSize * 0.25 + chargeOffset);
                const dots = radicalCount(atom) >= 2 ? pairDots(radX, radY, angle, 0, 0, data.currentFontSize, 0.55) : [{ x: radX, y: radY }];
                additions += dots.map(d => `  <circle cx="${d.x}" cy="${d.y}" r="${Math.max(2, data.currentFontSize*0.15)}" fill="${atom.color || '#000'}" />\n`).join("");
            }

            const svgLabel = buildSvgRichText(data.rawLabel, data.currentFontSize);
            svg += `  <text class="atom-text" font-family="${data.fontToUse}" x="${ax}" y="${ay}" font-size="${data.currentFontSize}px" fill="${atom.color || '#000'}">${svgLabel}</text>\n`;
            svg += additions;
        }
    });

    svg += graphicsSVG(exportGraphics.filter(g => zOf(g) >= 0));

    const fam = uiState ? uiState.globalFontFamily : "Arial";
    for (const l of numLabels)
        svg += `  <text x="${l.x + offX}" y="${l.y + offY}" font-family="${xmlEsc(fam)}" font-size="${fontSize * 0.55}px" text-anchor="middle" dominant-baseline="central" fill="${color}" stroke="#fff" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${l.text}</text>\n`;
    for (const l of nameLabels)
        svg += `  <text x="${l.x + offX}" y="${l.y + offY}" font-family="${xmlEsc(fam)}" font-size="${fontSize * 0.8}px" text-anchor="middle" dominant-baseline="central" fill="${color}">${xmlEsc(l.text)}</text>\n`;

    // JSON-Escapes für < und &, damit die eingebetteten Daten gültiges XML bleiben
    const dataToEmbed = JSON.stringify({ atoms: exportAtoms, bonds: exportBonds, graphics: exportGraphics,
                                         ...(opts.labels === false ? {} : { structures: serializeStructures() }) })
        .replace(/</g, "\\u003c").replace(/&/g, "\\u0026");
    svg += `  <desc id="chemable-data">${dataToEmbed}</desc>\n`;
    svg += `</svg>`;
    
    return svg;
}

export function generateXYZ(atoms: Atom[]): string {
    if (atoms.length === 0) return "";
    let xyz = `${atoms.length}\nGenerated by Chemable Editor\n`;
    atoms.forEach(atom => {
        xyz += `${atom.element}\t${(atom.x * 0.05).toFixed(4)}\t${(atom.y * -0.05).toFixed(4)}\t${((atom.z || 0) * 0.05).toFixed(4)}\n`;
    });
    return xyz;
}

export function convertSdfToXyz(sdfData: string): string {
    const lines = sdfData.split('\n');
    if (lines.length < 4) throw new Error("Ungültiges SDF Format");
    const countLine = lines[3];
    const numAtoms = parseInt(countLine.substring(0, 3).trim(), 10);
    if (isNaN(numAtoms)) throw new Error("Atomanzahl konnte nicht gelesen werden");

    let xyz = `${numAtoms}\nGenerated by Chemable Editor (3D)\n`;
    for (let i = 0; i < numAtoms; i++) {
        const line = lines[4 + i];
        if (!line) continue;
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 4) xyz += `${parts[3]}\t${parseFloat(parts[0]).toFixed(4)}\t${parseFloat(parts[1]).toFixed(4)}\t${parseFloat(parts[2]).toFixed(4)}\n`;
    }
    return xyz;
}

export function generateHighResPNG(atoms: Atom[], bonds: Bond[], fontSize: number = 16): string | null {
    if (atoms.length === 0 && state.getGraphics().length === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    atoms.forEach(a => {
        if (a.element !== "DUMMY") {
            if (a.x < minX) minX = a.x;
            if (a.y < minY) minY = a.y;
            if (a.x > maxX) maxX = a.x;
            if (a.y > maxY) maxY = a.y;
        }
    });
    curvedBondPoints(bonds, atoms).forEach(p => {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    });

    const exportGraphics = liveGraphics(state.getGraphics(), atoms, fontSize * 0.55);
    for (const g of exportGraphics) {
        const b = graphicBounds(g); if (!b) continue;
        minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX);
        minY = Math.min(minY, b.minY); maxY = Math.max(maxY, b.maxY);
    }
    const nameLabels = structureLabels(fontSize);
    for (const l of nameLabels) {
        const { hw, hh } = labelBox(l, fontSize);
        minX = Math.min(minX, l.x - hw); maxX = Math.max(maxX, l.x + hw); maxY = Math.max(maxY, l.y + hh);
    }
    if (!Number.isFinite(minX)) return null;
    const padding = 40 + fontSize; 
    const width = (maxX - minX) + padding * 2;
    const height = (maxY - minY) + padding * 2;
    
    const scale = 4;
    
    const offscreenCanvas = document.createElement("canvas");
    offscreenCanvas.width = width * scale;
    offscreenCanvas.height = height * scale;
    const ctx = offscreenCanvas.getContext("2d");
    
    if (!ctx) return null;

    // Magischer Fix für den Hintergrund & 4x Zoom
    const originalReset = ctx.resetTransform.bind(ctx);
    ctx.resetTransform = () => {
        originalReset();
        ctx.scale(scale, scale); 
    };

    ctx.resetTransform();

    const exportOptions: any = {
        ...(uiState || {}), 
        fontSize: fontSize, 
        panX: -minX + padding, 
        panY: -minY + padding,
        showGrid: false,
        selectedAtomId: null,
        selectedAtomIds: new Set<number>(),
        dragStartAtom: null,
        lassoPath: [],
        graphics: exportGraphics,
        selectedGraphicIds: new Set<number>(),      
        graphicPreview: null,
        structureLabels: nameLabels,
    };

    drawScene(ctx, width, height, atoms, bonds, exportOptions);

    // drawScene leert die Fläche selbst – Hintergrund daher nachträglich darunterlegen
    if (!uiState.exportTransparent) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, offscreenCanvas.width, offscreenCanvas.height);
        ctx.restore();
    }

    return offscreenCanvas.toDataURL("image/png", 1.0);
}