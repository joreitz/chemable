import { uiState } from "./ui-state";
import { fragmentClick } from "../ui/fragment-tool";
import { state } from "../state";
import { renumbering, renumberClick } from "../chemistry/atom-numbers";
import { findAtomNearPosition, getBondAtCoords, centerOfPoints, rotatePoint, angleOfMouseMovement, isPointInPolygon, bowFromPoint, isAttachStub } from "../geometry";
import { setMode } from "../ui/toolbar";
import { calculateNewAtomPosition, replaceElement } from "../chemistry";
import { MOLECULE_TEMPLATES, TemplateData } from "../templates";
import { graphicsMouseDown, graphicsMouseMove, graphicsMouseUp, eraseGraphicAt, graphicAt } from "../graphics/graphics-tool";
import { toWorld, toClient, px, zoomAt, uiZoom } from "./view";
import { clearAll, toggleAtoms, toggleGraphic, inLasso, addToSelection, movableSelectedGraphics, moleculeOf } from "./selection";
import { geometryMouseDown, geometryMouseMove, geometryMouseUp } from "../chemistry/coordination-tool";
import { Atom, Bond } from "../types";
// src/core/mouse-interactions.ts  — Import-Zeile 8 ersetzen
import { pendingTemplate, templatePhase, cancelTemplate, templateBack,
         beginTemplateOrient, updateTemplatePreview, placeTemplate } from "../chemistry/template-manager";
import { initTextEditor, openTextEditor } from "../ui/text-editor"
import { rotateAtoms3D, rotateOrbitals3D } from "./projection-3d";
import { initContextMenu, openContextMenu, closeContextMenu } from "../ui/context-menu";
import { textAtomAt, openTextPopover } from "../ui/text-popover";
import { cycleRadical, toggleLonePair } from "../chemistry/electrons";
let rotationSaved = false;
let lassoAdds = false;                    // Strg+Lasso: zur Auswahl hinzufügen
let movingAtom: Atom | null = null;
// Undo-Schritt erst beim ersten echten Verschieben/Drehen anlegen, aber vor der Änderung
let changeSaved = false;
const saveOnce = () => { if (!changeSaved) { state.saveState(); changeSaved = true; } };
let bowingBond: Bond | null = null;      // Move-Modus: Mitte einer Einfachbindung ziehen = krümmen
let lastPanMouseX = 0;
let lastPanMouseY = 0;
let isRotating = false;
let rotationcenter: {x: number, y: number};
let initialAtomPosition = new Map<number, { x: number, y: number }>();
let initialOrbitalAxis = new Map<number, { x: number, y: number }>();
let initialGraphicPts = new Map<number, { x1: number; y1: number; x2: number; y2: number }>();   // markierte Pfeile/Formen beim Drehen   // eingerastete Orbitale beim Drehen der Auswahl
let atomToEdit: Atom | null = null;
const textEditorDiv = document.getElementById('custom-text-editor')!;
//const textEditorInput = document.getElementById('custom-text-input') as HTMLInputElement;
//const textEditorFlip = document.getElementById('custom-text-flip') as HTMLInputElement;
//const textEditorAlign = document.getElementById('custom-text-align') as HTMLInputElement;
let isRotating3D = false;
let lastMouseX = 0;
let lastMouseY = 0;
let alignSelection: Atom[] = [];

// Leertaste gedrückt halten = Ansicht verschieben (wie in Grafikprogrammen)
let spaceHeld = false;
const isTyping = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

// Pfeilende einrasten (Länge bleibt): bis 20° neben der Waagerechten oder Senkrechten genau darauf, dazwischen 30/45/60°
function snapArrow(start: { x: number; y: number }, x: number, y: number): { x: number; y: number } {
    const dx = x - start.x, dy = y - start.y, len = Math.hypot(dx, dy);
    if (len < 1) return { x, y };
    const raw = Math.atan2(dy, dx), axis = Math.round(raw / (Math.PI / 2)) * (Math.PI / 2), step = Math.PI / 12;
    const off = raw - axis;
    const ang = Math.abs(off) <= Math.PI / 9 ? axis : axis + Math.sign(off) * Math.max(2, Math.round(Math.abs(off) / step)) * step;
    return { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len };
}

