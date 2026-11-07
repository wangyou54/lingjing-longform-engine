# 前期准备 AI 生成能力完善 · 设计确认与实施计划

## 一、背景与目标

「前期准备」页目前已有规则 / 人物 / 力量体系 / 文风样本的手动编辑与基础 AI 初稿，但存在四个缺口：

1. 生成入口没有模型选择，始终走全局默认模型；
2. 生成结果只有「全部采纳」，缺少逐条编辑、单条重生成、部分采纳；
3. 卷纲与拆章直接写库，没有预览与覆盖确认；
4. 世界观规则 / 人物卡 / 力量体系虽已进入记忆装配，但字段覆盖不全（缺外貌、当前境界、规则名称等），且没有独立计费项。

本次目标：按需求补全 5 个 AI 生成入口，统一模型选择、统一计费、统一「预览 → 采纳 → 确认覆盖」流程，并确保生成结果真正进入章节生成链路。

---

## 二、现状勘察结论

| 项 | 现状 | 结论 |
|---|---|---|
| 前期准备 UI | `components/workspace/PrepTab.tsx`，已有规则/人物/力量/文风面板与初稿预览 | 复用，不重做界面 |
| 大纲 UI | `components/workspace/OutlineTab.tsx`，已有「AI 全书规划」「AI 卷纲」「AI 拆章」「AI 主线」 | 复用，补字段与预览 |
| 网关 | `lib/ai/gateway.ts`：`generate()` 预扣 → 结算 → 失败退款；`generateStream()` 支持 `signal` 中断且中断全额退款 | 复用，补缺价校验与 JSON 校验 |
| 记忆装配 | `lib/memory.ts` 的 `buildMemoryBundle()` 已读取 `characters` / `world_rules` / `power_system`；`formatRules()` 已输出力量体系；`assembleChapterBlocks()` 已注入章节生成 | 读取链路已通，补字段与格式 |
| 模型列表 | `lib/billing.ts#getModels()` 只返回 `status=active`、`enabled=1`、已定价的文本模型 | 直接复用 |
| 选择控件 | `components/ui/Select.tsx`、`components/ui/Modal.tsx`（含 `ConfirmDialog`） | 直接复用 |
| 现有计费 key | `generate_characters / generate_rules / generate_power / outline_volume / volume_chapters` | 新增 5 个 key 并切换 |
| 现有提示词 | 多数硬编码在 `lib/ai/setup.ts` / `lib/prompts.ts`，仅 8 个模板入库 | 新增 5 个 `prompt_templates` |

---

## 三、统一模型选择

### 3.1 组件

新增 `components/workspace/AiModelPicker.tsx`，内部复用 `components/ui/Select`：

- props：`models: ModelConfig[]`、`value: number | null`、`onChange`、`disabled`、`compact`。
- 选项只来自 `WorkspaceData.models`（`getModels()` 已过滤为已启用、已定价的文本模型），显示 `group_name` 分组与「仅会员」提示。
- 空列表时渲染引导态胶囊：「管理员尚未配置可用模型 · 前往计费页查看」，链接 `/app/billing`；同时禁用所有生成按钮，不弹错误。
- 移动端沿用 `Select` 自带的底部面板行为，375px 可点按。

### 3.2 记住上次选择

- 新增 `users.default_model_id INTEGER`（可空），启动迁移时 `ensureColumn`，迁移前自动备份数据库。
- 新增 server action `savePreferredModel(modelId)`（写入当前用户），选择变化时调用。
- `loadWorkspace()` 增加 `preferredModelId`（按 `viewerId` 查询），作为选择器初始值。
- 解析顺序：用户上次选择 → 作品 `locked_model` → 全局 `is_default` → 第一个可用模型。
- 浏览器本地再缓存一份 `localStorage.lj_ai_model`，避免首屏闪烁；以服务端值为准。

### 3.3 传参链路

- 新生成路由 `/api/generate/prep` 读取 `modelId`；
- 现有 server action（主线、任务卡、细纲等）增加可选 `modelId` 参数，透传到 `generate({ modelId })`。
- 不传时仍回落到作品锁定 / 全局默认，保持旧入口兼容。

---

## 四、数据结构（复用优先）

