// src/plugins/eht.ts
// Extended-Hückel-Orbitale als Menüpunkt unter Data. Rechnung: chemistry/eht, Fenster: ui/eht-dialog.
import { ChemablePlugin } from "../plugin-api";
import { openEhtDialog, closeEhtDialog } from "../ui/eht-dialog";

export const ehtPlugin: ChemablePlugin = {
    id: "com.chemable.eht",
    name: "Orbitals (EHT)…",
    version: "1.0.0",
    hint: "Molecular orbitals of a structure by extended Hückel: levels, HOMO/LUMO and their shapes",
    onLoad: () => { /* nichts vorzubereiten */ },
    execute: async () => openEhtDialog(),
    onUnload: closeEhtDialog,
};
