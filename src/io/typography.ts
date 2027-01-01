// src/io/typography.ts
// Geschützte Leerzeichen und Bindestriche für Text, der nach Word oder ins PDF geht: Zahl und Einheit, "J = 8.0",
// "H-2" und "DMSO-d6" sollen nicht am Zeilenende getrennt werden.
export const NBSP = "\u00a0", NBHY = "\u2011";

const UNIT = "(?:[MGk]?Hz|K|°C|nm|cm|mm|pm|Å|ppm|eV|[µμmk]?g|[µμm]?L|[µμm]?mol|[mµμ]?M|equiv|eq|min|h|mbar|bar|G|mT|%)";
const AFTER_NUMBER = new RegExp(`(\\d) (?=${UNIT}(?![A-Za-z]))`, "g");

// Zahl + Einheit in reinem Text (Durchführungen)
export const protectUnits = (s: string) => s.replace(AFTER_NUMBER, `$1${NBSP}`);

// Fertige Datenzeile (HTML): Tags bleiben, auch über Tags hinweg ("<i>δ</i> 7.26", "<i>J</i> = 8.0 Hz")
export function protectLine(html: string): string {
    return html.split(/(<[^>]+>)/).map(t => t.startsWith("<") ? t : protectUnits(t)
            .replace(/ = ?/g, m => m.replace(/ /g, NBSP))
            .replace(/\b(mp|found) (?=[\d−])/g, `$1${NBSP}`)
            .replace(/(^|[\s(,;])([A-Z][a-z]?)-(?=\d)/g, `$1$2${NBHY}`)).join("")
        .replace(/(<\/i>) (?=[\d−+])/g, `$1${NBSP}`)
        .replace(/(<\/sup>[A-Z][a-z]?(?:\{[^}]*\})?)([ -])NMR\b/g, (_m, a: string, s: string) => `${a}${s === " " ? NBSP : NBHY}NMR`)
        .replace(/-(?=<i>d<\/i>)/g, NBHY);
}
