import Link from 'next/link';
import { ArrowRight, Check, Cpu, Database, ReceiptText, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { MODEL_USABLE_SQL, MODEL_PICKER_ORDER_SQL } from '@/lib/billing';
import {
  PERMANENT_PACKS,
  PLAN_INFO,
  RESET_CARDS,
  SUBSCRIPTION_PLANS,
  VIP_PLANS,
  effectiveUserDiscount,
  wordsRemaining,
} from '@/lib/pricing';
import { fmt, fmtPrice, timeAgo, localDate } from '@/lib/utils';
import { BillingCheckIn, ResetCardUseButton, SkuBuyButton } from '@/components/billing/BillingActions';
import { creditPackSummary, listUserCreditPacks } from '@/lib/credit-packs';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { DeckHeader } from '@/components/space/DeckHeader';
import type { ModelConfig } from '@/lib/types';
import { CouponRedeem } from '@/components/billing/CouponRedeem';
import { listUserClaims } from '@/lib/coupons';
import { entitlementSnapshot, listEntitlementLedger } from '@/lib/entitlements';
import { allModelPriceCards } from '@/lib/pricing-center';
import { EntitlementPanel } from '@/components/billing/EntitlementPanel';
import { PriceCenterPanel, type PriceCard } from '@/components/billing/PriceCenterPanel';
import { QuotaPoolPanel, QuotaStackedBar } from '@/components/billing/QuotaPoolCard';
import { buildQuotaPool } from '@/lib/quota-pool';
import { getMonthlyPointsResetCount, getUserCardCounts } from '@/lib/subscription';
import { getUserLotterySummary } from '@/lib/lottery';
import { getPurchaseUrlsConfig, resolveSkuPurchaseUrl } from '@/lib/purchase-urls';
import { LotteryPanel } from '@/components/billing/LotteryPanel';

function daysLeft(date: string | null | undefined) {
  if (!date) return null;
  const target = new Date(`${date.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - today) / 86400000);
}

export default async function BillingPage() {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();

  const usage = db.prepare(`SELECT * FROM usage_logs WHERE user_id = ? ORDER BY id DESC LIMIT 30`).all(user.id) as any[];
  const tx = db.prepare(`SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 20`).all(user.id) as any[];
  const grouped = db
    .prepare(
      `SELECT module, COUNT(*) calls, SUM(points) points, SUM(input_tokens + output_tokens) tokens
       FROM usage_logs WHERE user_id = ? AND status = 'success' GROUP BY module ORDER BY points DESC`
    )
    .all(user.id) as any[];

  const models = db
    .prepare(
      `SELECT id, label, kind, price_in, price_out, price_unit, enabled, is_default
       FROM models WHERE kind IN ('text', 'image') AND ${MODEL_USABLE_SQL} ORDER BY kind, ${MODEL_PICKER_ORDER_SQL}`
    )
    .all() as ModelConfig[];
  const textModels = models.filter((m) => m.kind === 'text');
  const imageModels = models.filter((m) => m.kind === 'image');

  const plan = PLAN_INFO[user.plan];
  const defaultModel = textModels.find((m) => m.is_default === 1) ?? textModels[0];
  const remaining = wordsRemaining(user, defaultModel);
  const totalSpent = grouped.reduce((s, g) => s + Number(g.points || 0), 0);
  const today = localDate();
  const checkedIn = user.checkin_at?.slice(0, 10) === today;
  const planDaysLeft = user.plan !== 'free' ? daysLeft(user.plan_expires_at) : null;
  const subDaysLeft = user.sub_tier && user.sub_tier !== 'none' ? daysLeft(user.sub_expires_at) : null;

  const priceCards: PriceCard[] = allModelPriceCards().map((c) => ({
    modelId: c.model.id,
    label: c.model.label,
    kind: c.kind,
    vendor: c.model.vendor,
    inputPrice: c.inputPrice,
    outputPrice: c.outputPrice,
    priceText: c.priceText,
    minPlan: c.minPlan,
    tiers: c.tiers,
    priced: c.kind === 'text' ? c.inputPrice > 0 && c.outputPrice > 0 : c.tiers.some((t) => t.price > 0),
  }));
  const myPacks = listUserCreditPacks(user.id, 6);
  const packSummary = creditPackSummary(user.id);
  const couponClaims = listUserClaims(user.id);
  const lastDowngrade = db
    .prepare(
      `SELECT detail, created_at FROM audits
       WHERE user_id = ? AND action = '会员到期降级' AND created_at > datetime('now','localtime','-30 days')
       ORDER BY id DESC LIMIT 1`
    )
    .get(user.id) as { detail: string; created_at: string } | undefined;

  const entSnapshot = entitlementSnapshot(user);
  const quotaPool = buildQuotaPool({
    plan: user.plan,
    billingMode: user.billing_mode,
    vipTier: user.vip_tier,
    subTier: user.sub_tier,
    promoPoints: user.promo_points,
    promoExpiresAt: user.promo_expires_at,
    subQuotaPoints: user.sub_quota_points,
    subQuotaCap: user.sub_quota_cap,
    subExpiresAt: user.sub_expires_at,
    subWindowResetAt: user.sub_window_reset_at,
    subWeeklyUsed: user.sub_weekly_used,
    subWeeklyCap: user.sub_weekly_cap,
    subWeeklyResetAt: user.sub_weekly_reset_at,
    quotaPoints: user.quota_points,
    permanentPoints: user.points,
    quotaCapacity: entSnapshot.quota.granted,
    expiresAt: user.plan_expires_at,
  });

  const userCards = getUserCardCounts(user.id);
  const monthlyPointsResetUsed = getMonthlyPointsResetCount(user.id);
  const lotterySummary = getUserLotterySummary(user.id);
  const purchaseUrls = getPurchaseUrlsConfig();
  const discountRate = effectiveUserDiscount(user);

  const buyUrl = (sku: string) => resolveSkuPurchaseUrl(purchaseUrls, sku);

  return (
    <div>
      <DeckHeader
        eyebrow="Compute & Billing"
        title="双轨会员与算力中心"
        desc="上下文全面开放，只按实际消耗扣算力；VIP 高性价比便宜灵活，订阅每日刷新好用量大，永久算力包永不过期。"
        actions={
          <>
            <BillingCheckIn checkedIn={checkedIn} streak={Number(user.checkin_streak ?? 0)} />
            <Link href="#redeem" className="btn-secondary">
              输入兑换码
            </Link>
            <Link href="#usage" className="btn-primary">
              消费明细 <ArrowRight size={14} />
            </Link>
          </>
        }
      />

      {planDaysLeft !== null && planDaysLeft <= 7 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#fbf3e4]/80 px-4 py-3 text-[11px] leading-relaxed text-[#8a6417]">
          <span>
            你的 {quotaPool.planName} 还有 <span className="num font-medium">{Math.max(0, planDaysLeft)}</span> 天到期。到期后永久算力积分完整保留，未消耗周期额度不结转。
          </span>
          <a href="#plans" className="rounded-full bg-white/80 px-2.5 py-1 text-[10px]">
            前往续费
          </a>
        </div>
      )}

      {user.plan === 'free' && lastDowngrade && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl bg-white/60 px-4 py-3 text-[10.5px] leading-relaxed text-ink-500 hairline">
          <span className="rounded-full bg-[#fbf3e4] px-2 py-0.5 text-[9px] text-[#8a6417]">已到期降级</span>
          <span>{lastDowngrade.detail}。您的永久算力积分没有被扣除；随时可重新购买卡密激活。</span>
        </div>
      )}

      {/* Hero：四池总览黑卡 */}
      <section className="relative mb-6 overflow-hidden rounded-[1.6rem] bg-ink-900 p-7 text-white">
        <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-white/[0.04] blur-3xl" />
        <div className="relative grid gap-8 md:grid-cols-[1.25fr_1.05fr_0.95fr]">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">Active Tiers</p>
            <div className="mt-2 flex flex-wrap items-baseline gap-2.5">
              <span className="text-[28px] font-light tracking-tight">{quotaPool.planName}</span>
              {user.sub_tier && user.sub_tier !== 'none' && (
                <span className="rounded-full bg-[#a78bfa]/25 px-2.5 py-0.5 text-[10px] text-[#e0d4ff]">
                  订阅日刷新 {subDaysLeft !== null ? `余 ${Math.max(0, subDaysLeft)} 天` : ''}
                </span>
              )}
              {user.plan_expires_at && (
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] text-white/65">
                  有效期至 {user.plan_expires_at}
                </span>
              )}
            </div>
            <p className="mt-2 max-w-md text-[11.5px] leading-relaxed text-white/55">
              {plan.tagline}。全站长上下文已全面开放，写得越深仅按真实 Token 消耗扣点。
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[10px] text-white/70">
                当前消耗折扣：{discountRate < 1 ? `${Math.round(discountRate * 100)} 折` : '原价 (1.00×)'}
              </span>
              {Number(user.fast_image_quota ?? 0) > 0 && (
                <span className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[10px] text-white/70">
                  本月高速生图余 {user.fast_image_quota} 张
                </span>
              )}
              <span className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[10px] text-white/70">
                可写约 {fmt(remaining)} 字
              </span>
            </div>
          </div>

          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">4-Pool Available</p>
            <p className="num mt-2 text-[38px] font-light leading-none tracking-tight">
              {fmt(Math.round(quotaPool.totalRemaining))}
            </p>
            <p className="mt-1.5 text-[10.5px] text-white/45">可用算力总计（优先扣时效池）</p>
            <div className="mt-4 space-y-1 text-[10.5px]">
              <div className="flex justify-between text-white/55">
                <span>① 限时体验（7天）</span>
                <span className="num text-[#6ee7b7]">{fmt(Math.round(quotaPool.promoRemaining))}</span>
              </div>
              <div className="flex justify-between text-white/55">
                <span>② 订阅日刷新</span>
                <span className="num text-[#d8b4fe]">{fmt(Math.round(quotaPool.subQuotaRemaining))}</span>
              </div>
              <div className="flex justify-between text-white/55">
                <span>③ VIP 周期额度</span>
                <span className="num text-[#93c5fd]">{fmt(Math.round(quotaPool.quotaRemaining))}</span>
              </div>
              <div className="flex justify-between text-white/55">
                <span>④ 永久算力积分</span>
                <span className="num text-[#fde68a]">{fmt(Math.round(quotaPool.permanentRemaining))}</span>
              </div>
            </div>
            <div className="mt-3">
              <QuotaStackedBar pool={quotaPool} dark />
            </div>
          </div>

          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">Usage Summary</p>
            <p className="num mt-2 text-[36px] font-light leading-none tracking-tight">{fmt(totalSpent)}</p>
            <p className="mt-1.5 text-[10.5px] text-white/45">累计实耗点数</p>
            <div className="mt-4 space-y-1 text-[10px]">
              {grouped.slice(0, 4).map((g) => (
                <div key={g.module} className="flex justify-between text-white/55">
                  <span>{g.module}</span>
                  <span className="num text-white/80">
                    {fmt(g.calls)} 次 · {fmt(Math.round(g.points))} 点
                  </span>
                </div>
              ))}
              {grouped.length === 0 && <p className="text-white/40">尚无 AI 生成扣费记录</p>}
            </div>
          </div>
        </div>
      </section>

      {/* 四池详细进度条 + 重置卡快捷操作 */}
      <div className="mb-7">
        <QuotaPoolPanel
          pool={quotaPool}
          packCount={packSummary.active}
          packExpiringSoon={packSummary.expiringSoon}
          cards={userCards}
          actionsSlot={
            <div className="flex flex-wrap items-center gap-2">
              <ResetCardUseButton
                cardKind="quota_reset"
                count={userCards.quota_reset}
                label="额度重置卡"
              />
              <ResetCardUseButton
                cardKind="points_reset"
                count={userCards.points_reset}
                monthlyUsed={monthlyPointsResetUsed}
                monthlyLimit={RESET_CARDS.points_reset.monthlyLimit}
                label="积分重置卡"
              />
            </div>
          }
        />
      </div>

      {/* 轨道一：VIP 算力卡（高性价比 · 便宜灵活） */}
      <div id="plans" className="mb-8">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ink-400">Track 1 · VIP Cards</p>
            <h2 className="mt-0.5 text-[17px] font-semibold text-ink-900">
              轨道一：VIP 算力卡（超高性价比 · 低门槛入门）
            </h2>
            <p className="text-[10.5px] text-ink-400">
              适合多数轻中度作者，比直接买纯积分便宜且享模型消耗折扣；¥4.9 周卡尝鲜，¥9.9 轻量化入门首选。
            </p>
          </div>
          <Badge tone="green">性价比主推</Badge>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Object.values(VIP_PLANS).map((v) => {
            const active = user.vip_tier === v.key || (v.key === 'vip' && user.plan === 'vip' && (!user.vip_tier || user.vip_tier === 'free'));
            const highlight = v.key === 'vip_mini' || v.key === 'vip';
            return (
              <div
                key={v.key}
                className={`flex flex-col rounded-[1.4rem] p-5 transition ${
                  v.key === 'svip'
                    ? 'bg-ink-900 text-white'
                    : highlight
                      ? 'border border-[#c9a14a]/45 bg-white/85 shadow-sm'
                      : 'border border-ink-900/[0.08] bg-white/75'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className={`text-[15px] font-semibold ${v.key === 'svip' ? 'text-white' : 'text-ink-900'}`}>
                      {v.name}
                    </p>
                    <p className={`mt-0.5 text-[10px] ${v.key === 'svip' ? 'text-white/55' : 'text-ink-400'}`}>
                      {v.tagline}
                    </p>
                  </div>
                  {v.key === 'vip_mini' && <Badge tone="amber">¥9.9 入门</Badge>}
                  {active && <Badge tone="green">当前生效</Badge>}
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className={`num text-[30px] font-light tracking-tight ${v.key === 'svip' ? 'text-white' : 'text-ink-900'}`}>
                    ¥{v.price}
                  </span>
                  <span className={`text-[10.5px] ${v.key === 'svip' ? 'text-white/45' : 'text-ink-400'}`}>
                    / {v.days} 天
                  </span>
                </div>
                <p className={`mt-1 text-[10.5px] font-medium ${v.key === 'svip' ? 'text-[#fde68a]' : 'text-jade-700'}`}>
                  含 {fmt(v.quota)} 点周期算力 · 消耗 {Math.round(v.discount * 100)} 折
                </p>
                <div className="my-4 flex-1 space-y-2">
                  {v.perks.map((p) => (
                    <p
                      key={p}
                      className={`flex items-start gap-2 text-[10.5px] ${v.key === 'svip' ? 'text-white/75' : 'text-ink-600'}`}
                    >
                      <Check size={12} className={`mt-0.5 shrink-0 ${v.key === 'svip' ? 'text-white/50' : 'text-jade-600'}`} />
                      <span>{p}</span>
                    </p>
                  ))}
                </div>
                <SkuBuyButton
                  skuKey={v.key}
                  label="立即购买卡密"
                  price={v.price}
                  externalUrl={buyUrl(v.key)}
                  primary={v.key === 'vip_mini' || v.key === 'svip'}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* 轨道二：订阅每日刷新（贵但好用量大） */}
      <div className="mb-8">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ink-400">Track 2 · GPT & Claude Rolling Window</p>
            <h2 className="mt-0.5 text-[17px] font-semibold text-ink-900">
              轨道二：滚动窗口订阅（参考 ChatGPT 3h / Claude 5h + 周上限）
            </h2>
            <p className="text-[10.5px] text-ink-400">
              每 5 小时（Lite/Pro）或 3 小时（Max/Ultra）自动补满本窗口额度，兼顾周上限防滥用；不够用时可优先扣其他池或使用重置卡。
            </p>
          </div>
          <Badge tone="ink">高容量专业版</Badge>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Object.values(SUBSCRIPTION_PLANS).map((s) => {
            const active = user.sub_tier === s.key;
            return (
              <div
                key={s.key}
                className={`flex flex-col rounded-[1.4rem] p-5 transition ${
                  s.key === 'sub_max' || s.key === 'sub_ultra'
                    ? 'border border-[#8b5cf6]/30 bg-white/90'
                    : 'border border-ink-900/[0.08] bg-white/75'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[15px] font-semibold text-ink-900">{s.name}</p>
                    <p className="mt-0.5 text-[10px] text-ink-400">{s.tagline}</p>
                  </div>
                  {active && <Badge tone="green">订阅中</Badge>}
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="num text-[30px] font-light tracking-tight text-ink-900">¥{s.price}</span>
                  <span className="text-[10.5px] text-ink-400">/ {s.days} 天</span>
                </div>
                <p className="mt-1 text-[10.5px] font-medium text-[#6d28d9]">
                  每 {s.windowHours} 小时刷新 {fmt(s.dailyQuota)} 点 · 周上限 {fmt(s.weeklyCap)} 点
                </p>
                <div className="my-4 flex-1 space-y-2">
                  {s.perks.map((p) => (
                    <p key={p} className="flex items-start gap-2 text-[10.5px] text-ink-600">
                      <Zap size={11} className="mt-0.5 shrink-0 text-[#8b5cf6]" />
                      <span>{p}</span>
                    </p>
                  ))}
                </div>
                <SkuBuyButton
                  skuKey={s.key}
                  label="购买订阅"
                  price={s.price}
                  externalUrl={buyUrl(s.key)}
                  primary={s.key === 'sub_pro' || s.key === 'sub_max'}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* 永久算力包 & 重置卡 */}
      <div id="packs" className="mb-8 grid gap-4 lg:grid-cols-[1.35fr_0.65fr]">
        <Card>
          <SectionHeading
            title="永久一次性算力包"
            desc="充值后进入「池④ 永久算力池」，永不过期且按最后一顺位消耗（不与订阅混淆，避免被周期清零覆盖）。"
            action={<Badge tone="amber">1 元 = 100 点</Badge>}
          />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {PERMANENT_PACKS.map((p) => (
              <div key={p.key} className="flex flex-col rounded-2xl border border-ink-900/[0.08] bg-white/75 p-4">
                <p className="text-[11px] font-medium text-ink-500">{p.name}</p>
                <p className="num mt-1.5 text-[24px] font-light tracking-tight text-ink-900">
                  {fmt(p.points + p.bonus)}
                </p>
                <p className="text-[9.5px] text-jade-700">
                  {p.bonus > 0 ? `含赠送 +${p.bonus} 点` : p.unitNote}
                </p>
                <div className="mt-4 pt-2">
                  <SkuBuyButton
                    skuKey={p.key}
                    label="购买"
                    price={p.price}
                    externalUrl={buyUrl(p.key)}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="重置救急卡包"
            desc="附带防套利上限：额度卡单张最高补齐 1,000 点；积分卡单张补齐至 ≤1,400 点且月限 3 张。"
          />
          <div className="space-y-3">
            {([RESET_CARDS.quota_reset, RESET_CARDS.points_reset] as const).map((card) => {
              const owned = userCards[card.key];
              return (
                <div key={card.key} className="rounded-2xl border border-ink-900/[0.08] bg-white/80 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[12.5px] font-semibold text-ink-900">{card.name}</p>
                      <p className="text-[9.5px] text-ink-400">{card.tagline}</p>
                    </div>
                    <Badge tone={owned > 0 ? 'green' : 'default'}>持有 {owned} 张</Badge>
                  </div>
                  <p className="mt-2 text-[9.5px] leading-relaxed text-ink-500">{card.desc}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <div className="min-w-[120px] flex-1">
                      <SkuBuyButton
                        skuKey={card.key}
                        label={`购卡 ¥${card.price} (${card.bundleCount}张¥${card.bundlePrice})`}
                        externalUrl={buyUrl(card.key)}
                      />
                    </div>
                    {owned > 0 && (
                      <ResetCardUseButton
                        cardKind={card.key}
                        count={owned}
                        monthlyUsed={card.key === 'points_reset' ? monthlyPointsResetUsed : 0}
                        monthlyLimit={card.monthlyLimit}
                        label="使用"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* 7日连签 & 幸运转盘 */}
      <div className="mb-8">
        <LotteryPanel
          checkedIn={checkedIn}
          streak={Number(user.checkin_streak ?? 0)}
          tickets={lotterySummary.tickets}
          costPoints={lotterySummary.costPoints}
          prizes={lotterySummary.prizes}
          recentLogs={lotterySummary.recentLogs}
        />
      </div>

      {/* 卡密兑换 + 权益账本 */}
      <div className="mb-8 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeading
            title="订单卡密兑换与历史"
            desc="在发卡店下单后获得的卡密（VIP卡 / 订阅卡 / 算力包 / 重置卡 / 抽奖券）在此输入兑换。"
          />
          <CouponRedeem />
          {couponClaims.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-ink-900/[0.06] pt-3">
              <p className="text-[10px] font-medium text-ink-600">近期兑换记录</p>
              {couponClaims.slice(0, 6).map((c) => (
                <div key={c.id} className="flex items-center justify-between text-[10px] text-ink-500">
                  <span className="font-mono text-ink-800">{c.code}</span>
                  <span>
                    {c.kind}
                    {c.sku_key ? ` (${c.sku_key})` : ''} · {timeAgo(c.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {myPacks.length > 0 && (
            <div className="mt-3 space-y-1 border-t border-ink-900/[0.06] pt-3">
              <p className="text-[10px] font-medium text-ink-600">有效计量包</p>
              {myPacks.map((p) => (
                <div key={p.id} className="flex items-center justify-between text-[10px] text-ink-500">
                  <span>{p.name}</span>
                  <span>
                    +{fmt(p.points)} 点 · 至 {p.expires_at}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <EntitlementPanel
          snapshot={entSnapshot}
          ledger={listEntitlementLedger(user.id, 12)}
          planLabel={quotaPool.planName}
          canRenew={user.plan !== 'free'}
        />
      </div>

      {/* 动态模型价格总览 */}
      <div className="mb-8">
        <PriceCenterPanel
          cards={priceCards}
          plan={user.plan}
        />
      </div>

      {/* 文本 & 图像价格表 */}
      <div className="mb-8 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <Card>
          <SectionHeading
            title="已上架文本模型价格（动态同步）"
            desc="全部由后台接入同步；输入与输出分别按实际 Token 结算，支持长上下文阶梯与缓存写读分离。"
            action={<Badge tone="ink">{textModels.length} 个</Badge>}
          />
          <div className="max-h-[360px] overflow-y-auto overflow-hidden rounded-xl border border-ink-900/[0.07]">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-[#f6f3ec] text-[10px] uppercase tracking-wide text-ink-400">
                <tr>
                  <th className="px-3 py-2 font-medium">模型</th>
                  <th className="px-2 py-2 text-right font-medium">输入价</th>
                  <th className="px-2 py-2 text-right font-medium">输出价</th>
                  <th className="px-3 py-2 text-right font-medium">单位</th>
                </tr>
              </thead>
              <tbody>
                {textModels.map((m) => (
                  <tr key={m.id} className="border-t border-ink-900/[0.05]">
                    <td className="px-3 py-2 text-ink-800">
                      {m.label}
                      {m.is_default === 1 && (
                        <span className="ml-1.5 rounded bg-jade-50 px-1 py-0.5 text-[8.5px] text-jade-700">默认</span>
                      )}
                    </td>
                    <td className="num px-2 py-2 text-right text-ink-600">¥{fmtPrice(m.price_in)}</td>
                    <td className="num px-2 py-2 text-right text-ink-600">¥{fmtPrice(m.price_out)}</td>
                    <td className="px-3 py-2 text-right text-[9px] text-ink-400">元 / 1M tokens</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[10px] leading-relaxed text-ink-400">
            <ShieldCheck size={12} className="shrink-0 text-jade-600" />
            计算：输入/1M × 输入单价 + 输出/1M × 输出单价，按 1 元 = 100 点折算并叠加 VIP 折扣；缓存命中按输入单价 30%（或模型独立缓存读价）结算。
          </p>
        </Card>

        <Card>
          <SectionHeading
            title="图片模型价格"
            desc="按张计价为主；渠道按 token 报价的模型会读取实际 usage。"
            action={<Badge tone="ink">{imageModels.length} 个</Badge>}
          />
          {imageModels.length === 0 ? (
            <p className="py-6 text-center text-[11px] text-ink-400">暂未上架图片模型。</p>
          ) : (
            <div className="space-y-2">
              {imageModels.map((m) => (
                <div key={m.id} className="rounded-xl bg-white/55 px-3.5 py-3 hairline">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11.5px] font-medium text-ink-800">
                        {m.label}
                        {m.is_default === 1 && (
                          <span className="ml-1.5 rounded bg-jade-50 px-1 py-0.5 text-[8.5px] text-jade-700">默认</span>
                        )}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {m.price_unit === 'per_image' ? (
                        <>
                          <p className="num text-[13px] font-medium text-ink-800">¥{fmtPrice(m.price_in)}</p>
                          <p className="text-[8.5px] text-ink-400">元 / 张</p>
                        </>
                      ) : (
                        <>
                          <p className="num text-[10.5px] text-ink-600">
                            入 ¥{fmtPrice(m.price_in)} / 出 ¥{fmtPrice(m.price_out)}
                          </p>
                          <p className="text-[8.5px] text-ink-400">元 / 1M tokens</p>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 flex items-start gap-1.5 rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[10px] leading-relaxed text-ink-500">
            <Database size={11} className="mt-0.5 shrink-0" />
            失败、超时或格式校验不通过时，按实际扣减的 4 个额度池原路退回，绝不损耗用户积分。
          </div>
        </Card>
      </div>

      {/* 消费明细 & 流水 */}
      <div id="usage" className="grid gap-4 lg:grid-cols-[1.35fr_0.65fr]">
        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">消费明细</h2>
              <p className="mt-0.5 text-[10.5px] text-ink-400">最近 30 次调用 · 累计 {fmt(totalSpent)} 积分</p>
            </div>
            <Cpu size={15} className="text-ink-300" />
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {usage.length === 0 ? (
              <p className="px-5 py-10 text-center text-[12px] text-ink-400">还没有调用记录。</p>
            ) : (
              <div className="divide-y divide-ink-900/[0.05]">
                {usage.map((u) => (
                  <div key={u.id} className="flex items-center gap-3 px-5 py-3 text-[11px]">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-ink-800">{u.task_key}</span>
                        {u.cache_hit === 1 && (
                          <span className="rounded bg-jade-50 px-1.5 py-0.5 text-[8.5px] text-jade-700">缓存</span>
                        )}
                        {u.status === 'failed' && (
                          <span className="rounded bg-seal-50 px-1.5 py-0.5 text-[8.5px] text-seal-600">失败未扣费</span>
                        )}
                        <span className="text-ink-300">·</span>
                        <span className="text-ink-400">{u.model_label}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[9.5px] text-ink-400">
                        <span>{u.module}</span>
                        <span className="num">
                          in {fmt(u.input_tokens)} / out {fmt(u.output_tokens)} tokens
                        </span>
                        {Number(u.image_count) > 0 && <span className="num">{u.image_count} 张</span>}
                        {Number(u.price_in) > 0 && (
                          <span className="num">
                            当时单价 ¥{fmt(Number(u.price_in), 3)}
                            {u.price_unit === 'per_image'
                              ? ' / 张'
                              : ` / ¥${fmt(Number(u.price_out), 3)} · 1M tokens`}
                          </span>
                        )}
                        <span>{timeAgo(u.created_at)}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="num text-[12px] font-medium text-ink-800">
                        {u.status === 'success' ? fmt(Number(u.points), 1) : 0}
                      </p>
                      <p className="text-[8.5px] text-ink-400">积分</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <h2 className="text-[15px] font-semibold text-ink-900">账户流水</h2>
            <ReceiptText size={15} className="text-ink-300" />
          </div>
          <div className="max-h-[420px] divide-y divide-ink-900/[0.05] overflow-y-auto">
            {tx.map((t) => (
              <div key={t.id} className="px-5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] text-ink-700">{t.note}</p>
                  <span
                    className={`num text-[11.5px] font-medium ${Number(t.amount) > 0 ? 'text-jade-600' : 'text-seal-500'}`}
                  >
                    {Number(t.amount) > 0 ? '+' : ''}
                    {fmt(Number(t.amount), 1)}
                  </span>
                </div>
                <div className="mt-0.5 flex justify-between text-[9px] text-ink-400">
                  <span>{kindLabel(t.kind)}</span>
                  <span>
                    {timeAgo(t.created_at)} · 余额 {fmt(Number(t.balance))}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <p className="mt-6 flex items-center gap-1.5 text-[10px] leading-relaxed text-ink-400">
        <Sparkles size={11} />
        购买说明：点击「立即购买」将跳转至管理员配置的外链商品页下单，获取卡密后回本页输入兑换即刻开通；生成失败或审核拦截自动按四池原路退回。
      </p>
    </div>
  );
}

function kindLabel(kind: string) {
  const map: Record<string, string> = {
    grant: '赠送 / 兑换 / 调账',
    consume: '生成消耗',
    refund: '失败退还',
    purchase: '充值',
    checkin: '每日签到',
    subscribe: '会员/订阅发放',
  };
  return map[kind] || kind;
}
