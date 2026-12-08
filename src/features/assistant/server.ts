import 'server-only';
// UT 381 · piezas de servidor del asistente: almacenamiento y ejecutor sobre Supabase con la sesión
// del usuario (RLS + RPC con auth.uid()); nunca privilegios de servicio ni SQL libre.
import type { requireUser } from '@/lib/data';
import type { Json } from '@/features/expenses/models';
import { isUuid, fillMax } from './logic';
import { assistantMessages } from './messages';
import type { AssistantMessage } from './models';
import { AssistantError, type AssistantStore, type HomeExecutor } from './service';

export type Db = Awaited<ReturnType<typeof requireUser>>['db'];
type RpcError = { message: string; code?: string } | null;

function fail(error: RpcError): never {
  throw new AssistantError(
    ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error?.code ?? '')
      ? 'migration'
      : (error?.message ?? 'error'),
  );
}

export async function readConversation(db: Db, homeId: string, userId: string) {
  const { data, error } = await db
    .from('assistant_messages')
    .select('id,role,kind,body,reply_to,proposal,proposal_status,proposal_result,created_at')
    .eq('home_id', homeId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(60);
  if (error) fail(error);
  // Orden cronológico; una respuesta siempre va detrás de su pregunta aunque compartan instante.
  return ((data ?? []) as AssistantMessage[]).reverse();
}

export function supabaseStore(db: Db, homeId: string, userId: string): AssistantStore {
  return {
    async post(requestId, text) {
      const { data, error } = await db.rpc('assistant_post_message', {
        target: homeId,
        request: requestId,
        message_body: text,
      });
      if (error) fail(error);
      const result = data as { id?: string; duplicate?: boolean } | null;
      if (!result?.id) throw new AssistantError('error');
      return { id: result.id, duplicate: Boolean(result.duplicate) };
    },
    async saveReply(questionId, body, kind, proposal) {
      const { data, error } = await db.rpc('assistant_save_reply', {
        target: homeId,
        question: questionId,
        reply_body: body,
        reply_kind: kind,
        action_proposal: (proposal as unknown as Json) ?? null,
      });
      if (error) fail(error);
      return data as string;
    },
    list: () => readConversation(db, homeId, userId),
    async claim(messageId) {
      const { data, error } = await db.rpc('assistant_claim_proposal', {
        target: homeId,
        item: messageId,
      });
      if (error) fail(error);
      return data;
    },
    async finish(messageId, outcome, detail, note) {
      const { error } = await db.rpc('assistant_finish_proposal', {
        target: homeId,
        item: messageId,
        outcome,
        outcome_detail: (detail as unknown as Json) ?? null,
        note,
      });
      if (error) fail(error);
    },
  };
}

export function homeExecutor(db: Db, homeId: string, userId: string, timezone: string): HomeExecutor {
  // Las mismas RPC y validaciones de base de datos que usan Compra y Calendario.
  const check = (error: RpcError) => {
    if (error) throw new Error(error.message);
  };
  return {
    async createList(name) {
      const { data, error } = await db.rpc('shopping_command', {
        target: homeId,
        operation: 'create_list',
        label: name,
      });
      check(error);
      if (!isUuid(data)) throw new Error('error');
      return data;
    },
    async addItem(listId, name) {
      const { error } = await db.rpc('shopping_command', {
        target: homeId,
        operation: 'add_item',
        list_id: listId,
        label: name,
      });
      check(error);
    },
    async createActivity(op) {
      const { error } = await db.rpc('save_activity_plan', {
        target: homeId,
        item: op.activity_id,
        expected_version: 0,
        label: op.title,
        notes: op.description,
        place: op.place,
        start_local: `${op.date}T${op.start_time}`,
        end_local: op.end_time ? `${op.date}T${op.end_time}` : null,
        expected_timezone: timezone,
        kind: op.location_kind,
        participants: [userId],
      });
      check(error);
    },
    links: {
      shopping: (listId) => `/homes/${homeId}/expenses?tab=shopping#shopping-${listId}`,
      activity: (op) =>
        `/homes/${homeId}/calendar?month=${op.date.slice(0, 7)}&day=${op.date}`,
    },
  };
}

export function errorText(code: string, locale: string) {
  const t = assistantMessages(locale);
  const map: Record<string, string> = {
    invalid_message: fillMax(t.invalid),
    not_configured: t.notConfiguredTitle,
    assistant_busy: t.busy,
    rate_limited: t.rate,
    daily_limit: t.daily,
    unauthorized: t.unauthorized,
    migration: t.migration,
    proposal_closed: t.closed,
    not_found: t.closed,
  };
  return map[code] ?? t.error;
}
