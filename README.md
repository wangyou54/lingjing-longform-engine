# 灵境 · 长文引擎

面向长篇小说创作的 AI 写作 SaaS。Next.js 全栈单体，用户端工作台 + 16 个作品 Tab + 章节编辑器 + 技能广场 + AI 解读 + 计费，另带运营后台。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | Next.js 15.5 App Router、React 19、TypeScript 5.7 |
| 样式 | Tailwind CSS 3.4、lucide-react |
| 后端 | Server Actions + Route Handlers（含 SSE 流式生成） |
| 数据库 | SQLite（`better-sqlite3`），手写 SQL，无 ORM |
| 构建 | `next build`；开发 `next dev --turbopack`；产物目录 `.next` / `.next-dev` 分离 |
| 测试 | Node `node:test` + `tsx` |
| 校验 | ESLint（`next/core-web-vitals` + `next/typescript`） |

## 目录结构

```
app/                 路由与页面
  app/               用户工作台（作品、编辑器、技能、审阅、回收站、计费、设置）
  admin/             运营后台（模型、计费、用户、公告、审计、模板、技能审核）
  api/               SSE 生成、对话、导出、封面上传、技能上传、后台备份
components/          客户端组件（编辑器、15 个作品 Tab、后台管理、UI 原语）
lib/
  db.ts              建表、迁移、种子、管理员口令轮换
  auth.ts            会话、鉴权、作品角色
  billing.ts         积分/额度、原子扣费与退款
  secrets.ts         敏感配置加密（AES-256-GCM）
  ai/                模型网关、章节生成、辅助写作、封面
  export/            TXT / MD / DOCX / EPUB / 分章 ZIP / PDF
  actions/           Server Actions
  workspace.ts       作品工作区按 Tab 懒加载
  longform.ts        长篇分层记忆装配
  storyline.ts       故事线台账、结构诊断与骨架生成
  insights.ts        榜单导入、多书解读与选题生成
  rankscan/          热榜风向：规则 DSL 榜单引擎（安全抓取/解析/快照对比）
data/                SQLite 主库、备份、封面、密钥文件（不入 Git）
docs/                设计与更新方案
tests/               最小自动化测试
scripts/             备份、恢复、压测、启动就绪检测
middleware.ts        统一入口鉴权、限流、CSRF 同源校验
```

## 快速开始

要求：**Node.js 24.x**（`better-sqlite3` 原生模块按 Node 24 / ABI 137 安装）。

```bash
npm install
cp .env.example .env.local   # 或手动创建，见下方环境变量
npm run dev                  # 开发，http://localhost:3000
```

生产：

```bash
npm run build
npm run start
```

> 若 `next build` 报 `Zone Allocation failed` / out of memory（部分机器默认堆较小），可先设置 `NODE_OPTIONS=--max-old-space-size=4096` 再构建。

Windows 可直接双击 `启动网站.bat`：会校验 Node 24、预加载 `better-sqlite3`、首次自动安装依赖，并自动选择启动方式——`.next` 生产构建存在且不比源码旧时用生产模式，否则自动回退开发模式（避免 `next start` 读到旧构建、界面看不到最新改动）；就绪后自动打开浏览器。

## 环境变量

在项目根目录 `.env.local` 中配置（该文件已被 Git 忽略）：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `LJ_KEY_ENCRYPTION_SECRET` | 推荐 | 模型 Key 加密主密钥。缺失时自动生成 `data/.key-secret`。**丢失后已加密的 Key 无法解密** |
| `LJ_ADMIN_PASSWORD` | 推荐 | 管理员初始口令。缺失时首次启动生成随机口令并在日志打印一次 |
| `LJ_COOKIE_SECURE` | 否 | 设为 `1` 强制会话 Cookie 带 `Secure`；默认按 `x-forwarded-proto` 自动判断 |
| `LJ_ALLOWED_ORIGINS` | 否 | 额外允许的写请求来源，逗号分隔，如 `https://your-domain.com` |
| `LJ_TRUST_PROXY` | 否 | 部署在 Nginx 等自管反向代理之后时设为 `1`，限流与登录节流按 `x-forwarded-for` 链尾的真实对端 IP 计数。**直连部署不要设置**：不设置时一律按本机计数，所有访问共享同一限流桶（可防伪造 XFF 绕过，但多人同时登录时容易撞上 10 次/5 分钟的上限） |
| `LJ_CHROME_PATH` | 否 | Chrome/Edge 可执行文件路径，用于 PDF 导出；设置后以此为准（路径错误会明确报错，不再回退到系统浏览器） |
| `LJ_DB_PATH` | 否 | 自定义 SQLite 路径（测试用） |
| `DEEPSEEK_API_KEY` 等 | 否 | 对应厂商环境变量，作为后台模型 Key 的兜底 |

