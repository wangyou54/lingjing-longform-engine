import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { listPendingStyleProfiles, listPublishedStyleProfilesAdmin } from '@/lib/styles';
import StyleReviewPanel from '@/components/admin/StyleReviewPanel';

export const dynamic = 'force-dynamic';

export default async function AdminStylesPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.role !== 'admin') redirect('/app');
  return <StyleReviewPanel pending={listPendingStyleProfiles()} published={listPublishedStyleProfilesAdmin()} />;
}
