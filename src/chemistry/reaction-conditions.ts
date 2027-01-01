// src/chemistry/reaction-conditions.ts
// Typische Bedingungen zu einer benannten Reaktion, für den Text am Pfeil in "Suggest precursors".
// Die Liste steht in data/reaction-conditions.yaml (Lehrbuchbedingungen als Startpunkt, keine Vorschrift);
// eine eigene Reaktionsvorlage mit dem Namen der Reaktion hat Vorrang, darum wird sie hier zuerst gefragt.
import * as fs from "fs";
import * as path from "path";
import { parseYaml } from "../io/yaml";

export interface Conditions { top: string; bottom: string; from: "template" | "list" | "" }
interface Entry { match: string | string[]; top?: string; bottom?: string }

let list: Entry[] | null = null;
function entries(): Entry[] {
    if (!list) {
        try {
            const d = parseYaml(fs.readFileSync(path.join(__dirname, "..", "..", "data", "reaction-conditions.yaml"), "utf8"));
            list = Array.isArray(d) ? d.filter((e: Entry) => e && e.match) : [];
        } catch { list = []; }
    }
    return list;
}

// Ein Teil mit "!" davor darf nicht vorkommen: "protection" steckt in "deprotection", sonst bekäme die
// Abspaltung die Bedingungen der Schützung.
const hits = (m: Entry["match"], name: string) =>
    (Array.isArray(m) ? m : [m]).every(part => {
        const s = String(part).toLowerCase();
        return s.startsWith("!") ? !name.includes(s.slice(1)) : name.includes(s);
    });

/** Vorschlag für den Text am Pfeil. Eigene Vorlagen (namensgleich) gehen vor, sonst die Liste, sonst leer. */
export function conditionsFor(names: string[], own: { name: string; top: string; bottom: string }[] = []): Conditions {
    const low = names.map(n => n.toLowerCase());
    // Eigene Reaktionsvorlage: Name gleich oder im Namen der Reaktion enthalten ("my Suzuki" zählt nicht,
    // "Suzuki" in "Suzuki coupling with boronic acids" schon)
    for (const t of own) {
        const key = t.name.trim().toLowerCase();
        if (key && low.some(n => n === key || n.includes(key))) return { top: t.top, bottom: t.bottom, from: "template" };
    }
    for (const e of entries()) {
        for (const n of low) {
            if (hits(e.match, n)) return { top: e.top ?? "", bottom: e.bottom ?? "", from: "list" };
        }
    }
    return { top: "", bottom: "", from: "" };
}
