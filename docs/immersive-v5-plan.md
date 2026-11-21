# 灵境 V5 · 全面重设计总案

> UI / 布局 / 动画 / 交互 全面重设计 · 功能零丢失 · 附带性能优化
> 版本：v2（取代 v1 沉浸式方案；v1 的「深空三层空间」与「六个标志时刻」并入本文第 6、8 章）
> 状态：待评审 → 通过后按第 10 章分期执行
> 适用代码：`D:\lingjing-longform-engine-main\lingjing-longform-engine-main`

---

## 0. 摘要

### 0.1 一句话

把「灵境」从“一套能用的深空主题写作后台”，改造成“一个能让作者愿意待在里面写下去的空间”：**布局有秩序、动效有节奏、交互有反馈、按钮有手感，且比现在更快。**

### 0.2 三条铁律（贯穿全程，评审以此为准）

| # | 铁律 | 含义 | 违反判定 |
|---|---|---|---|
| 1 | **功能全部保留** | 28 个页面、16 个作品 Tab、全部操作/接口/计费/权限/数据模型一个不少 | 任一入口、按钮、快捷路径消失或行为改变 |
| 2 | **只改表现层** | 只动 UI、布局、动画、交互；不动 schema、API 契约、server actions 签名、鉴权与计费逻辑、内容模型 | 出现 migration、route 契约变更、action 改名 |
| 3 | **性能只升不降** | 每个面都有预算（第 9 章），合并前必须过预算闸门 | LCP/INP/CLS 或首屏 JS 超预算 |

### 0.3 范围

- 28 个 `page.tsx`（落地 1、登录注册 2、`/app/*` 11、`/admin/*` 13、作品页与章节页含在内）
- 16 个作品 Tab（`app/app/works/[id]/page.tsx` 的 `TABS` 16 项；其中 `stats` 为服务端直出，其余 15 个走 `WorkspaceTabs` 的 `next/dynamic`）
- 全局壳层（`app/app/layout.tsx` + `OrbitalDock` + `SpaceBackdrop` + `RouteProgress` + `MobileNav`）
- 设计系统：`app/globals.css`（1036 行）、`tailwind.config.ts`（147 行）、`components/ui/*`（现 11 个组件）
- 按钮体系（150 个 `btn-primary`、219 个 `btn-secondary`、92 个 `btn-ghost`、3 个 danger，散布 72 个文件；另有 657 个裸 `<button>`）

### 0.4 交付物

1. 本总案（设计 + 分期 + 验收）
2. 设计 token 与组件库（P0/P1）
3. 逐页改造（P2–P5）
4. 性能预算与 CI 守卫（P6）
5. 功能等价性验证报告

---

## 1. 现状基线（改造的起点，不是批评）

### 1.1 架构

- Next.js 15.5 App Router + React 19 + TS 5.7 + Tailwind 3.4；SQLite（better-sqlite3，手写 SQL）；Server Actions + Route Handlers（SSE 流式）。
- 壳层：深空背景 `space-bg` + 固定左栏 248px（`OrbitalDock`）+ 内容区 `lg:pl-[272px]`，`max-w-1320px`。
- 内容面：亮色纸感（`--paper:#fbfbfa`、`--ink:#17171c`、hairline 分隔、圆角 20–28px）。
- 3D：`three` 仅出现在 5 个 scene 文件，全部经 `next/dynamic` 懒加载；质量与 DPR 已有上限。

### 1.2 已有资产（必须复用，不重造）

| 资产 | 位置 | 现状 |
|---|---|---|
| 设计 token | `app/globals.css` `:root` | 时长 150/200/250ms、`--ease-out:cubic-bezier(.16,1,.3,1)`、纸/墨双色、状态色 |
| 玻璃/卡片/倾斜 | `globals.css` `.glass/.card/.tilt/.holo-tile` | hover 抬阴影不位移、`will-change` 克制 |
| 焦点与加载态 | `globals.css` `:focus-visible`、`.btn[aria-busy]`、`.spinner` | 已统一，保留 |
| 键盘与降级 | `Tilt3D`、`RevealOnScroll`、`SpaceBackdrop` | prefers-reduced-motion 已兜底 |
| 图片管線 | `app/api/covers/[file]/route.ts` | sharp → webp 多档（48–1536）+ `private, max-age=31536000, immutable` + 鉴权 |
| 视频 | `components/media/LazyVideo.tsx` | IO 200px 预载、poster 用 next/image、移动/降动效不下载 |
| 服务端 | `lib/db.ts` pragma、71 个索引、`getCurrentUser` React `cache()`、Tab 级 `next/dynamic` + `TabSkeleton` | 结构良好 |
| 动效雏形 | `.hatchIn/.deckIn/.dock-orbit/.planet-sphere/.reveal` | 有语言，缺系统 |

### 1.3 现状的问题（重设计的理由）

1. **层级平**：壳层只有一个 248px 侧栏，页面内标题/工具/内容没有稳定的“一屏一层”，长页面靠滚动堆叠。
2. **动效零散**：时长 120–600ms 混用、已有 6 套 keyframes 但无编排，路由切换只有 16px 上移。
3. **按钮是“类名 + 裸 button”混合**：`.btn-*` 与 657 个裸 `<button>` 并存，尺寸/图标/加载/禁用/暗色各不相同。
4. **页面模板不统一**：工作台、作品页、榜单、后台各自搭骨架，密度和栅格不一致。
5. **交互缺全局层**：没有命令面板、没有统一快捷键、没有全局搜索、作品多时只能靠列表翻。
6. **性能有余量但无度量**：landing HTML 160.5KB（dev）、`/login` 18.2KB；`public/media/hero-loop.mp4` 1.2MB 零引用；无 RUM、无预算闸门；本地 `next build` 因内存 OOM 无法产出基线。

### 1.4 性能实测（2026-11，dev :3000）