| 功能 | 表 | 复用 | 变更 |
|---|---|---|---|
| 世界观规则 | `world_rules` | `category` 作分组、`content` 作说明、`referenced` | 新增 `name TEXT NOT NULL DEFAULT ''`；`rule_type` 扩展为 `fixed / soft / blank`（`soft` = 软约束，`fixed` = 硬约束，`blank` = 留白） |
| 人物卡 | `characters` | `name / tier / archetype / profile JSON / first_chapter` | 不改表；`CharacterCard` 增加 `appearance`、`realm` 两个 JSON 键（外貌、当前境界） |
| 力量体系 | `power_system` | `name / tiers JSON` | 不改表；tiers 项增加 `limit`（能力上限）、`typical`（典型表现）、`children`（嵌套子阶，可选） |
| 卷纲 | `volumes` | `title / start_state / core_conflict / end_state` | 新增 `main_events`、`key_characters`、`hook`、`target_words` |
| 拆章 | `chapters` | `title / task_card / task_type / rhythm / hook_type / outline` | 新增 `word_budget`、`cast`、`foreshadow`（场景与关键事件继续写在 `outline`，不新增列） |

迁移约定：

- 所有新增列使用现有 `ensureColumn()`，并在新增的 `backupBeforePrepAI()` 中调用 `createDatabaseBackup(db, 'lingjing-pre-prep-ai')`，按前缀去重，避免每次启动重复备份。
- 不动真实作品数据：迁移只加列 / 加价目 / 加模板，不 UPDATE 既有行。

### 4.1 计费项（`task_prices`）

新增（`pricing_mode = 'token'`，与现有文本任务一致）：

| task_key | 名称 | 默认 points |
|---|---|---|
| `setup.world` | 世界观规则生成 | 50 |
| `setup.characters` | 人物卡生成 | 50 |
| `setup.power` | 力量体系生成 | 40 |
| `outline.volume` | AI 卷纲生成/补全 | 40 |
| `outline.chapters` | AI 拆章 | 60 |

旧 key 处理：

- `generate_characters / generate_rules / generate_power / volume_chapters` 切换后不再使用，迁移时置 `enabled = 0`，保留历史记录。
- `outline_volume` 仍被「卷级大纲扩写建议」使用，保持启用。

### 4.2 提示词（`prompt_templates`）

新增 5 个可配置模板，启动时 `INSERT OR IGNORE`，运营后台「提示词模板」页可直接编辑：

`setup_world`、`setup_characters`、`setup_power`、`outline_volume`、`outline_chapters`

渲染统一走现有 `getPromptTemplate()` + `renderTemplate()`；模板缺失时回退到代码内默认文案，不让老库报错。

---

## 五、五个功能设计

### 1. 世界观规则（`setup.world`）

- **入口**：`PrepTab` 顶部「生成规则」按钮；规则清单标题右侧新增「AI 补全规则」。
- **输入**：目标分组（默认全部）、生成条数（默认 6）、关键词/要求、模型。
- **生成**：`POST /api/generate/prep`，`kind=world`；输出严格 JSON 数组，每项 `{ name, category, content, strength }`。
- **预览**：按分组展示；每条可编辑名称/说明/强度；单条「重生成」会把该条名称与上下文回传，只重生成该条。
- **采纳**：单条勾选 / 全部 / 丢弃；新条目 `saveRule` 插入；若目标为已有规则（`id` 存在且内容非空），先 `ConfirmDialog` 确认覆盖。
- **落库**：`saveRule` 扩展接收 `name`；`rule_type` 接收 `fixed / soft / blank`。
- **记忆注入**：`formatRules()` 输出 `名称：说明`，并把 `soft` 规则纳入「可遵守的软约束」，`blank` 继续作为留白区。

### 2. 人物设定卡（`setup.characters`）

- **入口**：`PrepTab`「生成人物」；人物卡右上角新增「重生成」。
- **输入**：数量（默认 4，1—6）、关键词/关系/反差要求、模型。
- **生成**：`kind=characters`；输出 `{ name, tier, archetype, profile{basic,appearance,outer,inner,situation,motive,fear,abilities,voice,relations,arc,rules,appearances,realm}, first_chapter }`。
- **预览**：卡片可编辑关键字段；支持单条采纳、勾选批量、全部、丢弃；单人物「重生成」携带该人物档案。
- **覆盖**：对已有 `id` 的人物采纳前弹 `ConfirmDialog`，明确「只覆盖选定字段，锁定字段不变」。
- **落库**：复用 `saveCharacter`，锁定字段（`locked_fields`）始终保留。
- **记忆注入**：`formatCharacters()` 增加「外貌」「当前境界」「首次登场」三行，章节生成可见。

### 3. 力量体系（`setup.power`）

