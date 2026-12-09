import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        hub: resolve(import.meta.dirname, 'cgs_payment_hub.html'),
        checkout: resolve(import.meta.dirname, 'checkout.html'),
      },
    },
  },
});
