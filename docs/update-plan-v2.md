# 灵境·长文引擎 更新方案 v2

> 制定日期：2026-11-01
> 依据：代码实测体检（含压测基准）+ 旧版 `docs/update-plan.md` 完成度复核
> 旧版计划的大部分条目已落地，本版只收录「还没做、且对长文写作真正有价值」的事项。

---

## 一、体检结论

### 1.1 基线是健康的

| 检查项 | 结果 |
| --- | --- |
| `tsc --noEmit` | 通过，0 错误 |
| 数据层 | 39 表 / 22 索引，类型定义覆盖完整 |
| 工程底座 | 备份恢复脚本、全局错误边界、四类角色权限校验、失败自动退款，均已具备 |
| 旧计划 P0 | 100% 完成 |
| 旧计划 P1 | 6/7 完成（仅「段落级 AI 四件套」缺扩写/缩写/改写/按续） |
| 旧计划 P2 | 5/6 完成（发布检查单仅有黄金三章，未成体系） |
| 旧计划 P3 | 3/3 完成 |

结论：**不需要重构，需要聚焦优化 + 补关键能力**。

### 1.2 实测瓶颈（300 章 / 90 万字作品压测）

| 指标 | 实测值 | 说明 |
| --- | --- | --- |
| 切一次 Tab 传输量 | **1.34 MB（gzip）/ 5.62 MB（原始）** | 工作台 14 个 Tab 共用一个 `loadWorkspace` |
| 同场景仅元数据 | **2.7 KB** | 差 **500 倍** |
| `loadWorkspace` 单次查询数 | 25+ 条 SQL + 6 项重计算 | 每次切 Tab 全量重跑 |
| AI 整章生成 | 一次性返回，超时 150s | 用户盯 60–150 秒空白转圈 |
| WAL 文件 / 主库 | 4.1 MB / 413 KB | 无自动 checkpoint，已膨胀 10 倍 |
| 首页作品列表 | 每部作品 7 个相关子查询 | 作品数增长后线性劣化 |

**最大问题定位**：`lib/workspace.ts:103` 用 `SELECT * FROM chapters` 把每章的 `draft` 和 `final` **全文**读进内存，再作为 props 下发给 14 个 Tab 客户端组件。而实测这 14 个 Tab 里只有 4 个（Outline / Stats / Overview / Memory）引用正文，且仅用于字数统计与片段展示——没有一个需要全文。

---

## 二、性能优化

> 执行状态：P0 三项已于 2026-11-01 完成，见文末「执行记录」。

### P0 · 必做（预计 3 天）

#### P0-1 章节正文按需加载 ✅ 已完成

| 项 | 内容 |
| --- | --- |
| 问题 | 工作台每次切 Tab 下载 1.34 MB，99.8% 是没被渲染的正文 |
| 改法 | ① `lib/workspace.ts` 章节查询改为显式列，**剔除 draft / final**，改由 SQL 产出 `has_body` / `body_chars`<br>② 新增 `ChapterMeta` 类型与 `loadChapterBody()` / `getChapterContentAction()` 按需取正文<br>③ 5 个 Tab 的正文判空改用 `has_body`，字数改用 `word_count \|\| body_chars`<br>④ `CoWriteTab` 改为进入后按需拉取，带「读取中」态<br>⑤ 章节编辑页 `chapters/[chapterId]/page.tsx` 本就独立查询，未受影响 |
| 实测结果 | 300 章 / 90 万字：**gzip 1.34 MB → 3.0 KB（缩小 53 倍）**，查询 34.9 ms → 5.1 ms；单章正文按需读取 0.17 ms |

#### P0-2 加加载骨架与路由反馈 ✅ 已完成

| 项 | 内容 |
| --- | --- |
| 问题 | 全站无 `loading.tsx`，任何导航都是硬等待 |
| 关键约束 | 工作台 14 个 Tab 走 `?tab=` 切换，属于**同一路由段的 searchParams 变化，`loading.tsx` 不会重新触发**。只加骨架无法覆盖切 Tab 场景 |
| 改法 | ① 新增 `app/app/loading.tsx`、`app/app/works/[id]/loading.tsx`、`app/admin/loading.tsx`，尺寸对齐真实布局，避免跳版（首次进入生效）<br>② 新增 `components/shell/RouteProgress.tsx`：站内链接点击即显示 2px 顶部进度条，路由落地自动收起，8 秒兜底——覆盖切 Tab 的即时反馈 |
| 验收 | 首次进入页面见骨架而非白屏；切 Tab 立刻有进度反馈 |

#### P0-3 数据库连接参数调优 ✅ 已完成

| 项 | 内容 |
| --- | --- |
| 问题 | 仅设 `journal_mode=WAL` 与 `foreign_keys`，无并发等待、无 checkpoint 策略 |
| 改法 | `lib/db.ts` 的 `getDb()` 补充：<br>`busy_timeout = 5000`（并发写排队而非直接抛 SQLITE_BUSY）<br>`synchronous = NORMAL`（WAL 下足够安全且更快）<br>`cache_size = -20000`（约 20MB 页缓存）<br>`wal_autocheckpoint = 512`（约 2MB 触发收并）<br>并在 `scripts/backup.mjs` 备份前执行 `PRAGMA wal_checkpoint(TRUNCATE)` |
| 实测结果 | 六项 PRAGMA 全部生效（cache_size 19.5MB、autocheckpoint 2MB）；`integrity_check` 返回 ok；收并后 WAL 由 4.1 MB 归零，主库仍为 413 KB |

### P1 · 强烈建议（预计 5 天）

#### P1-1 AI 生成流式化

| 项 | 内容 |
| --- | --- |
| 问题 | `lib/ai/gateway.ts:108` `requestJSON` 一次性取完整响应，3000 字整章要等 60–150 秒 |
| 改法 | ① 新增 `generateStream()`，走 `ReadableStream` 转发 SSE，逐 token 下发<br>② `lib/ai/chapter.ts` 生成类任务改流式通道<br>③ 前端 `ChapterEditor` 接流式渲染，带「停止生成」<br>④ 计费复用现有逻辑：**开流前预扣 → 结束后按实际 usage 补退**（`gateway.ts:371-393` 已有差额结算，直接沿用） |
| 验收 | 首 token **< 3 秒**；中途停止能正确结算并退还差额 |

#### P1-2 Tab 重计算懒加载

| 项 | 内容 |
| --- | --- |
| 问题 | `loadWorkspace` 无条件执行 `detectMemoryConflicts` / `writingStats` / `structuralIssues` / `rhythmHealth` / `pitfallState` / `goldenThree` / `buildMemoryBundle`，切到「发布导出」也要算一遍质量检查 |
| 改法 | 签名改为 `loadWorkspace(workId, tab?)`，按 Tab 白名单选择性计算：<br>`quality` → issues / rhythm / pitfalls / golden<br>`memory` → conflicts / memoryBundle<br>`stats` → writingStats<br>其余 Tab 跳过 |
| 验收 | 非质量类 Tab 的 DB 查询数从 25+ 降到 **< 10** |

