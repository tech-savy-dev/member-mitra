/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.ts',
    css: false,
    // Playwright owns tests/e2e/**; Vitest must skip them or it crashes
    // trying to invoke Playwright's test() outside its runner.
    exclude: ['node_modules', 'dist', 'tests/e2e/**'],
  },
});
