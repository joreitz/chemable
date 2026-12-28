// src/chemistry/label-flip.ts
// Labels spiegeln, wenn die Bindung von rechts kommt: in Blöcken, nicht zeichenweise.
// "OTBS" → "TBSO", "OMe" → "MeO", "CO2Me" → "MeO2C", "SiMe3" → "Me3Si" (nicht "SBTO").
// Ein Block ist eine Abkürzung (TBS, Me, eigene Reste), ein Element, eine Klammergruppe oder ein
// unbekanntes Wort wie Phth, jeweils mit Anzahl, Ladung und Markup dahinter.
// Eigene Grenzen mit ~ (O~BOM, C~O2~Me) gehen vor; das ~ wird nie angezeigt.
import { ATOMIC_MASS, abbreviationKeys } from "./formula";

const SUFFIX = /^(?:\d+|[₀-₉]+|_\([^)]*\)|\^\([^)]*\)|[⁺⁻'′]|\u2060)*/;

export const hasManualBlocks = (raw: string) => raw.includes("~");
export const stripBlockMarks = (raw: string) => raw.replace(/~/g, "");

export function labelTokens(raw: string): string[] {
    if (hasManualBlocks(raw)) return raw.split("~").filter(Boolean);
    const out: string[] = [];
    const keys = abbreviationKeys();
    let i = 0;
    while (i < raw.length) {
        let len = 0;
        if (raw[i] === "(") {
            let depth = 0, j = i;
            for (; j < raw.length; j++) { if (raw[j] === "(") depth++; else if (raw[j] === ")" && --depth === 0) break; }
            len = Math.min(raw.length, j + 1) - i;
        } else {
            // Abkürzung nur als ganzes Wort (Ph nicht in Phth)
            const ab = keys.find(k => raw.startsWith(k, i) && !/[a-z]/.test(raw[i + k.length] ?? ""));
            const word = /^[A-Z][a-z]{2,}/.exec(raw.slice(i))?.[0];
            if (ab) len = ab.length;
            else if (word) len = word.length;            // unbekanntes Wort (Phth, Nap): Elemente haben höchstens 2 Buchstaben
            else {
                const m = /^[A-Z][a-z]?/.exec(raw.slice(i));
                len = m ? (ATOMIC_MASS[m[0]] || m[0].length === 1 ? m[0].length : 1) : 1;
            }
        }
        len += SUFFIX.exec(raw.slice(i + len))![0].length;
        out.push(raw.slice(i, i + len));
        i += len;
    }
    return out;
}

export const flipLabel = (raw: string): string => labelTokens(raw).reverse().join("");
// Anzeige: gespiegelt oder nicht, immer ohne ~
export const displayLabel = (raw: string, flip: boolean): string => flip ? flipLabel(raw) : stripBlockMarks(raw);

// Das Symbol, an dem die Bindung ansetzt (erstes Element des ungespiegelten Labels), für die Ausrichtung
export function anchorSymbol(raw: string): string {
    const t = labelTokens(raw)[0] ?? "";
    const sym = /^[A-Z][a-z]?/.exec(t)?.[0];
    return sym && ATOMIC_MASS[sym] ? sym : (t.charAt(0) || "C");
}
