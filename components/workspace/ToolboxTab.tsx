'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Sparkles,
  Type,
  FileText,
  Image as ImageIcon,
  Wand2,
  Users,
  Layers,
  PenLine,
  Clapperboard,
  Dice5,
  ScrollText,
  Search,
  Loader2,
  Copy,
  Trash2,
  ChevronRight,
  Palette,
  Coins,
  BookOpen,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import {
  compareChapterAction,
  generateCoverCandidates,
  generateRecapAction,
  runToolAction,
  deleteAsset,
  saveAsset,
} from '@/lib/actions/tools';
import { saveChapterContentAction } from '@/lib/actions/write';
import { updateWork } from '@/lib/actions/work';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, coverStyle, fmt, parseJSON, timeAgo } from '@/lib/utils';
import { Select } from '@/components/ui/Select';
import BookDissectPanel from '@/components/workspace/BookDissectPanel';

interface ToolDef {
  key: string;
  actionKey: string;
  title: string;
  desc: string;
  icon: any;
  group: '创意' | '结构' | '包装' | '对标';
  tag: string;
  inputLabel?: string;
  placeholder?: string;
  link?: string;
  kind?: string;
  topicPrefix?: string;
}

const TOOLS: ToolDef[] = [
  { key: 'brainstorm', actionKey: 'brainstorm', title: '脑洞生成器', desc: '一句话主题发散五个可用方向，产出进备选素材。', icon: Sparkles, group: '创意', tag: '一次五版', inputLabel: '主题 / 关键词', placeholder: '例如：一个每次施术都会失去一段记忆的人' },
  { key: 'goldenfinger', actionKey: 'brainstorm', title: '金手指生成器', desc: '围绕主角处境生成金手指，强制校验与世界规则不冲突。', icon: Dice5, group: '创意', tag: '规则校验', inputLabel: '主角处境', placeholder: '例如：查案、不能暴露术法、寿数有限', topicPrefix: '为主角设计一个与世界观规则不冲突的金手指。主角处境：' },
  { key: 'names', actionKey: 'names', title: '名字生成器', desc: '按题材批量生成人名、地名、势力名，每个附短释义。', icon: Type, group: '创意', tag: '带释义', inputLabel: '关键词', placeholder: '例如：冷峻、古风、长安' },
  { key: 'entry', actionKey: 'names', title: '词条生成器', desc: '面向玄幻修真，批量产出道具、功法、法宝条目。', icon: ScrollText, group: '创意', tag: '可直接入规则库', inputLabel: '关键词', placeholder: '例如：星砂、照心术、旧铜镜', kind: '物品名' },
  { key: 'characters', actionKey: '', title: '人设生成器', desc: '按短描述生成人物初稿，仍走“骨架人定、血肉 AI 补”的审核流程。', icon: Users, group: '结构', tag: '骨架锁定', link: 'prep' },
  { key: 'world', actionKey: '', title: '世界观生成器', desc: '按关键词生成可判定规则初稿，自动按分类归位。', icon: Layers, group: '结构', tag: '条目化', link: 'prep' },
  { key: 'volume', actionKey: '', title: '大纲生成器', desc: '把梗概扩成卷级大纲，保留起止状态与核心冲突。', icon: Layers, group: '结构', tag: '三幕扩写', link: 'outline' },
  { key: 'detail', actionKey: '', title: '细纲生成器', desc: '把章节任务卡扩成逐场景细纲，保留任务类型与钩子。', icon: PenLine, group: '结构', tag: '逐场景', link: 'write' },
  { key: 'opening', actionKey: 'opening', title: '黄金开篇', desc: '专门打磨前三章，给出冲突、悬念、反差三版开头。', icon: Clapperboard, group: '结构', tag: '三版候选', inputLabel: '开篇关键词（可选）', placeholder: '例如：从一场雾中失踪案切入' },
  { key: 'titles', actionKey: 'titles', title: '书名生成器', desc: '按题材、卖点、平台风格批量产出书名，附点击吸引力评估。', icon: Type, group: '包装', tag: '带评分', inputLabel: '卖点 / 关键词', placeholder: '例如：古风悬疑、术法、旧案' },
  { key: 'cover', actionKey: '', title: '封面生成器', desc: '根据题材与书名生成三版封面候选，可多版比选。', icon: ImageIcon, group: '包装', tag: '三版样式' },
  { key: 'titleTest', actionKey: '', title: '书名测试', desc: '多个书名批量试装封面，直观看到哪个书名在封面上最好看。', icon: Palette, group: '包装', tag: '本地合成' },
  { key: 'synopsis', actionKey: 'synopsis', title: '简介生成器', desc: '按黄金三章信息生成平台简介，自动适配目标平台。', icon: FileText, group: '包装', tag: '平台适配', inputLabel: '补充信息（可选）', placeholder: '例如：主角用照心术查案，每次折寿三月' },
  { key: 'benchIdea', actionKey: 'benchmark_idea', title: '对标脑洞', desc: '拆解爆款梗概的钩子与爽点结构，再生成原创脑洞。', icon: Search, group: '对标', tag: '只学结构', inputLabel: '参考梗概', placeholder: '粘贴一个爆款脑洞的梗概' },
  { key: 'benchTitle', actionKey: 'benchmark_title', title: '对标书名', desc: '拆解爆款标题的句式与关键词模式，生成同类吸引力的新书名。', icon: Type, group: '对标', tag: '原创自查', inputLabel: '参考书名', placeholder: '粘贴一组爆款书名' },
  { key: 'benchSynopsis', actionKey: 'benchmark_synopsis', title: '对标简介', desc: '拆解热门简介的信息编排顺序与情绪节奏，重塑自己的简介。', icon: FileText, group: '对标', tag: '结构参考', inputLabel: '参考简介', placeholder: '粘贴一段热门简介' },
  { key: 'bookDissect', actionKey: '', title: 'AI 拆书', desc: '拆整本参考作品的结构、节奏、人物关系与每章叙事功能，报告按章浏览，可转成大纲或设定。', icon: BookOpen, group: '对标', tag: '整本拆解', inputLabel: '正文 / txt / docx' },
];

