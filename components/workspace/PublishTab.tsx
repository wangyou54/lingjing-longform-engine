'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Save,
  Loader2,
  Download,
  CheckCircle2,
  XCircle,
  Copy,
  ArrowRight,
  BookOpen,
  Smartphone,
  FileText,
  Package,
  Palette,
  Settings2,
  MessageSquare,
  ThumbsUp,
  ThumbsDown,
  Trash2,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { resolveBookPlan, wordLabel } from '@/lib/plan';
import { updateWork } from '@/lib/actions/work';
import { deleteFeedback, importFeedback } from '@/lib/actions/feedback';
import { Badge, Card, SectionHeading, Progress } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, countWords, coverStyle, fmt, parseJSON, timeAgo } from '@/lib/utils';

const PLATFORM_REF: Record<string, { words: string; opening: string; rhythm: string }> = {
  起点中文网: { words: '单章 2500—4000 字，重要章节可到 5000', opening: '第一章 3000 字内抛出核心冲突或金手指，前 3 章完成第一次小高潮', rhythm: '日更 4000—6000 字，每章结尾挂钩，每 3—5 章一个小高潮' },
  番茄小说: { words: '单章 2000—3000 字，移动端分段更短', opening: '前 600 字必须进入冲突，开头不写环境与大段设定', rhythm: '高频更新，强钩子，每章至少一次情绪或信息推进' },
  晋江文学城: { words: '单章 3000—5000 字，允许更长', opening: '第一章立住人物关系与情绪基调，文案与标签同样重要', rhythm: '文风与人物弧线优先，卷末集中兑现情感承诺' },
};

