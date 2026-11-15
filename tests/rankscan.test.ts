import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import { buildListUrl, isHostAllowed, parseCount, parseDetail, parseHtmlList, parseJsonList, ruleHostAllowed, validateRuleJson, compileRuleRegex } from '../lib/rankscan/engine';
import { bookKeyOf, compareWithBase, pickBase } from '../lib/rankscan/compare';
import { MOBILE_UA, isPrivateIp } from '../lib/rankscan/safe-fetch';
import type { DetailRule, ItemRule } from '../lib/rankscan/types';

// ---------- parseCount ----------

describe('rankscan engine · parseCount', () => {
  it('解析 万/亿/逗号 与纯数字', () => {
    assert.equal(parseCount('12.3万字'), 123000);
    assert.equal(parseCount('1.2亿'), 120000000);
    assert.equal(parseCount('8,900'), 8900);
    assert.equal(parseCount('89'), 89);
    assert.equal(parseCount(''), 0);
    assert.equal(parseCount(null), 0);
  });
});

// ---------- URL 模板 ----------

describe('rankscan engine · buildListUrl', () => {
  const list = {
    id: 'yuepiao',
    name: '月票榜',
    url: 'https://m.qidian.com/rank/yuepiao/catid{{cat}}/{{month}}',
    params: [
      { key: 'cat', label: '分类', options: [{ label: '全站', value: '-1' }, { label: '玄幻', value: '21' }] },
      { key: 'month', label: '月份', options: [{ label: '当月', value: '' }, { label: '十月', value: '202610/' }] },
    ],
  };

  it('填充声明过的参数，空值参数清空占位符', () => {
    assert.equal(buildListUrl(list, { cat: '21', month: '202610/' }), 'https://m.qidian.com/rank/yuepiao/catid21/202610/');
    assert.equal(buildListUrl(list, { cat: '-1' }), 'https://m.qidian.com/rank/yuepiao/catid-1/');
  });

  it('未声明的参数值不进 URL', () => {
    const url = buildListUrl(list, { cat: 'javascript:alert(1)', month: '' });
    assert.ok(!url.includes('javascript'), url);
  });

  it('JSON 榜的 page/offset 由 extra 填充', () => {
    const jsonList = {
      id: 'male-read',
      name: '男频阅读榜',
      url: 'https://fanqienovel.com/api/rank?offset={{offset}}&limit={{pageSize}}',
      params: [],
    };
    const url = buildListUrl(jsonList, {}, { page: '2', offset: '10', pageSize: '10' });
    assert.equal(url, 'https://fanqienovel.com/api/rank?offset=10&limit=10');
  });

  it('主机白名单：平台域及其子域放行，别的域拒绝', () => {
    assert.ok(isHostAllowed('https://api-www.qimao.com/api/rank', 'https://www.qimao.com/') === false);
    assert.ok(isHostAllowed('https://www.qimao.com/api', 'https://www.qimao.com/'));
    assert.ok(!isHostAllowed('https://evil.example.com/a', 'https://www.qimao.com/'));
  });

  it('规则级主机白名单：接口域与站点其它子域放行（七猫形态），外站拒绝', () => {
    const rule = {
      baseUrl: 'https://www.qimao.com/',
      lists: [{ url: 'https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}' }],
      detail: null,
    };
    assert.ok(ruleHostAllowed('https://api-www.qimao.com/api/rank/book-list?is_girl=0', rule));
    assert.ok(ruleHostAllowed('https://www.qimao.com/paihang', rule));
    // 同站点其它子域也放行（详情页常在同站别的子域上）
    assert.ok(ruleHostAllowed('https://static.qimao.com/cover/1.jpg', rule));
    assert.ok(!ruleHostAllowed('https://evil-qimao.com/a', rule));
    assert.ok(!ruleHostAllowed('https://qimao.com.evil.io/a', rule));
    // 模板残段（{{url}} 只有占位符）不参与推导也不崩
    assert.ok(ruleHostAllowed('https://api-www.qimao.com/x', { baseUrl: 'https://www.qimao.com/', lists: [], detail: { url: '{{url}}' } }));
  });
});

// ---------- HTML 解析 ----------

