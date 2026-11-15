# 热榜风向 · 引擎设计

规则驱动的公开榜单抓取引擎，替代旧的硬编码四源爬虫（`lib/rank-crawler.ts` 已移除）。
设计照 WriterX Hermes「热榜风向」的公开行为逆向整理，按本项目体量收敛。

## 模块

```
lib/rankscan/
  types.ts       规则 DSL 与数据类型
  safe-fetch.ts  安全抓取（SSRF 防护 / 限尺寸限时 / 重试 / 转码 / 图片魔数）
  engine.ts      DSL 求值（HTML: cheerio，JSON: 点路径）+ 规则校验 + 钳制
  crawl.ts       取榜流水线（翻页去重 / 限速抖动 / 失败冷却 / 详情补全熔断）
  compare.ts     快照对比（6 小时轮次；↑N / 新上榜 / 掉出榜）
  store.ts       rank_rules / rank_snapshots 两表 + 种子 + 快照查询
  rules-seed.ts  内置 15 家平台 / 93 榜规则种子（幂等种入，后台可改）
app/api/insights/rankscan/route.ts   SSE 抓榜（progress/listed/done/error）
app/api/rankscan/cover/route.ts      封面代理（k=榜单键 & r=名次，服务端反查地址）
app/admin/rank-rules/                运营后台规则管理（增删改 / 试抓 / 启停 / 重置）
app/app/rankscan/                    用户侧「热榜风向」工作台（看榜 / 走势 / 导入解读）
```

## 规则 DSL

平台级：`source_key / name / site / base_url / ua(desktop|mobile) / charset(utf-8|gb18030) / item / detail / logo / lists / version / enabled`。

榜单级：`id / name / url(模板，{{参数}}) / heatLabel / note / pages(≤5) / params[{key,label,options}] / format(html|json) / pageSize / item(覆盖平台级)`。

条目字段（白名单）：`name link author category sub tags words status intro heat cover`。

- **HTML**：`选择器`（文本）、`选择器##正则`（第一捕获组）、`选择器@属性`（如 `img@data-src`）；
- **JSON**：点路径（`data.book_list`、`labels.0`、通配 `labels.*`）、模板拼接（`…/page/{{bookId}}`）、`字段##正则`、`statusMap` 枚举映射；
- 每项钳制：书名 80 / 作者 40 / 简介 300 / 标签 80 / 单页 ≤500 条 / 全榜 ≤100 本。

## 安全与合规

- 只抓公开榜单页/公开接口，不登录、不碰正文；站点出验证页（Cloudflare/阿里云 WAF/跳转圈）报 `SITE_CHALLENGE`，不绕过。
- SSRF：仅 http/https；DNS 解析后的 IP 过内网/保留段黑名单（127/10/172.16-31/192.168/169.254/::1/fc00::/7/fe80::/10 等）；重定向逐跳校验，跳回已访问地址即停。
- 礼貌限速：页间隔 450ms + 地址哈希抖动 ≤350ms；失败退避 `min(连败×2s, 8s)`；详情并发 3、连败 5 本熔断。
- 规则是纯 JSON，无执行面；保存前过结构校验 + 域名校验（榜单地址必须在平台域或其子域内）+ 正则启发式（长度 ≤200、拒嵌套量词）。

## 快照与走势

- `rank_snapshots` 每用户每榜一行/轮；`round_at` 按 6 小时取整，同一轮重取用更完整结果替换。
- 对比基准 = 最近一份「已满 6 小时」的快照；`bookKey = link || 书名|作者`。
- 抓取后自动落快照；1 小时内重复看直接回缓存（`force` 可跳过）。

## 已知取舍

- 解析在进程内（cheerio），不做 worker 隔离：规则 admin-only + 正则启发式 + SSE `maxDuration=300` 兜底。
- JSON 榜的 `{{page}}/{{offset}}` 步进由 `pageSize` 驱动，翻页上限 5 页、累计 100 本。
- 封面走服务端代理（`fetchImage` 魔数白名单、拒 SVG、≤2MB），地址不进客户端参数，非开放代理。
