# 计费与价格口径（v2）

> 价格来源：2026-11-06 上传的渠道模型价格长截图。只保留**文本**与**图片**两类模型；视频、音频、embedding 等历史类型只保留记录，停用且不参与展示与计费。

## 1. 统一口径

- 内部货币：人民币（元）。
- 算力点换算：**1 元 = 100 点**（对应充值尝鲜包 1000 点 / ¥10）。
- 文本模型：`price_in` / `price_out` 单位为 **元 / 1M tokens**。
- 图片模型：`price_unit = per_image` 时 `price_in` 为 **元 / 张**；`price_unit = per_1m_tokens` 时沿用输入/输出 token 单价。
- 截图中出现的「官方参考价 / 充值最低价 / 订阅最低价 / 倍率 / 分组」原样保存在 `models` 表中，仅用于展示与追溯，**不参与结算**。
- 结算基准取截图的「当前价格」。截图未覆盖的模型一律停用，记录保留，待运营补价后再启用。

## 2. 结算公式

### 文本

```
元 = 输入 tokens / 1,000,000 × 输入单价 + 输出 tokens / 1,000,000 × 输出单价
算力点 = 元 × 100 × 会员折扣
```

- 输入、输出分开结算，不混用固定任务点数。
- 会员折扣：免费 1.0、VIP 0.9、SVIP 0.7，在最后一步折算。
- 结算精度 0.001 点。

### 图片

```
按张：     元 = 张数 × 每张单价
按 token： 元 = 输入 tokens / 1M × 输入单价 + 输出 tokens / 1M × 输出单价
```

- 按 token 报价的图片模型优先读取厂商返回的 `usage.input_tokens / output_tokens`。
- 厂商未返回 usage 时，使用运营后台填写的「每张估算 tokens」；未填写则拒绝生成并提示补配置，**不使用猜测数字计费**。

### 缓存命中

```
算力点 = 输入 tokens / 1M × 输入单价 × 30% × 会员折扣
```

**输出 tokens 不计费**。缓存命中在 `usage_logs.cache_hit = 1` 中可追溯。

## 3. 结算链路

1. **预扣**：按预估输入/输出 tokens 和当前单价计算，余额不足直接拦截。
2. **结算**：成功后按实际 usage 重新计算；多扣的补扣，少扣的退还差额。
3. **退款**：失败、超时、内容审核拒绝、用户中断，预扣全额退回。
4. **改价生效**：管理端保存价格后直接写 `models` 表，下一次请求立即按新价结算，不做价格缓存。

## 4. 模型与价格字段

`models` 表新增字段：

| 字段 | 含义 |
|---|---|
| `kind` | `text` / `image` / `legacy`（legacy 停用且不展示） |
| `price_in` / `price_out` | 元 / 1M tokens，或图片元 / 张 |
| `price_unit` | `per_1m_tokens` / `per_image` |
| `currency` | 默认 CNY |
| `group_name` / `vendor` | 截图中的分组与供应商 |
| `official_ref` / `recharge_price` / `subscription_price` | 截图展示字段 |
| `multiplier_in` / `multiplier_out` | 截图中的扣额 / 折扣倍率 |
| `tags` | 按量 / 按次 / 文字 / 图片 / 活跃等标签 |
| `image_tiers` | 图片分辨率档位 JSON，例如 1K / 2K |
| `image_tokens` | 按 token 报价的图片模型「每张估算 tokens」 |
| `pricing_note` | 价格备注与待确认项 |

旧字段 `input_rate` / `output_rate` 仍保留，由新价格派生（`rate = 元 / 10` 点 / 1K tokens），保证章节预估、历史查询等旧页面不失准。

`usage_logs` 新增 `image_count`，图片调用单独记录张数。

## 5. 数据迁移

- 迁移前备份：`data/lingjing.db.bak-<时间戳>`（使用 SQLite `VACUUM INTO` 生成一致性快照）。
- 旧 `kind = chat` → `text`；其他类型 → `legacy` 并停用。
- 没有新价格字段的历史模型：从旧「点 / 1K tokens」反推 `元 / 1M = rate × 10`；旧图像模型按封面固定 80 点折算为 0.8 元 / 张。
- 价格目录通过 `meta.pricing_v2_catalog` 标记只导入一次，不会在每次启动时覆盖运营后台改过的价格。
- `usage_logs`、`transactions` 历史记录不删除、不改写金额。

## 6. 支付

