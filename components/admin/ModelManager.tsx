'use client';

import { Select } from '@/components/ui/Select';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Loader2, KeyRound, CheckCircle2, CloudDownload, RotateCcw, ArrowDown, Trash2, Activity } from 'lucide-react';
import {
  adminCreateModel,
  adminUpdateModel,
  adminSyncModels,
  adminApplyModelSync,
  adminClearModels,
  adminProbeModel,
  adminProbeEnabledModels,
} from '@/lib/actions/admin';
import { availabilityLabel, modelAvailability } from '@/lib/model-availability';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, fmtPrice } from '@/lib/utils';
import {
  IMAGE_TIER_PRESETS,
  findTier,
  formatPrice,
  parseImageTierConfig,
  serializeImageTierConfig,
  tierLabel,
  validateImageTierConfig,
} from '@/lib/image-tiers';

const EMPTY = {
  provider: 'deepseek',
  model_id: '',
  label: '',
  price_in: 0,
  price_out: 0,
  price_unit: 'per_1m_tokens',
  group_name: '',
  vendor: '',
  image_tokens: 0,
  image_tiers: '[]',
  pricing_note: '',
  api_base: '',
  api_key: '',
  enabled: 1,
  is_default: 0,
  whitelist_only: 0,
  kind: 'text',
  capabilities: '[]',
  supports_temperature: 1,
  token_field: 'max_tokens',
};

const PROVIDERS = ['deepseek', 'openai', 'qwen', 'gemini', 'anthropic'];

const PROVIDER_BASES: Record<string, string> = {
  deepseek: 'https://api.deepseek.com/v1',
  openai: 'https://api.openai.com/v1',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  anthropic: 'https://api.anthropic.com/v1',
};

const KIND_OPTIONS = [
  { value: 'text', label: '文本' },
  { value: 'image', label: '图片' },
  { value: 'unsupported', label: '不支持' },
];

interface SyncAdded {
  id: string;
  name: string;
  capabilities: string[];
  kind: string;
  unsupported: boolean;
  reason: string;
  checked: boolean;
  label: string;
}
interface SyncExisting {
  id: number;
  modelId: string;
  label: string;
  status: string;
  source: string;
  recoverable: boolean;
  restore: boolean;
}
interface SyncMissing {
  id: number;
  model_id: string;
  label: string;
  source: string;
  checked: boolean;
}
interface SyncBlock {
  provider: string;
  apiBase: string;
  label: string;
  ok: boolean;
  message: string;
  at: string;
  added: SyncAdded[];
  existing: SyncExisting[];
  missing: SyncMissing[];
}

function kindLabel(kind: string) {
  if (kind === 'image') return '图片';
  if (kind === 'unsupported') return '不支持';
  if (kind === 'legacy') return '遗留';
  return '文本';
}

function priceText(m: any) {
  if (m.kind === 'unsupported' || m.kind === 'legacy') return '不计费';
  if (m.kind === 'image') {
    const priced = parseImageTierConfig(m.image_tiers).tiers.filter((t) => t.price > 0);
    if (!priced.length) return '未定价';
    return priced.map((t) => `${tierLabel(t.key)} ¥${formatPrice(t.price)}`).join(' · ');
  }
  if (m.price_in <= 0) return '未定价';
  if (m.price_unit === 'per_image') return `¥${fmtPrice(m.price_in)} / 张`;
  return `¥${fmtPrice(m.price_in)} / ¥${fmtPrice(m.price_out)} · 1M tokens`;
}

function blockChanges(b: SyncBlock) {
  return (
    b.added.filter((x) => x.checked && x.id).length +
    b.missing.filter((x) => x.checked).length +
    b.existing.filter((x) => x.recoverable && x.restore).length
  );
}