describe('rankscan engine · parseHtmlList', () => {
  const rule: ItemRule = {
    item: 'div.item',
    name: 'h2',
    link: 'a@href',
    author: 'p.sub##^\\s*([^·]+?)\\s*·',
    category: 'p.sub##·\\s*([^·]+?)\\s*·',
    words: 'p.sub##([\\d.]+\\s*万?字)',
    intro: 'p.desc',
    heat: 'span.hot##([\\d.,]+万?)',
    cover: 'img@data-src',
  };
  const html = `
    <html><body>
      <div class="item"><h2>斗破苍穹</h2><a href="/book/1">链接</a>
        <p class="sub">天蚕土豆 · 玄幻 · 530万字</p><p class="desc">这是简介一</p>
        <span class="hot">88.6万</span><img data-src="/cover/1.jpg"></div>
      <div class="item"><h2>凡人修仙传</h2><a href="https://example.com/book/2">链接</a>
        <p class="sub">忘语 · 仙侠 · 800万字</p><p class="desc">这是简介二</p>
        <span class="hot">72.1万</span></div>
      <div class="item"><h2></h2></div>
    </body></html>`;

  it('按规则抽出字段并补全相对地址', () => {
    const books = parseHtmlList(html, rule, 'https://example.com/');
    assert.equal(books.length, 2);
    assert.equal(books[0].title, '斗破苍穹');
    assert.equal(books[0].link, 'https://example.com/book/1');
    assert.equal(books[0].author, '天蚕土豆');
    assert.equal(books[0].category, '玄幻');
    assert.equal(books[0].words, 5300000);
    assert.equal(books[0].votes, 886000);
    assert.equal(books[0].cover, 'https://example.com/cover/1.jpg');
    assert.equal(books[1].title, '凡人修仙传');
    assert.equal(books[0].rank, 1);
    assert.equal(books[1].rank, 2);
  });

  it('书名取不到的条目跳过、空规则返回空', () => {
    assert.equal(parseHtmlList('<div>没有目标</div>', rule, 'https://example.com').length, 0);
    assert.equal(parseHtmlList(html, { item: 'div.item', name: '' }, 'https://example.com').length, 0);
  });
});

// ---------- JSON 解析 ----------

describe('rankscan engine · parseJsonList', () => {
  const rule: ItemRule = {
    item: 'data.book_list',
    name: 'bookName',
    link: 'https://fanqienovel.com/page/{{bookId}}',
    author: 'author',
    words: 'wordNumber',
    status: 'creationStatus',
    intro: 'abstract',
    heat: 'read_count',
    cover: 'thumbUri',
    statusMap: { '0': '完结', '1': '连载' },
  };
  const payload = {
    data: {
      book_list: [
        { bookId: '7143038691944959011', bookName: '十日终焉', author: '杀虫队队员', wordNumber: 2526984, creationStatus: '1', abstract: '简介甲', read_count: 3214000, thumbUri: 'https://p3.example.com/1.jpg' },
        { bookId: '712', bookName: '夜无疆', author: '辰东', wordNumber: '123万', creationStatus: '0', abstract: '简介乙', read_count: '88.6万' },
        { bookName: '' },
      ],
    },
  };

  it('点路径/模板/statusMap 全链路', () => {
    const books = parseJsonList(payload, rule);
    assert.equal(books.length, 2);
    assert.equal(books[0].title, '十日终焉');
    assert.equal(books[0].link, 'https://fanqienovel.com/page/7143038691944959011');
    assert.equal(books[0].words, 2526984);
    assert.equal(books[0].status, '连载');
    assert.equal(books[0].votes, 3214000);
    assert.equal(books[1].words, 1230000);
    assert.equal(books[1].votes, 886000);
    assert.equal(books[1].status, '完结');
  });

  it('盐言式拼接状态与正则清洗', () => {
    const rule2: ItemRule = {
      item: 'data',
      name: 'title',
      link: 'url##^(.*?)(?:[?&]transmission=.*)?$',
      status: '{{type}}{{finish_status}}',
      statusMap: { Section: '完结', Well: '连载' },
    };
    const payload2 = {
      data: [
        { title: '故事一', url: 'https://zhihu.com/s/1?transmission=abc', type: 'Well', finish_status: '' },
        { title: '故事二', url: 'https://zhihu.com/s/2', type: 'Section', finish_status: '' },
      ],
    };
    const books = parseJsonList(payload2, rule2);
    assert.equal(books[0].link, 'https://zhihu.com/s/1');
    assert.equal(books[0].status, '连载');
    assert.equal(books[1].status, '完结');
  });

  it('路径不存在返回空数组', () => {
    assert.equal(parseJsonList({ data: {} }, rule).length, 0);
  });
});

// ---------- 详情补全 ----------

describe('rankscan engine · parseDetail', () => {
  const rule: DetailRule = {
    author: '.author-name',
    category: '.cat',
    intro: '.abstract',
  };
  it('只合并取到的字段', () => {
    const patch = parseDetail(
      '<html><body><span class="author-name">梦入神机</span><div class="cat">东方玄幻</div><p class="abstract">圣者以脊梁撑起天地。</p></body></html>',
      rule,
      'https://example.com'
    );
    assert.equal(patch.author, '梦入神机');
    assert.equal(patch.category, '东方玄幻');
    assert.ok(patch.intro);
    assert.equal(patch.title, undefined);
  });
});

