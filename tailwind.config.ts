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
        /* V5 深空域 */
        void: { 0: '#05060b', 1: '#0a0c14', 2: '#11141f' },
        nebula: '#7c9cff',
        ember: '#f0a35e',
        star: '#dfe7ff',
        warm: '#c9a14a',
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
        /* V5 四级阴影 */
        e1: '0 1px 2px rgba(17,17,24,.05)',
        e2: '0 10px 24px -12px rgba(17,17,24,.16)',
        e3: '0 24px 48px -18px rgba(17,17,24,.22)',
        e4: '0 40px 80px -28px rgba(17,17,24,.3)',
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
        // 弹层（Modal / 下拉面板）：3D 翻开——绕 X 轴轻旋 + 上移，比纯位移更有"翻开舱盖"的手感
        popIn: {
          '0%': { opacity: '0', transform: 'perspective(1000px) rotateX(5deg) scale(.97) translateY(6px)' },
          '100%': { opacity: '1', transform: 'perspective(1000px) rotateX(0deg) scale(1) translateY(0)' },
        },
        popOut: {
          '0%': { opacity: '1', transform: 'scale(1)' },
          '100%': { opacity: '0', transform: 'scale(.97) translateY(4px)' },
        },
        // Toast 从顶部滑入
        slideDown: {
          '0%': { opacity: '0', transform: 'translateY(-8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        // Tab 内容切换：短促、克制的入场，不打断阅读节奏
        tabEnter: {
          '0%': { opacity: '0', transform: 'translateY(5px)' },
        },
        // 路由级入场：切换一级页面时整页轻浮起（template.tsx 挂在内容外壳）。
        // 只留 from 帧：结束后回归无 transform 的自然态，避免困住 fixed 子树。
        routeIn: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
        },
        // 下拉面板：120–160ms 淡入 + 绕 X 轴翻开，关闭即时
        menuIn: {
          '0%': { opacity: '0', transform: 'perspective(900px) rotateX(7deg) translateY(-5px)' },
          '100%': { opacity: '1', transform: 'perspective(900px) rotateX(0deg) translateY(0)' },
        },
        sheetIn: {
          '0%': { opacity: '0.7', transform: 'translateY(14px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        // 抽屉（移动端导航）
        slideUp: {
          '0%': { transform: 'translateY(100%)' },
          '100%': { transform: 'translateY(0)' },
        },
      },
      animation: {
        fadeUp: 'fadeUp .6s cubic-bezier(.16,1,.3,1) both',
        // 首屏入场：短时长（250ms 内），不拖 LCP
        riseIn: 'fadeUp .25s cubic-bezier(.16,1,.3,1) both',
        fadeIn: 'fadeIn .5s ease both',
        sheen: 'sheen 2.6s ease-in-out infinite',
        pulseSoft: 'pulseSoft 2.4s ease-in-out infinite',
        blink: 'blink 1s step-end infinite',
        popIn: 'popIn .22s cubic-bezier(.16,1,.3,1) both',
        popOut: 'popOut .16s ease both',
        slideDown: 'slideDown .2s cubic-bezier(.16,1,.3,1) both',
        tabEnter: 'tabEnter .22s cubic-bezier(.16,1,.3,1) both',
        routeIn: 'routeIn .28s cubic-bezier(.16,1,.3,1) both',
        menuIn: 'menuIn .14s cubic-bezier(.16,1,.3,1) both',
        sheetIn: 'sheetIn .16s cubic-bezier(.16,1,.3,1) both',
        slideUp: 'slideUp .3s cubic-bezier(.16,1,.3,1) both',
      },
    },
  },
  plugins: [],
};

export default config;