- **入口**：`PrepTab`「生成力量体系」。
- **输入**：体系倾向（可用关键词）、模型。
- **生成**：`kind=power`；输出 `{ name, tiers:[{name,condition,abilities,limit,typical,children?}], note }`。
- **预览**：按层级树展示（父阶 + 子阶缩进），每阶字段可编辑；支持部分采纳（勾选层级）。
- **覆盖**：已有力量体系时保存前 `ConfirmDialog`。
- **人物联动**：人物卡编辑弹窗新增「当前境界」选择器（选项来自 tiers 名称，可手填），写入 `profile.realm`；卡片与生成提示词都展示。
- **落库**：复用 `savePowerSystem`。
- **记忆注入**：`formatRules()` 输出力量体系时增加「能力上限」「典型表现」，嵌套层级缩进展示。

### 4. AI 卷纲完善（`outline.volume`）

- **入口**：`OutlineTab` 每卷标题行「AI 卷纲」；新建卷弹窗中的「AI 生成卷与章」；顶部新增「AI 补全卷结构」。
- **输入**：本卷目标字数、本卷章数、作者要求、模型。
- **生成**：`kind=volume`；输出 `{ title, start_state, core_conflict, end_state, main_events, key_characters, hook, target_words }`。
- **补全**：顶部「AI 补全卷结构」会扫描缺失卷纲字段的卷，逐卷生成（每卷一次 `outline.volume` 调用），显示进度、可中断，全部完成后统一预览。
- **预览与采纳**：逐卷卡片；「采纳本卷 / 采纳全部 / 丢弃」；覆盖任何非空字段前 `ConfirmDialog`；「整卷重生成」直接重新调用。
- **落库**：新增 `applyVolumePlan`（`lib/actions/prep.ts`），只写被采纳的字段，保留其余字段。
- **记忆注入**：`formatPlanContext()` 与 `formatVolumePlan()` 增加「主要事件 / 出场人物 / 卷末钩子」；章节生成提示词可见。

### 5. AI 拆章完善（`outline.chapters`）

- **入口**：`OutlineTab` 每个 `VolumeBlock` 的「AI 拆章」。
- **输入**：起始章、拆章数、目标每章字数、区间（起—止）、要求、模型；支持「按字数自动分配」——总目标字数 / 章数 → 每章 `word_budget`。
- **生成**：`kind=chapters`；输出数组 `{ idx, title, task_card, scenes, word_budget, cast, foreshadow, task_type, rhythm, hook_type }`；`scenes` 写入 `chapters.outline`。
- **区间重生成**：指定 `startIdx—endIdx` 只生成该区间；已有正文（`has_body` / `final`）的章节默认跳过，若用户坚持覆盖会先 `ConfirmDialog`，且正文内容永不改动。
- **预览与采纳**：逐章勾选、单章编辑、全部 / 丢弃；采纳后统一写入。
- **落库**：新增 `applyChapterPlans`（`lib/actions/prep.ts`），按 `idx` 更新 `title/task_card/outline/word_budget/cast/foreshadow/task_type/rhythm/hook_type`。
- **记忆注入**：`volume_plan` 区块增加字数预算与出场人物，拆章时同时参考世界观、人物、力量体系。

---

## 六、计费与网关改造（`lib/ai/gateway.ts`）

1. **缺价即失败**
   - `generate()` 与 `generateStream()` 开头：`const task = getTaskPrice(taskKey); if (!task) throw new AIError('计费项未配置：' + taskKey + '，请联系管理员在运营后台配置价格', 'PRICE_MISSING')`。
   - 不再按 0 积分静默放行；管理员同样受限，便于发现漏配。

2. **JSON 解析/校验失败也退款**
   - `GenerateOptions` 增加可选 `validate?: (content: string) => T`。
   - 在拿到完整 `content` 之后、结算之前执行：
     - 抛错 → 走现有失败分支：全额退款 + `usage_logs.status='failed'` + 抛出 `AIError('模型返回格式无法校验，本次不计费', 'INVALID_OUTPUT')`。
     - 成功 → 把结果放入返回值 `parsed`，调用方无需重复解析。
   - `generate()` 与 `generateStream()` 同步实现，保证流式与非流式行为一致。

3. **中断与草稿**
   - 新增 `app/api/generate/prep/route.ts`（SSE，复用 `app/api/generate/chapter/route.ts` 的事件写法）：
     - 请求体 `{ kind, workId, modelId, input }`；
     - 事件：`status / chunk / draft / meta / done / error`；
     - 把 `req.signal` 传给 `generateStream()`；客户端点「停止」→ 上游中止 → 网关全额退款。
   - 前端累计已收到的 `chunk` 文本；中断后：
     - 保留为草稿（`localStorage.lj_prep_draft_{workId}_{kind}`）；
     - 预览面板显示「已中断 · 保留草稿」，可「尝试解析草稿」（`extractJSON` 容错）或「丢弃」；
     - 不自动写库。