#### P1-3 首页作品列表聚合化

| 项 | 内容 |
| --- | --- |
| 问题 | `app/app/page.tsx:34-45` 每部作品 7 个相关子查询，20 部作品 = 140 次子查询 |
| 改法 | 改为一次 `LEFT JOIN ... GROUP BY w.id` 聚合，结果转 `Map` 拼装；删掉 `:58` 处 `SELECT *` 取整章正文的写法，改取 `id, title, idx` |
| 验收 | 20 部作品时首页查询 **< 5 ms** |

### P2 · 有收益再排（预计 3 天）

| 项 | 内容 | 验收 |
| --- | --- | --- |
| P2-1 缓存表清理 | `ai_cache` 只增不减，长 prompt 单条数十 KB。加 `created_at` + 定期清理（>30 天或 >5000 条），挂到备份脚本 | 缓存表稳定 < 100 MB |
| P2-2 图谱渲染降级 | `GraphTab` 1067 行、`OutlineTab` 967 行，全量节点一次渲染。超 200 节点改分卷分片或概要视图 | 300 章作品图谱首屏 < 1 秒 |
| P2-3 基准脚本固化 | 把本次压测沉淀为 `scripts/bench-workspace.mjs` + `npm run bench`，每次优化前后留数字 | 可重复对比 |

---

## 三、功能新增

按「长文写作真实痛点 × 现有代码基础」排序，每项都已确认技术可行。

### F1 · 全文检索（最高优先）

| 项 | 内容 |
| --- | --- |
| 痛点 | 百万字作品**搜不到任何东西**。想找「上次写到那个令牌是哪章」只能人工翻。旧计划完全没覆盖 |
| 现状 | 全项目零搜索能力（无 FTS、无 LIKE 查询）；已实测 **FTS5 在当前 SQLite 构建中可用** |
| 实现 | ① 建 `chapters_fts` FTS5 虚表（title / draft / final），触发器同步<br>② 建 `entities_fts` 覆盖人物卡、世界规则、伏笔、章节摘要<br>③ 顶层搜索框（`Cmd/Ctrl+K`），结果按章节 / 人物 / 设定 / 伏笔分组<br>④ 点击跳转对应章节并高亮关键词<br>⑤ 支持按卷、按时间范围过滤 |
| 工作量 | 约 4 天 |
| 价值 | 作品越长价值越大，是百万字产品的**底线能力** |

### F2 · 流式生成 + 分段续写

| 项 | 内容 |
| --- | --- |
| 痛点 | 3000 字一次生成常被截断或跑偏，且等待期完全无反馈 |
| 现状 | 生成走非流式单次请求；`maxTokens` 默认 4096，长章已接近上限 |
| 实现 | ① 依托 P1-1 流式通道<br>② 长章按 800–1000 字分段生成，每段带入「已写部分末尾 500 字 + 本章任务卡」保证衔接<br>③ 支持单段重写而不影响其他段<br>④ 生成中可停止，已产出部分保留为草稿 |
| 工作量 | 约 3 天（流式通道完成后） |
| 价值 | 直接解决「AI 写长了就散」这个长文创作第一痛点 |

### F3 · 段落级 AI 四件套

| 项 | 内容 |
| --- | --- |
| 痛点 | 现有 `cowrite.ts` 只有润色、校对、去 AI 味，缺**扩写 / 缩写 / 改写 / 按续**。旧计划 P1 遗留项 |
| 现状 | `AssistMode = 'continue' \| 'polish' \| 'options' \| 'check' \| 'proofread' \| 'deslop' \| 'screenplay'` |
| 实现 | ① `AssistMode` 扩展 `expand` / `condense` / `rewrite` / `continueFrom`<br>② 复用现有「选中文本 → 预览 → 手动插入」链路，**不自动覆盖正文**<br>③ 编辑器选中态浮条提供四个入口 + `Cmd+J` 快捷唤起 |
| 工作量 | 约 2 天 |
| 价值 | 补齐旧计划缺口，日常改动频率最高的操作 |

### F4 · 伏笔看板独立视图

| 项 | 内容 |
| --- | --- |
| 痛点 | 伏笔超期提示现在埋在 `MemoryTab:50` 的几个数字里，作者看不到全貌 |
| 现状 | `foreshadowings` 表已有 `due_chapter` / `status`，`MemoryTab` 有 `overdue` 计算 |
| 实现 | ① 顶栏新增「伏笔」入口<br>② 四栏分组：待收 / 临近（10 章内到期）/ 超期 / 已收<br>③ 每张卡显示：埋设章、计划回收章、当前章距到期章数、回收方案<br>④ 超期项红色标记 + 一键作废；点击直达相关章节 |
| 工作量 | 约 2 天 |
| 价值 | 长文最易崩的地方就是伏笔失控，这是产品的差异化卖点 |

### F5 · 发布检查单统一面板

| 项 | 内容 |
| --- | --- |
| 痛点 | 黄金三章检查在 `PublishTab:141`，质量防线在 `QualityTab`，摘要确认在记忆库，发布前要跑三个地方 |
| 现状 | 检查逻辑已存在（`lib/checks.ts` + `goldenThree`），缺汇总 |
| 实现 | ① 一页清单：黄金三章 → 摘要确认 → 错别字/排版 → 平台字数区间 → 伏笔未收提醒<br>② 未通过项可**跳转到具体章节**修复<br>③ 全部通过后解锁「导出并发布」 |
| 工作量 | 约 2 天 |
| 价值 | 把已有能力串成闭环，几乎零新增逻辑 |

### F6 · 前情提要生成

| 项 | 内容 |
| --- | --- |
| 痛点 | 隔几天回来写，忘了前面写到哪；开新卷也需要给读者一份回顾 |
| 现状 | `summaries` 表已有每章核心事件 / 人物变化 / 揭示 / 伏笔出入，数据齐备 |
| 实现 | ① 基于已有章节摘要（不重读全文）生成 300–500 字回顾<br>② 两种口吻：**作者视角**（我写到哪了）/ **读者视角**（前情提要，可直接发平台）<br>③ 支持按卷、按最近 N 章生成 |
| 工作量 | 约 1.5 天 |
| 价值 | 复用已有摘要数据，边际成本极低 |

### F7 · 多模型对比生成（增强项）

| 项 | 内容 |
| --- | --- |
| 痛点 | 同一章不知道哪个模型写得好，现在只能生成一次再重生成，前一次就没了 |
| 现状 | 已有 15 个模型配置、`work.locked_model` 锁模型、多 Key 轮询 |
| 实现 | ① 章节生成支持「双模型并排」，同 prompt 各出一版<br>② 左右对比，选中一版写入草稿<br>③ 两版都计费，展示各自消耗 |
| 工作量 | 约 2 天 |
| 价值 | 提升生成质量上限，也让多模型配置真正被用起来 |

---

## 四、执行排期

