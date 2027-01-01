// src/analytics/si-phrases.ts
// SI-Bausteine: Aus Stichpunkten wird der Satz, den das SI-Dokument druckt.
//
// Im Labor schreibt man "MgSO4 / brine, column 10:1" - im SI steht daraus "The combined organic phases were
// washed with brine. The combined organic phases were dried over MgSO4, filtered, and the solvent was removed
// under reduced pressure. The crude product was purified by flash column chromatography (SiO2, CyH/EtOAc 10:1),
// yielding 27 (20.8 mg, 0.056 mmol, 56 %) as a colourless oil."
//
// Gesucht wird nach Schlüsselwörtern (längstes zuerst, ganze Wörter). Was zwischen zwei Schlüsselwörtern steht,
// ist das Argument des ersten. Text vor dem ersten Schlüsselwort und Text, in dem gar keines vorkommt, bleibt
// unverändert stehen - wer ganze Sätze schreibt, merkt von der Mechanik nichts.
//
// Die Platzhalter der Ansatztabelle ({P}, {P.m}, {SM.n} …) bleiben erhalten und werden erst in procedureText
// (io/tables.ts) mit den Mengen gefüllt. {appearance} kommt aus der Analytik der Verbindung.
import { expandEluent } from "./format";

export interface Phrase { key: string; text: string }

// Die Ausbeute hängt an den Reinigungsschritten, darum einmal als Baustein: {yield} in einer Vorlage.
// Das Komma davor setzt fill(), damit der Satz auch ohne Ausbeute stimmt.
export const DEFAULT_YIELD = "yielding {P} ({P.m} mg, {P.n} mmol, {P.yield} %) as a {appearance}";

export const DEFAULT_PHRASES: Phrase[] = [
    { key: "add", text: "{arg} was added." },
    { key: "stir", text: "The mixture was stirred at {arg}." },
    { key: "cool", text: "The mixture was cooled to {arg}." },
    { key: "reflux", text: "The mixture was heated to reflux[ for {arg}]." },
    { key: "quench", text: "The reaction was quenched with {arg}." },
    { key: "extract", text: "The aqueous phase was extracted with {arg}." },
    { key: "wash", text: "The combined organic phases were washed with {arg}." },
    { key: "brine", text: "The combined organic phases were washed with brine." },
    { key: "MgSO4", text: "The combined organic phases were dried over MgSO4, filtered, and all volatiles were removed under reduced pressure." },
    { key: "Na2SO4", text: "The combined organic phases were dried over Na2SO4, filtered, and all volatiles were removed under reduced pressure." },
    { key: "dry", text: "The combined organic phases were dried over {arg}, filtered, and all volatiles were removed under reduced pressure." },
    { key: "evap", text: "All volatiles were removed under reduced pressure." },
    { key: "filter", text: "The mixture was filtered through {arg}." },
    { key: "column", text: "The crude product was purified by flash column chromatography (SiO2, {eluent}){yield}." },
    { key: "recryst", text: "The crude product was recrystallised from {arg}{yield}." },
    { key: "distill", text: "The crude product was purified by distillation[ ({arg})]{yield}." },
    { key: "HPLC", text: "The crude product was purified by preparative HPLC[ ({arg})]{yield}." },
    { key: "crude", text: "The crude product was used without further purification{yield}." },
    { key: "yield", text: "This gave{yield}." },
];
// Kurzformen, wie man sie ins Laborbuch schreibt (Schlüssel klein geschrieben)
const ALIAS: Record<string, string> = {
    br: "brine", fc: "column", chromatography: "column", flash: "column", silica: "column",
    conc: "evap", concentrate: "evap", rotavap: "evap", "prep-hplc": "HPLC",
    recrystallise: "recryst", recrystallize: "recryst", distil: "distill",
};

