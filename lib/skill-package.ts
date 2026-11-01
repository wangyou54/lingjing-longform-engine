import { inflateRawSync } from 'node:zlib';

/**
 * 极简 ZIP 读取器：只做「解压 + 列文件」，不写 ZIP、不处理加密。
 *
 * 为什么不引依赖：上传场景只需要读，ZIP 的中央目录结构固定，
 * 用 Node 内置的 zlib 就能解开 deflate，没必要为一个功能多背一个库。
 * 兼容 store（0）与 deflate（8）两种压缩方式。
 */

const TEXT_EXT = /\.(md|markdown|txt|json|ya?ml|mjs|cjs|js|ts|css|html)$/i;

export interface PackageFile {
  path: string;
  size: number;
  /** 文本类文件保留内容用于详情页预览；二进制只留大小 */
  content?: string;
}

export interface SkillPackage {
  /** 解压后的全部文件（已过滤 __MACOSX 与目录项） */
  files: PackageFile[];
  /** SKILL.md 全文 */
  skillMd: string;
  /** SKILL.md 所在目录前缀，例如 chinese-novelist-skill-2.3.2/ */
  rootPrefix: string;
  totalBytes: number;
}

const MAX_FILES = 300;
const MAX_ENTRY_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

function findEOCD(buf: Buffer): number {
  // EOCD 结构 22 字节 + 最多 65535 字节注释
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

export function readZip(buf: Buffer): PackageFile[] {
  if (buf.length < 22) throw new Error('文件太小，不是有效的 zip');
  const eocd = findEOCD(buf);
  if (eocd < 0) throw new Error('找不到 zip 目录结构，可能是 rar/7z 或文件已损坏');

  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entryCount === 0) throw new Error('压缩包里没有任何文件');
  if (entryCount > MAX_FILES) throw new Error(`压缩包文件过多（${entryCount} 个），上限 ${MAX_FILES}`);

  const files: PackageFile[] = [];
  let total = 0;
  let p = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;

    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');

    p += 46 + nameLen + extraLen + commentLen;

    // 跳过目录项与 macOS 资源叉
    if (!name || name.endsWith('/') || name.startsWith('__MACOSX/') || name.includes('/__MACOSX/')) continue;
    // 防御路径穿越
    const safePath = name.replace(/\\/g, '/').replace(/\.\.+/g, '.').replace(/^\/+/, '');
    if (!safePath) continue;

    if (uncompressedSize > MAX_ENTRY_BYTES) {
      files.push({ path: safePath, size: uncompressedSize });
      continue;
    }
    if (total + uncompressedSize > MAX_TOTAL_BYTES) break;

    // 定位本地文件头，跳过它的可变长字段才能拿到真实数据起点
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) continue;

    let content: Buffer | null = null;
    try {
      const raw = buf.slice(dataStart, dataEnd);
      if (method === 0) content = raw;
      else if (method === 8) content = inflateRawSync(raw);
    } catch {
      content = null;
    }

    total += uncompressedSize;
    const file: PackageFile = { path: safePath, size: uncompressedSize };
    if (content && TEXT_EXT.test(safePath)) {
      file.content = content.toString('utf8');
    }
    files.push(file);
  }

  return files;
}

/** 从解压结果里定位 SKILL.md（可能在包内一层子目录下）并抽出 frontmatter */
export function buildSkillPackage(files: PackageFile[]): SkillPackage {
  if (!files.length) throw new Error('压缩包里没有可读取的文件');

  const skillEntry =
    files.find((f) => /^SKILL\.md$/i.test(f.path)) ??
    files.find((f) => /(^|\/)SKILL\.md$/i.test(f.path));
  if (!skillEntry?.content) {
    throw new Error('没有找到 SKILL.md。请确认压缩包根目录（或第一层子目录）里有 SKILL.md');
  }

  const idx = skillEntry.path.lastIndexOf('/');
  const rootPrefix = idx >= 0 ? skillEntry.path.slice(0, idx + 1) : '';

  return {
    files,
    skillMd: skillEntry.content,
    rootPrefix,
    totalBytes: files.reduce((s, f) => s + f.size, 0),
  };
}

/** 解析 YAML frontmatter 的标量与 `|` 多行块，够用即可，不引 yaml 库 */
export function parseFrontmatter(md: string): Record<string, string> {
  const text = (md || '').replace(/^\uFEFF/, '').trim();
  if (!text.startsWith('---')) return {};
  const end = text.indexOf('\n---', 3);
  if (end < 0) return {};
  const lines = text.slice(3, end).split('\n');
  const out: Record<string, string> = {};

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let value = m[2].trim();
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        block.push(lines[++i].trim());
      }
      value = block.join(' ').trim();
    }
    out[key] = value.replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

/** 由 name 生成稳定且安全的 slug，重复时由调用方追加后缀 */
export function slugify(name: string): string {
  const base = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `skill-${Date.now().toString(36)}`;
}
