// src/plugin-api.ts
import { Atom, Bond } from "./types";

export interface ChemableContext {
    getAtoms: () => Atom[];
    getBonds: () => Bond[];
    saveState: () => void;     // Neu: Für Undo/Redo nach Import
    render: () => void;        // Neu: Damit Plugins das Canvas aktualisieren können
    showMessage: (msg: string) => void;
    drawOverlay: (data: any) => void; 
    // Analytik (docs/analytics-format.md): eigene Messmethoden und Datei-Importer anmelden
    analytics?: {
        registerMethod: (m: import("./analytics/model").MethodDef) => void;
        registerImporter: (i: import("./analytics/importers").Importer) => void;
    };
}

export interface ChemablePlugin {
    id: string;
    name: string;
    version: string; 
    hint?: string;             // Tooltip des Menüpunkts
    onLoad: (context: ChemableContext) => void; 
    execute?: () => Promise<void>; 
    onStateChange?: (context: ChemableContext) => void;
    onUnload: () => void; 
}