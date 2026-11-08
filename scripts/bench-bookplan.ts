/**
 * 「AI 全书规划」性能基线 / 回归 bench。
 *
 * 目的：把「等待结构」量清楚，而不是凭感觉改代码。
 * - 使用独立临时库（LJ_DB_PATH 指向 .tmp-bench-plan），不触碰 data/lingjing.db
 * - 使用本地 mock 上游（OpenAI 兼容 /chat/completions），模拟首 token 延迟与出字速度
 * - 走真实代码路径：previewBookPlanAI / applyBookPlanAI
 *
 * 运行：node --import tsx scripts/bench-bookplan.ts
 * 可调：BENCH_TOTAL_WORDS / BENCH_CHAPTER_WORDS / MOCK_FIRST_MS / MOCK_TPS
 *
 * 说明：耗时中的「模型生成时间」是模拟值（首 token 1.2s + 30 tokens/s），
 * token 数、请求次数、串行/并行结构、写库耗时是真实测量值。
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { AddressInfo } from 'net';

const targetDir = path.join(process.cwd(), '.tmp-bench-plan');
fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });

process.env.LJ_DB_PATH = path.join(targetDir, 'bench.db');
process.env.LJ_KEY_ENCRYPTION_SECRET = 'bench-only-encryption-secret-0123456789';
process.env.LJ_SECRET_FILE = path.join(targetDir, '.key-secret');
process.env.LJ_ADMIN_PASSWORD = 'bench-only-password';

const TOTAL_WORDS = Math.max(30000, Number(process.env.BENCH_TOTAL_WORDS) || 1_000_000);
const CHAPTER_WORDS = Math.max(800, Number(process.env.BENCH_CHAPTER_WORDS) || 3000);
const MOCK_FIRST_MS = Math.max(0, Number(process.env.MOCK_FIRST_MS ?? 1200));
const MOCK_TPS = Math.max(1, Number(process.env.MOCK_TPS ?? 30));
const PLAN_MODE: 'economy' | 'fast' = process.env.BENCH_MODE === 'fast' ? 'fast' : 'economy';

type ReqRecord = {
  kind: string;
  stream: boolean;
  promptChars: number;
  promptTokens: number;
  completionTokens: number;
  firstByteMs: number;
  totalMs: number;
};

const records: ReqRecord[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 生成指定字数的中文占位文本，用于模拟模型真实输出体量 */
function text(seed: string, n: number): string {
  if (seed.length >= n) return seed.slice(0, n);
  let out = seed;
  while (out.length < n) out += seed;
  return out.slice(0, n);
}

function count(prompt: string, re: RegExp, fallback: number): number {
  const m = prompt.match(re);
  return m ? Number(m[1]) : fallback;
}

function buildPlanContent(prompt: string, totalChapters: number, volumes: number, perVolume: number) {
  const firstCount = count(prompt, /完整列出\s*(\d+)\s*条/, perVolume);
  const mainline = {
    motivation: text('他必须找回被抹去的姓名，否则连自己是谁都无法证明。', 32),
    obstacle: text('天穹议会与旧日盟友同时追猎，任何一次使用力量都会留下痕迹。', 32),
    goal: text('在最后一卷登临旧神遗址，打开被封存的第一份记忆。', 30),
    cost: text('每前进一步就永久失去一段记忆，包括最亲近的人。', 30),
    growth: text('从只为复仇的人，变成守住最后一道门的人。', 28),
    act1: text('离开故乡，第一次确认追猎者真的存在。', 26),
    act2: text('与被背叛的旧敌联手，付出不可逆的代价。', 26),
    act3: text('直面旧神遗址，在真相与记忆之间做最后选择。', 26),
  };
  const vols: any[] = [];
  for (let i = 1; i <= volumes; i++) {
    const v: any = {
      title: `第${i}卷 · ${text('断崖旧钟', 4)}${i}`,
      start_state: text(`第 ${i} 卷起点：主角带着上一卷未解决的代价进入新局。`, 40),
      core_conflict: text(`第 ${i} 卷核心冲突：对手开始用规则反过来限制主角。`, 40),
      end_state: text(`第 ${i} 卷终点：主角付出新的代价，局面发生不可逆变化。`, 40),
      chapter_count: i === volumes ? Math.max(1, totalChapters - perVolume * (volumes - 1)) : perVolume,
    };
    if (i === 1) {
      v.chapters = Array.from({ length: firstCount }, (_, k) => ({
        title: `第${k + 1}章 · ${text('旧钟回响', 4)}`,
        task_card: text(`第 ${k + 1} 章：主角与旧盟友谈判，换取出击机会；结束时失去一段记忆。`, 46),
      }));
    }
    vols.push(v);
  }
  return { mainline, volumes: vols, notes: text('长线伏笔：旧铜牌裂纹与议会印记同源，第三幕集中回收。', 40) };
}