const KEY = "chemable-si-phrases";
interface Stored { phrases?: Record<string, string>; yield?: string }
function stored(): Stored {
    try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") || {}; } catch { return {}; }
}
/** Die Bausteine, wie sie gelten: Standard, von eigenen überschrieben, eigene neue dazu. */
export function phrases(): Phrase[] {
    const own = stored().phrases ?? {};
    const out = DEFAULT_PHRASES.map(p => ({ key: p.key, text: own[p.key] ?? p.text }));
    for (const [k, v] of Object.entries(own)) if (!out.some(p => p.key.toLowerCase() === k.toLowerCase())) out.push({ key: k, text: v });
    return out.filter(p => p.text.trim());
}
export const yieldClause = () => stored().yield ?? DEFAULT_YIELD;
export function setPhrases(list: Phrase[], yieldText?: string) {
    const own: Record<string, string> = {};
    for (const p of list) {
        const std = DEFAULT_PHRASES.find(d => d.key.toLowerCase() === p.key.toLowerCase());
        if (!std || std.text !== p.text) own[p.key] = p.text;          // nur, was vom Standard abweicht
    }
    for (const d of DEFAULT_PHRASES) if (!list.some(p => p.key.toLowerCase() === d.key.toLowerCase())) own[d.key] = "";   // gelöscht
    const y = (yieldText ?? DEFAULT_YIELD).trim();
    localStorage.setItem(KEY, JSON.stringify({ phrases: own, ...(y && y !== DEFAULT_YIELD ? { yield: y } : {}) }));
}
export const resetPhrases = () => localStorage.removeItem(KEY);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Ein Baustein mit seinem Argument. [ … ] fällt weg, wenn das Argument darin leer ist. */
function fill(text: string, arg: string, yieldText: string): string {
    const out = text.replace(/\{yield\}/g, yieldText.trim() ? ", " + yieldText.trim() : "")
        .replace(/\[([^\]]*)\]/g, (whole, inner: string) => (arg.trim() || !/\{(arg|eluent)\}/.test(inner) ? inner : ""))
        .replace(/\{eluent\}/g, () => expandEluent(arg) || "___")
        .replace(/\{arg\}/g, () => arg || "___");
    return out.trim();
}

/** Stichpunkte zu Sätzen. Unbekannter Text bleibt, wie er ist. */
export function expandPhrases(text: string, list = phrases(), yieldText = yieldClause()): string {
    const src = text ?? "";
    if (!src.trim()) return "";
    const keys = [...list.map(p => p.key), ...Object.keys(ALIAS)]
        .filter(Boolean).sort((a, b) => b.length - a.length);
    if (!keys.length) return src;
    const re = new RegExp(`(?<![\\w-])(${keys.map(esc).join("|")})(?![\\w-])`, "gi");
    const hits = [...src.matchAll(re)];
    if (!hits.length) return src;

    const byKey = new Map(list.map(p => [p.key.toLowerCase(), p.text] as const));
    const template = (k: string) => byKey.get(k.toLowerCase()) ?? byKey.get(ALIAS[k.toLowerCase()]?.toLowerCase() ?? "");
    // Trennzeichen weg, Klammern um das ganze Argument weg. Das Minus bleibt: "cool -78 °C"
    const trim = (s: string) => s.replace(/^[\s,;/:]+/, "").replace(/[\s,;/:.]+$/, "").replace(/^\(([\s\S]*)\)$/, "$1").trim();

    const parts: string[] = [];
    const head = trim(src.slice(0, hits[0].index));
    if (head) parts.push(/[.!?]$/.test(head) ? head : head + ".");
    hits.forEach((m, i) => {
        const from = m.index! + m[0].length;
        const to = i + 1 < hits.length ? hits[i + 1].index! : src.length;
        const t = template(m[0]);
        if (t) parts.push(fill(t, trim(src.slice(from, to)), yieldText));
        else parts.push(trim(m[0] + " " + src.slice(from, to)));      // sollte nicht vorkommen
    });
    return parts.filter(Boolean).join(" ");
}

/** Kommt in dem Text überhaupt ein Baustein vor? (für den Hinweis in der Oberfläche) */
export function hasPhrase(text: string): boolean {
    return expandPhrases(text) !== (text ?? "");
}