| 阶段 | 内容 | 产出 |
| --- | --- | --- |
| 第 1 周 | P0-1 / P0-2 / P0-3 | 切 Tab 传输降到 50KB 内；有骨架屏；WAL 受控 |
| 第 2 周 | P1-1 流式通道 + F2 分段续写 | 首 token < 3 秒；长章不再截断 |
| 第 3 周 | F1 全文检索 + P1-2 / P1-3 | `Cmd+K` 全书可搜；Tab 查询数减半 |
| 第 4 周 | F3 段落四件套 + F4 伏笔看板 + F5 检查单 | 旧计划 P1/P2 缺口补齐 |
| 之后 | F6 前情提要 / F7 多模型对比 / P2 项 | 按需排入 |

排序逻辑：**先让现有功能变快（用户立刻有感）→ 再补最痛的检索 → 最后加新能力**。性能项不涉及表结构，可与功能项并行。

---

## 五、验证流程

每完成一项，按以下顺序过一遍：

```bash
# 1. 类型检查（必须 0 错误）
/d/nodejs/node node_modules/typescript/bin/tsc --noEmit

# 2. 生产构建（构建前先停 dev server，避免产物目录争用）
PATH="/d/nodejs:$PATH" npm run build

# 3. 基准对比（P2-3 落地后）
npm run bench
```

关键验证点：

- **P0-1**：300 章作品切任意 Tab，DevTools → Network → 该请求 Response Size < 50 KB
- **P0-3**：连续 20 次并发保存章节，无 `SQLITE_BUSY`；`lingjing.db-wal` < 2 MB
- **P1-1**：整章生成首 token 时间 < 3 秒；中途停止后积分按实际用量结算
- **F1**：搜「令牌」，能跨章节正文 + 人物卡 + 伏笔命中并跳转
- **F4**：故意让伏笔超期，看板能正确归入「超期」并标红

> ⚠️ **环境前置**：项目依赖按 Node 24 编译（ABI 137）。WorkBuddy 内置 Node 22（ABI 127）优先级更高，直接 `npm run dev` 会 `ERR_DLOPEN_FAILED`。所有命令须显式走 `/d/nodejs/node`，或把 `/d/nodejs` 前置到 PATH。

> ⚠️ **数据安全**：涉及表结构变更（F1 建 FTS 表）前先 `npm run backup`；恢复用 `npm run restore -- <备份文件>`，且必须先停 dev server。

---

## 六、风险与取舍

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| P0-1 改造遗漏正文依赖 | 某个 Tab 显示空白或字数为 0 | 逐个 Tab 回归；`bodyPreview` 兜底 |
| 流式化改动计费链路 | 扣费不准或重复扣 | 复用现有「预扣 + 差额结算」，先跑失败退款实测 |
| FTS5 触发器与批量导入冲突 | 导入 TXT 时索引不同步 | 导入后统一重建索引，不用触发器逐条同步 |
| 无 git 仓库 | 优化出问题无法回滚 | **建议先 `git init` 并提交当前基线**，再动代码 |
| 单进程 SQLite | 多用户并发生成时写锁竞争 | 短期靠 `busy_timeout` + WAL；用户量上来再评估迁移 |

---

## 附：与旧版计划的差异

旧版 `docs/update-plan.md` 是「从 0 到 1」的建设清单，已完成 90% 以上。

本版是「从 1 到 10」的优化与增强清单，**不重复旧版已完成项**，只补三块：

1. **性能**：旧版只提「页面加载无明显变慢」，没有量化指标；本版给出实测数字与验收阈值
2. **检索**：旧版完全未涉及，但这是百万字产品的底线能力
3. **长文专属能力**：分段续写、伏笔看板、前情提要——旧版偏工程基建，这些才是写作场景的真实痛点

---

## 执行记录

### 2026-11-01 · P0 三项完成

先建立 git 版本基线（此前项目无版本控制），再逐项改造。

**改动文件**

| 文件 | 改动 |
| --- | --- |
| `lib/types.ts` | 新增 `ChapterMeta`（章节元数据，显式不含 draft / final） |
| `lib/workspace.ts` | 章节查询改显式列 + `has_body` / `body_chars`；新增 `loadChapterBody()` |
| `lib/actions/write.ts` | 新增 `getChapterContentAction()`（按需读正文，含权限校验） |
| `lib/db.ts` | 六项 PRAGMA：busy_timeout / synchronous / cache_size / wal_autocheckpoint |
| `scripts/backup.mjs` | 备份前 `wal_checkpoint(TRUNCATE)` |
| `scripts/bench-workspace.mjs` | 新增可复现基准脚本（`npm run bench`） |
| `components/ui/Skeleton.tsx` | 新增骨架原语 |
| `app/app/loading.tsx`、`app/app/works/[id]/loading.tsx`、`app/admin/loading.tsx` | 三处加载骨架 |
| `components/shell/RouteProgress.tsx` | 顶部路由进度条，覆盖 searchParams 切 Tab |
| `components/workspace/*` | Outline / Overview / Memory / Publish / Stats / CoWrite 六个 Tab 适配元数据 |

**验证结果**

- `tsc --noEmit`：0 错误
- `npm run build`：成功，26 个路由
- 生产服务冒烟：`/` 200、`/login` 200、`/register` 200、`/app` 307（未登录重定向正常）
- `npm run bench`（300 章 / 90 万字）：
  - 切 Tab 传输 gzip **1.34 MB → 3.0 KB**（缩小 53 倍）
  - 章节列表查询 **34.9 ms → 5.1 ms**
  - 单章正文按需读取 **0.17 ms**
- 数据库：`integrity_check` = ok；WAL 收并后由 4.1 MB 归零

**一处与原计划的偏差**

原计划 P0-2 仅靠 `loading.tsx` 达成「切 Tab 有反馈」，实际不成立——切 Tab 是同一路由段内的 searchParams 变化，不会触发 `loading.tsx`。已补 `RouteProgress` 覆盖该场景，骨架仅负责首次进入。

**遗留观察**

- `CoWriteTab` 与「写作台」在功能上有重叠（都能编辑并保存正文），后续可考虑合并或明确分工
- `StatsTab` 字数取 `word_count || body_chars`，`word_count` 由保存时 `countWords` 写入，与改造前显示一致

---

### 2026-11-01 · P1 / P2 与功能项完成

P0 之后的剩余项一次性做完，累计 10 项改动。

#### 性能与工程（P1 / P2）

| 项 | 做法 | 结果 |
| --- | --- | --- |
| P1-2 Tab 懒计算 | `loadWorkspace(workId, tab?)` 按 Tab 跳过派生计算，未识别的 tab 自动回退全量 | 切到「发布导出」不再跑质量四件套；只读成员被回退到 overview 时不会缺数据 |
| P1-3 首页聚合 | 7 个相关子查询 → 4 条按 work_id 聚合 + Map 拼装；`SELECT *` 取整章正文改为只取元数据 | 查询数从「作品数×7」降为固定 4 条 |
| P2-1 缓存清理 | `maybePruneCache()`：删 30 天前与超过 5000 条的记录，meta 记录时间戳，24 小时最多跑一次 | `ai_cache` 不再无限膨胀 |
| P2-3 基准固化 | `scripts/bench-workspace.mjs` + `npm run bench` | 可复现对比 |

