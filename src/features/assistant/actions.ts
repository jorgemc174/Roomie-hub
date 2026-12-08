'use server';
// UT 381 · server actions del asistente. Gemini solo se llama aquí (servidor). Todas las lecturas y
// escrituras usan el cliente de Supabase con la sesión del usuario: RLS + RPC con auth.uid().
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { getHome, getMembers, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { geminiModel, geminiSettings } from './gemini';
import { loadHomeContext } from './context';
import { isUuid } from './logic';
import type { AssistantMessage, ProposalDecisionResult, SendResult } from './models';
import { AssistantError, askAssistant, cancelProposal, confirmProposal } from './service';
import {
  errorText,
  homeExecutor,
  readConversation,
  supabaseStore,
  type Db,
} from './server';

async function session(homeId: string) {
  if (!isUuid(homeId)) throw new AssistantError('unauthorized');
  const [{ db, user }, { locale }] = await Promise.all([requireUser(), i18n()]);
  return { db, user, locale };
}

/** PA 4312/4316/4317: registra la pregunta, consulta el contexto del piso y guarda la respuesta. */
export async function sendAssistantMessage(
  homeId: string,
  requestId: string,
  text: string,
): Promise<SendResult> {
  let locale = 'es';
  let current: { db: Db; userId: string } | null = null;
  try {
    const s = await session(homeId);
    locale = s.locale;
    current = { db: s.db, userId: s.user.id };
    if (!isUuid(requestId)) throw new AssistantError('invalid_message');
    const settings = geminiSettings();
    const store = supabaseStore(s.db, homeId, s.user.id);
    const { duplicate } = await askAssistant({
      requestId,
      text,
      locale,
      store,
      model: settings ? geminiModel(settings) : null,
      loadContext: async () => {
        const [home, members] = await Promise.all([getHome(homeId), getMembers(homeId)]);
        return loadHomeContext(s.db, home, members, s.user.id, locale);
      },
      newId: () => crypto.randomUUID(),
    });
    return { messages: await store.list(), duplicate };
  } catch (error) {
    unstable_rethrow(error);
    const code = error instanceof AssistantError ? error.code : 'error';
    let messages: AssistantMessage[] = [];
    if (current && code !== 'migration')
      messages = await readConversation(current.db, homeId, current.userId).catch(() => []);
    return { messages, error: errorText(code, locale) };
  }
}

/** PA 4315: confirmar ejecuta la acción con los permisos del usuario; cancelar no toca nada. */
export async function decideAssistantProposal(
  homeId: string,
  messageId: string,
  decision: 'confirm' | 'cancel',
): Promise<ProposalDecisionResult> {
  let locale = 'es';
  let current: { db: Db; userId: string } | null = null;
  try {
    const s = await session(homeId);
    locale = s.locale;
    current = { db: s.db, userId: s.user.id };
    if (!isUuid(messageId) || !['confirm', 'cancel'].includes(decision))
      throw new AssistantError('invalid_message');
    const store = supabaseStore(s.db, homeId, s.user.id);
    if (decision === 'cancel') await cancelProposal({ messageId, store });
    else {
      const home = await getHome(homeId);
      await confirmProposal({
        messageId,
        locale,
        store,
        executor: homeExecutor(s.db, homeId, s.user.id, home.timezone),
      });
      revalidatePath(`/homes/${homeId}`, 'layout');
    }
    return { messages: await store.list() };
  } catch (error) {
    unstable_rethrow(error);
    const code = error instanceof AssistantError ? error.code : 'error';
    let messages: AssistantMessage[] = [];
    if (current && code !== 'migration')
      messages = await readConversation(current.db, homeId, current.userId).catch(() => []);
    return { messages, error: errorText(code, locale) };
  }
}
