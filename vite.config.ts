/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Auto-update the service worker when a new deploy ships. The
      // virtual:pwa-register helper called from src/pwa.ts swaps in the
      // new SW on next navigation -- no reload prompt for v1.
      registerType: 'autoUpdate',
      // Static asset bundle only: precache the build output, do NOT add
      // runtime caching for Supabase REST GETs. Billing data freshness
      // beats stale-while-revalidate UX (see CLAUDE.md sec 5.4 / 8).
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        // Allow client-side router fallthrough by serving index.html for
        // navigation requests that miss the precache.
        navigateFallback: '/index.html',
      },
      includeAssets: [
        'favicon.ico',
        'favicon.svg',
        'apple-touch-icon-180x180.png',
        'logo.svg',
      ],
      manifest: {
        name: 'MemberMitra',
        short_name: 'MemberMitra',
        description:
          'Automate gym membership tracking, payment collection, and WhatsApp reminders for Indian gym owners.',
        theme_color: '#4338ca',
        background_color: '#fafaf9',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        lang: 'en-IN',
        categories: ['business', 'productivity', 'finance'],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      // Don't auto-register a SW during `vite dev` -- it traps mock data
      // and surprises devs. Tests + Playwright explicitly opt in.
      devOptions: {
        enabled: false,
      },
    }),
  ],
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
