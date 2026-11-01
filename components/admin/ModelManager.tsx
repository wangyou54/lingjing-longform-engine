'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Loader2, KeyRound, CheckCircle2, XCircle, CloudDownload } from 'lucide-react';
import { adminCreateModel, adminUpdateModel, adminFetchProviderModels, adminImportModels } from '@/lib/actions/admin';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const EMPTY = { provider: 'deepseek', model_id: '', label: '', input_rate: 1, output_rate: 2, per1000: 5, api_base: '', api_key: '', enabled: 1, is_default: 0, whitelist_only: 0, notes: '', kind: 'chat' };

const PROVIDERS = ['deepseek', 'openai', 'qwen', 'gemini', 'anthropic'];

const PROVIDER_BASES: Record<string, string> = {
  deepseek: 'https://api.deepseek.com/v1',
  openai: 'https://api.openai.com/v1',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  anthropic: 'https://api.anthropic.com/v1',
};

interface PullRow {
  id: string;
  name: string;
  label: string;
  checked: boolean;
  exists: boolean;
}

export function ModelManager({ models }: { models: any[] }) {
  const [editing, setEditing] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<any>(EMPTY);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const [pullOpen, setPullOpen] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pull, setPull] = useState({ provider: 'deepseek', api_base: '', api_key: '', save_key: true });
  const [found, setFound] = useState<PullRow[]>([]);

  const openEdit = (m: any) => {
    setEditing(m);
    setCreating(false);
    setForm({ ...m, api_key: m.api_key || '', api_base: m.api_base || '', notes: m.notes || '' });
  };
  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setForm({ ...EMPTY });
  };
  const close = () => { setEditing(null); setCreating(false); };

  const save = () =>
    start(async () => {
      if (creating) {
        const res = await adminCreateModel({
          provider: form.provider,
          model_id: form.model_id,
          label: form.label,
          input_rate: Number(form.input_rate),
          output_rate: Number(form.output_rate),
          per1000: Number(form.per1000),
          kind: form.kind,
        });
        if (!res.ok) return toast(res.error || '添加失败', 'error');
        toast('模型已添加', 'success');
      } else if (editing) {
        const res = await adminUpdateModel(editing.id, {
          label: form.label,
          provider: form.provider,
          model_id: form.model_id,
          input_rate: Number(form.input_rate),
          output_rate: Number(form.output_rate),
          per1000: Number(form.per1000),
          enabled: form.enabled ? 1 : 0,
          is_default: form.is_default ? 1 : 0,
          whitelist_only: form.whitelist_only ? 1 : 0,
          api_base: form.api_base || null,
          api_key: form.api_key || null,
          kind: form.kind,
        });
        if (!res.ok) return toast(res.error || '保存失败', 'error');
        toast('模型配置已保存', 'success');
      }
      close();
      router.refresh();
    });

  const quickToggle = (m: any, key: 'enabled' | 'is_default' | 'whitelist_only') =>
    start(async () => {
      const res = await adminUpdateModel(m.id, { [key]: m[key] ? 0 : 1 });
      if (res.ok) {
        toast('状态已更新', 'success');
        router.refresh();
      }
    });

  const openPull = () => {
    setPull({ provider: 'deepseek', api_base: '', api_key: '', save_key: true });
    setFound([]);
    setPullOpen(true);
  };

  const fetchList = async () => {
    if (pulling) return;
    setPulling(true);
    try {
      const res = await adminFetchProviderModels(pull.provider, pull.api_key, pull.api_base);
      if (!res.ok) return toast(res.error || '拉取失败', 'error');
      const existing = new Set(models.filter((m) => m.provider === pull.provider).map((m) => m.model_id));
      const list = (res.models ?? []) as { id: string; name: string }[];
      setFound(
        list.map((m) => ({
          id: m.id,
          name: m.name || m.id,
          label: m.name && m.name !== m.id ? m.name : m.id,
          checked: !existing.has(m.id),
          exists: existing.has(m.id),
        }))
      );
      toast(`拉取到 ${list.length} 个模型`, 'success');
    } finally {
      setPulling(false);
    }
  };

  const doImport = async () => {
    if (importing) return;
    const items = found
      .filter((f) => f.checked && !f.exists)
      .map((f) => ({
        provider: pull.provider,
        model_id: f.id,
        label: f.label,
        input_rate: 1,
        output_rate: 2,
        per1000: 5,
        api_key: pull.save_key ? pull.api_key : '',
        api_base: pull.api_base,
      }));
    if (!items.length) return toast('请先勾选要导入的模型', 'error');
    setImporting(true);
    try {
      const res = await adminImportModels(items);
      if (!res.ok) return toast(res.error || '导入失败', 'error');
      toast(`已导入 ${res.imported} 个模型${res.skipped ? `，跳过 ${res.skipped} 个已存在` : ''}`, 'success');
      setPullOpen(false);
      setFound([]);
      router.refresh();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-[10px] text-ink-400">{models.length} 个模型 · 所有 AI 功能共用同一模型池</p>
        <div className="flex items-center gap-2">
          <button onClick={openPull} className="btn-secondary !py-2 !text-[11px]"><CloudDownload size={12} /> 从 API 拉取</button>
          <button onClick={openCreate} className="btn-secondary !py-2 !text-[11px]"><Plus size={12} /> 接入新模型</button>
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-ink-900/[0.07]">
        <table className="w-full text-left text-[10.5px]">
          <thead className="bg-ink-900/[0.03] text-[9px] uppercase tracking-wide text-ink-400">
            <tr>
              <th className="px-3 py-2 font-medium">模型</th>
              <th className="px-2 py-2 font-medium">Provider</th>
              <th className="px-2 py-2 text-right font-medium">输入 / 1K</th>
              <th className="px-2 py-2 text-right font-medium">输出 / 1K</th>
              <th className="px-2 py-2 text-right font-medium">每千字</th>
              <th className="px-2 py-2 text-center font-medium">启用</th>
              <th className="px-2 py-2 text-center font-medium">默认</th>
              <th className="px-2 py-2 text-center font-medium">白名单</th>
              <th className="px-3 py-2 text-right font-medium">配置</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <tr key={m.id} className="border-t border-ink-900/[0.05]">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-ink-800">{m.label}</span>
                    {m.api_key ? <span title="已配置 Key"><KeyRound size={9} className="text-jade-500" /></span> : null}
                  </div>
                  <p className="text-[8.5px] text-ink-400">{m.model_id}</p>
                </td>
                <td className="px-2 py-2 text-ink-400">{m.provider}</td>
                <td className="num px-2 py-2 text-right text-ink-500">{m.input_rate}</td>
                <td className="num px-2 py-2 text-right text-ink-500">{m.output_rate}</td>
                <td className="num px-2 py-2 text-right text-ink-800">{m.per1000}</td>
                <td className="px-2 py-2 text-center">
                  <button onClick={() => quickToggle(m, 'enabled')} className={cn('rounded-full p-0.5', m.enabled ? 'text-jade-500' : 'text-ink-300')}>{m.enabled ? <CheckCircle2 size={12} /> : <XCircle size={12} />}</button>
                </td>
                <td className="px-2 py-2 text-center">
                  <button onClick={() => quickToggle(m, 'is_default')} className={cn('rounded px-1.5 py-0.5 text-[8.5px]', m.is_default ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.05] text-ink-400')}>{m.is_default ? '默认' : '设置'}</button>
                </td>
                <td className="px-2 py-2 text-center">
                  <button onClick={() => quickToggle(m, 'whitelist_only')} className={cn('rounded px-1.5 py-0.5 text-[8.5px]', m.whitelist_only ? 'bg-seal-50 text-seal-600' : 'bg-ink-900/[0.05] text-ink-400')}>{m.whitelist_only ? '限 VIP' : '公开'}</button>
                </td>
                <td className="px-3 py-2 text-right">
                  <button onClick={() => openEdit(m)} className="text-[9.5px] text-ink-400 hover:text-ink-800"><Pencil size={10} className="mr-0.5 inline" />编辑</button>
                </td>
              </tr>
            ))}
            {!models.length && <tr><td colSpan={9} className="px-3 py-4 text-center text-[10px] text-ink-400">还没有接入模型。</td></tr>}
          </tbody>
        </table>
      </div>

      <Modal
        open={!!editing || creating}
        onClose={close}
        title={creating ? '接入新模型' : `编辑 · ${editing?.label || ''}`}
        desc="新模型只在网关注册适配器；保存后作者端全部 AI 功能都可选择该模型。"
        width="max-w-2xl"
        footer={<><button className="btn-secondary" onClick={close}>取消</button><button className="btn-primary" onClick={save} disabled={pending}>{pending ? <Loader2 size={12} className="animate-spin" /> : null}保存</button></>}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">显示名称</label>
              <input className="field" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="例如：DeepSeek V3.2" />
            </div>
            <div>
              <label className="label">模型 ID</label>
              <input className="field font-mono !text-[11px]" value={form.model_id} onChange={(e) => setForm({ ...form, model_id: e.target.value })} placeholder="deepseek-chat" />
            </div>
            <div>
              <label className="label">Provider</label>
              <Select
                value={form.provider}
                onChange={(v) => setForm({ ...form, provider: v })}
                ariaLabel="模型厂商"
                options={PROVIDERS.map((v) => ({ value: v, label: v }))}
              />
            </div>
            <div>
              <label className="label">模型类型</label>
              <Select
                value={form.kind}
                onChange={(v) => setForm({ ...form, kind: v })}
                ariaLabel="模型类型"
                options={[
                  { value: 'chat', label: '对话（写正文、大纲、辅助）' },
                  { value: 'image', label: '图像（生成封面）' },
                ]}
              />
              <p className="mt-1 text-[9px] leading-relaxed text-ink-400">
                图像模型走 images/generations，按次计费；填 <code className="font-mono">gpt-image-1</code> 或{' '}
                <code className="font-mono">dall-e-3</code> 这类模型 ID。
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ['input_rate', '输入单价 / 1K'],
              ['output_rate', '输出单价 / 1K'],
              ['per1000', '每千字展示速率'],
            ].map(([key, label]) => (
              <div key={key}>
                <label className="label">{label}</label>
                <input type="number" step="0.1" className="field" value={(form as any)[key]} onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} />
              </div>
            ))}
          </div>
          <div>
            <label className="label">API Base（选填，覆盖默认端点）</label>
            <input className="field font-mono !text-[11px]" value={form.api_base || ''} onChange={(e) => setForm({ ...form, api_base: e.target.value })} placeholder="https://api.deepseek.com/v1" />
          </div>
          <div>
            <label className="label">API Key（本地存储，仅网关读取）</label>
            <input type="password" className="field font-mono !text-[11px]" value={form.api_key || ''} onChange={(e) => setForm({ ...form, api_key: e.target.value })} placeholder={editing?.api_key ? '已配置 · 留空保持不变' : 'sk-...'} />
          </div>
          {!creating && (
            <div className="flex flex-wrap gap-4 rounded-xl bg-white/55 p-3 text-[10.5px] hairline">
              {[
                ['enabled', '启用'],
                ['is_default', '设为该档默认'],
                ['whitelist_only', '仅 VIP / 白名单'],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5 text-ink-600">
                  <input type="checkbox" checked={!!form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked ? 1 : 0 })} className="accent-ink-900" />
                  {label}
                </label>
              ))}
            </div>
          )}
          <p className="text-[9.5px] leading-relaxed text-ink-400">
            未配置 Key 时该模型无法调用，请先填写 API Key 或在服务器配置环境变量。切换默认模型会立即影响新生成，但不影响已生成内容。
          </p>
        </div>
      </Modal>

      <Modal
        open={pullOpen}
        onClose={() => setPullOpen(false)}
        title="从 API 拉取模型"
        desc="用厂商密钥拉取账号下的可用模型，勾选多个一次接入。请求由服务端发起，Key 只存进模型配置。"
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setPullOpen(false)}>取消</button>
            <button
              className="btn-primary"
              onClick={doImport}
              disabled={importing || pulling || !found.some((f) => f.checked && !f.exists)}
            >
              {importing ? <Loader2 size={12} className="animate-spin" /> : null} 导入所选 {found.filter((f) => f.checked && !f.exists).length} 个
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">厂商</label>
            <Select
              value={pull.provider}
              onChange={(v) => {
                setPull({ ...pull, provider: v });
                setFound([]);
              }}
              ariaLabel="拉取模型的厂商"
              options={PROVIDERS.map((v) => ({ value: v, label: v }))}
            />
          </div>
          <div>
            <label className="label">API Base（留空使用默认端点）</label>
            <input
              className="field font-mono !text-[11px]"
              value={pull.api_base}
              onChange={(e) => setPull({ ...pull, api_base: e.target.value })}
              placeholder={PROVIDER_BASES[pull.provider]}
            />
          </div>
          <div>
            <label className="label">API Key（留空则使用服务器环境变量）</label>
            <input
              type="password"
              className="field font-mono !text-[11px]"
              value={pull.api_key}
              onChange={(e) => setPull({ ...pull, api_key: e.target.value })}
              placeholder="sk-..."
            />
          </div>
          <label className="flex items-center gap-1.5 text-[10.5px] text-ink-600">
            <input
              type="checkbox"
              checked={pull.save_key}
              onChange={(e) => setPull({ ...pull, save_key: e.target.checked })}
              className="accent-ink-900"
            />
            把这把 Key 保存到本次导入的模型（保存后即可直接生成）
          </label>
          <div className="flex items-center gap-2">
            <button onClick={fetchList} disabled={pulling} className="btn-secondary !py-2 !text-[11px]">
              {pulling ? <Loader2 size={12} className="animate-spin" /> : <CloudDownload size={12} />}
              {found.length ? '重新拉取' : '拉取模型列表'}
            </button>
            {found.length ? (
              <p className="text-[10px] text-ink-400">
                共 {found.length} 个 · 已接入 {found.filter((f) => f.exists).length} 个
              </p>
            ) : null}
          </div>
          {found.length ? (
            <div className="max-h-[300px] space-y-1 overflow-y-auto rounded-xl border border-ink-900/[0.07] p-1.5">
              {found.map((f) => (
                <div key={f.id} className={cn('flex items-center gap-2 rounded-lg px-2 py-1.5', f.exists ? 'opacity-45' : 'hover:bg-ink-900/[0.03]')}>
                  <input
                    type="checkbox"
                    disabled={f.exists}
                    checked={f.checked}
                    onChange={(e) => setFound((list) => list.map((x) => (x.id === f.id ? { ...x, checked: e.target.checked } : x)))}
                    className="accent-ink-900"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[10.5px] text-ink-800">{f.id}</p>
                    {f.name !== f.id ? <p className="truncate text-[8.5px] text-ink-400">{f.name}</p> : null}
                  </div>
                  {f.exists ? (
                    <Badge className="!px-1.5 !py-0 !text-[8px]">已接入</Badge>
                  ) : (
                    <>
                      <input
                        className="field !w-32 !py-1 !text-[10px]"
                        value={f.label}
                        onChange={(e) => setFound((list) => list.map((x) => (x.id === f.id ? { ...x, label: e.target.value } : x)))}
                        placeholder="显示名称"
                      />

                    </>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          <p className="text-[9px] leading-relaxed text-ink-400">
            导入后默认启用、不设为默认路由；全局默认模型可在表格中切换。未配置 Key 的模型调用会直接报错，不会生成替代内容。
          </p>
        </div>
      </Modal>
    </div>
  );
}
