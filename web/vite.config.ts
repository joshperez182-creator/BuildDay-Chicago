import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  // fs.allow lets the app import the shared helpers in ../backend
  server: { port: 5173, strictPort: false, fs: { allow: ['..'] } },
});