// Klick mit dem Zeichenwerkzeug auf eine Bindung: Normal schaltet 1 → 2 → 3, Keil/Strich/Anknüpfung setzt den Typ
// (gleicher Typ nochmal: Richtung tauschen)
function bondClick(b: Bond) {
    state.saveState();
    if (uiState.currentBondType === 1) b.type = (b.type % 3) + 1;
    else if (uiState.currentBondType >= 5 && uiState.currentBondType <= 8) {
        if (b.type === uiState.currentBondType) { const t = b.id1; b.id1 = b.id2; b.id2 = t; }
        else { b.type = uiState.currentBondType; delete b.bow; }
    }
}

// Kurze Bindungen: Liegt der Klick nahe am Atom, aber deutlich auf einer Bindung (über ein Viertel ihrer Länge
// vom Atom entfernt), wird die Bindung bearbeitet. true = erledigt
function bondClickNearAtom(x: number, y: number, atom: Atom): boolean {
    const atoms = state.getAtoms();
    const b = getBondAtCoords(x, y, state.getBonds(), atoms, px(6));
    if (!b || b.type === 4) return false;
    const p = atoms.find(a => a.id === b.id1), q = atoms.find(a => a.id === b.id2);
    if (!p || !q) return false;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (Math.hypot(x - atom.x, y - atom.y) < len * 0.25) return false;
    bondClick(b);
    return true;
}

