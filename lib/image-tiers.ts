/**
 * 封面清晰度档位：能力与价格都来自 `models.image_tiers` 配置，代码只保留档位与长边映射。
 *
 * 规则：
 * - 档位指长边像素：1K=1024、1.5K=1536、2K=2048、4K=4096；
 * - 短边按画幅比例计算，并对齐到 8 的倍数（上游普遍要求宽高可被 8 整除）；
 * - 总像素随画幅比例变化，所以界面同时展示档位名与实际宽高；
 * - 计费按「档位单价 × 张数」，未配置档位或价格 ≤0 一律报错，不按最低档兜底。
 */

export type ImageResolutionMode = 'size' | 'quality';

export interface ImageTierPreset {
  key: string;
  label: string;
  longEdge: number;
}

/** 固定档位目录：管理员只能在这里勾选模型支持哪些档位，不能写任意像素 */
export const IMAGE_TIER_PRESETS: ImageTierPreset[] = [
  { key: '1k', label: '1K', longEdge: 1024 },
  { key: '1.5k', label: '1.5K', longEdge: 1536 },
  { key: '2k', label: '2K', longEdge: 2048 },
  { key: '4k', label: '4K', longEdge: 4096 },
];

export interface ImageTierEntry {
  key: string;
  /** 元 / 张 */
  price: number;
  /**
   * 厂商侧参数值（可选）：quality 模式下发给上游的 quality 字段。
   * 不同厂商对同一档位的命名不同（如 high / 2k / hd），留空则回退到档位名。
   */
  upstream?: string;
}

export interface ImageTierConfig {
  /** size：向上游发送 size 宽高；quality：向上游发送 quality 档位名 */
  mode: ImageResolutionMode;
  tiers: ImageTierEntry[];
}

export const EMPTY_IMAGE_TIER_CONFIG: ImageTierConfig = { mode: 'size', tiers: [] };

export function normalizeTierKey(raw: unknown): string {
  const key = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (key === '1k' || key === '1.5k' || key === '1.5' || key === '2k' || key === '4k') {
    return key === '1.5' ? '1.5k' : key;
  }
  return '';
}

export function getTierPreset(key: string): ImageTierPreset | undefined {
  const normalized = normalizeTierKey(key);
  return IMAGE_TIER_PRESETS.find((t) => t.key === normalized);
}

export function tierLabel(key: string): string {
  return getTierPreset(key)?.label || String(key || '').toUpperCase();
}

/**
 * 容错解析：兼容历史 `[]` 与直接存数组的旧数据；非法项会被忽略，但价格 0 的档位保留，
 * 由 validateImageTierConfig 明确报错，避免「看起来有档位其实没价」。
 */
export function parseImageTierConfig(raw: string | null | undefined): ImageTierConfig {
  if (!raw) return { ...EMPTY_IMAGE_TIER_CONFIG, tiers: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_IMAGE_TIER_CONFIG, tiers: [] };
  }
  const source = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as { tiers?: unknown }).tiers ?? [])
      : [];
  const modeRaw = !Array.isArray(parsed) && parsed && typeof parsed === 'object' ? (parsed as { mode?: unknown }).mode : null;
  const mode: ImageResolutionMode = modeRaw === 'quality' ? 'quality' : 'size';

  const seen = new Set<string>();
  const tiers: ImageTierEntry[] = [];
  for (const item of Array.isArray(source) ? source : []) {
    const key = normalizeTierKey((item as { key?: unknown } | null)?.key);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const upstream = String((item as { upstream?: unknown } | null)?.upstream ?? '').trim();
    tiers.push({
      key,
      price: Number((item as { price?: unknown } | null)?.price ?? 0) || 0,
      ...(upstream ? { upstream } : {}),
    });
  }
  tiers.sort((a, b) => (getTierPreset(a.key)?.longEdge ?? 0) - (getTierPreset(b.key)?.longEdge ?? 0));
  return { mode, tiers };
}

export function serializeImageTierConfig(config: ImageTierConfig): string {
  return JSON.stringify({
    mode: config.mode === 'quality' ? 'quality' : 'size',
    tiers: config.tiers.map((t) => {
      const upstream = String(t.upstream ?? '').trim();
      return {
        key: normalizeTierKey(t.key),
        price: Number(t.price) || 0,
        ...(upstream ? { upstream } : {}),
      };
    }),
  });
}

/**
 * 保存前校验：至少一档、档位合法且不重复、每档价格必须大于 0。
 * 返回 null 表示通过；返回字符串就是可直接展示给管理员的错误原因。
 */
