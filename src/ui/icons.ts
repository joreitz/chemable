// src/ui/icons.ts
// Schlichte Strich-Icons (24×24, currentColor) für die Werkzeugleiste und die Kontextzeile
const S = (body: string, extra = "") =>
    `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`;

export const ICONS: Record<string, string> = {
    select: S(`<path d="M12 4.5c4.4 0 8 2.1 8 4.8s-3.6 4.8-8 4.8-8-2.1-8-4.8 3.6-4.8 8-4.8z" stroke-dasharray="2.6 2.4"/><path d="M7.2 13.2c-1.2 1.7-.4 3.6 1.6 4 1.5.3 2.3 1.4 1.8 3.2"/>`),
    move: S(`<path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>`),
    draw: S(`<path d="M3 16.5 7.5 8l4.5 8.5L16.5 8 21 16.5"/>`),
    text: S(`<path d="M5.5 6.5V5h13v1.5M12 5v14M9 19h6"/>`),
    erase: S(`<path d="M14.2 4.6a1.6 1.6 0 0 1 2.3 0l2.9 2.9a1.6 1.6 0 0 1 0 2.3L11.3 18H7.2l-3-3a1.6 1.6 0 0 1 0-2.3z"/><path d="M9.3 9.5l5.2 5.2M11.3 18H20"/>`),
    charge: S(`<circle cx="12" cy="12" r="7.5"/><path d="M12 8.5v7M8.5 12h7"/>`),
    templates: S(`<path d="M12 3.2 19.6 7.6v8.8L12 20.8l-7.6-4.4V7.6z"/><circle cx="12" cy="12" r="3.9"/>`),
    search: S(`<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>`),
    shapes: S(`<path d="M3.5 12h15M14 7.5l4.5 4.5-4.5 4.5"/>`),
    orbitals: S(`<path d="M12 12C9 11 7 8.3 7 5.8 7 3.9 9.2 3 12 3s5 .9 5 2.8C17 8.3 15 11 12 12zM12 12c3 1 5 3.7 5 6.2 0 1.9-2.2 2.8-5 2.8s-5-.9-5-2.8C7 15.7 9 13 12 12z"/>`),
    geometry: S(`<path d="M12 3.5 3.8 17.2 12 20.5l8.2-3.3zM12 3.5v17"/>`),
    cube: S(`<path d="M12 3.2 19.8 7.6v8.8L12 20.8l-7.8-4.4V7.6zM4.2 7.6 12 12l7.8-4.4M12 12v8.8"/>`),
    pan: S(`<path d="M8.5 12.5V6.2a1.4 1.4 0 0 1 2.8 0v4.6M11.3 10.8V4.6a1.4 1.4 0 0 1 2.8 0v6.2M14.1 10.8V6.4a1.4 1.4 0 0 1 2.8 0v6.8c0 4.2-2.4 7-5.9 7-2.4 0-3.9-1.1-5.3-3.3l-2.1-3.4a1.35 1.35 0 0 1 2.2-1.6l1.7 2.1"/>`),
    undo: S(`<path d="M9 5 4.5 9.5 9 14"/><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3.5"/>`),
    redo: S(`<path d="M15 5l4.5 4.5L15 14"/><path d="M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3.5"/>`),
    // Bindungsarten
    bond: S(`<path d="M4.5 18.5 19.5 5.5"/>`),
    wedge: S(`<path d="M4.5 18.5 18.4 4.3l2 2.3z" fill="currentColor" stroke-width="1.2"/>`),
    hash: S(`<path d="M5.6 17.4l-.6-.7M8.3 15.6l-1.4-1.6M11 13.8 8.9 11.4M13.7 12l-2.8-3.2M16.4 10.2 12.9 6.2M19.1 8.4 14.9 3.6" stroke-width="1.5"/>`),
    wavy: S(`<path d="M3.5 17c1.3-1.6 2.6-1 3.3-2.6s.3-2.7 2-3.5 2.4.4 3.8-.8.6-2.6 2.2-3.5 2.6.3 3.8-1.1"/>`),
    fragment: S(`<path d="M4.5 18.5 10.8 13M13.2 11 19.5 5.5"/><path d="M8.8 10.8 12.8 15.4M11.2 8.6 15.2 13.2" stroke-width="1.5"/>`),
    coord: S(`<path d="M4.5 18.5 19.5 5.5" stroke-dasharray="2.4 2.6"/>`),
};

export function setIcon(id: string, icon: string) {
    const el = document.getElementById(id);
    if (el && ICONS[icon]) el.innerHTML = ICONS[icon];
}