微信 / 支付宝商户凭据尚未提供，暂不对接真实支付。充值保留两条路径：

- 管理后台人工加款（`adminGrant`）；
- 用户端充值入口展示套餐，实际由运营线下确认后加款。

后续拿到商户凭据再补下单、回调验签与对账。

## 7. 权益中心（Entitlement）

会员等级只决定**能力边界**，实际消耗仍由模型用量决定。所有判断集中在 `lib/entitlements.ts`，业务方只问 key，不再各自读 `plan` 字段。

### 7.1 权益键

| key | 语义 | 免费 | VIP | SVIP |
|---|---|---|---|---|
| `text_quota` | 每月额度（点） | 0 | 12000 | 40000 |
| `image_count` | 每月图片张数 | 3 | 30 | 120 |
| `max_chapter_cost` | 单章消耗上限（点） | 150 | 400 | 900 |
| `batch_concurrency` | 批量并发路数 | 1 | 3 | 6 |
| `memory_chapters` | 记忆回放章数 | 3 | 12 | 30 |
| `queue_priority` | 队列等级 | 0 | 1 | 2 |
| `review_scope` | 审稿范围 | 章节级 | 卷级 | 全书级 |
| `advanced_models` | 高级模型权限 | 不可用 | 可用 | 可用 |
| `export_formats` | 导出格式数 | 2 | 4 | 5 |

### 7.2 状态机

`users.plan` 只是等级，`users.plan_status` 才是真实状态。到期判定**按日期实时推导**，不依赖定时任务：

```
today ≤ plan_expires_at            → active（不自动续费也仍是 active，只是不再延长）
plan_expires_at < today ≤ grace    → grace：保留等级与核心额度，砍掉高级模型与高并发
today > plan_expires_at 且超宽限期  → expired：effectivePlan 按 free 生效
```

宽限期 (`plan_grace_until`) 默认为到期后 7 天，可用 `enterGrace()` 设置。到期只回收等级与未使用额度，**不删除作品、正文、记忆、故事线、伏笔与封面**。

### 7.3 模型访问策略

`models.min_plan`（free / vip / svip）控制调用门槛，`modelAccess(user, model)` 统一判断。宽限期用户的 `advanced_models` 视为 0，即使等级未降级也不能用高级模型。

### 7.4 权益账本

`entitlement_ledger` 记录 `grant / consume / refund / adjust`，带 `delta`、`balance`、`task_id`、`reason`。开通会员、后台补发、退款都要写一条，用于对账与排重。

## 8. 价格版本与报价锁定

### 8.1 价格版本

`price_versions` 把当时的任务价、模型单价、会员折扣冻成一份 JSON 快照。

- `publishPriceVersion()` 只冻结当前价目表，**不改任何价格**——调价与发布分开，避免「点了发布顺便改了价」。
- `diffPriceVersions(a, b)` 输出任务价、模型单价、`min_plan` 与会员套餐的差异。
- 发布是管理员动作（`adminPublishPriceVersion`），会写审计。

### 8.2 报价快照

`billing_quotes` 保存一次报价的单价、预估用量、价格版本与积分：

1. `quoteText()` / `quoteImage()` 生成 `quoteId`，30 分钟内有效；
2. 提交任务前 `lockQuote(quoteId, taskId)` 锁定价格版本，此后后台调价不影响本单；
3. 完成后 `settleQuote(quoteId, actualPoints)` 按实际用量结算，**同一 quote 只能结算一次**（重复回调不会重复扣费）；
4. 失败或取消走 `voidQuote()`，释放冻结额、不产生账单。

文本报价给区间：输出按 ±30% 估算 `minPoints / maxPoints`，用户看到的是「最高可能花多少」。

## 9. 图片按次计费

- 价格来自 `models.image_tiers`（1K / 1.5K / 2K / 4K 档位，元 / 张），不按文本 token 计。
- 单次费用 = 单张价 × 张数 × 批量折扣 × 会员折扣；精度 0.001 点。
- 批量折扣：满 4 张 4% off、满 8 张 8% off、满 16 张 12% off，作用在合计上，账单仍能看到原始单张价。
- 一次提交 N 张先冻结 N 次；最终成功 M 张只结算 M 次，差额自动返还（`imageSettlementPoints`）。
- 局部重绘、扩图、换字、高清放大属于新的 operation，按各自价格另计。
- 生成前用 `imagePriceMatrix()` 展示「档位 × 张数」价格矩阵，不让人点开才知道多少钱。
