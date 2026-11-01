import { redirect } from 'next/navigation';
import { canAccessWork, getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { listMySubmissions, listSkills } from '@/lib/skills';
import SkillsMarket from '@/components/skills/SkillsMarket';

export const dynamic = 'force-dynamic';

export default async function SkillsPage({
  searchParams,
}: {
  searchParams: Promise<{ work?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const sp = await searchParams;

  // 带 work 参数进来时，卡片上直接给挂载开关；没有就只做浏览
  const workId = Number(sp.work) || 0;
  const validWorkId = workId && canAccessWork(workId, user) ? workId : 0;
  const mounted = validWorkId
    ? (
        getDb().prepare(`SELECT skill_key FROM work_skills WHERE work_id = ?`).all(validWorkId) as {
          skill_key: string;
        }[]
      ).map((r) => r.skill_key)
    : [];

  const skills = listSkills();
  // 待审与被拒的提交对作者可见，避免上传后就石沉大海
  const submissions = listMySubmissions(user.id);

  return (
    <SkillsMarket
      skills={skills}
      submissions={submissions}
      workId={validWorkId}
      mounted={mounted}
      canUpload={true}
      viewerName={user.name}
    />
  );
}
