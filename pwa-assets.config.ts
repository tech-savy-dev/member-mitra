import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

// Generates favicon.ico, apple-touch-icon.png, pwa-64/192/512.png, and
// maskable-icon-512x512.png into /public from public/logo.svg.
// Regenerate with `npm run gen:pwa-assets` whenever the brand mark changes.
// The source SVG keeps the "M" inside the central 80% maskable safe zone so
// the maskable variant survives any Android adaptive-icon shape mask.
// Note: /public/favicon.svg is hand-copied from logo.svg; the generator
// does not emit a separate favicon.svg under the minimal-2023 preset.
export default defineConfig({
  preset: minimal2023Preset,
  images: ['public/logo.svg'],
});