const GROUPS = ['创意', '结构', '包装', '对标'] as const;

/** 卡片底部「输入 → 产出」用的人话标签，避免把 tag 当产出看 */
const OUTPUT_LABEL: Record<string, string> = {
  brainstorm: '备选素材',
  goldenfinger: '金手指方案',
  names: '名字清单',
  entry: '词条条目',
  characters: '人物初稿',
  world: '规则条目',
  volume: '卷级大纲',
  detail: '逐场景细纲',
  opening: '三版开头',
  titles: '书名候选',
  cover: '三版封面',
  titleTest: '合成预览',
  synopsis: '平台简介',
  benchIdea: '原创脑洞',
  benchTitle: '新书名',
  benchSynopsis: '新简介',
  bookDissect: '拆解报告',
};
const INPUT_FALLBACK: Record<string, string> = {
  characters: '一句话人设',
  world: '题材关键词',
  volume: '故事梗概',
  detail: '章节任务卡',
  cover: '书名与题材',
  titleTest: '已有书名',
};

export default function ToolboxTab({ data, initialTool }: { data: WorkspaceData; initialTool?: string }) {
  const { work, assets } = data;
  const [active, setActive] = useState<ToolDef | null>(
    TOOLS.find((t) => t.key === initialTool && t.actionKey) || null
  );
  const [dissectOpen, setDissectOpen] = useState(initialTool === 'bookDissect');
  const [input, setInput] = useState('');
  const [nameKind, setNameKind] = useState('人名');
  const [result, setResult] = useState<{ content: string; assetId?: number; meta?: any; parsedTitles?: any[] } | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testTitles, setTestTitles] = useState(
    assets.filter((a) => a.kind === 'title').slice(0, 4).map((a) => {
      const parsed = parseJSON<any[]>(a.content, []);
      return parsed[0]?.title || a.content.slice(0, 12);
    })
  );
  const [pending, start] = useTransition();
  const [recapScope, setRecapScope] = useState<'recent' | 'all'>('recent');
  const [recapVoice, setRecapVoice] = useState<'author' | 'reader'>('author');
  const [recapContent, setRecapContent] = useState('');
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareChapter, setCompareChapter] = useState<number>(0);
  const [modelA, setModelA] = useState<number>(0);
  const [modelB, setModelB] = useState<number>(0);
  const [compareResult, setCompareResult] = useState<any>(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const { toast } = useToast();
  const router = useRouter();

  const covers = assets.filter((a) => a.kind === 'cover');
  const titleAssets = assets.filter((a) => a.kind === 'title');
  const synopsisAssets = assets.filter((a) => a.kind === 'synopsis');
  const otherAssets = assets.filter((a) => !['cover', 'title', 'synopsis'].includes(a.kind));

  /** 工具定义里 actionKey 与计费任务名不完全同名，这里只做展示用的参考价映射 */
  const toolPrice = (tool: ToolDef) => {
    if (tool.link || !tool.actionKey) return null;
    const taskKey = tool.actionKey === 'opening' ? 'golden_opening' : tool.actionKey;
    return data.taskPrices?.find((p) => p.task_key === taskKey)?.points ?? null;
  };

  const openTool = (tool: ToolDef) => {
    if (tool.link) {
      router.push(`/app/works/${work.id}?tab=${tool.link === 'write' ? 'outline' : tool.link}`);
      return;
    }
    if (tool.key === 'cover') return setCoverOpen(true);
    if (tool.key === 'titleTest') return setTestOpen(true);
    if (tool.key === 'bookDissect') return setDissectOpen(true);
    setActive(tool);
    setInput('');
    setResult(null);
  };

  const run = () =>
    start(async () => {
      if (!active) return;
      const topic = `${active.topicPrefix || ''}${input}`.trim() || work.title;
      const res = await runToolAction(work.id, active.actionKey, {
        topic,
        keyword: input,
        kind: active.kind || nameKind,
      });
      if (!res.ok) return toast(res.error || '生成失败', 'error');
      setResult({ content: res.content || '', assetId: res.assetId, meta: res.meta, parsedTitles: res.parsedTitles || undefined });
      toast(`已生成并保存到作品资产${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
      router.refresh();
    });

  const makeCovers = () =>
    start(async () => {
      const res = await generateCoverCandidates(work.id);
      if (!res.ok) return toast(res.error || '生成失败', 'error');
      toast('已生成三版封面候选', 'success');
      router.refresh();
      setCoverOpen(true);
    });

  const adoptTitle = (title: string) =>
    start(async () => {
      const res = await updateWork(work.id, { title });
      if (res.ok) {
        toast(`书名已改为《${title}》`, 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const makeRecap = () =>
    start(async () => {
      const res = await generateRecapAction(work.id, recapScope, recapVoice);
      if (!res.ok) return toast(res.error || '生成失败', 'error');
      setRecapContent(res.content || '');
      toast(`已用 ${res.chapters} 章摘要生成 · ${res.cost} 积分`, 'success');
    });

  const openCompare = () => {
    const editable = data.chapters.find((c) => c.status !== 'final') ?? data.chapters[0];
    setCompareChapter(editable?.id ?? 0);
    const ms = data.models ?? [];
    setModelA(ms[0]?.id ?? 0);
    setModelB(ms[1]?.id ?? ms[0]?.id ?? 0);
    setCompareResult(null);
    setCompareOpen(true);
  };

  const runCompare = async () => {
    if (!compareChapter || !modelA || !modelB) return toast('先选章节和两个模型', 'error');
    setCompareBusy(true);
    const res = await compareChapterAction(compareChapter, modelA, modelB);
    setCompareBusy(false);
    if (!res.ok) return toast(res.error || '对比生成失败', 'error');
    setCompareResult(res);
    toast('两版都已生成，挑一版写入草稿', 'success');
  };

  const adoptVersion = (content: string) =>
    start(async () => {
      const res = await saveChapterContentAction(compareChapter, content, false);
      if (res.ok) {
        toast('已写入草稿', 'success');
        setCompareOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  return (
    <div>
      <div className="mb-6 grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <SectionHeading
          title="前情提要"
          desc="只用已确认的章节摘要，不重读正文，成本极低。隔几天回来写时先看这个。"
          action={<Badge tone="default">复用记忆库</Badge>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={recapScope}
            onChange={(v) => setRecapScope(v as 'recent' | 'all')}
            className="!w-auto !text-[11px]"
            menuWidth={150}
            ariaLabel="提要范围"
            options={[
              { value: 'recent', label: '最近 12 章' },
              { value: 'all', label: '全书' },
            ]}
          />
          <Select
            value={recapVoice}
            onChange={(v) => setRecapVoice(v as 'author' | 'reader')}
            className="!w-auto !text-[11px]"
            menuWidth={230}
            ariaLabel="提要视角"
            options={[
              { value: 'author', label: '作者视角（我写到哪了）' },
              { value: 'reader', label: '读者视角（可直接发平台）' },
            ]}
          />
          <button onClick={makeRecap} disabled={pending} className="btn-primary !py-2 !text-[11.5px]">
            {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 生成提要
          </button>
          {recapContent && (
            <button
              onClick={() => {
                navigator.clipboard?.writeText(recapContent);
                toast('已复制提要', 'success');
              }}
              className="btn-secondary !py-2 !text-[11.5px]"
            >
              <Copy size={12} /> 复制
            </button>
          )}
        </div>
        {recapContent && (
          <pre className="mt-3 max-h-[38vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3.5 text-[11.5px] leading-[1.95] text-ink-700">
            {recapContent}
          </pre>
        )}
      </Card>

      <Card>
        <SectionHeading
          title="双模型对比生成"
          desc="同一章、同一套记忆，两个模型各出一版，挑更好的那版写入草稿。两版都不会自动覆盖正文。"
          action={
            <button onClick={openCompare} className="btn-secondary whitespace-nowrap !py-2 !text-[11.5px]">
              <Sparkles size={12} /> 开始对比
            </button>
          }
        />
        <p className="text-[10px] leading-relaxed text-ink-400">
          各按一章正文计费，两版并排展示。适合不确定哪个模型更贴合本书文风时做一次横向比较。
        </p>
      </Card>
      </div>

      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="双模型对比生成"
        desc="两版并排看，选定一版再写入草稿。生成过程约需一到两分钟。"
        width="max-w-5xl"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={String(compareChapter)}
            onChange={(v) => setCompareChapter(Number(v))}
            className="!w-auto !text-[11px]"
            menuWidth={240}
            ariaLabel="对比章节"
            options={data.chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` }))}
          />
          <Select
            value={String(modelA)}
            onChange={(v) => setModelA(Number(v))}
            className="!w-auto !text-[11px]"
            menuWidth={200}
            ariaLabel="模型 A"
            options={data.models.map((m) => ({ value: String(m.id), label: m.label }))}
          />
          <span className="text-[10px] text-ink-400">VS</span>
          <Select
            value={String(modelB)}
            onChange={(v) => setModelB(Number(v))}
            className="!w-auto !text-[11px]"
            menuWidth={200}
            ariaLabel="模型 B"
            options={data.models.map((m) => ({ value: String(m.id), label: m.label }))}
          />
          <button onClick={runCompare} disabled={compareBusy} className="btn-primary !py-2 !text-[11.5px]">
            {compareBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 生成两版
          </button>
        </div>

        {!data.chapters.length && <p className="mt-3 text-[10.5px] text-ink-400">还没有章节，先在大纲里拆章。</p>}

        {compareResult && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {[compareResult.a, compareResult.b].map((v: any, i: number) => (
              <div key={i} className="rounded-xl bg-white/60 p-3 hairline">
                {v?.error ? (
                  <p className="text-[10.5px] leading-relaxed text-seal-600">{v.error}</p>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-medium text-ink-800">{v.model}</p>
                      <span className="text-[9px] text-ink-400">
                        {fmt(v.words)} 字 · {v.cost} 积分
                      </span>
                    </div>
                    <pre className="mt-2 max-h-[46vh] overflow-y-auto whitespace-pre-wrap text-[10.5px] leading-[1.9] text-ink-600">
                      {v.content}
                    </pre>
                    <button
                      onClick={() => adoptVersion(v.content)}
                      disabled={pending}
                      className="btn-primary mt-2 w-full !py-1.5 !text-[10.5px]"
                    >
                      用这一版
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {GROUPS.map((group) => (
        <section key={group} className="mb-6">
          <div className="mb-2.5 flex items-end justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">{group}类工具</h2>
              <p className="mt-0.5 text-[10px] text-ink-400">{group === '创意' ? '把灵感变成可用素材' : group === '结构' ? '直接服务大纲与正文' : group === '包装' ? '发布前打磨封面、书名与简介' : '只做结构拆解，不搬运原文词句'}</p>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.filter((t) => t.group === group).map((tool) => {
              const price = toolPrice(tool);
              return (
                <button key={tool.key} onClick={() => openTool(tool)} className="card group flex items-start gap-3 p-4 text-left transition duration-300 hover:-translate-y-0.5 hover:shadow-lift">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-600 transition group-hover:bg-ink-900 group-hover:text-white">
                    <tool.icon size={16} strokeWidth={1.7} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-ink-900">{tool.title}</span>
                      <span className="shrink-0 whitespace-nowrap rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[8px] text-ink-400">{tool.tag}</span>
                    </span>
                    <span className="mt-1 line-clamp-2 text-left text-[10px] leading-relaxed text-ink-400">{tool.desc}</span>
                    <span className="mt-2.5 flex items-end justify-between gap-2 border-t border-ink-900/[0.06] pt-2">
                      <span className="min-w-0 truncate text-left text-[8.5px] text-ink-400">
                        输入：{tool.inputLabel || INPUT_FALLBACK[tool.key] || '关键词'} · 产出：{OUTPUT_LABEL[tool.key] || tool.tag}
                      </span>
                      {tool.link ? (
                        <span className="shrink-0 whitespace-nowrap text-[8.5px] text-ink-400">前往对应页 →</span>
                      ) : price != null ? (
                        <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[8.5px] text-ink-500" title="参考价，按所选模型的实际用量结算">
                          <Coins size={9} className="text-ink-400" /> 参考 {price} 积分起
                        </span>
                      ) : (
                        <span className="shrink-0 whitespace-nowrap text-[8.5px] text-ink-400">按用量计费</span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <SectionHeading title="作品资产" desc="工具产出自动落进发布资产区，与正文、记忆库并列管理。" />
          {covers.length > 0 && (
            <div className="mb-4">
              <p className="mb-2 text-[10px] uppercase tracking-wide text-ink-400">封面候选</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {covers.slice(0, 6).map((a) => <CoverCard key={a.id} asset={a} workId={work.id} onDeleted={() => router.refresh()} />)}
              </div>
            </div>
          )}
          {titleAssets.length > 0 && (
            <div className="mb-4">
              <p className="mb-2 text-[10px] uppercase tracking-wide text-ink-400">书名与测试</p>
              <div className="space-y-1.5">
                {titleAssets.slice(0, 3).map((a) => {
                  const parsed = parseJSON<any[]>(a.content, []);
                  return (
                    <div key={a.id} className="rounded-xl bg-white/55 p-2.5 hairline">
                      <div className="flex items-center justify-between">
                        <p className="text-[9.5px] text-ink-400">{a.title}</p>
                        <span className="text-[8.5px] text-ink-300">{timeAgo(a.created_at)}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(parsed.length ? parsed : [{ title: a.content.slice(0, 12), score: 80 }]).slice(0, 5).map((t: any, i: number) => (
                          <button key={i} onClick={() => adoptTitle(t.title)} className="chip hover:border-ink-900/25 hover:bg-white">
                            {t.title} <span className="text-ink-400">{t.score}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {synopsisAssets.length > 0 && (
            <div className="mb-4">
              <p className="mb-2 text-[10px] uppercase tracking-wide text-ink-400">简介</p>
              {synopsisAssets.slice(0, 2).map((a) => (
                <div key={a.id} className="mb-1.5 rounded-xl bg-white/55 p-3 hairline">
                  <p className="line-clamp-3 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-500">{a.content}</p>
                  <button onClick={() => { navigator.clipboard?.writeText(a.content); toast('已复制简介', 'success'); }} className="mt-1.5 text-[8.5px] text-ink-400 hover:text-ink-700">
                    <Copy size={9} className="mr-1 inline" /> 复制
                  </button>
                </div>
              ))}
            </div>
          )}
          <div>
            <p className="mb-2 text-[10px] uppercase tracking-wide text-ink-400">其他产出</p>
            <div className="space-y-1.5">
              {otherAssets.slice(0, 8).map((a) => (
                <div key={a.id} className="group flex items-start gap-2 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <FileText size={11} className="mt-0.5 text-ink-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[10px] text-ink-600">{a.title}</p>
                    <p className="line-clamp-1 text-[8.5px] text-ink-400">{a.content}</p>
                  </div>
                  <ConfirmButton className="rounded p-1 text-ink-300 opacity-0 hover:text-seal-500 group-hover:opacity-100" confirmText="删除？" onConfirm={() => start(async () => { const res = await deleteAsset(work.id, a.id); if (res.ok) { toast('已删除', 'success'); router.refresh(); } })}>
                    <Trash2 size={10} />
                  </ConfirmButton>
                </div>
              ))}
              {!otherAssets.length && !covers.length && !titleAssets.length && <EmptyState title="还没有工具产出" desc="点开上方任意工具，结果会自动存到这里。" />}
            </div>
          </div>
        </Card>

        <aside className="space-y-4">
          <Card>
            <h3 className="section-title">一键构建</h3>
            <p className="mt-1 text-[10px] leading-relaxed text-ink-400">不想逐项填设定，可以只给几个关键词，一次生成角色与世界观初稿。</p>
            <div className="mt-3 space-y-2">
              <Link href={`/app/works/${work.id}?tab=prep`} className="btn-secondary w-full !py-2 !text-[11px]"><Users size={12} /> 打开前期准备</Link>
              <Link href={`/app/works/${work.id}?tab=outline`} className="btn-ghost w-full !py-2 !text-[11px]"><Layers size={12} /> 去大纲规划</Link>
            </div>
          </Card>

          <Card>
            <h3 className="section-title">合规底线</h3>
            <p className="mt-2 text-[10px] leading-relaxed text-ink-500">
              对标工具只做结构拆解与模式参考，不搬运原文词句；生成结果会做原创性自查，与参考作品显著区分。
            </p>
            <p className="mt-2 rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[9px] leading-relaxed text-ink-400">
              所有 AI 产出标记为“素材待审”。接受、改写或丢弃，最终由作者决定。
            </p>
          </Card>

          <Card className="!bg-ink-900 !text-white">
            <p className="text-[11.5px] font-medium">工具箱使用记录</p>
            <div className="mt-2 space-y-1 text-[9.5px] text-white/50">
              {data.usage.filter((u) => u.module === '创作工具箱').slice(0, 4).map((u) => (
                <div key={u.id} className="flex justify-between">
                  <span>{u.task_key}</span>
                  <span className="num">{u.points} 积分</span>
                </div>
              ))}
              {!data.usage.filter((u) => u.module === '创作工具箱').length && <p>还没有工具箱调用。</p>}
            </div>
          </Card>
        </aside>
      </div>

      <Modal
        open={!!active}
        onClose={() => setActive(null)}
        title={active?.title || ''}
        desc={active?.desc}
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setActive(null)}>关闭</button>
            <button className="btn-primary" onClick={run} disabled={pending}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 生成
            </button>
          </>
        }
      >
        {active && (
          <div className="space-y-3">
            {active.key === 'names' && (
              <div>
                <label className="label">生成类别</label>
                <Select
                  value={nameKind}
                  onChange={setNameKind}
                  options={['人名', '地名', '势力名', '物品名'].map((v) => ({ value: v, label: v }))}
                />
              </div>
            )}
            <div>
              <label className="label">{active.inputLabel || '输入'}</label>
              {active.actionKey === 'brainstorm' || active.actionKey === 'benchmark_idea' || active.actionKey === 'benchmark_title' || active.actionKey === 'benchmark_synopsis' || active.actionKey === 'opening' ? (
                <textarea className="field-area min-h-[90px]" value={input} onChange={(e) => setInput(e.target.value)} placeholder={active.placeholder} />
              ) : (
                <input className="field" value={input} onChange={(e) => setInput(e.target.value)} placeholder={active.placeholder} />
              )}
            </div>
            {result && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-[10px] uppercase tracking-wide text-ink-400">生成结果</p>
                  <p className="text-[9px] text-ink-400">{result.meta?.model} · {result.meta?.cost} 积分</p>
                </div>
                {result.parsedTitles?.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {result.parsedTitles.map((t: any, i: number) => (
                      <div key={i} className="rounded-xl bg-white/55 p-3 hairline">
                        <div className="flex items-center justify-between">
                          <p className="text-[12.5px] font-medium text-ink-900">{t.title}</p>
                          <span className="num text-[10px] text-ink-400">{t.score}</span>
                        </div>
                        <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">{t.note}</p>
                        <button onClick={() => adoptTitle(t.title)} className="mt-2 text-[9px] text-ink-500 hover:text-ink-900">采纳为书名 →</button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="max-h-[46vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-4 text-[11px] leading-[1.9] text-ink-600">{result.content}</pre>
                )}
                <button onClick={() => { navigator.clipboard?.writeText(result.content); toast('已复制', 'success'); }} className="mt-2 text-[9.5px] text-ink-400 hover:text-ink-700">
                  <Copy size={10} className="mr-1 inline" /> 复制全文
                </button>
              </div>
            )}
            {!result && <p className="rounded-xl border border-dashed border-ink-900/10 py-8 text-center text-[10.5px] text-ink-400">生成结果会自动保存到作品资产。</p>}
          </div>
        )}
      </Modal>

      <BookDissectPanel open={dissectOpen} onClose={() => setDissectOpen(false)} data={data} />

      <Modal
        open={coverOpen}
        onClose={() => setCoverOpen(false)}
        title="封面候选"
        desc="根据书名、题材与封面气质生成三个方向。封面为可编辑的排版资产，不是最终成图。"
        width="max-w-3xl"
        footer={<button className="btn-primary" onClick={makeCovers} disabled={pending}>{pending ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />} 重新生成</button>}
      >
        {covers.length ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {covers.slice(0, 3).map((a) => {
              const meta = parseJSON<any>(a.meta, {});
              const c = coverStyle(meta.style || 'mist');
              return (
                <div key={a.id}>
                  <div className="relative aspect-[3/4.2] overflow-hidden rounded-[8px] shadow-lg" style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}>
                    <div className="absolute inset-0 opacity-25 grain" />
                    <div className="flex h-full flex-col justify-between p-5">
                      <p className="text-[7px] uppercase tracking-[0.2em]" style={{ color: c.ink, opacity: 0.55 }}>{work.genre}</p>
                      <div>
                        <p className="font-serif text-[26px] font-light leading-[1.3] tracking-[0.08em]" style={{ color: c.ink }}>{work.title}</p>
                        <div className="mt-3 h-[2px] w-9" style={{ background: c.accent }} />
                      </div>
                      <p className="text-[8px]" style={{ color: c.ink, opacity: 0.6 }}>灵境 · 长篇</p>
                    </div>
                  </div>
                  <p className="mt-2 text-center text-[9.5px] text-ink-400">{a.title}</p>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-10 text-center">
            <ImageIcon size={26} className="mx-auto text-ink-300" />
            <p className="mt-3 text-[11.5px] text-ink-500">还没有封面候选</p>
            <p className="mt-1 text-[10px] text-ink-400">点击下方按钮生成三个方向。</p>
          </div>
        )}
      </Modal>

      <Modal
        open={testOpen}
        onClose={() => setTestOpen(false)}
        title="书名测试"
        desc="在相同封面上试装不同书名，比较字面长度、断行与气质。修改书名后实时预览。"
        width="max-w-4xl"
        footer={
          <button
            className="btn-secondary"
            onClick={() =>
              start(async () => {
                const res = await saveAsset(work.id, 'title', '书名测试记录', testTitles.join('\n'), { tool: 'titleTest' });
                if (res.ok) toast('测试记录已保存到资产', 'success');
              })
            }
          >
            保存测试记录
          </button>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label">候选书名（一行一个）</label>
            <textarea className="field-area min-h-[80px]" value={testTitles.join('\n')} onChange={(e) => setTestTitles(e.target.value.split('\n'))} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {testTitles.filter(Boolean).slice(0, 6).map((title, i) => {
              const styles = ['mist', 'night', 'cinnabar'];
              const c = coverStyle(styles[i % 3]);
              return (
                <div key={i}>
                  <div className="relative aspect-[3/4.2] overflow-hidden rounded-[7px] shadow-md" style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}>
                    <div className="flex h-full flex-col justify-between p-4">
                      <p className="text-[6px] uppercase tracking-[0.18em]" style={{ color: c.ink, opacity: 0.5 }}>{work.genre}</p>
                      <div>
                        <p className="font-serif text-[20px] font-light leading-[1.35] tracking-[0.06em]" style={{ color: c.ink }}>{title}</p>
                        <div className="mt-2 h-[2px] w-6" style={{ background: c.accent }} />
                      </div>
                      <p className="text-[7px]" style={{ color: c.ink, opacity: 0.5 }}>{work.platform}</p>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between">
                    <p className="text-[9px] text-ink-400">{title.length} 字</p>
                    <button onClick={() => adoptTitle(title)} className="text-[9px] text-ink-500 hover:text-ink-900">采纳 →</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}

function CoverCard({ asset, workId, onDeleted }: { asset: any; workId: number; onDeleted: () => void }) {
  const meta = parseJSON<any>(asset.meta, {});
  const c = coverStyle(meta.style || 'mist');
  const { toast } = useToast();
  const [pending, start] = useTransition();
  return (
    <div className="group relative w-[82px] shrink-0">
      <div className="relative aspect-[3/4.2] overflow-hidden rounded-[5px] shadow-sm" style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}>
        <div className="flex h-full flex-col justify-between p-2.5">
          <p className="text-[5px] uppercase tracking-widest" style={{ color: c.ink, opacity: 0.5 }}>{meta.subtitle || ''}</p>
          <p className="font-serif text-[11px] leading-[1.35] tracking-[0.05em]" style={{ color: c.ink }}>{asset.content}</p>
          <p className="text-[5px]" style={{ color: c.ink, opacity: 0.5 }}>{asset.title.slice(0, 8)}</p>
        </div>
      </div>
      <ConfirmButton
        className="absolute right-1 top-1 hidden rounded-full bg-white/80 p-1 text-seal-500 group-hover:block"
        confirmText="再点"
        title="删除这张封面？"
        desc="删除后该封面候选会从作品资产中移除，已应用的自定义封面不受影响。"
        onConfirm={() =>
          start(async () => {
            const res = await deleteAsset(workId, asset.id);
            if (res.ok) {
              toast('封面已删除', 'success');
              onDeleted();
            }
          })
        }
      >
        <Trash2 size={9} />
      </ConfirmButton>
    </div>
  );
}