function buildSkeletonContent(prompt: string, totalChapters: number, volumes: number, perVolume: number) {
  const mainline = buildPlanContent(prompt, totalChapters, volumes, perVolume).mainline;
  const vols = Array.from({ length: volumes }, (_, k) => {
    const i = k + 1;
    return {
      title: `第${i}卷 · ${text('断崖旧钟', 4)}${i}`,
      focus: text(`本卷负责把主线推进到第 ${i} 个阶段并兑现一次代价。`, 30),
      chapter_count: i === volumes ? Math.max(1, totalChapters - perVolume * (volumes - 1)) : perVolume,
    };
  });
  return { mainline, volumes: vols, notes: text('长线伏笔：旧铜牌裂纹与议会印记同源，第三幕集中回收。', 40) };
}

function buildDetailsContent(prompt: string) {
  const start = count(prompt, /只负责第\s*(\d+)\s*—\s*\d+\s*卷/, 1);
  const end = count(prompt, /只负责第\s*\d+\s*—\s*(\d+)\s*卷/, start);
  const rows = [];
  for (let idx = start; idx <= end; idx++) {
    rows.push({
      idx,
      core_conflict: text(`第 ${idx} 卷核心冲突：对手开始用规则反过来限制主角的行动空间。`, 38),
      end_state: text(`第 ${idx} 卷终点：主角付出新的代价，局面发生不可逆变化。`, 34),
    });
  }
  return rows;
}

function buildChaptersContent(prompt: string) {
  const start = count(prompt, /本批范围：第\s*(\d+)\s*—\s*\d+\s*章/, 1);
  const end = count(prompt, /本批范围：第\s*\d+\s*—\s*(\d+)\s*章/, start + 9);
  const list = [];
  for (let idx = start; idx <= end; idx++) {
    list.push({
      idx,
      title: `第 ${idx} 章 · ${text('旧钟回响', 4)}`,
      task_card: text(`第 ${idx} 章：主角与旧盟友谈判，换取出击机会；结束时失去一段记忆。`, 46),
    });
  }
  return list;
}

function mockContent(prompt: string): { kind: string; content: string } {
  const totalChapters = count(prompt, /共\s*(\d+)\s*章/, 334);
  const volumes = count(prompt, /分\s*(\d+)\s*卷/, 17);
  const perVolume = count(prompt, /每卷约\s*(\d+)\s*章/, 20);
  if (/【阶段三·分卷拆章】/.test(prompt)) {
    return { kind: 'chapters', content: JSON.stringify(buildChaptersContent(prompt)) };
  }
  if (/【阶段二·卷细节】/.test(prompt)) {
    return { kind: 'details', content: JSON.stringify(buildDetailsContent(prompt)) };
  }
  if (/【阶段一·卷骨架】/.test(prompt)) {
    return { kind: 'skeleton', content: JSON.stringify(buildSkeletonContent(prompt, totalChapters, volumes, perVolume)) };
  }
  return { kind: 'plan', content: JSON.stringify(buildPlanContent(prompt, totalChapters, volumes, perVolume)) };
}

