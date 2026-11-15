import test from 'node:test';
import assert from 'node:assert/strict';
import { __cssEngine, parseSubscriptionUrls } from '../lib/book-sources';

const { selectList, applyRule } = __cssEngine;

const SEARCH_HTML = `
<div class="book-item">
  <a href="/book/1">书名甲</a>
  <span class="author">作者甲</span>
  <p class="intro">这是甲的简介</p>
</div>
<div class="book-item">
  <a href="/book/2">书名乙</a>
  <span class="author">作者乙</span>
  <p class="intro">这是乙的简介</p>
</div>`;

test('订阅解析：提取链接、去重、忽略普通文本', () => {
  const urls = parseSubscriptionUrls(`
https://a.com/s1.json
https://a.com/s2.json
https://a.com/s1.json
不是链接
  `);
  assert.deepEqual(urls, ['https://a.com/s1.json', 'https://a.com/s2.json']);
});

test('搜索规则：class 选块 + tag.a 取文本与 href', () => {
  const blocks = selectList(SEARCH_HTML, 'class.book-item');
  assert.equal(blocks.length, 2);
  assert.equal(applyRule(blocks[0], 'tag.a@text'), '书名甲');
  assert.equal(applyRule(blocks[0], 'tag.a@href'), '/book/1');
  assert.equal(applyRule(blocks[0], 'class.author@text'), '作者甲');
  assert.equal(applyRule(blocks[1], 'class.intro@text'), '这是乙的简介');
});

test('目录规则：容器 @ 子标签，逐章取标题与链接', () => {
  const html = `<ul class="chapter-list">
    <li><a href="/c/1">第一章 开端</a></li>
    <li><a href="/c/2">第二章 试探</a></li>
  </ul>`;
  const blocks = selectList(html, 'class.chapter-list@tag.li');
  assert.equal(blocks.length, 2);
  assert.equal(applyRule(blocks[0], 'tag.a@text'), '第一章 开端');
  assert.equal(applyRule(blocks[1], 'tag.a@href'), '/c/2');
});

test('正文规则：@html 保留段落，@text 去标签，## 正则替换', () => {
  const html = `<div id="content"><p>第一段</p><p>第二段</p></div>`;
  assert.match(applyRule(html, 'id.content@html'), /<p>第一段<\/p>/);
  assert.equal(applyRule(html, 'id.content@text'), '第一段 第二段');
  assert.equal(applyRule('<span class="x">123 万字</span>', 'class.x@text##\\s*万字'), '123');
});

test('30 章采样：保留开头、中段与结尾，长度受控', () => {
  const text = `开头${'甲'.repeat(1200)}中段${'乙'.repeat(1200)}结尾${'丙'.repeat(400)}`;
  const sample = __cssEngine.sampleChapter(text, 600);
  assert.ok(sample.length <= 620, `采样后应在 620 字内，实际 ${sample.length}`);
  assert.ok(sample.startsWith('开头'));
  assert.ok(sample.endsWith('丙'));
  assert.equal((sample.match(/……/g) || []).length, 2);
});

test('规则不匹配时返回空，不抛异常', () => {
  assert.equal(applyRule(SEARCH_HTML, 'class.not-exists@text'), '');
  assert.deepEqual(selectList(SEARCH_HTML, 'class.not-exists'), []);
  assert.deepEqual(selectList('', 'class.x'), []);
});
