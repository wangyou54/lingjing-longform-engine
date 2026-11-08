# 封面清晰度档位与分档计价 · 实施计划

## Context

封面出图现在只有一个尺寸 `size` 参数，价格固定按模型 `price_in` 元/张。需求是：不同图像模型支持 1K / 1.5K / 2K / 4K 中的部分档位，不同档位价格不同；档位能力与价格必须由数据配置，不能被前端绕过，也不能按最低档或 0 兜底。用户要求直接实现，不做额外设计确认；真实库当前没有图像模型，验证用临时模型/临时数据，测完清理，不提交 Git。

## 核心规则（写进汇报）

1. **档位定义**：档位 = 长边像素，固定目录 `1K=1024`、`1.5K=1536`、`2K=2048`、`4K=4096`。画幅比例沿用现有 3 种（2:3 / 1:1 / 3:2）；短边按比例计算并对齐到 8 的倍数（上游常见约束），保证比例不破坏且不会出现算不出宽高。
2. **存储**：复用 `models.image_tiers` 文本字段，保存 `{"mode":"size"|"quality","tiers":[{"key":"1k","price":1.2}, ...]}`。兼容旧的 `[]` / 数组写法（视为 `mode=size`）。
3. **计费**：每张价格 = 所选档位 `price`（元），`1 元 = 100 积分`，叠加会员折扣；预扣按档位单价，失败/中断全额退款。未配置档位或档位价 ≤0 报 `PRICE_MISSING`；请求未支持的档位报 `IMAGE_TIER_UNSUPPORTED`，均在调用上游前拒绝、不扣费。
4. **上游参数**：`mode=size` 发 `size: "宽x高"`（由比例 + 长边计算，客户端不能直接指定像素）；`mode=quality` 发 `quality: "1k"/"2k"...`，不发 `size`。上游拒绝/尺寸不符时按现有链路报可读错误并全额退款。
5. **兼容**：管理端保存图像模型档位时，自动把 `price_in` 同步为最低档价格，使现有 `MODEL_PRICED_SQL` / 列表展示继续可用；实际计费只认档位价，不读 `price_in`。

## 改动文件

- 新增 `lib/image-tiers.ts`（纯函数，客户端/服务端共用）：
  - 档位目录、`parseImageTierConfig`、`serializeImageTierConfig`、`validateImageTierConfig`（至少一档、价格 >0、档位去重/合法）、`tierDimensions(ratio, longEdge)`、`findTier`、`formatTierSize`。
- `lib/pricing.ts`：新增 `imageTierCostPoints(model, tierPrice, plan, count)`，复用 `yuanToPoints` 与 `planDiscount`。
- `lib/billing.ts`：`modelEnableIssue` 增加 `image_tiers` 校验（图像模型必须至少一个已定价档位）；`isModelPriced` 兼容档位配置。
- `lib/ai/gateway.ts`：`generateImage` 增加 `tier` 参数；解析模型档位配置 → 校验 → 按档位价预扣 → 按 `mode` 组装上游 body → 成功按档位价结算，失败/中断沿用全额退款。
- `lib/ai/cover.ts`、`lib/actions/cover.ts`：透传 `tier`。
- `app/api/generate/cover/route.ts`：接收 `tier`，服务端校验档位存在且被模型支持（像素不信任前端），缺档位返回 400。
- `lib/workspace.ts`：图像模型查询补 `image_tiers` 字段，供前端展示。
- `components/workspace/CoverManager.tsx`：出图区新增「清晰度」选择，只列当前图像模型支持的档位；每项显示 `1K · ¥x/张 · 683×1024`；切换模型/比例时自动纠正档位；价格与尺寸即时更新；无档位或档位未定价时禁用出图并给出可读提示；无图像模型保持现有引导态。字号继续遵守 ≥11px。
- `components/admin/ModelManager.tsx`：图像模型编辑弹窗新增档位编辑器（1K/1.5K/2K/4K 勾选 + 每档价格 + 上游参数模式 size/quality）；保存前前端校验；列表价格列展示各档价格。
- `lib/actions/admin.ts`：`adminUpdateModel` / `adminCreateModel` 接收并校验 `image_tiers`（至少一档、价格 >0、去重），保存时同步 `price_in`；新增模型 INSERT 补 `image_tiers` 列。
- `lib/cover-constants.ts` / `lib/cover-art.ts`：参考图偏「电影感/国风暗黑插画、主体居中、强氛围光影、少量血红点缀」，仅微调现有画风 hint 与负向提示（增加“扁平卡通、低清、杂乱拼贴”），不照抄具体画面。
- 测试：新增 `tests/image-tiers.test.ts`；扩展 `tests/cover-ai.test.ts`（档位校验、不支持档位拒绝且不扣费、按档计费、失败退款、`size` / `quality` 上游参数断言、未定价报错）。

## 验证

1. `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`。
2. 临时库/临时模型 + 本地 mock 图像上游，用临时账号与临时作品在 1440×900、375×812 走查封面弹窗：
   - 只显示支持档位；切换档位价格与像素尺寸即时变化；无横向溢出；移动端不被底部导航遮挡；无图像模型时仍为原引导态。
   - 管理端临时图像模型可编辑档位/价格，非法配置被拦截。
3. 清理临时账号、作品、模型、mock 服务与临时库；真实作品与真实库数据不动。
4. 不提交 Git。
