/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // RouteWise navy: headings, primary buttons, active nav, focus rings.
        brand: {
          DEFAULT: '#1e3a5f',
          50: '#eef3f9',
          100: '#d6e2f0',
          200: '#aec4de',
          500: '#2d5a8e',
          600: '#24497a',
          700: '#1e3a5f',
          800: '#172e4b',
          900: '#10213a',
        },
        // Orange accent: the one "create" action on a page, counters that need attention.
        accent: {
          DEFAULT: '#ff6b35',
          50: '#fff3ed',
          100: '#ffe2d3',
          // Dark enough for white button text (WCAG AA, 4.6:1); DEFAULT is for decoration only.
          600: '#d1440c',
          700: '#b93a08',
        },
        success: {
          DEFAULT: '#059669',
          50: '#ecfdf5',
          100: '#d1fae5',
          600: '#059669',
          700: '#047857',
          800: '#065f46',
        },
        danger: {
          DEFAULT: '#dc2626',
          50: '#fef2f2',
          100: '#fee2e2',
          600: '#dc2626',
          700: '#b91c1c',
        },
      },
    },
  },
  plugins: [],
};
