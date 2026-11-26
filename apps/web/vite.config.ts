import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000', changeOrigin: false } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000', changeOrigin: false } },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // Only code that every page needs goes in the first download; charts load with the pages that draw them.
        manualChunks(id) {
          // Rollup's CommonJS helpers go with React; otherwise they land in the charts chunk and drag it into the first load.
          if (id.includes('commonjsHelpers')) return 'react';
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler|react-router|clsx)\//.test(id)) return 'react';
          if (/node_modules\/(recharts|d3-[^/]+|victory-vendor|internmap|decimal\.js-light|react-smooth|recharts-scale|es-toolkit|eventemitter3|immer|reselect|@reduxjs|redux|react-redux|use-sync-external-store|tiny-invariant)\//.test(id)) return 'charts';
          return undefined;
        },
      },
    },
  },
});
