'use client';

import { Component, useEffect, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { WorkspaceData } from '@/lib/workspace';
import { emitSpatialPulse } from '@/lib/spatial-events';
import { SkeletonCard } from '@/components/ui/Skeleton';

/** 切换 Tab 时的占位：保持与真实卡片同尺寸，避免切换瞬间跳版 */
function TabSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="正在加载">
      <SkeletonCard lines={3} />
      <SkeletonCard lines={2} />
    </div>
  );
}

// 作品页 15 个 Tab 里只有当前 Tab 会渲染。这里按需动态加载，
// 避免把图谱、长线、协作等重模块全部塞进首屏包体。
const OverviewTab = dynamic(() => import('./OverviewTab'), { loading: TabSkeleton });
const PrepTab = dynamic(() => import('./PrepTab'), { loading: TabSkeleton });
const MemoryTab = dynamic(() => import('./MemoryTab'), { loading: TabSkeleton });
const GraphTab = dynamic(() => import('./GraphTab'), { loading: TabSkeleton });
const OutlineTab = dynamic(() => import('./OutlineTab'), { loading: TabSkeleton });
const StorylineTab = dynamic(() => import('./StorylineTab'), { loading: TabSkeleton });
const WriteTab = dynamic(() => import('./WriteTab'), { loading: TabSkeleton });
const QualityTab = dynamic(() => import('./QualityTab'), { loading: TabSkeleton });
const ContinuationTab = dynamic(() => import('./ContinuationTab'), { loading: TabSkeleton });
const ToolboxTab = dynamic(() => import('./ToolboxTab'), { loading: TabSkeleton });
const ChatTab = dynamic(() => import('./ChatTab'), { loading: TabSkeleton });
const TeamTab = dynamic(() => import('./TeamTab'), { loading: TabSkeleton });
const PublishTab = dynamic(() => import('./PublishTab'), { loading: TabSkeleton });
const LongformTab = dynamic(() => import('./LongformTab'), { loading: TabSkeleton });
const MapWorkbench = dynamic(() => import('./MapWorkbench'), { loading: TabSkeleton });

const TAB_LABELS: Record<string, string> = {
  overview: '总览',
  prep: '前期准备',
  memory: '外置记忆库',
  graph: '图谱',
  outline: '大纲规划',
  storyline: '故事线',
  longform: '长线',
  map: '地图与势力',
  write: '写作台',
  quality: '质量防线',
  continuation: '续写中心',
  toolbox: '工具箱',
  chat: '对话即创作',
  team: '协作引擎',
  publish: '发布导出',
};

/**
 * 单个 Tab 的局部错误边界。
 *
 * 某个面板的动态 chunk 加载失败或渲染抛错时，只把这个面板换成可读的失败卡片，
 * 不能让整页升级成站点级错误边界——其他 Tab 与正文仍然可用。
 */
class TabErrorBoundary extends Component<
  { label: string; workId: number; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  componentDidCatch(error: Error) {
    console.error('[tab-error]', this.props.label, error);
    try {
      void fetch('/api/diagnostics/error', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          route: `${location.pathname}${location.search}#${this.props.label}`,
          digest: (error as Error & { digest?: string })?.digest || '',
          name: error?.name || '',
          message: error?.message || '',
          at: new Date().toISOString(),
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // 上报失败不影响局部兜底
    }
    this.setState({ error });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card p-8 text-center">
        <p className="text-[10px] uppercase tracking-[0.2em] text-ink-400">Tab unavailable</p>
        <h2 className="mt-2 text-[17px] font-light text-ink-900">「{this.props.label}」面板加载失败</h2>
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
          只有这个面板受影响，作品内容与其他 Tab 仍然可用。可以先重试，或回到总览继续写作。
        </p>
        {this.state.error?.message && (
          <p className="mt-2 break-all text-[9.5px] text-ink-300">{this.state.error.message.slice(0, 200)}</p>
        )}
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn-secondary" onClick={() => this.setState({ error: null })}>
            重试
          </button>
          <Link className="btn-secondary" href={`/app/works/${this.props.workId}`}>
            回到总览
          </Link>
        </div>
      </div>
    );
  }
}

export function WorkspaceTabs({
  tab,
  data,
  tool,
}: {
  tab: string;
  data: WorkspaceData;
  tool?: string;
}) {
  let content: ReactNode;
  switch (tab) {
    case 'prep':
      content = <PrepTab data={data} />;
      break;
    case 'memory':
      content = <MemoryTab data={data} />;
      break;
    case 'graph':
      content = <GraphTab data={data} />;
      break;
    case 'outline':
      content = <OutlineTab data={data} />;
      break;
    case 'storyline':
      content = <StorylineTab data={data} />;
      break;
    case 'longform':
      content = <LongformTab data={data} />;
      break;
    case 'map':
      content = <MapWorkbench data={data} />;
      break;
    case 'write':
      content = <WriteTab data={data} />;
      break;
    case 'quality':
      content = <QualityTab data={data} />;
      break;
    case 'continuation':
      content = <ContinuationTab data={data} />;
      break;
    case 'toolbox':
      content = <ToolboxTab data={data} initialTool={tool} />;
      break;
    case 'chat':
      content = <ChatTab data={data} />;
      break;
    case 'team':
      content = <TeamTab data={data} />;
      break;
    case 'publish':
      content = <PublishTab data={data} />;
      break;
    default:
      content = <OverviewTab data={data} />;
  }

  const key = Object.prototype.hasOwnProperty.call(TAB_LABELS, tab) ? tab : 'overview';
  useEffect(() => {
    emitSpatialPulse('ai');
  }, [key]);

  return (
    <TabErrorBoundary key={key} label={TAB_LABELS[key]} workId={data.work.id}>
      <div key={key} className="spatial-enter">
        {content}
      </div>
    </TabErrorBoundary>
  );
}