// ---------- 快照对比 ----------

describe('rankscan compare', () => {
  it('认书：有链接按链接，否则书名|作者', () => {
    assert.equal(bookKeyOf({ title: 'a', author: 'b', link: 'http://x/1' }), 'http://x/1');
    assert.equal(bookKeyOf({ title: 'a', author: 'b' }), 'a|b');
  });

  it('无基准：全 isNew=false、prevRank=null、不比', () => {
    const res = compareWithBase([{ title: 'A', author: 'x' }, { title: 'B', author: 'y' }], null);
    assert.equal(res.compared, false);
    assert.equal(res.items[0].prevRank, null);
    assert.equal(res.items[0].isNew, false);
    assert.equal(res.dropped.length, 0);
  });

  it('有基准：升降 / 新上榜 / 掉出榜', () => {
    const base = {
      takenAt: Date.now() - 7 * 3600 * 1000,
      books: [
        { rank: 1, title: '甲', author: 'a' },
        { rank: 2, title: '乙', author: 'b' },
        { rank: 3, title: '丙', author: 'c' },
        { rank: 4, title: '丁', author: 'd' },
      ],
    };
    const res = compareWithBase([{ title: '乙', author: 'b' }, { title: '甲', author: 'a' }, { title: '戊', author: 'e' }], base);
    assert.equal(res.compared, true);
    const byTitle = new Map(res.items.map((b) => [b.title, b]));
    // 乙 2→1 升 1；甲 1→2 降 1；戊是新上榜；丙丁掉出榜
    assert.equal(byTitle.get('乙')?.prevRank, 2);
    assert.equal(byTitle.get('乙')?.rank, 1);
    assert.equal(byTitle.get('甲')?.prevRank, 1);
    assert.equal(byTitle.get('甲')?.rank, 2);
    assert.equal(byTitle.get('戊')?.isNew, true);
    // 掉出榜只点名「上一轮 rank ≤ 当榜长度」的书（当榜截短时不足为凭）
    assert.deepEqual(res.dropped.map((d) => d.title).sort(), ['丙']);
  });

  it('pickBase 只认满一轮（6h）的快照', () => {
    const now = Date.now();
    const history = [
      { booksJson: JSON.stringify([{ rank: 1, title: '新', author: '' }]), createdAtMs: now - 3600 * 1000 },
      { booksJson: JSON.stringify([{ rank: 1, title: '旧', author: '' }]), createdAtMs: now - 7 * 3600 * 1000 },
    ];
    const base = pickBase(history, now);
    assert.equal(base?.books[0].title, '旧');
    assert.equal(pickBase([{ booksJson: '[]', createdAtMs: now - 9 * 3600 * 1000 }], now), null);
    assert.equal(pickBase([{ booksJson: 'not-json', createdAtMs: now - 9 * 3600 * 1000 }], now), null);
  });
});

// ---------- 规则校验与正则安全 ----------

describe('rankscan engine · validateRuleJson / compileRuleRegex', () => {
  it('合法规则通过且字段被钳制', () => {
    const res = validateRuleJson({
      item: { item: 'div.i', name: 'h2' },
      lists: [{ id: 'hot', name: '热榜', url: 'https://x.com/r', pages: 99 }],
    });
    assert.equal(res.issues.length, 0);
    assert.equal(res.lists[0].pages, 5);
  });

  it('缺 id / 非法 URL 报问题', () => {
    const res = validateRuleJson({ lists: [{ name: '没id', url: 'ftp://x' }] });
    assert.ok(res.issues.length >= 2);
  });

  it('危险正则被拒绝', () => {
    assert.equal(compileRuleRegex('(a+)+$'), null);
    assert.equal(compileRuleRegex('x'.repeat(300)), null);
    assert.ok(compileRuleRegex('^\\s*([^·]+?)\\s*·'));
  });
});

// ---------- safe-fetch 纯函数 ----------

describe('rankscan safe-fetch 纯函数', () => {
  it('双 UA 齐备', () => {
    assert.ok(MOBILE_UA.includes('Android 13'));
  });

  it('内网/保留地址判定（SSRF 防护）', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '100.100.1.1']) {
      assert.ok(isPrivateIp(ip), `${ip} 应判为内网/保留`);
    }
    for (const ip of ['8.8.8.8', '1.2.3.4', '2606:4700::1111', '172.32.0.1', '172.15.0.1', '192.169.0.1']) {
      assert.ok(!isPrivateIp(ip), `${ip} 应判为公网`);
    }
  });
});
