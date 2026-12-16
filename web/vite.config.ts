import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { buildSiteData, siteDataInputs, siteDataWarnings } from '../src/site/site-data.ts';

const ID = 'virtual:site-data';
const RESOLVED = '\0' + ID;

/** Serves the repo's lineups, inventory and results as `virtual:site-data`, rebuilt on change. */
function siteData(): Plugin {
  const inputs = siteDataInputs();
  const isInput = (file: string) => inputs.some((p) => file === p || file.startsWith(p + path.sep));
  return {
    name: 'grunt-work:site-data',
    resolveId: (source) => (source === ID ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return;
      const data = buildSiteData();
      for (const w of siteDataWarnings(data)) this.warn(w);
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(data))});`;
    },
    configureServer(server) {
      server.watcher.add(inputs);
      const reload = (file: string) => {
        if (!isInput(file)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('change', reload).on('add', reload).on('unlink', reload);
    },
  };
}

export default defineConfig({
  plugins: [react(), siteData()],
  // Hashed bundles live apart from the committed art in public/assets/.
  build: { assetsDir: '_app' },
  server: { fs: { allow: ['..'] } },
});
