// Service-worker registration entry point. Imported (for side effects) by
// src/main.tsx so the registration kicks off as part of app boot.
//
// We funnel through `virtual:pwa-register` (provided by vite-plugin-pwa)
// rather than calling navigator.serviceWorker.register() directly so the
// generated SW URL + workbox boot wiring stays in lockstep with the
// plugin's build output.
//
// `registerType: 'autoUpdate'` (vite.config.ts) means a new deploy swaps
// in on next navigation -- no reload prompt -- which fits a billing app
// where the owner expects "refresh = latest" without modal interruption.

import { registerSW } from 'virtual:pwa-register';

export function registerServiceWorker(): void {
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  registerSW({ immediate: true });
}
