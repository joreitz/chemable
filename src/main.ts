import { app, BrowserWindow, ipcMain, shell, dialog, Menu } from 'electron';
import * as path from 'path';
import * as https from 'https';
import { startOfficeBridge, isEditWindow } from './office-bridge';
import { isSchemeCli, prepareSchemeCli, runSchemeCli } from './cli-scheme';

const REPO = 'joreitz/chemable';

function appVersion(): string {
    if (app.isPackaged) return app.getVersion();
    try {
        const fs = require('fs');
        return JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version;
    } catch { return app.getVersion(); }
}

function ghLatest(): Promise<any> {
  return new Promise((res, rej) => {
    https.get({
      host: 'api.github.com',
      path: `/repos/${REPO}/releases/latest`,
      headers: { 'User-Agent': 'chemable-updater', 'Accept': 'application/vnd.github+json' }
    }, r => {
      if ((r.statusCode || 0) >= 400) { r.resume(); rej(new Error('HTTP ' + r.statusCode)); return; }
      let buf = '';
      r.on('data', c => buf += c);
      r.on('end', () => { try { res(JSON.parse(buf)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

function cmpSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
}

// Die Menüleiste der App liegt im Fenster (index.html). Electrons graue Standardleiste zeigt dieselben
// Punkte noch einmal, deshalb kommt sie weg. macOS braucht ein Menü, sonst fehlen Cmd+C/V/X/Q im Fenster.
function setupAppMenu() {
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]));
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1000, height: 800,
    webPreferences: { nodeIntegration: true, nodeIntegrationInWorker: true, contextIsolation: false }
  });
  // Ohne Menü fehlt auch dessen Kürzel für die Entwicklerwerkzeuge; Neuladen (Strg+R) bleibt bewusst weg,
  // es würde die ungespeicherte Zeichnung verwerfen.
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    if (key === 'f12' || ((input.control || input.meta) && input.shift && key === 'i')) {
      mainWindow.webContents.toggleDevTools();
    }
  });
  mainWindow.loadFile(path.join(__dirname, '../index.html'));
}

// Von LibreOffice gestartet (--office): nur die Brücke, kein Hauptfenster; Chemable endet mit dem letzten Fenster.
// Ein zweiter Start öffnet ein Fenster im laufenden Chemable (sonst wäre der Port der Brücke belegt).
const officeOnly = process.argv.includes('--office');
// Kommandozeile (--scheme): eigenes Profil, keine Einzelinstanz-Sperre, keine Brücke, kein Fenster
const cliPrep = isSchemeCli() ? prepareSchemeCli() : null;
const primary = cliPrep ? true : app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', (_e, argv) => { if (app.isReady() && !argv.includes('--office')) createWindow(); });

app.whenReady().then(() => {
  if (!primary) return;
  setupAppMenu();
  ipcMain.handle('get-user-data-path', () => cliPrep?.realUserData ?? app.getPath('userData'));

  ipcMain.handle('check-update', async () => {
    const rel = await ghLatest();
    const latest = String(rel.tag_name || rel.name || '').replace(/^v/, '');
    const current = appVersion();
    return { current, latest, hasUpdate: cmpSemver(latest, current) > 0,
             url: rel.html_url as string, notes: String(rel.body || '').slice(0, 1500) };
  });

  ipcMain.handle('open-external', (_e, url: string) => shell.openExternal(url));
  ipcMain.handle('open-path', (_e, p: string) => shell.openPath(p));

  // --- Dateidialoge für Projektordner, Öffnen und Speichern ---
  const win = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender)!;
  ipcMain.handle('dialog-open-folder', async (e, defaultPath?: string) => {
    const r = await dialog.showOpenDialog(win(e), { title: 'Open project folder', defaultPath,
                                                    properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog-open-file', async (e, defaultPath?: string) => {
    const r = await dialog.showOpenDialog(win(e), { title: 'Open', defaultPath, properties: ['openFile'],
      filters: [{ name: 'Chemable & ChemDraw', extensions: ['chem', 'cdxml', 'svg'] }, { name: 'All files', extensions: ['*'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  // Analytik: Dateien (Spektren, Bilder, PDF) oder ein TopSpin-Messordner
  ipcMain.handle('dialog-open-analytics', async (e, folder: boolean) => {
    const r = await dialog.showOpenDialog(win(e), folder
      ? { title: 'Import a TopSpin experiment folder', properties: ['openDirectory'] }
      : { title: 'Import spectra and analytical data', properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Spectra, pictures, PDF', extensions: ['jdx', 'dx', 'jcamp', 'dsc', 'dta', 'csv', 'txt', 'asc', 'xy', 'pdf', 'mnova', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] },
                    { name: 'All files', extensions: ['*'] }] });
    return r.canceled ? null : r.filePaths;
  });
  ipcMain.handle('dialog-save-file', async (e, defaultPath?: string) => {
    const r = await dialog.showSaveDialog(win(e), { title: 'Save drawing', defaultPath,
      filters: [{ name: 'Chemable drawing', extensions: ['chem'] }] });
    return r.canceled || !r.filePath ? null : r.filePath;
  });
  // Speichern unter (Exporte): Titel, Vorschlag, ein Dateityp
  ipcMain.handle('dialog-save-as', async (e, o: { title: string; defaultPath?: string; name: string; ext: string }) => {
    const r = await dialog.showSaveDialog(win(e), { title: o.title, defaultPath: o.defaultPath,
      filters: [{ name: o.name, extensions: [o.ext] }] });
    return r.canceled || !r.filePath ? null : r.filePath;
  });
  // Ungespeicherte Änderungen: 0 = speichern, 1 = verwerfen, 2 = abbrechen
  ipcMain.handle('ask-unsaved', async (e, name: string) => {
    const r = await dialog.showMessageBox(win(e), { type: 'question', buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0, cancelId: 2, message: `Save changes to "${name}"?`, detail: 'Your changes will be lost if you don\'t save them.' });
    return r.response;
  });
  ipcMain.handle('force-close', e => { win(e).destroy(); });

  if (!cliPrep) startOfficeBridge({ indexHtml: path.join(__dirname, '../index.html') });

  // Druckansicht (Ansatztabelle): Seite in einem unsichtbaren Fenster drucken oder als PDF speichern
  ipcMain.handle('print-html', async (e, html: string, mode: 'print' | 'pdf', name?: string) => {
    const fs = require('fs'), os = require('os');
    const tmp = path.join(os.tmpdir(), `chemable-print-${process.pid}.html`);
    fs.writeFileSync(tmp, html, 'utf8');
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    try {
      await w.loadFile(tmp);
      if (mode === 'pdf') {
        const r = await dialog.showSaveDialog(win(e), { title: 'Save as PDF', defaultPath: (name || 'Reaction') + '.pdf',
          filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (r.canceled || !r.filePath) return null;
        const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } });
        fs.writeFileSync(r.filePath, pdf);
        return r.filePath;
      }
      return await new Promise<string | null>(res => w.webContents.print({ printBackground: true }, (ok, reason) => res(ok ? 'printed' : (reason === 'cancelled' ? null : reason))));
    } finally {
      w.destroy();
      try { fs.unlinkSync(tmp); } catch { /* egal */ }
    }
  });

  // In-App-Update; fällt auf Download-Link zurück, wenn nicht verfügbar
  ipcMain.handle('run-autoupdate', async () => {
    if (!app.isPackaged) return { ok: false, reason: 'dev-mode' };
    try {
      const { autoUpdater } = require('electron-updater');
      const win = BrowserWindow.getAllWindows()[0];
      autoUpdater.autoDownload = true;
      autoUpdater.on('download-progress', (p: any) => win?.webContents.send('update-progress', p.percent));
      autoUpdater.on('update-downloaded', () => win?.webContents.send('update-ready'));
      autoUpdater.on('error', (err: any) => win?.webContents.send('update-error', String(err)));
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (e: any) { return { ok: false, reason: e.message }; }
  });

  ipcMain.handle('install-update', () => {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.quitAndInstall();
  });

  if (cliPrep) { runSchemeCli(path.join(__dirname, '../index.html'), cliPrep); return; }
  if (!officeOnly) createWindow();
  else setTimeout(() => { if (!BrowserWindow.getAllWindows().length) app.quit(); }, 90000);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().some(w => !isEditWindow(w))) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !cliPrep) app.quit(); });