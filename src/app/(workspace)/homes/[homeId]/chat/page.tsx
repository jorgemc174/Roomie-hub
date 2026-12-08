import { PageHeader } from '@/components/ui/page-header';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { assistantMessages } from '@/features/assistant/messages';
import { getHome, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { chatMessages } from '@/features/chat/messages';
import { Chat } from '@/features/chat/chat';
import { loadFiles, loadPins } from '@/features/chat/extras';
import { chatTabs, type ChatPage, type ChatTab } from '@/features/chat/models';
export default async function ChatPageRoute({
  params,
  searchParams,
}: {
  params: Promise<{ homeId: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [{ homeId }, query] = await Promise.all([params, searchParams]);
  const [{ db, user }, { locale }] = await Promise.all([requireUser(), i18n()]);
  const t = chatMessages(locale);
  const a = assistantMessages(locale);
  const [home, { data, error }, pins, files] = await Promise.all([
    getHome(homeId),
    db.rpc('chat_page', { target: homeId }),
    loadPins(db, homeId),
    loadFiles(db, homeId),
  ]);
  const tab = chatTabs.find((x) => x === query.tab) ?? ('messages' satisfies ChatTab);
  return (
    <section className="stack chat-page">
      <PageHeader
        title={t.title}
        action={
          <Link
            className="button secondary chat-assistant-link"
            href={`/homes/${homeId}/assistant`}
          >
            <Sparkles size={16} aria-hidden="true" />
            {a.assistantTab}
          </Link>
        }
      />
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
          initialTab={tab}
          initialPins={pins.pins}
          pinsAvailable={pins.enabled}
          initialFiles={files}
        />
      )}
    </section>
  );
}