| 项 | 数值 | 备注 |
|---|---|---|
| `GET /` | 200，TTFB 1.31s，16 万字节 | dev 含即时编译，TTFB 不代表生产；字节数有效 |
| `GET /login` | 200，18.2KB | 轻量 |
| 本地 `next build` | **失败：`FATAL ERROR: Zone Allocation failed`** | 已试 `NODE_OPTIONS=--max-old-space-size=4096` 与 `node --max-old-space-size=6144`，沙箱内存上限所致；生产包体积需在 CI/高内存机测 |
| `public/` 总量 | 3.3MB | brand-film.mp4 2.1MB、hero-loop.mp4 1.2MB（无引用）、brand-film.jpg 52KB |
| 大文件 | `ChapterEditor.tsx` 132KB、`ChatTab.tsx`/`OutlineTab.tsx` 各 100KB、`TeamTab.tsx` 88KB | 客户端组件体积重点 |

> 结论：性能问题不在“某处特别慢”，而在**没有预算、没有度量、有可回收的浪费**。第 9 章给出手段与闸门。

---

## 2. 「只改表现层」的边界

### 2.1 不动清单（红线）

- `lib/db.ts` 的 schema / migration / seed；`lib/types.ts` 的实体形状
- `app/api/**` 的路径、方法、响应结构（含 SSE 事件格式）；`lib/actions/**` 的导出名与入参
- `lib/auth.ts` 的会话/角色/作品权限；`lib/billing.ts`、`lib/entitlements.ts`、`lib/pricing*.ts` 的计费口径
- 内容模型（记忆/大纲/故事线/伏笔/地图/版本/评论）与提示词拼装
- 现有 URL 结构与 `?tab=`、`?tool=` 深链语义

### 2.2 可动清单

- 所有 `className`、布局容器、间距、层级、响应式断点
- 所有客户端组件内部结构（props 契约不变即可）
- 新增纯展示组件（`components/ui/*`、`components/motion/*`、`components/command/*`）
- 新增 `loading.tsx` / `error.tsx` / 骨架屏
- CSS 变量与 `tailwind.config.ts` 的扩展（新增不重命名，避免大面积回归）
- 动态导入边界、预取策略、缓存头、DB pragma 与索引（**只增不改**）

### 2.3 等价性验证（功能零丢失的证明方式）

1. **路由矩阵冒烟**：28 条路由 × 登录/未登录 × 2 种角色，全部 200/302 符合预期。
2. **动作清单 diff**：改造前 `grep -o "export async function [a-zA-Z]*" lib/actions` 存基线与改造后比对；API route 同理。
3. **核心闭环 e2e**（playwright-core 已装）：登录 → 新建作品 → 建卷章 → 写作台生成 → 保存 → 质量检查 → 导出；全程不允许出现“功能消失”。
4. **Tab 可达性**：16 个 `?tab=` 深链逐个打开，懒加载与错误边界正常。

---

## 3. 设计语言 V2：Calm Cosmos（平静宇宙）

### 3.1 气质

| 关键词 | 落地 | 反面 |
|---|---|---|
| **尺度** | 深空留白、大数字、行星/星系隐喻、远景视差 | 满屏发光、粒子爆炸 |
| **因果** | 每个动作都有即时物理反馈（按下、进行、完成） | 点了没反应、莫名弹窗 |
| **克制** | 一屏一个重点；强调色 ≤2 处；动效服务信息 | 彩虹渐变、动画抢戏 |

双域模型沿用（v1 已验证的判断）：**深空 = 壳层与仪式感（首页、工作台首屏、发布时刻）；亮色舱板 = 内容面（读与写）**。理由：长篇写作是数小时的近距离阅读，白底黑字的中文可读性优先于氛围。

### 3.2 色彩

新增 token（不改旧名，旧名做别名映射）：

```css
/* 深空域 */
--void-0:#05060b; --void-1:#0a0c14; --void-2:#11141f; --void-line:rgba(255,255,255,.10);
--star:#dfe7ff; --nebula:#7c9cff; --ember:#f0a35e;
/* 舱板域（沿用） */
--paper:#fbfbfa; --paper-2:#f4f3ef; --ink:#17171c; --ink-500:#6b6b74; --hairline:rgba(23,23,28,.08);
/* 语义 */
--accent:#17171c;        /* 主行动 */
--accent-warm:#c9a14a;   /* 金色：仪式/成就/发布，一屏 ≤1 处 */
--accent-ai:#7c9cff;     /* AI 在场 */
--ok:#6fbfa0; --warn:#e2c07f; --bad:#c9563a; --info:#b39ce0;
```

状态色与现有作品状态保持一致（final `#6fbfa0` / draft `#e2c07f` / generated `#b39ce0` / empty `#8a8f98`），不另起一套。

### 3.3 字体与字阶

中文系统字体栈（不加载 webfont，0 字体字节）：

```
-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif
数字：ui-monospace / "SF Mono"，tabular-nums（字数、金额、排名必须等宽）
```

字阶（px / 行高）：

| 角色 | 字号 | 行高 | 字重 | 用途 |
|---|---|---|---|---|
| display | 40–52 | 1.15 | 300 | 落地页主张 |
| h1 | 28 | 1.25 | 600 | 页面标题 |
| h2 | 20 | 1.35 | 600 | 区块 |
| h3 | 16 | 1.45 | 600 | 卡片标题 |
| body | 14 | 1.75 | 400 | 正文 |
| body-sm | 13 | 1.7 | 400 | 说明 |
| caption | 12 | 1.5 | 500 | 标签 |
| micro | 11 | 1.4 | 500 | 角标/时间（最小 11px，不再往下） |
| 手稿 | 17 | 1.95 | 400 | 编辑器正文（中文长读） |

### 3.4 空间、栅格与形状

- 基座 4px；间距档位 `4/8/12/16/24/32/48/64/96`。
- 容器五档：`reading 720`（手稿/说明）、`workbench 1320`（默认）、`data 1536`（榜单/表格）、`landing 1200`、`editor 全宽三栏`。
- 圆角：`sm 10 / md 14 / lg 20 / xl 28 / pill 999`；按钮默认 pill，输入框 12，卡片 20，面板 24。
- 材质三层：`surface`（白 60% + hairline）、`glass`（白 70% + blur 14px）、`deck`（深空玻璃：白 6% + blur 18px + 内高光 1px）。
- 阴影四级：`e1 0 2px`（贴地）、`e2 0 10px -12px`（卡片）、`e3 0 24px -16px`（浮层）、`e4 0 40px -24px`（模态）。
- z-index 规范：内容 0 / sticky 10 / 下拉 20 / 命令面板 30 / 模态 40 / Toast 50 / 3D 遮罩 60。

