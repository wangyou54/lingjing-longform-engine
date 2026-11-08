import type { NextRequest } from 'next/server';
import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { latestPlanJob, planSnapshot } from '@/lib/plan-runner';

/**
 * 全书规划进度（轮询）。
 * 进度来自 plan_jobs / plan_units 的服务端持久化状态：关页或重启后重新进入仍能恢复。
 * GET /api/plan/status?workId=1&jobId=12  或  ?workId=1&source=chat（取最近一次任务）
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

  const workId = Number(req.nextUrl.searchParams.get('workId'));
  if (!workId) return Response.json({ ok: false, error: '缺少作品' }, { status: 400 });
  if (!workRoleFor(workId, user)) return Response.json({ ok: false, error: '无权访问该作品' }, { status: 403 });

  const jobIdRaw = req.nextUrl.searchParams.get('jobId');
  const jobId = jobIdRaw ? Number(jobIdRaw) : 0;

  if (jobId) {
    const snapshot = planSnapshot(workId, jobId);
    if (!snapshot) return Response.json({ ok: false, error: '任务不存在' }, { status: 404 });
    return Response.json({ ok: true, snapshot }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const sourceRaw = req.nextUrl.searchParams.get('source');
  const source = sourceRaw === 'chat' || sourceRaw === 'outline' ? sourceRaw : undefined;
  const latest = latestPlanJob(workId, source);
  if (!latest) return Response.json({ ok: true, snapshot: null }, { headers: { 'Cache-Control': 'no-store' } });
  return Response.json({ ok: true, snapshot: planSnapshot(workId, latest.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
