// src/chemistry/label-flip.ts
// Labels spiegeln, wenn die Bindung von rechts kommt: in Blöcken, nicht zeichenweise.
// "OTBS" → "TBSO", "OMe" → "MeO", "CO2Me" → "MeO2C", "SiMe3" → "Me3Si" (nicht "SBTO").
// Ein Block ist eine Abkürzung (TBS, Me, eigene Reste), ein Element oder eine Klammergruppe,
// jeweils mit Anzahl, Ladung und Markup dahinter.
import { ATOMIC_MASS, abbreviationKeys } from "./formula";

const SUFFIX = /^(?:\d+|[₀-₉]+|_\([^)]*\)|\^\([^)]*\)|[⁺⁻'′]|\u2060)*/;

export function labelTokens(raw: string): string[] {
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
            const ab = keys.find(k => raw.startsWith(k, i));
            if (ab) len = ab.length;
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

// Das Symbol, an dem die Bindung ansetzt (erstes Element des ungespiegelten Labels), für die Ausrichtung
export function anchorSymbol(raw: string): string {
    const t = labelTokens(raw)[0] ?? "";
    const sym = /^[A-Z][a-z]?/.exec(t)?.[0];
    return sym && ATOMIC_MASS[sym] ? sym : (t.charAt(0) || "C");
}