#### 真流式生成（P1-1）

原实现的 `app/api/generate/chapter/route.ts` 是**假流式**：先等上游写完整章，再把结果切片加 22ms 延迟"播"出来，用户仍要干等 60—150 秒。

- `lib/ai/gateway.ts` 新增 `generateStream()`：直接转发上游 `stream: true` 的增量
- 计费与非流式完全一致：开流前预扣 → 结束后按实际 token 结算 → 失败或中断全额退款
- Anthropic 协议暂回退为一次性返回（其流式格式不同，避免引入未验证路径）
- 事件协议保持不变（status / meta / chunk / done / error），前端零改动

#### 功能项

| 功能 | 实现要点 |
| --- | --- |
| F1 全文检索 | **不用 FTS5**：unicode61 不分中文词、trigram 要求 ≥3 字符（「令牌」这类双字词直接失效）。改用 `instr()` 子串匹配，实测 90 万字 13ms。覆盖章节正文/标题、人物卡、世界规则、伏笔、章节摘要，`lib/search.ts` + `SearchPanel`（顶部按钮 + Ctrl/⌘+K） |
| F2 分段续写 | 按约 900 字一段接力，每段带「已写末尾 500 字」，用按 token 计费的 `write_chapter_seg`，多段累加与一次性生成成本相当；编辑器加「分段生成（防截断）」按钮 |
| F3 段落四件套 | `AssistMode` 扩展 expand / condense / rewrite / from；复用「选中 → 预览 → 手动插入」链路；「按意图续写」带一个意图输入框 |
| F4 伏笔看板 | 复核发现原计划判断有误——六组筛选 + 计数 + 登记编辑**已经存在**。只补了缺的部分：剩余/超期章数提示、点「去第 N 章」直达章节 |
| F5 发布检查单 | 黄金三章 + 摘要回写 + 字数节奏 + 伏笔超期汇总成一页，带通过进度与「去处理」跳转 |
| F6 前情提要 | 只读已确认摘要（不重读正文），作者视角 / 读者视角两种口吻，工具箱入口 |
| F7 双模型对比 | `previewChapterContent()` 只生成不落库（原 `generateChapterContent` 会互相覆盖 draft），两版并排，选定后写入草稿 |

#### 验证结果

- `tsc --noEmit`：0 错误
- `npm run build`：成功，26 个路由
- 生产服务实跑 14 个 Tab：全部 200
- 新 UI 渲染抽检：cowrite 四件套 4/4、toolbox 前情提要+对比 3/3、publish 检查单 3/3、顶部搜索按钮 OK
- 搜索 SQL 在真实数据上命中并返回正确片段
- 新增 7 条任务价目全部落库（含 token 计费的 `write_chapter_seg`）

#### 需要真实 Key 才能验证的部分

以下三项的**成功路径**尚未实测（当前环境无可用 API Key），只验证了类型、构建、错误分支与计费代码路径：

1. `generateStream` 的真实增量到达时间（目标首 token < 3 秒）
2. 分段生成的段间衔接质量
3. 双模型对比的并发成败混合处理

建议首次接入 Key 后按此顺序测一遍：整章流式 → 中断退款 → 分段生成 → 对比生成。

---

### 2026-11-01 · 完善与修复

自查上一轮改动，补掉 5 个缺口，其中 2 个是真实缺陷。

#### 1. 流式生成无法中途停止（功能缺口）

上一轮加了流式，却没做「停止」——方案里承诺的「中途停止能正确结算并退还差额」是空头支票。

- 前端 `ChapterEditor` 加 `AbortController`，三处生成入口在流式中变成「停止生成」按钮
- 离开页面时自动 abort，避免后台继续烧 token
- 服务端 `GenerateOptions.signal` → `generateStream` 内部与外层 controller 联动 → 中止上游请求
- 中断按失败处理：全额退款 + 写 failed 日志，前端提示「已停止生成，积分已全额退回」

#### 2. 分段生成后段失败会丢掉前段内容（真实缺陷）

原实现里第 2 段抛错会让整个函数中断，第 1 段已扣费且内容不落库——用户白花钱。

- 循环内逐段容错：第一段失败才整体抛出；后续段失败则保留已生成内容并写库
- 返回 `interrupted` / `failReason`，前端提示「已保留生成完成的部分」

#### 3. 分段生成定价差 16 倍（真实缺陷）

原本给 `write_chapter_seg` 用 `pricing_mode='token'`，实测一章三段只要约 9 积分，而整章固定价 150——**会被当漏洞刷**。

- 改为按段固定价 40 积分，段数锁在 2—4 段，总价 80—160，与整章一口价基本对齐
- migrate 里加 `UPDATE ... WHERE pricing_mode <> 'task'`，老库同步纠正
- 清掉占位的 `compare_generate` 价目（对比生成实际按 `write_chapter × 2` 计费）

#### 4. 只读成员可调用 AI 生成（权限缺口）

`previewChapterContent` 与 `generateRecap` 只校验了「是否成员」，没拦 viewer，只读成员能扣费生成。

- 两处都补 `role === 'viewer'` 拦截

#### 5. 压测脚本空库崩溃

`bench-workspace.mjs` 在没有任何用户时会 `owner.id` 报错，改为友好退出。

#### 验证

- `tsc --noEmit`：0 错误
- `npm run build`：通过，26 路由
- 迁移验证：`write_chapter_seg` 由 `token/0` 变为 `task/40`，`compare_generate` 已删除，全库 token 模式任务归零

#### 记录：并发扣费的已知边界

`debitUser` 是「读—算—写」而非原子 UPDATE。当前单进程部署下不会出问题（better-sqlite3 同步执行，两次扣费不会交错）。**若将来改成多进程 / PM2 cluster，必须改为原子写法**，否则并发扣费会少扣。

---

### 2026-11-01 · 兼容性加固与二轮修复

这轮重点不是加功能，而是**验证已写的东西在真实环境下会不会崩**。

#### 1. 上游模型请求的兼容性雷（真实风险）

检查发现库里 15 个模型有 13 个是 `openai` provider，但 model_id 是 `gpt-5.6-sol` / `claude-fable-5` / `gemini-3.8-flash` 这类聚合网关命名——请求行为不可预测。两处硬伤：

- **`stream_options: { include_usage: true }`**：不少网关与国产厂商不认这个字段，直接 400 会把整条流打断。已移除，输出 token 改用 `estimateTokens` 估算（中文偏差约 5%，不影响结算逻辑）。
- **`max_tokens` vs `max_completion_tokens`**：GPT-5 / o 系只认后者。抽出 `chatBody()` 统一组装请求体，先按模型命名猜一个字段，被 400 拒绝且错误信息提到参数名时**自动换字段重试一次**（流式与非流式都覆盖）。