### 3.5 图标

lucide-react，统一 `strokeWidth 1.5`，尺寸 14（内联）/16（按钮）/18（导航）/22（空态）。禁止混用 emoji 当图标。

---

## 4. 布局体系（本次「布局重新设计」的主体）

### 4.1 壳层重构：Rail ↔ Dock

```
┌─────────────────────────────────────────────────────────────┐
│ Topbar 56px：面包屑 · ⌘K 搜索 · 签到/公告 · 头像菜单          │
├──────┬──────────────────────────────────────────────────────┤
│ Rail │  Content（按页面模板取宽）                            │
│ 72px │                                                      │
│ 图标 │                                                      │
└──────┴──────────────────────────────────────────────────────┘
```

- **Rail 72px（默认折叠）**：图标 + 悬停浮出文字；激活项有左侧 2px 光条 + 图标微亮。
- **Dock 248px（展开）**：悬停 240ms 后浮层展开（`position:absolute` 覆盖，不推动内容，避免 CLS）；也可点击图钉固定。作品卫星列表只在展开态出现。
- **Topbar 56px**：左 = 面包屑（工作台 / 作品 / 章节，可点回退）；中 = 全局搜索（点击即 ⌘K）；右 = 状态（算力/签到）+ 头像。
- 断点：`<lg` 收起为底部 Tab 栏（4+1 项），Topbar 保留；`xl` 起 Dock 固定展开可选。

**为什么这样做**：现内容区 `pl-[272px]` + 248px 侧栏挤压 13 寸屏；Rail 默认让出 176px 给正文，Dock 浮层不产生布局位移。

### 4.2 页面模板（四类，统一骨架）

| 模板 | 宽度 | 结构 | 用于 |
|---|---|---|---|
| Landing | 1200 | 自由版式 | `/`、`/login`、`/register` |
| Workbench | 1320 | 页头（标题/描述/主行动）+ 内容网格 12 列 | `/app`、`/app/rankscan`、`/app/insights`、`/app/skills`、`/app/styles`、`/app/billing`、`/app/settings`、`/app/review`、`/app/archive` |
| Work | 1320 | sticky 作品头（封面 56 + 标题 + 操作）+ Tab 条 + 内容（可右挂 inspector） | `/app/works/[id]` |
| Editor | 全宽 | 章节 Rail 280 / 手稿 720 / Inspector 320，双侧可收 | `/app/works/[id]/chapters/[chapterId]` |
| Data | 1536 | 过滤条 + 表格/卡片网格 + 批量操作条 | `/admin/*` 13 页 |

### 4.3 作品工作台（16 Tab）统一骨架

```
[sticky] 封面56 · 标题 · 状态/字数 · 主行动（写下一章） · 更多
[sticky] Tab 条（可横向滚动，激活项底部 2px 墨条 + 内容淡入 160ms）
[content] 12 列网格
  ├─ 主画布（8 列）：该 Tab 的核心内容
  └─ 侧栏（4 列）：概览/快捷/提示（可折叠 → inspector 抽屉）
```

- Tab 的关键：**local error boundary**（现有 `WorkspaceTabs` 已具备）必须保留 —— 单个面板挂了，其他 Tab 仍可用。
- 深链 `?tab=` 与 `router.replace` 语义不变。
- 移动端：Tab 条变成顶部横向胶囊；侧栏收进抽屉。

### 4.4 编辑器布局重设计

现状是「胖单栏 + 大量内联面板」，132KB 单组件。目标：

```
┌ 章节 Rail 280 ┐┌──────── 手稿 720 ────────┐┌ Inspector 320 ┐
│ 卷章树、搜索  ││ 标题行 + 状态 + 字数环   ││ AI / 记忆 /   │
│ 拖拽排序      ││ 正文（17px/1.95）        ││ 版本 / 评论   │
│ 状态点        ││ 底部：保存态 · 快捷键    ││ 可切 Tab      │
└───────────────┘└──────────────────────────┘└───────────────┘
```

- 聚焦模式（⌘⇧F）：双侧收起，正文居中 720，顶部 2 秒后自动隐去，底边留 8px 进度。
- 顶部工具条只保留高频 5 个（AI 续写、检查、版本、评论、导出），其余进“更多”。
- 手稿排版：首行缩进 2 字符、段距 0.9em、标点挤压可关、引号样式可选（设置项，**不新增数据字段，仅 localStorage 偏好**）。
- 移动端：单栏手稿 + 底部工具席；章节切换左滑；AI 面板为底部 sheet。

### 4.5 密度与可访问性

- 三档密度 `comfortable / compact / dense`（设置页切换，存 localStorage），只调间距与行高，不改结构。
- 焦点可见、点击区 ≥40px、正文对比度 ≥7:1、图例不只靠颜色、动效全部可降级。

---

## 5. 组件系统 V5

### 5.1 组件清单

现 11 个：Card/Badge/Progress/Stat/EmptyState/PageHeader（primitives）、Modal、Toast、PillNav、Select、ChipGroup、Skeleton、WorkCover、Tilt3D、PreviewPanel。

新增 9 个：
`Button`（含 IconButton）、`Tabs`（可滚动 + 键盘）、`Table`（排序/空态/骨架/移动卡片化）、`Drawer`（右滑出 inspector）、`CommandPalette`、`ProgressRing`、`Tooltip`、`Segmented`（分段控件）、`Meter`（算力/进度条）。

### 5.2 按钮专项（用户点名「按钮组件美化」）

#### 5.2.1 现状问题

- 5 个类（primary/secondary/ghost/danger/danger-solid）+ 657 个裸 `<button>`；尺寸只有一套（`px-4 py-2 text-[13.5px]`）。
- 暗色 deck 下靠 `.space-deck .btn-*` 手写覆盖（globals.css 845–865 行），新增深色区域要重复覆盖。
- 按下只有 `scale(.975)`；无 loading 定宽，异步按钮切换时宽度跳动。
- 图标尺寸、间距、圆角在各处手调。

