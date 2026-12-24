export interface Atom {
    id: number;
    element: string;
    x: number;      // 2D-Projektion X
    y: number;      // 2D-Projektion Y
    z?: number;     // Aktuelle Tiefe (für Fog & Z-Sorting) 
    
    orig3DX?: number;
    orig3DY?: number;
    orig3DZ?: number;

    charge?: number;
    radical?: boolean | number;   // Anzahl ungepaarter Elektronen (true = 1; 2 = Triplett-Carben)
    lonePairs?: number[];         // gezeichnete freie Elektronenpaare (Winkel in rad)
    color?: string;
    fontFamily?: string;
    customLabel?: string;
    autoFlip?: boolean;
    alignFirstLetter?: boolean;
    chargeAngle?: number;
    mol?: string;        // ID der Struktur (Strukturliste), zu der das Atom gehört
    num?: number;        // Atomnummer (klein am C-Atom), siehe chemistry/atom-numbers
}

export interface Bond {
    id1: number;
    id2: number;
    type: number;
    color?: string;      // Individuelle Farbe
    spacing?: number;    // Individueller Abstand für Doppel-/Dreifachbindungen
    bow?: number;        // Krümmung (nur Einfachbindung): Kontrollpunkt-Versatz relativ zur Länge
}

export interface EditorState {
    atoms: Atom[];
    bonds: Bond[];
    graphics: Graphic[];
    nextId: number;
    currentElement: string;
}

export type GraphicKind = string;

export interface Graphic {
    id: number;
    kind: GraphicKind;
    x1: number; y1: number;
    x2: number; y2: number;
    bow?: number;        
    color?: string;
    lineWidth?: number;
    radius?: number;
    z?: number;

    // --- Orbitale (kind === "orbital") ---
    orbital?: string;       // Preset-Key, z.B. "dz2", "fxyz", "sp3"
    orbStyle?: string;      // "glass" | "comic" | "flat"
    tilt?: number;          // Blickwinkel von oben (Grad)
    spin?: number;          // Drehung um die lokale z-Achse (Grad)
    lobeWidth?: number;     // Breitenfaktor der Lappen
    colorPos?: string;      // Phase +
    colorNeg?: string;      // Phase −
    phaseFill?: string;     // "both" | "pos" | "none"
    dashed?: boolean;
    opacity?: number;

    atomRefs?: [number, number];   // Endpunkte folgen diesen Atomen (z.B. Polyederkanten)
    anchor?: number;               // Orbital: Mittelpunkt sitzt auf diesem Atom und wandert mit
}