export default function PublishTab({ data }: { data: WorkspaceData }) {
  const { work, assets, feedback, golden, stats, chapters, summaries, foreshadowings } = data;
  const canManage = !!data.canManageMembers;
  const [fbText, setFbText] = useState('');
  const [fbSource, setFbSource] = useState('起点评论');
  const fbStats = {
    praise: feedback.filter((f) => f.sentiment === 'praise').length,
    complain: feedback.filter((f) => f.sentiment === 'complain').length,
    chapters: new Set(feedback.map((f) => f.chapter_idx).filter((n): n is number => !!n)).size,
  };
  const [form, setForm] = useState({
    title: work.title,
    synopsis: work.synopsis,
    reader_profile: work.reader_profile,
    platform: work.platform,
    total_words: work.total_words || 600000,
    chapter_words: work.chapter_words,
    pov: work.pov,
    tone: work.tone,
    cover_style: work.cover_style,
    status: work.status,
  });
  const [pending, start] = useTransition();
  const [exporting, setExporting] = useState<string | null>(null);
  const { toast } = useToast();
  const router = useRouter();
  const c = coverStyle(form.cover_style);
  const titleAssets = assets.filter((a) => a.kind === 'title');
  const synopsisAssets = assets.filter((a) => a.kind === 'synopsis');
  const coverAssets = assets.filter((a) => a.kind === 'cover');
  const platform = PLATFORM_REF[form.platform] || PLATFORM_REF['起点中文网'];
  const published = summaries.filter((s) => s.confirmed === 1).length;
  const buffer = Math.max(0, stats.finalChapters - published);
  const pendingSummary = chapters.filter(
    (ch) => ch.has_body && !summaries.some((s) => s.chapter_id === ch.id && s.confirmed === 1)
  );

  // 发布检查单：把散落在黄金三章、记忆库、写作统计里的判断汇总成一页
  const writtenChapters = chapters.filter((c) => c.word_count > 0);
  const avgWords = writtenChapters.length
    ? Math.round(writtenChapters.reduce((s, c) => s + c.word_count, 0) / writtenChapters.length)
    : 0;
  const targetWords = work.chapter_words || 3000;
  const wordsInRange = writtenChapters.length > 0 && Math.abs(avgWords - targetWords) <= targetWords * 0.3;
  const latestIdx = Math.max(0, ...chapters.map((c) => c.idx));
  const overdueForeshadow = foreshadowings.filter((f) => f.status === 'pending' && f.due_chapter <= latestIdx);

  const checklist: { title: string; pass: boolean; detail: string; tab?: string }[] = [
    ...golden.map((g) => ({ title: g.title, pass: g.pass, detail: g.detail, tab: undefined })),
    {
      title: '章节摘要已确认回写',
      pass: pendingSummary.length === 0 && chapters.length > 0,
      detail: !chapters.length
        ? '还没有章节'
        : pendingSummary.length
          ? `${pendingSummary.length} 章正文还没确认摘要，记忆库会缺这几章`
          : '全部章节摘要已确认',
      tab: 'memory',
    },
    {
      title: '单章字数贴合平台节奏',
      pass: wordsInRange,
      detail: writtenChapters.length
        ? `章均 ${fmt(avgWords)} 字 / 目标 ${fmt(targetWords)} 字${wordsInRange ? '' : '，偏离超过 30%'}`
        : '还没有可统计的正文',
      tab: 'stats',
    },
    {
      title: '没有超期未收的伏笔',
      pass: overdueForeshadow.length === 0,
      detail: overdueForeshadow.length
        ? `${overdueForeshadow.length} 条伏笔已过计划回收章：${overdueForeshadow.map((f) => f.title).slice(0, 3).join('、')}`
        : '伏笔状态干净',
      tab: 'memory',
    },
  ];
  const passedCount = checklist.filter((c) => c.pass).length;

  const save = () =>
    start(async () => {
      const res = await updateWork(work.id, form);
      if (res.ok) {
        toast('作品设置已保存，后续生成将带入新设定', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制', 'success');
    } catch {
      toast('剪贴板不可用，请手动选中复制', 'error');
    }
  };

  const importFb = () =>
    start(async () => {
      const res = await importFeedback(work.id, fbText, fbSource);
      if (res.ok) {
        toast(`已导入 ${res.count} 条读者反馈`, 'success');
        setFbText('');
        router.refresh();
      } else toast(res.error || '导入失败', 'error');
    });

  const removeFb = (id: number) =>
    start(async () => {
      const res = await deleteFeedback(id);
      if (res.ok) {
        toast('已删除该条反馈', 'success');
        router.refresh();
      } else toast(res.error || '删除失败', 'error');
    });

  const downloadFormat = async (format: 'epub' | 'pdf') => {
    setExporting(format);
    try {
      const res = await fetch(`/api/export/${work.id}?format=${format}`);
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 160);
        throw new Error(detail || '导出失败');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${work.title}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast(`${format.toUpperCase()} 已生成并开始下载`, 'success');
      router.refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : '导出失败', 'error');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <Card>
          <SectionHeading
            title="发布前检查单"
            desc="黄金三章、摘要回写、字数节奏与伏笔状态汇总成一页。未通过项可直接跳去处理。"
            action={
              <Badge tone={passedCount === checklist.length ? 'green' : 'amber'}>
                {passedCount} / {checklist.length} 项通过
              </Badge>
            }
          />
          <Progress value={passedCount} max={checklist.length} className="mb-3" />
          <div className="space-y-2">
            {checklist.map((item) => (
              <div key={item.title} className="flex items-center gap-2.5 rounded-xl bg-white/55 px-3 py-2.5 hairline">
                {item.pass ? <CheckCircle2 size={14} className="shrink-0 text-jade-500" /> : <XCircle size={14} className="shrink-0 text-seal-400" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-ink-700">{item.title}</p>
                  <p className="text-[9px] leading-relaxed text-ink-400">{item.detail}</p>
                </div>
                {!item.pass && item.tab && (
                  <Link
                    href={`/app/works/${work.id}?tab=${item.tab}`}
                    className="shrink-0 rounded-full bg-white/85 px-2 py-1 text-[8.5px] text-ink-600 hairline hover:bg-white"
                  >
                    去处理
                  </Link>
                )}
                <Badge tone={item.pass ? 'green' : 'amber'} className="!px-2 !py-0.5 !text-[8.5px]">{item.pass ? '已通过' : '待处理'}</Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <SectionHeading title="平台适配参考" desc="不同平台的章节字数、开头节奏与更新策略。只做参考，不自动发布。" />
          <div className="grid gap-2.5 sm:grid-cols-3">
            {Object.entries(PLATFORM_REF).map(([name, ref]) => (
              <div key={name} className={cn('rounded-xl p-3.5', form.platform === name ? 'bg-ink-900 text-white' : 'bg-white/55 hairline')}>
                <div className="flex items-center justify-between">
                  <p className={cn('text-[11.5px] font-medium', form.platform === name ? 'text-white' : 'text-ink-800')}>{name}</p>
                  {form.platform === name && <span className="text-[8px] text-white/40">当前</span>}
                </div>
                <p className={cn('mt-2 text-[9px] leading-relaxed', form.platform === name ? 'text-white/55' : 'text-ink-400')}>{ref.words}</p>
                <p className={cn('mt-1.5 text-[9px] leading-relaxed', form.platform === name ? 'text-white/55' : 'text-ink-400')}>{ref.opening}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[9.5px] leading-relaxed text-ink-500">
            当前平台节奏：<span className="text-ink-700">{platform.rhythm}</span>
          </p>
        </Card>

        <Card>
          <SectionHeading
            title="读者反馈"
            desc="从平台评论区粘贴导入，一行一条。用“第12章 / #12”定位章节，[赞] / [批] 标记情绪。"
            action={<Badge tone={fbStats.complain ? 'red' : feedback.length ? 'green' : 'default'}>{feedback.length} 条已导入</Badge>}
          />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['总反馈', `${feedback.length} 条`, MessageSquare],
              ['好评', `${fbStats.praise} 条`, ThumbsUp],
              ['差评', `${fbStats.complain} 条`, ThumbsDown],
              ['涉及章节', `${fbStats.chapters} 章`, BookOpen],
            ].map(([label, value, Icon]: any) => (
              <div key={label} className="flex items-center gap-2 rounded-xl bg-white/55 px-3 py-2.5 hairline">
                <Icon size={13} className="text-ink-400" />
                <div>
                  <p className="text-[8.5px] text-ink-400">{label}</p>
                  <p className="num text-[12px] text-ink-800">{value}</p>
                </div>
              </div>
            ))}
          </div>
          <textarea
            className="field-area mt-3 min-h-[110px] !text-[11px]"
            value={fbText}
            onChange={(e) => setFbText(e.target.value)}
            placeholder={'第3章 节奏太慢，差点弃书   [批]\n第5章 雾中反转看得很上头   [赞]\n#7 主角动机终于立住了'}
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <select className="field !w-auto !py-1.5 !text-[11px]" value={fbSource} onChange={(e) => setFbSource(e.target.value)}>
              {['起点评论', '番茄评论', '晋江评论', '贴吧 / 微博', '手动整理'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <button onClick={importFb} disabled={pending || !fbText.trim()} className="btn-secondary !py-2 !text-[11.5px]">
              {pending ? <Loader2 size={12} className="animate-spin" /> : <MessageSquare size={12} />} 导入反馈
            </button>
          </div>
          <div className="mt-3 max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
            {feedback.slice(0, 8).map((f) => (
              <div key={f.id} className="flex items-start gap-2 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                {f.sentiment === 'praise' ? (
                  <ThumbsUp size={11} className="mt-0.5 shrink-0 text-jade-500" />
                ) : f.sentiment === 'complain' ? (
                  <ThumbsDown size={11} className="mt-0.5 shrink-0 text-seal-500" />
                ) : (
                  <MessageSquare size={11} className="mt-0.5 shrink-0 text-ink-300" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] leading-relaxed text-ink-600">{f.content}</p>
                  <p className="mt-0.5 text-[8.5px] text-ink-400">
                    {f.chapter_idx ? `第 ${f.chapter_idx} 章 · ` : ''}
                    {f.source} · {timeAgo(f.created_at)}
                  </p>
                </div>
                <button onClick={() => removeFb(f.id)} disabled={pending} className="shrink-0 text-ink-300 transition hover:text-seal-500" aria-label="删除反馈">
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
            {!feedback.length && <p className="py-4 text-center text-[10.5px] text-ink-400">还没有反馈。导入后可对照章节复盘。</p>}
          </div>
        </Card>

        <Card>
          <SectionHeading title="导出与存稿" desc="支持纯文本 / Markdown / Word / EPUB / PDF 合稿，也可按章切分打包为 ZIP。定稿正文优先，缺定稿时用草稿。" />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-white/55 p-4 hairline">
              <div className="flex items-center gap-2">
                <FileText size={14} className="text-ink-500" />
                <p className="text-[11.5px] font-medium text-ink-800">合稿导出</p>
              </div>
              <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">带章节标题的整本合稿，可直接交给平台或排版工具。超出当前平台单章上限的长章会按段落自动切分。</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={`/api/export/${work.id}?format=txt`} className="btn-secondary flex-1 !py-2 !text-[10.5px]"><Download size={11} /> TXT</a>
                <a href={`/api/export/${work.id}?format=md`} className="btn-secondary flex-1 !py-2 !text-[10.5px]"><Download size={11} /> Markdown</a>
                <a href={`/api/export/${work.id}?format=docx`} className="btn-secondary flex-1 !py-2 !text-[10.5px]"><Download size={11} /> Word</a>
                <a href={`/api/export/${work.id}?format=split`} className="btn-secondary flex-1 !py-2 !text-[10.5px]"><Download size={11} /> 分章 ZIP</a>
                <button
                  onClick={() => downloadFormat('epub')}
                  disabled={!!exporting}
                  className="btn-secondary flex-1 !py-2 !text-[10.5px]"
                >
                  {exporting === 'epub' ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />} EPUB
                </button>
                <button
                  onClick={() => downloadFormat('pdf')}
                  disabled={!!exporting}
                  className="btn-secondary flex-1 !py-2 !text-[10.5px]"
                >
                  {exporting === 'pdf' ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />} PDF
                </button>
              </div>
              <p className="mt-2 text-[8.5px] leading-relaxed text-ink-400">EPUB 适合手机阅读器；PDF 使用本机 Chrome / Edge 无头打印，首次生成可能需要几秒。</p>
            </div>
            <div className="rounded-xl bg-white/55 p-4 hairline">
              <div className="flex items-center gap-2">
                <Package size={14} className="text-ink-500" />
                <p className="text-[11.5px] font-medium text-ink-800">存稿缓冲</p>
              </div>
              <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">保持十天到两周的存稿，避免断更。</p>
              <div className="mt-3">
                <div className="flex items-end justify-between">
                  <p className="num text-[22px] font-light text-ink-900">{buffer} <span className="text-[10px] text-ink-400">章缓冲</span></p>
                  <span className="text-[9px] text-ink-400">建议 10—14 章</span>
                </div>
                <Progress value={buffer} max={14} tone={buffer >= 10 ? 'jade' : 'seal'} className="mt-2" />
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {pendingSummary.length > 0 && (
              <p className="text-[9.5px] text-seal-500">有 {pendingSummary.length} 章尚未确认摘要，建议先完成回写再导出。</p>
            )}
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="作品设置"
            desc={canManage ? '这些设置会成为后续每一次生成的统一文风锚。' : '你是协作者：正文、记忆库与大纲都可以编辑，但作品设置只有所有者可以修改。'}
            action={
              <button onClick={save} disabled={pending || !canManage} className="btn-secondary !py-2 !text-[11.5px]">
                {pending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}保存
              </button>
            }
          />
          <fieldset disabled={!canManage} className="min-w-0 border-0 p-0">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">书名</label>
              <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div>
              <label className="label">目标平台</label>
              <select className="field" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
                {Object.keys(PLATFORM_REF).map((p) => <option key={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="label">叙述视角</label>
              <select className="field" value={form.pov} onChange={(e) => setForm({ ...form, pov: e.target.value })}>
                {['第三人称限知', '第三人称全知', '第一人称', '双线视角'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="label">情绪基调</label>
              <select className="field" value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })}>
                {['冷峻克制', '悬疑压抑', '轻快明亮', '热血爽利', '温柔细腻', '荒诞黑色'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="label">全书目标字数（自定义）</label>
              <input
                type="number"
                min={10000}
                max={3000000}
                step={10000}
                className="field"
                value={form.total_words}
                onChange={(e) => setForm({ ...form, total_words: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">每章目标字数（自定义）</label>
              <input
                type="number"
                min={800}
                max={12000}
                step={100}
                className="field"
                value={form.chapter_words}
                onChange={(e) => setForm({ ...form, chapter_words: Number(e.target.value) })}
              />
              <p className="mt-1 text-[9px] text-ink-400">
                {(() => {
                  const plan = resolveBookPlan(form.total_words, form.chapter_words);
                  return `按当前设置：约 ${plan.totalChapters} 章 / ${plan.volumes} 卷，每卷约 ${plan.chapterPerVolume} 章，总目标 ${wordLabel(plan.totalWords)}字。`;
                })()}
              </p>
            </div>
            <div>
              <label className="label">封面气质</label>
              <select className="field" value={form.cover_style} onChange={(e) => setForm({ ...form, cover_style: e.target.value })}>
                {['mist', 'night', 'cinnabar', 'jade', 'ink'].map((k) => <option key={k} value={k}>{coverStyle(k).name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">作品状态</label>
              <select className="field" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {!['writing', 'paused', 'finished'].includes(form.status) && <option value={form.status}>{form.status}</option>}
                <option value="writing">连载中</option>
                <option value="paused">暂停更新</option>
                <option value="finished">已完结</option>
              </select>
            </div>
          </div>
          <div className="mt-3">
            <label className="label">作品简介</label>
            <textarea className="field-area min-h-[120px]" value={form.synopsis} onChange={(e) => setForm({ ...form, synopsis: e.target.value })} placeholder="先抛冲突，再给追读理由。不要在这里剧透结局。" />
            <p className="mt-1 text-[9px] text-ink-400">{countWords(form.synopsis)} 字</p>
          </div>
          <div className="mt-3">
            <label className="label">目标读者画像</label>
            <textarea className="field-area min-h-[60px]" value={form.reader_profile} onChange={(e) => setForm({ ...form, reader_profile: e.target.value })} />
          </div>
          </fieldset>
        </Card>
      </div>

      <aside className="space-y-4">
        <Card className="!p-4">
          <div className="relative mx-auto aspect-[3/4.2] w-[190px] overflow-hidden rounded-[7px] shadow-lift" style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}>
            <div className="absolute inset-0 opacity-25 grain" />
            <div className="flex h-full flex-col justify-between p-5">
              <p className="text-[7px] uppercase tracking-[0.22em]" style={{ color: c.ink, opacity: 0.55 }}>{work.genre}</p>
              <div>
                <p className="font-serif text-[27px] font-light leading-[1.35] tracking-[0.07em]" style={{ color: c.ink }}>{form.title}</p>
                <div className="mt-3 h-[2px] w-9" style={{ background: c.accent }} />
              </div>
              <p className="text-[8px]" style={{ color: c.ink, opacity: 0.55 }}>{work.platform}</p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between text-[9px] text-ink-400">
            <span>封面为排版资产</span>
            <Link href={`/app/works/${work.id}?tab=toolbox&tool=cover`} className="hover:text-ink-800">生成候选 <ArrowRight size={9} className="inline" /></Link>
          </div>
        </Card>

        <Card>
          <SectionHeading title="书名候选" action={<Link href={`/app/works/${work.id}?tab=toolbox`} className="text-[9.5px] text-ink-400 hover:text-ink-800">更多</Link>} />
          <div className="space-y-1.5">
            {titleAssets.slice(0, 2).map((a) => {
              const parsed = parseJSON<any[]>(a.content, []);
              return (parsed.length ? parsed : []).slice(0, 5).map((t: any, i: number) => (
                <button key={`${a.id}-${i}`} onClick={() => start(async () => { const res = await updateWork(work.id, { title: t.title }); if (res.ok) { setForm({ ...form, title: t.title }); toast('书名已切换', 'success'); router.refresh(); } })} className="flex w-full items-center justify-between rounded-lg bg-white/55 px-2.5 py-2 text-left hairline hover:bg-white">
                  <span className="text-[10.5px] text-ink-700">{t.title}</span>
                  <span className="num text-[9px] text-ink-400">{t.score}</span>
                </button>
              ));
            })}
            {!titleAssets.length && <p className="text-[10px] text-ink-400">还没有书名候选。去工具箱生成。</p>}
          </div>
        </Card>

        <Card>
          <SectionHeading title="简介资产" action={<Link href={`/app/works/${work.id}?tab=toolbox`} className="text-[9.5px] text-ink-400 hover:text-ink-800">生成</Link>} />
          <div className="space-y-2">
            {synopsisAssets.length ? synopsisAssets.slice(0, 2).map((a) => (
              <div key={a.id} className="rounded-xl bg-white/55 p-2.5 hairline">
                <p className="line-clamp-3 whitespace-pre-wrap text-[9.5px] leading-relaxed text-ink-500">{a.content}</p>
                <div className="mt-1.5 flex gap-3 text-[8.5px] text-ink-400">
                  <button onClick={() => copy(a.content)} className="hover:text-ink-700"><Copy size={8} className="mr-0.5 inline" />复制</button>
                  <button onClick={() => setForm({ ...form, synopsis: a.content })} className="hover:text-ink-700">填入设置</button>
                </div>
              </div>
            )) : <p className="text-[10px] text-ink-400">还没有简介资产。可以从黄金三章信息生成。</p>}
          </div>
        </Card>

        <Card>
          <h3 className="section-title">发布资产</h3>
          <div className="mt-2.5 space-y-1.5 text-[10px]">
            {[
              ['书名候选', titleAssets.length],
              ['简介', synopsisAssets.length],
              ['封面', coverAssets.length],
              ['读者反馈', feedback.length],
              ['其他素材', assets.length - titleAssets.length - synopsisAssets.length - coverAssets.length],
            ].map(([label, count]) => (
              <div key={label as string} className="flex justify-between">
                <span className="text-ink-400">{label}</span>
                <span className="num text-ink-700">{count}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-lg bg-ink-900/[0.03] p-2.5 text-[9px] leading-relaxed text-ink-400">
            明确不做自动公开发布。发布动作始终由作者在平台完成。
          </p>
        </Card>
      </aside>
    </div>
  );
}
