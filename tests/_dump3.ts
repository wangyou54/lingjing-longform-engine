import { RANK_RULE_SEEDS } from '../lib/rankscan/rules-seed';
for (const key of ['faloo', 'qqread', 'jjwxc']) {
  const s = RANK_RULE_SEEDS.find((x) => x.sourceKey === key)!;
  console.log(`\n===== ${key} baseUrl=${s.baseUrl} ua=${s.ua} charset=${s.charset}`);
  console.log('item:', JSON.stringify(s.item));
  for (const l of s.lists as Record<string, unknown>[]) {
    console.log(`  [${l.id}] ${l.name} format=${l.format ?? 'html'} pages=${l.pages ?? 0} pageSize=${l.pageSize ?? '-'}`);
    console.log(`    url: ${l.url}`);
    for (const p of (l.params as { key: string; label: string; options: { label: string; value: string }[] }[]) || []) {
      console.log(`    参数 ${p.key}(${p.label}):`, p.options.slice(0, 6).map((o) => `${o.label}=${o.value}`).join(' / '));
    }
  }
}
