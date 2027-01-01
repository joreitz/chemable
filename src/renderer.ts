export let verboose = true;
if (verboose) { console.log("Renderer will be loaded...") };

// --- IMPORTS ---
import { knowitallPlugin } from "./plugins/knowitall"; // KnowItAll als Plugin laden
import { ehtPlugin } from "./plugins/eht";
import { reactionNamePlugin } from "./plugins/reaction-name";
import { retroSuggestPlugin } from "./plugins/retro-suggest";
import { registerPlugin, triggerPluginStateChange, setPluginRenderHook } from "./plugin-manager";
import { drawFragmentOverlay } from "./ui/fragment-tool";
import { initUpdater } from "./io/updater";

import { state } from "./state";
import { drawScene } from "./draw";
import { uiState } from "./core/ui-state";
import { init3DViewer } from "./viewer3d";
import { initCubeViewer } from "./cube_viewer";
import { makeDockable } from "./ui/dock";

// --- MODULE IMPORTS ---
import { initToolbar } from "./ui/toolbar";
import { initSidePanel } from "./ui/side-panel";
import { initAnalyticsSide } from "./ui/analytics-side";
import { initMouseHandler } from "./core/mouse-interactions";
import { initHotkeys } from "./core/hotkeys";
import { initFileManager } from "./io/file-manager";
import { initTemplateMenu } from "./ui/template-menu";
import { initTextEditor } from "./ui/text-editor";
import { initPSEMenu } from "./ui/pse-menu";
import { initStyleMenu } from "./ui/style-menu";
import { pendingTemplatePreview, templateTargetAtom } from "./chemistry/template-manager";
import { initMoleculeData } from "./moldata/ui";

import { initShapeMenu } from "./ui/shape-menu";
import { initOrbitalMenu } from "./ui/orbital-menu";
import { initGeometryMenu } from "./ui/geometry-menu";
import { initZoomBadge } from "./ui/zoom-badge";
import { syncUiZoom, uiZoom, setUiZoom } from "./core/view";
import { initStructureMenu } from "./ui/structure-menu";
import { initProjectSidebar } from "./ui/project-sidebar";
import { initProject } from "./io/project";
import { initTablePanel } from "./ui/table-panel";
import { initReactionTemplates } from "./ui/reaction-templates";
import { embedId, initEmbedSession, initOfficeExport } from "./io/embed-session";
import { openOfficeDialog } from "./ui/office-integration";
import { initHelpGuide } from "./ui/help-guide";
import { runScheme } from "./io/scheme-builder";
import { ipcRenderer } from "electron";
import * as nodePath from "path";

// Unsichtbares Fenster der Kommandozeile (chemable --scheme …): kein Update-Check, kein Hinweis, Stil nicht zurückschreiben
const cliMode = new URLSearchParams(location.search).has("cli");
if (cliMode) (window as any).chemableCli = { runScheme };
import { initResidues, onResiduesChanged, openResiduesFolder } from "./chemistry/residues";
import { initMethods } from "./analytics/methods";
import { initLayout } from "./analytics/si-document";
import { openAnalytics } from "./analytics/analytics-panel";
import { syncStructures, structureLabels } from "./chemistry/structures";
import { extendNumbering } from "./chemistry/atom-numbers";
import { drawNameOverlay, setNameRerender } from "./ui/name-overlay";
import { drawReactionNameOverlay, setReactionRerender, pruneReactionName } from "./ui/reaction-name";
import { initOwnReactions } from "./chemistry/named-reaction";
import { drawRetroOverlay, setRetroRerender, pruneRetroSuggest } from "./ui/retro-suggest";
import { drawGeometryPreview } from "./chemistry/coordination-tool";
import { previewGraphic } from "./graphics/graphics-tool";

const canvas = document.getElementById('chemBoard') as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;