async function startMock() {
  const server = http.createServer(async (req, res) => {
    if (!req.url?.includes('/chat/completions')) {
      res.writeHead(404).end('not found');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body || '{}');
    const prompt = payload.messages?.map((m: any) => m.content).join('\n') || '';
    const isStream = payload.stream === true;
    const { kind, content } = mockContent(prompt);

    const { estimateTokens } = await import('../lib/pricing');
    const promptTokens = estimateTokens(prompt);
    const completionTokens = estimateTokens(content);
    const firstByteMs = MOCK_FIRST_MS;
    const totalMs = firstByteMs + (completionTokens / MOCK_TPS) * 1000;
    const started = performance.now();
    const record = (): ReqRecord => ({
      kind,
      stream: isStream,
      promptChars: prompt.length,
      promptTokens,
      completionTokens,
      firstByteMs: performance.now() - started,
      totalMs,
    });

    if (!isStream) {
      await sleep(totalMs);
      records.push(record());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content } }],
          usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
        })
      );
      return;
    }

    await sleep(firstByteMs);
    const firstByteAt = performance.now() - started;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const pieces = Math.ceil(content.length / 48);
    const perPiece = (totalMs - firstByteMs) / pieces;
    for (let i = 0; i < pieces; i++) {
      const delta = content.slice(i * 48, (i + 1) * 48);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
      await sleep(perPiece);
    }
    res.write(`data: ${JSON.stringify({ usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens } })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    records.push({ ...record(), firstByteMs: firstByteAt, totalMs: performance.now() - started });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { server, base: `http://127.0.0.1:${port}/v1` };
}