#### 5.2.2 目标

一个 `<Button>` 组件覆盖全站；视觉上从“胶囊灰块”升级为**有材质、有光、有物理反馈**的按钮；暗色/亮色同一套 token 自动适配。

#### 5.2.3 API

```tsx
<Button
  variant="primary"   // primary | secondary | ghost | quiet | danger | gold | ai | glass
  size="md"           // xs 24 | sm 30 | md 36 | lg 44
  shape="pill"        // pill | rounded | square（仅 icon）
  icon={Sparkles} iconRight={ArrowRight}
  loading loadingText="生成中"
  kbd="⌘↵"             // 可选键位提示
  fullWidth
  href="/app/works/1"  // 有 href 渲染 next/link，语义自动为链接
  tone="auto"          // auto 跟随上下文（deck 区自动反色）
>写下一章</Button>
```

#### 5.2.4 视觉规格（关键在“三段光”）

| variant | 底 | 边/内高光 | hover | pressed | 用于 |
|---|---|---|---|---|---|
| primary | `linear-gradient(180deg,#20202a,#17171c)` | 顶部 1px 白 12% 内高光 + `e2` 外阴影 | 阴影加深 `e3` + 亮度 +4%（**不位移**） | 内高光压缩 + scale .97（90ms） | 主行动（每屏 ≤1） |
| secondary | 白 70% + blur 8 | hairline + 内白 60% | 白 90%，边框加深 | scale .98 | 次行动 |
| ghost | 透明 | 无 | 墨 5% 底 | 墨 8% 底 | 工具/图标 |
| quiet | 透明 | 无 | 仅文字变深 | 无 | 表格行内 |
| danger | seal 5% | seal 边 | seal 8% | scale .98 | 破坏性（二次确认） |
| gold | `linear-gradient(180deg,#d8b45e,#c9a14a)` | 内高光 白 25% | 光晕 `0 8px 28px -12px rgba(201,161,74,.6)` | scale .97 | 发布/成就（一屏 ≤1） |
| ai | 墨底 + 1px 渐变环（`conic-gradient` 静态） | 环在 hover/loading 时 3s 旋转 | 环提速 + 外辉 | scale .97 | 所有 AI 触发点 |
| glass | deck 玻璃 | 白 10% 边 | 白 14% 底 | scale .98 | 深空壳层内 |

尺寸表（含图标）：

| size | 高 | 字号 | 左右内距 | 图标 | 圆角 |
|---|---|---|---|---|---|
| xs | 24 | 11.5 | 10 | 12 | pill |
| sm | 30 | 12.5 | 12 | 14 | pill |
| md | 36 | 13.5 | 16 | 16 | pill |
| lg | 44 | 14.5 | 20 | 18 | pill |

#### 5.2.5 状态与细节（“手感”清单）

1. **loading 不定宽**：`min-width` 记住上次宽度（`style.minWidth`），spinner 13px + 文案渐隐 120ms，按钮宽度不跳。
2. **禁用**：`opacity .4` + `cursor:not-allowed`，不改变尺寸；`aria-disabled` 与 `disabled` 语义区分。
3. **键盘**：Enter/Space 触发；`aria-busy`；焦点环 2px + offset 2（与全站一致）。
4. **触屏**：xs 视觉 24 但点击区通过 `::before` 撑到 40px；`:active` 在触屏用 `scale(.98)`，无 hover 残留（`@media (hover:hover)` 包 hover）。
5. **暗色自动**：`tone="auto"` 读取最近的 `[data-surface="deck"]`，自动切 glass/反色，删除 `.space-deck .btn-*` 手工覆盖。
6. **图标对齐**：`gap` 由 size 决定；只有图标时 `shape="square"`，尺寸 = 高。
7. **图标动效**：`iconRight` 在 hover 时右移 2px（120ms），AI 按钮图标在 loading 时呼吸（1.6s，reduced-motion 关闭）。
8. **文案**：动宾结构（“保存草稿”不写“确定”），中文不超过 6 字。

#### 5.2.6 迁移策略（不搞大爆炸）

- P0：实现 `Button` + `IconButton`，`.btn-*` 保留为**兼容别名**（映射到同一 token），新代码只用组件。
- P2–P4：按页面批次替换（工作台 → 作品页 → 编辑器 → 次级页 → 后台），每批跑视觉回归。
- P6：删除 `globals.css` 中 `.space-deck .btn-*` 覆盖段；`.btn-*` 保留但标注 deprecated（历史页面兼容）。
- 统计口径：每批用脚本统计剩余 `.btn-*` 出现数，进度可量化。

#### 5.2.7 验收

- 同一页面内按钮高度一致（无 1px 抖动）；暗/亮两种底上对比度均 ≥4.5:1。
- Tab 键可遍历所有按钮，焦点环可见；loading 态不可重复提交。
- 首屏按钮不因字体加载/图标切换产生 CLS。

### 5.3 其它组件要点

- `Tabs`：横向滚动 + 左右渐隐 + 键盘方向键 + `aria-selected`；激活项 2px 墨条用 `layoutId` 思路（纯 CSS translate 实现）。
- `Table`：表头 sticky、列宽稳定、行 hover 墨 3%、移动端自动卡片化；>50 行分页（默认 20）。
- `Drawer`：右侧 320/420 两档，`transform` 滑入 240ms，Esc 关闭，焦点陷阱。
- `Meter`：算力/字数进度，`scaleX` 合成层动画，不做 width 动画。
- `ProgressRing`：SVG `stroke-dashoffset` 动画 600ms，数字用 `tabular-nums`。

---

## 6. 动效系统 V5

### 6.1 原则

1. 动效回答“我从哪来、到哪去、发生了什么”，不装饰。
2. 不阻塞输入：任何 >200ms 的动效都必须可被下一次输入打断。
3. 只动 `transform/opacity/filter`（合成器）；需要布局的（高度展开）用 `grid-template-rows` 或 `max-height` 且只用在低频面板。
4. 三层降级：reduced-motion（全关）→ 低性能档（关 3D/视差）→ 常规。

### 6.2 Token

