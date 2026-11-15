import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { getStyleProfileForUser, listEditableWorks, type StyleProfileView } from '@/lib/styles';
import { listBookSources } from '@/lib/book-sources';
import DistillStudio from '@/components/styles/DistillStudio';

export const dynamic = 'force-dynamic';

export default async function NewStylePage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const sp = await searchParams;
  const editId = Number(sp.edit) || 0;
  let initial: StyleProfileView | null = null;
  if (editId) {
    try {
      const profile = getStyleProfileForUser(editId, user);
      // 编辑只对本人（或管理员）开放，公开画像不能被围观者编辑
      if (profile.ownerId !== user.id && user.role !== 'admin') redirect('/app/styles');
      initial = profile;
    } catch {
      redirect('/app/styles');
    }
  }

  const works = listEditableWorks(user);
  const chapters = works.length
    ? (getDb()
        .prepare(
          `SELECT id, work_id, idx, title, word_count FROM chapters
           WHERE work_id IN (${works.map(() => '?').join(',')}) AND word_count > 0
           ORDER BY work_id, idx`
        )
        .all(...works.map((w) => w.id)) as {
        id: number;
        work_id: number;
        idx: number;
        title: string;
        word_count: number;
      }[])
    : [];

  const worksWithChapters = works.map((w) => ({
    ...w,
    chapters: chapters
      .filter((c) => c.work_id === w.id)
      .map((c) => ({ id: c.id, idx: c.idx, title: c.title, words: c.word_count })),
  }));

  const sources = listBookSources(user.id).map((s) => ({ id: s.id, name: s.name, engine: s.engine }));

  return <DistillStudio works={worksWithChapters} initial={initial} sources={sources} />;
}
