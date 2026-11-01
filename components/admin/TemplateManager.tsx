'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, FileCode2, History, RotateCcw, ChevronDown } from 'lucide-react';
import { adminSaveTemplate, adminActivateTemplate } from '@/lib/actions/admin';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, timeAgo } from '@/lib/utils';

export function TemplateManager({ templates }: { templates: any[] }) {
  const [editing, setEditing] = useState<any | null>(null);
  const [content, setContent] = useState('');
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const keys = [...new Set(templates.map((t) => t.key))];
  const activeByKey = keys.map((k) => templates.find((t) => t.key === k && t.active === 1) || templates.find((t) => t.key === k));
  const history = historyKey ? templates.filter((t) => t.key === historyKey) : [];

  const open = (t: any) => {
    setEditing(t);
    setContent(t.content);
  };

  const save = () =>
    start(async () => {
      const res = await adminSaveTemplate(editing.key, editing.name, content);
      if (res.ok) {
        toast(`已保存为新版本 v${res.version}`, 'success');
        setEditing(null);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const activate = (t: any) =>
    start(async () => {
      const res = await adminActivateTemplate(t.id, t.key);
      if (res.ok) {
        toast(`已启用 v${t.version}`, 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  return (
    <div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {activeByKey.map((t) => {
          const versions = templates.filter((x) => x.key === t.key);
          return (
            <div key={t.key} className="card !p-4">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600"><FileCode2 size={13} /></span>
                  <div>
                    <p className="text-[11.5px] font-medium text-ink-800">{t.name}</p>
                    <p className="font-mono text-[8.5px] text-ink-400">{t.key}</p>
                  </div>
                </div>
                <Badge tone="green" className="!px-1.5 !py-0 !text-[8px]">v{t.version} 启用</Badge>
              </div>
              <p className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-lg bg-ink-900/[0.03] p-2 text-[9px] leading-relaxed text-ink-500">
                {t.content}
              </p>
              <div className="mt-2 flex items-center justify-between">
                <button onClick={() => setHistoryKey(historyKey === t.key ? null : t.key)} className="flex items-center gap-1 text-[9px] text-ink-400 hover:text-ink-800">
                  <History size={10} /> {versions.length} 个版本 <ChevronDown size={9} className={cn('transition', historyKey === t.key && 'rotate-180')} />
                </button>
                <button onClick={() => open(t)} className="btn-secondary !px-2.5 !py-1 !text-[9.5px]">编辑并发布新版本</button>
              </div>
              {historyKey === t.key && (
                <div className="mt-2 space-y-1">
                  {versions.map((v) => (
                    <div key={v.id} className="flex items-center justify-between rounded-lg bg-white/55 px-2 py-1.5 text-[9px] hairline">
                      <span className="text-ink-500">v{v.version} · {timeAgo(v.updated_at)}</span>
                      {v.active === 1 ? <span className="text-jade-600">当前</span> : <button onClick={() => activate(v)} disabled={pending} className="text-ink-400 hover:text-ink-800"><RotateCcw size={9} className="mr-0.5 inline" />启用</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`编辑模板 · ${editing?.name || ''}`}
        desc="保存即产生新版本，旧版本保留。变量位用 {{characters}} 这样的双花括号注入。"
        width="max-w-3xl"
        footer={<><button className="btn-secondary" onClick={() => setEditing(null)}>取消</button><button className="btn-primary" onClick={save} disabled={pending}>{pending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 保存并启用</button></>}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {Array.from(new Set<string>((editing?.content || '').match(/\{\{\w+\}\}/g) || [])).map((v) => (
              <span key={v} className="rounded bg-ink-900/[0.05] px-1.5 py-0.5 font-mono text-[8.5px] text-ink-500">{v}</span>
            ))}
          </div>
          <textarea className="field-area min-h-[360px] font-mono !text-[11px]" value={content} onChange={(e) => setContent(e.target.value)} />
          <p className="text-[9px] leading-relaxed text-ink-400">模板改动只影响之后生成的调用，不回溯已有内容。切换版本随时可回滚。</p>
        </div>
      </Modal>
    </div>
  );
}
