import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  ClipboardCheck,
  LayoutDashboard,
  Package,
  Palette,
  Radar,
  Settings,
  ShieldCheck,
  Sparkles,
  Telescope,
} from 'lucide-react';

export interface SideWork {
  id: number;
  title: string;
  genre: string;
  cover_style: string;
  cover_url?: string | null;
}

export interface NavItemDef {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
}

export interface NavGroupDef {
  title: string;
  items: NavItemDef[];
}

export function getWorkspaceNavGroups(isAdmin: boolean): NavGroupDef[] {
  return [
    {
      title: '创作',
      items: [
        { href: '/app', label: '工作台', hint: '总览与星系', icon: LayoutDashboard },
        { href: '/app/review', label: '随身审阅', hint: '批注与审校', icon: ClipboardCheck },
      ],
    },
    {
      title: '探索',
      items: [
        { href: '/app/rankscan', label: '热榜风向', hint: '多平台榜单', icon: Radar },
        { href: '/app/insights', label: 'AI 解读', hint: '拆榜与选题', icon: Telescope },
        { href: '/app/skills', label: '技能广场', hint: '写作技能包', icon: Package },
        { href: '/app/styles', label: '文风广场', hint: '文风画像库', icon: Palette },
      ],
    },
    {
      title: '空间',
      items: [
        { href: '/app/archive', label: '回收站', hint: '归档作品', icon: Archive },
        { href: '/app/billing', label: '算力与计费', hint: '积分与会员', icon: Sparkles },
        { href: '/app/settings', label: '设置', hint: '账号与偏好', icon: Settings },
        ...(isAdmin ? [{ href: '/admin', label: '运营后台', hint: '管理控制台', icon: ShieldCheck }] : []),
      ],
    },
  ];
}
