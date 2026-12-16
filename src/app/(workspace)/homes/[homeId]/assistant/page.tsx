import type { Viewport } from 'next';
import { PageHeader } from '@/components/ui/page-header';
import { SectionTabs } from '@/components/section-tabs';
import { getHome, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { Assistant } from '@/features/assistant/assistant';
import { assistantMessages } from '@/features/assistant/messages';
import { modelSettings } from '@/features/assistant/model';
import { readConversation } from '@/features/assistant/server';
import { AssistantError } from '@/features/assistant/service';
import type { AssistantMessage } from '@/features/assistant/models';
import '@/styles/assistant.css';

// The on-screen keyboard shrinks the conversation instead of covering the composer.
export const viewport: Viewport = { interactiveWidget: 'resizes-content' };

// UT 381 · Chat con IA: conversación privada del usuario en el piso activo.
export default async function AssistantPage({ params }: { params: Promise<{ homeId: string }> }) {
  const { homeId } = await params;
  const [{ db, user }, { locale }] = await Promise.all([requireUser(), i18n()]);
  // getHome lee con RLS: si el usuario no es miembro activo del piso, la página no existe.
  const home = await getHome(homeId);
  const t = assistantMessages(locale);
  let messages: AssistantMessage[] = [];
  let state: 'ready' | 'migration' | 'error' = 'ready';
  try {
    messages = await readConversation(db, homeId, user.id);
  } catch (error) {
    state = error instanceof AssistantError && error.code === 'migration' ? 'migration' : 'error';
  }
  const tabs = (
    <SectionTabs
      label={t.tabsLabel}
      items={[
        { href: `/homes/${homeId}/chat`, label: t.homeChatTab, current: false },
        { href: `/homes/${homeId}/assistant`, label: t.assistantTab, current: true },
      ]}
    />
  );
  return (
    <section className="chat-page">
      {state === 'ready' ? (
        <Assistant
          key={homeId}
          homeId={homeId}
          timezone={home.timezone}
          initial={messages}
          configured={Boolean(modelSettings())}
          tabs={tabs}
        />
      ) : (
        <div className="stack chat-failed">
          <PageHeader title={t.title} />
          {tabs}
          <p role="alert" className="notice error">
            {state === 'migration' ? t.migration : t.loadError}
          </p>
        </div>
      )}
    </section>
  );
}
