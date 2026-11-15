'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Pencil, Plus, RotateCcw, ToggleLeft, ToggleRight, Trash2, FlaskConical } from 'lucide-react';

import { ConfirmButton, ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Badge, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import {
  deleteRankRuleAction,
  resetRankRulesAction,
  saveRankRuleAction,
  testRankRuleAction,
  toggleRankRuleAction,
} from '@/lib/actions/rank-rules';

interface RuleSummary {
  id: number;
  source_key: string;
  name: string;
  site: string;
  base_url: string;
  ua: string;
  charset: string;
  list_count: number;
  version: number;
  enabled: number;
  updated_at: string;
}

interface RuleFormState {
  sourceKey: string;
  name: string;
  site: string;
  baseUrl: string;
  ua: 'desktop' | 'mobile';
  charset: string;
  logo: string;
  itemJson: string;
  detailJson: string;
  listsJson: string;
}

const EMPTY_FORM: RuleFormState = {
  sourceKey: '',
  name: '',
  site: '',
  baseUrl: 'https://',
  ua: 'desktop',
  charset: 'utf-8',
  logo: '',
  itemJson: '{\n  "item": "",\n  "name": "",\n  "link": "a@href"\n}',
  detailJson: '',
  listsJson: '[\n  {\n    "id": "hot",\n    "name": "热榜",\n    "url": "https://example.com/rank",\n    "heatLabel": "热度",\n    "note": "",\n    "pages": 0,\n    "params": [],\n    "format": "html"\n  }\n]',
};

export function RankRuleManager({ rules }: { rules: RuleSummary[] }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<RuleFormState | null>(null);
  const [query, setQuery] = useState('');
  const [testing, setTesting] = useState<string>('');
  const [testResult, setTestResult] = useState<{ list: string; books: { rank: number; title: string; author: string; category: string; votes: number; intro: string }[] } | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const { toast } = useToast();
  const router = useRouter();

  const filtered = rules.filter(
    (r) => !query.trim() || r.name.includes(query) || r.source_key.includes(query) || r.site.includes(query)
  );

  const openEdit = (rule: RuleSummary) => {
    // 从库里取完整 JSON 段（列表接口只带了摘要）
    start(async () => {
      const res = await fetch(`/api/admin/rank-rules?key=${encodeURIComponent(rule.source_key)}`, { cache: 'no-store' });
      if (!res.ok) {
        toast('读不到这条规则的完整内容', 'error');
        return;
      }
      const data = await res.json();
      setEditing({
        sourceKey: rule.source_key,
        name: rule.name,
        site: rule.site,
        baseUrl: rule.base_url,
        ua: rule.ua === 'mobile' ? 'mobile' : 'desktop',
        charset: rule.charset,
        logo: data.logo || '',
        itemJson: data.itemJson,
        detailJson: data.detailJson,
        listsJson: data.listsJson,
      });
    });
  };

  const save = () =>
    start(async () => {
      if (!editing) return;
      const res = await saveRankRuleAction(editing);
      if (res.ok) {
        toast('规则已保存', 'success');
        setEditing(null);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const toggle = (sourceKey: string) =>
    start(async () => {
      const res = await toggleRankRuleAction(sourceKey);
      if (res.ok) router.refresh();
      else toast(res.error || '操作失败', 'error');
    });

  const reset = () =>
    start(async () => {
      const res = await resetRankRulesAction();
      if (res.ok) {
        toast('已恢复内置规则', 'success');
        router.refresh();
      } else toast(res.error || '重置失败', 'error');
    });

  const testFirstList = async (rule: RuleSummary) => {
    setTesting(rule.source_key);
    setTestResult(null);
    try {
      // 试抓该平台第一个榜（列表接口带不了 lists 详情，用后端兜底取第一个）
      const res = await testRankRuleAction(rule.source_key, '');
      if (res.ok) {
        setTestResult({ list: res.list, books: res.books });
      } else {
        toast(res.error || '试抓失败', 'error');
      }
    } finally {
      setTesting('');
    }
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="field !w-56 !py-1.5 !text-[12px]" placeholder="搜平台 / 标识" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button
          className="btn-secondary !px-2.5 !py-1 !text-[11.5px]"
          onClick={() => setEditing({ ...EMPTY_FORM })}
          disabled={pending}
        >
          <Plus className="h-3.5 w-3.5" /> 新增平台
        </button>
        <ConfirmDialog
          open={resetOpen}
          onClose={() => setResetOpen(false)}
          onConfirm={reset}
          title="恢复内置规则？"
          desc="15 家内置平台将被种子规则覆盖（启停状态置回启用）；你新增的第三方平台不受影响。"
          confirmText="全部恢复"
        />
        <button className="btn-ghost !px-2.5 !py-1 !text-[11.5px] text-ink-500" onClick={() => setResetOpen(true)} disabled={pending}>
          <RotateCcw className="h-3.5 w-3.5" /> 重置为内置规则
        </button>
      </div>

      {testResult && (
        <div className="mb-3 rounded-xl border border-jade-600/20 bg-jade-50/60 px-3 py-2 text-[12px]">
          <div className="font-medium text-jade-800">试抓成功：{testResult.list}（前 {testResult.books.length} 本）</div>
          <ol className="mt-1 space-y-0.5 text-ink-600">
            {testResult.books.map((b) => (
              <li key={b.rank}>
                {b.rank}. 《{b.title}》{b.author ? ` · ${b.author}` : ''}
                {b.category ? ` · ${b.category}` : ''}
                {b.votes ? ` · ${b.votes}` : ''}
              </li>
            ))}
          </ol>
          <button className="mt-1 text-[11px] text-ink-400 underline" onClick={() => setTestResult(null)}>
            关闭
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState title="没有匹配的规则" desc={rules.length ? '换个搜索词' : '还没有任何榜单规则，点「重置为内置规则」种入 15 家。'} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-ink-900/[0.07]">
          <table className="w-full min-w-[680px] text-left text-[11px]">
            <thead className="bg-ink-900/[0.03] text-[9px] uppercase tracking-wide text-ink-400">
              <tr>
                <th className="px-3 py-2 font-medium">平台</th>
                <th className="px-3 py-2 font-medium">标识</th>
                <th className="px-3 py-2 font-medium">站点</th>
                <th className="px-3 py-2 font-medium">UA</th>
                <th className="px-3 py-2 font-medium">编码</th>
                <th className="px-3 py-2 font-medium">榜单</th>
                <th className="px-3 py-2 font-medium">版本</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id} className="border-t border-ink-900/[0.05]">
                  <td className="px-3 py-2 font-medium text-ink-900">{r.name}</td>
                  <td className="px-3 py-2 font-mono text-ink-400">{r.source_key}</td>
                  <td className="max-w-[140px] truncate px-3 py-2 text-ink-500">{r.site || '—'}</td>
                  <td className="px-3 py-2 text-ink-500">{r.ua}</td>
                  <td className="px-3 py-2 text-ink-500">{r.charset}</td>
                  <td className="px-3 py-2 font-mono text-ink-600">{r.list_count}</td>
                  <td className="px-3 py-2 font-mono text-ink-400">v{r.version}</td>
                  <td className="px-3 py-2">
                    {r.enabled ? <Badge tone="green">启用</Badge> : <Badge>停用</Badge>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        className="rounded p-1 text-ink-400 hover:bg-ink-900/[0.05] hover:text-ink-700"
                        title={r.enabled ? '停用' : '启用'}
                        onClick={() => toggle(r.source_key)}
                        disabled={pending}
                      >
                        {r.enabled ? <ToggleRight className="h-4 w-4 text-jade-600" /> : <ToggleLeft className="h-4 w-4" />}
                      </button>
                      <button
                        className="rounded p-1 text-ink-400 hover:bg-ink-900/[0.05] hover:text-ink-700"
                        title="试抓第一个榜"
                        onClick={() => testFirstList(r)}
                        disabled={pending || testing === r.source_key}
                      >
                        {testing === r.source_key ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
                      </button>
                      <button
                        className="rounded p-1 text-ink-400 hover:bg-ink-900/[0.05] hover:text-ink-700"
                        title="编辑"
                        onClick={() => openEdit(r)}
                        disabled={pending}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <ConfirmButton
                        className="rounded p-1 text-ink-300 hover:bg-seal-50 hover:text-seal-600"
                        title={`删除 ${r.name}？`}
                        desc="删除后热榜风向不再显示该平台；可随时「重置为内置规则」恢复内置平台。"
                        onConfirm={async () => {
                          const res = await deleteRankRuleAction(r.source_key);
                          if (res.ok) {
                            toast('已删除', 'success');
                            router.refresh();
                          } else toast(res.error || '删除失败', 'error');
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </ConfirmButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.sourceKey && rules.some((r) => r.source_key === editing.sourceKey) ? `编辑规则 · ${editing?.name}` : '新增平台规则'}
        desc="字段 DSL：HTML 用「选择器 / 选择器##正则 / 选择器@属性」，JSON 用点路径与 {{模板}}。保存前会做结构与域名校验。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setEditing(null)}>
              取消
            </button>
            <button className="btn-primary" onClick={save} disabled={pending}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} 保存
            </button>
          </>
        }
      >
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="label block text-[11.5px] text-ink-500">
                平台标识（唯一，不可改）
                <input
                  className="field mt-1 font-mono !text-[12px]"
                  value={editing.sourceKey}
                  disabled={rules.some((r) => r.source_key === editing.sourceKey)}
                  onChange={(e) => setEditing({ ...editing, sourceKey: e.target.value })}
                  placeholder="qidian"
                />
              </label>
              <label className="label block text-[11.5px] text-ink-500">
                名称
                <input className="field mt-1 !text-[12px]" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="起点" />
              </label>
              <label className="label block text-[11.5px] text-ink-500">
                站点名
                <input className="field mt-1 !text-[12px]" value={editing.site} onChange={(e) => setEditing({ ...editing, site: e.target.value })} placeholder="起点中文网" />
              </label>
              <label className="label col-span-2 block text-[11.5px] text-ink-500">
                平台主页（榜单地址必须在这个域或其子域内）
                <input className="field mt-1 font-mono !text-[12px]" value={editing.baseUrl} onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })} />
              </label>
              <label className="label block text-[11.5px] text-ink-500">
                UA 形态
                <select className="field mt-1 !text-[12px]" value={editing.ua} onChange={(e) => setEditing({ ...editing, ua: e.target.value as 'desktop' | 'mobile' })}>
                  <option value="desktop">桌面</option>
                  <option value="mobile">手机</option>
                </select>
              </label>
              <label className="label block text-[11.5px] text-ink-500">
                编码
                <select className="field mt-1 !text-[12px]" value={editing.charset} onChange={(e) => setEditing({ ...editing, charset: e.target.value })}>
                  <option value="utf-8">utf-8</option>
                  <option value="gb18030">gb18030（晋江/飞卢）</option>
                </select>
              </label>
              <label className="label col-span-2 block text-[11.5px] text-ink-500">
                平台图标地址（可空）
                <input className="field mt-1 font-mono !text-[12px]" value={editing.logo} onChange={(e) => setEditing({ ...editing, logo: e.target.value })} />
              </label>
            </div>

            <label className="label block text-[11.5px] text-ink-500">
              榜单规则（JSON 数组；字段 id/name/url/heatLabel/note/pages/params/format/pageSize/item）
              <textarea
                className="field-area mt-1 min-h-[220px] font-mono !text-[11px]"
                value={editing.listsJson}
                onChange={(e) => setEditing({ ...editing, listsJson: e.target.value })}
                spellCheck={false}
              />
            </label>

            <div className="grid gap-3 lg:grid-cols-2">
              <label className="label block text-[11.5px] text-ink-500">
                平台级条目规则（榜级可覆盖）
                <textarea
                  className="field-area mt-1 min-h-[130px] font-mono !text-[11px]"
                  value={editing.itemJson}
                  onChange={(e) => setEditing({ ...editing, itemJson: e.target.value })}
                  spellCheck={false}
                />
              </label>
              <label className="label block text-[11.5px] text-ink-500">
                详情页补全规则（可空）
                <textarea
                  className="field-area mt-1 min-h-[130px] font-mono !text-[11px]"
                  value={editing.detailJson}
                  onChange={(e) => setEditing({ ...editing, detailJson: e.target.value })}
                  spellCheck={false}
                />
              </label>
            </div>
            <p className={cn('text-[10.5px] leading-relaxed text-ink-400')}>
              提示：番茄/七猫/豆瓣/盐言是 JSON 接口榜（format 为「json」）；晋江/飞卢要选 gb18030；手机站（起点/掌阅/盐言）把 UA 设为「手机」。
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
