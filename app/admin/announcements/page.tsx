import { getDb } from '@/lib/db';
import type { Announcement } from '@/lib/types';
import AnnouncementManager from '@/components/admin/AnnouncementManager';
import { Badge, PageHeader } from '@/components/ui/primitives';

export default async function AdminAnnouncementsPage() {
  const db = getDb();
  const items = db.prepare(`SELECT * FROM announcements ORDER BY id DESC LIMIT 100`).all() as Announcement[];
  const active = items.filter((item) => item.active).length;

  return (
    <div>
      <PageHeader
        eyebrow="Announcements"
        title="公告与通知"
        desc="面向作者的运营公告。上线后会显示在工作台顶部，作者可自行收起；发布与下线都会留审计记录。"
        actions={<Badge tone={active ? 'green' : 'default'}>{active} 条在线</Badge>}
      />
      <AnnouncementManager items={items} />
    </div>
  );
}
