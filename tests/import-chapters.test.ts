import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CHAPTER_PATTERN, parseChapters, validatePattern } from '../lib/import/chapter-split';
import { docxXmlToText, extractDocxText, extractImportText, extractTxtText } from '../lib/import/extract';
import { zip } from '../lib/export/zip';

const SAMPLE = [
  '版权声明：本书仅供学习交流。',
  '',
  '第 1 章 雪夜来客',
  '',
  '他握紧拳头，望着门外的大雪。',
  '',
  '第2回 旧信',
  '',
  '信纸发黄，落款是三年前。',
  '',
  '第三节 出发',
  '',
  '马车停在桥边。',
  '',
  'Chapter 4 归途',
  '',
  '雪停了。',
].join('\n');

test('默认规则识别第X章 / 第X回 / 第X节 / Chapter N', () => {
  const result = parseChapters(SAMPLE);
  assert.equal(result.pattern, DEFAULT_CHAPTER_PATTERN);
  assert.deepEqual(
    result.chapters.map((c) => c.title),
    ['第 1 章 雪夜来客', '第2回 旧信', '第三节 出发', 'Chapter 4 归途']
  );
  assert.equal(result.chapters[0].content, '他握紧拳头，望着门外的大雪。');
  // 第一个标题前的前言被单独计数，而不是塞进第一章
  assert.equal(result.ignoredChars, '版权声明：本书仅供学习交流。'.length);
});

test('字数为正文去空白后的字符数，空章标 0', () => {
  const result = parseChapters('第1章 空章\n\n第2章 有内容\n\n四个字');
  assert.equal(result.chapters[0].words, 0);
  assert.equal(result.chapters[1].words, 3);
});

test('自定义切分规则可直接使用，非法正则给出可读错误', () => {
  const custom = '^### (.+)$';
  const result = parseChapters('前置说明\n### 第一幕\n\n内容一\n### 第二幕\n\n内容二', custom);
  assert.deepEqual(result.chapters.map((c) => c.title), ['### 第一幕', '### 第二幕']);
  assert.match(validatePattern('(\\d+') || '', /不是合法的正则表达式/);
  assert.equal(validatePattern(custom), null);
});

test('识别不到标题时明确报错，而不是整篇当一章', () => {
  assert.throws(() => parseChapters('这里没有任何章节标题，只有一大段正文。'), /没有识别到章节标题/);
});

test('Windows 换行与 BOM 不影响切分', () => {
  const text = '\uFEFF第1章 开始\r\n\r\n正文一\r\n\r\n第2章 继续\r\n\r\n正文二';
  const result = parseChapters(text);
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].content, '正文一');
});

test('DOCX：解出 word/document.xml 的段落、换行与实体', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>第1章 雪夜</w:t></w:r></w:p>
<w:p><w:r><w:t>他握紧&amp;拳头，望着门外。</w:t></w:r></w:p>
<w:p><w:r><w:t>第二段</w:t></w:r><w:r><w:tab/><w:t>缩进</w:t></w:r></w:p>
</w:body></w:document>`;
  assert.equal(docxXmlToText(xml), '第1章 雪夜\n他握紧&拳头，望着门外。\n第二段\t缩进');
});

test('DOCX：从最小 ZIP 包读取正文，并支持批量建章切分', () => {
  const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>第1章 雪夜</w:t></w:r></w:p>
<w:p><w:r><w:t>他握紧拳头。</w:t></w:r></w:p>
<w:p><w:r><w:t>第2章 旧信</w:t></w:r></w:p>
<w:p><w:r><w:t>信纸发黄。</w:t></w:r></w:p>
</w:body></w:document>`;
  const buf = zip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    { name: 'word/document.xml', data: Buffer.from(xml, 'utf8') },
  ]);
  const text = extractDocxText(buf);
  assert.match(text, /第1章 雪夜/);
  const parsed = parseChapters(extractImportText('旧稿.docx', buf));
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[1].title, '第2章 旧信');
});

test('TXT：UTF-8 正常解码；非 .txt/.docx 明确拒绝', () => {
  const text = '第1章 开始\n\n正文';
  assert.equal(extractTxtText(Buffer.from(text, 'utf8')), text);
  assert.throws(() => extractImportText('稿子.doc', Buffer.from(text)), /仅支持 .txt \/ .docx/);
});
