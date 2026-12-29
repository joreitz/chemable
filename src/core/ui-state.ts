export type EditMode = "draw" | "move" | "erase" | "select" | "text" | "arrow" | "shape" | "charge_plus" | "charge_minus" | "radical" | "lone_pair" | "pan" | "rotate_3d" | "align_3d" | "geometry" | "fragment";
const STYLE_KEY = "chemable-style";
const STYLE_DEFAULTS = {
    currentFontSize: 27, currentBondLength: 60, globalLineWidth: 2,
    globalBondSpacing: 5, globalFontFamily: "Arial", globalColor: "#000000",
    atomPadding: 4, exportTransparent: false, labelHalo: 0.9,
};

class UIState {
    public editMode: EditMode = "draw";
    public currentFontSize = 27;
    public showValenceWarnings = true;
    public showGrid = false;
    public currentBondLength = 60; 
    public currentBondType = 1; // 1 = Normal, 5 = Keil (Wedge), 6 = Gestrichelt (Dash)
    public showImplicitHydrogens: boolean = true;

    public globalBondSpacing = 5;
    public globalFontFamily = "Arial";
    public globalColor = "#000000";

    public currentMouseX = 0;
    public currentMouseY = 0;
    public dragStartAtom: any = null; 
    public lassoPath: {x: number, y: number}[] = [];
    public isDraggingSelection = false;
    public dragStartX = 0;
    public dragStartY = 0;

    // Panning & Canvas Navigation
    public panX = 0;
    public panY = 0;
    public zoom = 1;                   // Ansicht: Bildschirm = Zeichnung * zoom + pan (siehe core/view.ts)
    public isPanning = false;

    public setMode(mode: EditMode) {
        this.editMode = mode;
        //
    }
    public globalLineWidth = 2;
    public atomPadding = 4;            // Freiraum-Ring um Labels (px)
    public exportTransparent = false;  // PNG ohne weißen Hintergrund
    public labelHalo = 0.9;            // Hof um Labels über Orbitalen (0 = aus)

    constructor() { this.loadStyle(); }

    public loadStyle() {
        try { Object.assign(this, STYLE_DEFAULTS, JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}")); }
        catch { Object.assign(this, STYLE_DEFAULTS); }
    }
    public saveStyle() {
        localStorage.setItem(STYLE_KEY, JSON.stringify(this.styleObject()));
        this.writeMirror();
    }
    public resetStyle() { Object.assign(this, STYLE_DEFAULTS); localStorage.removeItem(STYLE_KEY); this.writeMirror(); }

    // Kopie des Stils als Datei (<userData>/style.yaml) für "chemable --scheme"
    private mirror: string | null = null;
    public setStyleMirror(file: string) { this.mirror = file; this.writeMirror(); }
    private styleObject() {
        const s: any = {};
        for (const k of Object.keys(STYLE_DEFAULTS)) s[k] = (this as any)[k];
        return s;
    }
    private writeMirror() {
        if (!this.mirror) return;
        try { require("../io/yaml").writeYamlFile(this.mirror, this.styleObject(), this.mirror.replace(/\.yaml$/, ".json")); } catch { /* egal */ }
    }
}

export const uiState = new UIState();