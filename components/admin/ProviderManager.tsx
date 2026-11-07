'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Pencil, Trash2, Loader2, KeyRound, CloudDownload } from 'lucide-react';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { adminDeleteProvider, adminSaveProvider } from '@/lib/actions/admin';
import type { ProviderProfile, ProviderProtocol } from '@/lib/model-cleanup';
import { cn } from '@/lib/utils';

interface ProviderForm {
  provider: string;
  displayName: string;
  apiBase: string;
  apiKey: string;
  protocol: ProviderProtocol;
  notes: string;
}

const EMPTY_FORM: ProviderForm = {
  provider: '',
  displayName: '',
  apiBase: '',
  apiKey: '',
  protocol: 'openai',
  notes: '',
};

const PROTOCOL_LABEL: Record<string, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
};

export function ProviderManager({
  providers,
  syncStates = {},
}: {
  providers: ProviderProfile[];
  syncStates?: Record<string, { at: string; ok: boolean; message: string; added: number; existing: number; missing: number }>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProviderProfile | null>(null);
  const [form, setForm] = useState<ProviderForm>(EMPTY_FORM);
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null);
  const [removing, setRemoving] = useState<ProviderProfile | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  };

  const openEdit = (p: ProviderProfile) => {
    setEditing(p);
    setForm({
      provider: p.provider,
      displayName: p.displayName || '',
      apiBase: p.apiBase || '',
      apiKey: '',
      protocol: p.protocol === 'anthropic' ? 'anthropic' : 'openai',
      notes: p.notes || '',
    });
    setOpen(true);
  };

  const save = async (testConnection: boolean) => {
    if (busy) return;
    if (!form.provider.trim()) return toast('供应商名称必填', 'error');
    if (!form.apiBase.trim()) return toast('API Base 必填', 'error');
    setBusy(testConnection ? 'test' : 'save');
    try {
      const res = await adminSaveProvider(
        {
          id: editing?.id,
          provider: form.provider.trim(),
          displayName: form.displayName.trim(),
          apiBase: form.apiBase.trim(),
          apiKey: form.apiKey.trim() || undefined,
          protocol: form.protocol,
          notes: form.notes.trim(),
        },
        testConnection
      );
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      if (res.test) {
        toast(
          res.test.ok ? `已保存，${res.test.message}` : `已保存，但连通性测试失败：${res.test.message}`,
          res.test.ok ? 'success' : 'error'
        );
      } else {
        toast(editing ? '供应商已保存' : '供应商已添加', 'success');
      }
      setOpen(false);
      setEditing(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const remove = async (target: ProviderProfile) => {
    if (busy) return;
    setBusy('delete');
    try {
      const res = await adminDeleteProvider(target.id);
      if (!res.ok) return toast(res.error || '删除失败', 'error');
      toast(
        `已删除供应商「${target.displayName || target.provider}」，清理 ${res.modelsDeleted} 个模型配置；` +
          (res.usageReferenced ? `${res.usageReferenced} 条历史用量保留快照` : '历史流水不受影响'),
        'success'
      );
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mb-5 rounded-2xl bg-white/45 p-4 hairline">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[12.5px] font-medium text-ink-800">
            供应商
            <span className="chip ml-2 !text-[9px]">{providers.length}</span>
          </p>
          <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">
            Key 加密存储，列表只显示是否已配置；保存后同步链路立即使用新配置，删除供应商会连带清理其模型配置。
          </p>
        </div>
        <button onClick={openCreate} className="btn-secondary !py-2 !text-[11px]" disabled={!!busy}>
          <Plus size={12} /> 添加供应商
        </button>
      </div>

      {providers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-hairline bg-white/45 px-5 py-6 text-center">
          <p className="text-[13px] font-medium text-ink-800">先添加供应商</p>
          <p className="mx-auto mt-1 max-w-md text-[10.5px] leading-relaxed text-ink-400">
            添加供应商并填写 API Base 与加密 Key 后，才能从上游同步模型或手动接入模型。
          </p>
          <button onClick={openCreate} className="btn-primary mt-4 !py-2 !text-[11px]" disabled={!!busy}>
            <Plus size={12} /> 添加供应商
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {providers.map((p) => {
            const state = syncStates[`model_sync:${p.provider}:${p.apiBase || 'default'}`];
            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white/65 px-3 py-2.5 hairline"
              >
                <div className="min-w-[130px] flex-1">
                  <p className="truncate text-[11.5px] font-medium text-ink-800">{p.displayName || p.provider}</p>
                  <p className="mt-0.5 font-mono text-[9.5px] text-ink-400">{p.provider}</p>
                </div>
                <div className="min-w-[180px] flex-[1.4] break-all font-mono text-[9.5px] text-ink-500">
                  {p.apiBase || '未填写 Base'}
                </div>
                <span className="chip !text-[9px]">{PROTOCOL_LABEL[p.protocol] || 'OpenAI 兼容'}</span>
                <span
                  className={cn(
                    'chip !text-[9px]',
                    p.hasKey ? 'text-jade-600' : 'text-seal-600'
                  )}
                >
                  <KeyRound size={9} /> {p.hasKey ? 'Key 已配置' : '未配置 Key'}
                </span>
                <div className="min-w-[150px] text-[9.5px] leading-relaxed text-ink-400">
                  {state ? (
                    <>
                      <p>
                        上次同步 {state.at} · {state.ok ? '成功' : '失败'}
                      </p>
                      <p className={cn('mt-0.5', state.ok ? 'text-ink-400' : 'text-seal-500')}>
                        {state.ok
                          ? `新增 ${state.added} · 已存在 ${state.existing} · 下线 ${state.missing}`
                          : state.message}
                      </p>
                    </>
                  ) : (
                    <p className="text-ink-400">
                      {p.hasKey ? '加密 Key 已保留 · 尚未同步' : '尚未配置 Key · 尚未同步'}
                    </p>
                  )}
                </div>
                <span className="chip !text-[9px]">模型 {p.modelCount}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => openEdit(p)}
                    className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-800"
                    aria-label={`编辑供应商 ${p.provider}`}
                    disabled={!!busy}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    onClick={() => setRemoving(p)}
                    className="rounded-lg p-1.5 text-ink-400 transition hover:bg-seal-500/10 hover:text-seal-600"
                    aria-label={`删除供应商 ${p.provider}`}
                    disabled={!!busy}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
          <p className="px-1 pt-1 text-[9px] text-ink-300">
            <CloudDownload size={9} className="mr-1 inline" />
            同步会按供应商档案逐个拉取 /models；未配置 Key 的供应商会单独提示失败，不影响其他供应商。
          </p>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        title={editing ? `编辑供应商 · ${editing.provider}` : '添加供应商'}
        desc="名称是唯一标识，会写入模型配置；显示名只用于后台展示。Key 使用 AES-256-GCM 加密存储，编辑时留空表示不修改。"
        width="max-w-xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setOpen(false)} disabled={!!busy}>
              取消
            </button>
            <button className="btn-secondary" onClick={() => save(false)} disabled={!!busy}>
              {busy === 'save' ? <Loader2 size={12} className="animate-spin" /> : null} 仅保存
            </button>
            <button className="btn-primary" onClick={() => save(true)} disabled={!!busy}>
              {busy === 'test' ? <Loader2 size={12} className="animate-spin" /> : null} 保存并测试
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">名称（唯一标识）</label>
              <input
                className="field font-mono !text-[11px]"
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
                placeholder="例如 openai / my-proxy"
              />
            </div>
            <div>
              <label className="label">显示名</label>
              <input
                className="field !text-[11px]"
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                placeholder="留空则显示名称"
              />
            </div>
          </div>
          <div>
            <label className="label">API Base</label>
            <input
              className="field font-mono !text-[11px]"
              value={form.apiBase}
              onChange={(e) => setForm({ ...form, apiBase: e.target.value })}
              placeholder="https://api.example.com/v1"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">API Key（加密存储）</label>
              <input
                type="password"
                className="field font-mono !text-[11px]"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder={editing?.hasKey ? '已配置 · 留空保持不变' : 'sk-...'}
              />
            </div>
            <div>
              <label className="label">协议类型</label>
              <Select
                value={form.protocol}
                onChange={(v) => setForm({ ...form, protocol: v === 'anthropic' ? 'anthropic' : 'openai' })}
                ariaLabel="供应商协议类型"
                options={[
                  { value: 'openai', label: 'OpenAI 兼容' },
                  { value: 'anthropic', label: 'Anthropic' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="label">备注（可选）</label>
            <textarea
              className="field min-h-[64px] resize-none !text-[11px]"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="例如：官方直连 / 代理节点，计费口径说明"
            />
          </div>
          <p className="text-[9.5px] leading-relaxed text-ink-400">
            「保存并测试」只发送 GET /models 拉取模型清单，不消耗生成额度；测试失败不会阻止保存，失败原因会显示在提示中。
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`删除供应商 · ${removing?.displayName || removing?.provider || ''}`}
        desc={
          removing
            ? `删除供应商「${removing.displayName || removing.provider}」后，其下 ${removing.modelCount} 个模型配置将一并删除；` +
              (removing.usageCount
                ? `已有 ${removing.usageCount} 条历史用量会保留模型名与当时单价快照，`
                : '历史用量与流水会保留快照，') +
              '不受影响。此操作不可撤销。'
            : ''
        }
        confirmText="确认删除供应商"
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
      />
    </section>
  );
}
