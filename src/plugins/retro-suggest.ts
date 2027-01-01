// src/plugins/retro-suggest.ts
// Vorstufen zu einem gezeichneten Zielmolekül vorschlagen, als Menüpunkt unter Data.
// Suche: chemistry/retro-suggest, Fenster: ui/retro-suggest.
import { ChemablePlugin } from "../plugin-api";
import { openRetroSuggest, closeRetroSuggest } from "../ui/retro-suggest";

export const retroSuggestPlugin: ChemablePlugin = {
    id: "com.chemable.retro-suggest",
    name: "Suggest precursors…",
    version: "1.0.0",
    hint: "Which two building blocks a named reaction could join to give the selected structure",
    onLoad: () => { /* nichts vorzubereiten */ },
    execute: async () => openRetroSuggest(),
    onUnload: closeRetroSuggest,
};
