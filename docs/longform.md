# 百万字长篇连续性工程

目标：让平台能真正撑住百万字作品——**内容完整、上下文连贯、剧情合理、人物立体**。

---

## 一、问题：原实现在长篇下必然失忆

原实现靠「已确认章节摘要线性摊开」撑长线记忆：

```ts
const picks = rows.length <= 24 ? rows : rows.filter((_, i) => i % 4 === 0 || i >= rows.length - 6);
return lines.join('\n').slice(0, 2600);   // ← 从头截断
```

两个致命问题：

1. **截断方向反了**：`slice(0, 2600)` 取的是**前缀**，最新写入的章节在数组末尾，先被砍掉。
2. **抽样丢细节**：超过 24 条后每 4 章才取 1 条，中间 3/4 的情节彻底不可见。

### 实测（百万字作品 · 300 章合成数据）

| 当前进度 | 旧实现覆盖到的最后一章 | 失忆范围 |
|---|---|---|
| 第 150 章 | 149 | 正常（还没触顶） |
| 第 250 章 | **193** | 57 章（约 17 万字） |
| 第 301 章 | **193** | 107 章（约 32 万字） |

写到第 300 章时，模型对最近 100 多章发生的事一无所知——人物状态、刚埋的伏笔、上一段的结局全部丢失。这就是长篇「写着写着就散了」的根因。

---

## 二、方案：分层记忆 + 事实台账

### 层级结构

| 层 | 粒度 | 生成时机 | 典型字数 |
|---|---|---|---|
| L0 章节摘要 | 1 章 | 每章写完确认摘要 | 60—80 字 |
| L1 段落记忆 `arc` | 10 章 | 满 10 章且摘要齐 | 300—400 字 |
| L2 卷级记忆 `volume` | 一卷 | 整卷章都出过摘要 | 400—500 字 |
| L3 全书总纲 `book` | 全书 | 手动「刷新总纲」 | 500—800 字 |
| — 事实台账 `canon` | 逐条 | 确认摘要时自动沉淀 | 每条一句话 |

L1 优先吃 L0，L2 优先吃 L1（没有再退回 L0），L3 吃 L2。逐级压缩，任一层占用恒定。

### 装配：从最新往回分配预算

```ts
const RECAP_SECTIONS = [
  { key: 'canon',   budget: 700,  max: 700  },
  { key: 'book',    budget: 600,  max: 600  },
  { key: 'volume',  budget: 1000, max: 1400 },
  { key: 'arc',     budget: 800,  max: 1600 },
  { key: 'chapter', budget: 800,  max: 2600 },
];

function fitLines(lines, budget) {
  // 从数组末尾（最新）往回取，超预算时丢的是最旧的
  for (let i = lines.length - 1; i >= 0; i--) { ... }
}
```

上层**用不满时额度顺延给下层**：作品还没建起分层记忆时，逐章层能吃到接近 2600 字，不会出现「分层为空 → 只剩几百字」的空档。

### 实测对比（同一份 300 章数据）

| 进度 | 旧实现（覆盖 / 字数） | 新实现（覆盖 / 字数） |
|---|---|---|
| 第 80 章 | 1—79 / 1291 字 | 1—79 / 2616 字 |
| 第 150 章 | 1—149 / 2243 字 | 1—149 / 2698 字 |
| 第 250 章 | 1—**193** / 2600 字 | 1—**249** / 2778 字 |
| 第 301 章 | 1—**193** / 2600 字 | 1—**300** / 2794 字 |

新实现在任意进度都覆盖到「当前章的前一章」，且字数恒定在 2800 字以内——不随总章数增长。

---

## 三、四项要求的落点

### 1. 上下文连贯 → 分层记忆引擎

- `lib/longform.ts`：`pendingSegments` / `buildSegment` / `refreshBookCanon` / `formatLayeredRecap`
- `lib/memory.ts`：`formatLongRecap` 改为委托分层装配
- 近端 6 章仍由 `formatRecap` 给全文摘要 + 上一章结尾 520 字，保证逐字承接

### 2. 内容完整 → 长线体检（0 成本）

`longformHealth(workId)` 纯规则检测，不消耗积分：

