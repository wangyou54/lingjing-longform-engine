# 百万字长篇创作闭环 · 缺口盘点与实施计划

> 语言：中文｜范围：`d:\网站2.10`（灵境·长文引擎）｜不改真实作品 id 9 / 10｜不提交 Git

## 一、Context（为什么做）

现有长篇引擎已经具备「分层记忆」的核心积木：章摘要（L0）、每 10 章段落记忆（L1）、卷级记忆（L2）、全书总纲（L3）、事实台账 canon_facts，以及固定预算的分层回放装配。但积木之间的**触发链路、批量能力、预算可观测性和规模化验证**仍是断的：

- 定稿后只有编辑器会生成摘要，审阅通过/批量场景不触发；摘要确认后不会自动压缩 L1/L2/L3；缺摘要只有报警没有补偿入口。
- 多章连续生成、断点续跑、成本预估、中断退款没有入口（只有单章流式）。
- 分层回放内部有预算，但整章 prompt 的 token 分配、超预算取舍规则没有对外数据；人物/规则块仍可能无限增长。
- 没有百万字级的记忆装配与导出实测。

本计划只补「有逻辑没被触发 / 有后端没入口」的断点，不推倒重写、不新增后台常驻服务。

## 二、缺口清单与优先级

| # | 缺口 | 现状 | 处理 | 优先级 |
|---|------|------|------|--------|
| 1 | 定稿 → L0 摘要 | 编辑器定稿会调 `generateSummaryAction`；`reviewChapterAction('pass')` 只改状态，不生成摘要 | 审阅通过后用 `after()` 后台补摘要；失败不影响定稿 | P0 |
| 2 | 摘要确认 → L1/L2/L3 | `confirmSummaryAction` 只同步台账，L1/L2/L3 全靠「长线」页手动按钮 | 确认摘要后自动压缩待处理 arc（限 2 段）、整卷完成自动 L2、建出卷后自动 L3 | P0 |
| 3 | 漏摘要补偿 | 体检只报 `missing_summary`，无操作入口 | 新增 `summarizeMissingAction`（限 5 章/次）+ 长线页「补齐摘要」按钮 | P0 |
| 4 | 多章批量生成 | 无队列、无续跑、无成本预估、无批量中断退款入口 | 新增批量 SSE 路由 + 大纲页小卡片；按「无正文」章节续跑；`AbortSignal` 复用现有退款 | P0 |
| 5 | 上下文预算 | 分层回放有内部预算，但整条 prompt 无分块预算/取舍记录；人物与规则块无硬上限 | `memory.ts` 增加分块预算、截断与 `budget` 统计；编辑器上下文面板/长线页展示 | P0 |
| 6 | 生成后一致性 | 生成前已注入 canon/伏笔/人物轨迹；生成后只有手动预验/AI 审查 | 定稿后自动跑 `fiveStandardCheck`（0 成本）；批量生成逐章记录规则校验失败 | P0 |
| 7 | 万级性能验证 | bench 只测章节列表（300 章 / 90 万字） | 新增百万字 bench（333 章 × 3000 字），覆盖列表、详情、记忆装配、导出 | P1 |
| 8 | notFound 200 / `instr()` 搜索 / CoWriteTab 重叠 | 前轮已确认属取舍 | 保持现状，不补 | 不补 |

### 不补及理由

- **不引入独立队列/worker 服务**：本地单机部署下，SSE + 数据库章节状态即可实现续跑；新增进程会带来启动与部署复杂度。
- **不默认自动确认摘要**：摘要确认仍是人工质量闸门。批量模式提供显式「自动定稿并确认摘要」开关，默认关闭并标注风险。
- **不重做批量 UI**：在大纲规划页章节列表下方加一张卡片，沿用现有 `Card / SectionHeading / Button` 样式。
- **不动 notFound / 搜索 / CoWriteTab**：已在前轮结论中作为取舍保留。

## 三、实施步骤（按序执行）

### Step 1 · 上下文预算与硬截断（`lib/memory.ts`、编辑器类型）

