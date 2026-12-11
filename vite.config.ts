import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['.e2b.app'],
  },
  build: {
    manifest: 'asset-manifest.json',
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        hub: resolve(import.meta.dirname, 'cgs_payment_hub.html'),
        checkout: resolve(import.meta.dirname, 'checkout.html'),
        support: resolve(import.meta.dirname, 'support-developers.html'),
        report: resolve(import.meta.dirname, 'report.html'),
      },
    },
  },
});
