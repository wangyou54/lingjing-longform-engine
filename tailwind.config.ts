import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        ink: {
          50: '#f7f7f8',
          100: '#eeedef',
          200: '#dddce0',
          300: '#c2c1c7',
          400: '#9897a0',
          500: '#74737d',
          600: '#565560',
          700: '#403f49',
          800: '#28272f',
          900: '#17171c',
        },
        seal: {
          50: '#fdf4f1',
          100: '#fbe6df',
          200: '#f6c8ba',
          300: '#eda38c',
          400: '#e07a5b',
          500: '#c9563a',
          600: '#ab4129',
          700: '#8c3522',
        },
        jade: {
          50: '#f0f7f4',
          100: '#dbeee6',
          200: '#b9ddce',
          300: '#8cc4ae',
          400: '#5fa68d',
          500: '#418a71',
          600: '#316e5b',
          700: '#285749',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro SC"',
          '"PingFang SC"',
          '"Helvetica Neue"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        serif: ['"Songti SC"', '"Noto Serif SC"', 'STSong', 'serif'],
      },
      boxShadow: {
        glass: '0 1px 1px rgba(17,17,24,.03), 0 12px 40px -12px rgba(17,17,24,.12)',
        lift: '0 2px 4px rgba(17,17,24,.04), 0 24px 60px -20px rgba(17,17,24,.18)',
        inner1: 'inset 0 1px 0 rgba(255,255,255,.9)',
      },
      borderRadius: {
        xl2: '1.25rem',
        xl3: '1.75rem',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        sheen: {
          '0%': { transform: 'translateX(-120%)' },
          '100%': { transform: 'translateX(120%)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '0.55' },
          '50%': { opacity: '1' },
        },
        blink: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0' },
        },
      },
      animation: {
        fadeUp: 'fadeUp .6s cubic-bezier(.16,1,.3,1) both',
        fadeIn: 'fadeIn .5s ease both',
        sheen: 'sheen 2.6s ease-in-out infinite',
        pulseSoft: 'pulseSoft 2.4s ease-in-out infinite',
        blink: 'blink 1s step-end infinite',
      },
    },
  },
  plugins: [],
};

export default config;
