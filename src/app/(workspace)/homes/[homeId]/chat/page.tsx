import { PageHeader } from '@/components/ui/page-header';
import { getHome, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { chatMessages } from '@/features/chat/messages';
import { Chat } from '@/features/chat/chat';
import type { ChatPage } from '@/features/chat/models';
export default async function ChatPageRoute({ params }: { params: Promise<{ homeId: string }> }) {
  const { homeId } = await params;
  const [{ db, user }, { locale }] = await Promise.all([requireUser(), i18n()]);
  const t = chatMessages(locale);
  const [home, { data, error }] = await Promise.all([
    getHome(homeId),
    db.rpc('chat_page', { target: homeId }),
  ]);
  return (
    <section className="stack">
      <PageHeader title={t.title} description={t.body} />
      {error ? (
        <p role="alert" className="notice error">
          {['PGRST202', '42P01'].includes(error.code) ? t.migration : t.error}
        </p>
      ) : (
        <Chat
          key={homeId}
          homeId={homeId}
          userId={user.id}
          timezone={home.timezone}
          initial={data as unknown as ChatPage}
        />
      )}
    </section>
  );
}