1. 新增 `CONTEXT_BUDGET` 常量：近章回放 2600 字、分层回放 3900 字、人物 2600 字、规则 1400 字、伏笔 900 字、计划 1200 字、本卷章节计划 1600 字、风格 900 字。
2. 新增 `truncateText(text, max)`：超限保留头部并按「…（已按预算截断）」标记；记录到 `omitted`。
3. `assembleChapterBlocks` 对 `characters / rules / foreshadowings / plan / volume_plan / recap` 应用截断；`long_recap` 继续用现有分层预算；`style` 保持 900 字。
4. `MemoryStat` 增加 `budget: { sections: {key,label,chars,budget,trimmed}[], totalChars, totalTokens, overBudget }`。
5. `memoryStats` 计算预算明细并返回；编辑器 `EditorProps.stats` 类型补上 `budget`，`ContextPanel` 展示各块占用与截断提示；`LongformTab` 增加「上下文预算」小卡（不新增页面）。

### Step 2 · 自动记忆流水线（`lib/actions/longform.ts`、`lib/actions/write.ts`）

1. `show: autoBuildMemoryAction(workId, modelId?)`：
   - `pendingSegments` 中优先 arc，单次最多 2 段；
   - arc 建完后若有待处理 volume，再建 1 段；
   - 若本次建出 volume，调用 `refreshBookCanon` 刷新 L3；
   - 返回 `{ built, volumeBuilt, bookRefreshed, cost, remaining }`；失败保留 pending 供下次重试。
2. `summarizeMissingAction(workId, limit=5)`：找出 `status='final'` 且无摘要的章节，逐章 `summarizeChapter`；返回成功/失败章号与消耗；单章失败继续下一章。
3. `confirmSummaryAction` 成功后用 Next `after()` 调用 `autoBuildMemoryAction`（失败只记 activity，不影响确认结果）。若 `after` 类型不可用则回退为不阻塞的 `void autoBuild(...)`，保证不拖慢确认。
4. `reviewChapterAction('pass')` 用 `after()` 调 `summarizeChapter`，生成未确认摘要，供编辑器/长线页确认。
5. `LongformTab` 在「结构性缺口」卡 action 区增加「补齐摘要（N）」按钮，仅当 `missing_summary` 存在时出现。

### Step 3 · 批量生成与续跑

1. 新增 `lib/batch.ts`：
   - `planBatch(workId, opts)`：按 `fromIdx/count/overwrite` 选章，跳过已有正文；返回章节、预估积分（`getTaskPrice('write_chapter')` + 模型价格/篇幅估算）。
   - `batchEstimate(workId, opts)` 供 UI 调用（纯计算，0 成本）。
2. 新增 `app/api/generate/batch/route.ts`（`runtime='nodejs'`，`maxDuration=3600`）：
   - POST 入参 `{ workId, fromIdx, count, modelId, overwrite, autoFinalize }`；
   - SSE 事件：`plan` / `start` / `chapter` / `error` / `done` / `cancelled`；
   - 逐章调用 `generateChapterStream`（空回调 + `request.signal`），复用现有中断退款；
   - `autoFinalize=true` 时保存定稿、生成并确认摘要、触发记忆流水线（UI 明确标注风险）；
   - 每章记录 `fiveStandardCheck` 结果，`chapter` 事件带 `checkFail`。
3. 新增 `components/workspace/BatchGenerateCard.tsx`：
   - 输入起始章、章数、覆盖已有正文、自动定稿；
   - 显示预估积分、已完成/失败/剩余、当前章与校验失败数；
   - 开始/停止按钮；停止走 `AbortController`，提示「已中断，已扣积分按规则退还」；
   - 挂载在 `OutlineTab` 章节列表卡片下方。
4. 续跑：不新增队列表，重新进入时自动定位第一个无正文章节，按钮文案变为「从第 N 章继续」。

### Step 4 · 生成后一致性

1. 编辑器 `finalize()` 成功后调用 `runQuickCheckAction`，自动打开「检查」面板；有未通过项 toast 提示，不阻断定稿。
2. 批量路由每章生成后跑 `fiveStandardCheck`，失败数汇总到 `done` 事件。
3. 生成前约束保持现状：`LONG_FORM_RULES` + canon + 逾期伏笔 + 人物状态轨迹 + 技能包。