```css
--dur-1:90ms; --dur-2:150ms; --dur-3:220ms; --dur-4:340ms; --dur-5:600ms; --dur-epic:1800ms;
--ease-out:cubic-bezier(.16,1,.3,1);      /* 进场/悬停 */
--ease-in-out:cubic-bezier(.65,0,.35,1);  /* 位移 */
--ease-warp:cubic-bezier(.7,0,.2,1);      /* 跃迁 */
--stagger:24ms;                            /* 列表错峰，上限 8 项 */
```

弹簧（`lib/motion.ts`，~60 行 rAF 实现，CSS `linear()` 渐进增强）：镜头 170/22、UI 320/30。

### 6.3 编排（一套规则覆盖全站）

| 场景 | 规格 | 备注 |
|---|---|---|
| 路由进入 | 内容 `opacity 0→1` + `translateY(8px→0)` 220ms | 替换 `template.tsx` 的 16px |
| 路由离开 | 120ms 淡出 | 不与新页重叠 |
| 面板/抽屉 | 横向滑入 240ms `ease-out` | 遮罩 160ms |
| 列表进场 | 每项 `translateY(6px)` + 淡入，stagger 24ms，最多 8 项后统一 | 不逐项无限延迟 |
| Tab 内容切换 | 160ms 交叉淡入，高度变化 200ms | 避免整页跳 |
| 数据更新 | 数字 `CountUp` 400ms；条形 `scaleX` 400ms | 只有首次可见时 |
| AI 流式 | 光标 1s 呼吸；块入场 120ms；完成时 200ms 高亮脉冲 | 不逐字动画（会掉帧） |
| 拖拽/磁吸 | 跟随 1:1，松手弹簧回位 260ms | 位移 ≤6px |
| 保存/提交 | 按钮内 spinner + 成功 200ms 对勾脉冲 | 失败 Toast，不抖动 |
| 3D 场景 | 淡入 600ms；切焦 800ms 镜头 | 单 rAF，离屏暂停 |

### 6.4 三个签名时刻（保留 v1 精华，收敛为 3 个）

1. **点火（仅落地页首访，1.8s）**：文案先渲染（LCP 保障）→ 行星环光扫过 → 星野亮度 +20% → 淡出留环境。`sessionStorage` 记忆，二次访问不重播。
2. **下潜（落地页滚动，sticky 180vh）**：三层视差（远景星云 0.1× / 中景行星 0.35× / 近景 UI 1×），**不劫持滚轮**，滚到即走。
3. **降落（跳转编辑器）**：warp 遮罩 ≤300ms（兜底 800ms 强制放行）→ 编辑器自中心 `clip-path` 展开 600ms → 光标就位。仅从“写下一章”等意图性入口触发，普通过渡不播。

### 6.5 实现纪律

- CSS 优先；需要 JS 编排用 WAAPI（`element.animate`），不引 framer-motion/GSAP。
- 全站一个共享 rAF（`lib/render-loop.ts`），同屏无限动画 ≤3 个。
- 页面隐藏（`visibilitychange`）暂停所有循环。
- 每个动效必须写进 `globals.css` 的注释表或 `lib/motion.ts`，禁止散落魔法数字。

---

## 7. 交互模型

### 7.1 导航

- 一屏一层：Rail → 页 → 面板/抽屉 → 模态；Esc/返回逐层。
- 面包屑可点回退；浏览器返回保持滚动位置（`scroll restoration` 默认行为，不要覆盖）。
- URL 承载状态：Tab、筛选、分页尽量进 query（沿用现有 `?tab=` 约定），刷新不丢。

### 7.2 键盘

- `⌘K` 全局命令面板（搜索作品/章节 + 跳转 + 动作：新建作品、签到、导出…）。
- `g` 前缀跳转：`g h` 工作台、`g r` 榜单、`g i` 解读、`g s` 设置、`g w` 作品列表。
- 编辑器：`⌘S` 保存、`⌘J` AI 面板、`⌘⇧F` 聚焦、`Alt+↑/↓` 上/下一章、`Esc` 逐层退出。
- `?` 或 `⌘/` 打开快捷键帮助（模态内表格）。
- 输入框内不响应单键前缀。

### 7.3 指针

- 卡片光斑：`--mx/--my` 跟随，亮度 ≤8%，仅 `hover:hover` 设备。
- 磁吸：仅 landing 主 CTA 与工作台“写下一章”，≤6px。
- 拖拽：章节排序、Tab 重排、上传；拖起时 `cursor:grabbing`，落点高亮 1px 墨边。
- 右键：编辑器内自定义菜单（剪切/粘贴/AI 润色/加批注），非编辑器区域用系统菜单。

### 7.4 触控

底部 Tab（工作台/榜单/作品/新建/我的）；左滑返回作品页；章节左滑下一章；长按选段触发 AI 工具条；地图/图谱支持双指缩放。

### 7.5 反馈三段式

| 段 | 时机 | 表现 |
|---|---|---|
| 即时 | 按下 0–90ms | 缩放 + 内高光压缩 |
| 进行 | 90ms–完成 | 按钮内 spinner / 骨架 / 进度条 / 流式光标 |
| 完成 | 完成瞬间 | 200ms 成功脉冲 + Toast（可撤销的给“撤销”按钮） |

乐观更新用于：签到、状态标记、排序、阅读进度；失败回滚 + Toast。

### 7.6 声音与触觉

默认全关。设置页可开：保存成功轻响、发布完成和声、iOS 支持时轻触觉。声音资源 ≤8KB，用户手势后才初始化 AudioContext。

### 7.7 错误与空态

- 空态：图标 22 + 一句话 + 一个主行动（现有 `EmptyState` 复用）。
- 错误：就地卡片（不整页红），文案“发生了什么 + 怎么办 + 重试”；`error.tsx` 覆盖每个路由段。
- 网络中断：顶栏出现细条提示，恢复自动消失。

### 7.8 无障碍（AA 底线）

对比度、焦点环、键盘等价路径、`aria-live` 播报异步结果、`prefers-reduced-motion` 全链路、图片 alt（封面用作品名）。

---

## 8. 页面级重设计

### 8.1 落地页 `/`（v1 §12 已定稿，此处为执行要点）

