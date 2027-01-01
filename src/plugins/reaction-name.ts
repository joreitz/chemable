// src/plugins/reaction-name.ts
// Benannte Reaktion erkennen, als Menüpunkt unter Data. Abgleich: chemistry/named-reaction, Fenster: ui/reaction-name.
import { ChemablePlugin } from "../plugin-api";
import { openReactionName, closeReactionName } from "../ui/reaction-name";

export const reactionNamePlugin: ChemablePlugin = {
    id: "com.chemable.reaction-name",
    name: "Name reaction…",
    version: "1.0.0",
    hint: "Which named reaction turns the drawn educts into the drawn product, and which atoms it touches",
    onLoad: () => { /* nichts vorzubereiten */ },
    execute: async () => openReactionName(),
    onUnload: closeReactionName,
};
