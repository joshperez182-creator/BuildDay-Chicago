import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const DATA_DIR = fileURLToPath(new URL('../backend/data/', import.meta.url));
const DATA_URL = '/backend-data/';

/**
 * The parking data lives in ../backend/data, the single source of truth shared with the
 * other front end. Serve it at /backend-data/ in dev and copy it next to the build output,
 * rather than keeping a second copy in this folder.
 */
function backendData(): Plugin {
  return {
    name: 'backend-data',
    configureServer(server) {
      server.middlewares.use(DATA_URL, (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '');
        const file = DATA_DIR + name;
        if (!name || name.includes('..') || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('Content-Type', 'application/json');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      cpSync(DATA_DIR, fileURLToPath(new URL('./dist/backend-data/', import.meta.url)), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), backendData()],
  worker: { format: 'es' },
  server: { port: 5173, strictPort: false, fs: { allow: ['..'] } },
});