#### 2. 搜索摘录取错字段（真实 bug）

原 SQL 用 `COALESCE(NULLIF(final,''), draft)` 统一取正文。但定稿后重新生成会让 `final` 与 `draft` 同时存在且内容不同——此时搜只在草稿里出现的关键词，摘录会从定稿开头截取，**显示的片段和命中完全对不上**。

已改为按「哪个字段真正命中」分别截取，并用三种场景做了验证：词在草稿 / 词在定稿 / 只有草稿无定稿，全部正确。

#### 3. 流式生成时旧正文瞬间消失（体验缺陷）

`displayContent = streaming ? streamText : content`——点下生成的一瞬间 `streamText` 是空的，正文区整块变白，用户会以为稿子丢了。改为 `streamText || content`：没收到第一个字之前继续显示旧正文，收到后再逐字替换。

#### 4. 对话里整章生成无预期提示

「对话即创作」的 `chapter_generate` 走非流式通道，要等 1—2 分钟。点「接受并落盘」时先提示等待时长，避免用户以为卡死。

#### 5. 死代码清理

`loadChapterBody()` 加了却没人调用（实际用的是 `getChapterContentAction`），已删除。

#### 验证

| 项目 | 结果 |
| --- | --- |
| 数据完整性体检 | 孤儿章节/摘要/人物/版本 0，负积分 0，无效状态 0，章节号重复 0，`word_count` 与实际正文不一致 0 |
| SSE 解析边界 | 整块 / 逐字节 / 7 字节切片 / `\r\n`+事件行 / 末尾 usage，5 种分片全部还原正确 |
| 搜索 SQL | 真实库搜「南城」命中且摘录从命中位置起；临时库三场景字段选择全对 |
| `tsc --noEmit` | 0 错误 |
| `npm run build` | 通过，26 路由 |

#### 遗留

- 「对话即创作」里生成整章仍是同步等待，没有流式。彻底解决需要把动作执行改成后台任务队列 + 前端轮询，改动较大，暂记待办。
- `temperature` 参数对 o1 系可能被拒，当前不做自动降级（错误信息里能看到原因，换模型即可）

---

### 2026-11-01 · 引用稳定性与交互细节

这轮从「React 引用稳定性」切入，揪出一个可能引发死循环的根因问题。

#### 1. Toast 的 `toast` 函数引用不稳定（根因级缺陷）

`ToastProvider` 里 `const toast = (…) => {…}` 每次渲染都是新函数，`value={{ toast }}` 也是新对象。凡是把 `toast` 放进 `useCallback` / `useEffect` 依赖的组件都会被动重跑。

最危险的组合在 `CoWriteTab`：

```
loadBody = useCallback(…, [toast])          // toast 变 → loadBody 变
useEffect(…, [chapterId, loadBody])          // loadBody 变 → 重新拉正文
```

一旦拉取失败就会 `toast(错误)` → Provider 重渲染 → `toast` 变化 → effect 重跑 → 再次失败……**形成死循环**。`useAutoToast` 也会因此重复弹窗。

修复：`toast` 用 `useCallback(…, [])`（内部只用稳定的 `setItems`），`value` 用 `useMemo`。这是一处改动、全站受益。

#### 2. 搜索结果 loading 残留

清空输入框或关闭弹窗时没有复位 `pending`，上一个请求的转圈会一直挂在界面上。已补。

#### 3. 聊天记录与用量日志每次切 Tab 都在传

`chat_messages` 最多 80 条（每条几百字），却只有 ChatTab 用；`usage_logs` 只有总览与工具箱用。两者原先都是无条件查询。已加入按需映射（新增 `chat` / `usage` 两个 section，并把 toolbox 纳入映射表）。

#### 4. 数据库出错会显示「页面不存在」

`app/app/works/[id]/page.tsx` 原来是 `catch { notFound() }`——数据库异常也会渲染 404，用户会以为自己的书被删了。改为只对「作品不存在」走 404，其余异常抛给 `error.tsx` 显示可重试的错误页。

> 实测补充：即使正确调用 `notFound()`，响应状态码仍是 **200**——因为 `layout` 的侧边栏已经先行渲染并 flush，Next.js 无法再改 header。页面内容是正确的 404 页（含「404」「回到工作台」）。对登录后的应用内页面，这只影响 SEO，不影响用户；要真拿到 404 得把存在性校验提到 `layout` 或 middleware，收益不值这个改动。

#### 5. 弹窗缺 Esc 关闭与背景滚动锁

`Modal` 只支持点遮罩和点关闭按钮。已补 `Escape` 关闭 + 打开时锁 `body` 滚动（关闭/卸载时恢复）。`onClose` 用 ref 承接，避免内联箭头函数导致 effect 反复重绑。

#### 验证

- `tsc --noEmit`：0 错误
- `npm run build`：通过
- 客户端 bundle 复查：`.next/static` 中 `better-sqlite3` 命中 0 个文件（服务端代码未泄漏到客户端）
- CSS 类名核查：`field` / `hairline` / `glass` / `btn-*` / `prose-doc` 等 13 个自定义类全部有定义

> 附一条判断教训：`if grep … | head; then` 这种写法取的是 `head` 的退出码，永远为真，会被误判成「发现泄漏」。要用 `$(… | wc -l)` 取数量再判断。

---

### 2026-11-01 · 对话即创作专项

这个模块之前只做过顶部提示，这次完整走了一遍，改掉 1 个真实 bug 和 6 处体验问题。

#### 1. 聊天记录取的是最早 80 条（真实 bug）

原查询 `ORDER BY id ASC LIMIT 80`——取的是**最早** 80 条。聊过 80 条之后，**新消息永远显示不出来**，而且越聊越严重。

改为子查询先 `ORDER BY id DESC LIMIT 80` 取最近的，外层再正序排。

#### 2. 整章生成把整个面板卡死

`chapter_generate` 原来直接在对话里跑 `generateChapterContent`（非流式）。用户点「接受并落盘」后：整个 ChatTab 进入 pending，所有按钮禁用，等 1—2 分钟，还可能被网关超时打断。

改为**转交写作台**：服务端只标记动作完成并返回跳转地址，前端 `router.push` 到 `/chapters/{id}?generate=1`，编辑器落地即调流式通道。用户能看着逐字写出来、能随时停止。动作卡片显示「已转交写作台」而不是「已落盘」，如实反映没在这边生成。

编辑器侧用 `autoGenRef` 保证只触发一次，并立刻 `router.replace` 抹掉参数——否则刷新页面会再扣一次积分。

#### 3. 一个动作执行时全页按钮被锁

原本所有动作共用一个 `pending`。改为 `busyKey` 记录「哪条消息的第几个动作」在跑，只禁用那一张卡。

#### 4. 发完消息要等十几秒才看到自己说的话

