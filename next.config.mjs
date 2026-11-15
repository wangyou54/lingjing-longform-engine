/** @type {import('next').NextConfig} */
const nextConfig = {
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
