// src/chemistry/eht/run.ts
// Rechnung im Worker starten; ohne Worker (Startfehler) läuft sie im Hauptthread.
import * as path from "path";
import { runEht, EhtInput, EhtResult } from "./index";

export function calculate(input: EhtInput): Promise<EhtResult> {
    return new Promise((resolve, reject) => {
        const here = () => { try { resolve(runEht(input)); } catch (e) { reject(e); } };
        let w: Worker;
        try { w = new Worker(path.join(__dirname, "worker.js")); } catch { here(); return; }
        w.onmessage = e => { w.terminate(); e.data.res ? resolve(e.data.res) : reject(new Error(e.data.error)); };
        w.onerror = () => { w.terminate(); here(); };
        w.postMessage(input);
    });
}