加了乐观插入：发送瞬间先把用户消息渲染出来（半透明表示未确认），服务端返回后 `router.refresh()` 替换。失败则撤回但保留输入框内容方便重试。

#### 5. 提示词模板与后端能力不一致（真实不一致）

模板里让 AI 返回 `outline_update|...`，但 `acceptChatAction` **根本没实现 outline_update**——用户点接受就是「暂不支持该动作」。

重写模板 v2：
- 删掉不支持的 `outline_update`
- 把四种动作的 `payload` 结构写清楚（原来只有一个 `{...}`）
- 明确 `character_update` 可用的档案字段
- 要求 `target` 必须来自现状、不许虚构
- 明确不要输出 `before`/`after`（由系统计算，AI 编造会让 diff 显示垃圾）
- 最多 3 个动作

migrate 里按「版本 < 2 且内容长度 < 400」判断是否需要升级，避免覆盖运营在后台手改过的模板。

#### 6. 不支持的动作类型现在会提前标出

即使 AI 不听话返回了未知类型，卡片会显示「该动作暂不支持」并给出改写建议，只留一个「知道了」，不再让人点了才报错。

#### 7. 其他加固

- 新增「清空对话」（二次确认），聊天表长期不清理会一直涨
- 输入截断 500 字，避免超长正文直接灌进 prompt
- 服务端对 AI 返回的动作数做 `slice(0, 3)` 兜底

#### 验证

- `tsc --noEmit`：0 错误
- `npm run build`：通过
- 模板升级：`chat_command` 由 v1（295 字符）升到 v2
- chat Tab 正常渲染，动作卡片与清空按钮就位

---

# v3 安全与工程化优化计划

> 制定日期：2026-11-06
> 依据：2026-11-06 只读体检结论；2026-11-01 的 v2 功能优化已全部落地
> 变更前备份：`data/backups/lingjing-20261106-1743.db`（1.81 MB）
> 约束：不改写用户真实作品内容；保持现有 UI 与交互；完成后必须 `npm run typecheck` + `npm run build`；不提交 Git。

## 一、现状概述

- 项目形态：Next.js 15.5 App Router + React 19 + TypeScript 全栈单体，SQLite（`better-sqlite3`）单文件存储，Server Actions + SSE 接口，无 ORM，41 张表。
- 完成度：v2 的功能优化（流式生成、长篇分层记忆、技能市场、协作角色、计费、运营后台、图谱）已全部完成；生产构建存在，服务当前未运行。
- 数据规模：2 个用户、2 部作品、8 章、1,238 字、0 章定稿、4 个技能包、15 个模型、43 条任务价目、34 条用量、62 条流水。
- 结论：功能接近可用，短板集中在**安全基线、计费并发正确性、启动环境校验与工程化设施**。

## 二、问题清单与修复方案

### 阶段一 · 安全（必须）

#### 1. 管理员默认口令

- 表现与影响：老库管理员仍为 `admin1234`，公网可访问即等于后门；只改种子逻辑无法覆盖已存在账号。
- 修复方案：种子口令改为 `LJ_ADMIN_PASSWORD`，缺失时生成随机口令并仅在轮换/首次初始化时打印；启动迁移检测所有 admin 是否仍能通过 `admin1234`，命中即强制轮换并写审计；登录入口额外拒绝默认口令。
- 涉及文件：`lib/db.ts`、`lib/actions/auth.ts`、`lib/crypto.ts`。
- 风险与回滚：老库口令会被改写，回滚需恢复备份库并回退代码；随机口令只在日志出现一次，必须立即记录。
- 验收标准：用 `admin1234` 登录失败；用 `LJ_ADMIN_PASSWORD`（或日志中的随机口令）登录成功；库中不存在可通过默认口令验证的 admin。

#### 2. API Key 明文

- 表现与影响：`models.api_key` 明文入库，运营后台把原文下发到浏览器，管理员备份等于裸密钥包。
- 修复方案：新增 AES-256-GCM 加密层，密钥来源优先 `LJ_KEY_ENCRYPTION_SECRET`，否则使用自动生成的 `data/.key-secret`；启动时把历史明文迁移为密文；网关集中解密；运营后台只下发 `has_key` 布尔值；后台备份导出临时副本时清空 `models.api_key`。
- 涉及文件：新增 `lib/secrets.ts`；修改 `lib/db.ts`、`lib/ai/gateway.ts`、`lib/actions/admin.ts`、`app/admin/models/page.tsx`、`components/admin/ModelManager.tsx`、`app/api/admin/backup/route.ts`。
- 风险与回滚：加密密钥丢失将无法解密（须与数据库一起备份）；回滚需同时恢复库与代码，否则密文无法被旧代码读取。
- 验收标准：库中所有非空 `api_key` 均以 `enc:v1:` 开头；后台页面与接口不再返回 Key 原文；下载备份的 `models.api_key` 为空；缺失密钥源时启动报明确错误。

#### 3. 会话 Cookie Secure

- 表现与影响：会话 Cookie 无 `Secure`，HTTPS 下仍可能经 HTTP 泄露。
- 修复方案：按请求 `x-forwarded-proto` 判断自动加 `Secure`；支持 `LJ_COOKIE_SECURE=1` 强制开启；本地 HTTP 不开启以免登录失效。
- 涉及文件：`lib/auth.ts`。
- 风险与回滚：反代未透传协议时会保持非 Secure（功能不受影响）；可用环境变量强制。
- 验收标准：本地 HTTP 登录正常；模拟 `x-forwarded-proto: https` 时会话 Cookie 带 `Secure`。

#### 4. 统一入口防线与限流（必须）

- 表现与影响：鉴权分散在各页面，无统一拦截；登录与生成接口可被暴力刷取。
- 修复方案：新增 `middleware.ts`，保护 `/app`、`/admin`、写操作 API；无会话直接 401/重定向；新增进程内固定窗口限流（登录 10 次/5 分钟、AI 30 次/分钟、其他写 API 120 次/分钟），超限返回 429 + `Retry-After`。
- 涉及文件：新增 `middleware.ts`、`lib/rate-limit.ts`。
- 风险与回滚：限流为进程内计数，多实例不共享；误伤时可调阈值或临时移除 matcher。
- 验收标准：未登录访问 `/app` 跳登录、访问生成 API 返回 401；连续超限请求返回 429。

#### 5. CSRF（必须）

- 表现与影响：仅依赖 SameSite=Lax，跨站写请求缺少显式来源校验。
- 修复方案：middleware 对所有写方法（Server Actions 与 API）校验 `Origin`/`Referer` 与 `Host` 同源；`Sec-Fetch-Site: cross-site` 直接 403；支持 `LJ_ALLOWED_ORIGINS` 白名单。
- 涉及文件：`middleware.ts`。
- 风险与回滚：反向代理改写 Host 时可能误判，需配置允许来源；回滚只需移除同源校验分支。
- 验收标准：跨站 Origin 的 POST 返回 403；同源 Server Action 正常执行。