管理员账号：`admin@lingjing.ai`。**默认口令 `admin1234` 已被停用**：启动迁移会检测并强制轮换，登录入口也会直接拒绝该口令。初始口令见 `.env.local` 或首次启动日志。

## 数据库与备份

- 主库：`data/lingjing.db`，WAL 模式。
- 本地脚本备份：`npm run backup` → `data/backups/lingjing-时间戳.db`（含加密后的 Key）。
- 恢复：`npm run restore -- data/backups/xxx.db`，恢复前建议先停服务。
- 运营后台下载：`/api/admin/backup` 生成的副本会**清空 `models.api_key`**，恢复后需在后台重新配置模型 Key。
- 必须与数据库一起备份的：`data/.key-secret`（未使用环境变量时）。环境变量方式则备份 `.env.local`。
- 真实作品内容位于 SQLite 中，迁移或脚本操作前务必先备份。

## 账号、安全与限流

- 会话：HttpOnly Cookie，有效期 30 天；HTTPS 下自动加 `Secure`。
- 统一入口：`middleware.ts` 保护 `/app`、`/admin` 与写操作 API；无会话返回 401 或跳转登录。
- 限流（进程内，单实例）：登录/注册 10 次 / 5 分钟；AI 生成 30 次 / 分钟；其他写 API 120 次 / 分钟。多实例部署需替换为 Redis 等共享存储。
- CSRF：所有写方法校验 `Origin`/`Referer` 与 `Host` 同源，`Sec-Fetch-Site: cross-site` 直接 403。
- 模型 Key：数据库中以 `enc:v1:` AES-256-GCM 密文存储，仅网关集中解密；运营后台只显示「是否已配置」。
- 计费：`debitUser` 使用 SQLite `IMMEDIATE` 事务 + 条件更新，余额不足不会扣成负数。

## 开发校验

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm test            # 鉴权 / 计费 / 长篇记忆装配
npm run build       # 生产构建
```

## 已知取舍

- **搜索仍使用 `instr()` 全表扫描**：当前 90 万字实测约 13ms，暂不引入 FTS5 虚表与触发器，避免扩大迁移面。
- **`CoWriteTab` 与写作台入口有功能重叠**：合并会影响现有交互习惯，暂保持现状。
- **`notFound()` 状态码**：已在作品页 metadata 阶段做存在性检查；若 Next 流式响应仍无法改写状态码，属于框架限制，内容与安全不受影响。
- **PDF 导出依赖本机 Chrome/Edge**：找不到浏览器时返回 503 并提示安装浏览器、设置 `LJ_CHROME_PATH` 或改用 DOCX/EPUB。
- **热榜风向的解析在进程内执行**（不隔离 worker 线程）：规则仅管理员可写、正则过启发式校验、抓榜 SSE 有 maxDuration 兜底，与规则引擎同一信任级别。

## 热榜风向（规则驱动榜单引擎）

- **规则即数据**：15 家平台 / 93 个榜的抓取规则是纯 JSON DSL（不含可执行代码），内置种子首次启动幂等种入 `rank_rules` 表，运营后台 `/admin/rank-rules` 可增删改、试抓、启停、一键重置。
- **抓取全在本机/本服**：引擎只读公开榜单页与公开接口，不登录、不绕验证（站点出验证页即停）；统一过内网地址校验（SSRF）、8MB/15s 上限、限速抖动与失败退避。
- **名次 6 小时一轮**：同一榜 6 小时内重复取直接回本机快照；跨轮对比给出「↑N / 新上榜 / 掉出榜」，书的走势可画折线。
- **与 AI 解读打通**：热榜页可一键把榜单导入榜单库并生成解读；解读统计含 37 组网文元素词表命中（系统/重生/穿越/赘婿…）。

## 更多文档

- `docs/update-plan-v2.md`：功能优化记录与 v3 安全/工程化计划
- `docs/longform.md`：长篇分层记忆设计
- `docs/storyline.md`：故事线台账、诊断规则与骨架生成
- `docs/insights.md`：榜单导入、自动抓榜、解读口径与合规边界
- `docs/rankscan.md`：热榜风向引擎——规则 DSL、安全抓取、快照轮次与后台管理
- `docs/skills.md`、`docs/skill-market.md`、`docs/covers.md`、`docs/mobile-access.html`