export function validateImageTierConfig(raw: string | ImageTierConfig): string | null {
  let mode: ImageResolutionMode;
  let tiers: { key: string; price: number; upstream?: string }[];

  if (typeof raw === 'string') {
    // 校验必须看原始 JSON：parse 会忽略未知/重复档位，直接校验解析结果会掩盖配置错误
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw || '[]');
    } catch {
      return '清晰度档位配置不是合法的 JSON';
    }
    if (Array.isArray(parsed)) {
      mode = 'size';
      tiers = parsed as { key: string; price: number; upstream?: string }[];
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as { mode?: unknown; tiers?: unknown };
      mode = obj.mode === 'quality' ? 'quality' : 'size';
      if (obj.mode !== undefined && obj.mode !== 'size' && obj.mode !== 'quality') return '上游清晰度参数只能是 size 或 quality';
      if (!Array.isArray(obj.tiers)) return '清晰度档位配置缺少 tiers 数组';
      tiers = obj.tiers as { key: string; price: number; upstream?: string }[];
    } else {
      return '清晰度档位配置格式不正确';
    }
  } else {
    mode = raw.mode;
    tiers = raw.tiers;
  }

  if (mode !== 'size' && mode !== 'quality') return '上游清晰度参数只能是 size 或 quality';
  if (!tiers.length) return '请至少配置一个清晰度档位';
  const seen = new Set<string>();
  for (const tier of tiers) {
    const preset = getTierPreset(tier?.key);
    if (!preset) return `未知清晰度档位：${tier?.key ?? ''}`;
    if (seen.has(preset.key)) return `清晰度档位重复：${preset.label}`;
    seen.add(preset.key);
    if (!Number.isFinite(Number(tier.price)) || Number(tier.price) <= 0) return `档位 ${preset.label} 的价格必须大于 0`;
    const upstream = String(tier.upstream ?? '').trim();
    if (upstream && !/^[A-Za-z0-9._-]{1,40}$/.test(upstream)) {
      return `档位 ${preset.label} 的厂商参数只能包含字母、数字、点、下划线或连字符，且不超过 40 个字符`;
    }
  }
  return null;
}

/** 发给上游的 quality 值：优先用管理员配置的厂商参数，留空回退档位名 */
export function tierUpstreamLabel(tier: ImageTierEntry): string {
  const upstream = String(tier.upstream ?? '').trim();
  return upstream || tierLabel(tier.key);
}

export function findTier(config: ImageTierConfig, key: string): ImageTierEntry | undefined {
  const normalized = normalizeTierKey(key);
  return config.tiers.find((t) => t.key === normalized);
}

/** 最低档价格：仅用于把旧字段 price_in 同步成「起步价」，实际计费仍按所选档位 */
export function lowestTierPrice(config: ImageTierConfig): number {
  const prices = config.tiers.map((t) => t.price).filter((p) => Number.isFinite(p) && p > 0);
  return prices.length ? Math.min(...prices) : 0;
}

/**
 * gpt-image-2 系模型要求宽高都是 16 的倍数（旧版按 8 对齐会得到 680x1024 这类被上游拒绝的尺寸）。
 * 16 同时也是 8 的倍数，对按 8 对齐的厂商保持兼容。
 */
function roundTo16(n: number): number {
  return Math.max(16, Math.round(n / 16) * 16);
}

/** 解析 "1024x1536"；非法时按竖版 2:3 兜底 */
export function ratioValue(ratio: string): { width: number; height: number } {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(String(ratio || '').trim());
  if (!m) return { width: 1024, height: 1536 };
  const width = Number(m[1]);
  const height = Number(m[2]);
  return width > 0 && height > 0 ? { width, height } : { width: 1024, height: 1536 };
}

/**
 * 按「长边档位 + 画幅比例」算实际像素：
 * - 正方形直接返回长边 × 长边；
 * - 竖版保持高为长边、横版保持宽为长边，另一边按比例缩放并对齐到 16。
 */
export function tierDimensions(ratio: string, longEdge: number): { width: number; height: number } {
  const base = ratioValue(ratio);
  const edge = Math.max(16, Math.round(Number(longEdge) || 0));
  if (base.width === base.height) return { width: edge, height: edge };
  if (base.height > base.width) {
    return { width: roundTo16((edge * base.width) / base.height), height: edge };
  }
  return { width: edge, height: roundTo16((edge * base.height) / base.width) };
}

export function tierSizeText(dim: { width: number; height: number }): string {
  return `${dim.width}×${dim.height}`;
}

/** 便于界面展示：档位名、单张价格、当前比例下的实际像素 */
export function tierOptionLabel(tier: ImageTierEntry, ratio: string): string {
  const dim = tierDimensions(ratio, getTierPreset(tier.key)?.longEdge ?? 1024);
  return `${tierLabel(tier.key)} · ¥${formatPrice(tier.price)}/张 · ${tierSizeText(dim)}`;
}

export function formatPrice(price: number): string {
  const n = Number(price) || 0;
  return n >= 1 ? n.toFixed(2).replace(/\.?0+$/, '') : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
