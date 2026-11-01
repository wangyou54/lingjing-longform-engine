import { getDb } from '@/lib/db';
import { PageHeader, Card } from '@/components/ui/primitives';
import { TemplateManager } from '@/components/admin/TemplateManager';

export default async function AdminTemplatesPage() {
  const db = getDb();
  const templates = db.prepare(`SELECT * FROM prompt_templates ORDER BY key, version DESC`).all() as any[];
  return (
    <div>
      <PageHeader
        eyebrow="Prompt engine"
        title="提示词模板"
        desc="七类生成模块的提示词结构可维护、可版本化。变量位在运行时注入，改模板不影响已生成内容。"
        actions={<span className="chip">{new Set(templates.map((t) => t.key)).size} 类模板 · {templates.length} 个版本</span>}
      />
      <Card className="!p-4">
        <TemplateManager templates={templates} />
      </Card>
      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        模板引擎是上下文透明的第一道关口：作者在生成前能看到完整拼装结果，才谈得上“知道 AI 拿到了什么”。
      </p>
    </div>
  );
}
