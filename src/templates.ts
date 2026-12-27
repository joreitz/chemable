// src/templates.ts
import { TEMPLATES_3D } from "./templates-3d";

export type TemplateAtom = { id: number; element: string; x: number; y: number; z?: number; charge?: number; customLabel?: string };
export type TemplateData = {
    atoms: TemplateAtom[],
    bonds: { id1: number, id2: number, type: number }[],
    fuse?: number,      // Index der Bindung, die beim Anlegen an eine Bindung auf diese gelegt wird (Standard 0)
    refLen?: number,    // Bindungslänge, für die die Koordinaten gelten (Standard: Länge der Fusionsbindung)
    attachType?: number, // Bindung zum angeklickten Atom (Standard 1; Liganden: 8 = Koordination)
};
export type TemplateGroup = "Rings" | "3D";
export interface TemplateEntry { name: string; group: TemplateGroup; aliases: string[]; data: TemplateData }

const L = 60; // Die Standard-Bindungslänge in Pixeln
const H = L * Math.sqrt(3) / 2; // ~34.64 (Höhe eines gleichseitigen Dreiecks für perfekte Hexagone)

// Regelmäßiges n-Eck mit Spitze oben (Viereck: Kante oben)
function ring(n: number, types: number[] = []): TemplateData {
    const r = L / (2 * Math.sin(Math.PI / n)), start = -Math.PI / 2 + (n === 4 ? Math.PI / 4 : 0);
    const round = (v: number) => Math.round(v * 10) / 10;
    return {
        atoms: Array.from({ length: n }, (_, i) => ({ id: i + 1, element: "C",
            x: round(r * Math.cos(start + 2 * Math.PI * i / n)), y: round(r * Math.sin(start + 2 * Math.PI * i / n)) })),
        bonds: Array.from({ length: n }, (_, i) => ({ id1: i + 1, id2: (i + 1) % n + 1, type: types[i] ?? 1 })),
    };
}

const BENZENE: TemplateData = {
    atoms: [
        { id: 1, element: 'C', x: H, y: L/2 },
        { id: 2, element: 'C', x: 0, y: L },
        { id: 3, element: 'C', x: -H, y: L/2 },
        { id: 4, element: 'C', x: -H, y: -L/2 },
        { id: 5, element: 'C', x: 0, y: -L },
        { id: 6, element: 'C', x: H, y: -L/2 }
    ],
    bonds: [
        { id1: 1, id2: 2, type: 2 }, // Doppelbindung
        { id1: 2, id2: 3, type: 1 }, // Einfachbindung
        { id1: 3, id2: 4, type: 2 },
        { id1: 4, id2: 5, type: 1 },
        { id1: 5, id2: 6, type: 2 },
        { id1: 6, id2: 1, type: 1 }
    ]
};

export const BUILTIN_TEMPLATES: TemplateEntry[] = [
    { name: "Benzene", group: "Rings", aliases: ["Benzol", "phenyl", "aromatic"], data: BENZENE },
    { name: "Cyclopropane", group: "Rings", aliases: ["Cyclopropan", "3"], data: ring(3) },
    { name: "Cyclobutane", group: "Rings", aliases: ["Cyclobutan", "4"], data: ring(4) },
    { name: "Cyclopentane", group: "Rings", aliases: ["Cyclopentan", "5"], data: ring(5) },
    { name: "Cyclohexane", group: "Rings", aliases: ["Cyclohexan", "6"], data: ring(6) },
    { name: "Cycloheptane", group: "Rings", aliases: ["Cycloheptan", "7"], data: ring(7) },
    { name: "Cyclooctane", group: "Rings", aliases: ["Cyclooctan", "8"], data: ring(8) },
    ...TEMPLATES_3D.map(t => ({ ...t, group: "3D" as const })),
];

// Name -> Zeichnung (eingebaute und eigene Vorlagen, siehe user-templates.ts)
export const MOLECULE_TEMPLATES: Record<string, TemplateData> =
    Object.fromEntries(BUILTIN_TEMPLATES.map(t => [t.name, t.data]));
