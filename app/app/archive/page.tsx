import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { pruneChapterTrash, CHAPTER_TRASH_MAX_PER_WORK, CHAPTER_TRASH_TTL_DAYS } from '@/lib/chapter-trash';
import ArchiveList, { type ArchiveItem } from '@/components/workspace/ArchiveList';
import ChapterTrashList, { type ChapterTrashItem } from '@/components/workspace/ChapterTrashList';
import { PillNav } from '@/components/ui/PillNav';
import { DeckHeader } from '@/components/space/DeckHeader';


export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const sp = await searchParams;
  const tab = sp.tab === 'chapters' ? 'chapters' : 'works';
  const db = getDb();
  // 打开回收站时顺手清理：每作品最多保留 20 条、未恢复快照 30 天后过期
  pruneChapterTrash();

  const items = db
    .prepare(
      `SELECT w.id, w.title, w.genre, w.cover_style, w.cover_url, w.synopsis, w.updated_at,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id) AS chapter_count,
              (SELECT COALESCE(SUM(word_count), 0) FROM chapters c WHERE c.work_id = w.id) AS word_count
       FROM works w WHERE w.user_id = ? AND w.status = 'archived'
       ORDER BY w.updated_at DESC LIMIT 100`
    )
    .all(user.id) as ArchiveItem[];

  // 章节快照按作品归属过滤；管理员可看到所有作品的快照
  const scope = user.role === 'admin' ? '' : 'AND w.user_id = ?';
  const scopeArgs = user.role === 'admin' ? [] : [user.id];
  const chapterItems = db
    .prepare(
      `SELECT t.id, t.work_id, w.title AS work_title, t.chapter_idx, t.title, t.created_at,
              SUBSTR(COALESCE(json_extract(t.payload, '$.chapter.content'), ''), 1, 900) AS excerpt,
              LENGTH(COALESCE(json_extract(t.payload, '$.chapter.content'), '')) AS body_len,
              json_array_length(COALESCE(json_extract(t.payload, '$.versions'), '[]')) AS versions,
              json_array_length(COALESCE(json_extract(t.payload, '$.summaries'), '[]')) AS summaries
       FROM chapter_trash t JOIN works w ON w.id = t.work_id
       WHERE t.restored_at IS NULL ${scope}
       ORDER BY t.id DESC LIMIT 60`
    )
    .all(...scopeArgs) as ChapterTrashItem[];

  return (
    <div>
      <DeckHeader
        eyebrow="Archive"
        title="回收站"
        desc={
          tab === 'chapters'
            ? `删除章节时先快照正文、版本、摘要与指派。这里可以预览并恢复；每部作品最多保留 ${CHAPTER_TRASH_MAX_PER_WORK} 条，未恢复快照 ${CHAPTER_TRASH_TTL_DAYS} 天后自动清理，彻底删除则立即销毁。`
            : '移入回收站的作品保留全部章节、记忆库与版本快照。恢复后回到连载中；彻底删除不可逆。'
        }
        actions={
          <Link href="/app" className="btn-secondary">
            <ArrowLeft size={13} /> 回到工作台
          </Link>
        }
      />
      <div className="mb-4">
        <PillNav
          ariaLabel="回收站分类"
          value={tab}
          items={[
            { key: 'works', label: '作品回收站', href: '/app/archive', badge: items.length },
            { key: 'chapters', label: '章节回收站', href: '/app/archive?tab=chapters', badge: chapterItems.length },
          ]}
        />
      </div>
      {tab === 'chapters' ? <ChapterTrashList items={chapterItems} /> : <ArchiveList items={items} />}
    </div>
  );
}
