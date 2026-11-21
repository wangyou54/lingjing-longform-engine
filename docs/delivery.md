# 创作急救与交付（方案 6.42.3 / 6.42.4 / 6.42.8）

三个模块的共同原则：**都只诊断与给候选，不替用户改稿、不替用户对外发布**。全部是纯规则计算，零模型成本，可以在页面上随时跑。

## 1. 断更急救 `lib/rescue.ts`

入口：总览页顶部卡片（`components/workspace/RescuePanel.tsx`），节奏正常时只占一行。

### 1.1 断点判定

`stallState(workId)` 只看事实：

- `daysSince`：取最后一次「有正文的章节」的 `updated_at`，没有正文则回退到 `works.updated_at`；
- `level`：≥3 天提醒、≥7 天警告、≥14 天危险；
- `lastFinalIdx`：最后定稿章；`openDrafts`：有正文但未定稿；`outlineOnly`：有计划未动笔；
- `stallPoint`：一句话说清「断在第几章、是草稿卡住还是根本没开始」。

### 1.2 三档方案

| key | 名称 | 是否扩大创作范围 |
|---|---|---|
| `minimal` | 最小续写（先手写 200 字，再让 AI 接 300 字） | 否 |
| `outline_lite` | 轻量补纲（只补下一章任务卡与钩子） | 否 |
| `replan` | 重新规划（主线跑偏时用，会重排后续章纲） | 是 |

`s.recommended` 按断更天数自动选中：≥7 天推「最小续写」，否则推「轻量补纲」。

### 1.3 小步任务

`microTasks()` 固定 300 / 800 / 1500 字三档，提示词直接写明「写在哪一章、只写一个动作、不要收尾」，可一键复制进对话框。

### 1.4 明确的「不该做」

`rescueDonts(state)` 会指出：不要批量生成整卷；摘要积压 >3 章先补摘要；伏笔未回收 >5 条先别加新的；多章半截草稿先定稿一章。

## 2. 读者模拟器 `lib/reader-sim.ts`

入口：质量防线页底部（`components/workspace/ReaderSimPanel.tsx`）。

模拟五类阅读偏好，**只给规则统计 + 原文证据**，界面上标注「模型反馈，不代表真实读者数据」。不生成任何人物。

| 视角 | 主要判据 |
|---|---|
| 快速阅读型 `fast` | 开篇 300 字是否有动作/对白；超过 220 字的长段数；章末钩子类型 |
| 设定党 `lore` | 带解释连接词（原来/因为/由于/所谓…）且长度 >24 字的长句数 |
| 剧情党 `plot` | 转折词密度；虚词（仿佛/似乎/不禁…）千字密度 |
| 情绪党 `emotion` | 情绪词千字密度；连续 3 段以上无情绪落点判为情绪断点；对白占比 |
| 连载读者 `serial` | 正文字数与目标字数的偏差；钩子是否存在；平均段长 |

- 每个视角 0–100 分**只用于排序与趋势**，不当作「章节总分」；
- 两条以上视角同时命中的问题进 `consensus`（共识问题），优先修这个；
- 没正文时返回 `error`，不伪造 0 分。

`simulateRecent(workId, 3)` 给最近三章的分数概览，用来找「哪一章最可能掉读者」。

## 3. 一键出版包 `lib/publish-pack.ts`

入口：发布导出页顶部（`components/workspace/PublishPackPanel.tsx`）。

### 3.1 完稿检查

`packChecks(workId)`：

| code | 级别 | 说明 |
|---|---|---|
| `empty_chapter` | error | 章节没有正文 |
| `placeholder_title` | warn | 章名只有「第 N 章」 |
| `idx_gap` | warn | 章节序号跳号 |
| `not_final` | warn | 仍是草稿 |
| `too_short` | warn | 不足 800 字，可能是残章 |
| `foreshadow_open` | warn | 伏笔未回收 |
| `summary_pending` | info | 摘要未确认（影响续写，不影响导出） |
| `no_synopsis` / `no_cover` | warn / info | 缺简介、缺封面 |

**有 error 级检查时拒绝冻结**——出版包代表一次正式交付，残稿不该被打包。确实要打包需显式 `force`。

### 3.2 版本冻结

`buildPublishPack()` 把清单冻成 `publish_packs` 一行：

- `manifest`：书名/作者/题材/平台/简介/封面、卷章结构与字数、宣传素材（书名候选、标签、金句）；
- `checks`：本次检查结果；
- `formats`：TXT / Markdown / Word / PDF / EPUB / 剧本（对应 `lib/export` 已有能力）。

新版本生成后，旧版本自动标 `superseded`；`restorePack()` 可把任一历史版本重新设为当前交付物，**只切换标记，不改正文**；`deletePack()` 只能删已被替换的旧版本。

### 3.3 重导差异

`packDiff(workId, packId)` 对比当前正文与冻结清单，输出「新增第 N 章 / 第 N 章字数 A → B / 章名已改」，用于只重导受影响文件。

### 3.4 边界

- **不替用户发布到任何外部平台**，只产出本地可导出的包；
- 不覆盖正式作品，新包只新增版本。
