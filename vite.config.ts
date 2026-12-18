import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` genera rutas relativas: el build funciona en
// https://<usuario>.github.io/<repo>/ sin configurar el nombre del repositorio.
// Se puede forzar otra base con la variable BASE_PATH (p. ej. BASE_PATH=/mi-repo/).
export default defineConfig({
  base: process.env.BASE_PATH ?? './',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: false,
    // three.js ocupa ~700 kB minificado (≈200 kB gzip): es esperable.
    chunkSizeWarningLimit: 1000,
  },
});
