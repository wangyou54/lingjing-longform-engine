import { getCurrentUser } from '@/lib/auth';
import { listNotifications, unreadNotificationCount } from '@/lib/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 站内提醒轮询：作品总览每 60 秒拉一次，不必整页刷新才能看到新提醒 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });
  return Response.json(
    {
      notifications: listNotifications(user.id, 12),
      unread: unreadNotificationCount(user.id),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
