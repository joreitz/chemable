import { ChemablePlugin, ChemableContext } from "./plugin-api";
import { state } from "./state";
import { registerMethod } from "./analytics/methods";
import { registerImporter } from "./analytics/importers";

const activePlugins: ChemablePlugin[] = [];

const context: ChemableContext = {
    getAtoms: () => state.getAtoms(),
    getBonds: () => state.getBonds(),
    saveState: () => state.saveState(),
    render: () => { /* Wird in renderer.ts per Hook gesetzt */ },
    showMessage: (msg: string) => {
        alert(msg); 
    },
    analytics: { registerMethod, registerImporter },
    drawOverlay: (data: any) => {
        console.log("Plugin möchte Overlay zeichnen:", data);
    }
};

export function setPluginRenderHook(renderFn: () => void) {
    context.render = renderFn;
}

export function registerPlugin(plugin: ChemablePlugin) {
    activePlugins.push(plugin);
    plugin.onLoad(context);
    
    const pluginMenu = document.getElementById('plugin-dropdown-content');
    if (pluginMenu && plugin.execute) {
        const btn = document.createElement('button');
        btn.innerText = plugin.name;
        if (plugin.hint) btn.title = plugin.hint;
        btn.addEventListener('click', async () => {
            try { await plugin.execute!(); } catch (err) { console.error(err); }
        });
        pluginMenu.appendChild(btn);
    }
}

export function triggerPluginStateChange() {
    activePlugins.forEach(plugin => {
        if (plugin.onStateChange) plugin.onStateChange(context);
    });
}