| 检查项 | 级别 | 含义 |
|---|---|---|
| `no_mainline` | error | 没设三幕主线，中后段必然跑偏 |
| `missing_summary` | error | 有正文但缺已确认摘要 → 该章对后续写作不存在 |
| `overdue_fs` | error/warn | 伏笔逾期未回收（≥30 章为 error） |
| `pending_compress` | warn | 材料已齐但还没压缩成段落/卷记忆 |
| `unconfirmed` | warn | 摘要生成了但没确认，不进记忆 |
| `no_canon` | info | 事实台账为空 |
| `cold_character` | info | 主要角色 ≥20 章没状态更新 |
| `timeline_gap` | info | 已确认摘要但缺时间线 |
| `plan_drift` | info | 章节规模与计划偏差 >20% |

健康分从 100 起扣：error −18 / warn −8 / info −3。

### 3. 剧情合理 → 主线常驻 + 硬约束

- `formatPlanContext` 注入全书主线（动机/障碍/目标/代价/成长 + 三幕）
- `LONG_FORM_RULES` 从 5 条扩到 8 条，新增：
  - 第 6 条：事实台账里的每一条都不得推翻，要颠覆必须先写颠覆过程
  - 第 7 条：标为「已逾期」的伏笔本章必须回收或给出交代
  - 第 8 条：主角与重要配角本章必须有一次体现内在矛盾的选择或行为（恐惧/软肋/行为准则命中其一）

### 4. 人物丰满立体 → 状态轨迹 + 逾期刊误

- `confirmSummaryAction` 已把 `character_changes` 回写 `characters.current_state` 与 `character_states`
- 新增 `stateTrace`：提示词里给每个人物最近 3 次状态变化（`第 12 章 X → 第 18 章 Y → 第 25 章 Z`），模型写的是「变过的人」而不是静态档案
- 失联人物检测：≥20 章无状态更新即在长线 Tab 报警

---

## 四、数据结构

```sql
CREATE TABLE arc_summaries (
  id, work_id, level TEXT,        -- arc | volume | book
  start_idx, end_idx, volume_id,
  title, content,
  key_events TEXT,                -- JSON 数组
  character_changes TEXT,         -- JSON [{name,state}]
  reveals TEXT,                   -- JSON 字符串数组
  open_threads TEXT,              -- JSON 字符串数组（后续必须还的债）
  source_count, confirmed, created_at, updated_at
);
CREATE UNIQUE INDEX idx_arc_unique ON arc_summaries(work_id, level, start_idx, end_idx);

CREATE TABLE canon_facts (
  id, work_id, kind, fact, source_chapter, created_at
);
CREATE UNIQUE INDEX idx_canon_unique ON canon_facts(work_id, kind, fact);
```

唯一索引保证重复构建是幂等的（重复点击不会灌重复数据）。

---

## 五、积分定价

| task_key | 名称 | 积分 |
|---|---|---|
| `arc_summary` | 段落记忆压缩（10 章） | 25 |
| `volume_archive` | 卷末归档摘要 | 35 |
| `canon_update` | 全书总纲刷新 | 20 |

体检与台账同步**不计费**（纯规则计算）。

百万字（334 章）全量构建一次的成本估算：33 个 arc 段 × 25 + 17 卷 × 35 + 总纲刷新 ≈ **1430 积分**；之后每 10 章增量只需 25 积分。

---

## 六、使用路径

作品页 → **长线** Tab：

1. **长线健康度**：环形分数 + 进度条 + 五层记忆条目数
2. **下一章的长线回放**：各层字数占比条形图 + 覆盖区间（证明记忆真的建起来了）
3. **结构性缺口**：按严重度排序，带章号的可点开直达章节编辑页
4. **逾期未回收的伏笔**：可一键标记回收
5. **长期未出场的主要角色**
6. **分层记忆**：总纲 / 卷级 / 段落 / 事实台账四段可折叠查看，段落支持单段重算

操作按钮：构建记忆（一次最多 6 段，避免首次构建烧太多积分）／刷新总纲／同步台账。

---

## 七、已验证

- 300 章合成数据下覆盖区间与字数恒定性（见上文对比表）
- 长线 Tab 与其余 6 个 Tab 全部 200 渲染
- 章节生成提示词确认含：全书主线、分层回放、事实台账条款、逾期伏笔条款、人物立体性条款
- 数据库灌数 → 验证 → 清理后回到初始状态（4 章 / 0 条分层记忆 / 0 条台账）
