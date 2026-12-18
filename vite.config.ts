import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `base: './'` genera rutas relativas: el build funciona en
// https://<usuario>.github.io/<repo>/ sin configurar el nombre del repositorio.
// Se puede forzar otra base con la variable BASE_PATH (p. ej. BASE_PATH=/mi-repo/).
export default defineConfig({
  base: process.env.BASE_PATH ?? './',
  // viteSingleFile: todo (JS, CSS, three.js) queda dentro de dist/index.html,
  // que se abre con doble clic o se publica tal cual.
  plugins: [react(), viteSingleFile()],
  build: {
    target: 'es2022',
    sourcemap: false,
    // three.js ocupa ~700 kB minificado (≈200 kB gzip): es esperable.
    chunkSizeWarningLimit: 1000,
  },
});
