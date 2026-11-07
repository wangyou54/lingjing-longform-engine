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
