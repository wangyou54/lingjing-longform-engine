/**
 * 权益中心的类型、标签与目录。
 *
 * 不引用数据库，客户端组件可以直接 import；
 * 判定逻辑（状态机、校验、账本）在 lib/entitlements.ts（服务端）。
 */

export type EntitlementKey =
  | 'text_quota'
  | 'image_count'
  | 'max_chapter_cost'
  | 'batch_concurrency'
  | 'memory_chapters'
  | 'queue_priority'
  | 'review_scope'
  | 'advanced_models'
  | 'export_formats';

export interface EntitlementDef {
  key: EntitlementKey;
  label: string;
  unit: string;
  /** 数值语义：额度 / 上限 / 等级 / 开关 */
  kind: 'quota' | 'limit' | 'level' | 'flag';
  desc: string;
}

export const ENTITLEMENTS: EntitlementDef[] = [
  { key: 'text_quota', label: '每月文字额度', unit: '点', kind: 'quota', desc: '每月发放的会员额度积分，优先于充值积分消耗' },
  { key: 'image_count', label: '每月图片张数', unit: '张', kind: 'quota', desc: 'AI 封面与插画按次计费，会员每月含固定张数' },
  { key: 'max_chapter_cost', label: '单章消耗上限', unit: '点', kind: 'limit', desc: '单章生成/批量任务的成本护栏，防止一次误操作吃掉大量额度' },
  { key: 'batch_concurrency', label: '批量并发', unit: '路', kind: 'limit', desc: '同时推进的批量任务数' },
  { key: 'memory_chapters', label: '记忆回放章数', unit: '章', kind: 'limit', desc: '写作时自动带入的最近章节摘要数' },
  { key: 'queue_priority', label: '队列等级', unit: '级', kind: 'level', desc: '高峰期的任务排队优先级' },
  { key: 'review_scope', label: '审稿范围', unit: '级', kind: 'level', desc: '0 章节级 / 1 卷级 / 2 全书级' },
  { key: 'advanced_models', label: '高级模型权限', unit: '', kind: 'flag', desc: '是否可使用标记为 VIP/SVIP 门槛的模型' },
  { key: 'export_formats', label: '导出格式数', unit: '种', kind: 'limit', desc: '可用的出版导出格式数量' },
];

export type MembershipStatus = 'free' | 'active' | 'grace' | 'expired' | 'paused';

export const MEMBERSHIP_STATUS_LABEL: Record<MembershipStatus, string> = {
  free: '免费用户',
  active: '生效中',
  grace: '宽限期',
  expired: '已到期',
  paused: '已暂停续费',
};

export interface MembershipSnapshot {
  status: MembershipStatus;
  /** 用户购买了哪个等级 */
  plan: 'free' | 'vip' | 'svip';
  /** 实际生效的等级（到期后自动按免费算） */
  effectivePlan: 'free' | 'vip' | 'svip';
  expiresAt: string | null;
  daysLeft: number;
  graceUntil: string | null;
  autoRenew: boolean;
  /** 宽限期会限制新增高成本任务 */
  restricted: boolean;
}

export interface EntitlementLedgerRow {
  id: number;
  user_id: number;
  key: string;
  operation: 'grant' | 'consume' | 'refund' | 'adjust';
  delta: number;
  balance: number;
  task_id: string;
  reason: string;
  created_at: string;
}

export interface EntitlementSnapshot {
  membership: MembershipSnapshot;
  items: {
    key: EntitlementKey;
    label: string;
    unit: string;
    kind: EntitlementDef['kind'];
    desc: string;
    value: number;
    /** 该等级基线，用于「升级能多拿多少」 */
    planValue: number;
    /** 同等级下的展示值；quota 类带剩余信息 */
    levelLabel: string;
  }[];
  quota: { granted: number; remaining: number; points: number };
}
