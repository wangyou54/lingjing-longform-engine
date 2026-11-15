import { getDb } from '@/lib/db';
import { Card, PageHeader } from '@/components/ui/primitives';
import { RankRuleManager } from '@/components/admin/RankRuleManager';
import { ensureRankscanSchema } from '@/lib/rankscan/store';

export const dynamic = 'force-dynamic';

export default async function AdminRankRulesPage() {
  ensureRankscanSchema();
  const db = getDb();
  const rules = db
    .prepare(
      `SELECT id, source_key, name, site, base_url, ua, charset, lists, version, enabled, updated_at
         FROM rank_rules ORDER BY id`
    )
    .all() as {
    id: number;
    source_key: string;
    name: string;
    site: string;
    base_url: string;
    ua: string;
    charset: string;
    lists: string;
    version: number;
    enabled: number;
    updated_at: string;
  }[];

  const summary = rules.map((r) => {
    let count = 0;
    try {
      const parsed = JSON.parse(r.lists);
      count = Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      count = 0;
    }
    return { ...r, list_count: count };
  });

  return (
    <div>
      <PageHeader
        eyebrow="Rank radar"
        title="榜单规则"
        desc="「热榜风向」的抓取规则：平台、榜单地址模板与解析 DSL。规则是纯 JSON，不含可执行代码；改错会有校验兜底。"
        actions={<span className="chip">{summary.filter((r) => r.enabled).length}/{summary.length} 平台启用</span>}
      />
      <Card className="!p-4">
        <RankRuleManager rules={summary} />
      </Card>
      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        合规边界：规则只指向公开榜单页与公开接口；抓取侧统一过内网地址校验、限速与重试上限，站点出验证页时停止而不是绕过。
      </p>
    </div>
  );
}
