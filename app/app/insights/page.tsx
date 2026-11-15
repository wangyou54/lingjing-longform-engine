import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { listMarketBooks, listMarketLists, listReports } from '@/lib/insights';
import InsightsWorkspace from '@/components/insights/InsightsWorkspace';

export const dynamic = 'force-dynamic';

export default async function InsightsPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  return (
    <InsightsWorkspace
      books={listMarketBooks(user.id)}
      lists={listMarketLists(user.id)}
      reports={listReports(user.id)}
    />
  );
}
