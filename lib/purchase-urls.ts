import { getDb } from './db';

export const PURCHASE_URLS_META_KEY = 'purchase_urls';

export interface PurchaseUrlsConfig {
  globalUrl: string;
  skuUrls: Record<string, string>;
}

const DEFAULT_CONFIG: PurchaseUrlsConfig = {
  globalUrl: '',
  skuUrls: {},
};

/** 仅允许安全协议 http / https 或站内相对路径 /...，拒绝 javascript: 等注入 */
export function sanitizePurchaseUrl(raw: string | undefined | null): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return s;
  } catch {
    // 非法 URL 忽略
  }
  return '';
}

export function getPurchaseUrlsConfig(): PurchaseUrlsConfig {
  const row = getDb()
    .prepare(`SELECT v FROM meta WHERE k = ?`)
    .get(PURCHASE_URLS_META_KEY) as { v: string } | undefined;
  if (!row?.v) return { globalUrl: '', skuUrls: {} };
  try {
    const parsed = JSON.parse(row.v) as Partial<PurchaseUrlsConfig>;
    const globalUrl = sanitizePurchaseUrl(parsed.globalUrl);
    const skuUrls: Record<string, string> = {};
    if (parsed.skuUrls && typeof parsed.skuUrls === 'object') {
      for (const [k, v] of Object.entries(parsed.skuUrls)) {
        const clean = sanitizePurchaseUrl(typeof v === 'string' ? v : '');
        if (clean) skuUrls[k] = clean;
      }
    }
    return { globalUrl, skuUrls };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function savePurchaseUrlsConfig(input: Partial<PurchaseUrlsConfig>): PurchaseUrlsConfig {
  const cleanGlobal = sanitizePurchaseUrl(input.globalUrl);
  const cleanSkus: Record<string, string> = {};
  if (input.skuUrls && typeof input.skuUrls === 'object') {
    for (const [k, v] of Object.entries(input.skuUrls)) {
      const clean = sanitizePurchaseUrl(typeof v === 'string' ? v : '');
      if (clean && k.trim()) cleanSkus[k.trim()] = clean;
    }
  }
  const next: PurchaseUrlsConfig = { globalUrl: cleanGlobal, skuUrls: cleanSkus };
  getDb()
    .prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)`)
    .run(PURCHASE_URLS_META_KEY, JSON.stringify(next));
  return next;
}

/** 解析具体商品 SKU 的外链购买地址：优先使用单品配置，其次回退全局商店 URL 并附带 ?sku= */
export function resolveSkuPurchaseUrl(config: PurchaseUrlsConfig, skuKey: string): string {
  const direct = config.skuUrls[skuKey];
  if (direct) return direct;
  if (!config.globalUrl) return '';
  if (config.globalUrl.includes('sku=')) return config.globalUrl;
  const sep = config.globalUrl.includes('?') ? '&' : '?';
  return `${config.globalUrl}${sep}sku=${encodeURIComponent(skuKey)}`;
}