节奏：主张（0–1 屏）→ 工作台演示 → 数字条 → 痛点 → 能力 → 竞跑 → 六步 → 续写中心 → 定价 → FAQ → 回收（登录）。

- Hero：保留 `SolarHero3D` 深空叙事，但**文案首帧以服务端 HTML 呈现**（3D 挂载才淡入），保证 LCP；CTA 磁吸 ≤6px。
- `HeroWorkbench` 三层玻璃上浮：动态优先，静态兜底。
- 数字条：`CountUp` 首见触发；能力卡改 bento 网格；竞跑段改“轨道”横向滚动（移动端纵向）。
- 头部：滚过 24px 后收为 64px 毛玻璃，CTA 常驻。
- 性能：hero-loop.mp4 删除（零引用）；brand-film 需 720p 压缩 + poster + `preload="none"`。

### 8.2 登录 / 注册

轻量深空 + 单卡居中（420px），左侧一句主张（桌面）。字段聚焦 1px 墨边 + 4px 光圈；错误就地显示；提交按钮 loading 定宽。移动端去左侧留白。

### 8.3 工作台 `/app`

- 顶部：问候 + 签到 `CheckInButton`（金色，全站唯一 gold 按钮）+ 算力 Meter。
- 指挥舱 `CommandDeck`：高度 60vh→48vh，聚焦/暂停/降级逻辑保留；下方 4 张快捷卡（续写/AI 建议/质量/榜单）。
- 作品银河：网格/列表切换（localStorage），卡片 hover 光斑，封面 lazy；>12 个作品显示“查看全部”。
- 公告：顶栏细条 + 悬停展开，不打断。

### 8.4 作品页 + 16 Tab（统一骨架 + 逐 Tab 改造点）

| Tab | 现问题 | V5 改造 | 性能要点 |
|---|---|---|---|
| overview 总览 | 信息堆叠 | 2×2 卡片 + 当前章节主卡 + 下一步行动 | 聚合查询已有 |
| stats 写作统计 | 服务端直出 | 图表统一风格 + 时间范围分段控件 | 服务端算 |
| prep 前期准备 | 长表单 | 分组折叠 + 进度环 | — |
| memory 外置记忆库 | 文件列表 + 预览 | 左列表右预览（沿用 PreviewPanel） | 列表分页 |
| graph 图谱 | 画布 | 缩放/拖拽平移 + 节点聚焦 + 降级为列表 | 节点 >200 走 canvas |
| outline 大纲规划 | 长列表 | 树形 + 拖拽排序 + 批量生成入口 | 虚拟化 >100 |
| storyline 故事线 | 轨道图 | 横向时间轴 + 章节联动滚动 | — |
| map 地图与势力 | 图片 + 列表 | 图钉叠加 + 势力卡 + 时间轴切换 | 图片按需 |
| longform 长线 | 表格 | 表格密度 compact + 固定列 | 分页 |
| write 写作台 | 入口页 | 章节网格 + 状态色 + 批量生成 | — |
| quality 质量防线 | 报告长文 | 问题分组 + 一键修复 + 重新检查 | 流式 |
| continuation 续写中心 | 卡片堆 | 上下文预览 + 待续队列 | — |
| toolbox 工具箱 | 工具栅格 | 分组 + 最近使用 | — |
| chat 对话即创作 | 聊天 + 大组件 100KB | 消息虚拟化 + 快捷指令条 | dynamic 已有 |
| team 协作引擎 | 88KB 单文件 | 角色卡 + 运行时间线 | dynamic 已有 |
| publish 发布导出 | 表单 | 三步向导（范围→格式→下载）+ 历史 | 生成进度 SSE |

### 8.5 章节编辑器（见 4.4）

关键性能：输入延迟目标 ≤50ms/帧；正文与 AI 面板分离渲染；保存 debounce 800ms + `useTransition`；长章节（>8000 字）不整体重渲染（分块/受控范围缩小）。

### 8.6 计费 / 价格中心

套餐卡 3 列（月度/年度切换 Segmented），算力 Meter，用量明细表（分页），发票/兑换码入口。金额 `tabular-nums`。不改变任何计费逻辑。

### 8.7 次级页

- 榜单 `/app/rankscan`：过滤条（规则/题材/周期）+ 表格（Data 模板）+ 行内操作；虚拟化。
- AI 解读 `/app/insights`：左列表右正文（reading 720）。
- 技能广场 `/app/skills`、文风广场 `/app/styles`：卡片网格 + 筛选 ChipGroup；`/app/styles/new` 双栏（表单 + 实时预览）。
- 随身审阅 `/app/review`、回收站 `/app/archive`：表格 + 批量操作条 + 撤销 Toast。
- 设置 `/app/settings`：左侧分组导航 + 右侧表单；密度/声音/动效偏好在此。

### 8.8 地图与图谱（画布类）

统一交互：滚轮缩放（Ctrl+滚轮适配触控板）、空格拖拽、双击聚焦、右下角缩放控件 + 复位。低性能档关闭阴影/纹理，保留形状与标签。

### 8.9 管理后台（13 页）

统一 `AdminTable` + 顶部深色条（与前台区分）+ 筛选抽屉 + 行内编辑抽屉。13 页：announcements/audits/coupons/models/pricing/rank-rules/skills/styles/templates/usage/users/works + 首页仪表盘。

### 8.10 移动端专项

- 底部 Tab 5 项；页面内 sheet 代替侧栏；表格卡片化；编辑器单栏 + 底部工具席。
- 触控目标 ≥44px；`100dvh` 处理地址栏；安全区 padding；禁用 300ms 点击延迟（`touch-action: manipulation`）。

---

## 9. 性能优化（与重设计同步，而不是最后补）

### 9.1 预算（合并前必过）

| 面 | LCP | INP | CLS | 首屏 JS(gz) | 其它 |
|---|---|---|---|---|---|
| 落地 `/` | ≤2.0s（4G） | ≤200ms | ≤0.05 | ≤180KB | three chunk ≤220KB，延后 idle 加载 |
| 登录/注册 | ≤1.5s | ≤150ms | ≤0.02 | ≤120KB | — |
| 工作台 `/app` | ≤2.2s | ≤200ms | ≤0.05 | ≤200KB | 3D 场景懒加载 |
| 作品页 | ≤2.2s | ≤200ms | ≤0.05 | ≤200KB | 仅当前 Tab 的 chunk |
| 编辑器 | ≤2.0s | **输入 ≤50ms/帧** | ≤0.05 | ≤220KB | 长章节不整体重渲 |
| 后台 | ≤1.8s | ≤200ms | ≤0.05 | ≤180KB | — |

