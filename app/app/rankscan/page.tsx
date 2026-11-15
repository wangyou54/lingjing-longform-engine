import { redirect } from 'next/navigation';

import RankScanWorkspace, { type RecentItem } from '@/components/rankscan/RankScanWorkspace';
import { getCurrentUser } from '@/lib/auth';
import { listSourceViews, recentLists } from '@/lib/rankscan/store';

export const dynamic = 'force-dynamic';

export default async function RankScanPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const sources = listSourceViews();
  const recent: RecentItem[] = recentLists(user.id, 12).map((s) => ({
    listKey: s.listKey,
    platform: s.platform,
    listName: s.listName,
    paramLabels: s.paramLabels,
    createdAt: s.createdAt,
    count: s.books.length,
  }));

  return <RankScanWorkspace sources={sources} recent={recent} />;
}
