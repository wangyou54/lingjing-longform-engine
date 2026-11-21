export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function countWords(text: string): number {
  if (!text) return 0;
  const noSpace = text.replace(/\s+/g, '');
  return noSpace.length;
}

export function pct(n: number, total: number): number {
  if (!total) return 0;
  return Math.min(100, Math.round((n / total) * 100));
}

export function timeAgo(date: string): string {
  if (!date) return '';
  const then = new Date(date.replace(' ', 'T')).getTime();
  if (Number.isNaN(then)) return date;
  const diff = Date.now() - then;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return date.slice(0, 10);
}

/** 金额展示：固定 2–3 位小数，避免同一页面出现 1.6 / 1.26 / 5.544 混排 */
export function fmtPrice(n: number): string {
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

export function fmt(n: number, digits = 0): string {
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
}

/** 数据库时间统一存本地时间，这里同样输出本地日期，避免 UTC 与本地相差 8 小时 */
export function localDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(base: Date, offsetDays: number): string {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseJSON<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  return match ? match[1].trim() : trimmed;
}

export function extractJSON<T>(raw: string, fallback: T): T {
  const cleaned = stripCodeFence(raw);
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const arr = cleaned.match(/\[\s*[\s\S]*\]/);
    const obj = cleaned.match(/\{\s*[\s\S]*\}/);
    const candidate = arr?.[0]?.length && (!obj?.[0] || arr[0].length > obj[0].length) ? arr[0] : obj?.[0];
    if (candidate) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export const COVER_STYLES: Record<string, { name: string; from: string; to: string; ink: string; accent: string }> = {
  mist: { name: '雾隐', from: '#e8ecef', to: '#b8c2c9', ink: '#1f2a30', accent: '#8c3522' },
  night: { name: '夜航', from: '#1b2430', to: '#0d1217', ink: '#e8e4da', accent: '#c9563a' },
  cinnabar: { name: '朱砂', from: '#f2e6de', to: '#d7b7a6', ink: '#2a1c17', accent: '#8c3522' },
  jade: { name: '青瓷', from: '#e6efe9', to: '#b7cfc2', ink: '#1d2c26', accent: '#316e5b' },
  ink: { name: '水墨', from: '#f4f4f2', to: '#cfcfca', ink: '#17171c', accent: '#565560' },
};

export function coverStyle(key: string) {
  return COVER_STYLES[key] || COVER_STYLES.mist;
}

export function wordDiff(before: string, after: string) {
  const a = before.split(/\n/);
  const b = after.split(/\n/);
  const rows: { type: 'same' | 'add' | 'del'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || !a.slice(i).includes(b[j]))) {
      rows.push({ type: 'add', text: b[j] });
      j++;
    } else {
      rows.push({ type: 'del', text: a[i] });
      i++;
    }
  }
  return rows;
}
