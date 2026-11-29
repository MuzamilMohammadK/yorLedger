/**
 * YorLedger theme: a khata book, not a SaaS dashboard.
 *
 * - Paper and ink neutrals (warm, like ledger paper) instead of cool slate.
 * - ONE accent: blue-black ledger ink. Every former accent family (indigo, purple,
 *   violet, blue, sky, brand, gold) points at it, so the app cannot drift into
 *   multiple accent colours again.
 * - Status colours carry meaning only, as in a real khata:
 *   red ink = money owed / danger, green = money received / OK, ochre = needs attention.
 * - Flat surfaces: small radii, hairline borders, almost no shadow, no glow.
 * - Type: Hind family (Latin + Devanagari) with Hind Guntur / Madurai / Mysuru for
 *   Telugu / Tamil / Kannada, so all five app languages share one typeface.
 *   Figures use IBM Plex Mono so amounts line up like ledger columns.
 */

const ink = {
  50: '#eef2f7',
  100: '#dce4ee',
  200: '#bac9dc',
  300: '#90a8c6',
  400: '#6585ad',
  500: '#476a93',
  600: '#35567b',
  700: '#284567',
  800: '#1f3856',
  900: '#182c45',
  950: '#0f1d2e'
};

// Warm paper → ink neutrals. Replaces slate/gray/zinc/neutral/stone everywhere.
const paper = {
  50: '#f7f5f0',
  100: '#efebe3',
  200: '#e2ddd2',
  300: '#cdc6b8',
  400: '#a0988a',
  500: '#7a7264',
  600: '#5e574b',
  700: '#47413a',
  800: '#322e28',
  900: '#211e1a',
  950: '#14120f'
};

// Red ink: dues, errors, destructive actions.
const redInk = {
  50: '#fbf1ef',
  100: '#f5ddd8',
  200: '#ebbab2',
  300: '#dc8e82',
  400: '#c96351',
  500: '#b54836',
  600: '#9f3728',
  700: '#852d21',
  800: '#6d251c',
  900: '#5a2018',
  950: '#33110c'
};

// Green: money received, settled, working.
const green = {
  50: '#eff6f0',
  100: '#d8eadc',
  200: '#b2d4bb',
  300: '#84b894',
  400: '#579b6d',
  500: '#3c8054',
  600: '#2d6b44',
  700: '#245738',
  800: '#1d462e',
  900: '#173926',
  950: '#0c2015'
};

// Ochre: needs attention (partial, low stock, idle).
const ochre = {
  50: '#fbf6ea',
  100: '#f4e7c6',
  200: '#e9d091',
  300: '#dab45d',
  400: '#c79b37',
  500: '#ad8224',
  600: '#90691b',
  700: '#745317',
  800: '#5e4315',
  900: '#4d3712',
  950: '#2c1f09'
};

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        white: '#fffefb',
        black: '#14120f',
        // neutrals
        slate: paper, gray: paper, zinc: paper, neutral: paper, stone: paper,
        // the one accent
        brand: ink, indigo: ink, blue: ink, sky: ink, violet: ink, purple: ink, gold: ink,
        // meaning only
        rose: redInk, red: redInk, pink: redInk, fuchsia: redInk,
        emerald: green, green: green, teal: green, cyan: green, lime: green,
        amber: ochre, yellow: ochre, orange: ochre,
        paper,
        ink
      },
      fontFamily: {
        sans: ['Hind', '"Hind Guntur"', '"Hind Madurai"', '"Hind Mysuru"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'Menlo', 'monospace']
      },
      borderRadius: {
        sm: '3px',
        DEFAULT: '4px',
        md: '5px',
        lg: '6px',
        xl: '7px',
        '2xl': '8px',
        '3xl': '10px'
      },
      boxShadow: {
        sm: '0 1px 0 rgba(33, 30, 26, 0.05)',
        DEFAULT: '0 1px 0 rgba(33, 30, 26, 0.06)',
        md: '0 1px 2px rgba(33, 30, 26, 0.07)',
        lg: '0 6px 18px rgba(33, 30, 26, 0.12)',
        xl: '0 8px 24px rgba(33, 30, 26, 0.14)',
        '2xl': '0 12px 32px rgba(33, 30, 26, 0.16)'
      },
      fontWeight: {
        // Heavy display weights read as "template". Cap everything at bold.
        extrabold: '700',
        black: '700'
      },
      letterSpacing: {
        tighter: '-0.01em',
        tight: '-0.005em',
        wide: '0.01em',
        wider: '0.02em',
        widest: '0.04em'
      }
    },
  },
  plugins: [],
}
