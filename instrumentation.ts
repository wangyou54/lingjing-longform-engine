/**
 * 服务启动时拉起批量执行器：进程重启后从 batch_jobs 中恢复未完成的 running 任务。
 * 只注册一次，不创建常驻定时器；没有任务时执行器自动停下。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { ensureBatchRunner } = await import('./lib/batch-runner');
    const { ensurePlanRunner } = await import('./lib/plan-runner');
    ensureBatchRunner();
    ensurePlanRunner();
  }
}