4. **提示词**
   - 5 个新模板入库，代码通过 `getPromptTemplate()` 读取；模板变量包括 `{{brief}}`、`{{existing}}`、`{{requirement}}`、`{{count}}`、`{{target_words}}`、`{{start_idx}}`、`{{end_idx}}`。

---

## 七、与长篇记忆的注入关系

| 数据 | 读取位置 | 注入位置 | 本次补齐 |
|---|---|---|---|
| 世界观规则 | `buildMemoryBundle().allRules` | `assembleChapterBlocks().rules` | `name`、`soft` 软约束 |
| 力量体系 | `buildMemoryBundle().power` | 同上（`formatRules` 内） | `limit`、`typical`、嵌套层级 |
| 人物卡 | `buildMemoryBundle().characters` | `assembleChapterBlocks().characters` | `appearance`、`realm`、`first_chapter` |
| 卷纲 | `formatPlanContext()` / `formatVolumePlan()` | 章节提示词 | `main_events`、`key_characters`、`hook` |
| 拆章 | `chapters.task_card/outline` | `volume_plan` | `word_budget`、`cast` |

`buildMemoryBundle()` 已读取三张表，无需改读取路径；只改格式化函数，避免破坏现有章节生成。

---

## 八、文件清单

**新增**

- `components/workspace/AiModelPicker.tsx`
- `lib/ai/prep.ts`（5 个生成器 + 校验器 + `prepBrief`）
- `app/api/generate/prep/route.ts`
- `tests/prep-ai.test.ts`

**修改**

- `lib/db.ts`：备份、`ensureColumn`、价目与模板种子
- `lib/types.ts`：`CharacterCard`、`WorldRule`、`PowerSystem` tiers、`Volume`、`ChapterMeta`、`User`
- `lib/ai/gateway.ts`：缺价校验、`validate`、`parsed`
- `lib/memory.ts`：`formatRules` / `formatCharacters` / 卷纲格式
- `lib/workspace.ts`：`preferredModelId`、派生数据补充
- `lib/actions/prep.ts`：`saveRule` 扩展、`applyVolumePlan`、`applyChapterPlans`、模型偏好
- `lib/actions/setup.ts`：`mainline / chapter task / volume` 增加可选 `modelId`
- `components/workspace/PrepTab.tsx`：模型选择、逐条预览/采纳/重生成、确认覆盖、草稿
- `components/workspace/OutlineTab.tsx`：卷纲字段、拆章区间与字数预算、预览采纳、模型选择
- `lib/prompts.ts` / 模板常量：新增 5 个默认模板

---

## 九、验证方案

1. **改库前备份**：复制 `data/lingjing.db` 到 `data/backups/`，并确认迁移函数的自动备份落盘。
2. **临时作品 + mock 模型**：
   - 新建临时作品与临时用户（不碰真实作品）；
   - 配置一个临时模型：`api_base` 指向本地 mock OpenAI 兼容服务，`api_key` 用现有 `encryptSecret` 加密；
   - mock 返回合法 / 非法 JSON 各一组，验证：预扣 → 结算 → 失败/中断退款 → 缺价报 `PRICE_MISSING`。
   - 测完删除临时作品、模型、用量流水与备份文件。
3. **自动化**：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`。
4. **手工回归**：
   - 前期准备 Tab：规则/人物/力量 的生成、单条重生成、部分采纳、覆盖确认、中断草稿；
   - 大纲规划 Tab：卷纲生成/补全、拆章指定章数与区间、字数预算、已有正文保护；
   - 桌面 + 375px 各一遍，确认无整页错误、无未捕获异常；
   - 无模型时显示引导态。
5. **不提交 Git**。

---

## 十、风险与遗留

- 中断时 JSON 通常不完整，无法自动转成结构化候选；草稿以原始文本保留，可容错解析或复制，避免丢内容。
- 旧计费 key 保留历史流水，价目后台会看到 4 条停用记录，属预期。
- `users.default_model_id` 为新列，老库依赖 `ensureColumn`；若迁移失败会回退到「作品锁定 / 全局默认」，不影响生成。
- 本次统一控件优先接入 5 个指定入口，并把同页的主线 / 任务卡 / 细纲入口顺带接入；其它页面（新建作品、编辑器）已有各自模型选择，不在本次重做。