// --- RENDER-FUNKTION ---
function render() {
    syncStructures();
    extendNumbering();             // neue C-Atome nummerierter Strukturen bekommen die nächste Nummer
    drawScene(ctx, canvas.width, canvas.height, state.getAtoms(), state.getBonds(), {
        showValenceWarnings: uiState.showValenceWarnings,
        showGrid: uiState.showGrid,
        panX: uiState.panX,
        panY: uiState.panY,
        zoom: uiState.zoom,
        selectedAtomId: null, 
        dragStartAtom: uiState.dragStartAtom,
        mousePos: { x: uiState.currentMouseX, y: uiState.currentMouseY },
        lassoPath: uiState.lassoPath,
        selectedAtomIds: state.getSelectedAtomIds(),
        fontSize: uiState.currentFontSize, 
        globalBondSpacing: uiState.globalBondSpacing,
        globalFontFamily: uiState.globalFontFamily,
        globalColor: uiState.globalColor,
        showImplicitHydrogens: uiState.showImplicitHydrogens,
        globalLineWidth: uiState.globalLineWidth,
        atomPadding: uiState.atomPadding,
        graphics: state.getGraphics(),
        selectedGraphicIds: state.getSelectedGraphicIds(),
        graphicPreview: previewGraphic,
        labelHalo: uiState.labelHalo,
        structureLabels: structureLabels(uiState.currentFontSize),
    });
    drawNameOverlay(ctx, { zoom: uiState.zoom, panX: uiState.panX, panY: uiState.panY, fontSize: uiState.currentFontSize, fontFamily: uiState.globalFontFamily });
    pruneReactionName(state.getAtoms());
    drawReactionNameOverlay(ctx, { zoom: uiState.zoom, panX: uiState.panX, panY: uiState.panY, fontSize: uiState.currentFontSize });
    pruneRetroSuggest(state.getAtoms());
    drawRetroOverlay(ctx, { zoom: uiState.zoom, panX: uiState.panX, panY: uiState.panY, fontSize: uiState.currentFontSize });
    if (uiState.editMode === "fragment") drawFragmentOverlay(ctx, { zoom: uiState.zoom, panX: uiState.panX, panY: uiState.panY, fontSize: uiState.currentFontSize, fontFamily: uiState.globalFontFamily });

    if (pendingTemplatePreview) {
        ctx.save();
        ctx.setTransform(uiState.zoom, 0, 0, uiState.zoom, uiState.panX, uiState.panY);
        ctx.globalAlpha = 0.4; 
        ctx.strokeStyle = "#007bff";
        ctx.fillStyle = "#007bff";
        ctx.lineWidth = 2;
        
        if (templateTargetAtom) {
            ctx.beginPath();
            ctx.moveTo(templateTargetAtom.x, templateTargetAtom.y);
            ctx.lineTo(pendingTemplatePreview.atoms[0].x, pendingTemplatePreview.atoms[0].y);
            ctx.stroke();
        }
        
        pendingTemplatePreview.bonds.forEach(b => {
            const a1 = pendingTemplatePreview!.atoms.find(a => a.id === b.id1);
            const a2 = pendingTemplatePreview!.atoms.find(a => a.id === b.id2);
            if(a1 && a2) {
                ctx.beginPath();
                ctx.moveTo(a1.x, a1.y);
                ctx.lineTo(a2.x, a2.y);
                ctx.stroke();
            }
        });
        
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.font = `${uiState.currentFontSize}px sans-serif`;
        pendingTemplatePreview.atoms.forEach(a => {
            // Beschriftete Atome (Rest als Label, O, N …) mit Text, sonst ein Punkt
            const label = (a.customLabel ?? "").replace(/~/g, "") || (a.element !== "C" ? a.element : "");
            if (label) { ctx.fillText(label, a.x, a.y); return; }
            ctx.beginPath();
            ctx.arc(a.x, a.y, 4, 0, 2*Math.PI);
            ctx.fill();
        });
        ctx.restore();
    }
    drawGeometryPreview(ctx);
    triggerPluginStateChange();
}

// --- UNDO ---
function performRedo() {
    if (state.redo()) render();
}
function performUndo() {
    if (state.undo()) render();
}

// --- FENSTER-DRAG ---
function makeDraggable(elementId: string) {
    const elmnt = document.getElementById(elementId);
    if (!elmnt) return;
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
    elmnt.onmousedown = (e) => {
        const targetTag = (e.target as HTMLElement).tagName;
        if (targetTag === 'BUTTON' || targetTag === 'INPUT' || targetTag === 'SELECT') return;
        e.preventDefault();
        pos3 = e.clientX; pos4 = e.clientY;
        document.onmouseup = () => { document.onmouseup = null; document.onmousemove = null; };
        document.onmousemove = (e) => {
            e.preventDefault();
            pos1 = pos3 - e.clientX; pos2 = pos4 - e.clientY;
            pos3 = e.clientX; pos4 = e.clientY;
            elmnt!.style.top = (elmnt!.offsetTop - pos2) + "px";
            elmnt!.style.left = (elmnt!.offsetLeft - pos1) + "px";
        };
    };
}

// --- INITIALISIERUNG ---
function resizeCanvas() {
    syncUiZoom();
    canvas.width = Math.round(window.innerWidth * uiZoom());
    canvas.height = Math.round(window.innerHeight * uiZoom());
    render();
}

window.addEventListener('resize', resizeCanvas);

setPluginRenderHook(render);
registerPlugin(knowitallPlugin);
registerPlugin(reactionNamePlugin);
registerPlugin(retroSuggestPlugin);
registerPlugin(ehtPlugin);     // letzter Punkt im Data-Menü

