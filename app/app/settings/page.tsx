import Link from 'next/link';
import { ShieldCheck, Cpu, Keyboard, Database } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { MODEL_USABLE_SQL, MODEL_PICKER_ORDER_SQL } from '@/lib/billing';
import { timeAgo } from '@/lib/utils';
import { PLAN_INFO } from '@/lib/pricing';
import { ProfileForm, MemoryBudgetForm, ModelLockList, PasswordForm, LogoutButton } from '@/components/settings/SettingsForms';
import { BillingModeSelector } from '@/components/billing/BillingModeSelector';
import {Badge, Card, SectionHeading} from '@/components/ui/primitives';
import { DeckHeader } from '@/components/space/DeckHeader';
import type { Work } from '@/lib/types';

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();
  const works = db
    .prepare(
      `SELECT id, title, locked_model FROM works
       WHERE user_id = ? AND status <> 'archived'
       ORDER BY updated_at DESC`
    )
    .all(user.id) as Work[];
  const models = db
    .prepare(`SELECT id, label, price_in, is_default FROM models WHERE kind = 'text' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`)
    .all() as { id: number; label: string; price_in: number; is_default: number }[];
  const plan = PLAN_INFO[user.plan];

  return (
    <div>
      <DeckHeader
        eyebrow="偏好设置"
        title="设置"
        desc="账号与模型路由偏好。模型密钥只在运营后台配置，作者端不会显示。"
        actions={
          <Link href="/app/billing" className="btn-secondary">
            管理会员与积分
          </Link>
        }
      />

      <div className="grid gap-4">
        <Card>
          <SectionHeading
            title="账号"
            desc={`${plan.name} 会员 · 注册于 ${user.created_at?.slice(0, 10)}`}
            action={<LogoutButton />}
          />
          <ProfileForm name={user.name} email={user.email} />
          <div className="mt-5 flex flex-wrap gap-2 border-t border-ink-900/[0.06] pt-4">
            <Badge tone="green">{plan.name}</Badge>
            <Badge>{user.role === 'admin' ? '管理员' : '作者'}</Badge>
            <Badge>可用积分 {Math.round(Number(user.promo_points ?? 0) + Number(user.sub_quota_points ?? 0) + user.quota_points + user.points).toLocaleString('zh-CN')}</Badge>
            {user.plan_expires_at && <Badge>有效期至 {user.plan_expires_at}</Badge>}
          </div>
          <div className="mt-5 border-t border-ink-900/[0.06] pt-4">
            <BillingModeSelector current={user.billing_mode ?? 'auto'} compact />
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="登录安全"
            desc="修改密码需要验证当前密码。改密成功后，其他设备与浏览器的会话会被全部吊销，只保留当前这台。"
          />
          <PasswordForm />
        </Card>

        <Card>
          <SectionHeading
            title="自动记忆花费护栏"
            desc="确认摘要后系统会自动压缩长线记忆并扣积分。这里设单次与每日两层上限，任一触顶即停止自动扣费，剩余段落转为待确认，由你在作品的长线页手动放行。"
          />
          <MemoryBudgetForm
            enabled={user.auto_memory_enabled !== 0}
            singleLimit={Number(user.auto_memory_single_limit ?? 20)}
            dailyLimit={Number(user.auto_memory_daily_limit ?? 100)}
          />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <SectionHeading title="作品级模型" desc="为每部作品指定模型；全部 AI 功能都会优先使用它，生成前仍会显示预估消耗。" />
          <ModelLockList works={works} models={models} />
        </Card>

        <Card>
          <SectionHeading title="运行与数据" desc="本地个人版的边界与保障。" />
          <div className="space-y-3">
            {[
              { icon: Database, title: '数据存储', desc: 'SQLite · data/lingjing.db · 本地全量留存' },
              { icon: ShieldCheck, title: '隐私', desc: '正文与记忆库不出本机；模型 Key 只保存在服务端模型配置中' },
              { icon: Cpu, title: '真实模型', desc: '全部 AI 功能直接调用已配置模型；未配置 Key 会明确报错，不生成演示内容' },
              { icon: Keyboard, title: '快捷键', desc: '编辑器支持 ⌘/Ctrl + S 保存，⌘/Ctrl + Enter 生成初稿' },
            ].map((item) => (
              <div key={item.title} className="flex gap-3 rounded-xl bg-white/55 p-3 hairline">
                <item.icon size={15} className="mt-0.5 shrink-0 text-ink-400" />
                <div>
                  <p className="text-[11.5px] font-medium text-ink-700">{item.title}</p>
                  <p className="mt-0.5 text-[10.5px] leading-relaxed text-ink-400">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl bg-white/55 p-3 hairline">
            <div className="flex flex-wrap items-center gap-2">
              <a href="/api/account/export" className="btn-secondary !py-1.5 !text-[11.5px]" download>
                导出我的全部数据（JSON）
              </a>
              <span className="text-[10px] text-ink-400">含作品、章节正文、人物、世界观、时间线与摘要</span>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-ink-400">
              数据恢复不提供在线上传：覆盖线上库有误操作风险，需要管理员用数据库备份离线处理。单部作品仍可在发布页导出 TXT / Word / EPUB 等格式。
            </p>
          </div>
          <div className="mt-4 text-[9.5px] text-ink-300">最后登录会话创建于 {timeAgo(user.created_at)}</div>
        </Card>
      </div>
    </div>
  );
}
