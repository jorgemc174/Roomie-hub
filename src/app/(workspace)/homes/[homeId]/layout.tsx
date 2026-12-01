import { SwipeNavigation } from '@/components/swipe-navigation';
import Link from 'next/link';
import { Settings, House } from 'lucide-react';
import { getHome, getProfile, signedImage } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { Brand } from '@/components/brand';
import { Navigation } from '@/components/navigation';
import { Topbar } from '@/components/topbar';
import { HomeSync } from '@/features/realtime/home-sync';
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ homeId: string }>;
}) {
  const { homeId } = await params;
  const [home, { t }, profile] = await Promise.all([getHome(homeId), i18n(), getProfile()]);
  const [image] = await Promise.all([
    signedImage('home-images', home.image_path),
    signedImage('avatars', profile.avatar_path),
  ]);
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand href={`/homes/${homeId}`} />
        <div className="home-label">
          {image ? (
            <img className="mini-cover" src={image} alt="" width={40} height={40} />
          ) : (
            <span className="mini-cover">
              <House size={21} />
            </span>
          )}
          <strong>{home.name}</strong>
        </div>
        <Navigation homeId={homeId} t={t} />
        <div className="sidebar-bottom">
          <Link href={`/homes/${homeId}/settings`}>
            <Settings size={18} />
            {t.homeSettings}
          </Link>
        </div>
      </aside>
      <div className="workspace">
        <Topbar t={t} homeId={homeId} homeName={home.name} />
        <main id="main" className="page">
          {children}
        </main>
      </div>
      <SwipeNavigation label={t.loading} />
      <HomeSync homeId={homeId} />
    </div>
  );
}