### 9.2 十二项手段（按收益排序）

1. **首屏文案 SSR 优先，3D 与装饰延后**：`requestIdleCallback` 后挂 3D；hero 文案不使用入场 `opacity:0`（否则推迟 LCP）。
2. **删无效资产**：`public/media/hero-loop.mp4`（1.2MB，全仓零引用）删除；`brand-film.mp4` 2.1MB → 720p/CRF28 目标 ≤800KB，分片或 `preload="none"` + poster。
3. **RSC 载荷瘦身**：landing HTML 160KB → 目标 <90KB（压缩后 <35KB）。做法：避免把大数组作为 props 传给客户端组件；长文案留在服务端；客户端组件只接必要字段。
4. **动态导入边界**：现有 15 Tab + 5 three scene 已是动态；新增画布/表格/编辑器子面板同样 dynamic；hover/idle 预取下一步 chunk（`router.prefetch`）。
5. **长列表虚拟化**：榜单、记忆文件、评论、对话、大纲 >100 项时窗口化；分页默认 20。
6. **编辑器输入路径**：正文与 AI 面板隔离、`useDeferredValue` 已有、保存 debounce、避免把整章内容放进 context。
7. **3D 质量三档**：`high/mid/low`（deviceMemory、hardwareConcurrency、pointer coarse、首 2s FPS 采样）；low 关阴影/减粒子/DPR 1；离屏（IO）暂停；路由切换 `dispose`；同页 ≤1 WebGL 上下文。
8. **媒体与图片**：封面已走 sharp 多档 + immutable 缓存（保留）；新增图一律 `next/image` + `sizes`；视频只 poster 首屏。
9. **DB**：现有 WAL/busy_timeout/synchronous NORMAL/cache_size 20MB/wal_autocheckpoint 512 保留；新增索引（只增不改）覆盖：`chapters(work_id, idx)`、`chapter_versions(chapter_id, id)`、`comments(chapter_id)`、`works(owner_id, updated_at)`；避免 N+1（工作台已聚合）；慢查询日志进 dev。
10. **服务端与传输**：SSE 补 `Cache-Control: no-cache, no-transform` 与 `X-Accel-Buffering: no`（`chat/stream` 已有，`generate` 类路由核对）；静态资源长缓存头；`/media/*` 加 `public, max-age=604800`。
11. **字体零成本**：不引 webfont（现状正确），数字用系统等宽 + `tabular-nums`。
12. **构建与包分析**：本地 OOM 不可 build（已复现），改为 CI 跑 `next build` + bundle analyzer；预算脚本 `scripts/check-bundle.mjs` 在 PR 拦截；Lighthouse CI 对 `/`、`/app`、作品页、编辑器四条 URL 跑预算。

### 9.3 观测（RUM）

- `components/perf/WebVitals.tsx`：`useReportWebVitals` → `navigator.sendBeacon('/api/perf')`，1% 采样，按路由聚合 LCP/INP/CLS/TTFB。
- 新增 `app/api/perf/route.ts`（仅收集，不落敏感数据，限流）。
- 开发期：`?perf=1` 打开 HUD（FPS、长任务、3D 档位）。

### 9.4 CI 守卫

1. `node scripts/check-bundle.mjs`：首屏 JS gz 超预算 fail。
2. `npx lighthouse-ci autorun`：4 条 URL，断言 LCP/CLS/TBT。
3. `npm run test`（现有 259 用例）必须全绿。
4. `npx tsc --noEmit` 0 error。
5. axe 冒烟：4 条关键页无 serious 违规。

---

## 10. 分期计划（总约 35 人日；MVP 约 12 人日）

> 前置动作：当前工作区有 63 个已修改 + 67 个未跟踪文件（V4.7 + 视觉改版未提交）。开工前**先建分支并提交检查点**，否则重设计 diff 与既有未提交改动无法区分。

| 期 | 范围 | 关键文件 | 验收 | 人日 |
|---|---|---|---|---|
| **P0 基座** | token v2、栅格/容器、`Button`+`IconButton`、`Tabs/Table/Drawer/Meter/ProgressRing`、`lib/motion.ts`、`lib/render-loop.ts`、`lib/quality.ts` | `globals.css`、`tailwind.config.ts`、`components/ui/*`、`lib/motion.ts` 等 | tsc 0；按钮矩阵页 demo；旧页面零回归 | 3 |
| **P1 壳层与导航** | Rail/Dock/Topbar、面包屑、命令面板 + `⌘K`、路由转场、移动底栏、`g` 前缀 | `app/app/layout.tsx`、`app/app/template.tsx`、`OrbitalDock`、`SpaceBackdrop`、`CommandPalette` | 5 条主路由跳转 ≤300ms 视感；无 CLS；移动可导航 | 5 |
| **P2 工作台 + 作品页** | 指挥舱收敛、作品银河、16 Tab 统一骨架、`StatsTab`/`overview` 重排、空/错/骨架 | `app/app/page.tsx`、`app/app/works/[id]/page.tsx`、`WorkspaceTabs`、`WorkMobileHeader` | 16 Tab 深链全通；单 Tab 错误不扩散 | 6 |
| **P3 编辑器** | 三栏 + 聚焦模式、手稿排版、AI 面板/版本/评论 inspector、移动单栏 | `components/editor/ChapterEditor.tsx`（拆分子组件）、`chapters/[chapterId]/page.tsx` | 输入帧 ≤50ms；保存/版本/评论全保留；移动可用 | 6 |
| **P4 次级页与后台** | 榜单/解读/技能/文风/审阅/回收站/计费/设置 + 13 个后台页统一表格 | `app/app/*`、`app/admin/*` | 各页功能逐项对照清单通过 | 6 |
| **P5 落地页与签名时刻** | v1 §12 全量落地 + 点火/下潜/降落/章飞 | `app/page.tsx`、`SolarHero3D*`、`ChapterFlight*`、`HeroWorkbench` | LCP ≤2.0s；reduced-motion 全降级 | 5 |
| **P6 性能收口** | 预算闸门、RUM、媒体压缩、DB 索引/pragma、CI、灰度 | `scripts/check-bundle.mjs`、`api/perf`、`next.config.mjs`、`lib/db.ts` | 预算全绿；灰度 10% 一周无 P1 故障 | 4 |

