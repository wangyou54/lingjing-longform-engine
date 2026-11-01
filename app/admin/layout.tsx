import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { AdminNav } from '@/components/admin/AdminNav';
import { RouteProgress } from '@/components/shell/RouteProgress';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.role !== 'admin') redirect('/app');
  return (
    <div className="min-h-screen">
      <div className="ambient" aria-hidden />
      <RouteProgress />
      <AdminNav name={user.name} />
      <main className="lg:pl-[254px]">
        <div className="mx-auto max-w-[1280px] px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-8">{children}</div>
      </main>
    </div>
  );
}