export function ModelManager({
  models,
  syncStates = {},
}: {
  models: any[];
  syncStates?: Record<string, any>;
}) {
  const [editing, setEditing] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<any>(EMPTY);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const [clearOpen, setClearOpen] = useState(false);

  const [retiring, setRetiring] = useState<any | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [blocks, setBlocks] = useState<SyncBlock[]>([]);
  const [probingId, setProbingId] = useState<number | null>(null);
  const [batchProbing, setBatchProbing] = useState(false);
  const [probeConfirm, setProbeConfirm] = useState(false);

  const activeModels = models.filter((m) => m.status === 'active');
  const enabledModels = activeModels.filter((m) => m.enabled === 1);
  const pendingModels = models.filter((m) => m.status === 'pending');
  const retiredModels = models.filter((m) => m.status === 'retired');
  const probeTargets = activeModels.filter((m) => m.kind === 'text' && m.enabled === 1);
  const probeStats = {
    ok: probeTargets.filter((m) => m.probe_status === 'ok').length,
    failed: probeTargets.filter((m) => m.probe_status === 'failed').length,
    unknown: probeTargets.filter((m) => m.probe_status !== 'ok' && m.probe_status !== 'failed').length,
  };
  const formTierConfig = parseImageTierConfig(form.image_tiers || '[]');

  const setTierConfig = (next: typeof formTierConfig) =>
    setForm({ ...form, image_tiers: serializeImageTierConfig(next) });

  const toggleTier = (key: string, on: boolean) => {
    const current = findTier(formTierConfig, key);
    const tiers = on
      ? [
          ...formTierConfig.tiers,
          {
            key,
            price: current?.price && current.price > 0 ? current.price : 0.1,
            ...(current?.upstream ? { upstream: current.upstream } : {}),
          },
        ]
      : formTierConfig.tiers.filter((t) => t.key !== key);
    setTierConfig({ ...formTierConfig, tiers });
  };

  const setTierPrice = (key: string, price: number) =>
    setTierConfig({
      ...formTierConfig,
      tiers: formTierConfig.tiers.map((t) => (t.key === key ? { ...t, price } : t)),
    });

  const setTierUpstream = (key: string, upstream: string) =>
    setTierConfig({
      ...formTierConfig,
      tiers: formTierConfig.tiers.map((t) => (t.key === key ? { ...t, upstream } : t)),
    });

  const openEdit = (m: any) => {
    setEditing(m);
    setCreating(false);
    setForm({
      ...EMPTY,
      ...m,
      api_key: '',
      api_base: m.api_base || '',
      notes: m.notes || '',
      capabilities: m.capabilities || '[]',
      supports_temperature: m.supports_temperature === 0 ? 0 : 1,
      token_field: m.token_field || 'max_tokens',
      enabled: m.enabled ? 1 : 0,
    });
  };
  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setForm({ ...EMPTY });
  };
  const close = () => {
    setEditing(null);
    setCreating(false);
  };

  const save = () =>
    start(async () => {
      if (form.kind === 'image') {
        const tierIssue = validateImageTierConfig(form.image_tiers || '[]');
        if (tierIssue) return toast(tierIssue, 'error');
      }
      const payload = {
        label: form.label,
        provider: form.provider,
        model_id: form.model_id,
        price_in: Number(form.price_in),
        price_out: Number(form.price_out),
        price_unit: form.price_unit,
        group_name: form.group_name || '',
        vendor: form.vendor || '',
        image_tokens: Number(form.image_tokens || 0),
        ...(form.kind === 'image' ? { image_tiers: form.image_tiers || '[]' } : {}),
        pricing_note: form.pricing_note || '',
        kind: form.kind,
        api_base: form.api_base || '',
        api_key: form.api_key || '',
        capabilities: form.capabilities || '[]',
        supports_temperature: form.supports_temperature ? 1 : 0,
        token_field: form.token_field,
        enabled: form.enabled ? 1 : 0,
      };
      if (creating) {
        const res = await adminCreateModel(payload);
        if (!res.ok) return toast(res.error || '添加失败', 'error');
        toast(res.status === 'pending' ? `已保存为待配置${res.warning ? `：${res.warning}` : ''}` : '模型已启用', 'success');
      } else if (editing) {
        const res = await adminUpdateModel(editing.id, {
          ...payload,
          is_default: form.is_default ? 1 : 0,
          whitelist_only: form.whitelist_only ? 1 : 0,
          // 留空表示保持原 Key，不再把数据库中的密钥回填到表单
          ...(form.api_key?.trim() ? { api_key: form.api_key.trim() } : { api_key: null }),
        });
        if (!res.ok) return toast(res.error || '保存失败', 'error');
        toast('模型配置已保存', 'success');
      }
      close();
      router.refresh();
    });

  const toggleEnabled = (m: any) =>
    start(async () => {
      const res = await adminUpdateModel(m.id, { enabled: m.enabled ? 0 : 1 });
      if (!res.ok) return toast(res.error || '操作失败', 'error');
      toast(m.enabled ? '已停用' : '模型已启用', 'success');
      router.refresh();
    });

  const restore = (m: any) =>
    start(async () => {
      const res = await adminUpdateModel(m.id, { status: 'pending' });
      if (!res.ok) return toast(res.error || '操作失败', 'error');
      toast('已恢复为待配置，请确认价格后启用', 'success');
      router.refresh();
    });

  const clearAll = () =>
    start(async () => {
      const res = await adminClearModels();
      if (!res.ok) return toast(res.error || '清空失败', 'error');
      toast(`已清空 ${res.deleted} 个模型配置，数据库已备份`, 'success');
      router.refresh();
    });

  const probeOne = async (m: any) => {
    if (m.kind !== 'text') {
      toast('图像模型不发送最小补全探测，避免产生出图费用，请用一次真实生成验证', 'info');
      return;
    }
    if (probingId !== null) return;
    setProbingId(m.id);
    try {
      const res = await adminProbeModel(m.id);
      if (!res.ok) return toast(res.error || '探测失败', 'error');
      const r = res.results?.[0];
      if (r?.ok) toast(`「${r.label}」探测通过 · ${r.latencyMs}ms`, 'success');
      else toast(`「${r?.label || m.label}」探测失败：${r?.message || '未知错误'}`, 'error');
      router.refresh();
    } finally {
      setProbingId(null);
    }
  };

  const probeAll = async () => {
    setProbeConfirm(false);
    setBatchProbing(true);
    try {
      const res = await adminProbeEnabledModels();
      if (!res.ok) return toast(res.error || '批量探测失败', 'error');
      const s = res.summary;
      toast(
        s
          ? `批量探测完成：通过 ${s.ok} · 失败 ${s.failed}${s.skipped ? ` · 跳过 ${s.skipped}` : ''}`
          : '批量探测完成',
        s && s.failed > 0 ? 'info' : 'success'
      );
      router.refresh();
    } finally {
      setBatchProbing(false);
    }
  };

  const openSync = () => {
    setBlocks([]);
    setSyncOpen(true);
  };

  const runSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await adminSyncModels();
      if (!res.ok) return toast(res.error || '同步失败', 'error');
      setBlocks(
        (res.results ?? []).map((r: any) => ({
          provider: r.provider,
          apiBase: r.apiBase,
          label: r.label,
          ok: r.ok,
          message: r.message,
          at: r.at,
          added: (r.addedModels ?? []).map((m: any) => ({
            id: m.id,
            name: m.name || m.id,
            capabilities: m.capabilities ?? [],
            kind: m.kind,
            unsupported: m.unsupported,
            reason: m.reason,
            checked: true,
            label: m.name || m.id,
          })),
          existing: (r.existingModels ?? []).map((m: any) => ({ ...m, restore: false })),
          missing: (r.missingModels ?? []).map((m: any) => ({
            id: m.id,
            model_id: m.model_id,
            label: m.label,
            source: m.source,
            checked: m.source === 'sync',
          })),
        }))
      );
      const got = res.results ?? [];
      const okCount = got.filter((r: any) => r.ok).length;
      if (!got.length) toast('没有已配置的供应商，请先添加供应商', 'error');
      else if (!okCount) toast(got[0]?.message || '同步失败', 'error');
      else toast(`同步完成：${okCount}/${got.length} 个供应商成功`, 'success');
    } finally {
      setSyncing(false);
    }
  };

  const patchBlock = (idx: number, fn: (b: SyncBlock) => SyncBlock) =>
    setBlocks((list) => list.map((b, i) => (i === idx ? fn({ ...b }) : b)));

  const applyAll = async () => {
    const target = blocks.filter((b) => b.ok && blockChanges(b) > 0);
    if (!target.length) return toast('没有勾选需要写入的变更', 'error');
    setApplying(true);
    let added = 0;
    let retired = 0;
    let restored = 0;
    let failed = '';
    try {
      for (const b of target) {
        const res = await adminApplyModelSync({
          provider: b.provider,
          apiBase: b.apiBase,
          add: b.added
            .filter((x) => x.checked && x.id)
            .map((x) => ({ modelId: x.id, label: x.label, kind: x.kind as any, capabilities: x.capabilities })),
          retireIds: b.missing.filter((x) => x.checked).map((x) => x.id),
          restoreIds: b.existing.filter((x) => x.recoverable && x.restore).map((x) => x.id),
        });
        if (!res.ok) {
          failed = res.error || '写入失败';
          break;
        }
        added += Number((res as any).added ?? 0);
        retired += Number((res as any).retired ?? 0);
        restored += Number((res as any).restored ?? 0);
      }
      if (failed) toast(failed, 'error');
      else {
        toast(`已写入：新增 ${added} 个待配置，下线 ${retired} 个，恢复 ${restored} 个`, 'success');
        setSyncOpen(false);
        setBlocks([]);
      }
      router.refresh();
    } finally {
      setApplying(false);
    }
  };

  const changeCount = blocks.reduce((n, b) => n + blockChanges(b), 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] text-ink-400">
          已启用 {enabledModels.length} · 待配置 {pendingModels.length} · 已下线 {retiredModels.length}
          <span className="ml-2 text-ink-300">可用性：已验证 {probeStats.ok} · 未验证 {probeStats.unknown} · 失败 {probeStats.failed}</span>
          <span className="ml-2 text-ink-300">模型清单只从上游同步或手动接入，代码不再内置</span>
        </p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setProbeConfirm(true)}
            disabled={!probeTargets.length || batchProbing}
            className="btn-secondary !py-2 !text-[11px]"
            title="对已启用文本模型各发一次极短补全请求，结果落库"
          >
            {batchProbing ? <Loader2 size={12} className="animate-spin" /> : <Activity size={12} />} 批量探测
            {probeTargets.length ? ` (${probeTargets.length})` : ''}
          </button>
          <button onClick={openSync} className="btn-secondary !py-2 !text-[11px]">
            <CloudDownload size={12} /> 从上游同步模型
          </button>
          <button onClick={openCreate} className="btn-secondary !py-2 !text-[11px]">
            <Plus size={12} /> 手动添加
          </button>
          <button
            onClick={() => setClearOpen(true)}
            className="btn-secondary !py-2 !text-[11px] !text-seal-600 hover:!text-seal-700"
            disabled={!models.length}
          >
            <Trash2 size={12} /> 清空模型
          </button>
        </div>
      </div>

      {models.length === 0 ? (
        <div className="rounded-xl border border-dashed border-hairline bg-white/45 px-5 py-6">
          <p className="text-[13px] font-medium text-ink-800">模型配置已清空</p>
          <p className="mt-1 text-[10.5px] leading-relaxed text-ink-400">
            供应商、加密 Key 与历史流水均已保留，供应商在上方管理。请从上游同步模型，确认类型与价格后再对用户开放。
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={openSync} className="btn-primary !py-2 !text-[11px]">
              <CloudDownload size={12} /> 从上游同步模型
            </button>
            <button onClick={openCreate} className="btn-secondary !py-2 !text-[11px]">
              <Plus size={12} /> 手动添加模型
            </button>
          </div>
        </div>
      ) : (
        <>
          <ModelSection
        title="待配置"
        desc="同步或手动接入的模型先停在这里：设置类型与价格（图像模型配好清晰度档位）后才能启用。"
        models={pendingModels}
        empty="没有待配置的模型。"
        onEdit={openEdit}
        onEnable={toggleEnabled}
        onRetire={setRetiring}
        onProbe={probeOne}
        probingId={probingId}
      />
      <ModelSection
        title="已启用"
        desc="用户端只会看到这里已定价且处于启用状态的模型；可在此单独停用或下线。"
        models={activeModels}
        empty="还没有启用任何模型，用户端将提示「管理员尚未配置模型」。"
        onEdit={openEdit}
        onEnable={toggleEnabled}
        onRetire={setRetiring}
        onProbe={probeOne}
        probingId={probingId}
      />
      <ModelSection
        title="已下线"
        desc="上游已不再返回或管理员手动下线；记录保留，历史流水仍能对账，但不能用于新请求。"
        models={retiredModels}
        empty="没有已下线的模型。"
        onEdit={openEdit}
        onRestore={restore}
        onProbe={probeOne}
        probingId={probingId}
      />
        </>
      )}

      <ConfirmDialog
        open={probeConfirm}
        onClose={() => setProbeConfirm(false)}
        title={`批量探测 ${probeTargets.length} 个已启用文本模型`}
        desc="每个模型只发送一次极短补全请求（约 8 tokens），可能产生极小费用；并发限制为 3，不会一次性打出大量请求。图像模型不在批量探测范围内。"
        confirmText="开始探测"
        onConfirm={probeAll}
      />

      <ConfirmDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title={`清空模型配置 · ${models.length} 个`}
        desc={`会删除 ${models.length} 个模型配置（含待配置与已停用），供应商 Base、加密 Key 与历史用量/流水保留。清空前会自动备份数据库。`}
        confirmText="确认清空"
        requireText="清空"
        onConfirm={clearAll}
      />

      <ConfirmDialog
        open={!!retiring}
        onClose={() => setRetiring(null)}
        title={`下线 · ${retiring?.label || ''}`}
        desc="下线后用户端不再可选，也不能用于新请求；已有流水与记录会完整保留，可随时恢复为待配置。"
        confirmText="标记下线"
        onConfirm={() => {
          if (!retiring) return;
          start(async () => {
            const res = await adminUpdateModel(retiring.id, { status: 'retired' });
            if (!res.ok) return toast(res.error || '操作失败', 'error');
            toast('已标记为已下线', 'success');
            router.refresh();
          });
        }}
      />

      <Modal
        open={!!editing || creating}
        onClose={close}
        title={creating ? '手动添加模型' : `编辑 · ${editing?.label || ''}`}
        desc="上游不返回但实际可用的模型可手动添加。未定价模型只能保存为待配置，不会出现在用户端。"
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-secondary" onClick={close}>取消</button>
            <button className="btn-primary" onClick={save} disabled={pending}>
              {pending ? <Loader2 size={12} className="animate-spin" /> : null}保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">显示名称</label>
              <input className="field" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="例如：写作旗舰模型" />
            </div>
            <div>
              <label className="label">模型 ID</label>
              <input className="field font-mono !text-[11px]" value={form.model_id} onChange={(e) => setForm({ ...form, model_id: e.target.value })} placeholder="上游返回的模型 ID" disabled={!creating && form.source === 'sync'} />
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
              <ChipGroup
                options={KIND_OPTIONS}
                value={form.kind}
                onChange={(v) => setForm({ ...form, kind: v })}
                ariaLabel="模型类型"
              />
              <p className="mt-1 text-[9px] leading-relaxed text-ink-400">
                embedding / audio / rerank 请保持「不支持」，不计费也不展示。
              </p>
            </div>
          </div>
          <div className={cn('grid gap-3', form.kind === 'image' ? 'sm:grid-cols-1' : 'sm:grid-cols-2')}>
            {form.kind !== 'image' && (
              <div>
                <label className="label">计价单位</label>
                <Select
                  value={form.price_unit}
                  onChange={(v) => setForm({ ...form, price_unit: v })}
                  ariaLabel="计价单位"
                  options={[
                    { value: 'per_1m_tokens', label: '元 / 1M tokens' },
                    { value: 'per_image', label: '元 / 张' },
                  ]}
                />
              </div>
            )}
            <div>
              <label className="label">分组（可选）</label>
              <input
                className="field !text-[11px]"
                value={form.group_name || ''}
                onChange={(e) => setForm({ ...form, group_name: e.target.value })}
                placeholder="可选备注，例如：Claude"
              />
            </div>
          </div>
          {form.kind === 'image' ? (
            <div className="rounded-xl bg-white/55 p-3 hairline">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-ink-700">清晰度档位与分档价格</p>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-ink-400">上游参数</span>
                  <Select
                    value={formTierConfig.mode}
                    onChange={(v) => setTierConfig({ ...formTierConfig, mode: v === 'quality' ? 'quality' : 'size' })}
                    className="!w-auto !py-1.5 !text-[11px]"
                    variant="ghost"
                    ariaLabel="清晰度上游参数"
                    options={[
                      { value: 'size', label: 'size 宽高' },
                      { value: 'quality', label: 'quality 档位' },
                    ]}
                  />
                </div>
              </div>
              <div className="space-y-2">
                {IMAGE_TIER_PRESETS.map((preset) => {
                  const tier = findTier(formTierConfig, preset.key);
                  return (
                    <div key={preset.key} className="flex flex-wrap items-center gap-3">
                      <label className="flex min-w-[120px] items-center gap-2 text-[11px] text-ink-700">
                        <input
                          type="checkbox"
                          checked={!!tier}
                          onChange={(e) => toggleTier(preset.key, e.target.checked)}
                          className="accent-ink-900"
                        />
                        {preset.label}
                        <span className="num text-ink-400">长边 {preset.longEdge}px</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-ink-400">¥</span>
                        <input
                          type="number"
                          min="0"
                          step="0.0001"
                          className="field !w-28 !py-1.5 !text-[11px]"
                          value={tier?.price ?? ''}
                          disabled={!tier}
                          placeholder="每张价格"
                          onChange={(e) => setTierPrice(preset.key, Number(e.target.value))}
                          aria-label={`${preset.label} 每张价格`}
                        />
                        <span className="text-[11px] text-ink-400">/ 张</span>
                      </div>
                      {formTierConfig.mode === 'quality' && tier ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-ink-400">厂商参数</span>
                          <input
                            className="field !w-32 !py-1.5 !text-[11px]"
                            value={tier.upstream ?? ''}
                            placeholder={`默认 ${preset.label}`}
                            onChange={(e) => setTierUpstream(preset.key, e.target.value)}
                            aria-label={`${preset.label} 厂商 quality 参数`}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
                只勾选该模型真实支持的档位；价格必须大于 0。未勾选的档位不会出现在封面弹窗，服务端也会拒绝。
                保存后「每张价」自动取最低档，用于旧列表展示，实际计费按所选档位。
                {formTierConfig.mode === 'quality'
                  ? '「厂商参数」是该档位发给上游的 quality 值（如 high / 2k / hd），留空则回退为档位名。'
                  : ''}
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                ['price_in', form.price_unit === 'per_image' ? '每张价（元）' : '输入价（元 / 1M tokens）'],
                ['price_out', form.price_unit === 'per_image' ? '输出价（图片留 0）' : '输出价（元 / 1M tokens）'],
                ['image_tokens', '每张估算 tokens（按 token 报价的图片模型必填）'],
              ].map(([key, label]) => (
                <div key={key}>
                  <label className="label">{label}</label>
                  <input
                    type="number"
                    step="0.0001"
                    className="field"
                    value={(form as any)[key] ?? 0}
                    onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">API Base（留空使用默认端点）</label>
              <input className="field font-mono !text-[11px]" value={form.api_base || ''} onChange={(e) => setForm({ ...form, api_base: e.target.value })} placeholder={PROVIDER_BASES[form.provider]} />
            </div>
            <div>
              <label className="label">API Key（加密存储，仅网关读取）</label>
              <input type="password" className="field font-mono !text-[11px]" value={form.api_key || ''} onChange={(e) => setForm({ ...form, api_key: e.target.value })} placeholder={editing?.has_key ? '已配置 · 留空保持不变' : 'sk-...'} />
            </div>
          </div>
          <div className="rounded-xl bg-white/55 p-3 hairline">
            <p className="mb-2 text-[10px] font-medium text-ink-700">能力与参数（不按模型名猜测）</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label">上游能力标记</label>
                <input
                  className="field font-mono !text-[10.5px]"
                  value={(() => {
                    try {
                      const arr = JSON.parse(form.capabilities || '[]');
                      return Array.isArray(arr) ? arr.join(', ') : '';
                    } catch {
                      return '';
                    }
                  })()}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      capabilities: JSON.stringify(
                        e.target.value.split(',').map((x) => x.trim()).filter(Boolean)
                      ),
                    })
                  }
                  placeholder="text, vision"
                />
              </div>
              <div>
                <label className="label">temperature</label>
                <ChipGroup
                  options={[
                    { value: '1', label: '支持' },
                    { value: '0', label: '不支持（推理模型）' },
                  ]}
                  value={form.supports_temperature ? '1' : '0'}
                  onChange={(v) => setForm({ ...form, supports_temperature: v === '1' ? 1 : 0 })}
                  ariaLabel="是否支持 temperature"
                />
              </div>
              <div>
                <label className="label">输出长度字段</label>
                <Select
                  value={form.token_field}
                  onChange={(v) => setForm({ ...form, token_field: v })}
                  ariaLabel="输出长度字段"
                  options={[
                    { value: 'max_tokens', label: 'max_tokens' },
                    { value: 'max_completion_tokens', label: 'max_completion_tokens' },
                  ]}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 rounded-xl bg-white/55 p-3 text-[10.5px] hairline">
            <label className="flex items-center gap-1.5 text-ink-600">
              <input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked ? 1 : 0 })} className="accent-ink-900" />
              启用（需已定价或已配清晰度档位）
            </label>
            {!creating && (
              <>
                <label className="flex items-center gap-1.5 text-ink-600">
                  <input type="checkbox" checked={!!form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked ? 1 : 0 })} className="accent-ink-900" />
                  设为该类默认
                </label>
                <label className="flex items-center gap-1.5 text-ink-600">
                  <input type="checkbox" checked={!!form.whitelist_only} onChange={(e) => setForm({ ...form, whitelist_only: e.target.checked ? 1 : 0 })} className="accent-ink-900" />
                  仅 VIP / 白名单
                </label>
              </>
            )}
          </div>
          <p className="text-[9.5px] leading-relaxed text-ink-400">
            价格只按填写值计费，不按模型名匹配，也不会自动填占位价。Key 只在服务端解密使用，不会回传浏览器。
          </p>
        </div>
      </Modal>

      <Modal
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        title="从上游同步模型"
        desc="逐个供应商拉取模型清单，展示新增 / 已存在 / 上游已下线差异，确认后写入。只发 GET /models，不消耗生成额度。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setSyncOpen(false)}>关闭</button>
            <button className="btn-secondary" onClick={runSync} disabled={syncing || applying}>
              {syncing ? <Loader2 size={12} className="animate-spin" /> : <CloudDownload size={12} />}
              {blocks.length ? '重新同步' : '开始同步'}
            </button>
            <button className="btn-primary" onClick={applyAll} disabled={!changeCount || syncing || applying}>
              {applying ? <Loader2 size={12} className="animate-spin" /> : null} 确认写入 {changeCount} 项
            </button>
          </>
        }
      >
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          {!blocks.length && !syncing ? (
            <div className="rounded-xl bg-white/55 p-4 text-[10.5px] leading-relaxed text-ink-500 hairline">
              <p>点击「开始同步」后，会按库里已配置的供应商逐个拉取模型，Key 从加密配置中读取。</p>
              {Object.keys(syncStates).length ? (
                <ul className="mt-2 space-y-1 text-[9.5px] text-ink-400">
                  {Object.entries(syncStates).map(([k, v]) => (
                    <li key={k}>
                      {k.replace('model_sync:', '')} · 上次 {v.at} · {v.ok ? '成功' : '失败'} · {v.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[9.5px] text-ink-400">还没有同步记录。</p>
              )}
            </div>
          ) : null}

          {syncing ? (
            <div className="flex items-center gap-2 rounded-xl bg-white/55 p-4 text-[10.5px] text-ink-500 hairline">
              <Loader2 size={14} className="animate-spin" /> 正在逐个供应商拉取模型清单…
            </div>
          ) : null}

          {blocks.map((b, idx) => (
            <div key={`${b.provider}-${b.apiBase}`} className="rounded-xl border border-ink-900/[0.07] p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-medium text-ink-800">{b.label}</p>
                <Badge className={cn('!px-1.5 !py-0 !text-[8px]', b.ok ? '' : '!bg-seal-50 !text-seal-600')}>{b.ok ? '成功' : '失败'}</Badge>
                <span className="text-[9px] text-ink-400">{b.at}</span>
                <span className="text-[9px] text-ink-400">{b.message}</span>
              </div>
              {!b.ok ? (
                <p className="rounded-lg bg-seal-50/60 px-2 py-1.5 text-[10px] text-seal-700">{b.message}</p>
              ) : (
                <div className="space-y-2">
                  {b.added.length ? (
                    <div>
                      <p className="mb-1 text-[9.5px] font-medium text-ink-500">新增 {b.added.length}</p>
                      <div className="max-h-44 space-y-1 overflow-y-auto">
                        {b.added.map((m, mi) => (
                          <div key={m.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-ink-900/[0.03]">
                            <input
                              type="checkbox"
                              checked={m.checked}
                              onChange={(e) => patchBlock(idx, (nb) => ({ ...nb, added: nb.added.map((x, i) => (i === mi ? { ...x, checked: e.target.checked } : x)) }))}
                              className="accent-ink-900"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-mono text-[10px] text-ink-800">{m.id}</p>
                              <p className="truncate text-[8.5px] text-ink-400" title={m.reason}>
                                {m.reason}
                              </p>
                            </div>
                            <ChipGroup
                              className="shrink-0"
                              options={KIND_OPTIONS}
                              value={m.kind}
                              onChange={(v) => patchBlock(idx, (nb) => ({ ...nb, added: nb.added.map((x, i) => (i === mi ? { ...x, kind: v } : x)) }))}
                              ariaLabel={`${m.id} 类型`}
                            />
                            <input
                              className="field !w-32 !py-1 !text-[10px]"
                              value={m.label}
                              onChange={(e) => patchBlock(idx, (nb) => ({ ...nb, added: nb.added.map((x, i) => (i === mi ? { ...x, label: e.target.value } : x)) }))}
                              placeholder="显示名称"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {b.existing.filter((m) => m.recoverable).length ? (
                    <div>
                      <p className="mb-1 text-[9.5px] font-medium text-ink-500">上游恢复的已下线模型</p>
                      {b.existing.filter((m) => m.recoverable).map((m) => (
                        <label key={m.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-[10px] text-ink-600 hover:bg-ink-900/[0.03]">
                          <input
                            type="checkbox"
                            checked={m.restore}
                            onChange={(e) => patchBlock(idx, (nb) => ({ ...nb, existing: nb.existing.map((x) => (x.id === m.id ? { ...x, restore: e.target.checked } : x)) }))}
                            className="accent-ink-900"
                          />
                          <span className="font-mono text-ink-800">{m.modelId}</span>
                          <span className="text-ink-400">{m.label}</span>
                          <Badge className="!px-1.5 !py-0 !text-[8px]">恢复为待配置</Badge>
                        </label>
                      ))}
                    </div>
                  ) : null}

                  {b.missing.length ? (
                    <div>
                      <p className="mb-1 text-[9.5px] font-medium text-ink-500">上游已下线 {b.missing.length}（默认不自动删除）</p>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {b.missing.map((m, mi) => (
                          <label key={m.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-[10px] text-ink-600 hover:bg-ink-900/[0.03]">
                            <input
                              type="checkbox"
                              checked={m.checked}
                              onChange={(e) => patchBlock(idx, (nb) => ({ ...nb, missing: nb.missing.map((x, i) => (i === mi ? { ...x, checked: e.target.checked } : x)) }))}
                              className="accent-ink-900"
                            />
                            <span className="font-mono text-ink-800">{m.model_id}</span>
                            <span className="min-w-0 flex-1 truncate text-ink-400">{m.label}</span>
                            <Badge className="!px-1.5 !py-0 !text-[8px]">{m.source === 'sync' ? '同步接入' : '手动接入'}</Badge>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {!b.added.length && !b.missing.length && !b.existing.some((m) => m.recoverable) ? (
                    <p className="text-[9.5px] text-ink-400">上游清单与本地一致，已存在 {b.existing.length} 个。</p>
                  ) : null}
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}

function ModelSection({
  title,
  desc,
  models,
  empty,
  onEdit,
  onEnable,
  onRetire,
  onRestore,
  onProbe,
  probingId,
}: {
  title: string;
  desc: string;
  models: any[];
  empty: string;
  onEdit: (m: any) => void;
  onEnable?: (m: any) => void;
  onRetire?: (m: any) => void;
  onRestore?: (m: any) => void;
  onProbe?: (m: any) => void;
  probingId?: number | null;
}) {
  return (
    <section className="mt-3 rounded-xl border border-ink-900/[0.07]">
      <header className="flex flex-wrap items-baseline justify-between gap-2 bg-ink-900/[0.03] px-3 py-2">
        <div>
          <h3 className="text-[11px] font-medium text-ink-800">
            {title} <span className="text-[9px] font-normal text-ink-400">{models.length}</span>
          </h3>
          <p className="text-[9px] text-ink-400">{desc}</p>
        </div>
        {title === '已启用' ? (
          <span className="text-[8.5px] text-ink-400">默认 / 白名单在编辑中调整</span>
        ) : null}
      </header>
      {!models.length ? (
        <p className="px-3 py-3 text-[10px] text-ink-400">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-[10.5px]">
            <thead className="text-[9px] uppercase tracking-wide text-ink-400">
              <tr className="border-t border-ink-900/[0.05]">
                <th className="px-3 py-1.5 font-medium">模型</th>
                <th className="px-2 py-1.5 font-medium">类型</th>
                <th className="px-2 py-1.5 font-medium">可用性</th>
                <th className="px-2 py-1.5 font-medium">价格</th>
                <th className="px-2 py-1.5 font-medium">来源</th>
                <th className="px-3 py-1.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id} className="border-t border-ink-900/[0.05]">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-ink-800">{m.label}</span>
                      {m.has_key ? <span title="已配置 Key"><KeyRound size={9} className="text-jade-500" /></span> : null}
                      {m.is_default ? <Badge className="!px-1.5 !py-0 !text-[8px]">默认</Badge> : null}
                    </div>
                    <p className="font-mono text-[8.5px] text-ink-400">{m.model_id}</p>
                  </td>
                  <td className="px-2 py-2">
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[8.5px]',
                        m.kind === 'image'
                          ? 'bg-jade-50 text-jade-700'
                          : m.kind === 'unsupported' || m.kind === 'legacy'
                            ? 'bg-ink-900/[0.06] text-ink-400'
                            : 'bg-ink-900/[0.05] text-ink-600'
                      )}
                    >
                      {kindLabel(m.kind)}
                    </span>
                  </td>
                  <td className="px-2 py-2">
                    {m.kind === 'text' ? (
                      <div>
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0.5 text-[8.5px]',
                            modelAvailability(m) === 'verified'
                              ? 'bg-jade-50 text-jade-700'
                              : modelAvailability(m) === 'failed'
                                ? 'bg-seal-50 text-seal-600'
                                : 'bg-ink-900/[0.05] text-ink-400'
                          )}
                          title={m.probe_error || m.probe_at || '尚未探测'}
                        >
                          {availabilityLabel(modelAvailability(m))}
                        </span>
                        {m.probe_at ? <p className="mt-0.5 text-[8px] text-ink-300">{m.probe_at}</p> : null}
                      </div>
                    ) : (
                      <span className="text-[9px] text-ink-300">—</span>
                    )}
                  </td>
                  <td className={cn('num px-2 py-2', m.price_in > 0 ? 'text-ink-500' : 'text-seal-600')}>{priceText(m)}</td>
                  <td className="px-2 py-2 text-[9px] text-ink-400">{m.source === 'sync' ? '上游同步' : '手动'}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-2">
                      {m.kind === 'text' && onProbe ? (
                        <button
                          onClick={() => onProbe(m)}
                          disabled={probingId === m.id}
                          className="text-[9.5px] text-ink-400 hover:text-ink-800 disabled:opacity-50"
                          title="发送一次极短补全请求，检测 Key / Base / 模型 ID / 额度是否可用"
                        >
                          {probingId === m.id ? (
                            <Loader2 size={10} className="mr-0.5 inline animate-spin" />
                          ) : (
                            <Activity size={10} className="mr-0.5 inline" />
                          )}
                          探测
                        </button>
                      ) : null}
                      <button onClick={() => onEdit(m)} className="text-[9.5px] text-ink-400 hover:text-ink-800">
                        <Pencil size={10} className="mr-0.5 inline" />编辑
                      </button>
                      {onRestore ? (
                        <button onClick={() => onRestore(m)} className="text-[9.5px] text-ink-400 hover:text-ink-800">
                          <RotateCcw size={10} className="mr-0.5 inline" />恢复
                        </button>
                      ) : onEnable && onRetire ? (
                        <>
                          <button
                            onClick={() => onEnable(m)}
                            className={cn('text-[9.5px]', m.enabled ? 'text-jade-600 hover:text-jade-700' : 'text-ink-400 hover:text-ink-800')}
                          >
                            {m.enabled ? <CheckCircle2 size={10} className="mr-0.5 inline" /> : null}
                            {m.enabled ? '停用' : '启用'}
                          </button>
                          <button onClick={() => onRetire(m)} className="text-[9.5px] text-ink-400 hover:text-seal-600">
                            <ArrowDown size={10} className="mr-0.5 inline" />下线
                          </button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
