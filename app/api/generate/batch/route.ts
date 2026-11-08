import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { planBatch } from '@/lib/batch';
import { getBatchJob, kickBatchRunner, listBatchUnits, retryBatchUnit, startBatchJob } from '@/lib/batch-runner';
import type { Work } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface BatchBody {
  workId: number;
  fromIdx?: number;
  count?: number;
  overwrite?: boolean;
  autoFinalize?: boolean;
  modelId?: number | null;
  /** 单条重试：只把失败的这一章放回队列 */
  jobId?: number;
  retryUnitId?: number;
}

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const workId = Number(url.searchParams.get('workId'));
  const jobId = url.searchParams.get('jobId');
  if (!Number.isFinite(workId)) return json({ error: '作品参数缺失' }, 400);
  const user = await getCurrentUser();
  if (!user) return json({ error: '请先登录' }, 401);
  if (!workRoleFor(workId, user)) return json({ error: '无权访问该作品' }, 403);

  // 首次访问时兜底拉起执行器：即使 instrumentation 未生效，也能恢复未完成任务
  kickBatchRunner(0);
  const job = getBatchJob(workId, jobId ? Number(jobId) : undefined);
  if (!job) return json({ ok: true, job: null });
  const units = listBatchUnits(workId, job.id);
  // 有单元明细时以单元为准（重试后计数更准）；老任务无明细则回退到作业计数
  const counts = units.length
    ? {
        done: units.filter((u) => u.status === 'done').length,
        failed: units.filter((u) => u.status === 'failed').length,
        skipped: units.filter((u) => u.status === 'skipped').length,
      }
    : { done: job.done, failed: job.failed, skipped: 0 };
  return json({
    ok: true,
    job: {
      id: job.id,
      workId: job.work_id,
      status: job.status,
      total: job.total,
      done: counts.done,
      failed: counts.failed,
      skipped: counts.skipped,
      checkFail: job.check_fail,
      cost: Math.round(job.cost * 10) / 10,
      elapsedMs: job.elapsed_ms || 0,
      currentIdx: job.current_idx,
      currentTitle: job.current_title,
      lastError: job.last_error,
      autoFinalize: !!job.auto_finalize,
      overwrite: !!job.overwrite,
      startedAt: job.started_at,
      updatedAt: job.updated_at,
      finishedAt: job.finished_at,
      units: units.map((u) => ({
        id: u.id,
        chapterIdx: u.chapter_idx,
        title: u.title,
        status: u.status,
        attempts: u.attempts,
        cost: Math.round(u.cost * 10) / 10,
        elapsedMs: u.elapsed_ms || 0,
        error: u.error,
      })),
    },
  });
}

export async function POST(req: Request) {
  let body: BatchBody;
  try {
    body = (await req.json()) as BatchBody;
  } catch {
    return json({ error: '请求格式错误' }, 400);
  }
  const workId = Number(body.workId);
  if (!Number.isFinite(workId)) return json({ error: '作品参数缺失' }, 400);
  const user = await getCurrentUser();
  if (!user) return json({ error: '请先登录' }, 401);
  const role = workRoleFor(workId, user);
  if (!role) return json({ error: '无权访问该作品' }, 403);
  if (role !== 'owner' && role !== 'editor') {
    return json({ error: '只读成员不能生成章节' }, 403);
  }
  if (body.autoFinalize && role !== 'owner' && user.role !== 'admin') {
    return json({ error: '只有作品所有者可以开启自动定稿' }, 403);
  }

  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) return json({ error: '作品不存在' }, 404);

  if (body.retryUnitId) {
    const jobId = Number(body.jobId);
    if (!Number.isFinite(jobId)) return json({ error: '任务参数缺失' }, 400);
    const r = retryBatchUnit(workId, jobId, Number(body.retryUnitId));
    if (!r.ok) return json({ error: r.error || '重试失败' }, 400);
    return json({ ok: true, jobId, retried: true });
  }

  // 同一作品已有任务在跑：直接复用，避免重复创建与重复扣费
  const running = getBatchJob(workId);
  if (running && running.status === 'running') {
    return json({ ok: true, jobId: running.id, total: running.total, reused: true });
  }

  const plan = planBatch(workId, {
    fromIdx: body.fromIdx,
    count: body.count,
    overwrite: !!body.overwrite,
  });
  if (!plan.chapters.length) {
    return json({ error: '这个区间没有可生成的章节（已有正文的章节默认跳过）' }, 400);
  }

  const started = startBatchJob({
    workId,
    userId: user.id,
    modelId: body.modelId ?? null,
    autoFinalize: !!body.autoFinalize,
    overwrite: !!body.overwrite,
    chapterIds: plan.chapters.map((c) => c.id),
  });
  return json({ ok: true, jobId: started.jobId, total: started.total, reused: started.reused });
}
