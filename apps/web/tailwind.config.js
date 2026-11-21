/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef7f6',
          100: '#d5ebe8',
          200: '#aed8d3',
          300: '#7dbdb7',
          400: '#519e98',
          500: '#37827d',
          600: '#2a6865',
          700: '#245453',
          800: '#204444',
          900: '#1d3a3a',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