### 阶段二 · 计费与启动（必须）

#### 6. 原子扣费

- 表现与影响：`debitUser` 为「读余额—计算—写余额」，多进程/并发下可能少扣或扣成负数。
- 修复方案：用 `IMMEDIATE` 事务包裹读取、条件更新（`quota_points >= ? AND points >= ?`）与流水写入；退款、结算、管理调账同样事务化。
- 涉及文件：`lib/billing.ts`、`lib/ai/gateway.ts`。
- 风险与回滚：写锁时间变长，极端高并发下可能 `SQLITE_BUSY`；回滚恢复旧函数并保留备份。
- 验收标准：余额不足时扣费失败且余额不变；并发扣费不出现负余额；流水与余额一致。

#### 7. 启动脚本 Node 版本

- 表现与影响：`better-sqlite3` 原生模块与 Node ABI 绑定，版本不符直接 `ERR_DLOPEN_FAILED`。
- 修复方案：`启动网站.bat` 校验 Node 主版本（要求 24.x），并实际 `require('better-sqlite3')` 预检；失败时提示安装 Node 24 或执行 `npm rebuild better-sqlite3`，不继续启动。
- 涉及文件：`启动网站.bat`。
- 风险与回滚：仅增加前置检查，无运行时影响。
- 验收标准：Node 版本不符时输出中文指引并停止；版本正确时正常启动。

### 阶段三 · 功能缺口

#### 8. 图像模型与封面出图（必须）

- 表现与影响：15 个模型全为 `kind=chat`，封面第二步直接报「还没有配置图像模型」；后台编辑不允许改 `kind`，新建时也不保存端点/Key。
- 修复方案：后台 `kind` 可编辑、创建时保存 `api_base`/`api_key`（加密）；启动迁移在无图像模型时从现有 OpenAI 兼容通道自动接入 `gpt-image-1` 作为兜底，可后台改模型 ID。
- 涉及文件：`lib/db.ts`、`lib/actions/admin.ts`、`components/admin/ModelManager.tsx`、`lib/ai/gateway.ts`。
- 风险与回滚：自动接入的模型是否被第三方通道支持无法离线保证；可后台改为 `dall-e-3` 或禁用，不影响文本模型。
- 验收标准：`pickImageModel` 能取到 `kind=image` 模型；封面接口不再报「未配置图像模型」；后台新增/编辑图像模型生效。

#### 9. PDF 导出依赖浏览器（必须）

- 表现与影响：本机无 Chrome/Edge 时抛未处理异常，用户只看到 500。
- 修复方案：`buildPdf` 抛出可操作中文错误（安装浏览器 / `LJ_CHROME_PATH` / 改用 DOCX/EPUB）；导出路由捕获后返回 503 纯文本并附降级建议。
- 涉及文件：`lib/export/pdf.ts`、`app/api/export/[workId]/route.ts`。
- 风险与回滚：仅错误信息与状态码变化，不影响其他导出格式。
- 验收标准：移除浏览器路径后请求 PDF 返回 503 和明确指引；其他格式不受影响。

### 阶段四 · 工程化收尾（必须，除取舍项）

#### 10. ESLint 可用

- 表现与影响：`npm run lint` 无依赖、无配置，形同虚设。
- 修复方案：安装 `eslint` + `eslint-config-next`，新增 `.eslintrc.json`；只修复阻塞性错误与明显告警，不做大规模业务重构。
- 涉及文件：`package.json`、`package-lock.json`、`.eslintrc.json`。
- 风险与回滚：新版规则可能带来大量告警；可先降级为 warn。
- 验收标准：`npm run lint` 退出码 0。

#### 11. 最小自动化测试

- 表现与影响：零自动化测试，回归全靠手工。
- 修复方案：用 `node:test` + `tsx`，新增 `tests/`，覆盖鉴权角色判定、扣费余额与不足拦截、长篇记忆装配输出；`LJ_DB_PATH` 支持测试临时库。
- 涉及文件：`package.json`、`lib/db.ts`、新增 `tests/**`。
- 风险与回滚：测试使用临时库，不触碰真实数据；可随时删除 `tests/` 与 scripts。
- 验收标准：`npm test` 全绿，且运行后真实 `data/lingjing.db` 无变化。

#### 12. README

- 表现与影响：关键说明散落在 `docs/` 与 `.workbuddy`，新人无法快速上手。
- 修复方案：新增根 `README.md`，收敛技术栈、目录、启动、环境变量、数据库、备份恢复、安全配置与取舍项。
- 涉及文件：`README.md`。
- 风险与回滚：纯文档，无风险。
- 验收标准：按 README 可从零启动、备份、恢复、修改管理员口令。

#### 13. 工作区残留

- 表现与影响：`tsconfig.tsbuildinfo`、`.screenshots`、孤立 WAL/SHM 伴生文件、遗漏的忽略规则造成噪音与误提交风险。
- 修复方案：删除可再生成的残留；保留 `.workbuddy` 项目记忆；`.gitignore` 补 `coverage`、`.eslintcache`、测试临时文件、SQLite 伴生文件。
- 涉及文件：`.gitignore`、工作区文件。
- 风险与回滚：只删可再生成产物，不动源码、文档、作品数据与备份。
- 验收标准：`git status` 干净或仅显示本次源码改动；备份库与作品数据完整。

#### 14. notFound 返回 200（可修则修）

- 表现与影响：父级 layout 先 flush，作品不存在时页面内容是 404 但状态码 200，影响 SEO 与监控。
- 修复方案：优先尝试在页面 metadata 阶段做存在性检查并触发 `notFound()`；若 Next 流式限制导致状态码仍无法改写，则记录为已知限制，不做高风险路由重构。
- 涉及文件：`app/app/works/[id]/page.tsx`。
- 风险与回滚：metadata 增加一次查询；回滚删除该导出即可。
- 验收标准：不存在的作品返回 404；不存在时不泄露作品数据。

#### 15. Anthropic 流式与推理模型 temperature

- 表现与影响：Anthropic 走非流式回退；o1/o3/gpt-5 类模型可能拒绝 `temperature`，导致请求 400。
- 修复方案：实现 Anthropic SSE 流式解析（`content_block_delta` / usage）；按模型能力裁剪 `temperature`；无法真实验证的部分在结论中标注。
- 涉及文件：`lib/ai/gateway.ts`。
- 风险与回滚：上游协议差异可能导致流式解析失败；保留非流式兜底路径。
- 验收标准：Anthropic 模型可流式返回增量文本；推理模型请求不再携带不支持的参数。

### 取舍项（不在本轮强制实施）

| 项 | 现状 | 理由 |
| --- | --- | --- |
| 搜索换 FTS5 | `instr()` 全表扫描，90 万字实测 13ms | 当前规模完全够用，引入虚表与触发器会扩大迁移面；待真实用户量上来再做 |
| `CoWriteTab` 与写作台合并 | 两入口功能有重叠 | 合并涉及交互与用户习惯，非缺陷；保持现状避免 UI 回归 |