依赖：P0 → P1 → (P2 ∥ P3) → P4 → P5 → P6。P3 与 P2 可并行（不同文件域）。

**MVP 建议**：P0 + P1 + 按钮体系 + P3 编辑器 = 12 人日，用户能立刻感到“换了一个产品”。

---

## 11. 质量护栏

1. **功能等价清单**（第 2.3 节）：路由冒烟 + action diff + 闭环 e2e，每期跑。
2. **视觉回归**：每个面 1–2 张基准图（1440/390 两档），Playwright 截图 diff，阈值 0.1%。
3. **a11y**：axe 冒烟 + 键盘遍历 + 对比度检查（按钮、文字、状态点）。
4. **跨浏览器**：Chrome/Edge/Safari 最近两版 + iOS Safari；`backdrop-filter`、`clip-path`、`conic-gradient` 需验证回退。
5. **性能**：每期结束跑一次预算脚本；任何一期不得让已有面变慢。
6. **灰度与回滚**：按路由灰度（先 `/app` 壳层，再内容面），保留旧组件一版，回滚 = 切回旧壳层，不改数据。
7. **代码卫生**：新增文件遵循 `*-meta.ts` 拆分（客户端不 import 带 db 的 lib）；动效数字全部进 token。

---

## 12. 风险

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| 与未提交改动冲突 | 高 | 高 | 开工前提交检查点 + 分支 |
| 只改表现的边界被打破 | 中 | 高 | 红线清单 + action diff 审计 |
| 编辑器回归（最复杂 132KB 组件） | 高 | 高 | 先拆子组件 + 保留旧文件开关 |
| 3D 在低端机掉帧 | 中 | 中 | 质量三档 + 默认 mid，low 关 3D |
| 深空/亮色混用导致对比度不足 | 中 | 中 | 双域 token + axe 检查 |
| CSS 大量改动引入视觉碎片 | 中 | 中 | 视觉回归基线 + 分期 |
| 本地无法 build 导致漏检 | 高 | 中 | 全部构建验证放 CI；本地只 tsc + test |
| 范围蔓延到数据层 | 中 | 高 | 每期评审边界，越界即拆 |

---

## 13. 附录

### 13.1 Token 速查

| 类别 | 值 |
|---|---|
| 时长 | 90 / 150 / 220 / 340 / 600 / 1800ms |
| 曲线 | out `(.16,1,.3,1)`、in-out `(.65,0,.35,1)`、warp `(.7,0,.2,1)` |
| 距离 | 4 / 8 / 16 / 24 / 48px |
| 圆角 | 10 / 14 / 20 / 28 / 999 |
| 容器 | 720 / 1200 / 1320 / 1536 |
| 间距 | 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96 |
| 字号 | 11 / 12 / 13 / 14 / 16 / 20 / 28 / 40–52 |
| z-index | 0 / 10 / 20 / 30 / 40 / 50 / 60 |

### 13.2 文件清单

新增：
`components/ui/Button.tsx`、`components/ui/Tabs.tsx`、`components/ui/Table.tsx`、`components/ui/Drawer.tsx`、`components/ui/Meter.tsx`、`components/ui/ProgressRing.tsx`、`components/ui/Tooltip.tsx`、`components/ui/Segmented.tsx`、`components/command/CommandPalette.tsx`、`components/motion/{WarpLayer,Spotlight,Magnetic,CountUp,ScrollStage}.tsx`、`components/perf/WebVitals.tsx`、`components/perf/PerfHud.tsx`、`lib/motion.ts`、`lib/render-loop.ts`、`lib/quality.ts`、`app/api/perf/route.ts`、`scripts/check-bundle.mjs`、`tests/motion.test.ts`

改动：
`app/globals.css`、`tailwind.config.ts`、`app/layout.tsx`、`app/page.tsx`、`app/app/layout.tsx`、`app/app/template.tsx`、`app/app/page.tsx`、`app/app/works/[id]/page.tsx`、`app/app/works/[id]/chapters/[chapterId]/page.tsx`、`components/shell/*`、`components/solar/*`、`components/dashboard/*`、`components/workspace/*`、`components/editor/ChapterEditor.tsx`、`app/admin/*`、`next.config.mjs`、`lib/db.ts`（仅加索引/pragma）

### 13.3 明确不做

- 不整体转黑（内容面保持亮色纸感）
- 不 scroll-jacking、不自定义光标、不自动播放声音
- 不引 framer-motion / GSAP / 重型后处理（UnrealBloom 等）
- 不为动效牺牲 LCP/INP；不做“装饰性”无限动画超过 3 个
- 不改任何 API/schema/计费/权限逻辑
- 不在本地强行 build（内存不足），构建验证交给 CI

### 13.4 验收 checklist（交付前逐项）

- [ ] 28 条路由 200/302 符合预期，`?tab=` 16 个深链全通
- [ ] 核心闭环 e2e 通过（登录→建作→建章→生成→保存→质检→导出）
- [ ] 16 个 Tab 的按钮/入口与改造前一一对应（清单 diff 为空）
- [ ] 按钮：8 变体 × 4 尺寸 × 5 状态矩阵页通过；暗/亮对比度 ≥4.5:1
- [ ] LCP/INP/CLS 达预算；首屏 JS 达预算
- [ ] reduced-motion 下无动画但功能完整
- [ ] 键盘可达（Tab 遍历、⌘K、编辑器快捷键）
- [ ] 移动端 390px 无横向滚动、触控目标 ≥44px
- [ ] tsc 0 error；259 测试全绿；CI build 成功
- [ ] `hero-loop.mp4` 已删；`brand-film.mp4` 已压缩
- [ ] 新增索引已加；SSE 头已核对；RUM 已上报
