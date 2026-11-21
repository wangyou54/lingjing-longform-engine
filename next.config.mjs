/** @type {import('next').NextConfig} */
const nextConfig = {

  poweredByHeader: false,
  async headers() {
    const isProd = process.env.NODE_ENV === 'production';
    // 统一的浏览器安全策略：禁止被 iframe 嵌入、禁止 MIME 嗅探、限制外链与表单目标。
    // 注意：本项目大量使用 Next 注入的内联脚本/样式与 data/blob 媒体，CSP 仍需
    // 'unsafe-inline'；若后续引入 CDN 或远程媒体，需同步放宽对应指令。
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              // 开发模式 webpack 用 eval 包裹模块（eval-source-map），不放行 'unsafe-eval'
              // 会导致整包脚本被 CSP 静默拦截、页面完全不 hydrate；生产构建不使用 eval，故仅开发放行。
              isProd ? "script-src 'self' 'unsafe-inline'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "media-src 'self' data: blob:",
              "font-src 'self' data:",
              // 生产只连本站；开发模式放行 HMR 的 websocket
              isProd ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "object-src 'none'",
            ].join('; '),
          },
          ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
        ],
      },
      {
        source: '/media/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }],
      },
    ];
  },
  // 开发与生产使用不同产物目录，避免 Turbopack 产物被 next build 覆盖后启动失败
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  // 关闭开发模式左下角的 Next.js 调试按钮(英文面板)
  devIndicators: false,
  serverExternalPackages: ['better-sqlite3', 'playwright-core', 'fontkit'],
  experimental: {
    serverActions: {
      bodySizeLimit: '4mb',
    },
  },
};

export default nextConfig;
