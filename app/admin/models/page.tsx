import { getDb } from '@/lib/db';
import { PageHeader, Card } from '@/components/ui/primitives';
import { ModelManager } from '@/components/admin/ModelManager';

export default async function AdminModelsPage() {
  const db = getDb();
  const models = db.prepare(`SELECT * FROM models ORDER BY is_default DESC, id`).all() as any[];
  const keys = models.filter((m) => m.api_key).length;
  return (
    <div>
      <PageHeader
        eyebrow="Gateway"
        title="模型与网关"
        desc="所有 AI 功能共用同一模型池：可自由选择模型、统一计费、Key 池化与熔断。业务层不直连任何厂商。"
        actions={<span className="chip">已配置 Key {keys} / {models.length}</span>}
      />
      <Card className="!p-4">
        <ModelManager models={models} />
      </Card>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          ['适配器模式', '每接一家厂商写一个适配器，业务层只说“写一章”，不关心底下是谁。'],
          ['Key 池与熔断', '同厂商多把 Key 按权重轮询；触发限流自动切换，连续报错临时切备用模型。'],
          ['成本保护', '记忆片段缓存、上下文压缩、失败退还。缓存命中只算增量成本。'],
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
