// Runtime-accessible design tokens. Most styling lives in Tailwind classes;
// this file exists for the rare cases where a component needs the raw value
// (e.g. setting an SVG fill, computing an inline gradient, charts library
// theming). Keep in sync with tailwind.config.js and docs/DESIGN.md.

export const colors = {
  primary: {
    DEFAULT: '#4338ca', // indigo-700
    hover: '#4f46e5', //   indigo-600
    press: '#3730a3', //   indigo-800
    tint: '#eef2ff', //    indigo-50
    fg: '#ffffff',
  },
  accent: {
    DEFAULT: '#f59e0b', // amber-500
    tint: '#fef3c7', //    amber-100
  },
  success: { DEFAULT: '#10b981', tint: '#d1fae5' },
  warning: { DEFAULT: '#f59e0b', tint: '#fef3c7' },
  danger: { DEFAULT: '#f43f5e', tint: '#ffe4e6' },
  info: { DEFAULT: '#0ea5e9', tint: '#e0f2fe' },
  // Light surface scale (warm stone neutrals)
  light: {
    bg: '#fafaf9', //          stone-50
    surface: '#ffffff',
    surfaceAlt: '#f5f5f4', //  stone-100
    border: '#e7e5e4', //      stone-200
    borderStrong: '#d6d3d1', //stone-300
    text: '#0a0a0a', //        neutral-950
    textMuted: '#525252', //   neutral-600
    textFaint: '#a3a3a3', //   neutral-400
  },
  // Dark surface scale
  dark: {
    bg: '#0a0a0a', //          neutral-950
    surface: '#171717', //     neutral-900
    surfaceAlt: '#262626', //  neutral-800
    border: '#262626', //      neutral-800
    borderStrong: '#404040', //neutral-700
    text: '#fafafa', //        neutral-50
    textMuted: '#a3a3a3', //   neutral-400
    textFaint: '#525252', //   neutral-600
    primary: '#818cf8', //     indigo-400 (lifted on dark)
  },
} as const;

export const radius = {
  xs: 4,
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  '2xl': 24,
  pill: 9999,
} as const;

export const spacing = {
  // 4 / 8 px grid -- multiples of 4
  px: 1,
  0.5: 2,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

export const motion = {
  fast: 100, //   press feedback
  default: 150, //hover, color shifts
  modal: 200, //  dialog enter
  toast: 250, //  toast slide-in
  ease: 'cubic-bezier(0.16, 1, 0.3, 1)', // ease-out standard
} as const;

export type ThemeMode = 'light' | 'dark' | 'system';
