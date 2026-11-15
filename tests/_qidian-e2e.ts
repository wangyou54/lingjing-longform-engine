import { crawlRankList } from '../lib/rankscan/crawl';
import { getRankRule } from '../lib/rankscan/store';

async function main() {
  const rule = getRankRule('qidian')!;
  console.log('起点规则 v' + rule.version, rule.lists[0].url);
  const t0 = Date.now();
  const outcome = await crawlRankList(rule, rule.lists[0], {
    limit: 10,
    onProgress: (t) => console.log('[progress]', t),
  });
  console.log(`耗时 ${(Date.now() - t0) / 1000}s, 取到 ${outcome.books.length} 本`);
  for (const b of outcome.books) console.log(` ${b.rank}. ${b.title} | ${b.author} | ${b.category}`);
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