async function main() {
  const { server, base } = await startMock();
  const { getDb } = await import('../lib/db');
  const { encryptSecret } = await import('../lib/secrets');
  const db = getDb();

  const userId = Number(
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'bench', ?, 'user', 'svip', 100000)`)
      .run('bench-plan@local.test', '规划压测用户').lastInsertRowid
  );
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;

  const modelId = Number(
    db
      .prepare(
        `INSERT INTO models (tier, provider, model_id, label, kind, price_in, price_out, price_unit, enabled, is_default, api_base, api_key, status, supports_temperature, token_field)
         VALUES ('mock', 'mock', 'mock-plan', 'Mock-Plan-Model', 'text', 1, 4, 'per_1m_tokens', 1, 1, ?, ?, 'active', 1, 'max_tokens')`
      )
      .run(base, encryptSecret('mock-key')).lastInsertRowid
  );

  const insertPrice = db.prepare(
    `INSERT OR REPLACE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES (?, ?, ?, 'token', 1)`
  );
  insertPrice.run('book_plan', '全书卷章规划', 80);
  insertPrice.run('outline.chapters', 'AI 拆章', 60);
  insertPrice.run('work_setup', '开书方案生成', 40);

  const mkWork = (title: string) =>
    Number(
      db
        .prepare(
          `INSERT INTO works (user_id, title, genre, synopsis, platform, total_words, chapter_words, tone, pov, locked_model)
           VALUES (?, ?, '玄幻', ?, '起点中文网', ?, ?, '冷峻克制', '第三人称限知', ?)`
        )
        .run(
          userId,
          title,
          '合成压测作品：主角被抹去姓名，在追猎中逐卷找回记忆。不含真实作品内容。',
          TOTAL_WORDS,
          CHAPTER_WORDS,
          String(modelId)
        ).lastInsertRowid
    );

  const workPlan = mkWork('规划压测 · 空作品');
  const workApply = mkWork('规划压测 · 写库');

  // 角色与规则，模拟「已有记忆」输入
  const char = db.prepare(`INSERT INTO characters (work_id, name, tier, archetype, profile) VALUES (?, ?, ?, ?, ?)`);
  ['沈砚', '阿箬', '陆沉舟', '白鹿', '顾长夜'].forEach((name, i) =>
    char.run(workPlan, name, i < 2 ? 'lead' : 'support', '旧时代幸存者', JSON.stringify({ outer: name.repeat(6) }))
  );
  const rule = db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type) VALUES (?, ?, ?, 'fixed')`);
  for (let i = 1; i <= 10; i++) rule.run(workPlan, '力量体系', `第 ${i} 条不可违背的规则：使用力量必须付出等价的记忆。`);

  const { previewBookPlanAI, applyBookPlanAI } = await import('../lib/ai/setup');
  const now = () => performance.now();
  const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

  const reset = () => {
    records.length = 0;
  };

  // ── 1. 预览（全书规划） ──
  reset();
  const t0 = now();
  const preview = await previewBookPlanAI(user, workPlan, '每卷结尾必须回收一条伏笔；第三幕反转指向主角身世。', modelId, PLAN_MODE);
  const previewMs = now() - t0;
  const previewReqs = records.slice();

  // ── 2. 应用（写库，含/不含首卷拆章） ──
  const hasChapters = (preview.plan.volumes[0]?.chapters?.length ?? 0) > 0;
  reset();
  const t1 = now();
  const applied = await applyBookPlanAI(user, workApply, preview.plan, { fillFirstVolume: true });
  const applyMs = now() - t1;
  const applyReqs = records.slice();

  // 写库耗时单独测 5 次，去掉 AI 影响（数据结构与真实应用一致）
  const applyRuns: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    await applyBookPlanAI(user, workApply, preview.plan, { fillFirstVolume: false });
    applyRuns.push(performance.now() - t);
  }
  const applyAvgMs = applyRuns.reduce((a, b) => a + b, 0) / applyRuns.length;

  const chapterCount = (db.prepare(`SELECT COUNT(1) AS n FROM chapters WHERE work_id = ?`).get(workApply) as { n: number }).n;
  const volumeCount = (db.prepare(`SELECT COUNT(1) AS n FROM volumes WHERE work_id = ?`).get(workApply) as { n: number }).n;

  console.log('\n=== AI 全书规划 bench ===');
  console.log(
    `规模：${TOTAL_WORDS} 字 / 每章 ${CHAPTER_WORDS} 字 → ${preview.config.totalChapters} 章 / ${preview.config.volumes} 卷（每卷约 ${preview.config.chapterPerVolume} 章）`
  );
  console.log(`上游模拟：首 token ${MOCK_FIRST_MS}ms + ${MOCK_TPS} tokens/s（真实 token 数，模拟出字速度）｜档位：${PLAN_MODE}`);
  console.log('');
  console.log('--- 预览阶段（生成规划，不写库）---');
  console.log(`总耗时：${fmt(previewMs)}｜AI 请求数：${previewReqs.length}｜首卷章节卡：${preview.plan.volumes[0]?.chapters?.length ?? 0} 条（计划 ${preview.config.chapterPerVolume}）`);
  for (const r of previewReqs) {
    console.log(
      `  · [${r.kind}] stream=${r.stream ? 'yes' : 'no'} prompt=${r.promptChars}字/${r.promptTokens}tok output=${r.completionTokens}tok 首字节=${fmt(
        r.firstByteMs
      )} 总时长=${fmt(r.totalMs)}`
    );
  }
  console.log(`  实测积分：${preview.meta.cost}`);
  console.log('');
  console.log('--- 应用阶段（写库 + 可选首卷拆章）---');
  console.log(
    `总耗时：${fmt(applyMs)}｜纯写库均值：${applyAvgMs.toFixed(1)}ms｜AI 请求数：${applyReqs.length}${hasChapters ? '（规划已含首卷章节卡，跳过二次 AI 调用）' : ''}｜写入 ${volumeCount} 卷 / ${chapterCount} 章｜填充首卷 ${applied.filled} 章`
  );
  for (const r of applyReqs) {
    console.log(`  · [${r.kind}] prompt=${r.promptChars}字/${r.promptTokens}tok output=${r.completionTokens}tok 总时长=${fmt(r.totalMs)}`);
  }
  console.log('');
  console.log(`关键路径合计（预览 + 应用）：${fmt(previewMs + applyMs)}`);

  server.close();
  db.close();
  fs.rmSync(targetDir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
