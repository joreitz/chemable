// src/chemistry/eht/worker.ts
// Web Worker (nodeIntegrationInWorker): rechnet abseits des Zeichen-Threads.
// Absichtlich ohne import/export: ein klassischer Worker kennt kein "exports" (wie iupac/worker.ts).
(() => {
    const scope = globalThis as unknown as {
        location: { href: string };
        onmessage: (e: { data: import("./index").EhtInput }) => void;
        postMessage: (m: unknown) => void;
    };
    const { fileURLToPath } = require("url") as typeof import("url");
    const nodePath = require("path") as typeof import("path");
    const eht = require(nodePath.join(nodePath.dirname(fileURLToPath(scope.location.href)), "index.js")) as typeof import("./index");
    scope.onmessage = e => {
        try { scope.postMessage({ res: eht.runEht(e.data) }); }
        catch (err) { scope.postMessage({ error: (err as Error).message }); }
    };
})();
