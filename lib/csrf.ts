/**
 * 写请求同源校验（CSRF 防线）。
 *
 * 规则：
 * - 浏览器标记 `Sec-Fetch-Site: cross-site` → 直接拒绝
 * - 有 Origin 时以 Origin 为准，其次 Referer；与 Host 对比，兼容反代改写
 * - 两者都没有视为非浏览器客户端（curl、服务端调用），放行
 * - `LJ_ALLOWED_ORIGINS` 可配置额外可信来源（如独立前端域名）
 */
export function isSameOrigin(headers: Headers, allowedOrigins?: string): boolean {
  if (headers.get('sec-fetch-site') === 'cross-site') return false;
  const host = headers.get('host');
  const allowed = new Set(
    (allowedOrigins ?? process.env.LJ_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const matches = (raw: string) => {
    try {
      const url = new URL(raw);
      return allowed.has(url.origin) || (!!host && url.host === host);
    } catch {
      return false;
    }
  };
  const origin = headers.get('origin');
  if (origin) return matches(origin);
  const referer = headers.get('referer');
  if (referer) return matches(referer);
  return true;
}
