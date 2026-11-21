# 故事线台账（主线 / 支线 / 节点）

> 对应产品方案 6.4 / 6.5 / 6.25：故事线是工作台的核心导航，只表达「事件—冲突—章节映射」，
> **不绘制人物关系网**（人物关系仍在「图谱」Tab）。

## 为什么单独建一层

原有「大纲规划」只有卷、章、任务卡，能回答「第几章写什么」，但回答不了：

- 这条支线从哪一章开始、有没有回收；
- 主线在第 40—70 章是否出现推进空档；
- 某个伏笔绑在哪条线的哪个节点上。

这些判断需要独立于章节的状态对象。故事线就是这层对象，且全部为纯规则计算，
**不调用模型、不消耗积分**，可以在每次打开工作台时零成本重算。

## 数据模型

```sql
storylines (
  id, work_id, type,          -- main | sub
  title, summary,
  status,                     -- active | paused | done | dropped
  color, sort, created_at, updated_at
)

storyline_nodes (
  id, work_id, storyline_id,
  title, summary,
  kind,                       -- setup 开端 | progress 推进 | twist 转折 | payoff 回收
  start_chapter, end_chapter, -- 跨章区间，而不是单点
  status,                     -- planned | progress | done | paused | dropped
  foreshadowing_id,           -- 可选：绑定伏笔台账
  notes, sort,
  source_key,                 -- 骨架幂等键，如 volume:12 / segment:2
  created_at, updated_at
)
```

索引：`(work_id, type, sort)`、`(work_id, storyline_id, sort)`，
以及 `source_key` 的部分唯一索引（`WHERE source_key <> ''`）保证重复生成骨架不灌重复节点。

## 从大纲生成骨架

`buildStorylineSkeleton(workId)`：

1. 作品还没有主线时创建一条「主线」，摘要取 `mainlines.goal`（缺失则取 act1）。
2. **两卷及以上**：每卷一个节点，区间取卷内章节的最小/最大 `idx`；
   首卷 `setup`、末卷 `payoff`、中间 `progress`。
3. **单卷或没有卷**：把全书章节均分三段（开端 / 推进 / 回收）。
4. 节点状态跟随章节：整段都 `final` → `done`；有正文 → `progress`；否则 `planned`。
5. 幂等：已存在的 `source_key` 只更新区间与类型；
   摘要只在为空时补、状态只在原本 `planned` 时跟随，**不覆盖人工编辑**。

## 规则诊断

`storylineDiagnostics(workId)` 输出 `score + issues[]`，评分 100 起扣：
error −15 / warn −6 / info −2。

| 规则 | 级别 | 说明 |
| --- | --- | --- |
| `main-missing` | error | 没有主线，无法判断章节是否跑偏 |
| `main-multiple` | warn | 多于一条主线，生成时无法确定以哪条为准 |
| `node-range-*` | error | 结束章小于起始章 |
| `node-overrun-*` | warn | 节点区间超出当前章节总数 |
| `sub-empty-*` | warn | 支线一个节点都没有 |
| `sub-unreturned-*` | warn | 支线没有已完成的 `payoff` 节点 |
| `sub-stall-*` | warn | 支线最后节点距已写章节 ≥ 10 章且未回收 |
| `main-gap-*` | warn/info | 主线相邻节点之间空档 ≥ 3 章（≥ 8 章为 warn） |

诊断只给建议，不自动改任何数据；点击条目会定位到对应故事线/节点。

## 界面

作品页 →「故事线」Tab：

- 顶部：主线数、支线数、节点完成率、结构评分。
- 左栏：全部 / 主线 / 支线 / 有风险 筛选 + 故事线列表。
- 中间：章节轴泳道。主线在上、支线在下；节点按 `start—end` 展开为横条，
  颜色表示状态（未开始 / 推进中 / 已完成 / 暂停 / 已废弃），点击进入编辑。
  鼠标按住节点可左右拖动调整区间（触屏保留页面滚动，用起止章输入）。
- 右栏：节点编辑（标题、类型、状态、起止章、摘要、关联伏笔、备注、左右平移、
  拆分、与下一节点合并、删除、跳转正文）。
- 顶部「版本」：每次写操作前自动留档（最多 20 版，内容相同不重复记），
  可手动留档、回滚、删除快照；回滚只替换故事线与节点，不动正文。
- 下方：结构诊断清单。

只读成员（viewer / reviewer）可以查看，不能编辑；写操作在 server action 里再用
`assertWorkOwner` 校验一次，伪造请求也改不了。

## 关键文件

- `lib/storyline.ts`：查询、统计、诊断、骨架生成、CRUD
- `lib/actions/storyline.ts`：权限校验与缓存失效
- `components/workspace/StorylineTab.tsx`：泳道工作台
- `lib/workspace.ts`：按 Tab 懒加载（`TAB_SECTIONS.storyline`）
- `tests/storyline.test.ts`：骨架幂等、区间纠正、诊断规则、级联删除

## 已知边界

- 拖拽只在鼠标/触屏笔下启用，触屏仍用起止章输入，避免与横向滚动冲突。
- 节点已接入生成提示词：`storylineContextForChapter` 在 `lib/memory.ts` 注入当前章命中的节点。
- 快照是整本故事线的 JSON，不做逐节点 diff；恢复时节点 id 原样写回。
