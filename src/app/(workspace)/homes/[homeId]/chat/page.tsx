import { PageHeader } from '@/components/ui/page-header';
import type { Viewport } from 'next';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { assistantMessages } from '@/features/assistant/messages';
import { getHome, getMembers, requireUser, signedImages } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { chatMessages } from '@/features/chat/messages';
import { Chat } from '@/features/chat/chat';
import { loadFiles, loadPins } from '@/features/chat/extras';
import { chatTabs, type ChatPage, type ChatTab } from '@/features/chat/models';
// The on-screen keyboard shrinks the conversation instead of covering the composer.
export const viewport: Viewport = { interactiveWidget: 'resizes-content' };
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
  const [home, { data, error }, pins, files, members] = await Promise.all([
    getHome(homeId),
    db.rpc('chat_page', { target: homeId }),
    loadPins(db, homeId),
    loadFiles(db, homeId),
    getMembers(homeId),
  ]);
  const tab = chatTabs.find((x) => x === query.tab) ?? ('messages' satisfies ChatTab);
  const photos = await signedImages(
    'avatars',
    members.map((m) => m.profiles?.avatar_path),
  );
  const avatars = Object.fromEntries(
    members.map((m) => [m.user_id, photos.get(m.profiles?.avatar_path ?? '') ?? null]),
  );
  return (
    <section className="chat-page">
      {error ? (
        <div className="stack chat-failed">
          <PageHeader title={t.title} />
          <p role="alert" className="notice error">
            {['PGRST202', '42P01'].includes(error.code) ? t.migration : t.error}
          </p>
        </div>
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
          avatars={avatars}
          title={t.title}
          action={
            <Link
              className="button secondary chat-assistant-link"
              href={`/homes/${homeId}/assistant`}
            >
              <Sparkles size={18} aria-hidden="true" />
              <span>{a.assistantTab}</span>
            </Link>
          }
        />
      )}
    </section>
  );
}
