// src/chemistry/iupac/worker.ts
// Web Worker (nodeIntegrationInWorker): benennt Strukturen abseits des Zeichen-Threads.
// Hängt eine Benennung, beendet die Anzeige den Worker (ui/name-overlay.ts), der Editor bleibt bedienbar.
// Absichtlich ohne import/export: ein klassischer Worker kennt kein "exports", der Namer kommt per require.
(() => {
    type Atom = import("../../types").Atom;
    type Bond = import("../../types").Bond;
    type NameResult = import("./index").NameResult;
    type Residue = { names: string[]; atoms: Atom[]; bonds: Bond[] };
    type Msg = { type: "residues"; list: Residue[] } | { type: "name"; id: string; sig: string; atoms: Atom[]; bonds: Bond[] };

    const scope = globalThis as unknown as {
        location: { href: string };
        onmessage: (e: { data: Msg }) => void;
        postMessage: (m: unknown) => void;
    };
    const { fileURLToPath } = require("url") as typeof import("url");
    const nodePath = require("path") as typeof import("path");
    const iupac = require(nodePath.join(nodePath.dirname(fileURLToPath(scope.location.href)), "index.js")) as typeof import("./index");

    let residues: Residue[] = [];
    iupac.setResidueLookup(name => {
        const r = residues.find(x => x.names.includes(name));
        return r ? { atoms: r.atoms, bonds: r.bonds } : null;
    });

    scope.onmessage = e => {
        const m = e.data;
        if (m.type === "residues") { residues = m.list; return; }
        let res: NameResult;
        try { res = iupac.nameStructure(m.atoms, m.bonds); }
        catch (err) { res = { name: null, reason: "error: " + (err as Error).message, centers: [], bonds: [] }; }
        scope.postMessage({ id: m.id, sig: m.sig, res });
    };
})();
