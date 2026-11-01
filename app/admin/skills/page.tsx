import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { listPendingSkills } from '@/lib/skills';
import SkillReviewPanel from '@/components/admin/SkillReviewPanel';

export const dynamic = 'force-dynamic';

export default async function AdminSkillsPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.role !== 'admin') redirect('/app');
  return <SkillReviewPanel pending={listPendingSkills()} />;
}
