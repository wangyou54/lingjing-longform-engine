import { getDb } from '@/lib/db';
import { PageHeader, Card } from '@/components/ui/primitives';
import { ModelManager } from '@/components/admin/ModelManager';
import { getSyncStates } from '@/lib/model-sync';
import { listProviderProfiles } from '@/lib/model-cleanup';
import { ProviderManager } from '@/components/admin/ProviderManager';

export default async function AdminModelsPage() {
  const db = getDb();
  // 不把 api_key 原文送到浏览器：只返回是否已配置
  const models = db
    .prepare(
      `SELECT id, tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default,
              whitelist_only, api_base, notes, kind, price_in, price_out, price_unit, group_name, vendor,
              image_tokens, image_tiers, pricing_note, source, status, discovered_at, retired_at, capabilities,
              supports_temperature, token_field,
              probe_status, probe_at, probe_latency_ms, probe_error_code, probe_error,
              CASE WHEN api_key IS NOT NULL AND api_key <> '' THEN 1 ELSE 0 END AS has_key
       FROM models WHERE kind IN ('text', 'image', 'unsupported', 'legacy')
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, is_default DESC, id`
    )
    .all() as any[];
  const keys = models.filter((m) => m.has_key).length;
  const active = models.filter((m) => m.status === 'active' && m.enabled === 1).length;
  const pending = models.filter((m) => m.status === 'pending').length;
  const providers = listProviderProfiles(db);
  const syncStates = getSyncStates(db);
  return (
    <div>
      <PageHeader
        eyebrow="Gateway"
        title="模型与网关"
        desc="模型清单不再写死在代码里：从上游同步或手动接入，确认类型与价格后才对用户开放。"
        actions={
          <span className="chip">
            供应商 {providers.length} · 已启用 {active} · 待配置 {pending} · 已配置 Key {keys}
          </span>
        }
      />
      <Card className="!p-4">
        <ProviderManager providers={providers} syncStates={syncStates} />
        <ModelManager models={models} />
      </Card>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          ['清单来自上游', '供应商已配置 Key 后，可一键拉取 /models 并确认新增与下线，代码里没有任何模型名。'],
          ['待配置不展示', '同步进来的模型默认待配置；未填写类型与价格时不会出现在用户端，也不会参与计费。'],
          ['历史可对账', '已下线只改状态、不删记录；usage_logs 与 transactions 继续按原模型对得上。'],
        ].map(([title, desc]) => (
          <div key={title} className="card-flat bg-white/55 p-3.5">
            <p className="text-[11px] font-medium text-ink-800">{title}</p>
            <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">{desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
