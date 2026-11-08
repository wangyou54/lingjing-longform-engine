import { inflateRawSync } from 'node:zlib';

/**
 * 从上传文件提取纯文本：TXT 直接解码（UTF-8 失败时尝试 GBK），
 * DOCX 用最小 ZIP 读取器解出 word/document.xml 再去标签。
 * 不引入第三方依赖，也不支持旧版二进制 .doc。
 */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

function findEocd(buf: Buffer) {
  const floor = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  return -1;
}

function readEntries(buf: Buffer): ZipEntry[] {
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error('不是有效的 .docx（缺少 ZIP 目录），请用 Word 另存为 .docx 后重试');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== CENTRAL) break;
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    entries.push({
      method: buf.readUInt16LE(offset + 10),
      compressedSize: buf.readUInt32LE(offset + 20),
      name: buf.toString('utf8', offset + 46, offset + 46 + nameLen),
      localOffset: buf.readUInt32LE(offset + 42),
    });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf: Buffer, entry: ZipEntry): Buffer {
  const at = entry.localOffset;
  if (at + 30 > buf.length || buf.readUInt32LE(at) !== LOCAL) throw new Error('DOCX 内部结构损坏，无法读取正文');
  const nameLen = buf.readUInt16LE(at + 26);
  const extraLen = buf.readUInt16LE(at + 28);
  const start = at + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(data);
  if (entry.method === 8) return inflateRawSync(data);
  throw new Error('DOCX 使用了不支持的压缩方式，请用 Word 另存后重试');
}

const XML_ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXml(text: string) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (raw, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : raw;
    }
    return XML_ENTITY[body] ?? raw;
  });
}

/** word/document.xml → 带换行的纯文本 */
export function docxXmlToText(xml: string) {
  return decodeXml(
    // Word XML 里标签之间的缩进换行只是排版空白，先压掉，避免每段前多出空行
    xml
      .replace(/>\s+</g, '><')
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<w:(?:br|cr)[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractDocxText(buf: Buffer) {
  const entry = readEntries(buf).find((e) => e.name === 'word/document.xml');
  if (!entry) throw new Error('这份 Word 文件里没有正文（word/document.xml），请另存为 .docx 后重试');
  return docxXmlToText(readEntry(buf, entry).toString('utf8'));
}

export function extractTxtText(buf: Buffer) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (!/\uFFFD/.test(text)) return text;
  // 中文 TXT 常见 GBK 编码：UTF-8 解码出现替换符时再试一次
  try {
    const alt = new TextDecoder('gbk', { fatal: true }).decode(buf);
    if (!/\uFFFD/.test(alt)) return alt;
  } catch {
    // 两种编码都失败时保留 UTF-8 结果，让用户自行转码
  }
  return text;
}

export function extractImportText(fileName: string, buf: Buffer) {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.docx')) return extractDocxText(buf);
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return extractTxtText(buf);
  throw new Error('仅支持 .txt / .docx 文件');
}
