'use client';

import { useEffect, useState, useTransition } from 'react';
import { AlertTriangle, Archive, CheckCircle2, Download, Info, Loader2, Package, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, timeAgo } from '@/lib/utils';
import { buildPackAction, deletePackAction, packChecksAction, packDetailAction, restorePackAction } from '@/lib/actions/delivery';
import type { PackCheck } from '@/lib/publish-pack';

interface PackRow {
  id: number;
  version: number;
  label: string;
  chapter_count: number;
  word_count: number;
  status: string;
  created_at: string;
  note: string;
}

/**
 * 一键出版包（方案 6.42.8）。
 *
 * 只产出可导出的本地包，不替用户发布到外部平台；新包只新增版本，不覆盖正文。
 */
export function PublishPackPanel({ workId, canEdit }: { workId: number; canEdit: boolean }) {
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [loading, setLoading] = useState(true);
  const [checks, setChecks] = useState<PackCheck[]>([]);
  const [packs, setPacks] = useState<PackRow[]>([]);
  const [detail, setDetail] = useState<null | {
    pack: PackRow & { manifest: string };
    diff: { changed: string[]; added: number; removed: number } | null;
  }>(null);

  const load = () =>
    start(async () => {
      const res = await packChecksAction(workId);
      if (res.ok) {
        setChecks(res.checks);
        setPacks(res.packs as PackRow[]);
      }
      setLoading(false);
    });

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId]);

  const errors = checks.filter((c) => c.level === 'error');
  const warns = checks.filter((c) => c.level === 'warn');
  const infos = checks.filter((c) => c.level === 'info');

  const build = () =>
    start(async () => {
      const res = await buildPackAction(workId);
      if (res.ok) {
        toast(`已生成出版包 v${res.version}`, 'success');
        await load();
      } else toast(res.error || '生成失败', 'error');
    });

  const open = (id: number) =>
    start(async () => {
      const res = await packDetailAction(workId, id);
      if (res.ok) setDetail({ pack: res.pack as any, diff: res.diff });
      else toast(res.error || '读取失败', 'error');
    });

  return (
    <Card>
      <SectionHeading
        title="一键出版包"
        desc="把完稿检查、正文清单、宣传素材和多格式导出说明冻成一个可回滚的版本。不会替你发布到任何平台，也不覆盖正文。"
        action={
          canEdit ? (
            <button onClick={build} disabled={pending || errors.length > 0} className="btn-primary !px-3 !py-1.5 !text-[10.5px]" title={errors.length ? '先修掉阻断项' : ''}>
              {pending ? <Loader2 size={10} className="animate-spin" /> : <Package size={10} />} 生成出版包
            </button>
          ) : (
            <Badge tone="default">只读成员可查看</Badge>
          )
        }
      />

      {loading ? (
        <p className="flex items-center gap-1.5 text-[10px] text-ink-400">
          <Loader2 size={10} className="animate-spin" /> 正在做完稿检查…
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={errors.length ? 'red' : 'green'}>{errors.length ? `${errors.length} 个阻断` : '无阻断项'}</Badge>
            {warns.length > 0 && <Badge tone="amber">{warns.length} 个提醒</Badge>}
            {infos.length > 0 && <Badge tone="default">{infos.length} 个提示</Badge>}
            <span className="text-[9px] text-ink-400">共 {packs.length} 个历史出版包</span>
          </div>

          {checks.length > 0 && (
            <div className="mt-2 space-y-1">
              {checks.map((c, i) => (
                <div key={`${c.code}-${i}`} className="flex items-start gap-2 rounded-lg border border-ink-900/[0.07] bg-white/60 px-2.5 py-1.5">
                  <span
                    className={cn(
                      'mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px]',
                      c.level === 'error'
                        ? 'bg-seal-50 text-seal-600'
                        : c.level === 'warn'
                          ? 'bg-[#fbf3e4] text-[#8a6417]'
                          : 'bg-ink-900/[0.05] text-ink-500'
                    )}
                  >
                    {c.level === 'error' ? '阻断' : c.level === 'warn' ? '提醒' : '提示'}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[10px] font-medium text-ink-800">{c.title}</span>
                    <span className="mt-0.5 block text-[9px] leading-relaxed text-ink-500">{c.detail}</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          {errors.length > 0 && (
            <p className="mt-2 flex items-start gap-1 text-[9px] leading-relaxed text-seal-600">
              <AlertTriangle size={9} className="mt-0.5 shrink-0" /> 有阻断项时不能冻结出版包：出版包代表一次正式交付，残稿不该被打包。
            </p>
          )}

          {packs.length > 0 && (
            <div className="mt-3 border-t border-ink-900/[0.06] pt-2.5">
              <p className="mb-1.5 text-[9.5px] font-semibold text-ink-600">出版包版本</p>
              <div className="space-y-1">
                {packs.map((p) => (
                  <div
                    key={p.id}
                    className={cn(
                      'flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5',
                      p.status === 'frozen' ? 'border-jade-200 bg-jade-50/40' : 'border-ink-900/[0.06] bg-white/50'
                    )}
                  >
                    <span className="num shrink-0 rounded-full bg-ink-900/[0.06] px-1.5 text-[9px] text-ink-700">v{p.version}</span>
                    <span className="min-w-0 flex-1 truncate text-[9.5px] text-ink-700">{p.label}</span>
                    <span className="shrink-0 text-[9px] text-ink-400">
                      {p.chapter_count} 章 / {fmt(p.word_count)} 字
                    </span>
                    {p.status === 'frozen' ? (
                      <Badge tone="green" className="!px-1.5 !py-0 !text-[8.5px]">
                        <CheckCircle2 size={8} /> 当前交付
                      </Badge>
                    ) : (
                      <Badge tone="default" className="!px-1.5 !py-0 !text-[8.5px]">
                        已被替换
                      </Badge>
                    )}
                    <span className="shrink-0 text-[8.5px] text-ink-300">{timeAgo(p.created_at)}</span>
                    <button onClick={() => open(p.id)} className="shrink-0 text-[9px] text-ink-400 hover:text-ink-800">
                      <Archive size={9} className="mr-0.5 inline" />
                      清单
                    </button>
                    {canEdit && p.status !== 'frozen' && (
                      <>
                        <ConfirmButton
                          onConfirm={() =>
                            start(async () => {
                              const res = await restorePackAction(workId, p.id);
                              if (res.ok) {
                                toast(`已回滚到 v${p.version}`, 'success');
                                await load();
                              } else toast(res.error || '回滚失败', 'error');
                            })
                          }
                          confirmText="回滚？"
                          title={`回滚到 v${p.version}？`}
                          desc="只切换当前交付版本，不会修改正文内容。"
                          className="shrink-0 text-[9px] text-ink-400 hover:text-ink-800"
                        >
                          <RotateCcw size={9} className="mr-0.5 inline" />
                          回滚
                        </ConfirmButton>
                        <ConfirmButton
                          onConfirm={() =>
                            start(async () => {
                              const res = await deletePackAction(workId, p.id);
                              if (res.ok) {
                                toast('旧版本已删除', 'success');
                                await load();
                              } else toast(res.error || '删除失败', 'error');
                            })
                          }
                          confirmText="删除？"
                          title="删除这个旧版本？"
                          desc="只删除快照记录，正文不受影响。"
                          className="shrink-0 text-[9px] text-ink-300 hover:text-seal-500"
                        >
                          <Trash2 size={9} />
                        </ConfirmButton>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail && (
            <div className="mt-2.5 rounded-xl border border-ink-900/[0.07] bg-white/70 p-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold text-ink-700">
                  v{detail.pack.version} 清单
                  {detail.diff && (
                    <span className="ml-1 font-normal text-ink-400">
                      · 与当前正文相比{detail.diff.changed.length ? `有 ${detail.diff.changed.length} 处变化` : '无变化'}
                      {detail.diff.removed ? `，少了 ${detail.diff.removed} 章` : ''}
                    </span>
                  )}
                </p>
                <button onClick={() => setDetail(null)} className="text-[9px] text-ink-400 hover:text-ink-700">
                  收起
                </button>
              </div>
              {detail.diff && detail.diff.changed.length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {detail.diff.changed.slice(0, 8).map((c, i) => (
                    <li key={i} className="text-[9px] text-ink-500">
                      · {c}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1.5 flex items-center gap-1 text-[9px] text-ink-400">
                <Download size={8} /> 导出格式：TXT / Markdown / Word / PDF / EPUB / 剧本，在「发布导出」下方选择。
              </p>
            </div>
          )}

          <p className="mt-2 flex items-start gap-1 text-[8.5px] leading-relaxed text-ink-400">
            <Info size={9} className="mt-0.5 shrink-0" />
            出版包只做本地打包与版本冻结，不会自动上传到任何平台；导出后由你自己决定投哪里。
          </p>
        </>
      )}
    </Card>
  );
}
