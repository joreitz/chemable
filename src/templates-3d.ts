// src/templates-3d.ts – erzeugt von scripts/templates_3d.py, nicht von Hand ändern.
// Perspektivische Vorlagen: RDKit-Geometrie, orthografisch projiziert (z = Tiefe, Bindungen von hinten nach vorn,
// die spätere Bindung unterbricht kreuzende frühere). Adamantan nach einer üblichen Lehrbuchzeichnung.
import type { TemplateData } from "./templates";

export const TEMPLATES_3D: { name: string; aliases: string[]; data: TemplateData }[] = [
    {
        name: "Cyclohexane (chair)", aliases: ["chair", "Sessel", "Cyclohexan"],
        data: { fuse: 0, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -57.3, y: 8.5, z: -2.4 }, { id: 2, element: "C", x: -28.7, y: 5.1, z: 50.2 }, { id: 3, element: "C", x: 28.7, y: 22.2, z: 45.3 }, { id: 4, element: "C", x: 57.3, y: -8.5, z: 2.4 }, { id: 5, element: "C", x: 28.7, y: -5.1, z: -50.2 }, { id: 6, element: "C", x: -28.7, y: -22.2, z: -45.3 }],
            bonds: [{ id1: 5, id2: 6, type: 1 }, { id1: 6, id2: 1, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 1, id2: 2, type: 1 }, { id1: 2, id2: 3, type: 1 }] },
    },
    {
        name: "Cyclohexane chair with H", aliases: ["axial", "equatorial", "Sessel", "chair H"],
        data: { fuse: 3, refLen: 40,
            atoms: [{ id: 1, element: "C", x: -56.4, y: 10.5, z: 8.3 }, { id: 2, element: "C", x: -19.6, y: 0.6, z: 54.6 }, { id: 3, element: "C", x: 36.8, y: 16.4, z: 41.7 }, { id: 4, element: "C", x: 56.4, y: -10.5, z: -8.3 }, { id: 5, element: "C", x: 19.6, y: -0.6, z: -54.6 }, { id: 6, element: "C", x: -36.8, y: -16.4, z: -41.7 }, { id: 7, element: "H", x: -105.1, y: -7.1, z: 20.1 }, { id: 8, element: "H", x: -60.5, y: 62.7, z: -0.2 }, { id: 9, element: "H", x: -21, y: -50.8, z: 67.6 }, { id: 10, element: "H", x: -36.5, y: 27.7, z: 96.9 }, { id: 11, element: "H", x: 39.5, y: 69, z: 35.6 }, { id: 12, element: "H", x: 68.6, y: 3.9, z: 82.3 }, { id: 13, element: "H", x: 60.5, y: -62.7, z: 0.2 }, { id: 14, element: "H", x: 105.1, y: 7.1, z: -20.1 }, { id: 15, element: "H", x: 36.5, y: -27.7, z: -96.9 }, { id: 16, element: "H", x: 21, y: 50.8, z: -67.6 }, { id: 17, element: "H", x: -68.6, y: -3.9, z: -82.3 }, { id: 18, element: "H", x: -39.5, y: -69, z: -35.6 }],
            bonds: [{ id1: 5, id2: 15, type: 1 }, { id1: 6, id2: 17, type: 1 }, { id1: 5, id2: 16, type: 1 }, { id1: 5, id2: 6, type: 1 }, { id1: 6, id2: 18, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 6, id2: 1, type: 1 }, { id1: 4, id2: 14, type: 1 }, { id1: 4, id2: 13, type: 1 }, { id1: 1, id2: 8, type: 1 }, { id1: 1, id2: 7, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 1, id2: 2, type: 1 }, { id1: 3, id2: 11, type: 1 }, { id1: 2, id2: 3, type: 1 }, { id1: 2, id2: 9, type: 1 }, { id1: 3, id2: 12, type: 1 }, { id1: 2, id2: 10, type: 1 }] },
    },
    {
        name: "Cyclohexane (boat)", aliases: ["boat", "Wanne"],
        data: { fuse: 0, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -53.7, y: -16.8, z: 6.1 }, { id: 2, element: "C", x: -26.8, y: 24.3, z: 40.6 }, { id: 3, element: "C", x: 26.8, y: 24.3, z: 40.6 }, { id: 4, element: "C", x: 53.7, y: -16.8, z: 6.1 }, { id: 5, element: "C", x: 26.8, y: -7.5, z: -46.7 }, { id: 6, element: "C", x: -26.8, y: -7.5, z: -46.7 }],
            bonds: [{ id1: 5, id2: 6, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 6, id2: 1, type: 1 }, { id1: 1, id2: 2, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 2, id2: 3, type: 1 }] },
    },
    {
        name: "trans-Decalin (chairs)", aliases: ["decalin", "Decalin", "bicyclo[4.4.0]decane"],
        data: { fuse: 0, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -100.3, y: 1.7, z: -26.3 }, { id: 2, element: "C", x: -71.6, y: -1.7, z: 26.3 }, { id: 3, element: "C", x: -14.3, y: 15.4, z: 21.4 }, { id: 4, element: "C", x: 14.3, y: -15.4, z: -21.4 }, { id: 5, element: "C", x: -14.3, y: -12, z: -74 }, { id: 6, element: "C", x: -71.6, y: -29.1, z: -69.1 }, { id: 7, element: "C", x: 14.3, y: 12, z: 74 }, { id: 8, element: "C", x: 71.6, y: 29.1, z: 69.1 }, { id: 9, element: "C", x: 100.3, y: -1.7, z: 26.3 }, { id: 10, element: "C", x: 71.6, y: 1.7, z: -26.3 }],
            bonds: [{ id1: 5, id2: 6, type: 1 }, { id1: 6, id2: 1, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 10, id2: 4, type: 1 }, { id1: 9, id2: 10, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 1, id2: 2, type: 1 }, { id1: 2, id2: 3, type: 1 }, { id1: 8, id2: 9, type: 1 }, { id1: 3, id2: 7, type: 1 }, { id1: 7, id2: 8, type: 1 }] },
    },
    {
        name: "Norbornane", aliases: ["bicyclo[2.2.1]heptane", "Norbornan", "norbornene"],
        data: { fuse: 7, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -43.2, y: -10.8, z: 7.8 }, { id: 2, element: "C", x: 24.7, y: 4.7, z: -55.1 }, { id: 3, element: "C", x: -34.9, y: 6.4, z: -49.1 }, { id: 4, element: "C", x: -24.7, y: 33.1, z: 44.3 }, { id: 5, element: "C", x: 34.9, y: 31.4, z: 38.2 }, { id: 6, element: "C", x: 43.2, y: -13.3, z: -0.9 }, { id: 7, element: "C", x: 0, y: -51.4, z: 14.7 }],
            bonds: [{ id1: 2, id2: 3, type: 1 }, { id1: 6, id2: 2, type: 1 }, { id1: 3, id2: 1, type: 1 }, { id1: 6, id2: 7, type: 1 }, { id1: 7, id2: 1, type: 1 }, { id1: 5, id2: 6, type: 1 }, { id1: 1, id2: 4, type: 1 }, { id1: 4, id2: 5, type: 1 }] },
    },
    {
        name: "Bicyclo[2.2.2]octane", aliases: ["bco", "DABCO", "quinuclidine", "Bicyclooctan"],
        data: { fuse: 7, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -50.7, y: -0, z: 0 }, { id: 2, element: "C", x: 29.9, y: -43.1, z: 36.2 }, { id: 3, element: "C", x: -29.9, y: -43.1, z: 36.2 }, { id: 4, element: "C", x: -29.9, y: -9.8, z: -55.4 }, { id: 5, element: "C", x: 29.9, y: -9.8, z: -55.4 }, { id: 6, element: "C", x: 50.7, y: -0, z: 0 }, { id: 7, element: "C", x: 29.9, y: 52.9, z: 19.2 }, { id: 8, element: "C", x: -29.9, y: 52.9, z: 19.2 }],
            bonds: [{ id1: 4, id2: 5, type: 1 }, { id1: 5, id2: 6, type: 1 }, { id1: 1, id2: 4, type: 1 }, { id1: 6, id2: 7, type: 1 }, { id1: 8, id2: 1, type: 1 }, { id1: 6, id2: 2, type: 1 }, { id1: 3, id2: 1, type: 1 }, { id1: 7, id2: 8, type: 1 }, { id1: 2, id2: 3, type: 1 }] },
    },
    {
        name: "Bicyclo[1.1.1]pentane", aliases: ["BCP", "Bicyclopentan", "propellane"],
        data: { fuse: 4, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -37.4, y: -0, z: 0 }, { id: 2, element: "C", x: 0, y: -33.2, z: 33.2 }, { id: 3, element: "C", x: -0, y: -12.2, z: -45.3 }, { id: 4, element: "C", x: 37.4, y: -0, z: 0 }, { id: 5, element: "C", x: 0, y: 45.3, z: 12.2 }],
            bonds: [{ id1: 1, id2: 3, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 5, id2: 1, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 2, id2: 1, type: 1 }, { id1: 4, id2: 2, type: 1 }] },
    },
    {
        name: "Cubane", aliases: ["Cuban", "cube"],
        data: { fuse: 1, refLen: 60,
            atoms: [{ id: 1, element: "C", x: -39.9, y: 23.2, z: -23.9 }, { id: 2, element: "C", x: 14.5, y: 14.6, z: -47.7 }, { id: 3, element: "C", x: 14.5, y: -41.8, z: -27.2 }, { id: 4, element: "C", x: -39.9, y: -33.2, z: -3.4 }, { id: 5, element: "C", x: -14.5, y: -14.6, z: 47.7 }, { id: 6, element: "C", x: -14.5, y: 41.8, z: 27.2 }, { id: 7, element: "C", x: 39.9, y: 33.2, z: 3.4 }, { id: 8, element: "C", x: 39.9, y: -23.2, z: 23.9 }],
            bonds: [{ id1: 2, id2: 3, type: 1 }, { id1: 1, id2: 2, type: 1 }, { id1: 7, id2: 2, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 4, id2: 1, type: 1 }, { id1: 8, id2: 3, type: 1 }, { id1: 6, id2: 1, type: 1 }, { id1: 7, id2: 8, type: 1 }, { id1: 6, id2: 7, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 8, id2: 5, type: 1 }, { id1: 5, id2: 6, type: 1 }] },
    },
    {
        name: "Adamantane", aliases: ["Adamantan", "adamantyl", "diamondoid"],
        data: { fuse: 3, refLen: 60,
            atoms: [{ id: 1, element: "C", x: 54, y: -43.9, z: -18 }, { id: 2, element: "C", x: -40.7, y: -57.4, z: 0 }, { id: 3, element: "C", x: 12, y: -87.2, z: -18 }, { id: 4, element: "C", x: -70.4, y: -5.6, z: 12 }, { id: 5, element: "C", x: -26.4, y: 36.5, z: 12 }, { id: 6, element: "C", x: 16.5, y: 41.4, z: 36 }, { id: 7, element: "C", x: -11.3, y: 95.7, z: 36 }, { id: 8, element: "C", x: 68.3, y: 14, z: 12 }, { id: 9, element: "C", x: -27.6, y: -0.2, z: 48 }, { id: 10, element: "C", x: 25.5, y: 6.7, z: -48 }],
            bonds: [{ id1: 1, id2: 10, type: 1 }, { id1: 10, id2: 5, type: 1 }, { id1: 3, id2: 1, type: 1 }, { id1: 2, id2: 3, type: 1 }, { id1: 1, id2: 8, type: 1 }, { id1: 2, id2: 4, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 5, id2: 7, type: 1 }, { id1: 8, id2: 6, type: 1 }, { id1: 7, id2: 6, type: 1 }, { id1: 2, id2: 9, type: 5 }, { id1: 6, id2: 9, type: 5 }] },
    },
    {
        name: "β-D-Glucopyranose (chair)", aliases: ["glucose", "Glucose", "sugar", "Zucker", "pyranose"],
        data: { fuse: 2, refLen: 44,
            atoms: [{ id: 1, element: "C", x: 58.4, y: 8.7, z: -4.7 }, { id: 2, element: "O", x: -105.8, y: -25.3, z: -115.4 }, { id: 3, element: "C", x: -53.2, y: -46.3, z: -97.1 }, { id: 4, element: "C", x: -26.4, y: -8.5, z: -52.7 }, { id: 5, element: "O", x: 30, y: -26.7, z: -42.9 }, { id: 6, element: "O", x: 113.4, y: -12.4, z: 2.9 }, { id: 7, element: "C", x: 29.5, y: 9.2, z: 52.7 }, { id: 8, element: "O", x: 56.8, y: 46.7, z: 90.7 }, { id: 9, element: "C", x: -31.3, y: 27, z: 45.7 }, { id: 10, element: "O", x: -60.8, y: 22.2, z: 97.8 }, { id: 11, element: "C", x: -60.2, y: -9.6, z: 2 }, { id: 12, element: "O", x: -116.1, y: 9.8, z: -6.7 }],
            bonds: [{ id1: 2, id2: 3, type: 1 }, { id1: 3, id2: 4, type: 1 }, { id1: 4, id2: 5, type: 1 }, { id1: 11, id2: 4, type: 1 }, { id1: 5, id2: 1, type: 1 }, { id1: 11, id2: 12, type: 1 }, { id1: 1, id2: 6, type: 1 }, { id1: 9, id2: 11, type: 1 }, { id1: 1, id2: 7, type: 1 }, { id1: 7, id2: 9, type: 1 }, { id1: 7, id2: 8, type: 1 }, { id1: 9, id2: 10, type: 1 }] },
    },
];
