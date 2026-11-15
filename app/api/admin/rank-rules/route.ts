/**
 * 后台 · 榜单规则详情读取（编辑弹窗用）。
 * 仅管理员；把库里的 JSON 段还原成格式化文本供编辑。
 */

import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getRankRule } from '@/lib/rankscan/store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') return Response.json({ ok: false, error: '需要管理员权限' }, { status: 403 });

  const key = String(req.nextUrl.searchParams.get('key') || '').slice(0, 40);
  const rule = getRankRule(key);
  if (!rule) return Response.json({ ok: false, error: '规则不存在' }, { status: 404 });

  return Response.json({
    ok: true,
    itemJson: JSON.stringify(rule.item || {}, null, 2),
    detailJson: rule.detail ? JSON.stringify(rule.detail, null, 2) : '',
    listsJson: JSON.stringify(rule.lists, null, 2),
    logo: rule.logo,
  });
}
