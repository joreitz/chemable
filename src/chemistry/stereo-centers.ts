// src/chemistry/stereo-centers.ts
// Mögliche und festgelegte Stereozentren einer gezeichneten Struktur – ohne RDKit, für Hinweise in der Analytik
// (Drehwert). Stereozentrum = sp³-Atom (C, Si, P, S, N⁺) mit vier verschiedenen Substituenten; "verschieden" über
// Morgan-Ränge. Pseudoasymmetrie, Achsen- und Planarchiralität bleiben außen vor.
import { Atom, Bond } from "../types";
import { getImplicitHydrogens } from "../chemistry";

export interface StereoFacts { possible: number; defined: number }

export function stereoFacts(atoms: Atom[], bonds: Bond[]): StereoFacts {
    const real = atoms.filter(a => a.element !== "TEXT" && a.element !== "DUMMY");
    const ids = new Set(real.map(a => a.id));
    const bs = bonds.filter(b => b.type !== 4 && ids.has(b.id1) && ids.has(b.id2));
    const nb = new Map<number, { to: number; order: number }[]>(real.map(a => [a.id, []]));
    for (const b of bs) {
        const order = b.type === 2 ? 2 : b.type === 3 ? 3 : 1;
        nb.get(b.id1)!.push({ to: b.id2, order }); nb.get(b.id2)!.push({ to: b.id1, order });
    }
    const hOf = new Map(real.map(a => [a.id, a.customLabel ? 0 : getImplicitHydrogens(a, bs)] as [number, number]));
    // Morgan-Ränge: Startwert aus Element/Beschriftung, Nachbarzahl, H, Ladung; dann mit den Nachbarn verfeinern
    let rank = new Map<number, number>();
    const compress = (keys: Map<number, string>) => {
        const sorted = [...new Set(keys.values())].sort();
        const idx = new Map(sorted.map((k, i) => [k, i] as [string, number]));
        return new Map([...keys].map(([id, k]) => [id, idx.get(k)!] as [number, number]));
    };
    rank = compress(new Map(real.map(a => [a.id, `${a.customLabel ?? a.element}|${nb.get(a.id)!.length}|${hOf.get(a.id)}|${a.charge ?? 0}`])));
    for (let it = 0, classes = -1; it < real.length && classes !== new Set(rank.values()).size; it++) {
        classes = new Set(rank.values()).size;
        rank = compress(new Map(real.map(a => [a.id,
            `${rank.get(a.id)}|` + nb.get(a.id)!.map(n => `${rank.get(n.to)}.${n.order}`).sort().join(",")])));
    }
    let possible = 0, defined = 0;
    for (const a of real) {
        if (a.customLabel) continue;
        const ns = nb.get(a.id)!, h = hOf.get(a.id)!;
        const ok = (a.element === "C" || a.element === "Si" || a.element === "P" || a.element === "S" || (a.element === "N" && (a.charge ?? 0) > 0))
            && ns.every(n => n.order === 1) && ns.length + h === 4 && h <= 1;
        if (!ok) continue;
        const r = ns.map(n => rank.get(n.to)!);
        if (new Set(r).size !== r.length) continue;
        possible++;
        if (bs.some(b => (b.type === 5 || b.type === 6) && (b.id1 === a.id || b.id2 === a.id))) defined++;
    }
    return { possible, defined };
}
