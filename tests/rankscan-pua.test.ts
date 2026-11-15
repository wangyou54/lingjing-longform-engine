import test from 'node:test';
import assert from 'node:assert/strict';

import { collectPuaCodepoints, decodeTextWithMap, extractFontUrls, rasterizePath } from '../lib/rankscan/pua';
import { parseHtmlList } from '../lib/rankscan/engine';
import { RANK_RULE_SEEDS } from '../lib/rankscan/rules-seed';

test('extractFontUrls：只取 @font-face 块里的字体地址，解 \u002F 转义', () => {
  const html = `
    <style>
      @font-face{font-family:AbC123;font-display:block;src:url(https://lf6-awef.bytetos.com/obj/awesome-font/c/dc027189e0ba4cd.woff2)format("woff2");font-weight:400;}
      @font-face{font-family:AbC123;src:url(https:\\u002F\\u002Flf3-awef.bytetos.com\\u002Fobj\\u002Fawesome-font\\u002Fc\\u002Fdc027189e0ba4cd-500.woff2)format("woff2");font-weight:500;}
    </style>
    <img src="https://example.com/photo.woff2">`;
  const urls = extractFontUrls(html);
  assert.equal(urls.length, 2);
  assert.ok(urls[0].includes('dc027189e0ba4cd.woff2'));
  assert.ok(urls[1].includes('-500.woff2'));
  // 页面里非 @font-face 的 woff2 不收
  assert.ok(!urls.some((u) => u.includes('photo')));
});

test('PUA 码位收集与文本解码', () => {
  const books = [
    { title: '游，局拜', author: '六脑瓜', intro: '枚古钟，赋予陈川。' } as never,
  ];
  // 上面字符串里嵌真实 PUA
  const cps = collectPuaCodepoints([
    { title: 'a\uE3E8b', author: '\uE000\uE001', intro: '', category: '', sub: '', tags: '', status: '' } as never,
  ]);
  assert.ok(cps.includes(0xe3e8));
  assert.ok(cps.includes(0xe000));
  assert.equal(cps.length, 3);

  const map = new Map<number, string>([
    [0xe000, '游'],
    [0xe3e8, '走'],
  ]);
  assert.equal(decodeTextWithMap('a\uE3E8b\uE000', map), 'a走b游');
  assert.equal(decodeTextWithMap('正常文字', map), '正常文字');
  assert.equal(decodeTextWithMap('\uF8FF未映射', map), '\uF8FF未映射');
  void books;
});

test('rasterizePath：方块路径填充合理、空路径返回 null', () => {
  // 10×10 的方框（font units，y 向上）
  const square = [
    { command: 'moveTo', args: [0, 0] },
    { command: 'lineTo', args: [100, 0] },
    { command: 'lineTo', args: [100, 100] },
    { command: 'lineTo', args: [0, 100] },
    { command: 'closePath', args: [] },
  ];
  const bmp = rasterizePath(square as never);
  assert.ok(bmp);
  let filled = 0;
  for (const v of bmp!) filled += v;
  assert.ok(filled > 48 * 48 * 0.5, `填充率 ${filled / (48 * 48)}`);
  // 长宽悬殊时按短边缩放并居中，不出界
  const bar = [
    { command: 'moveTo', args: [0, 0] },
    { command: 'lineTo', args: [1000, 0] },
    { command: 'lineTo', args: [1000, 20] },
    { command: 'lineTo', args: [0, 20] },
    { command: 'closePath', args: [] },
  ];
  const bmp2 = rasterizePath(bar as never);
  assert.ok(bmp2);
  assert.equal(rasterizePath([] as never), null);
  assert.equal(rasterizePath([{ command: 'moveTo', args: [5, 5] }] as never), null);
});

test('起点 v3 规则：按 novel-scope 实测结构解析 fixture', () => {
  const qidian = RANK_RULE_SEEDS.find((s) => s.sourceKey === 'qidian')!;
  const html = `
    <html><body><div id="book-img-text"><ul>
      <li data-rid="1">
        <div class="book-img-box"><img src="//qidian.gtimg.com/qd/images/1.jpg"></div>
        <div class="book-mid-info"><h2><a href="//book.qidian.com/info/1038854551/">诡秘之主</a></h2>
          <p class="author"><a class="name" href="//my.qidian.com/author/123/">爱潜水的乌贼</a><a href="/lishi/">历史</a><span>连载</span></p>
        </div>
      </li>
      <li data-rid="2">
        <div class="book-img-box"><img src="//qidian.gtimg.com/qd/images/2.jpg"></div>
        <div class="book-mid-info"><h2><a href="//book.qidian.com/info/1030000002/">硬核狂枭</a></h2>
          <p class="author"><a class="name" href="//my.qidian.com/author/456/">黑白丁</a><a href="/xuanhuan/">玄幻</a><span>连载</span></p>
        </div>
      </li>
    </ul></div></body></html>`;
  const books = parseHtmlList(html, qidian.item as never, qidian.baseUrl);
  assert.equal(books.length, 2);
  assert.equal(books[0].title, '诡秘之主');
  assert.equal(books[0].author, '爱潜水的乌贼');
  assert.equal(books[0].category, '历史');
  assert.equal(books[0].link, 'https://book.qidian.com/info/1038854551/');
  assert.equal(books[0].cover, 'https://qidian.gtimg.com/qd/images/1.jpg');
  assert.equal(books[1].rank, 2);
});