// UI Draggables
makeDraggable("menubar");
makeDraggable("toolbar");
makeDraggable("pse-menu");
makeDraggable("style-panel");


// Formel/Masse zeigt die Seitenleiste (Structures); das alte Analyse-Plugin bleibt im Code, aber ohne Menüpunkt

initMoleculeData();
if (!cliMode) initUpdater();
init3DViewer(render);
// Namen kommen asynchron aus dem Worker: ein Neuzeichnen pro Frame
let nameFrame = 0;
setNameRerender(() => { if (!nameFrame) nameFrame = requestAnimationFrame(() => { nameFrame = 0; render(); }); });
setReactionRerender(() => { if (!nameFrame) nameFrame = requestAnimationFrame(() => { nameFrame = 0; render(); }); });
setRetroRerender(() => { if (!nameFrame) nameFrame = requestAnimationFrame(() => { nameFrame = 0; render(); }); });
initToolbar(render, performUndo, performRedo);
initMouseHandler(canvas, render);
initHotkeys(canvas, render, performUndo, performRedo);
initFileManager(render);
initTemplateMenu(render);
initTextEditor(render);
initPSEMenu();
initStyleMenu(render);
initCubeViewer(render);
initShapeMenu(render);
initOrbitalMenu(render);
initGeometryMenu(render);
initZoomBadge(render);
initStructureMenu(render);
// Eigene Reste laden (Labels wie OTf bekommen dann die richtige Masse) und bei Änderungen neu zeichnen
onResiduesChanged(render);
initResidues();
initReactionTemplates();
// Analytik: eigene Methoden und SI-Vorlage liegen im Benutzerordner, eigene benannte Reaktionen auch
ipcRenderer.invoke("get-user-data-path").then((ud: string) => { initMethods(ud); initLayout(ud); initOwnReactions(ud); });
document.getElementById("btn-analytics")?.addEventListener("click", () => { openAnalytics(); });
document.getElementById("btn-residues-folder")?.addEventListener("click", openResiduesFolder);
document.getElementById("btn-office")?.addEventListener("click", openOfficeDialog);
const menubarEl = document.getElementById("menubar");
if (menubarEl) makeDockable(menubarEl, { key: "menubar", zones: ["top", "bottom", "left", "right"], scroll: false, initial: { mode: "top" }, z: 95 });   // Menüs über Explorer (80) und Tabelle (85)
const toolbarEl = document.getElementById("toolbar");
// Icon-Leiste: links (neuer Schlüssel, damit die alte Lage rechts nicht übernommen wird – dort sitzt jetzt die Seitenleiste)
if (toolbarEl) makeDockable(toolbarEl, { key: "rail", zones: ["left", "right"], scroll: false, initial: { mode: "left" } });
document.getElementById("btn-shapes")?.addEventListener("click", () => {
    const d = document.getElementById("shape-dialog"); if (d) d.style.display = "block";
});
document.getElementById("shape-close")?.addEventListener("click", () => {
    const d = document.getElementById("shape-dialog"); if (d) d.style.display = "none";
});

resizeCanvas();
initUiSizeControl();

// Projektordner zuletzt: stellt ggf. Ordner und zuletzt geöffnete Datei wieder her
initProjectSidebar();
initAnalyticsSide();
initSidePanel();
initTablePanel(render);
if (embedId) {
    // Struktur aus ONLYOFFICE/LibreOffice bearbeiten
    initProject(render, { embed: true });
    initEmbedSession(render);
} else {
    initProject(render);
    initOfficeExport();
}
initHelpGuide({ firstStartHint: !embedId && !cliMode });
// Stil zusätzlich als Datei, damit die Kommandozeile ihn auch bei laufendem Chemable lesen kann
if (!cliMode) ipcRenderer.invoke("get-user-data-path").then((dir: string) => uiState.setStyleMirror(nodePath.join(dir, "style.yaml"))).catch(() => {});

// View → Interface size: Schrift und Bedienelemente größer/kleiner, die Zeichnung bleibt gleich groß
function initUiSizeControl() {
    const out = document.getElementById("ui-size-val");
    const show = () => { if (out) out.textContent = Math.round(uiZoom() * 100) + " %"; };
    const step = (d: number) => { setUiZoom(uiZoom() + d); resizeCanvas(); show(); };
    document.getElementById("ui-size-minus")?.addEventListener("click", e => { e.stopPropagation(); step(-0.1); });
    document.getElementById("ui-size-plus")?.addEventListener("click", e => { e.stopPropagation(); step(0.1); });
    document.getElementById("ui-size-val")?.addEventListener("click", e => { e.stopPropagation(); setUiZoom(1); resizeCanvas(); show(); });
    show();
}