### Step 5 · 百万字 bench

1. 新增 `scripts/bench-longform.ts`（npm script `bench:longform`），用 `LJ_DB_PATH` 指向 `.tmp-bench-1m/bench.db`：
   - 复制 `data/lingjing.db` 结构；
   - 生成 1 个临时作品：333 章 × 3000 字 ≈ 99.9 万字、17 卷、333 条已确认摘要、33 条 arc、17 条卷记忆、1 条全书总纲、约 1500 条 canon facts、人物与伏笔若干；
   - 实测：章节列表查询/JSON 体积、单章详情读取、`buildMemoryBundle` + `memoryStats` + `formatLayeredRecap` 装配耗时与 token、TXT/DOCX/EPUB 整本导出耗时与产物大小；
   - 输出表格，结束删除临时库。
2. 保留现有 `scripts/bench-workspace.mjs`，npm `bench` 同时指向两者或分别保留。

### Step 6 · 验证

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `NODE_OPTIONS=--max-old-space-size=4096 npm run build`
- `npm run bench:longform`，采集百万字数据
- 单元测试补充：分块预算截断、分层回放覆盖区间、批量选章与成本估算（临时库，不调 AI）
- 清理 `.tmp-bench*`，确认作品 9/10 未变；不提交 Git。

## 四、涉及文件

| 文件 | 改动 |
|------|------|
| `lib/memory.ts` | 分块预算、截断、`memoryStats.budget` |
| `lib/longform.ts` | 若需暴露自动流水线辅助函数（pending 段排序/阈值） |
| `lib/actions/longform.ts` | `autoBuildMemoryAction`、`summarizeMissingAction` |
| `lib/actions/write.ts` | 审阅通过后台摘要、确认摘要后自动压缩 |
| `components/workspace/LongformTab.tsx` | 补齐摘要按钮、上下文预算卡 |
| `components/editor/ChapterEditor.tsx` | stats 类型、ContextPanel 预算展示、定稿后自动预验 |
| `lib/batch.ts`（新增） | 批量选章、成本估算 |
| `app/api/generate/batch/route.ts`（新增） | 批量 SSE |
| `components/workspace/BatchGenerateCard.tsx`（新增） | 批量入口 |
| `components/workspace/OutlineTab.tsx` | 挂载批量卡片 |
| `scripts/bench-longform.ts`（新增） | 百万字压测 |
| `package.json` | 增加 `bench:longform` |
| `tests/longform.test.ts`（新增） | 预算/分层/批量估算测试 |

## 五、风险与回滚

- **AI 自动压缩消耗积分**：单次确认最多 2 arc + 1 volume + 1 全书总纲；失败保留 pending，可手动重试。若用户不希望自动消耗，可在 `confirmSummaryAction` 中去掉 `after()` 调用，其他改动不受影响。
- **批量生成中断**：复用 `generateStream` 已有中断退款；SSE 断开即取消，不会继续扣费。
- **数据库**：仅读取现有表，不新增表/列；bench 使用临时库。改库前按约定备份 `data/lingjing.db`。
- **回滚**：新增文件可删除；对现有文件的改动均为局部函数追加，按 Git 差异可逐文件回退（不提交 Git，仅工作区）。

## 六、验收标准

1. 定稿/审阅通过后，无需额外点击即可得到 L0 摘要；确认摘要后长线页的待压缩段自动减少，建出卷后全书总纲自动刷新。
2. 长线页能一键补齐缺失摘要，并有成功/失败章号。
3. 大纲页可批量生成 N 章，页面实时显示进度，可停止且不继续扣费；再次进入可从下一未写章继续。
4. 编辑器上下文面板与长线页显示各块预算、实际占用与截断原因。
5. 定稿后自动展示五标准预验结果。
6. 百万字 bench 输出：章节列表查询耗时/体积、记忆装配耗时/token、整本 TXT/DOCX/EPUB 导出耗时与大小。
7. typecheck / lint / test / build 全通过；真实作品 9/10 内容未变；不提交 Git。