## 三、阶段顺序与进度

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 阶段一 | 1–5 安全基线 | 已完成 |
| 阶段二 | 6 原子扣费、7 启动校验 | 已完成 |
| 阶段三 | 8 图像模型、9 PDF 错误 | 已完成 |
| 阶段四 | 10–15 工程化收尾 | 已完成（14 与 15 见下方限制说明） |
| 收尾验证 | typecheck / build / HTTP 冒烟 | 已完成 |

> 本文档随执行推进更新状态；完成一项即改为「已完成」并补充验证结果。

## 四、v3 执行结果（2026-11-06 更新）

### 已完成项与验证证据

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 1 管理员默认口令 | 已完成 | 启动迁移检测到 admin 仍可用 `admin1234`，已自动轮换并写审计；登录入口额外拒绝默认口令。`npm test` 中「登录入口拒绝默认口令」通过 |
| 2 API Key 加密 | 已完成 | 启动日志「已将历史明文模型 Key 迁移为加密存储」；库中 16 条非空 Key 全部以 `enc:v1:` 开头；后台页面改为只下发 `has_key`；备份接口响应头 `X-Backup-Keys: stripped`，下载副本非空 Key 计数为 0 |
| 3 Cookie Secure | 已完成 | 按 `x-forwarded-proto` / `x-forwarded-ssl` / `LJ_COOKIE_SECURE` 判断，本地 HTTP 登录实测正常 |
| 4 middleware + 限流 | 已完成 | `GET /app` 无 Cookie → 307 跳登录；带会话 → 200；`POST /api/generate/chapter` 无 Cookie → 401 |
| 5 CSRF | 已完成 | `POST /api/covers/upload` 携带跨站 Origin → 403 |
| 6 原子扣费 | 已完成 | `debitUser`/`refundUser`/`adminAdjustUser` 改为 `IMMEDIATE` 事务 + 条件更新；`npm test` 覆盖扣费、余额不足抛错、退款与流水 |
| 7 启动脚本 Node 校验 | 已完成 | `启动网站.bat` 校验 Node 主版本 24.x，并在 `npm install` 后真实 `require('better-sqlite3')` 预检 |
| 8 图像模型 | 已完成 | 启动迁移自动接入 `gpt-image-1`（`kind=image, enabled=1, is_default=1`, id=25）；后台 `kind`/`api_base`/`api_key` 可配置 |
| 9 PDF 错误降级 | 已完成（已实机验证） | 用 `LJ_CHROME_PATH` 指向不存在的可执行文件启动服务，实测导出返回 `503 text/plain; charset=utf-8` + `X-PDF-Fallback: docx,epub,split`，正文为可操作指引；恢复环境后 PDF 正常 200 / 163,598 字节。`LJ_CHROME_PATH` 现为权威配置，配错时明确报错而不是悄悄改用其他浏览器 |
| 10 ESLint | 已完成 | 安装 `eslint@8.57.1` + `eslint-config-next`，新增 `.eslintrc.json`；`npm run lint` 退出码 0（仅告警） |
| 11 最小测试 | 已完成 | `npm test`：19 pass / 0 fail（鉴权角色、默认口令拒绝、扣费/退款、长篇记忆装配、密钥加解密、CSRF、限流、PDF 错误、SSE 解析与参数重试） |
| 12 README | 已完成 | 新增根 `README.md` 与 `.env.example` |
| 13 工作区清理 | 已完成 | 删除 `tsconfig.tsbuildinfo`、`.screenshots`、备份目录内 0 字节 `.db-wal` 与 `.db-shm`；`.gitignore` 补 `coverage/`、`.eslintcache`、`*.db-wal`、`*.db-shm`、`tests/*.tmp` |
| 14 notFound 200 | 结论：保持现状（已定位根因） | `generateMetadata` 检查无效，因为 `app/app/loading.tsx` + `app/app/works/[id]/loading.tsx` 两级 Suspense 边界让壳层先 flush。开发模式实测：单独移除任一层仍 200，两层同时移除才返回 404。移除会丢失现有加载骨架屏（交互回退），中间件方案又需为每次详情页导航增加一次内部请求且 Edge 无法读 SQLite，均判定为高风险，故保留 200 + 正确 404 内容 |
| 15 Anthropic 流式与 temperature | 已完成（分支已被单元测试覆盖，真实上游未验证） | SSE 解析抽到 `lib/ai/streams.ts`，`callAnthropicStream` 支持 SSE 与非 SSE 回退；`supportsTemperature` 对 gpt-5/gpt-6/o1/o3/o4 裁剪 `temperature`；OpenAI 流式/非流式与 Anthropic 的 400 温度错误去参重试用本地 HTTP 服务逐一测过（见 `tests/ai-stream.test.ts`）。因无真实 Anthropic/推理模型凭据，上游真实响应仍未端到端验证 |

### 处理结果汇总

- 备份：`data/backups/lingjing-20261106-1743.db`（1.81 MB），改库前完成。
- `npm run typecheck`：0 错误。
- `npm run lint`：退出码 0（仅未使用变量等告警）。
- `npm test`：19 pass / 0 fail（core 4 条 + 安全 5 条 + AI 流式/参数 10 条）。
- `npm run build`：成功，30 个静态页面；启动迁移日志三条（Key 加密、口令轮换、图像模型接入）。
- 构建内存：本机默认堆较小时 `next build` 曾报 `Zone Allocation failed`，设置 `NODE_OPTIONS=--max-old-space-size=4096` 后构建成功；该提示已写入 README。
- 二次复核：Key 加密日志改为仅在实际迁移时输出，避免每次启动误报。
- 数据规模未变：2 部作品（id 9《双魂龙神》、id 10《龙神纪元》）、8 章、1,238 字、16 个模型；未改写任何作品内容。
- PDF 降级实机验证：`LJ_CHROME_PATH=C:\lj-nonexistent\chrome.exe` 启动后导出 → `503 text/plain; charset=utf-8` + `x-pdf-fallback: docx,epub,split`，正文含安装浏览器 / 配置路径 / 改用 DOCX·EPUB·ZIP 三条指引；恢复默认环境后导出 → 200 `application/pdf` 163,598 字节。
- notFound 实机实验：开发模式下单独移除 `app/app/loading.tsx` 或 `app/app/works/[id]/loading.tsx` 仍为 200，两层同时移除才为 404；因会丢失加载骨架屏，未采纳。
- HTTP 冒烟（最终构建）：首页 200；`/app` 未登录 307 / 已登录 200；`/api/export/9?format=md` 200 `text/markdown` 4,655 字节；`/api/export/9?format=pdf` 200 `application/pdf`；`/api/generate/chapter` 无 Cookie 401、跨站 Origin 403；`/api/admin/backup` 200 且 `x-backup-keys: stripped`。
- 浏览器登录冒烟：使用 `LJ_ADMIN_PASSWORD` 口令登录成功，落点为 `/app` 工作台。
- 未提交 Git。
