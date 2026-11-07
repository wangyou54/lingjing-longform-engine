import { redirect } from 'next/navigation';
import { canAccessWork, getCurrentUser } from '@/lib/auth';
import {
  listEditableWorks,
  listFavoriteStyleProfiles,
  listMyStyleProfiles,
  listPublicStyleProfiles,
} from '@/lib/styles';
import StyleMarket from '@/components/styles/StyleMarket';

export const dynamic = 'force-dynamic';

export default async function StylesPage({
  searchParams,
}: {
  searchParams: Promise<{ work?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const sp = await searchParams;

  // 带 work 参数进来时默认应用到该作品；没有则让用户在卡片里选
  const workId = Number(sp.work) || 0;
  const validWorkId = workId && canAccessWork(workId, user) ? workId : 0;

  return (
    <StyleMarket
      market={listPublicStyleProfiles(user.id)}
      mine={listMyStyleProfiles(user.id)}
      favorites={listFavoriteStyleProfiles(user.id)}
      works={listEditableWorks(user)}
      workId={validWorkId}
    />
  );
}