export function initMouseHandler(canvas: HTMLCanvasElement, render: () => void) {
    document.addEventListener("keydown", e => {
        if (e.key !== " " || isTyping(e.target)) return;
        e.preventDefault();                  // sonst "klickt" die Leertaste den zuletzt benutzten Knopf
        if (!spaceHeld) { spaceHeld = true; if (!uiState.isPanning) canvas.style.cursor = "grab"; }
    });
    document.addEventListener("keyup", e => {
        if (e.key !== " " || isTyping(e.target)) return;
        e.preventDefault();
        spaceHeld = false;
        if (!uiState.isPanning) setMode(uiState.editMode);
    });

    let activeChargeAtom: any = null;
    let activeLonePair: { atom: Atom; idx: number } | null = null;
    canvas.addEventListener('mousedown', (e) => {
        
        if (e.button === 1 || (e.button === 0 && (e.shiftKey || spaceHeld || uiState.editMode === "pan"))) {
            uiState.isPanning = true;
            lastPanMouseX = e.clientX;
            lastPanMouseY = e.clientY;
            canvas.style.cursor = "grabbing";
            return; 
        }
        
        // Atome der Reihe nach nummerieren
        if (renumbering() && e.button === 0) {
            const w = toWorld(e.clientX, e.clientY, canvas);
            renumberClick(findAtomNearPosition(w.x, w.y, state.getAtoms(), px(20)) ?? null);
            render();
            return;
        }

        if (e.button === 2 && e.shiftKey) {
            isRotating3D = true; changeSaved = false;
            lastMouseX = e.clientX; lastMouseY = e.clientY;
            canvas.style.cursor = "grabbing";
            return;
        }

        if (uiState.editMode === "geometry") {
            const rect = canvas.getBoundingClientRect();
            const w = toWorld(e.clientX, e.clientY, canvas);
            geometryMouseDown(w.x, w.y, e, render);
            return;
        }

        if (e.button === 2 && pendingTemplate) {
            templateBack(render);          
            return; 
        }

        if (uiState.editMode === "align_3d" && e.button === 0) {
            const atoms = state.getAtoms();
            const rect = canvas.getBoundingClientRect();
            const { x, y } = toWorld(e.clientX, e.clientY, canvas);

            const clickedAtom = findAtomNearPosition(x, y, atoms, px(20));
            if (clickedAtom) {
                if (!alignSelection.some(a => a.id === clickedAtom.id)) {
                    alignSelection.push(clickedAtom);
                }

                if (alignSelection.length === 2) {
                    const a1 = alignSelection[0];
                    const a2 = alignSelection[1];
                    const dx = a2.x - a1.x;
                    const dy = a2.y - a1.y;
                    
                    const currentAngle = Math.atan2(dy, dx);
                    const targetAngle = -Math.PI / 2;
                    const deltaAngle = targetAngle - currentAngle;

                    const cx = (a1.x + a2.x) / 2;
                    const cy = (a1.y + a2.y) / 2;

                    rotationSaved = false;
                    atoms.forEach(a => {
                        const rot = rotatePoint({x: a.x, y: a.y}, {x: cx, y: cy}, deltaAngle);
                        a.x = rot.x;
                        a.y = rot.y;
                        
                        if (a.orig3DX !== undefined && a.orig3DY !== undefined) {
                            const rot3D = rotatePoint({x: a.orig3DX, y: a.orig3DY}, {x: cx, y: cy}, deltaAngle);
                            a.orig3DX = rot3D.x;
                            a.orig3DY = rot3D.y;
                        }
                    });
                    alignSelection = []; 
                }
                render();
            }
            return;
        }
    
        if (pendingTemplate && e.button === 0) {
            if (templatePhase === "hover") beginTemplateOrient(uiState.currentMouseX, uiState.currentMouseY, render);
            else placeTemplate(render);
            return;
        }

        if (uiState.editMode === "rotate_3d" && e.button === 0) {
            isRotating3D = true; changeSaved = false;
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
            return;
        }

        if (uiState.editMode === "lone_pair") {
            const atoms = state.getAtoms();
            const a = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(20));
            if (a && a.element !== "TEXT") {
                state.saveState();
                const dx = uiState.currentMouseX - a.x, dy = uiState.currentMouseY - a.y;
                // Klick genau aufs Atom: freie Stelle wählen; sonst in Klickrichtung
                const angle = Math.hypot(dx, dy) > 5 ? Math.atan2(dy, dx) : null;
                const idx = toggleLonePair(a, atoms, state.getBonds(), angle, e.button === 2);
                activeLonePair = idx >= 0 ? { atom: a, idx } : null;
                render();
            }
            return;
        }

        if (uiState.editMode === "charge_plus" || uiState.editMode === "charge_minus" || uiState.editMode === "radical") {
            const atoms = state.getAtoms();
            const clickedAtom = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(20));
            
            if (clickedAtom) {
                state.saveState();
                const isReverse = e.button === 2; 

                if (uiState.editMode === "charge_plus") {
                    clickedAtom.charge = (clickedAtom.charge || 0) + (isReverse ? -1 : 1);
                } else if (uiState.editMode === "charge_minus") {
                    clickedAtom.charge = (clickedAtom.charge || 0) + (isReverse ? 1 : -1);
                } else if (uiState.editMode === "radical") {
                    cycleRadical(clickedAtom, isReverse ? -1 : 1);
                }
                
                activeChargeAtom = clickedAtom;
                
                activeChargeAtom.chargeAngle = Math.atan2(uiState.currentMouseY - clickedAtom.y, uiState.currentMouseX - clickedAtom.x);
                render();
            }
            return; 
        }

        const rect = canvas.getBoundingClientRect();
        const { x, y } = toWorld(e.clientX, e.clientY, canvas);
        const atoms = state.getAtoms();
        const bonds = state.getBonds();

        // Fragment-Werkzeug: Klick schneidet eine Bindung oder nimmt den Schnitt zurück. Die Zeichnung
        // ändert sich dabei nicht, deshalb auch kein saveState.
        if (uiState.editMode === "fragment") {
            if (e.button === 0) { fragmentClick(x, y, px(10)); render(); }
            return;
        }

        if (graphicsMouseDown(x, y, e, render)) return;

        if (e.button === 2) {
            const selectedIDs = state.getSelectedAtomIds();
            // Rechtsklick auf einen Text (der nicht zur Auswahl gehört): kopieren / Link öffnen
            const txt = textAtomAt(x, y);
            if (txt && !selectedIDs.has(txt.id)) { openTextPopover(txt, e.clientX, e.clientY, canvas); return; }
            const movG = movableSelectedGraphics();
            if (selectedIDs.size > 0 || movG.length) {
                isRotating = true;
                uiState.dragStartX = x; 
                uiState.dragStartY = y;
                
                const selectedAtoms = atoms.filter(atom => selectedIDs.has(atom.id));
                initialAtomPosition.clear();
                initialOrbitalAxis.clear();
                initialGraphicPts.clear();
                for (const g of state.getGraphics())
                    if (g.anchor != null && selectedIDs.has(g.anchor)) initialOrbitalAxis.set(g.id, { x: g.x2 - g.x1, y: g.y2 - g.y1 });
                for (const g of movG) initialGraphicPts.set(g.id, { x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2 });
                selectedAtoms.forEach(atom => {
                    initialAtomPosition.set(atom.id, {x: atom.x, y: atom.y});
                });
                rotationcenter = centerOfPoints([...selectedAtoms.map(a => ({x: a.x, y: a.y})),
                    ...movG.flatMap(g => [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }])]);
                rotationSaved = false;     // Undo-Schritt erst beim ersten Ziehen
            }
            return;
        }
    
        if (e.button === 0) {
            uiState.dragStartX = x;
            uiState.dragStartY = y;
    
            if (uiState.editMode === "text") {
                state.saveState();
                const textAtom: Atom = { id: state.getNextId(), element: "TEXT", customLabel: "Text", x, y };
                state.addAtom(textAtom);
                openTextEditor(textAtom, canvas); // Öffnet sofort das Eingabefeld!
                render();
                return;
            } 
            else if (uiState.editMode === "arrow") {
                uiState.dragStartAtom = { id: Date.now(), element: "DUMMY", x, y };
                return;
            } 
            else if (uiState.editMode === "draw") {
                uiState.dragStartAtom = findAtomNearPosition(x, y, atoms, px(20));
                
                if (uiState.dragStartAtom && uiState.dragStartAtom.element === "TEXT") {
                    uiState.dragStartAtom = null;
                }
            }
            else if (uiState.editMode === "move") {
                changeSaved = false;
                movingAtom = findAtomNearPosition(x, y, atoms, px(20));
                if (!movingAtom) {
                    const b = getBondAtCoords(x, y, bonds, atoms, px(10));
                    if (b && b.type === 1) { state.saveState(); bowingBond = b; }
                }
            } 
            else if (uiState.editMode === "erase") {
                const atomHit = findAtomNearPosition(x, y, atoms, px(20));
                if (atomHit) {
                    state.saveState(); 
                    state.setAtoms(atoms.filter(a => a.id !== atomHit.id));
                    state.setBonds(bonds.filter(b => b.id1 !== atomHit.id && b.id2 !== atomHit.id));
                } else {
                    const bondHit = getBondAtCoords(x, y, bonds, atoms, px(10));
                    if (bondHit) {
                        state.saveState(); 
                        state.setBonds(bonds.filter(b => b !== bondHit));
                    } else eraseGraphicAt(x, y);       // Kanten, Pfeile, Kästen, Orbital-Konturen
                }
            } else if (uiState.editMode === "select") {
                const clickedAtom = findAtomNearPosition(x, y, atoms, px(20));
                const clickedBond = clickedAtom ? null : getBondAtCoords(x, y, bonds, atoms, px(10));
                const clickedGraphic = clickedAtom || clickedBond ? null : graphicAt(x, y);
                const selectedIDs = state.getSelectedAtomIds();
                const ctrl = e.ctrlKey || e.metaKey;

                if (ctrl) {
                    // Strg: Auswahl ergänzen – Klick schaltet um, Lasso fügt hinzu (wie bei Text)
                    if (clickedAtom) toggleAtoms([clickedAtom.id]);
                    else if (clickedBond) toggleAtoms([clickedBond.id1, clickedBond.id2]);
                    else if (clickedGraphic) toggleGraphic(clickedGraphic.id);
                    else { lassoAdds = true; uiState.lassoPath = [{ x, y }]; }
                }
                else if ((clickedAtom && selectedIDs.has(clickedAtom.id)) ||
                         (clickedBond && selectedIDs.has(clickedBond.id1) && selectedIDs.has(clickedBond.id2)) ||
                         (clickedGraphic && state.getSelectedGraphicIds().has(clickedGraphic.id))) {
                    uiState.isDraggingSelection = true;
                    state.saveState();
                }
                else {
                    clearAll();
                    lassoAdds = false;
                    uiState.lassoPath = [{ x, y }];
                }
            }
        }
        render();
    });

    canvas.addEventListener('mousemove', (e) => {
        
        const rect = canvas.getBoundingClientRect();
        const wm = toWorld(e.clientX, e.clientY, canvas);
        uiState.currentMouseX = wm.x;
        uiState.currentMouseY = wm.y;
        if (graphicsMouseMove(uiState.currentMouseX, uiState.currentMouseY, e, render)) return;

        if (isRotating3D) {
            const dx = e.clientX - lastMouseX;
            const dy = e.clientY - lastMouseY;
            if (dx || dy) saveOnce();
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;

            rotateAtoms3D(state.getAtoms(), dx, dy);
            rotateOrbitals3D(state.getGraphics(), state.getAtoms(), dx, dy);
            render();
            return;
        }

        if (uiState.isPanning) {
            uiState.panX += (e.clientX - lastPanMouseX) * uiZoom();
            uiState.panY += (e.clientY - lastPanMouseY) * uiZoom();
            lastPanMouseX = e.clientX;
            lastPanMouseY = e.clientY;
            
            if (textEditorDiv.style.display === 'block' && atomToEdit) {
                const rect = canvas.getBoundingClientRect();
                const sc = toClient(atomToEdit.x, atomToEdit.y, canvas);
                textEditorDiv.style.left = sc.x + 'px';
                textEditorDiv.style.top = (sc.y - 50) + 'px';
            }
            
            render();
            return;
        }

        if (geometryMouseMove(uiState.currentMouseX, uiState.currentMouseY, e, render)) return;
    
        if (pendingTemplate) {
            updateTemplatePreview(uiState.currentMouseX, uiState.currentMouseY, render, e.ctrlKey);            
            return; 
        }
        
        if (activeChargeAtom) {
            activeChargeAtom.chargeAngle = Math.atan2(uiState.currentMouseY - activeChargeAtom.y, uiState.currentMouseX - activeChargeAtom.x);
            render();
            return;
        }
        if (activeLonePair) {
            const { atom, idx } = activeLonePair;
            if (atom.lonePairs && idx < atom.lonePairs.length)
                atom.lonePairs[idx] = Math.atan2(uiState.currentMouseY - atom.y, uiState.currentMouseX - atom.x);
            render();
            return;
        }

        if ((uiState.editMode === "draw" || uiState.editMode === "arrow") && uiState.dragStartAtom) {
            if (uiState.editMode === "arrow") {
                // Reaktionspfeile rasten waagerecht, senkrecht und auf 30/45/60° ein (Strg: frei)
                if (!e.ctrlKey) {
                    const p = snapArrow(uiState.dragStartAtom, uiState.currentMouseX, uiState.currentMouseY);
                    uiState.currentMouseX = p.x; uiState.currentMouseY = p.y;
                }
            } else if (!e.ctrlKey) {
                const dx = uiState.currentMouseX - uiState.dragStartAtom.x;
                const dy = uiState.currentMouseY - uiState.dragStartAtom.y;
                const rawDist = Math.sqrt(dx*dx + dy*dy);
                
                if (rawDist > 10) {
                    const standardLength = uiState.currentBondLength; 
                    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
                    
                    uiState.currentMouseX = uiState.dragStartAtom.x + Math.cos(angle) * standardLength;
                    uiState.currentMouseY = uiState.dragStartAtom.y + Math.sin(angle) * standardLength;
                }
            }
            render();
        }
        else if (isRotating && (rotationSaved || Math.hypot(uiState.currentMouseX - uiState.dragStartX, uiState.currentMouseY - uiState.dragStartY) > 4)) {
            if (!rotationSaved) { state.saveState(); rotationSaved = true; }
            const currentAngle = angleOfMouseMovement({x: uiState.currentMouseX, y: uiState.currentMouseY}, rotationcenter);
            const startAngle = angleOfMouseMovement({x: uiState.dragStartX, y: uiState.dragStartY}, rotationcenter);
            const angleDelta = currentAngle - startAngle;
    
            const atoms = state.getAtoms();
            const selectedIDs = state.getSelectedAtomIds();
            const selectedAtoms = atoms.filter(atom => selectedIDs.has(atom.id));
    
            selectedAtoms.forEach(atom => {
                const initialPos = initialAtomPosition.get(atom.id);
                if (initialPos) {
                    const rotated = rotatePoint(initialPos, rotationcenter, angleDelta);
                    atom.x = rotated.x;
                    atom.y = rotated.y;
                }
            });
            for (const g of state.getGraphics()) {
                const p = initialGraphicPts.get(g.id);
                if (p) {
                    const q1 = rotatePoint({ x: p.x1, y: p.y1 }, rotationcenter, angleDelta), q2 = rotatePoint({ x: p.x2, y: p.y2 }, rotationcenter, angleDelta);
                    g.x1 = q1.x; g.y1 = q1.y; g.x2 = q2.x; g.y2 = q2.y;
                    continue;
                }
                const ax = initialOrbitalAxis.get(g.id); if (!ax) continue;
                const c = Math.cos(angleDelta), s = Math.sin(angleDelta);
                g.x2 = g.x1 + ax.x * c - ax.y * s; g.y2 = g.y1 + ax.x * s + ax.y * c;
            }
            render();
        } 
        else if (uiState.editMode === "move" && bowingBond) {
            const b = bowingBond, atoms = state.getAtoms();
            const a1 = atoms.find(a => a.id === b.id1), a2 = atoms.find(a => a.id === b.id2);
            if (a1 && a2) { b.bow = bowFromPoint(a1, a2, uiState.currentMouseX, uiState.currentMouseY); if (!b.bow) delete b.bow; }
            render();
        }
        else if (uiState.editMode === "move" && movingAtom) {
            saveOnce();
            let targetX = uiState.currentMouseX;
            let targetY = uiState.currentMouseY;
    
            if (!e.ctrlKey) {
                const bonds = state.getBonds();
                const atoms = state.getAtoms();
                
                const connectedBonds = bonds.filter(b => b.id1 === movingAtom!.id || b.id2 === movingAtom!.id);
    
                if (connectedBonds.length === 1) {
                    const neighborId = connectedBonds[0].id1 === movingAtom!.id ? connectedBonds[0].id2 : connectedBonds[0].id1;
                    const neighbor = atoms.find(a => a.id === neighborId);
                    
                    if (neighbor) {
                        const dx = uiState.currentMouseX - neighbor.x;
                        const dy = uiState.currentMouseY - neighbor.y;
                        
                        const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
                        
                        targetX = neighbor.x + Math.cos(angle) * uiState.currentBondLength;
                        targetY = neighbor.y + Math.sin(angle) * uiState.currentBondLength;
                    }
                } else {
                    const snapGrid = 15; // 15px Raster fühlt sich beim freien Bewegen sehr gut an
                    targetX = Math.round(uiState.currentMouseX / snapGrid) * snapGrid;
                    targetY = Math.round(uiState.currentMouseY / snapGrid) * snapGrid;
                }
            }
    
            movingAtom.x = targetX;
            movingAtom.y = targetY;
            render();
        } 
        else if (uiState.editMode === "select") {
            if (uiState.isDraggingSelection) {
                const dx = uiState.currentMouseX - uiState.dragStartX;
                const dy = uiState.currentMouseY - uiState.dragStartY;
                const atoms = state.getAtoms();
                const selectedIds = state.getSelectedAtomIds();
            
                atoms.forEach(atom => {
                    if (selectedIds.has(atom.id)) {
                        atom.x += dx;
                        atom.y += dy;
                    }
                });
                for (const g of movableSelectedGraphics()) { g.x1 += dx; g.y1 += dy; g.x2 += dx; g.y2 += dy; }

                uiState.dragStartX = uiState.currentMouseX;
                uiState.dragStartY = uiState.currentMouseY;
                render();
            } 
            else if (uiState.lassoPath.length > 0) {
                const lastPoint = uiState.lassoPath[uiState.lassoPath.length - 1];
                const dx = uiState.currentMouseX - lastPoint.x;
                const dy = uiState.currentMouseY - lastPoint.y;
                const dist = Math.sqrt(dx*dx + dy*dy);
    
                if (dist > 5) {
                    uiState.lassoPath.push({ x: uiState.currentMouseX, y: uiState.currentMouseY });
                    render(); 
                }
            }
        } 
        
    });

    canvas.addEventListener('mouseup', (e) => {
        
        if (uiState.isPanning) {
            uiState.isPanning = false;
            setMode(uiState.editMode); 
            return;
        }
        
        if (isRotating3D) {
            isRotating3D = false; changeSaved = false;
            setMode(uiState.editMode);
            return;
        }

        // Rechtsklick auf die Auswahl: gezogen = gedreht, sonst Kontextmenü
        if (isRotating) {
            isRotating = false;
            initialAtomPosition.clear();
            if (!rotationSaved) openContextMenu(e.clientX, e.clientY);
            rotationSaved = false;
            return;
        }

        const rect = canvas.getBoundingClientRect();
        let { x, y } = toWorld(e.clientX, e.clientY, canvas);
        if (graphicsMouseUp(x, y, e, render)) return;
        if (geometryMouseUp(render)) return;

        if (isRotating3D) {
            isRotating3D = false; changeSaved = false;
            return;
        }

        if (activeChargeAtom) {
            activeChargeAtom = null;
            return;
        }
        if (activeLonePair) { activeLonePair = null; return; }

        if (uiState.editMode === "draw" && uiState.dragStartAtom && !e.ctrlKey) {
            const dx = x - uiState.dragStartAtom.x;
            const dy = y - uiState.dragStartAtom.y;
            const rawDist = Math.sqrt(dx*dx + dy*dy);
            
            if (rawDist > 10) {
                const standardLength = uiState.currentBondLength;
                const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
                
                x = uiState.dragStartAtom.x + Math.cos(angle) * standardLength;
                y = uiState.dragStartAtom.y + Math.sin(angle) * standardLength;
            }
        }
    
        if (uiState.editMode === "move") {
            movingAtom = null; changeSaved = false;
            bowingBond = null;
            return;
        }
    
        if (uiState.editMode === "select") {
            if (uiState.isDraggingSelection) {
                uiState.isDraggingSelection = false;
            } 
            else if (uiState.lassoPath.length > 0) {
                uiState.lassoPath.push({x: uiState.lassoPath[0].x, y: uiState.lassoPath[0].y});
                const hit = inLasso(uiState.lassoPath);
                if (lassoAdds) addToSelection(hit.atoms, hit.graphics);
                else { state.selectAtoms(hit.atoms); state.selectGraphics(hit.graphics); }
                lassoAdds = false;
                uiState.lassoPath = [];
                render();
            }
            return; 
        }
    
        if (uiState.editMode === "erase") return;
    
        if (uiState.editMode === "draw" || uiState.editMode === "arrow") {
            const atoms = state.getAtoms();
            const bonds = state.getBonds();
            const distance = Math.sqrt((x - uiState.dragStartX)**2 + (y - uiState.dragStartY)**2);
            const wasDragging = distance > 10;
            const currentEl = state.getCurrentElement(); 
    
            if (uiState.dragStartAtom) {
                if (uiState.editMode === "arrow") {
                    if (wasDragging) {
                        if (!e.ctrlKey) ({ x, y } = snapArrow(uiState.dragStartAtom, x, y));
                        state.saveState();
                        const startAtom: Atom = { id: state.getNextId(), element: "DUMMY", x: uiState.dragStartAtom.x, y: uiState.dragStartAtom.y };
                        state.addAtom(startAtom);
                        const endAtom: Atom = { id: state.getNextId(), element: "DUMMY", x, y };
                        state.addAtom(endAtom);
                        state.addBond({ id1: startAtom.id, id2: endAtom.id, type: 4 });
                    }
                    uiState.dragStartAtom = null;
                    render();
                    return;
                }
    
                let dragEndAtom = findAtomNearPosition(x, y, atoms, px(20));
    
                if (dragEndAtom && dragEndAtom.element === "TEXT") {
                    dragEndAtom = null;
                }
    
                if (dragEndAtom && dragEndAtom.id !== uiState.dragStartAtom.id) {
                    const exists = bonds.some(b => 
                        (b.id1 === uiState.dragStartAtom!.id && b.id2 === dragEndAtom.id) || 
                        (b.id1 === dragEndAtom.id && b.id2 === uiState.dragStartAtom!.id)
                    );
                    if (!exists) {
                        state.saveState();
                        state.addBond({ id1: uiState.dragStartAtom.id, id2: dragEndAtom.id, type: uiState.currentBondType });
                    } else if (uiState.currentBondType >= 5) {
                        // Keil/Strich über eine vorhandene Bindung ziehen: umwandeln, schmales Ende am Startatom
                        const b = bonds.find(b => (b.id1 === uiState.dragStartAtom!.id && b.id2 === dragEndAtom.id) ||
                                                  (b.id1 === dragEndAtom.id && b.id2 === uiState.dragStartAtom!.id))!;
                        state.saveState();
                        b.type = uiState.currentBondType; b.id1 = uiState.dragStartAtom.id; b.id2 = dragEndAtom.id; delete b.bow;
                    }
                } else if (!wasDragging && bondClickNearAtom(x, y, uiState.dragStartAtom)) {
                    // Klick auf die Mitte einer kurzen Bindung (z. B. aus ChemDraw): gilt der Bindung, nicht dem Atom
                } else {
                    if (wasDragging) {
                        state.saveState();
                        const newAtom: Atom = { id: state.getNextId(), element: currentEl, x, y };
                        state.addAtom(newAtom);
                        state.addBond({ id1: uiState.dragStartAtom.id, id2: newAtom.id, type: uiState.currentBondType });
                    } else if (uiState.dragStartAtom.element !== currentEl && !isAttachStub(uiState.dragStartAtom.id, bonds)) {
                        // Ipso wie in ChemDraw: Klick mit einem anderen Element ersetzt das Atom
                        state.saveState();
                        replaceElement(uiState.dragStartAtom, currentEl);
                    } else {
                        const pos = calculateNewAtomPosition(uiState.dragStartAtom, bonds, atoms, uiState.currentBondLength);
                        const neighbor = findAtomNearPosition(pos.x, pos.y, atoms, 10); 
                        
                        if (!neighbor) {
                            state.saveState();
                            const newAtom: Atom = { id: state.getNextId(), element: currentEl, x: pos.x, y: pos.y };
                            state.addAtom(newAtom);
                            state.addBond({ id1: uiState.dragStartAtom.id, id2: newAtom.id, type: uiState.currentBondType });
                        }
                    }
                }
                uiState.dragStartAtom = null; // Reset
            } else if (uiState.editMode === "draw") {
                const clickedBond = getBondAtCoords(x, y, bonds, atoms, px(10));
                
                if (clickedBond && !wasDragging) {
                    bondClick(clickedBond);
                } else if (!wasDragging && !clickedBond) {
                    state.saveState();
                    const newAtom: Atom = { id: state.getNextId(), element: currentEl, x, y };
                    state.addAtom(newAtom);
                }
            }
        }
        render();
    });
    // Mausrad: Strg (oder Touchpad-Pinch) zoomt zum Mauszeiger, sonst Ansicht verschieben (Shift: waagrecht).
    // Im Geometry-Modus dreht das Rad ohne Strg die Geometrie (geometry-menu).
    canvas.addEventListener('wheel', (e) => {
        const r = canvas.getBoundingClientRect();
        const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const d = Math.max(-150, Math.min(150, e.deltaY * unit));
            zoomAt(Math.exp(-d * 0.0015), (e.clientX - r.left) * uiZoom(), (e.clientY - r.top) * uiZoom());
        } else {
            if (uiState.editMode === "geometry") return;
            e.preventDefault();
            uiState.panX -= (e.shiftKey ? e.deltaY : e.deltaX) * unit;
            uiState.panY -= (e.shiftKey ? 0 : e.deltaY) * unit;
        }
        const w = toWorld(e.clientX, e.clientY, canvas);
        uiState.currentMouseX = w.x; uiState.currentMouseY = w.y;
        render();
    }, { passive: false });

    // Doppelklick auf ein Atom oder eine Bindung: das ganze Molekül markieren (Strg: zur Auswahl hinzu)
    canvas.addEventListener('dblclick', (e) => {
        if (uiState.editMode !== "select" && uiState.editMode !== "move") return;
        const rect = canvas.getBoundingClientRect();
        const { x, y } = toWorld(e.clientX, e.clientY, canvas);
        const atoms = state.getAtoms(), bonds = state.getBonds();
        const a = findAtomNearPosition(x, y, atoms, px(20));
        const b = a ? null : getBondAtCoords(x, y, bonds, atoms, px(10));
        const start = a && a.element !== "TEXT" ? a.id : b && b.type !== 4 ? b.id1 : null;
        if (start == null) return;
        uiState.lassoPath = [];
        if (uiState.editMode !== "select") setMode("select");
        if (e.ctrlKey || e.metaKey) addToSelection(moleculeOf(start), []);
        else { clearAll(); state.selectAtoms(moleculeOf(start)); }
        render();
    });

    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mousedown', () => closeContextMenu(), true);
    initContextMenu(render);
}