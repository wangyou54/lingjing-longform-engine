import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import ArchiveList, { type ArchiveItem } from '@/components/workspace/ArchiveList';
import { PageHeader } from '@/components/ui/primitives';

export default async function ArchivePage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const items = getDb()
    .prepare(
      `SELECT w.id, w.title, w.genre, w.cover_style, w.synopsis, w.updated_at,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id) AS chapter_count,
              (SELECT COALESCE(SUM(word_count), 0) FROM chapters c WHERE c.work_id = w.id) AS word_count
       FROM works w WHERE w.user_id = ? AND w.status = 'archived'
       ORDER BY w.updated_at DESC LIMIT 100`
    )
    .all(user.id) as ArchiveItem[];

  return (
    <div>
      <PageHeader
        eyebrow="Archive"
        title="作品回收站"
        desc="移入回收站的作品保留全部章节、记忆库与版本快照。恢复后回到连载中；彻底删除不可逆。"
        actions={
          <Link href="/app" className="btn-secondary">
            <ArrowLeft size={13} /> 回到工作台
          </Link>
        }
      />
      <ArchiveList items={items} />
    </div>
  );
}
