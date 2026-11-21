import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Smartphone } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import ReviewList, { type ReviewItem } from '@/components/review/ReviewList';
import { DeckHeader } from '@/components/space/DeckHeader';

export default async function ReviewPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const db = getDb();
  const items = db
    .prepare(
      `SELECT c.id, c.idx, c.title, c.status, c.word_count, c.updated_at, w.title AS work_title, w.id AS work_id,
              substr(COALESCE(NULLIF(c.draft, ''), c.final), 1, 160) AS preview
       FROM chapters c JOIN works w ON w.id = c.work_id
       WHERE w.user_id = ? AND w.status <> 'archived' AND c.status <> 'final' AND (c.draft <> '' OR c.final <> '')
       ORDER BY c.updated_at DESC LIMIT 40`
    )
    .all(user.id) as ReviewItem[];

  return (
    <div>
      <DeckHeader
        eyebrow="Mobile review"
        title="随身审阅"
        desc="不写长文时也能处理初稿：看一段预览，通过即定稿，打回则保留版本快照并回到待写。"
        actions={
          <Link href="/app" className="btn-secondary">
            回到工作台 <ArrowRight size={13} />
          </Link>
        }
      />

      <div className="mb-4 flex items-start gap-2 rounded-xl bg-ink-900/[0.03] px-3.5 py-2.5 text-[10px] leading-relaxed text-ink-500">
        <Smartphone size={12} className="mt-0.5 shrink-0 text-ink-400" />
        当前共有 {items.length} 章待审。定稿后请回编辑器确认摘要，摘要确认前记忆库不会承接下一章。
      </div>

      <ReviewList items={items} />
    </div>
  );
}
