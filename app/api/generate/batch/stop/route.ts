import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { requestBatchStop } from '@/lib/batch-runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function POST(req: Request) {
  let body: { workId?: number; jobId?: number };
  try {
    body = await readJsonLimited<{ workId?: number; jobId?: number }>(req, 64_000);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return json({ error: '请求体过大' }, 413);
    return json({ error: '请求格式错误' }, 400);
  }
  const workId = Number(body.workId);
  if (!Number.isFinite(workId)) return json({ error: '作品参数缺失' }, 400);
  const user = await getCurrentUser();
  if (!user) return json({ error: '请先登录' }, 401);
  const role = workRoleFor(workId, user);
  if (!role) return json({ error: '无权访问该作品' }, 403);
  if (role !== 'owner' && role !== 'editor') return json({ error: '没有停止任务的权限' }, 403);

  const stopped = requestBatchStop(workId, body.jobId ? Number(body.jobId) : undefined);
  return json({ ok: true, stopped });
}
